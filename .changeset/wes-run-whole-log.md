---
"@elixir-cloud/wes": patch
---

`WesProvider.getLog()` may return a `LogText` (`{ text, size?, truncated? }`, exported from `@elixir-cloud/wes/providers`) instead of a string; `ecc-client-ga4gh-wes-run` then says "Showing the last N KiB of M KiB." under a shortened log. Each log pane gets a Download button when `outputProvider.accepts()` takes its URL, downloading through `getDownloadUrl()`. Providers that return strings work unchanged. Code that calls `getLog()` of a `WesProvider` itself now gets `string | LogText` and must handle both.
