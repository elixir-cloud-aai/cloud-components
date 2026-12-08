---
"@elixir-cloud/wes": patch
---

`ecc-client-ga4gh-wes-run` without an IO schema lists outputs that are file URLs (absolute URIs with an allowed scheme, or lists of them) with View, Copy and Download through `outputProvider`, and other outputs as JSON; a "Show as JSON" button shows the raw outputs. Outputs without file URLs stay raw JSON.
