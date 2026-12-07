---
"@elixir-cloud/cloud-registry": patch
---

`ecc-client-elixir-cloud-registry-services`, `-service-create` and `-service-verification` read `baseUrl` from the `base-url` attribute. Before, Lit mapped each camelCase property to its name in lower case (for example `baseurl`), so the kebab-case attributes did nothing; markup that set the camelCase or lower-case form in HTML (`baseUrl="..."` is read as `baseurl`) must switch to the kebab-case attribute. The properties are unchanged (#617).
