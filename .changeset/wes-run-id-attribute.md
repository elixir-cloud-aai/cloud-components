---
"@elixir-cloud/wes": patch
---

`ecc-client-ga4gh-wes-run` reads its run ID from the documented `run-id` attribute. Before, Lit mapped `runId` to the attribute `runid`, so `run-id` did nothing; markup that used `runid` must switch to `run-id`. The `runId` property is unchanged.
