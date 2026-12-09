import { LitElement, html, svg, css, nothing, PropertyValues } from "lit";
import { property, state } from "lit/decorators.js";
import { ComponentStyles as TailwindStyles } from "./tw-styles.js";
import { GlobalStyles } from "../../global.js";
import type { WesOutputProvider } from "../../providers/wes-output-provider.js";
import {
  CheckedDownloadLink,
  DEFAULT_ALLOWED_SCHEMES,
  OutputEntry,
  OutputSchema,
  ParsedTable,
  Viewer,
  checkOutputUri,
  delimiterFor,
  downloadLinkOf,
  fileName,
  fileOf,
  htmlSrcdoc,
  outputEntries,
  parseDelimited,
  readLimitedText,
  validityText,
  viewerOf,
} from "./utils.js";
import { descriptionTemplate } from "../../io-schema/descriptions.js";
import "@elixir-cloud/design/components/skeleton/index.js";

const DEFAULT_MAX_ROWS = 1000;

type FileEntry = Extract<OutputEntry, { type: "file" }>;

/** What an entry of the output shows below its URI. */
type View =
  | { status: "loading" }
  | { status: "download" }
  | { status: "blocked"; message: string }
  | { status: "error"; message: string }
  | { status: "html"; srcdoc: string }
  | ({ status: "table" } & ParsedTable);

const errorMessage = (err: unknown) =>
  err instanceof Error ? err.message : String(err);

/** Compares lists of schemes by content, ignoring case. */
const sameSchemes = (a: unknown, b: unknown): boolean =>
  Array.isArray(a) && Array.isArray(b)
    ? a.join(" ").toLowerCase() === b.join(" ").toLowerCase()
    : a === b;

/**
 * @summary Shows one output of a workflow run, as its viewer hint in the
 * workflow's GA4GH IO Schema says.
 * @since 2.0.0
 *
 * @property {string} name - Name of the output (its key in the normalised
 *   outputs object); the title if the schema has none.
 * @property {object} schema - Schema of the output: the property of
 *   `outputs` of the IO schema with the output's name.
 * @property {unknown} value - Value of the output in the normalised outputs
 *   object: a URI, a list of URIs, URIs keyed by name, or another value.
 * @property {WesOutputProvider} provider - Fetches files for viewers and
 *   returns download URLs; without it, files are shown as URIs only.
 * @property {string[]} allowedSchemes - URI schemes that may be fetched or
 *   downloaded (attribute `allowed-schemes`, separated by spaces or commas);
 *   anything other than an array, or no attribute, means the default.
 * @property {number} maxRows - Rows that a table shows at most (attribute
 *   `max-rows`).
 *
 * @method reload - Loads the output again, e.g. to retry failed viewers.
 *
 * @csspart base - The container of the output.
 */
export class ECCClientGa4ghWesRunOutput extends LitElement {
  static styles = [
    TailwindStyles,
    GlobalStyles,
    css`
      :host {
        display: block;
        width: 100%;
      }

      /* Markdown descriptions stay on the row's one line */
      [data-description] p {
        display: inline;
        margin: 0;
      }
    `,
  ];

  @property({ type: String, reflect: true }) name = "";
  @property({ attribute: false }) schema?: OutputSchema;
  @property({ attribute: false }) value?: unknown;
  @property({ attribute: false }) provider?: WesOutputProvider;
  @property({
    attribute: "allowed-schemes",
    hasChanged: (value: unknown, old: unknown) => !sameSchemes(value, old),
    converter: {
      fromAttribute: (value: string | null) =>
        value === null
          ? [...DEFAULT_ALLOWED_SCHEMES]
          : value
              .split(/[\s,]+/)
              .filter(Boolean)
              .map((scheme) => scheme.toLowerCase()),
      toAttribute: (value: string[]) => value.join(" "),
    },
  })
  allowedSchemes: string[] = [...DEFAULT_ALLOWED_SCHEMES];

  @property({ type: Number, attribute: "max-rows" }) maxRows = DEFAULT_MAX_ROWS;

  @state() private entries: OutputEntry[] = [];
  /** Entries left out by `maxFiles` */
  @state() private hiddenEntries = 0;
  @state() private views = new Map<number, View>();
  @state() private downloadErrors = new Map<number, string>();
  /** Previews and lists that the user opened or closed */
  @state() private open = new Map<string, boolean>();
  /** The entry whose URI was just copied */
  @state() private copied?: number;
  /** The entry whose copy actions are shown */
  @state() private copyMenu?: number;
  /** The entry whose download link was copied, and when it expires */
  @state() private linkCopied?: { index: number; expiresAt?: Date };
  /** Why a download link couldn't be copied, per entry */
  @state() private copyErrors = new Map<number, string>();

  /**
   * Milliseconds that a viewer waits for its file, and a download for its
   * URL, at most
   */
  static loadTimeout = 30000;

  /** Columns that a table shows at most */
  static maxColumns = 100;

  /** Files of a list, or of files keyed by name, that are shown at most */
  static maxFiles = 50;

  /** Bytes of a file that a viewer reads at most */
  static maxBytes = 5 * 1024 * 1024;

  /** Table cells that all tables of the element show together at most */
  static maxCells = 200000;

  /** Cells that tables of the current output may still show */
  private cellBudget = 0;

