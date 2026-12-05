---
"@elixir-cloud/wes": minor
---

Show run outputs with GA4GH IO Schema hints: `ecc-client-ga4gh-wes-run` gains `ioSchema`, `outputOptions`, `outputProvider` and `allowedSchemes`; with a schema, its Outputs tab shows the normalised outputs of a run that has ended through `ecc-client-ga4gh-wes-run-output` (titles, descriptions, viewers, downloads), with warnings for partial and non-conformant outputs and the normaliser's reports; without one, the raw outputs stay. `@elixir-cloud/wes/utils` exports the output normaliser (`normaliseOutputs`, `NormalisationError`, `FINAL_STATES`). `IoSchemaCheck` gains an optional `validateOutputs` (`OutputsValidator`): a validator set with `setIoSchemaValidator()` needs it for the normaliser.
