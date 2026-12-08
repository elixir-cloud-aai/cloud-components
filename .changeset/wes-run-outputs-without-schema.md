---
"@elixir-cloud/wes": patch
---

`ecc-client-ga4gh-wes-run` without an IO schema lists the outputs of a run that has ended when any of them is a file URL that the output provider accepts (or a list of them): files with Copy, Download and, for HTML, CSV and TSV files, a viewer chosen by their extension; other outputs as text or JSON. A "Show as JSON" button shows the raw outputs. Otherwise the outputs stay raw JSON.
