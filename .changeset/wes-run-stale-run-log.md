---
"@elixir-cloud/wes": patch
---

`ecc-client-ga4gh-wes-run` drops the run log of an earlier request when the run ID or provider changed or was cleared while it was loading, so a slow answer for the previous run no longer replaces the selected run (or the "no run ID" error).
