---
"@elixir-cloud/wes": patch
---

Define `ecc-client-ga4gh-wes-run-output` only in browsers and only once (`defineRunOutput()`), so that a second copy of the module doesn't throw; and map the documented `run-id` attribute of `ecc-client-ga4gh-wes-run` (it was read as `runid`).
