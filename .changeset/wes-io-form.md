---
"@elixir-cloud/wes": minor
---

Add `ecc-client-ga4gh-wes-io-form`, which renders the input form of a workflow from its GA4GH IO Schema (profile 0.3.0), checks the schema offline against the profile, validates the values in the browser and emits them with `ecc-io-form-changed` (`{values, valid, errors}`). Output descriptions of `ecc-client-ga4gh-wes-run-output` can be rendered as Markdown (off by default).
