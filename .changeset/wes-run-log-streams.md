---
"@elixir-cloud/wes": patch
---

`ecc-client-ga4gh-wes-run` treats both streams of a log (`stdout`, `stderr`) alike, in the run log and in task logs: a stream without a value or whose URL answers 404 shows "Log not available yet." while the run (or task) hasn't ended (no longer "Log not available yet: the run hasn't ended."), "No standard output." / "No standard error." once it has ended, "No output: the task didn't run." for a task that ended without a start time, and "The log is empty." for an empty log (also one of only whitespace). A task has ended when the run has or when it has an end time. Notes replace the code pane and carry `data-log-note` and `data-log-stream`.

Behaviour change: `data-stdout` and `data-stderr` are only on the code pane of a stream with text; streams without text show a `<p data-log-note>` instead of a code pane with "No standard output." and the like.
