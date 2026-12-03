/**
 * Checks IO schemas against the GA4GH IO Schema Profile and validates input
 * values against them, offline: the meta-schema and its vocabularies are
 * bundled (`profile.ts`), and no `$ref` is ever fetched (portals guide,
 * "Validate the schema offline"; conformance, "Validator").
 *
 * The validator sits behind `IoSchemaValidator`, so that another library
 * (e.g. Ajv) can replace @hyperjump/json-schema without changing the
 * components. The default needs no `'unsafe-eval'` in a page's Content
 * Security Policy.
 */
import { removeUriSchemePlugin } from "@hyperjump/browser";
import {
  hasSchema,
  registerSchema,
  setShouldValidateFormat,
  unregisterSchema,
  validate,
} from "@hyperjump/json-schema/draft-2020-12";
import type {
  OutputUnit,
  SchemaObject,
} from "@hyperjump/json-schema/draft-2020-12";
import "@hyperjump/json-schema/formats";
import { PROFILE_SCHEMA, VOCABULARY_SCHEMAS } from "./profile.js";
import { keywordMessage } from "./messages.js";
import {
  fragmentPointer,
  parsePointer,
  toPointer,
  valueAt,
} from "./pointer.js";

/** One failure of a document or of values. */
export interface ValidationError {
  /** JSON Pointer of the failing value: in the IO schema, or in the values */
  pointer: string;
  /** Name of the keyword that failed, e.g. `minimum` */
  keyword: string;
  /**
   * JSON Pointer of the schema that holds the keyword: in the IO schema for
   * values, in the meta-schema (or a vocabulary) for IO schemas
   */
  schemaPointer: string;
  /** The validator's message, in English */
  message: string;
}

/** Validates input values against `inputs` of a checked IO schema. */
export type InputsValidator = (values: unknown) => {
  valid: boolean;
  errors: ValidationError[];
};

/** The result of checking an IO schema. */
export type IoSchemaCheck =
  | { valid: true; errors: []; validateInputs: InputsValidator }
  | { valid: false; errors: ValidationError[] };

/** A validator of IO schemas and their input values. */
export interface IoSchemaValidator {
  /**
   * Checks a document: `$schema` names the profile, it passes the
   * meta-schema with format assertion, and every `$ref` resolves within
   * the document. Never fetches anything.
   */
  check(document: unknown): Promise<IoSchemaCheck>;
}

/** `$id` of the profile's meta-schema, which IO schemas name in `$schema`. */
export const PROFILE_ID = PROFILE_SCHEMA.$id as string;

const DRAFT_2020_12 = "https://json-schema.org/draft/2020-12/schema";

/** Keywords whose value is a schema, an array of schemas, or a map of them */
const SCHEMA_KEYWORDS = [
  "additionalProperties",
  "contains",
  "else",
  "if",
  "items",
  "not",
  "propertyNames",
  "then",
  "unevaluatedItems",
  "unevaluatedProperties",
];
const SCHEMA_ARRAY_KEYWORDS = ["allOf", "anyOf", "oneOf", "prefixItems"];
const SCHEMA_MAP_KEYWORDS = [
  "$defs",
  "definitions",
  "dependentSchemas",
  "patternProperties",
  "properties",
];
/** Applicators whose branches' own failures are summed up by theirs */
const SUMMING_KEYWORDS = ["anyOf", "oneOf", "not"];

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * A copy of an IO schema to register for validating values: the root
 * without `$id` (it is registered under a URI of its own), and `$schema`
 * naming Draft 2020-12 instead of the profile in the root and in embedded
 * resources, as "Dialect and validation of values" allows. Only schemas are
 * rewritten, not values of `const`, `enum`, `default` or `examples`.
 *
 * @param embedded - Receives the JSON Pointer of each embedded resource by
 *   its `$id`.
 */
function forValues(
  document: Record<string, unknown>,
  embedded: Map<string, string>
): Record<string, unknown> {
  const rewrite = (schema: unknown, path: (string | number)[]): unknown => {
    if (!isObject(schema)) return schema;
    const copy: Record<string, unknown> = { ...schema };
    if (copy.$schema === PROFILE_ID) copy.$schema = DRAFT_2020_12;
    if (path.length > 0 && typeof copy.$id === "string") {
      embedded.set(copy.$id.split("#")[0], toPointer(path));
    }
    for (const keyword of SCHEMA_KEYWORDS) {
      if (keyword in copy)
        copy[keyword] = rewrite(copy[keyword], [...path, keyword]);
    }
    for (const keyword of SCHEMA_ARRAY_KEYWORDS) {
      const value = copy[keyword];
      if (Array.isArray(value)) {
        copy[keyword] = value.map((item, i) =>
          rewrite(item, [...path, keyword, i])
        );
      }
    }
    for (const keyword of SCHEMA_MAP_KEYWORDS) {
      const value = copy[keyword];
      if (isObject(value)) {
        copy[keyword] = Object.fromEntries(
          Object.entries(value).map(([key, item]) => [
            key,
            rewrite(item, [...path, keyword, key]),
          ])
        );
      }
    }
    return copy;
  };
  const copy = rewrite(document, []) as Record<string, unknown>;
  delete copy.$id;
  return copy;
}

let setUp = false;

