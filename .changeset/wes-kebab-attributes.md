---
"@elixir-cloud/wes": patch
---

`ecc-client-ga4gh-wes-run`, `-runs` and `-run-create` read `baseUrl`, `pageSize`, `defaultParams`, `defaultWorkflowType` and `allowFileUpload` from the `base-url`, `page-size`, `default-params`, `default-workflow-type` and `allow-file-upload` attributes. Before, Lit mapped each camelCase property to its name in lower case (for example `baseurl`), so the kebab-case attributes did nothing; markup that set the camelCase or lower-case form in HTML (`baseUrl="..."` is read as `baseurl`) must switch to the kebab-case attribute. The properties are unchanged (#617). The list's pagination sets the `isActive` property of the current page's link instead of the `isActive` attribute (read as `isactive`, which `ecc-utils-design-pagination-link` no longer maps), so the current page stays highlighted with any version of `@elixir-cloud/design`. `allow-file-upload="false"` now turns uploads off; before, any value of the attribute turned them on.
