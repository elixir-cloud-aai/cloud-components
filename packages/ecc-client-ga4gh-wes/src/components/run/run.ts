import { LitElement, html, css, nothing, PropertyValues } from "lit";
import { property, state } from "lit/decorators.js";
import { ComponentStyles as TailwindStyles } from "./tw-styles.js";
import { GlobalStyles } from "../../global.js";
import {
  WesProvider,
  RunLog,
  State,
  Log,
  LogText,
  TaskLog,
} from "../../providers/wes-provider.js";
import type { EccRunLogChangedEvent } from "../../events/ecc-run-log-changed.js";
import { RestWesProvider } from "../../providers/rest-wes-provider.js";
import type { WesOutputProvider } from "../../providers/wes-output-provider.js";
import type {
  NormalisedOutputs,
  OutputOptions,
} from "../../io-schema/outputs.js";
import { FINAL_STATES } from "../../io-schema/states.js";
import {
  DEFAULT_ALLOWED_SCHEMES,
  checkOutputUri,
} from "../../io-schema/files.js";
import { HttpError, statusOf } from "../../providers/http-error.js";
import {
  downloadLinkOf,
  fileName,
  readLimitedText,
} from "../run-output/utils.js";
import { runFileLabel } from "./run-file-label.js";
import "@elixir-cloud/design/components/table/index.js";
import "@elixir-cloud/design/components/button/index.js";
import "@elixir-cloud/design/components/badge/index.js";
import "@elixir-cloud/design/components/skeleton/index.js";
import "@elixir-cloud/design/components/card/index.js";
import "@elixir-cloud/design/components/tabs/index.js";
import "@elixir-cloud/design/components/separator/index.js";
import "@elixir-cloud/design/components/code/index.js";
import "@elixir-cloud/design/components/collapsible/index.js";

/** Tasks per page when listing them from `task_logs_url` */
const TASK_PAGE_SIZE = 50;

/**
 * Milliseconds that a file named in system logs, or its download URL, may
 * take to arrive
 */
const RUN_FILE_TIMEOUT = 30000;

/** Bytes of a file named in system logs that are shown at most */
const RUN_FILE_MAX_BYTES = 1024 * 1024;

/** Files named in one task's system logs that are offered at most */
const RUN_FILES_PER_TASK = 20;

/**
 * The schema of a file reference without a media type: its viewer follows
 * the file's extension
 */
const FILE_SCHEMA = { type: "string", "x-ga4gh-file": { kind: "file" } };

/** Lists of more output URLs than this are shown as JSON, not as files */
const MAX_LISTED_FILES = 1000;

/**
 * The profile's viewer for a file URL by its extension, for outputs without
 * an IO schema: HTML reports in a sandboxed frame, CSV and TSV as tables
 */
function viewerByExtension(uri: string): string | undefined {
  const path = uri.split(/[?#]/)[0].toLowerCase();
  if (/\.html?$/.test(path)) return "html-viewer";
  if (/\.(csv|tsv|tab)$/.test(path)) return "table-viewer";
  return undefined;
}

/** A file reference with the viewer that fits `uri`, if any. */
function fileSchemaFor(uri: string): Record<string, unknown> {
  const viewer = viewerByExtension(uri);
  return viewer ? { ...FILE_SCHEMA, "x-ga4gh-ui-widget": viewer } : FILE_SCHEMA;
}

/** HTTP(S) URLs in a line of a log */
const URL_PATTERN = /\bhttps?:\/\/[^\s"'<>`]+/gi;

/** Punctuation after a URL in a sentence, which isn't part of it */
const TRAILING_PUNCTUATION = /[.,;:!?)\]}]+$/;

/** What a file named in system logs shows below its name */
type RunFileView =
  | { status: "loading" }
  | { status: "text"; text: string; extension: string; truncated: boolean }
  | { status: "error"; message: string };

/** The text of a log while it is fetched */
const LOG_LOADING = "Loading...";

/** The start of the text of a log that couldn't be fetched */
const LOG_ERROR = "Error loading log: ";

/**
 * Why a stream of a log shows a note instead of its text: not available
 * yet (the run or task hasn't ended), missing (it has ended), the task
 * didn't run, or the log is empty
 */
type LogNote = "pending" | "missing" | "not-run" | "empty";

/** A stream of a log (`stdout` or `stderr`), with its heading and label */
type LogStream = {
  stream: "stdout" | "stderr";
  heading: string;
  label: string;
};

const LOG_STREAMS: LogStream[] = [
  { stream: "stdout", heading: "Standard Output", label: "standard output" },
  { stream: "stderr", heading: "Standard Error", label: "standard error" },
];

const errorMessage = (err: unknown) =>
  err instanceof Error ? err.message : String(err);

/**
 * @summary Displays details of a single workflow run.
 * @since 0.1.0
 *
 * @property {string} baseUrl - Base URL of the WES instance.
 * @property {string} runId - The ID of the workflow run to display.
 * @property {WesProvider} provider - Custom data provider (optional, overrides baseUrl).
 * @property {unknown} ioSchema - The workflow's GA4GH IO Schema (optional).
 *   With it, the Outputs tab shows the normalised outputs of a run that has
 *   ended, each by its title, description and viewer hint; without it, the
 *   outputs of an ended run that are file URLs `outputProvider` accepts
 *   (or lists of them) as files, other outputs as text or JSON, or the raw
 *   `RunLog.outputs` if none is such a file URL.
 * @property {OutputOptions | Function} outputOptions - What the deployment
 *   knows about where the run keeps its files (`outputDir`, `localDir`,
 *   `files`), or a function of the run log that returns it (also as a
 *   promise), for the output normaliser (optional). Outputs are
 *   normalised again when it changes: pass the same object or function
 *   between renders (e.g. memoised in React).
 * @property {WesOutputProvider} outputProvider - Fetches output files for
 *   viewers and returns download URLs (optional; without it, URIs only).
 * @property {string[]} allowedSchemes - URI schemes of outputs that may be
 *   fetched or downloaded (optional; the default of
 *   `ecc-client-ga4gh-wes-run-output` otherwise). Files named in the system
 *   logs of tasks are offered only with these schemes too, and only if
 *   `outputProvider.accepts()` accepts them.
 *
 * @method refresh - Loads the run log again in place (e.g. on a timer
 *   while the run hasn't ended): logs, also those that weren't available
 *   yet, are fetched again, and tasks listed from `task_logs_url` are
 *   listed again from the first page.
 *
 * @fires ecc-run-log-changed - Fired when run-log data loads (also on
 *   `refresh()`); detail.runLog contains the RunLog.
 */
export class ECCClientGa4ghWesRun extends LitElement {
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

  @property({ type: String, reflect: true, attribute: "base-url" })
  baseUrl = "";

  @property({ type: String, reflect: true, attribute: "run-id" }) runId = "";
  @property({ attribute: false }) provider?: WesProvider;
  @property({ attribute: false }) ioSchema?: unknown;
  @property({ attribute: false }) outputOptions?:
    | OutputOptions
    | ((runLog: RunLog) => OutputOptions | Promise<OutputOptions>);

  @property({ attribute: false }) outputProvider?: WesOutputProvider;
  @property({ attribute: false }) allowedSchemes?: string[];

  /** The normalised outputs of the run, with the schema */
  @state() private normalised?: NormalisedOutputs;
  /** The output schemas of `ioSchema`, by name, as the normaliser read them */
  private declaredOutputs: Record<string, unknown> = {};
  @state() private normalising = false;
  @state() private outputsError?: string;
  /** Why the output element couldn't be loaded, if it couldn't */
  @state() private runOutputLoadError?: string;
  private runOutputLoading?: Promise<unknown>;
  /** Whether outputs listed without an IO schema are shown as raw JSON */
  @state() private outputsAsJson = false;

  /** Number of the latest normalisation, to drop results of older ones */
  private normalisations = 0;

  /** Number of the latest run log request, to drop answers to older ones */
  private runLogRequests = 0;

  @state() private run: RunLog | null = null;
  @state() private loading = false;
  @state() private error: string | null = null;
  @state() private logContents: Record<string, string> = {};
  // Logs of which only the end is shown: the bytes shown and, if known,
  // the size of the whole log
  @state() private logExtents: Record<
    string,
    { shown: number; size?: number }
  > = {};

