---
"@elixir-cloud/wes": minor
---

List a run's tasks from WES 1.1 `task_logs_url`: `ecc-client-ga4gh-wes-run` shows the tasks of runs without inline `task_logs` by page through the provider's new optional `listRunTasks()`, with ID, system logs and the TES task; log URLs are fetched with the new optional `getLog()` (`RestWesProvider`: with its `fetch` on its own origin, without credentials elsewhere, HTTP(S) only). New types `TaskLog` and `TaskListResponse`; `RunLog.task_logs` is optional and `RunLog.task_logs_url` added. Behaviour change: with a provider without `getLog()`, log URLs are now fetched without credentials (before, with the browser's default, so same-origin cookies went along); implement `getLog()` to send credentials. `RunLog.task_logs` may now be absent or `null` (WES 1.1), so TypeScript code that reads it needs a fallback.
