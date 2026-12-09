---
"@elixir-cloud/wes": patch
---

The Copy menu of `ecc-client-ga4gh-wes-run-output` opens in the top layer (a popover where the browser supports it) and flips above Copy when there is no room below, so that scrolling and overflow containers no longer clip it (#638). It closes on a click outside, when the focus leaves it (also into a frame such as an HTML preview), when Copy scrolls out of view, and on Escape, also pressed elsewhere on the page unless another widget took the key (`defaultPrevented`); only one Copy menu is open at a time, also across elements. The results of a copy ("Copied", the download link's validity) show below the action's description instead of beside its label.