  // Keys of the logs that a run that hasn't ended doesn't have yet (404)
  @state() private pendingLogs: ReadonlySet<string> = new Set();
  // Files named in system logs that are shown, and their download errors,
  // by task position and URL
  @state() private runFileViews: ReadonlyMap<string, RunFileView> = new Map();
  @state() private runFileErrors: ReadonlyMap<string, string> = new Map();
  // Requests for the files shown, to abort when they are hidden
  private runFileRequests = new Map<string, AbortController>();
  // Number of the latest clearing of the logs, to drop earlier answers
  private logGeneration = 0;
  // Number of the latest clearing of the files of system logs, to drop
  // download URLs for files no longer shown (refresh() keeps them)
  private runFileGeneration = 0;
  // Keys of logs to fetch again when they are next shown (after refresh())
  private staleLogs = new Set<string>();
  // The refresh() on its way, if any
  private refreshing?: Promise<void>;
  // Why the latest refresh() failed; the run stays shown
  @state() private refreshError?: string;
  // The run's tasks: inline `task_logs`, or the pages listed so far from
  // `task_logs_url` (WES 1.1)
  @state() private tasks: TaskLog[] = [];
  @state() private tasksNextPage?: string;
  @state() private tasksLoading = false;
  @state() private tasksNotice?: string;
  // The page token of a listing that failed, to offer a retry (`null`:
  // the first page)
  @state() private tasksRetry?: string | null;
  // Positions of the tasks whose details are open: logs are fetched only
  // for open tasks, not for every task of a page
  @state() private openTasks: ReadonlySet<number> = new Set();

  // Number of the latest task listing, to drop pages of an earlier run
  private taskListings = 0;

  private _provider: WesProvider | null = null;

  protected async firstUpdated(): Promise<void> {
    if (!this.baseUrl && !this.provider) {
      this.error =
        "Please provide either a base URL for the WES API or a custom provider.";
      return;
    }

    if (!this.runId) {
      this.error = "Please provide a run ID.";
      return;
    }

    this.initializeProvider();
    if (this._provider && this.runId) {
      await this.loadRunData();
    }
  }

  protected willUpdate(changed: PropertyValues<this>): void {
    // Files shown, and loads on their way, belong to the old provider
    if (changed.has("outputProvider") && changed.get("outputProvider")) {
      this.clearRunFiles();
    }
    if (
      changed.has("run" as keyof ECCClientGa4ghWesRun) ||
      changed.has("ioSchema") ||
      changed.has("outputOptions")
    ) {
      this.updateOutputs();
    }
  }

  /**
   * Normalises the outputs of the run with the IO schema, if both are set
   * and the run has ended. The normaliser and the output element are
   * loaded on demand, so pages without a schema don't load the validator.
   */
  private async updateOutputs(): Promise<void> {
    this.normalisations += 1;
    const request = this.normalisations;
    const { run, ioSchema, outputOptions } = this;
    this.normalised = undefined;
    this.outputsError = undefined;
    this.normalising = false;
    if (!run || !ioSchema || !FINAL_STATES.includes(run.state)) return;
    this.normalising = true;
    const current = () => request === this.normalisations;
    try {
      const [{ displaySchema, normaliseOutputs, outputProperties }] =
        await Promise.all([
          import("../../io-schema/outputs.js"),
          import("../run-output/index.js"),
        ]);
      const options =
        typeof outputOptions === "function"
          ? await outputOptions(run)
          : outputOptions ?? {};
      const result = await normaliseOutputs(ioSchema, run, options);
      if (current()) {
        this.declaredOutputs = Object.fromEntries(
          Object.entries(outputProperties(ioSchema)).map(([name, schema]) => [
            name,
            displaySchema(ioSchema, schema),
          ])
        );
        this.normalised = result;
      }
    } catch (err) {
      if (current()) {
        this.outputsError = errorMessage(err);
      }
    } finally {
      if (current()) this.normalising = false;
    }
  }

  protected updated(changedProperties: Map<PropertyKey, unknown>): void {
    // Handle provider changes
    if (changedProperties.has("provider")) {
      if (!this.provider && !this.baseUrl) {
        this.invalidateRunLog();
        this.error =
          "Please provide either a base URL for the WES API or a custom provider.";
        return;
      }
      // Only update provider if it's actually different
      if (this.provider !== this._provider) {
        this._provider = this.provider || null;
        if (this.runId) {
          this.loadRunData();
        } else {
          this.invalidateRunLog();
          this.error = "Please provide a run ID.";
        }
      }
      return;
    }

    // Handle baseUrl changes
    if (changedProperties.has("baseUrl") && !this.provider) {
      if (!this.baseUrl) {
        this.invalidateRunLog();
        this.error =
          "Please provide either a base URL for the WES API or a custom provider.";
        return;
      }
      this._provider = new RestWesProvider(this.baseUrl);
      if (this.runId) {
        this.loadRunData();
      }
      return;
    }

    // Handle runId changes
    if (changedProperties.has("runId") && this._provider) {
      if (!this.runId) {
        this.invalidateRunLog();
        this.error = "Please provide a run ID.";
        return;
      }
      this.loadRunData();
    }
  }

  /**
   * Drops the run shown and the answer of any pending run log request,
   * e.g. when the run ID or the provider is cleared.
   */
  private invalidateRunLog(): void {
    this.runLogRequests += 1;
    this.run = null;
    this.refreshError = undefined;
    this.loading = false;
    this.clearLogs();
    this.resetTasks();
  }

  /**
   * Forgets the logs and files fetched so far (and drops answers still on
   * their way), so that they are fetched again when they are shown.
   */
  private clearLogs(): void {
    this.logGeneration += 1;
    this.logContents = {};
    this.logExtents = {};
    this.pendingLogs = new Set();
    this.staleLogs = new Set();
    this.clearRunFiles();
  }

  /** Hides the files of system logs that are shown, aborting their loads. */
  private clearRunFiles(): void {
    this.runFileGeneration += 1;
    this.runFileRequests.forEach((controller) => controller.abort());
    this.runFileRequests = new Map();
    this.runFileViews = new Map();
    this.runFileErrors = new Map();
  }

  disconnectedCallback(): void {
    // Nothing loads for an element that isn't shown; views that were
    // loading would otherwise stay "Loading..." when it is shown again
    this.clearRunFiles();
    super.disconnectedCallback();
  }

  private initializeProvider(): void {
    if (this.provider) {
      this._provider = this.provider;
    } else if (this.baseUrl) {
      this._provider = new RestWesProvider(this.baseUrl);
    } else {
      this._provider = null;
    }
  }

  private async loadRunData(): Promise<void> {
    if (!this._provider || !this.runId) {
      this.invalidateRunLog();
      return;
    }

    this.runLogRequests += 1;
    const request = this.runLogRequests;
    const current = () => request === this.runLogRequests;
    this.loading = true;
    this.error = null;
    this.refreshError = undefined;
    this.run = null;
    this.outputsAsJson = false;
    this.clearLogs();
    this.resetTasks();

    try {
      const runLog = await this._provider.getRunLog(this.runId);
      // A newer request (another run ID or provider) supersedes this one
      if (!current()) return;
      this.run = runLog;
      if (runLog.task_logs && runLog.task_logs.length > 0) {
        this.tasks = runLog.task_logs;
      } else if (runLog.task_logs_url) {
        // Not awaited: the run shows while its tasks load. Pages of an
        // earlier run are dropped by `taskListings`, which resetTasks()
        // bumps, as `runLogRequests` drops run logs of earlier requests
        // eslint-disable-next-line no-void
        void this.loadTasks();
      }
      this.reportRunLog(runLog);
    } catch (err) {
      if (!current()) return;
      this.error =
        err instanceof Error ? err.message : "Failed to load run details";
      // eslint-disable-next-line no-console
      console.error({
        error: this.error,
        breakPoint: "ECCClientGa4ghWesRun.loadRunData",
      });
    } finally {
      if (current()) this.loading = false;
    }
  }

  /**
   * Loads the run log again in place: the tab, the open tasks and the
   * files shown stay. Logs that weren't available yet are fetched again;
   * so are all logs shown while the run hasn't ended (the old text stays
   * until the new one arrives); logs of a run that had already ended are
   * kept. Tasks listed from `task_logs_url` are listed again from the
   * first page (pages after it are dropped). If the run log can't be
   * loaded, the run stays shown with a notice. Without a run shown, or
   * while it loads, it (re)starts loading the run as when the run ID is
   * set.
   */
  async refresh(): Promise<void> {
    const provider = this._provider;
    if (!provider || !this.runId || !this.run || this.loading) {
      await this.loadRunData();
      return;
    }
    // One refresh at a time: a caller on a short timer against a slow
    // service gets the pending one instead of piling up requests
    if (this.refreshing) {
      await this.refreshing;
      return;
    }
    this.refreshing = this.refreshRunLog(provider);
    try {
      await this.refreshing;
    } finally {
      this.refreshing = undefined;
    }
  }

