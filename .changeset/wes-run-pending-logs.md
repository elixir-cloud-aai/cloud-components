---
"@elixir-cloud/wes": minor
---

`ecc-client-ga4gh-wes-run` shows a 404 for a log of a run that hasn't ended as "Log not available yet" instead of an error, and has a new `refresh()` method that loads the run log again in place and fetches logs again. Files that the system logs of tasks name by URL get View and Download actions through the `outputProvider`, if its new optional `accepts(uri)` accepts them. A task's `tes_uri` is shown as text, no longer as a link. `RestWesProvider.getLog()` throws the new `HttpError`, with the response's `status`; providers of their own should throw errors with a numeric `status` for the 404 handling.
