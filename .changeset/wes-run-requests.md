---
"@elixir-cloud/wes": minor
---

Build WES run requests from GA4GH IO Schemas: `ecc-client-ga4gh-wes-run-create` gains a schema mode (`ioSchema`, `trsToolVersion`, `engineProfile`, `allowedSchemes`) that shows the workflow's input form and submits the request built by the profile's engine bindings; the raw mode stays. `@elixir-cloud/wes/utils` exports the builder (`toWorkflowParams`, `buildRunRequest`), TRS helpers (`trsDescriptorUrl`, `findSchemaFile`, `findPrimaryDescriptorPath`, `unsupportedBy`) and `conquestEngineProfile`, with the types `EngineBinding`, `TranslationOptions`, `RunRequestOptions`, `SchemaFile`, `EngineProfile`, `EngineProfileContext` and `TrsToolVersionRef`; the builder's errors are `TranslationError`s, and `getBinding` reads a schema's workflow block. The IO schema check gains an optional `validateAt` (`SubschemaValidator`) for the subschemas that decide which schemas apply.