  private async refreshRunLog(provider: WesProvider): Promise<void> {
    this.runLogRequests += 1;
    const request = this.runLogRequests;
    const current = () => request === this.runLogRequests;
    const ended = this.runEnded();
    try {
      const runLog = await provider.getRunLog(this.runId);
      if (!current()) return;
      this.refreshError = undefined;
      this.run = runLog;
      this.markLogsStale(ended);
      this.refreshTasks(runLog);
      this.reportRunLog(runLog);
    } catch (err) {
      if (!current()) return;
      this.refreshError = errorMessage(err);
      // The request number dropped the answers to log fetches on their
      // way: those logs are fetched again (logs of a run that had ended
      // stay as they are)
      this.markLogsStale(true);
    }
  }

  /**
   * Marks logs to fetch again when they are next shown, keeping their
   * text until then: those that weren't available yet, and all of them
   * unless the run had ended before (its logs don't change any more).
   */
  private markLogsStale(ended: boolean): void {
    // Answers to fetches from before the refresh are dropped
    this.logGeneration += 1;
    const keys = Object.keys(this.logContents).filter(
      (key) =>
        !ended ||
        this.pendingLogs.has(key) ||
        // Its answer is dropped with the generation
        this.logContents[key] === LOG_LOADING
    );
    // Added to: marks of logs not shown since an earlier refresh stay
    this.staleLogs = new Set([...this.staleLogs, ...keys]);
    // Fetched again at once: the next render takes them from staleLogs
    this.requestUpdate();
  }

  /** The run's tasks again, after `refresh()`, keeping open tasks open. */
  private refreshTasks(runLog: RunLog): void {
    // Drops pages and logs of listings before the refresh
    this.taskListings += 1;
    this.tasksLoading = false;
    this.tasksNextPage = undefined;
    this.tasksNotice = undefined;
    this.tasksRetry = undefined;
    if (runLog.task_logs && runLog.task_logs.length > 0) {
      this.setTasks(runLog.task_logs);
    } else if (runLog.task_logs_url) {
      // The tasks listed so far stay until the first page replaces them
      // eslint-disable-next-line no-void
      void this.loadTasks(undefined, true);
    } else {
      this.setTasks([]);
    }
  }

  /** Replaces the tasks; open tasks stay open where there still is one. */
  private setTasks(tasks: TaskLog[]): void {
    this.tasks = tasks;
    this.openTasks = new Set(
      [...this.openTasks].filter((index) => index < tasks.length)
    );
  }

  private reportRunLog(runLog: RunLog): void {
    this.dispatchEvent(
      new CustomEvent<EccRunLogChangedEvent["detail"]>("ecc-run-log-changed", {
        detail: { runLog },
        bubbles: true,
        composed: true,
      })
    );
  }

  private resetTasks(): void {
    this.taskListings += 1;
    this.tasks = [];
    this.tasksNextPage = undefined;
    this.tasksLoading = false;
    this.tasksNotice = undefined;
    this.tasksRetry = undefined;
    this.openTasks = new Set();
  }

  /**
   * Lists the next page of the run's tasks (WES 1.1 `task_logs_url`), or,
   * with `replace`, the first page in place of the tasks listed so far.
   */
  private async loadTasks(pageToken?: string, replace = false): Promise<void> {
    const provider = this._provider;
    // One page at a time: a second click before the button is disabled
    // would list the same page again
    if (!provider || !this.run || this.tasksLoading) return;
    if (!provider.listRunTasks) {
      this.tasksNotice =
        "The run lists its tasks at task_logs_url, but this provider can't list them (listRunTasks).";
      return;
    }
    const listing = this.taskListings;
    this.tasksLoading = true;
    this.tasksNotice = undefined;
    this.tasksRetry = undefined;
    try {
      const page = await provider.listRunTasks(
        this.run.run_id,
        TASK_PAGE_SIZE,
        pageToken
      );
      if (listing !== this.taskListings) return;
      if (replace) this.setTasks(page.task_logs ?? []);
      else this.tasks = [...this.tasks, ...(page.task_logs ?? [])];
      this.tasksNextPage = page.next_page_token || undefined;
    } catch (err) {
      if (listing !== this.taskListings) return;
      // A retry lists the first page again, after no tasks
      if (replace) this.setTasks([]);
      this.tasksNotice = `The run's tasks couldn't be listed: ${errorMessage(
        err
      )}`;
      this.tasksRetry = pageToken ?? null;
    } finally {
      if (listing === this.taskListings) this.tasksLoading = false;
    }
  }

  private static getStateInfo(runState: State): {
    variant: "default" | "secondary" | "destructive" | "outline";
    label: string;
  } {
    const stateInfo: Record<
      State,
      {
        variant: "default" | "secondary" | "destructive" | "outline";
        label: string;
      }
    > = {
      UNKNOWN: { variant: "outline", label: "Unknown" },
      QUEUED: { variant: "secondary", label: "Queued" },
      INITIALIZING: { variant: "secondary", label: "Initializing" },
      RUNNING: { variant: "default", label: "Running" },
      PAUSED: { variant: "outline", label: "Paused" },
      COMPLETE: { variant: "default", label: "Complete" },
      EXECUTOR_ERROR: { variant: "destructive", label: "Executor Error" },
      SYSTEM_ERROR: { variant: "destructive", label: "System Error" },
      CANCELED: { variant: "outline", label: "Canceled" },
      CANCELING: { variant: "outline", label: "Canceling" },
    };

    return stateInfo[runState] || { variant: "outline", label: runState };
  }

  private static formatDateTime(dateTime: string | null | undefined): string {
    if (!dateTime) return "N/A";

    try {
      const date = new Date(dateTime);
      if (Number.isNaN(date.getTime())) return dateTime; // Return original if invalid

      return date.toLocaleString();
    } catch {
      return dateTime; // Return original if parsing fails
    }
  }

  private static getTimeDuration(
    startTime: string | null | undefined,
    endTime: string | null | undefined
  ): string {
    if (!startTime || !endTime) return "";

    try {
      const start = new Date(startTime);
      const end = new Date(endTime);
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()))
        return "";

      const diffInMinutes = Math.round(
        (end.getTime() - start.getTime()) / 60000
      );
      const diffInSeconds = Math.round(
        (end.getTime() - start.getTime()) / 1000
      );