/**
 * Sets @hyperjump/json-schema up offline, once: no retrieval over HTTP(S),
 * format assertion on, and the profile registered from the bundled copies.
 * These settings are global to hyperjump on the page.
 */
function setUpHyperjump(): void {
  if (setUp) return;
  removeUriSchemePlugin("http");
  removeUriSchemePlugin("https");
  setShouldValidateFormat(true);
  for (const schema of [...VOCABULARY_SCHEMAS, PROFILE_SCHEMA]) {
    if (!hasSchema(schema.$id as string)) {
      registerSchema(schema as SchemaObject);
    }
  }
  setUp = true;
}

let registrations = 0;

/** Turns hyperjump's output units into errors. */
function toErrors(
  units: OutputUnit[] | undefined,
  instance: unknown,
  schemaOf: (location: string) => { pointer: string; schema: unknown }
): ValidationError[] {
  const all = units ?? [];
  const summed = all.filter((unit) =>
    SUMMING_KEYWORDS.includes(unit.keyword.split("/").pop() ?? "")
  );
  return all
    .filter(
      (unit) =>
        !summed.some(
          (outer) =>
            outer !== unit &&
            unit.absoluteKeywordLocation.startsWith(
              `${outer.absoluteKeywordLocation}/`
            )
        )
    )
    .map((unit) => {
      const keyword = unit.keyword.split("/").pop() ?? unit.keyword;
      const pointer = fragmentPointer(unit.instanceLocation) ?? "";
      const location = schemaOf(unit.absoluteKeywordLocation);
      const segments = parsePointer(location.pointer);
      const schemaPointer = toPointer(segments.slice(0, -1));
      return {
        pointer,
        keyword,
        schemaPointer,
        message: keywordMessage(
          keyword,
          location.schema,
          valueAt(instance, pointer)
        ),
      };
    });
}

/** Where a keyword location of the meta-schema points, and its value. */
function metaSchemaLocation(location: string) {
  const [uri] = location.split("#");
  const root = [...VOCABULARY_SCHEMAS, PROFILE_SCHEMA].find(
    (schema) => schema.$id === uri
  );
  const pointer = fragmentPointer(location) ?? "";
  return { pointer, schema: root ? valueAt(root, pointer) : undefined };
}

const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** The default validator: @hyperjump/json-schema, offline. */
export const hyperjumpValidator: IoSchemaValidator = {
  async check(document) {
    if (!isObject(document)) {
      return {
        valid: false,
        errors: [
          {
            pointer: "",
            keyword: "type",
            schemaPointer: "",
            message: "An IO schema must be a JSON object.",
          },
        ],
      };
    }
    if (document.$schema !== PROFILE_ID) {
      return {
        valid: false,
        errors: [
          {
            pointer: "/$schema",
            keyword: "$schema",
            schemaPointer: "",
            message: keywordMessage("$schema", undefined, document.$schema),
          },
        ],
      };
    }
    setUpHyperjump();
    const output = await validate(
      PROFILE_ID,
      document as SchemaObject,
      "BASIC"
    );
    if (!output.valid) {
      const errors = toErrors(output.errors, document, metaSchemaLocation);
      return { valid: false, errors };
    }

    // Compile the schema of the values, which resolves every `$ref` from
    // the document itself, as nothing can be fetched
    registrations += 1;
    const base = `urn:ecc-io-schema:${registrations}`;
    const embedded = new Map<string, string>();
    const copy = forValues(document, embedded);
    const registered = [base, ...embedded.keys()];
    let compiled: Awaited<ReturnType<typeof validate>>;
    try {
      if ([...embedded.keys()].some(hasSchema)) {
        throw new Error(
          "An embedded schema has the $id of a schema that is checked at the same time."
        );
      }
      registerSchema(copy as SchemaObject, base);
      compiled = await validate(`${base}#/properties/inputs`);
    } catch (error) {
      return {
        valid: false,
        errors: [
          {
            pointer: "",
            keyword: "$ref",
            schemaPointer: "",
            message: `The schema can't be used: ${errorText(error)}`,
          },
        ],
      };
    } finally {
      for (const uri of registered) {
        if (hasSchema(uri)) unregisterSchema(uri);
      }
    }

    const valuesLocation = (location: string) => {
      const [uri] = location.split("#");
      const pointer =
        (uri === base ? "" : embedded.get(uri) ?? "") +
        (fragmentPointer(location) ?? "");
      return { pointer, schema: valueAt(document, pointer) };
    };
    const validateInputs: InputsValidator = (values) => {
      const result = compiled(values as never, "BASIC");
      return result.valid
        ? { valid: true, errors: [] }
        : {
            valid: false,
            errors: toErrors(result.errors, values, valuesLocation),
          };
    };
    return { valid: true, errors: [], validateInputs };
  },
};

let current: IoSchemaValidator = hyperjumpValidator;

/** The validator that `checkIoSchema()` uses. */
export const getIoSchemaValidator = (): IoSchemaValidator => current;

/** Replaces the validator that `checkIoSchema()` uses. */
export function setIoSchemaValidator(validator: IoSchemaValidator): void {
  current = validator;
}

/**
 * Checks an IO schema against the profile (see `IoSchemaValidator.check`);
 * a valid one comes with a validator of its input values.
 */
export const checkIoSchema = (document: unknown): Promise<IoSchemaCheck> =>
  current.check(document);
