import { LitElement, html, css, nothing, PropertyValues } from "lit";
import { property, state } from "lit/decorators.js";
import { ComponentStyles as TailwindStyles } from "./tw-styles.js";
import { GlobalStyles } from "../../global.js";
import {
  WesProvider,
  RunLog,
  State,
  Log,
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
import { DEFAULT_ALLOWED_SCHEMES } from "../../io-schema/files.js";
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
 * @summary Displays details of a single workflow run.
 * @since 0.1.0
 *
 * @property {string} baseUrl - Base URL of the WES instance.
 * @property {string} runId - The ID of the workflow run to display.
 * @property {WesProvider} provider - Custom data provider (optional, overrides baseUrl).
 * @property {unknown} ioSchema - The workflow's GA4GH IO Schema (optional).
 *   With it, the Outputs tab shows the normalised outputs of a run that has
 *   ended, each by its title, description and viewer hint; without it, the
 *   raw `RunLog.outputs`.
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
 *   `ecc-client-ga4gh-wes-run-output` otherwise).
 *
 * @fires ecc-run-log-changed - Fired when run-log data loads; detail.runLog contains the RunLog.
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

  @property({ type: String, reflect: true }) baseUrl = "";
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

  /** Number of the latest normalisation, to drop results of older ones */
  private normalisations = 0;

  /** Number of the latest run log request, to drop answers to older ones */
  private runLogRequests = 0;

  @state() private run: RunLog | null = null;
  @state() private loading = false;
  @state() private error: string | null = null;
  @state() private logContents: Record<string, string> = {};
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
        this.outputsError = err instanceof Error ? err.message : String(err);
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
    this.loading = false;
    this.logContents = {};
    this.resetTasks();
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
    this.run = null;
    this.logContents = {};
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
      this.dispatchEvent(
        new CustomEvent<EccRunLogChangedEvent["detail"]>(
          "ecc-run-log-changed",
          {
            detail: { runLog },
            bubbles: true,
            composed: true,
          }
        )
      );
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

  private resetTasks(): void {
    this.taskListings += 1;
    this.tasks = [];
    this.tasksNextPage = undefined;
    this.tasksLoading = false;
    this.tasksNotice = undefined;
    this.tasksRetry = undefined;
    this.openTasks = new Set();
  }

  /** Lists the next page of the run's tasks (WES 1.1 `task_logs_url`). */
  private async loadTasks(pageToken?: string): Promise<void> {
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
      this.tasks = [...this.tasks, ...(page.task_logs ?? [])];
      this.tasksNextPage = page.next_page_token || undefined;
    } catch (err) {
      if (listing !== this.taskListings) return;
      this.tasksNotice = `The run's tasks couldn't be listed: ${
        err instanceof Error ? err.message : String(err)
      }`;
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

  private resolveLogContent(
    raw: string | undefined,
    key: string,
    label: string
  ): string {
    if (!raw) return `No ${label}.`;
    const cached = this.logContents[key];
    if (cached !== undefined) return cached;
    if (ECCClientGa4ghWesRun.isProbablyUrl(raw)) {
      this.logContents = { ...this.logContents, [key]: "Loading..." };
      // Fire-and-forget fetch
      this.fetchLogUrlToCache(raw, key);
      return this.logContents[key];
    }
    // Raw inline content
    this.logContents = { ...this.logContents, [key]: raw };
    return raw;
  }

  private async fetchLogUrlToCache(url: string, key: string): Promise<void> {
    // Keys are positions (e.g. `task_logs-0-stdout`): a log of an earlier
    // run or task listing must not fill the same key of the current one
    const { runLogRequests, taskListings } = this;
    const current = () =>
      runLogRequests === this.runLogRequests &&
      taskListings === this.taskListings;
    try {
      let text: string;
      if (this._provider?.getLog) {
        // E.g. with the service's authorization for its own log URLs
        text = await this._provider.getLog(url);
      } else {
        const response = await fetch(url, { credentials: "omit" });
        if (!response.ok) {
          throw new Error(response.statusText || "Failed to fetch log");
        }
        text = await response.text();
      }
      if (!current()) return;
      this.logContents = { ...this.logContents, [key]: text };
    } catch (err) {
      if (!current()) return;
      this.logContents = {
        ...this.logContents,
        [key]: `Error loading log: ${
          err instanceof Error ? err.message : String(err)
        }`,
      };
    }
  }

  /** A hint for a log value that isn't a URL (WES gives URLs). */
  private static renderLogHint(value: string | undefined) {
    return value && !ECCClientGa4ghWesRun.isProbablyUrl(value)
      ? html`<p class="text-xs text-muted-foreground" data-log-hint>
          The service gave this log as text, not as a URL; it is shown as given.
        </p>`
      : nothing;
  }

  /** Task details beyond those of a log: ID, TES task, system logs. */
  private static renderTaskDetails(task: TaskLog) {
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
              <dd class="break-all">
                ${ECCClientGa4ghWesRun.isProbablyUrl(tesUri)
                  ? html`<a
                      data-tes-uri
                      href=${tesUri}
                      target="_blank"
                      rel="noopener noreferrer"
                      class="text-primary hover:underline"
                      >${tesUri}</a
                    >`
                  : tesUri}
              </dd>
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
          </div>`
        : nothing}
    `;
  }

  private renderLog(log: Log, keyPrefix: string) {
    const stdoutKey = `${keyPrefix}-stdout`;
    const stderrKey = `${keyPrefix}-stderr`;
    const stdoutValue = this.resolveLogContent(
      log.stdout,
      stdoutKey,
      "standard output"
    );
    const stderrValue = this.resolveLogContent(
      log.stderr,
      stderrKey,
      "standard error"
    );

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
            ${ECCClientGa4ghWesRun.renderLogHint(log.stdout)}
            <div>
              <h4 class="font-medium mb-2">Standard Output</h4>
              <ecc-utils-design-code
                data-stdout
                value=${stdoutValue}
                extension="log"
                class="part:h-[300px]"
                disabled
              ></ecc-utils-design-code>
            </div>

            ${ECCClientGa4ghWesRun.renderLogHint(log.stderr)}
            <div>
              <h4 class="font-medium mb-2">Standard Error</h4>
              <ecc-utils-design-code
                data-stderr
                value=${stderrValue}
                extension="log"
                class="part:h-[300px]"
                disabled
              ></ecc-utils-design-code>
            </div>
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
                  ${ECCClientGa4ghWesRun.renderTaskDetails(task)}
                  ${open ? this.renderLog(task, `task_logs-${index}`) : nothing}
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
      .allowedSchemes=${this.allowedSchemes ?? [...DEFAULT_ALLOWED_SCHEMES]}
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
                items: { type: "string", "x-ga4gh-file": { kind: "file" } },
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
    return html` <div class="mt-4">${this.renderRawOutputs()}</div> `;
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
