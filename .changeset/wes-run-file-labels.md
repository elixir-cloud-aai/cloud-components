---
"@elixir-cloud/wes": minor
---

`ecc-client-ga4gh-wes-run`: files named in the system logs of tasks are labelled by task and attempt, e.g. `provenance (task <task ID>, attempt 0)`, if their run-files key follows the layout of task records (`outputs/provenance/…`, `outputs/usage/…`) or task logs (`logs/tasks/…`), instead of all showing the same file name; other files keep their file name.
