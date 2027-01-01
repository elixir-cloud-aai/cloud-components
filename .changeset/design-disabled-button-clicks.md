---
"@elixir-cloud/design": patch
"@elixir-cloud/tes": patch
"@elixir-cloud/wes": patch
---

A disabled `ecc-utils-design-button` no longer runs click handlers, and the TES and WES run-create forms ignore a submission while another one is running. Double-clicking Submit therefore starts a task or run only once.
