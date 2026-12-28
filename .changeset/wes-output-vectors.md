---
"@elixir-cloud/wes": patch
---

`normaliseOutputs()` follows the GA4GH IO Schema Profile at commit `d4d75f0` (#644): it converts file references behind `allOf` and next to a `$ref`, takes `localDir` itself as the value of a directory output, and no longer lets a text output that equals the URI of a listed file hide that file from `unmatchedFiles`. `ecc-client-ga4gh-wes-run` shows files behind `allOf` as files.
