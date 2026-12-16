---
"@elixir-cloud/wes": minor
---

`RestWesProvider` times out requests after 30 s by default, except `runWorkflow()`, which has no deadline. Set another deadline with the new `timeout` option (milliseconds, `0` for none). Subclasses that override `fetch()` must pass its new third argument, `timeout`, on to submit runs without a deadline.
