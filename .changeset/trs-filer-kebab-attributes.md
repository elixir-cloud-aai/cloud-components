---
"@elixir-cloud/trs-filer": patch
---

`ecc-client-elixir-trs-tool-create` reads `baseUrl` and `supportedDescriptorTypes` from the `base-url` and `supported-descriptor-types` attributes. Before, Lit mapped each camelCase property to its name in lower case (for example `baseurl`), so the kebab-case attributes did nothing; markup that set the camelCase or lower-case form in HTML (`baseUrl="..."` is read as `baseurl`) must switch to the kebab-case attribute. The properties are unchanged (#617).
