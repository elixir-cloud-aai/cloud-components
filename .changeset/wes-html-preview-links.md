---
"@elixir-cloud/wes": patch
---

HTML previews of `ecc-client-ga4gh-wes-run-output` remove every `<link>` element of the report (`preconnect` and `dns-prefetch` links could make the viewer's browser contact a host the report names), and parse the cleaned report again until parsing no longer changes it; a report that still changes after a few passes isn't shown.
