---
"@elixir-cloud/wes": minor
---

`ecc-client-ga4gh-wes-run`:

- A 404 for a log of a run that hasn't ended shows "Log not available yet" instead of an error.
- New `refresh()` method: loads the run log again in place (tab, open tasks and files shown stay), fetches logs that weren't available yet and the logs of a running run again, and shows a failed refresh as a notice above the run.
- Files that the system logs of tasks name by URL get View and Download actions through the `outputProvider`, if its new optional `accepts(uri, { runId })` accepts them (only for open tasks, at most 20 per task).
- Without the provider's `getLog()`, a failed log fetch now reads "Error loading log: HTTP 404: Not Found" (status and text) instead of the status text alone.
- Behaviour change: a task's `tes_uri` is shown as text, no longer as a link; `data-tes-uri` is now on the `<dd>` instead of an `<a>`.

Providers: `RestWesProvider.getLog()` throws the new `HttpError` (with the response's `status`, and `HttpError.fromResponse()`); providers of their own should throw errors with a numeric `status`, which the run element reads for the 404 handling.
