---
"@elixir-cloud/wes": minor
---

`ecc-client-ga4gh-wes-run` lists the tasks of WES 1.1 runs that give only `task_logs_url`, by page, through the provider's new optional `listRunTasks()`, and fetches log URLs through the new optional `getLog()` (`RestWesProvider` implements both). New types `TaskLog` and `TaskListResponse`; `RunLog.task_logs` may now be absent or `null`, so code that reads it needs a fallback. Providers without `getLog()` now fetch logs without credentials: implement `getLog()` to send them.