      if (diffInMinutes < 1) {
        return `${diffInSeconds}s`;
      }
      if (diffInMinutes < 60) {
        const remainingSeconds = diffInSeconds % 60;
        return remainingSeconds > 0
          ? `${diffInMinutes}m ${remainingSeconds}s`
          : `${diffInMinutes}m`;
      }
      const hours = Math.floor(diffInMinutes / 60);
      const remainingMinutes = diffInMinutes % 60;
      return remainingMinutes > 0
        ? `${hours}h ${remainingMinutes}m`
        : `${hours}h`;
    } catch {
      return "";
    }
  }

  private renderRunHeader() {
    if (!this.run) return html``;

    return html`
      <div class="mb-6">
        <div class="w-full flex flex-col gap-2">
          <div class="flex flex-col md:flex-row md:items-center gap-2">
            <h2 class="text-xl truncate" title=${this.run.run_id}>
              ${this.run.run_id}
            </h2>
          </div>

          <div class="flex flex-wrap gap-2 items-center">
            ${(() => {
              const stateInfo = ECCClientGa4ghWesRun.getStateInfo(
                this.run.state
              );
              return html`
                <ecc-utils-design-badge variant=${stateInfo.variant}>
                  ${stateInfo.label}
                </ecc-utils-design-badge>
              `;
            })()}
            <ecc-utils-design-badge variant="outline">
              ${this.run.request.workflow_type}
            </ecc-utils-design-badge>
          </div>
        </div>
      </div>
    `;
  }

  static renderLoading() {
    return html`
      <div class="space-y-6">
        <!-- Run header skeleton -->
        <div class="mb-6">
          <div class="flex flex-col gap-2">
            <div class="flex flex-col md:flex-row md:items-center gap-2">
              <ecc-utils-design-skeleton
                class="part:h-10 part:w-64"
              ></ecc-utils-design-skeleton>
            </div>
            <div class="flex flex-wrap gap-2 mt-2">
              <ecc-utils-design-skeleton
                class="part:h-6 part:w-24"
              ></ecc-utils-design-skeleton>
              <ecc-utils-design-skeleton
                class="part:h-6 part:w-20"
              ></ecc-utils-design-skeleton>
            </div>
          </div>
        </div>

        <!-- Tabs skeleton -->
        <ecc-utils-design-skeleton
          class="part:h-10 part:w-full"
        ></ecc-utils-design-skeleton>

        <!-- Tab content skeleton -->
        <div class="mt-4">
          <div class="flex flex-col gap-4">
            <!-- Run information section -->
            <div>
              <ecc-utils-design-skeleton
                class="part:h-6 part:w-48 part:mb-3"
              ></ecc-utils-design-skeleton>
              <div class="flex flex-col gap-3">
                <ecc-utils-design-skeleton
                  class="part:h-4 part:w-full"
                ></ecc-utils-design-skeleton>
                <ecc-utils-design-skeleton
                  class="part:h-4 part:w-full"
                ></ecc-utils-design-skeleton>
                <ecc-utils-design-skeleton
                  class="part:h-4 part:w-3/4"
                ></ecc-utils-design-skeleton>
              </div>
            </div>

            <ecc-utils-design-separator></ecc-utils-design-separator>

            <!-- Run details section -->
            <div>
              <ecc-utils-design-skeleton
                class="part:h-6 part:w-48 part:mb-3"
              ></ecc-utils-design-skeleton>
              <div class="flex flex-col gap-2">
                <div class="flex justify-between">
                  <ecc-utils-design-skeleton
                    class="part:h-4 part:w-32"
                  ></ecc-utils-design-skeleton>
                  <ecc-utils-design-skeleton
                    class="part:h-4 part:w-48"
                  ></ecc-utils-design-skeleton>
                </div>
                <ecc-utils-design-separator></ecc-utils-design-separator>
                <div class="flex justify-between">
                  <ecc-utils-design-skeleton
                    class="part:h-4 part:w-32"
                  ></ecc-utils-design-skeleton>
                  <ecc-utils-design-skeleton
                    class="part:h-4 part:w-40"
                  ></ecc-utils-design-skeleton>
                </div>
                <ecc-utils-design-separator></ecc-utils-design-separator>
                <div class="flex justify-between">
                  <ecc-utils-design-skeleton
                    class="part:h-4 part:w-32"
                  ></ecc-utils-design-skeleton>
                  <ecc-utils-design-skeleton
                    class="part:h-4 part:w-56"
                  ></ecc-utils-design-skeleton>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  private renderOverviewTab() {
    if (!this.run) return html``;
    const { request } = this.run;

    return html`
      <div class="mt-4">
        <div class="flex flex-col gap-4 text-sm">
          <div class="flex flex-col gap-2">
            <div class="font-bold text-base">Run Information</div>
            <div class="flex flex-col gap-3">
              <div>
                <dl class="flex flex-col gap-2">
                  <div class="flex flex-row gap-2 w-full justify-between">
                    <dt class="text-muted-foreground">Run ID</dt>
                    <dd class="font-mono break-all">${this.run.run_id}</dd>
                  </div>
                  <ecc-utils-design-separator></ecc-utils-design-separator>
                  <div class="flex flex-row gap-2 w-full justify-between">
                    <dt class="text-muted-foreground">State</dt>
                    <dd>
                      ${(() => {
                        const stateInfo = ECCClientGa4ghWesRun.getStateInfo(
                          this.run.state
                        );
                        return html`
                          <ecc-utils-design-badge variant=${stateInfo.variant}>
                            ${stateInfo.label}
                          </ecc-utils-design-badge>
                        `;
                      })()}
                    </dd>
                  </div>
                  <ecc-utils-design-separator></ecc-utils-design-separator>
                  <div class="flex flex-row gap-2 w-full justify-between">
                    <dt class="text-muted-foreground">Workflow Type</dt>
                    <dd>
                      ${request.workflow_type}
                      (${request.workflow_type_version})
                    </dd>
                  </div>
                  <ecc-utils-design-separator></ecc-utils-design-separator>
                  <div class="flex flex-row gap-2 w-full justify-between">
                    <dt class="text-muted-foreground">Workflow URL</dt>
                    <dd>
                      <a
                        href="${request.workflow_url}"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="text-primary hover:underline break-all"
                      >
                        ${request.workflow_url}
                      </a>
                    </dd>
                  </div>
                </dl>
              </div>

              <ecc-utils-design-separator></ecc-utils-design-separator>
            </div>
          </div>

          <!-- Workflow Parameters Section -->
          <div class="flex flex-col gap-3">
            <div class="font-bold text-base">Workflow Parameters</div>
            <div class="flex flex-col gap-3">
              <div>
                <h4 class="font-medium mb-2">Parameters</h4>
                <ecc-utils-design-code
                  value=${JSON.stringify(request.workflow_params, null, 2)}
                  extension="json"
                  class="part:h-[300px]"
                  disabled
                ></ecc-utils-design-code>
              </div>

              ${request.workflow_engine_parameters
                ? html`
                    <div>
                      <h4 class="font-medium mb-2">Engine Parameters</h4>
                      <ecc-utils-design-code
                        value=${JSON.stringify(
                          request.workflow_engine_parameters,
                          null,
                          2
                        )}
                        extension="json"
                        class="part:h-[200px]"
                        disabled
                      ></ecc-utils-design-code>
                    </div>
                  `
                : ""}
            </div>
          </div>

          <!-- Tags Section -->
          ${request.tags
            ? (() => {
                let tagsObj: Record<string, string> | null = null;
                if (typeof request.tags === "string") {
                  try {
                    tagsObj = JSON.parse(request.tags);
                  } catch {
                    tagsObj = null;
                  }
                } else if (
                  typeof request.tags === "object" &&
                  request.tags !== null
                ) {
                  tagsObj = request.tags;
                }
                return tagsObj
                  ? html`
                      <div class="flex flex-col gap-3">
                        <div class="font-bold text-base">Tags</div>
                        <div class="flex flex-wrap gap-2">
                          ${Object.entries(tagsObj).map(
                            ([key, value]) => html`
                              <ecc-utils-design-badge variant="outline"
                                >${key}: ${value}</ecc-utils-design-badge
                              >
                            `
                          )}
                        </div>
                      </div>
                    `
                  : "";
              })()
            : ""}
        </div>
      </div>
    `;
  }

  private static isProbablyUrl(value: string): boolean {
    try {
      const url = new URL(value);
      return url.protocol === "http:" || url.protocol === "https:";
    } catch {
      return false;
    }
  }

  /**
   * The text of a log stream that has a value: its text if it was
   * fetched (or given inline), else "Loading..." while it is fetched.
   * `ended` tells whether the run or task has ended, for a 404.
   */
  private resolveLogContent(
    raw: string,
    key: string,
    ended: () => boolean
  ): string {
    const cached = this.logContents[key];
    const stale = this.staleLogs.delete(key);
    if (cached !== undefined && !stale) return cached;
    if (ECCClientGa4ghWesRun.isProbablyUrl(raw)) {
      // A stale log keeps its text until the new one arrives
      if (cached === undefined) {
        this.logContents = { ...this.logContents, [key]: LOG_LOADING };
      }
      // Fire-and-forget fetch
      this.fetchLogUrlToCache(raw, key, ended);
      return this.logContents[key];
    }
    // Raw inline content
    this.logContents = { ...this.logContents, [key]: raw };
    return raw;
  }

  private async fetchLogUrlToCache(
    url: string,
    key: string,
    ended: () => boolean
  ): Promise<void> {
    // Keys are positions (e.g. `task_logs-0-stdout`): a log of an earlier
    // run, task listing or refresh must not fill the same key of the
    // current one
    const { runLogRequests, taskListings, logGeneration } = this;
    const current = () =>
      runLogRequests === this.runLogRequests &&
      taskListings === this.taskListings &&
      logGeneration === this.logGeneration;
    // Text loaded before (a refresh fetches it again): kept if this fetch
    // fails, rather than replaced by the error
    const previous = this.logContents[key];
    const loadedBefore =
      previous !== undefined &&
      previous !== LOG_LOADING &&
      !this.pendingLogs.has(key) &&
      !previous.startsWith(LOG_ERROR);
    try {
      let text: string;
      let extent: LogText | undefined;
      if (this._provider?.getLog) {
        // E.g. with the service's authorization for its own log URLs
        const answer = await this._provider.getLog(url);
        if (typeof answer === "string") {
          text = answer;
        } else {
          extent = answer;
          text = String(answer?.text ?? "");
        }
      } else {
        const response = await fetch(url, { credentials: "omit" });
        if (!response.ok) throw HttpError.fromResponse(response);
        text = await response.text();
      }
      if (!current()) return;
      this.logContents = { ...this.logContents, [key]: text };
      const extents = { ...this.logExtents };
      delete extents[key];
      if (extent?.truncated === true) {
        const { size } = extent;
        extents[key] = {
          shown: new TextEncoder().encode(text).length,
          size:
            typeof size === "number" && Number.isFinite(size) && size >= 0
              ? size
              : undefined,
        };
      }
      this.logExtents = extents;
      if (this.pendingLogs.has(key)) {
        const pending = new Set(this.pendingLogs);
        pending.delete(key);
        this.pendingLogs = pending;
      }
    } catch (err) {
      if (!current()) return;
      // A run or task that hasn't ended may not have written the log yet:
      // shown as such, and fetched again on refresh()
      if (statusOf(err) === 404 && !ended()) {
        this.pendingLogs = new Set(this.pendingLogs).add(key);
        this.logContents = { ...this.logContents, [key]: "" };
        this.dropLogExtent(key);
        return;
      }
      if (this.pendingLogs.has(key)) {
        const pending = new Set(this.pendingLogs);
        pending.delete(key);
        this.pendingLogs = pending;
      } else if (loadedBefore) {
        return;
      }
      this.logContents = {
        ...this.logContents,
        [key]: `${LOG_ERROR}${errorMessage(err)}`,
      };
      this.dropLogExtent(key);
    }
  }

  /** Forgets that the log under `key` was shortened. */
  private dropLogExtent(key: string): void {
    if (!(key in this.logExtents)) return;
    const extents = { ...this.logExtents };
    delete extents[key];
    this.logExtents = extents;
  }

  /**
   * Loads the output element once, as with a schema (it upgrades when
   * defined); if that fails, the outputs are shown as JSON with a notice.
   */
  private loadRunOutput(): void {
    this.runOutputLoading ??= import("../run-output/index.js").catch(
      (err: unknown) => {
        this.runOutputLoading = undefined;
        this.runOutputLoadError = errorMessage(err);
      }
    );
  }

  /** The allowed URI schemes: `allowedSchemes`, or the default. */
  private schemes(): readonly string[] {
    // Entries that aren't text (from JavaScript) are left out
    return Array.isArray(this.allowedSchemes)
      ? this.allowedSchemes.filter(
          (scheme): scheme is string => typeof scheme === "string"
        )
      : DEFAULT_ALLOWED_SCHEMES;
  }

  /** Whether the run shown is in a final state. */
  private runEnded(): boolean {
    return !!this.run && FINAL_STATES.includes(this.run.state);
  }

  /** A hint for a log value that isn't a URL (WES gives URLs). */
  private static renderLogHint(value: string | undefined) {
    return value && !ECCClientGa4ghWesRun.isProbablyUrl(value)
      ? html`<p class="text-xs text-muted-foreground" data-log-hint>
          The service gave this log as text, not as a URL; it is shown as given.
        </p>`
      : nothing;
  }

  /**
   * Task details beyond those of a log: ID, TES task, system logs, and,
   * for an open task, the files that the system logs name.
   */
  private renderTaskDetails(task: TaskLog, index: number, open: boolean) {
    const tesUri = task.tes_uri;
    return html`
      <dl class="flex flex-col gap-2 text-sm mb-4">
        ${task.id
          ? html`<div class="flex flex-row gap-2 w-full justify-between">
              <dt class="text-muted-foreground">Task ID</dt>
              <dd>${task.id}</dd>
            </div>`
          : nothing}
        ${tesUri
          ? html`<div class="flex flex-row gap-2 w-full justify-between">
              <dt class="text-muted-foreground">TES task</dt>
              <!-- As text, not a link: the task may belong to a gateway,
              which the user's credentials can't read it from -->
              <dd class="break-all" data-tes-uri>${tesUri}</dd>
            </div>`
          : nothing}
      </dl>
      ${task.system_logs && task.system_logs.length > 0
        ? html`<div class="flex flex-col gap-2 mb-4">
            <div class="font-bold text-base">System Logs</div>
            <ecc-utils-design-code
              data-system-logs
              value=${task.system_logs.join("\n")}
              extension="log"
              class="part:h-[150px]"
              disabled
            ></ecc-utils-design-code>
            ${open ? this.renderRunFiles(index, task.system_logs) : nothing}
          </div>`
        : nothing}
    `;
  }

  /**
   * The HTTP(S) URLs in log lines that the output provider accepts and
   * whose scheme is allowed, each once, at most `RUN_FILES_PER_TASK`.
   */
  private runFileUrls(lines: string[]): string[] {
    const provider = this.outputProvider;
    if (typeof provider?.accepts !== "function") return [];
    const schemes = this.schemes();
    const found = new Set<string>();
    const candidates = lines.flatMap(
      (line) => String(line).match(URL_PATTERN) ?? []
    );
    for (const candidate of candidates) {
      if (found.size >= RUN_FILES_PER_TASK) break;
      const url = candidate.replace(TRAILING_PUNCTUATION, "");
      if (!found.has(url) && checkOutputUri(url, schemes) === null) {
        let accepted = false;
        try {
          accepted =
            provider.accepts(url, { runId: this.run?.run_id ?? "" }) === true;
        } catch {
          // A provider that fails to decide accepts nothing
        }
        if (accepted) found.add(url);
      }
    }
    return [...found];
  }

  /** The files that a task's system logs name, to view or download. */
  private renderRunFiles(index: number, lines: string[]) {
    const urls = this.runFileUrls(lines);
    if (urls.length === 0) return nothing;
    return html`<div class="flex flex-col gap-2" data-run-files>
      <div class="font-medium">Files in the system logs</div>
      <p class="text-xs text-muted-foreground" data-system-logs-hint>
        URLs in the system logs may need your login and not open in a browser on
        their own: view or download those files from this list.
      </p>
      <ul class="flex flex-col gap-2">
        ${urls.map((url) => this.renderRunFile(`${index} ${url}`, url))}
      </ul>
    </div>`;
  }

  private renderRunFile(key: string, url: string) {
    const view = this.runFileViews.get(key);
    const downloadError = this.runFileErrors.get(key);
    return html`<li class="flex flex-col gap-1 text-sm" data-run-file=${url}>
      <div class="flex flex-row flex-wrap items-center gap-2">
        <span
          class="font-mono break-all flex-1 min-w-0"
          title=${url}
          data-run-file-label
          >${runFileLabel(url)}</span
        >
        <ecc-utils-design-button
          size="sm"
          variant="outline"
          data-run-file-view
          @click=${() => this.toggleRunFile(key, url)}
          >${view ? "Hide" : "View"}</ecc-utils-design-button
        >
        <ecc-utils-design-button
          size="sm"
          variant="outline"
          data-run-file-download
          @click=${() => this.downloadRunFile(key, url)}
          >Download</ecc-utils-design-button
        >
      </div>
      ${view?.status === "loading"
        ? html`<p class="text-muted-foreground" data-run-file-loading>
            Loading...
          </p>`
        : nothing}
      ${view?.status === "text"
        ? html`<ecc-utils-design-code
              data-run-file-content
              value=${view.text}
              extension=${view.extension}
              class="part:h-[200px]"
              disabled
            ></ecc-utils-design-code>
            ${view.truncated
              ? html`<p class="text-xs text-muted-foreground">
                  Only the first ${RUN_FILE_MAX_BYTES} bytes are shown: download
                  the file for all of it.
                </p>`
              : nothing}`
        : nothing}
      ${view?.status === "error"
        ? html`<p class="text-destructive" data-run-file-error>
            The file can't be shown: ${view.message}
          </p>`
        : nothing}
      ${downloadError
        ? html`<p class="text-destructive" data-run-file-error>
            ${downloadError}
          </p>`
        : nothing}
    </li>`;
  }

  /** Rejects with a timeout if `promise` takes longer than files may. */
  private static withTimeout<T>(
    promise: Promise<T>,
    onTimeout?: () => void
  ): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        onTimeout?.();
        reject(new Error("no answer in time"));
      }, RUN_FILE_TIMEOUT);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
  }

  /** Shows a file named in system logs, or hides it if it is shown. */
  private async toggleRunFile(key: string, url: string): Promise<void> {
    const views = new Map(this.runFileViews);
    this.runFileRequests.get(key)?.abort();
    this.runFileRequests.delete(key);
    if (views.delete(key)) {
      this.runFileViews = views;
      return;
    }
    const provider = this.outputProvider;
    if (!provider) return;
    const loading: RunFileView = { status: "loading" };
    this.runFileViews = views.set(key, loading);
    const controller = new AbortController();
    this.runFileRequests.set(key, controller);
    let view: RunFileView;
    try {
      const response = await ECCClientGa4ghWesRun.withTimeout(
        provider.fetchOutput(url, { signal: controller.signal }),
        () => controller.abort()
      );
      if (!response.ok) throw HttpError.fromResponse(response);
      const { text, truncated } = await ECCClientGa4ghWesRun.withTimeout(
        readLimitedText(response, RUN_FILE_MAX_BYTES),
        () => controller.abort()
      );
      view = {
        status: "text",
        ...ECCClientGa4ghWesRun.formatFile(url, text),
        truncated,
      };
    } catch (err) {
      view = { status: "error", message: errorMessage(err) };
    }
    // Hidden, shown again, or cleared meanwhile
    if (this.runFileViews.get(key) !== loading) return;
    this.runFileRequests.delete(key);
    this.runFileViews = new Map(this.runFileViews).set(key, view);
  }

  /** The text of a file for the code viewer: JSON indented. */
  private static formatFile(
    url: string,
    text: string
  ): { text: string; extension: string } {
    const json = /\.json$/i.test(fileName(url));
    if (json) {
      try {
        return {
          text: JSON.stringify(JSON.parse(text), null, 2),
          extension: "json",
        };
      } catch {
        // Not valid JSON (or cut): shown as it is
      }
    }
    return { text, extension: json ? "json" : "log" };
  }

  /** Downloads a file named in system logs, by the provider's URL. */
  private async downloadRunFile(key: string, url: string): Promise<void> {
    const { runFileGeneration } = this;
    const errors = new Map(this.runFileErrors);
    errors.delete(key);
    this.runFileErrors = errors;
    try {
      const provider = this.outputProvider;
      if (!provider) throw new Error("no output provider is set");
      const link = await ECCClientGa4ghWesRun.withTimeout(
        provider.getDownloadUrl(url)
      );
      if (runFileGeneration !== this.runFileGeneration) return;
      const anchor = document.createElement("a");
      anchor.href = downloadLinkOf(link).url;
      anchor.download = "";
      anchor.rel = "noopener noreferrer";
      this.renderRoot.appendChild(anchor);
      anchor.click();
      anchor.remove();
    } catch (err) {
      if (runFileGeneration !== this.runFileGeneration) return;
      this.runFileErrors = new Map(this.runFileErrors).set(
        key,
        `Download failed: ${errorMessage(err)}`
      );
    }
  }

  /** A stream of a log shown as a note: not an error, not its text. */
  private static renderLogNote(
    { stream, label }: LogStream,
    note: LogNote
  ): ReturnType<typeof html> {
    const texts: Record<LogNote, string> = {
      pending: "Log not available yet.",
      missing: `No ${label}.`,
      "not-run": "No output: the task didn't run.",
      empty: "The log is empty.",
    };
    return html`<p
      class="text-sm text-muted-foreground"
      data-log-note=${note}
      data-log-stream=${stream}
      ?data-log-pending=${note === "pending"}
    >
      ${texts[note]}
    </p>`;
  }

  /**
   * One stream of a log: its text, or a note if the run or task hasn't
   * written it yet, has none, didn't run, or the log is empty.
   */
  private renderLogStream(
    log: Log,
    keyPrefix: string,
    stream: LogStream,
    isTask: boolean
  ) {
    const raw = log[stream.stream];
    // A task has ended when the run has, or when it has an end time
    const ended = () => this.runEnded() || (isTask && !!log.end_time);
    let note: LogNote | undefined;
    let value = "";
    // With the value: a task that takes another's position (e.g. when
    // refresh() lists the tasks again) gets its own log, not the cached one;
    // and a task that has ended since gets it again, judged as ended (a
    // fetch started before the new task list arrived judged it as running)
    // (serialised, so that no value can make two keys alike)
    const key = JSON.stringify([
      keyPrefix,
      stream.stream,
      raw ?? null,
      isTask && !!log.end_time,
    ]);
    if (!raw) {
      if (!ended()) note = "pending";
      // A task without a start time never ran (e.g. a system error first)
      else if (isTask && !log.start_time) note = "not-run";
      else note = "missing";
    } else {
      value = this.resolveLogContent(raw, key, ended);
      if (this.pendingLogs.has(key)) note = "pending";
      // Blank only for a loaded log without text (also only whitespace):
      // loading is LOG_LOADING, and a pending log is caught above
      else if (value.trim() === "") note = "empty";
    }
    const extent = note ? undefined : this.logExtents[key];
    // The whole log, through the output provider, once it is there
    const downloadable = !!raw && note !== "pending" && this.isRunFile(raw);
    // Errors share the map of files in system logs, whose keys start with
    // a task index, never with "log "
    const downloadKey = `log ${key}`;
    const downloadError = this.runFileErrors.get(downloadKey);
    return html`${ECCClientGa4ghWesRun.renderLogHint(raw)}
      <div>
        <div class="flex flex-row items-center justify-between gap-2 mb-2">
          <h4 class="font-medium">${stream.heading}</h4>
          ${downloadable
            ? html`<ecc-utils-design-button
                size="sm"
                variant="outline"
                data-log-download
                data-log-stream=${stream.stream}
                @click=${() => this.downloadRunFile(downloadKey, raw)}
                >Download</ecc-utils-design-button
              >`
            : nothing}
        </div>
        ${note
          ? ECCClientGa4ghWesRun.renderLogNote(stream, note)
          : html`<ecc-utils-design-code
              ?data-stdout=${stream.stream === "stdout"}
              ?data-stderr=${stream.stream === "stderr"}
              value=${value}
              extension="log"
              class="part:h-[300px]"
              disabled
            ></ecc-utils-design-code>`}
        ${extent
          ? html`<p
              class="text-xs text-muted-foreground mt-1"
              data-log-truncated
              data-log-stream=${stream.stream}
            >
              ${ECCClientGa4ghWesRun.truncationText(extent)}
            </p>`
          : nothing}
        ${downloadError
          ? html`<p
              class="text-sm text-destructive mt-1"
              data-log-download-error
              data-log-stream=${stream.stream}
            >
              ${downloadError}
            </p>`
          : nothing}
      </div>`;
  }

  /** What a pane says when it shows only the end of a log. */
  private static truncationText(extent: {
    shown: number;
    size?: number;
  }): string {
    // Whole KiB from 10 KiB on, one decimal below, never 0 for some bytes
    const kib = (bytes: number) => {
      const value = bytes / 1024;
      if (value >= 10) return String(Math.round(value));
      return String(Math.max(Math.round(value * 10) / 10, bytes > 0 ? 0.1 : 0));
    };
    // A size below what is shown is not the whole log's
    return extent.size === undefined || extent.size < extent.shown
      ? "Showing only the end of the log."
      : `Showing the last ${kib(extent.shown)} KiB of ${kib(extent.size)} KiB.`;
  }

  private renderLog(log: Log, keyPrefix: string, isTask = false) {
    return html`
      <div class="space-y-4 text-sm">
        <div class="flex flex-col gap-2">
          <div class="font-bold text-base">Log Information</div>
          <div class="flex flex-col gap-3">
            <div>
              <dl class="flex flex-col gap-2">
                ${log.name
                  ? html`
                      <div class="flex flex-row gap-2 w-full justify-between">
                        <dt class="text-muted-foreground">Name</dt>
                        <dd>${log.name}</dd>
                      </div>
                      <ecc-utils-design-separator></ecc-utils-design-separator>
                    `
                  : ""}
                <div class="flex flex-row gap-2 w-full justify-between">
                  <dt class="text-muted-foreground">Start Time</dt>
                  <dd>
                    ${ECCClientGa4ghWesRun.formatDateTime(log.start_time)}
                  </dd>
                </div>
                <ecc-utils-design-separator></ecc-utils-design-separator>
                <div class="flex flex-row gap-2 w-full justify-between">
                  <dt class="text-muted-foreground">End Time</dt>
                  <dd>${ECCClientGa4ghWesRun.formatDateTime(log.end_time)}</dd>
                </div>
                <ecc-utils-design-separator></ecc-utils-design-separator>
                <div class="flex flex-row gap-2 w-full justify-between">
                  <dt class="text-muted-foreground">Exit Code</dt>
                  <dd>
                    ${log.exit_code !== undefined ? log.exit_code : "N/A"}
                  </dd>
                </div>
              </dl>
            </div>

            <ecc-utils-design-separator></ecc-utils-design-separator>
          </div>
        </div>

        ${log.cmd && log.cmd.length > 0
          ? html`
              <div class="flex flex-col gap-3">
                <div class="font-bold text-base">Command</div>
                <ecc-utils-design-code
                  value=${log.cmd.join(" ")}
                  extension="sh"
                  disabled
                  class="part:h-[40px]"
                ></ecc-utils-design-code>
              </div>
            `
          : ""}

        <div class="flex flex-col gap-3">
          <div class="font-bold text-base">Output Logs</div>
          <div class="flex flex-col gap-3">
            ${LOG_STREAMS.map((stream) =>
              this.renderLogStream(log, keyPrefix, stream, isTask)
            )}
          </div>
        </div>
      </div>
    `;
  }

  private renderRunLogTab() {
    if (!this.run || !this.run.run_log) {
      return html`
        <div class="mt-4">
          <ecc-utils-design-card>
            <ecc-utils-design-card-content>
              <p class="text-muted-foreground">No run log available.</p>
            </ecc-utils-design-card-content>
          </ecc-utils-design-card>
        </div>
      `;
    }
    return html`<div class="mt-4">
      ${this.renderLog(this.run.run_log, "run_log")}
    </div>`;
  }

  private renderTaskLogsTab() {
    return html`
      <div class="mt-4 space-y-2">
        ${this.tasks.length === 0 && !this.tasksNotice
          ? html`<ecc-utils-design-card>
              <ecc-utils-design-card-content>
                ${this.tasksLoading
                  ? html`<p class="text-muted-foreground" data-tasks-loading>
                      Loading the tasks...
                    </p>`
                  : html`<p class="text-muted-foreground" data-tasks-empty>
                      No task logs available.
                    </p>`}
              </ecc-utils-design-card-content>
            </ecc-utils-design-card>`
          : nothing}
        ${this.tasks.map((task, index) => {
          const label = task.name || task.id || `Task ${index + 1}`;
          const open = this.openTasks.has(index);
          // Keys by position: pages are appended, so positions stay
          return html`
            <ecc-utils-design-collapsible
              data-task=${label}
              @ecc-collapsible-toggled=${(
                event: CustomEvent<{
                  open: boolean;
                }>
              ) => this.toggleTask(index, event.detail.open)}
            >
              <ecc-utils-design-collapsible-trigger class="part:w-full">
                <div
                  class="flex items-center justify-between font-medium p-2 border rounded-md"
                >
                  <span>${label}</span>
                  <span class="text-sm text-muted-foreground"
                    >Click to expand</span
                  >
                </div>
              </ecc-utils-design-collapsible-trigger>
              <ecc-utils-design-collapsible-content>
                <div class="p-4 border border-t-0 rounded-b-md">
                  ${this.renderTaskDetails(task, index, open)}
                  ${open
                    ? this.renderLog(task, `task_logs-${index}`, true)
                    : nothing}
                </div>
              </ecc-utils-design-collapsible-content>
            </ecc-utils-design-collapsible>
          `;
        })}
        ${this.tasksNotice
          ? html`<p class="text-sm text-destructive" data-tasks-notice>
              ${this.tasksNotice}
            </p>`
          : nothing}
        ${this.tasksRetry !== undefined
          ? html`<ecc-utils-design-button
              variant="outline"
              data-tasks-retry
              ?disabled=${this.tasksLoading}
              @click=${() => this.loadTasks(this.tasksRetry ?? undefined)}
              >Try again</ecc-utils-design-button
            >`
          : nothing}
        ${this.tasksNextPage
          ? html`<ecc-utils-design-button
              variant="outline"
              data-load-more
              ?disabled=${this.tasksLoading}
              @click=${() => this.loadTasks(this.tasksNextPage)}
              >${this.tasksLoading
                ? "Loading..."
                : "Load more tasks"}</ecc-utils-design-button
            >`
          : nothing}
      </div>
    `;
  }

  /** Records whether a task's details are open (its logs load then). */
  private toggleTask(index: number, open: boolean): void {
    const openTasks = new Set(this.openTasks);
    if (open) openTasks.add(index);
    else openTasks.delete(index);
    this.openTasks = openTasks;
  }

  private renderRawOutputs() {
    return html`
      <ecc-utils-design-code
        value=${JSON.stringify(this.run?.outputs ?? null, null, 2)}
        extension="json"
        class="part:h-[500px]"
        disabled
        data-raw-outputs
      ></ecc-utils-design-code>
    `;
  }

  private static renderNotice(
    kind: string,
    text: unknown,
    destructive = false
  ) {
    return html`<div
      class="rounded-md border p-3 text-sm ${destructive
        ? "border-destructive bg-destructive/10 text-destructive"
        : "bg-muted text-muted-foreground"}"
      data-notice=${kind}
    >
      ${text}
    </div>`;
  }

  /** One output, as `ecc-client-ga4gh-wes-run-output` shows it. */
  private renderOutput(name: string, schema: unknown, value: unknown) {
    return html`<ecc-client-ga4gh-wes-run-output
      .name=${name}
      .schema=${schema as Record<string, unknown>}
      .value=${value}
      .provider=${this.outputProvider}
      .allowedSchemes=${[...this.schemes()]}
    ></ecc-client-ga4gh-wes-run-output>`;
  }

  /** The reports of the normaliser that the user should know about. */
  private static renderReports(result: NormalisedOutputs) {
    const notices: unknown[] = [];
    const list = (items: string[]) => items.join(", ");
    if (result.conformance === "partial") {
      notices.push(
        ECCClientGa4ghWesRun.renderNotice(
          "partial",
          `The run didn't complete (${result.state}): these outputs were produced, and may be incomplete.`,
          true
        )
      );
    }
    if (result.conformance === "non-conformant") {
      notices.push(
        ECCClientGa4ghWesRun.renderNotice(
          "non-conformant",
          html`The outputs don't match the workflow's schema:
            <ul class="list-disc pl-5" data-errors>
              ${result.errors.map(
                (error) =>
                  html`<li>
                    <code>${error.pointer || "/"}</code>: ${error.message}
                  </li>`
              )}
            </ul>`,
          true
        )
      );
    }
    const removed = Object.keys(result.removed);
    if (removed.length) {
      notices.push(
        ECCClientGa4ghWesRun.renderNotice(
          "removed",
          `Left out, as their values are invalid: ${list(removed)}.`
        )
      );
    }
    const ambiguous = Object.entries(result.ambiguous);
    if (ambiguous.length) {
      notices.push(
        ECCClientGa4ghWesRun.renderNotice(
          "ambiguous",
          `Not shown, as several files match: ${list(
            ambiguous.map(([name, uris]) => `${name} (${uris.length} files)`)
          )}.`
        )
      );
    }
    if (result.unconverted.length) {
      notices.push(
        ECCClientGa4ghWesRun.renderNotice(
          "unconverted",
          `Not shown, as they can't be converted: ${list(
            result.unconverted.map(
              ({ output, reason }) => `${output} (${reason})`
            )
          )}.`
        )
      );
    }
    if (result.skippedFiles.length) {
      const count = result.skippedFiles.length;
      notices.push(
        ECCClientGa4ghWesRun.renderNotice(
          "skipped",
          `${count} listed ${
            count === 1 ? "file was" : "files were"
          } skipped, as their paths aren't safe.`
        )
      );
    }
    return notices;
  }

  /** The Outputs tab with the IO schema. */
  private renderSchemaOutputs() {
    if (!this.run) return nothing;
    if (!FINAL_STATES.includes(this.run.state)) {
      return ECCClientGa4ghWesRun.renderNotice(
        "running",
        "Outputs are shown when the run has ended."
      );
    }
    if (this.outputsError !== undefined) {
      return html`<div class="flex flex-col gap-3">
        ${ECCClientGa4ghWesRun.renderNotice(
          "error",
          `The outputs can't be shown by the workflow's schema: ${this.outputsError} They are shown as reported.`,
          true
        )}
        ${this.renderRawOutputs()}
      </div>`;
    }
    const result = this.normalised;
    if (this.normalising || !result) {
      return html`<ecc-utils-design-skeleton
        class="part:h-24 part:w-full"
        data-loading
      ></ecc-utils-design-skeleton>`;
    }
    const declared = this.declaredOutputs;
    const present = Object.keys(declared).filter((name) =>
      Object.prototype.hasOwnProperty.call(result.outputs, name)
    );
    const absent = Object.keys(declared).filter(
      (name) =>
        !present.includes(name) &&
        !Object.prototype.hasOwnProperty.call(result.removed, name) &&
        !Object.prototype.hasOwnProperty.call(result.ambiguous, name) &&
        !result.unconverted.some(({ output }) => output === name)
    );
    const undeclared = Object.entries(result.undeclared);
    const empty =
      present.length === 0 &&
      undeclared.length === 0 &&
      result.unmatchedFiles.length === 0;
    return html`<div class="flex flex-col gap-3" data-outputs>
      ${ECCClientGa4ghWesRun.renderReports(result)}
      <div>
        ${present.map((name) =>
          this.renderOutput(name, declared[name], result.outputs[name])
        )}
        ${undeclared.map(([name, value]) =>
          // Without a description, and never as links: engine values
          this.renderOutput(name, { title: name }, value)
        )}
        ${result.unmatchedFiles.length
          ? this.renderOutput(
              "other-files",
              {
                type: "array",
                title: "Other files",
                description: "Files of the run that no output describes.",
                items: FILE_SCHEMA,
              },
              result.unmatchedFiles
            )
          : nothing}
      </div>
      ${empty
        ? html`<p class="text-sm text-muted-foreground" data-empty>
            No outputs.
          </p>`
        : nothing}
      ${absent.length
        ? html`<p class="text-sm text-muted-foreground" data-absent>
            Not produced: ${absent.join(", ")}.
          </p>`
        : nothing}
    </div>`;
  }

  private renderOutputsTab() {
    if (this.ioSchema && this.run) {
      return html`<div class="mt-4">${this.renderSchemaOutputs()}</div>`;
    }
    if (!this.run || !this.run.outputs) {
      return html`
        <div class="mt-4">
          <ecc-utils-design-card>
            <ecc-utils-design-card-content>
              <p class="text-muted-foreground">No outputs available.</p>
            </ecc-utils-design-card-content>
          </ecc-utils-design-card>
        </div>
      `;
    }
    return html`<div class="mt-4">${this.renderUnschemedOutputs()}</div>`;
  }

  /**
   * A schema for an output without an IO schema, derived from its value: a
   * file reference for a URL that `isFile` takes, with the viewer that fits
   * its extension; an array of them for a non-empty list of such URLs
   * (with a viewer only if all fit the same); or `undefined` for anything
   * else (shown as text or JSON).
   */
  private static fileSchemaOf(
    name: string,
    value: unknown,
    isFile: (item: unknown) => item is string
  ): unknown {
    if (isFile(value)) return { ...fileSchemaFor(value), title: name };
    if (
      Array.isArray(value) &&
      value.length > 0 &&
      // Longer lists are shown as JSON, not checked item by item
      value.length <= MAX_LISTED_FILES &&
      value.every(isFile)
    ) {
      const viewers = new Set(value.map(viewerByExtension));
      return {
        type: "array",
        title: name,
        items: viewers.size === 1 ? fileSchemaFor(value[0]) : FILE_SCHEMA,
      };
    }
    return undefined;
  }

  /**
   * Whether a value of a run is a file to offer: an absolute URI whose
   * scheme is allowed and that `outputProvider.accepts()` takes for this
   * run (values come from the run, like URLs in its logs).
   */
  private isRunFile(item: unknown): item is string {
    if (typeof item !== "string") return false;
    const provider = this.outputProvider;
    if (typeof provider?.accepts !== "function") return false;
    if (checkOutputUri(item, this.schemes()) !== null) return false;
    try {
      return provider.accepts(item, { runId: this.run?.run_id ?? "" }) === true;
    } catch {
      // A provider that fails to decide accepts nothing
      return false;
    }
  }

  /**
   * The Outputs tab without an IO schema: if the run has ended and any
   * top-level output is a file URL that `outputProvider` accepts (or a
   * list of them), each output is listed as
   * `ecc-client-ga4gh-wes-run-output` shows it, files with Copy, Download
   * and a viewer that fits their extension, other values as text or JSON;
   * a toggle shows the raw outputs. Otherwise the raw outputs, as reported.
   */
  private renderUnschemedOutputs() {
    const outputs = this.run?.outputs;
    const isFile = (item: unknown): item is string => this.isRunFile(item);
    // Files are offered once the run has ended, not while being written
    const entries =
      this.runEnded() &&
      outputs &&
      typeof outputs === "object" &&
      !Array.isArray(outputs)
        ? Object.entries(outputs).map(
            ([name, value]) =>
              [
                name,
                value,
                ECCClientGa4ghWesRun.fileSchemaOf(name, value, isFile),
              ] as const
          )
        : [];
    if (!entries.some(([, , schema]) => schema !== undefined)) {
      return this.renderRawOutputs();
    }
    if (this.runOutputLoadError) {
      return html`<div class="flex flex-col gap-3" data-outputs>
        ${ECCClientGa4ghWesRun.renderNotice(
          "error",
          `The outputs can't be listed: ${this.runOutputLoadError}`,
          true
        )}
        ${this.renderRawOutputs()}
      </div>`;
    }
    this.loadRunOutput();
    const toggle = html`<div class="flex justify-end">
      <ecc-utils-design-button
        size="sm"
        variant="outline"
        data-show-json
        @click=${() => {
          this.outputsAsJson = !this.outputsAsJson;
        }}
        >${this.outputsAsJson
          ? "Show as list"
          : "Show as JSON"}</ecc-utils-design-button
      >
    </div>`;
    const runState = this.run?.state;
    return html`<div class="flex flex-col gap-3" data-outputs>
      ${toggle}
      ${runState !== "COMPLETE"
        ? ECCClientGa4ghWesRun.renderNotice(
            "partial",
            `The run didn't complete (${runState}): these outputs may be incomplete.`,
            true
          )
        : nothing}
      ${this.outputsAsJson
        ? this.renderRawOutputs()
        : html`<div>
            ${entries.map(([name, value, schema]) =>
              // Other values without a description, and never as links
              this.renderOutput(name, schema ?? { title: name }, value)
            )}
          </div>`}
    </div>`;
  }

  private hasTaskLogs(): boolean {
    return (
      this.tasks.length > 0 ||
      !!(this.run && this.run.task_logs_url && !this.run.task_logs?.length)
    );
  }

  render() {
    if (!this.baseUrl && !this.provider) {
      return html`
        <div
          class="p-4 border border-destructive rounded-md text-destructive bg-destructive/10"
        >
          Please provide either a base URL for the WES API or a custom provider.
        </div>
      `;
    }

    if (!this.runId) {
      return html`
        <div
          class="p-4 border border-destructive rounded-md text-destructive bg-destructive/10"
        >
          Please provide a run ID.
        </div>
      `;
    }

    if (this.error) {
      return html`
        <div
          class="p-4 border border-destructive rounded-md text-destructive bg-destructive/10"
        >
          ${this.error}
        </div>
      `;
    }

    if (this.loading || !this.run) {
      return ECCClientGa4ghWesRun.renderLoading();
    }

    return html`
      <div class="space-y-4">
        <slot name="header">${this.renderRunHeader()}</slot>

        ${this.refreshError !== undefined
          ? ECCClientGa4ghWesRun.renderNotice(
              "refresh-error",
              `The run couldn't be loaded again (${this.refreshError}); it is shown as last loaded.`,
              true
            )
          : nothing}

        <ecc-utils-design-tabs
          default-value="overview"
          class="part:mb-6 part:w-full"
        >
          <ecc-utils-design-tabs-list class="part:w-full">
            <ecc-utils-design-tabs-trigger
              value="overview"
              class="part:flex-1 flex-1"
              >Overview</ecc-utils-design-tabs-trigger
            >
            <ecc-utils-design-tabs-trigger
              value="run_log"
              class="part:flex-1 flex-1"
              >Run Log</ecc-utils-design-tabs-trigger
            >
            ${this.hasTaskLogs()
              ? html`
                  <ecc-utils-design-tabs-trigger
                    value="task_logs"
                    class="part:flex-1 flex-1"
                    >Task Logs</ecc-utils-design-tabs-trigger
                  >
                `
              : ""}
            <ecc-utils-design-tabs-trigger
              value="outputs"
              class="part:flex-1 flex-1"
              >Outputs</ecc-utils-design-tabs-trigger
            >
          </ecc-utils-design-tabs-list>

          <ecc-utils-design-tabs-content value="overview">
            ${this.renderOverviewTab()}
          </ecc-utils-design-tabs-content>

          <ecc-utils-design-tabs-content value="run_log">
            ${this.renderRunLogTab()}
          </ecc-utils-design-tabs-content>

          ${this.hasTaskLogs()
            ? html`
                <ecc-utils-design-tabs-content value="task_logs">
                  ${this.renderTaskLogsTab()}
                </ecc-utils-design-tabs-content>
              `
            : ""}

          <ecc-utils-design-tabs-content value="outputs">
            <slot name="outputs">${this.renderOutputsTab()}</slot>
          </ecc-utils-design-tabs-content>
        </ecc-utils-design-tabs>
      </div>
    `;
  }
}

export default ECCClientGa4ghWesRun;
