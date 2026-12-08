---
"@elixir-cloud/wes": patch
---

HTML previews of `ecc-client-ga4gh-wes-run-output` remove every `<link>` element of the report, as `preconnect` and `dns-prefetch` links could make the viewer's browser contact a host the report names, and also `<template>` elements, nested frames (`iframe`, `frame`, `frameset`) and plugins (`object`, `embed`), whose content wasn't cleaned.

The cleaned report is parsed again until parsing no longer changes it. A report that still changes after five passes is no longer shown: the preview shows a notice to download it instead.
