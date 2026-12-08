---
"@elixir-cloud/wes": patch
---

The Copy button of `ecc-client-ga4gh-wes-run-output` offers "Copy URI" and "Copy download link" when the file can be downloaded (#628). The download link is the URL from `WesOutputProvider.getDownloadUrl()`, which opens in a browser without a login; the component says how long it is valid (rounded down) and until when, and refuses links that have expired already. Return URLs that carry their own authorisation (e.g. presigned URLs), as the action says the link opens without a login. `getDownloadUrl()` may now return a `DownloadLink` (`{ url, expiresAt? }`, exported from `@elixir-cloud/wes/providers`) instead of a string to give that expiry. Providers that return strings work unchanged; code that calls `getDownloadUrl()` of a `WesOutputProvider` itself now gets `string | DownloadLink` and must handle both.

`ecc-client-ga4gh-wes-run` notes under "Files in the system logs" that URLs in the system logs may need the user's login, and points to the list.
