/**
 * Types for the GA4GH WES API based on OpenAPI specification v1.0.0
 */

// Workflow execution states
export type State =
  | "UNKNOWN"
  | "QUEUED"
  | "INITIALIZING"
  | "RUNNING"
  | "PAUSED"
  | "COMPLETE"
  | "EXECUTOR_ERROR"
  | "SYSTEM_ERROR"
  | "CANCELED"
  | "CANCELING";

// Workflow types
export type WorkflowType = "CWL" | "WDL" | "NFL" | "GALAXY" | "SMK" | string;

// Default workflow engine parameter
export interface DefaultWorkflowEngineParameter {
  name: string;
  type: string;
  default_value: string;
}

// Log information for tasks and workflows
export interface Log {
  name?: string;
  cmd?: string[];
  start_time?: string;
  end_time?: string;
  stdout?: string;
  stderr?: string;
  exit_code?: number;
}

/** A task of a run (WES 1.1 `TaskLog`) */
export interface TaskLog extends Log {
  /** The task's ID, unique within the run */
  id?: string;
  /** System logs of the task, e.g. why it failed */
  system_logs?: string[];
  /** The task's URI at a TES service, if it ran there */
  tes_uri?: string;
}

/** A page of a run's tasks (`GET /runs/{run_id}/tasks`, WES 1.1) */
export interface TaskListResponse {
  task_logs: TaskLog[];
  next_page_token?: string;
}

// Workflow type version
export interface WorkflowTypeVersion {
  workflow_type_version: string[];
}

// Service information
export interface ServiceInfo {
  workflow_type_versions: Record<string, WorkflowTypeVersion>;
  supported_wes_versions: string[];
  supported_filesystem_protocols: string[];
  workflow_engine_versions: Record<string, string>;
  default_workflow_engine_parameters: DefaultWorkflowEngineParameter[];
  system_state_counts: Record<string, number>;
  auth_instructions_url?: string;
  contact_info_url?: string;
  tags?: Record<string, string>;
}

// Run request for submitting workflows
export interface RunRequest {
  workflow_params: object;
  workflow_type: string;
  workflow_type_version: string;
  tags?: Record<string, string>;
  workflow_engine_parameters?: Record<string, string>;
  workflow_url: string;
  workflow_attachment?: File[];
}

// Run ID response
export interface RunId {
  run_id: string;
}

// Run status (abbreviated info)
export interface RunStatus {
  run_id: string;
  state: State;
}

// Complete run log with all details
export interface RunLog {
  run_id: string;
  request: RunRequest;
  state: State;
  run_log: Log;
  /** Deprecated in WES 1.1 in favour of `task_logs_url` */
  task_logs?: TaskLog[] | null;
  /** Where the run's tasks are listed, by page (WES 1.1) */
  task_logs_url?: string | null;
  outputs: object;
}

// Run list response with pagination
export interface RunListResponse {
  runs: RunStatus[];
  next_page_token?: string;
}

// Error response
export interface ErrorResponse {
  msg?: string;
  status_code?: number;
}

/**
 * Interface defining the operations required for WES data providers
 * Implementations could use REST API, GraphQL, or any other data source
 */
export interface WesProvider {
  // Service information
  getServiceInfo(): Promise<ServiceInfo>;

  // Run management
  listRuns(pageSize?: number, pageToken?: string): Promise<RunListResponse>;
  runWorkflow(request: RunRequest): Promise<RunId>;
  getRunLog(runId: string): Promise<RunLog>;
  getRunStatus(runId: string): Promise<RunStatus>;
  cancelRun(runId: string): Promise<RunId>;

  /**
   * Lists a page of a run's tasks (WES 1.1 `GET /runs/{run_id}/tasks`);
   * optional, for runs that give `task_logs_url` instead of `task_logs`.
   */
  listRunTasks?(
    runId: string,
    pageSize?: number,
    pageToken?: string
  ): Promise<TaskListResponse>;

  /**
   * Fetches the text of a log (`stdout`, `stderr` URLs); optional. Without
   * it, logs are fetched without credentials. For a response that isn't
   * `ok`, throw an error with its numeric `status` (e.g. `HttpError`): a
   * 404 for a run or task that hasn't ended is shown as a log that isn't
   * available yet, not as an error. A provider that may shorten long logs
   * (e.g. to their last 64 KiB) returns a `LogText` that says so; a plain
   * string is a whole log.
   */
  getLog?(url: string): Promise<string | LogText>;
}

/** A log as `WesProvider.getLog()` may return it: its text, and its extent */
export interface LogText {
  /** The text shown: the whole log, or its end if `truncated` */
  text: string;
  /** Size of the whole log in bytes, if known */
  size?: number;
  /** Whether `text` is only the end of the log */
  truncated?: boolean;
}
