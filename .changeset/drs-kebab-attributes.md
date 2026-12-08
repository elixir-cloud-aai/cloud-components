---
"@elixir-cloud/drs": patch
---

`ecc-client-ga4gh-drs-object` and `ecc-client-ga4gh-drs-objects` read `baseUrl`, `objectId` and `pageSize` from the `base-url`, `object-id` and `page-size` attributes. Before, Lit mapped each camelCase property to its name in lower case (for example `baseurl`), so the kebab-case attributes did nothing; markup that set the camelCase or lower-case form in HTML (`baseUrl="..."` is read as `baseurl`) must switch to the kebab-case attribute. The properties are unchanged (#617). The list's pagination sets the `isActive` property of the current page's link instead of the `isActive` attribute (read as `isactive`, which `ecc-utils-design-pagination-link` no longer maps), so the current page stays highlighted with any version of `@elixir-cloud/design`.