  /** Number of the latest request for a download link to copy */
  private copyLinkRequest = 0;

  /** The element whose copy actions are open, to keep one open at a time */
  private static openCopyMenu?: ECCClientGa4ghWesRunOutput;

  /** Frame that keeps the open copy actions next to their Copy button */
  private copyMenuFrame?: number;

  /** Closes the open copy actions when their Copy button is hidden */
  private copyMenuObserver?: IntersectionObserver;

  /** Where the open copy actions were placed for, to skip needless work */
  private copyMenuAnchor?: string;

  /** Shows a copied link as expired when it expires */
  private expiryTimer?: ReturnType<typeof setTimeout>;

  /** Number of the latest download request per entry */
  private downloadRequests = new Map<number, number>();

  private loads?: AbortController;

  /** What the current views were loaded for, to skip needless reloads */
  private loadedFor?: { key: string; provider?: WesOutputProvider };

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.loads?.abort();
    clearTimeout(this.expiryTimer);
    this.copyMenu = undefined;
    this.stopCopyMenu();
  }

  protected updated(changed: PropertyValues<this>): void {
    // A private state, which `PropertyValues<this>` doesn't name
    if ((changed as Map<PropertyKey, unknown>).has("copyMenu")) {
      if (this.copyMenu === undefined) this.stopCopyMenu();
      else this.startCopyMenu();
    }
  }

  connectedCallback(): void {
    super.connectedCallback();
    // Reconnected after a disconnect aborted the loads: load again
    if (this.loads?.signal.aborted) this.load();
  }

  protected willUpdate(changed: PropertyValues<this>): void {
    if (
      changed.has("schema") ||
      changed.has("value") ||
      changed.has("provider") ||
      changed.has("allowedSchemes") ||
      changed.has("maxRows")
    ) {
      this.load();
    }
  }

  /**
   * Loads the output again, e.g. to retry viewers that failed. Setting
   * equal properties doesn't reload.
   */
  reload(): void {
    this.loadedFor = undefined;
    this.load();
  }

  /** Rejects if a promise takes longer than `loadTimeout`. */
  private static withTimeout<T>(
    promise: Promise<T>,
    onTimeout?: () => void
  ): Promise<T> {
    const timeout = ECCClientGa4ghWesRunOutput.loadTimeout;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        onTimeout?.();
        reject(new Error(`no response within ${timeout / 1000} s`));
      }, timeout);
    });
    return Promise.race([promise, timedOut]).then(
      (value) => {
        clearTimeout(timer);
        return value;
      },
      (err) => {
        clearTimeout(timer);
        throw err;
      }
    );
  }

  private static limit(value: number, fallback: number): number {
    return Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback;
  }

  private get schemes(): readonly string[] {
    return Array.isArray(this.allowedSchemes)
      ? this.allowedSchemes
      : DEFAULT_ALLOWED_SCHEMES;
  }

  /**
   * Splits the output into entries and loads their viewers, one file at a
   * time. Skipped if nothing that the views depend on changed (e.g. React
   * sets equal but new objects on every render).
   */
  private load(): void {
    const { entries, total } = outputEntries(
      this.schema,
      this.value,
      ECCClientGa4ghWesRunOutput.maxFiles
    );
    const key = JSON.stringify({
      entries,
      total,
      schemes: this.schemes,
      maxRows: this.maxRows,
    });
    if (
      this.loads &&
      !this.loads.signal.aborted &&
      this.loadedFor?.key === key &&
      this.loadedFor.provider === this.provider
    ) {
      return;
    }
    this.loadedFor = { key, provider: this.provider };
    this.loads?.abort();
    const controller = new AbortController();
    this.loads = controller;
    this.entries = entries;
    this.hiddenEntries = total - entries.length;
    this.downloadErrors = new Map();
    this.copyErrors = new Map();
    this.copyMenu = undefined;
    this.linkCopied = undefined;
    this.open = new Map();
    this.cellBudget = ECCClientGa4ghWesRunOutput.maxCells;
    const views = new Map<number, View>();
    const jobs: { index: number; entry: FileEntry; viewer: Viewer }[] = [];
    entries.forEach((entry, index) => {
      if (entry.type !== "file") return;
      const refused = checkOutputUri(
        entry.uri,
        this.schemes,
        fileOf(entry.schema).schemes
      );
      if (refused) {
        views.set(index, { status: "blocked", message: refused });
        return;
      }
      const viewer = viewerOf(entry.schema);
      if (!viewer || !this.provider) {
        views.set(index, { status: "download" });
        return;
      }
      views.set(index, { status: "loading" });
      jobs.push({ index, entry, viewer });
    });
    this.views = views;
    if (this.provider && jobs.length > 0) {
      this.loadViews(jobs, this.provider, controller.signal);
    }
  }

  /** Loads viewers one after the other, so a long list can't flood. */
  private async loadViews(
    jobs: { index: number; entry: FileEntry; viewer: Viewer }[],
    provider: WesOutputProvider,
    signal: AbortSignal
  ): Promise<void> {
    for (const { index, entry, viewer } of jobs) {
      if (signal.aborted) return;
      // eslint-disable-next-line no-await-in-loop
      await this.loadView(index, entry, viewer, provider, signal);
    }
  }

  private setView(index: number, view: View): void {
    this.views = new Map(this.views).set(index, view);
  }

  /**
   * Loads the viewer of one file; gives up after `loadTimeout` milliseconds,
   * so that one file that never arrives doesn't hold up the others.
   */
  private async loadView(
    index: number,
    entry: FileEntry,
    viewer: Viewer,
    provider: WesOutputProvider,
    signal: AbortSignal
  ): Promise<void> {
    const job = new AbortController();
    const stop = () => job.abort();
    signal.addEventListener("abort", stop);
    try {
      const view = await ECCClientGa4ghWesRunOutput.withTimeout(
        this.readView(entry, viewer, provider, job.signal),
        stop
      );
      if (!signal.aborted) this.setView(index, view);
    } catch (err) {
      if (!signal.aborted) {
        this.setView(index, { status: "error", message: errorMessage(err) });
      }
    } finally {
      signal.removeEventListener("abort", stop);
    }
  }

  /** Fetches a file and turns it into the view of its viewer. */
  private async readView(
    entry: FileEntry,
    viewer: Viewer,
    provider: WesOutputProvider,
    signal: AbortSignal
  ): Promise<View> {
    const { maxBytes } = ECCClientGa4ghWesRunOutput;
    const tooLarge: View = {
      status: "error",
      message: `the file is too large to show (more than ${maxBytes} bytes)`,
    };
    const response = await provider.fetchOutput(entry.uri, { signal });
    if (!response.ok) {
      throw new Error(
        `HTTP ${response.status}${
          response.statusText ? ` ${response.statusText}` : ""
        }`
      );
    }
    const { text, truncated } = await readLimitedText(response, maxBytes);
    if (viewer === "html-viewer") {
      // A cut report would be shown incomplete without a hint
      return truncated
        ? tooLarge
        : { status: "html", srcdoc: htmlSrcdoc(text) };
    }
    // Drop the partial last line of a cut table
    const complete = truncated
      ? text.slice(0, text.lastIndexOf("\n") + 1)
      : text;
    // Not even the header fits
    if (truncated && !complete) return tooLarge;
    const table = parseDelimited(
      complete,
      delimiterFor(fileOf(entry.schema).mediaType, entry.uri, complete),
      ECCClientGa4ghWesRunOutput.limit(this.maxRows, DEFAULT_MAX_ROWS),
      ECCClientGa4ghWesRunOutput.maxColumns
    );
    // A budget for all tables, so that many files can't add up
    const width = Math.max(1, table.header.length);
    const fit = Math.floor(this.cellBudget / width) - 1;
    if (fit < 0) {
      return {
        status: "error",
        message: "the tables of this output are too large to show together",
      };
    }
    const rows = table.rows.slice(0, fit);
    this.cellBudget -= width * (rows.length + 1);
    return {
      status: "table",
      ...table,
      rows,
      more: table.more || truncated || rows.length < table.rows.length,
    };
  }

  /** The URI of the entry at `index` of the output as set now. */
  private uriAt(index: number): string | undefined {
    const entry = outputEntries(this.schema, this.value, index + 1).entries[
      index
    ];
    return entry?.type === "file" ? entry.uri : undefined;
  }

  private async download(index: number, uri: string): Promise<void> {
    const { loads } = this;
    const request = (this.downloadRequests.get(index) ?? 0) + 1;
    this.downloadRequests.set(index, request);
    // Whether this is still the latest request for the file shown, also if
    // the output was set again and the update is still pending
    const current = () =>
      this.loads === loads &&
      this.downloadRequests.get(index) === request &&
      this.uriAt(index) === uri;
    const errors = new Map(this.downloadErrors);
    errors.delete(index);
    this.downloadErrors = errors;
    try {
      if (!this.provider) throw new Error("no output provider is set");
      const url = await ECCClientGa4ghWesRunOutput.withTimeout(
        this.provider.getDownloadUrl(uri)
      );
      // The output changed meanwhile, or a newer click took over
      if (!current()) return;
      const anchor = document.createElement("a");
      anchor.href = downloadLinkOf(url).url;
      anchor.download = "";
      anchor.rel = "noopener noreferrer";
      this.renderRoot.appendChild(anchor);
      anchor.click();
      anchor.remove();
    } catch (err) {
      if (!current()) return;
      this.downloadErrors = new Map(this.downloadErrors).set(
        index,
        `Download failed: ${errorMessage(err)}`
      );
    }
  }

  private get heading(): string {
    const title = this.schema?.title;
    return typeof title === "string" && title ? title : this.name;
  }

  private get description(): string {
    const { description } = this.schema ?? {};
    return typeof description === "string" ? description : "";
  }

  /** Whether the preview or the files under `key` are shown. */
  private isOpen(key: string, fallback: boolean): boolean {
    return this.open.get(key) ?? fallback;
  }

  private toggle(key: string, fallback: boolean): void {
    this.open = new Map(this.open).set(key, !this.isOpen(key, fallback));
  }

  private async copy(index: number, uri: string): Promise<void> {
    // A pending download link no longer goes to the clipboard
    this.copyLinkRequest += 1;
    try {
      await navigator.clipboard.writeText(uri);
      this.copied = index;
      this.linkCopied = undefined;
      setTimeout(() => {
        // The copy actions keep showing it while they are open
        if (this.copied === index && this.copyMenu !== index) {
          this.copied = undefined;
        }
      }, 1500);
    } catch {
      // Clipboard access denied: the URI stays in the button's tooltip
    }
  }

  private toggleCopyMenu(index: number): void {
    this.copyMenu = this.copyMenu === index ? undefined : index;
  }

  /**
   * Shows the open copy actions in the top layer (so that no scrolling or
   * overflow container clips them), next to their Copy button, and closes
   * those of other elements.
   */
  private startCopyMenu(): void {
    const other = ECCClientGa4ghWesRunOutput.openCopyMenu;
    if (other && other !== this) other.copyMenu = undefined;
    ECCClientGa4ghWesRunOutput.openCopyMenu = this;
    // The Popover API isn't in the TypeScript version's DOM types yet
    const menu = this.copyMenuElement() as
      | (HTMLElement & { showPopover?: () => void })
      | null;
    // Without the Popover API, the menu is a fixed element above the page
    if (menu?.showPopover && !menu.matches(":popover-open")) {
      menu.showPopover();
    }
    this.copyMenuAnchor = undefined;
    this.placeCopyMenu();
    // E.g. scrolled out of its container: the menu would point at nothing
    this.copyMenuObserver?.disconnect();
    const button = this.copyButton(this.copyMenu as number);
    if (button && typeof IntersectionObserver === "function") {
      this.copyMenuObserver = new IntersectionObserver((records) => {
        // The latest state counts (records may queue up while scrolling),
        // and only that of the open menu's Copy
        const latest = records[records.length - 1];
        if (
          latest?.isIntersecting === false &&
          this.copyMenu !== undefined &&
          latest.target === this.copyButton(this.copyMenu)
        ) {
          const index = this.copyMenu;
          const focused = this.copyMenuElement()?.matches(":focus-within");
          this.copyMenu = undefined;
          // The focus would fall to the page with the menu
          if (focused && index !== undefined) {
            this.copyButton(index)?.focus({ preventScroll: true });
          }
        }
      });
      this.copyMenuObserver.observe(button);
    }
    if (this.copyMenuFrame === undefined) {
      document.addEventListener("click", this.onDocumentClick, true);
      document.addEventListener("keydown", this.onDocumentKeydown);
      window.addEventListener("blur", this.onWindowBlur);
      const follow = () => {
        this.placeCopyMenu();
        this.copyMenuFrame = requestAnimationFrame(follow);
      };
      this.copyMenuFrame = requestAnimationFrame(follow);
    }
  }

  private stopCopyMenu(): void {
    if (ECCClientGa4ghWesRunOutput.openCopyMenu === this) {
      ECCClientGa4ghWesRunOutput.openCopyMenu = undefined;
    }
    this.copyMenuObserver?.disconnect();
    this.copyMenuObserver = undefined;
    if (this.copyMenuFrame === undefined) return;
    cancelAnimationFrame(this.copyMenuFrame);
    this.copyMenuFrame = undefined;
    document.removeEventListener("click", this.onDocumentClick, true);
    document.removeEventListener("keydown", this.onDocumentKeydown);
    window.removeEventListener("blur", this.onWindowBlur);
  }

  private copyMenuElement(): HTMLElement | null {
    return this.renderRoot.querySelector<HTMLElement>(`#copy-${this.copyMenu}`);
  }

  private copyButton(index: number): HTMLElement | null {
    return this.renderRoot.querySelector<HTMLElement>(
      `[data-copy][aria-controls="copy-${index}"]`
    );
  }

  /**
   * Places the open copy actions below their Copy button, or above it if
   * there is more room there, within the viewport.
   */
  private placeCopyMenu(): void {
    if (this.copyMenu === undefined) return;
    const menu = this.copyMenuElement();
    const button = this.copyButton(this.copyMenu);
    if (!menu || !button) return;
    const gap = 4;
    const margin = 8;
    const anchor = button.getBoundingClientRect();
    // The viewport without scroll bars; in quirks mode, the root element is
    // only as high as its content
    const viewport =
      document.compatMode === "CSS1Compat"
        ? document.documentElement
        : undefined;
    const width = viewport?.clientWidth ?? window.innerWidth;
    const height = viewport?.clientHeight ?? window.innerHeight;
    // The menu's content may grow, e.g. by the result of a copy
    const key = [
      anchor.top,
      anchor.right,
      anchor.bottom,
      width,
      height,
      menu.scrollHeight,
    ].join();
    if (key === this.copyMenuAnchor) return;
    this.copyMenuAnchor = key;
    menu.style.maxWidth = `${Math.max(width - 2 * margin, 0)}px`;
    menu.style.maxHeight = "";
    const size = menu.getBoundingClientRect();
    const below = height - anchor.bottom - gap - margin;
    const above = anchor.top - gap - margin;
    let top: number;
    if (size.height <= below || below >= above) {
      menu.dataset.side = "bottom";
      top = anchor.bottom + gap;
      if (size.height > below) {
        menu.style.maxHeight = `${Math.max(below, 0)}px`;
      }
    } else {
      menu.dataset.side = "top";
      top = Math.max(anchor.top - gap - size.height, margin);
      if (size.height > above) menu.style.maxHeight = `${above}px`;
    }
    const left = Math.max(
      Math.min(anchor.right - size.width, width - size.width - margin),
      margin
    );
    menu.style.top = `${top}px`;
    menu.style.left = `${left}px`;
  }

  /** Closes the copy actions on a click outside them and their Copy. */
  private onDocumentClick = (event: MouseEvent): void => {
    const index = this.copyMenu;
    if (index === undefined) return;
    const path = event.composedPath();
    const inside = [this.copyMenuElement(), this.copyButton(index)].some(
      (node) => !!node && path.includes(node)
    );
    if (!inside) this.copyMenu = undefined;
  };

  /**
   * Closes the copy actions when the focus moves into a frame (e.g. an HTML
   * preview), whose clicks and focus the page doesn't see.
   */
  private onWindowBlur = (): void => {
    let active = document.activeElement;
    while (active?.shadowRoot?.activeElement) {
      active = active.shadowRoot.activeElement;
    }
    if (active instanceof HTMLIFrameElement) this.copyMenu = undefined;
  };

  /** Closes the copy actions on Escape where the focus is outside them. */
  private onDocumentKeydown = (event: KeyboardEvent): void => {
    if (event.key !== "Escape" || this.copyMenu === undefined) return;
    const index = this.copyMenu;
    // Unless another widget, e.g. a dialog, took the key: decided once the
    // event has reached all its listeners
    setTimeout(() => {
      if (!event.defaultPrevented && this.copyMenu === index) {
        this.copyMenu = undefined;
      }
    });
  };

  /** Closes the copy actions and gives the focus back to Copy. */
  private async closeCopyMenu(index: number): Promise<void> {
    if (this.copyMenu !== index) return;
    this.copyMenu = undefined;
    await this.updateComplete;
    this.copyButton(index)?.focus();
  }

  /**
   * Copies a download link of the file (the provider's download URL), and
   * says how long it is valid.
   */
  private async copyLink(index: number, uri: string): Promise<void> {
    const { loads } = this;
    this.copyLinkRequest += 1;
    const request = this.copyLinkRequest;
    // Whether the output shown is still the one of the click, and no
    // newer click took over
    const current = () =>
      this.loads === loads &&
      !loads?.signal.aborted &&
      this.copyLinkRequest === request &&
      this.uriAt(index) === uri;
    const errors = new Map(this.copyErrors);
    errors.delete(index);
    this.copyErrors = errors;
    this.linkCopied = undefined;
    let link: CheckedDownloadLink | undefined;
    try {
      const { provider } = this;
      if (!provider) throw new Error("no output provider is set");
      const url = ECCClientGa4ghWesRunOutput.withTimeout(
        provider.getDownloadUrl(uri)
      ).then((result) => {
        link = downloadLinkOf(result);
        if (!current()) throw new Error("the output changed");
        if (link.expiresAt && link.expiresAt.getTime() <= Date.now()) {
          throw new Error("the link has expired already");
        }
        return link.url;
      });
      await writeClipboard(url);
      if (!current()) return;
      this.linkCopied = { index, expiresAt: link?.expiresAt };
      this.copied = undefined;
      clearTimeout(this.expiryTimer);
      const left = (link?.expiresAt?.getTime() ?? 0) - Date.now();
      // Shown as expired when it expires (timers can't wait for days)
      if (left > 0 && left < 2 ** 31 - 1) {
        this.expiryTimer = setTimeout(() => this.requestUpdate(), left + 100);
      }
    } catch (err) {
      if (!current()) return;
      this.copyErrors = new Map(this.copyErrors).set(
        index,
        `Can't copy the download link: ${errorMessage(err)}`
      );
    }
  }

  /** Whether the file at `index` can be fetched or downloaded. */
  private reachable(index: number): boolean {
    return !!this.provider && this.views.get(index)?.status !== "blocked";
  }

  /** Whether the entry at `index` has something to show below its row. */
  private hasPreview(index: number): boolean {
    const view = this.views.get(index);
    if (!view) return false;
    return view.status !== "download" || !this.provider;
  }

  private static renderTable(view: Extract<View, { status: "table" }>) {
    const columns = Math.max(
      view.header.length,
      ...view.rows.map((row) => row.length)
    );
    const indices = Array.from({ length: columns }, (_, i) => i);
    // Columns of numbers only are right-aligned, so they compare by digit
    const numeric = indices.map(
      (c) =>
        view.rows.some((row) => (row[c] ?? "").trim() !== "") &&
        view.rows.every((row) => {
          const cell = (row[c] ?? "").trim();
          return cell === "" || NUMBER.test(cell);
        })
    );
    const align = (c: number) => (numeric[c] ? "text-right" : "text-left");
    const shown = view.rows.length;
    const limits: string[] = [];
    if (view.more) {
      limits.push(shown === 1 ? "first row only" : `first ${shown} rows only`);
    }
    if (view.moreColumns) {
      limits.push(`first ${view.header.length} columns only`);
    }
    return html`
      <div class="max-h-[320px] overflow-auto rounded-md border">
        <table class="w-full border-collapse text-[13px]">
          <thead>
            <tr>
              ${indices.map(
                (c) =>
                  html`<th
                    class="sticky top-0 whitespace-nowrap border-b bg-muted px-3 py-1.5 font-medium text-muted-foreground ${align(
                      c
                    )}"
                  >
                    ${view.header[c] ?? ""}
                  </th>`
              )}
            </tr>
          </thead>
          <tbody>
            ${view.rows.map(
              (row) => html`<tr class="border-b last:border-b-0">
                ${indices.map(
                  (c) =>
                    html`<td
                      class="whitespace-nowrap px-3 py-1.5 ${align(
                        c
                      )} ${numeric[c] ? "tabular-nums" : ""}"
                    >
                      ${row[c] ?? ""}
                    </td>`
                )}
              </tr>`
            )}
          </tbody>
        </table>
      </div>
      <p class="pt-1.5 text-xs text-muted-foreground">
        ${shown} ${shown === 1 ? "row" : "rows"} · ${view.header.length}
        ${view.header.length === 1 ? "column" : "columns"}
        ${limits.length
          ? html`<span data-notice>
              · ${limits.join(", ")}; download the file for all of it</span
            >`
          : nothing}
      </p>
    `;
  }

  private renderView(view: View | undefined, frameTitle: string) {
    switch (view?.status) {
      case "loading":
        return html`<ecc-utils-design-skeleton
          data-loading
          class="part:h-24 part:w-full"
        ></ecc-utils-design-skeleton>`;
      case "blocked":
        return html`<p class="text-destructive" data-blocked>
          Not shown or linked: the URI is not allowed. ${view.message}
        </p>`;
      case "error":
        return html`<p class="text-destructive" data-error>
          Can't show the file: ${view.message}. Download it instead.
        </p>`;
      case "html":
        // Empty sandbox: no scripts, forms, pop-ups or navigation of the
        // page, and an opaque origin; the CSP in srcdoc blocks external
        // loads, and links without targets can't load other pages into the
        // frame (see htmlSrcdoc)
        return html`<iframe
          sandbox=""
          referrerpolicy="no-referrer"
          title=${frameTitle}
          srcdoc=${view.srcdoc}
          class="block h-[360px] w-full rounded-md border bg-white"
        ></iframe>`;
      case "table":
        return ECCClientGa4ghWesRunOutput.renderTable(view);
      case "download":
        return this.provider
          ? nothing
          : html`<p class="text-muted-foreground">
              Download isn't available: no output provider is set.
            </p>`;
      default:
        return nothing;
    }
  }

  private renderActions(
    entry: FileEntry,
    index: number,
    toggleKey?: string,
    open = false
  ) {
    const view = this.views.get(index);
    const canDownload = !!this.provider && view?.status !== "blocked";
    const name = entry.label ?? fileName(entry.uri);
    return html`<div class="flex shrink-0 items-center">
      ${this.renderCopy(entry, index, name)}
      ${canDownload
        ? html`<button
            type="button"
            class=${ICON_BUTTON}
            title="Download"
            aria-label=${`Download ${name}`}
            data-download
            @click=${() => this.download(index, entry.uri)}
          >
            ${ICONS.download}
          </button>`
        : html`<span class="size-8"></span>`}
      ${toggleKey
        ? this.renderToggle(toggleKey, open, name)
        : html`<span class="size-8"></span>`}
    </div>`;
  }

  /**
   * Copy: of the URI at once if the file can't be downloaded; otherwise
   * actions to copy the URI or a download link.
   */
  private renderCopy(entry: FileEntry, index: number, name: string) {
    if (!this.reachable(index)) {
      return html`<button
        type="button"
        class=${ICON_BUTTON}
        title=${this.copied === index ? "Copied" : entry.uri}
        aria-label=${`Copy the URI of ${name}`}
        data-copy
        @click=${() => this.copy(index, entry.uri)}
      >
        ${this.copied === index ? ICONS.check : ICONS.copy}
      </button>`;
    }
    const open = this.copyMenu === index;
    const error = this.copyErrors.get(index);
    const linkCopied =
      this.linkCopied?.index === index ? this.linkCopied : undefined;
    // A disclosure: it stays open, with the result of a copy, until Copy,
    // Escape, a click outside or the focus leaving it closes it
    return html`<div
      @keydown=${(event: KeyboardEvent) => {
        if (event.key === "Escape" && open) {
          // Taken: e.g. a modal dialog around it stays open
          event.preventDefault();
          event.stopPropagation();
          this.closeCopyMenu(index);
        }
      }}
      @focusout=${(event: FocusEvent) => {
        const to = event.relatedTarget;
        if (
          open &&
          to instanceof Node &&
          !(event.currentTarget as HTMLElement).contains(to)
        ) {
          this.copyMenu = undefined;
        }
      }}
    >
      <button
        type="button"
        class=${ICON_BUTTON}
        title=${entry.uri}
        aria-label=${`Copy the URI or a download link of ${name}`}
        aria-expanded=${open ? "true" : "false"}
        aria-controls=${`copy-${index}`}
        data-copy
        @click=${() => this.toggleCopyMenu(index)}
      >
        ${ICONS.copy}
      </button>
      ${open
        ? html`<div
            id=${`copy-${index}`}
            popover="manual"
            class="fixed inset-auto z-50 m-0 flex w-72 flex-col gap-1 overflow-y-auto rounded-md border bg-background p-2 text-sm text-foreground shadow-md"
            data-copy-menu
          >
            <button
              type="button"
              class="${TEXT_BUTTON} self-start"
              data-copy-uri
              @click=${() => this.copy(index, entry.uri)}
            >
              Copy URI
            </button>
            <p class="px-2 text-xs text-muted-foreground">
              As it is, for tools that sign in themselves; in a browser it may
              need your login.
            </p>
            ${this.copied === index
              ? html`<span
                  class="block px-2 text-xs font-medium"
                  role="status"
                  data-copy-uri-status
                  >Copied</span
                >`
              : nothing}
            <button
              type="button"
              class="${TEXT_BUTTON} self-start"
              data-copy-link
              @click=${() => this.copyLink(index, entry.uri)}
            >
              Copy download link
            </button>
            <p class="px-2 text-xs text-muted-foreground">
              Opens in a browser without a login: anyone who has the link can
              download the file, until it expires if it does.
            </p>
            ${linkCopied
              ? html`<span
                  class="block px-2 text-xs font-medium"
                  role="status"
                  data-copy-link-status
                  >Copied, ${validityText(linkCopied.expiresAt)}</span
                >`
              : nothing}
            ${error
              ? html`<p
                  class="px-2 text-xs text-destructive"
                  data-copy-link-error
                >
                  ${error}
                </p>`
              : nothing}
          </div>`
        : nothing}
    </div>`;
  }

  private renderToggle(key: string, open: boolean, name: string) {
    return html`<button
      type="button"
      class=${ICON_BUTTON}
      aria-expanded=${open ? "true" : "false"}
      aria-label=${`${open ? "Hide" : "Show"} ${name}`}
      data-toggle
      @click=${() => this.toggle(key, open)}
    >
      <span
        class="inline-flex transition-transform duration-200 motion-reduce:transition-none ${open
          ? "rotate-90"
          : ""}"
        >${ICONS.chevron}</span
      >
    </button>`;
  }

  /** The row of the output: kind, title, file name and description, actions. */
  private renderRow(
    kind: string,
    secondary: string,
    actions: unknown,
    options: { count?: number; value?: unknown } = {}
  ) {
    const { description } = this;
    return html`<div
      class="grid grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-3 py-2.5"
    >
      <span
        class="grid size-10 place-items-center rounded-lg bg-muted font-mono text-[10px] font-semibold tracking-wide text-muted-foreground"
        aria-hidden="true"
        >${kind}</span
      >
      <div class="min-w-0">
        <div class="flex items-center gap-1.5 font-medium">
          <span class="truncate" data-title>${this.heading}</span>
          ${options.count !== undefined
            ? html`<span
                class="rounded-full bg-muted px-1.5 text-xs font-medium text-muted-foreground"
                data-count
                >${options.count}</span
              >`
            : nothing}
        </div>
        <div
          class="truncate text-xs text-muted-foreground"
          title=${description}
        >
          ${secondary}${secondary && description ? " · " : ""}<span
            data-description
            >${descriptionTemplate(this.schema, this.allowedSchemes)}</span
          >
        </div>
      </div>
      ${options.value !== undefined ? options.value : actions}
    </div>`;
  }

  private renderPreview(
    index: number,
    frameTitle: string,
    nested: boolean,
    open: boolean
  ) {
    const downloadError = this.downloadErrors.get(index);
    // Closed previews stay in the DOM, hidden, so that a frame isn't parsed
    // again and a table keeps its scroll position when shown again
    return html`<div
      class="pb-3.5 ${nested ? "pl-3.5" : "sm:ml-[52px]"}"
      ?hidden=${!open && !downloadError}
    >
      ${this.renderView(this.views.get(index), frameTitle)}
      ${downloadError
        ? html`<p class="pt-1.5 text-destructive" data-download-error>
            ${downloadError}
          </p>`
        : nothing}
    </div>`;
  }

  /** One file, or a list of files or files keyed by name. */
  private renderFiles(files: { entry: FileEntry; index: number }[]) {
    if (files.length === 1 && files[0].entry.label === undefined) {
      const { entry, index } = files[0];
      const key = `file-${index}`;
      const preview = this.hasPreview(index);
      const open = preview && this.isOpen(key, true);
      return html`<div data-entry>
        ${this.renderRow(
          kindOf(entry),
          this.reachable(index) ? fileName(entry.uri) : entry.uri,
          this.renderActions(entry, index, preview ? key : undefined, open)
        )}
        ${this.renderPreview(index, this.heading, false, open)}
      </div>`;
    }

    // Open the first file that has a viewer; the others stay closed
    const firstPreview = files.find(({ index }) =>
      this.hasPreview(index)
    )?.index;
    const groupOpen = this.isOpen("group", firstPreview !== undefined);
    const names = files.map(({ entry }) => entry.label ?? fileName(entry.uri));
    return html`
      ${this.renderRow(
        files.length ? kindOf(files[0].entry) : "—",
        names.join(", "),
        html`<div class="flex shrink-0 items-center">
          <span class="size-8"></span><span class="size-8"></span>
          ${files.length
            ? this.renderToggle("group", groupOpen, this.heading)
            : html`<span class="size-8"></span>`}
        </div>`,
        { count: files.length + this.hiddenEntries }
      )}
      ${files.length
        ? html`<ul class="mb-1.5 border-l sm:ml-[52px]" ?hidden=${!groupOpen}>
            ${files.map(({ entry, index }) => {
              const key = `file-${index}`;
              const preview = this.hasPreview(index);
              const open = preview && this.isOpen(key, index === firstPreview);
              const name = entry.label ?? fileName(entry.uri);
              return html`<li data-entry>
                <div
                  class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 py-1.5 pl-3.5"
                >
                  <span class="flex min-w-0 items-baseline gap-2">
                    <span class="truncate font-medium" data-label>${name}</span>
                    ${this.reachable(index)
                      ? nothing
                      : html`<span
                          class="truncate font-mono text-xs text-muted-foreground"
                          >${entry.uri}</span
                        >`}
                  </span>
                  ${this.renderActions(
                    entry,
                    index,
                    preview ? key : undefined,
                    open
                  )}
                </div>
                ${this.renderPreview(
                  index,
                  `${this.heading}: ${name}`,
                  true,
                  open
                )}
              </li>`;
            })}
            ${this.hiddenEntries > 0
              ? html`<li
                  class="py-1.5 pl-3.5 text-xs text-muted-foreground"
                  data-hidden
                >
                  ${this.hiddenEntries} more not shown: showing the first
                  ${this.entries.length} only.
                </li>`
              : nothing}
          </ul>`
        : nothing}
    `;
  }

  private renderValue(value: unknown) {
    if (value === undefined) {
      return this.renderRow("—", "", nothing, {
        value: html`<span class="text-muted-foreground" data-value
          >No value</span
        >`,
      });
    }
    if (
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean"
    ) {
      return this.renderRow(
        typeof value === "number" ? "123" : "ABC",
        "",
        nothing,
        {
          value: html`<span
            class="max-w-[40ch] truncate pr-2 text-lg font-semibold tabular-nums"
            data-value
            >${String(value)}</span
          >`,
        }
      );
    }
    return html`${this.renderRow("{ }", "", nothing, { value: nothing })}
      <pre
        class="mb-3.5 whitespace-pre-wrap break-all rounded-md bg-muted p-3 font-mono text-xs sm:ml-[52px]"
        data-value
      >
${JSON.stringify(value, null, 2)}</pre
      >`;
  }

  render() {
    const files = this.entries
      .map((entry, index) => ({ entry, index }))
      .filter(
        (item): item is { entry: FileEntry; index: number } =>
          item.entry.type === "file"
      );
    const values = this.entries.filter(
      (entry): entry is Extract<OutputEntry, { type: "value" }> =>
        entry.type === "value"
    );
    const isFiles =
      files.length > 0 ||
      (this.entries.length === 0 &&
        (this.schema?.type === "array" || this.schema?.type === "object"));
    return html`
      <section part="base" class="border-b text-sm">
        ${isFiles ? this.renderFiles(files) : nothing}
        ${values.map((entry) => this.renderValue(entry.value))}
        ${!isFiles && values.length === 0
          ? this.renderValue(undefined)
          : nothing}
      </section>
    `;
  }
}

