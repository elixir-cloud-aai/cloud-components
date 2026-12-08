---
"@elixir-cloud/wes": patch
---

`ecc-client-ga4gh-wes-run` lists a run's outputs without an IO schema when any top-level output is a file URL (an absolute URI with an allowed scheme, or a non-empty list of them): each output as `ecc-client-ga4gh-wes-run-output` shows it, files with View, Copy and Download through `outputProvider` and a viewer chosen by file extension, other values as JSON. A "Show as JSON" button shows the raw outputs. Outputs without file URLs are shown as JSON, as before.
