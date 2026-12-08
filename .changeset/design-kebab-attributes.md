---
"@elixir-cloud/design": patch
---

`ecc-utils-design-pagination-link` reads `isActive` from the `is-active` attribute. Before, Lit mapped each camelCase property to its name in lower case (`isactive`), so the kebab-case attributes did nothing; markup that set the camelCase or lower-case form in HTML (`isActive` is read as `isactive`) must switch to the kebab-case attribute. The properties are unchanged (#617).
