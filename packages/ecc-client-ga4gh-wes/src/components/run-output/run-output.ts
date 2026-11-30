import { LitElement, html, svg, css, nothing, PropertyValues } from "lit";
import { property, state } from "lit/decorators.js";
import { ComponentStyles as TailwindStyles } from "./tw-styles.js";
import { GlobalStyles } from "../../global.js";
import type { WesOutputProvider } from "../../providers/wes-output-provider.js";
import {
  DEFAULT_ALLOWED_SCHEMES,
  OutputEntry,
  OutputSchema,
  ParsedTable,
  Viewer,
  checkOutputUri,
  delimiterFor,
  fileName,
  fileOf,
  htmlSrcdoc,
  isHttpUrl,
  outputEntries,
  parseDelimited,
  readLimitedText,
  viewerOf,
} from "./utils.js";
import "@elixir-cloud/design/components/skeleton/index.js";

const DEFAULT_MAX_ROWS = 1000;
const DEFAULT_MAX_COLUMNS = 100;
const DEFAULT_MAX_FILES = 50;
const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;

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
 * @property {number} maxColumns - Columns that a table shows at most
 *   (attribute `max-columns`).
 * @property {number} maxFiles - Files of a list, or of files keyed by name,
 *   that are shown at most (attribute `max-files`).
 * @property {number} maxBytes - Bytes of a file that a viewer reads at most
 *   (attribute `max-bytes`).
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

  @property({ type: Number, attribute: "max-columns" }) maxColumns =
    DEFAULT_MAX_COLUMNS;

  @property({ type: Number, attribute: "max-files" }) maxFiles =
    DEFAULT_MAX_FILES;

  @property({ type: Number, attribute: "max-bytes" }) maxBytes =
    DEFAULT_MAX_BYTES;

  @state() private entries: OutputEntry[] = [];
  /** Entries left out by `maxFiles` */
  @state() private hiddenEntries = 0;
  @state() private views = new Map<number, View>();
  @state() private downloadErrors = new Map<number, string>();
  /** Previews and lists that the user opened or closed */
  @state() private open = new Map<string, boolean>();
  /** The entry whose URI was just copied */
  @state() private copied?: number;

  /**
   * Milliseconds that a viewer waits for its file, and a download for its
   * URL, at most
   */
  static loadTimeout = 30000;

  /** Table cells that all tables of the element show together at most */
  static maxCells = 200000;

  /** Cells that tables of the current output may still show */
  private cellBudget = 0;

  /** Number of the latest download request per entry */
  private downloadRequests = new Map<number, number>();

  private loads?: AbortController;

  /** What the current views were loaded for, to skip needless reloads */
  private loadedFor?: { key: string; provider?: WesOutputProvider };

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.loads?.abort();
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
      changed.has("maxRows") ||
      changed.has("maxColumns") ||
      changed.has("maxFiles") ||
      changed.has("maxBytes")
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
    const maxFiles = ECCClientGa4ghWesRunOutput.limit(
      this.maxFiles,
      DEFAULT_MAX_FILES
    );
    const { entries, total } = outputEntries(this.schema, this.value, maxFiles);
    const key = JSON.stringify({
      entries,
      total,
      schemes: this.schemes,
      limits: [this.maxRows, this.maxColumns, this.maxFiles, this.maxBytes],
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
    const maxBytes = ECCClientGa4ghWesRunOutput.limit(
      this.maxBytes,
      DEFAULT_MAX_BYTES
    );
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
      ECCClientGa4ghWesRunOutput.limit(this.maxColumns, DEFAULT_MAX_COLUMNS)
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
      if (!isHttpUrl(url)) {
        throw new Error("the provider returned no http or https URL");
      }
      const anchor = document.createElement("a");
      anchor.href = url;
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
    try {
      await navigator.clipboard.writeText(uri);
      this.copied = index;
      setTimeout(() => {
        if (this.copied === index) this.copied = undefined;
      }, 1500);
    } catch {
      // Clipboard access denied: the URI stays in the button's tooltip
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
      <button
        type="button"
        class=${ICON_BUTTON}
        title=${this.copied === index ? "Copied" : entry.uri}
        aria-label=${`Copy the URI of ${name}`}
        data-copy
        @click=${() => this.copy(index, entry.uri)}
      >
        ${this.copied === index ? ICONS.check : ICONS.copy}
      </button>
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
            .textContent=${description}
          ></span>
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
