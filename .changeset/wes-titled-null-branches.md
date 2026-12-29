---
"@elixir-cloud/wes": patch
---

`normaliseOutputs()` converts optional files whose `null` branch in `anyOf` or `oneOf` has other keywords next to its type (for example, a `title`), or the type `["null"]` (#648). Before, a local path was kept as reported, and the run was non-conformant. `ecc-client-ga4gh-wes-run` shows such outputs as files.
