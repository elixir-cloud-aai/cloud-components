---
"@elixir-cloud/design": patch
---

`fetchWithTimeout()` rejects with a `RequestTimeoutError` also if the response stalls while its body is read, no longer with the browser's `AbortError`.
