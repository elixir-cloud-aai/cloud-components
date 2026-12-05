---
"@elixir-cloud/wes": minor
---

List a run's tasks from WES 1.1 `task_logs_url`: `ecc-client-ga4gh-wes-run` shows the tasks of runs without inline `task_logs` by page through the provider's new optional `listRunTasks()`, with ID, system logs and the TES task; log URLs are fetched with the new optional `getLog()` (`RestWesProvider`: with its `fetch` on its own origin, without credentials elsewhere, HTTP(S) only). New types `TaskLog` and `TaskListResponse`; `RunLog.task_logs` is optional and `RunLog.task_logs_url` added.