/** Plain numbers, with an optional sign, decimals and exponent */
const NUMBER = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/;

const ICON_BUTTON =
  "inline-flex size-8 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-[transform,background-color,color] duration-150 hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring active:scale-[0.97] motion-reduce:transition-none [&_svg]:size-4";

const TEXT_BUTTON =
  "inline-flex h-8 cursor-pointer items-center rounded-md px-2 font-medium transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring motion-reduce:transition-none";

/**
 * Writes text to the clipboard. The text may still be coming (e.g. a
 * download link that the provider is asked for): browsers that take
 * promises in clipboard items (Safari needs them, as it allows writes only
 * right after a click) get one; the others get the text when it is there.
 */
async function writeClipboard(text: Promise<string>): Promise<void> {
  const { clipboard } = navigator;
  if (
    typeof ClipboardItem === "function" &&
    typeof clipboard.write === "function"
  ) {
    try {
      await clipboard.write([
        new ClipboardItem({
          "text/plain": text.then(
            (value) => new Blob([value], { type: "text/plain" })
          ),
        }),
      ]);
      return;
    } catch {
      // No promises in clipboard items, or the text failed (thrown below)
    }
  }
  await clipboard.writeText(await text);
}

const icon = (paths: unknown) =>
  svg`<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;

const ICONS = {
  copy: icon(
    svg`<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>`
  ),
  check: icon(svg`<path d="M20 6 9 17l-5-5"/>`),
  download: icon(
    svg`<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/>`
  ),
  chevron: icon(svg`<path d="m9 18 6-6-6-6"/>`),
};

/** A short label of the file's kind: its extension, or its media type. */
function kindOf(entry: FileEntry): string {
  const file = fileOf(entry.schema);
  if (file?.kind === "directory") return "DIR";
  const name = fileName(entry.uri);
  const ext = /\.([a-z0-9]{1,5})$/i.exec(name)?.[1];
  if (ext) return ext.toUpperCase().slice(0, 4);
  const mediaType = typeof file?.mediaType === "string" ? file.mediaType : "";
  if (mediaType.includes("html")) return "HTML";
  if (mediaType.includes("tab-separated")) return "TSV";
  if (mediaType.includes("csv")) return "CSV";
  return "FILE";
}

export default ECCClientGa4ghWesRunOutput;
