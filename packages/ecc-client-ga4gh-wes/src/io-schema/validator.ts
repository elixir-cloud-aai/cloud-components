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

/**
 * Whether a value is valid against a subschema of a checked IO schema,
 * named by its JSON Pointer in the document. It covers the subschemas whose
 * validity decides which schemas apply to a value: the branches of `anyOf`
 * and `oneOf`, `if` and `contains`, outside embedded `$id` resources. It
 * throws for any other location.
 */
export type SubschemaValidator = (pointer: string, value: unknown) => boolean;

/**
 * Validates output values against `outputs` of a checked IO schema: the
 * normalised outputs object against `outputs`, or, with `output`, one
 * value against the schema of that output (for runs that didn't complete).
 * Errors point into the outputs object. File references are not checked
 * here (`x-ga4gh-file` is an annotation for JSON Schema). A schema without
 * `outputs`, or an output it doesn't declare, accepts everything: the
 * declared outputs are the direct properties of `outputs`, as the profile
 * requires (it forbids `$ref`, applicators and `dependentSchemas` there).
 * One output is checked against what applies to it alone; rules of the
 * whole object (e.g. `required`, `propertyNames`) only with the whole
 * object.
 */
export type OutputsValidator = (
  value: unknown,
  output?: string
) => { valid: boolean; errors: ValidationError[] };

/** The result of checking an IO schema. */
export type IoSchemaCheck =
  | {
      valid: true;
      errors: [];
      validateInputs: InputsValidator;
      /**
       * Validity at the subschemas that decide which schemas apply, for the
       * request builder (`buildRunRequest`); a validator without it can't
       * be used to build run requests
       */
      validateAt?: SubschemaValidator;
      /**
       * Validates output values, for the output normaliser
       * (`normaliseOutputs`); a validator without it can't be used to
       * normalise outputs
       */
      validateOutputs?: OutputsValidator;
    }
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

/** Whether a URI is absolute (has a scheme). */
const isAbsolute = (uri: string) => /^[a-z][a-z0-9+.-]*:/i.test(uri);

/** A URI reference resolved against a base, without the fragment. */
function resolveUri(reference: string, base: string): string {
  return new URL(reference, base).href.split("#")[0];
}

/**
 * Keywords whose value is a schema that validation doesn't evaluate
 * (annotations): compiled on their own, so that their refs must resolve too
 */
const ANNOTATION_SCHEMA_KEYWORDS = ["contentSchema", "x-ga4gh-tabular-schema"];

/**
 * A copy of an IO schema to register for validating values: `$schema`
 * names Draft 2020-12 instead of the profile in the root and in embedded
 * resources, as "Dialect and validation of values" allows. Only schemas are
 * rewritten, not values of `const`, `enum`, `default` or `examples`.
 *
 * @param base - The URI that the root is registered under (its `$id`).
 * @param embedded - Receives the JSON Pointer of each embedded resource by
 *   its `$id`, resolved against the resource that holds it.
 */
function forValues(
  document: Record<string, unknown>,
  base: string,
  embedded: Map<string, string>
): Record<string, unknown> {
  const rewrite = (
    schema: unknown,
    path: (string | number)[],
    resource: string
  ): unknown => {
    if (!isObject(schema)) return schema;
    const copy: Record<string, unknown> = { ...schema };
    if (copy.$schema === PROFILE_ID) copy.$schema = DRAFT_2020_12;
    let inner = resource;
    if (path.length > 0 && typeof copy.$id === "string") {
      inner = resolveUri(copy.$id, resource);
      if (embedded.has(inner) || inner === base) {
        throw new Error(`The $id ${inner} is used twice.`);
      }
      embedded.set(inner, toPointer(path));
    }
    // Annotation schemas too, so that the copy owns them (see
    // `anchorLocations`) and their embedded resources are known
    for (const keyword of [...SCHEMA_KEYWORDS, ...ANNOTATION_SCHEMA_KEYWORDS]) {
      if (keyword in copy)
        copy[keyword] = rewrite(copy[keyword], [...path, keyword], inner);
    }
    for (const keyword of SCHEMA_ARRAY_KEYWORDS) {
      const value = copy[keyword];
      if (Array.isArray(value)) {
        copy[keyword] = value.map((item, i) =>
          rewrite(item, [...path, keyword, i], inner)
        );
      }
    }
    for (const keyword of SCHEMA_MAP_KEYWORDS) {
      const value = copy[keyword];
      if (isObject(value)) {
        copy[keyword] = Object.fromEntries(
          Object.entries(value).map(([key, item]) => [
            key,
            rewrite(item, [...path, keyword, key], inner),
          ])
        );
      }
    }
    return copy;
  };
  const copy = rewrite(document, [], base) as Record<string, unknown>;
  copy.$id = base;
  return copy;
}

let setUp = false;

/**
 * Sets @hyperjump/json-schema up offline: no retrieval over HTTP(S) and
 * format assertion on (once), and the profile registered from the bundled
 * copies (again if something unregistered them). These settings are global
 * to hyperjump on the page.
 */
function setUpHyperjump(): void {
  if (!setUp) {
    removeUriSchemePlugin("http");
    removeUriSchemePlugin("https");
    setShouldValidateFormat(true);
    setUp = true;
  }
  for (const schema of [...VOCABULARY_SCHEMAS, PROFILE_SCHEMA]) {
    if (!hasSchema(schema.$id as string)) {
      registerSchema(schema as SchemaObject);
    }
  }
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

/** An error result with one message about the document as a whole. */
const unusable = (error: unknown): IoSchemaCheck => ({
  valid: false,
  errors: [
    {
      pointer: "",
      keyword: "$ref",
      schemaPointer: "",
      message: `The schema can't be used: ${errorText(error)}`,
    },
  ],
});

/**
 * Locations to compile besides `inputs` and `outputs`, so that all their
 * refs resolve
 */
function otherLocations(document: Record<string, unknown>): string[] {
  const locations: string[] = [];
  walkSchemas(
    document,
    (node, at) => {
      for (const keyword of ANNOTATION_SCHEMA_KEYWORDS) {
        if (isObject(node[keyword]))
          locations.push(toPointer([...at, keyword]));
      }
    },
    [],
    true
  );
  for (const keyword of ["$defs", "definitions"]) {
    const value = document[keyword];
    if (isObject(value)) {
      for (const key of Object.keys(value)) {
        locations.push(toPointer([keyword, key]));
      }
    }
  }
  return locations;
}

/** The names of the outputs of a document (`outputs.properties`). */
function outputNames(document: Record<string, unknown>): string[] {
  const properties = isObject(document.properties) ? document.properties : {};
  const outputs = isObject(properties.outputs) ? properties.outputs : {};
  return isObject(outputs.properties) ? Object.keys(outputs.properties) : [];
}

/**
 * The subschemas whose validity decides which schemas apply to a value (the
 * branches of `anyOf` and `oneOf`, `if` and `contains`), outside embedded
 * `$id` resources, as JSON Pointers into the document.
 */
export function decidingLocations(document: Record<string, unknown>): string[] {
  const locations: string[] = [];
  const walk = (schema: unknown, path: (string | number)[]): void => {
    if (!isObject(schema)) return;
    if (path.length > 0 && typeof schema.$id === "string") return;
    for (const keyword of ["anyOf", "oneOf"]) {
      const branches = schema[keyword];
      if (Array.isArray(branches)) {
        branches.forEach((_, i) =>
          locations.push(toPointer([...path, keyword, i]))
        );
      }
    }
    for (const keyword of ["if", "contains"]) {
      if (keyword in schema) locations.push(toPointer([...path, keyword]));
    }
    for (const keyword of SCHEMA_KEYWORDS) {
      if (keyword in schema) walk(schema[keyword], [...path, keyword]);
    }
    for (const keyword of SCHEMA_ARRAY_KEYWORDS) {
      const value = schema[keyword];
      if (Array.isArray(value)) {
        value.forEach((item, i) => walk(item, [...path, keyword, i]));
      }
    }
    for (const keyword of SCHEMA_MAP_KEYWORDS) {
      const value = schema[keyword];
      if (isObject(value)) {
        for (const [key, item] of Object.entries(value)) {
          walk(item, [...path, keyword, key]);
        }
      }
    }
  };
  walk(document, []);
  return locations;
}

/** A JSON Pointer as a URI fragment. */
const fragment = (pointer: string) =>
  `#${pointer
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/")}`;

/**
 * Whether hyperjump would misread a JSON Pointer fragment: it decodes
 * fragments with `decodeURI`, which keeps the escapes of reserved
 * characters (e.g. `%23` for `#`), so a pointer to a name with such a
 * character finds nothing.
 */
function misread(fragmentWithHash: string): boolean {
  const pointer = fragmentPointer(fragmentWithHash);
  if (pointer === null) return false;
  try {
    return decodeURI(fragmentWithHash.slice(1)) !== pointer;
  } catch {
    return false;
  }
}

/**
 * Calls `visit` for every schema object in a document, with its path; with
 * `annotations`, also in the schemas of `ANNOTATION_SCHEMA_KEYWORDS`.
 */
function walkSchemas(
  schema: unknown,
  visit: (node: Record<string, unknown>, at: (string | number)[]) => void,
  path: (string | number)[] = [],
  annotations = false
): void {
  if (!isObject(schema)) return;
  visit(schema, path);
  const keywords = annotations
    ? [...SCHEMA_KEYWORDS, ...ANNOTATION_SCHEMA_KEYWORDS]
    : SCHEMA_KEYWORDS;
  for (const keyword of keywords) {
    if (keyword in schema) {
      walkSchemas(schema[keyword], visit, [...path, keyword], annotations);
    }
  }
  for (const keyword of SCHEMA_ARRAY_KEYWORDS) {
    const value = schema[keyword];
    if (Array.isArray(value)) {
      value.forEach((item, i) =>
        walkSchemas(item, visit, [...path, keyword, i], annotations)
      );
    }
  }
  for (const keyword of SCHEMA_MAP_KEYWORDS) {
    const value = schema[keyword];
    if (isObject(value)) {
      for (const [key, item] of Object.entries(value)) {
        walkSchemas(item, visit, [...path, keyword, key], annotations);
      }
    }
  }
}

/**
 * Makes the subschemas of the registered copy reachable whose JSON Pointer
 * fragment hyperjump would misread (see `misread`): each gets a generated
 * `$anchor` (or keeps its own), and local `$ref`s to them point at the
 * anchor. Other references and locations stay as they are. Anchors don't
 * change error locations, which hyperjump reports as JSON Pointers.
 * Subschemas inside embedded `$id` resources aren't anchored: there,
 * such names still can't be used.
 *
 * @param copy - The copy to register (from `forValues`), changed in place.
 * @param document - The original document, which stays unchanged.
 * @param base - The URI that the copy is registered under.
 * @param embedded - The JSON Pointer of each embedded resource by its URI.
 * @returns The URI to compile the subschema at a JSON Pointer of the
 *   document by.
 */
function anchorLocations(
  copy: Record<string, unknown>,
  document: Record<string, unknown>,
  base: string,
  embedded: Map<string, string>
): (pointer: string) => string {
  // The innermost embedded resource that a location is in, if any
  const resourceOf = (pointer: string): [string, string] | undefined => {
    let found: [string, string] | undefined;
    for (const [uri, root] of embedded) {
      if (
        (pointer === root || pointer.startsWith(`${root}/`)) &&
        (!found || root.length > found[1].length)
      ) {
        found = [uri, root];
      }
    }
    return found;
  };
  const inEmbedded = (pointer: string) => resourceOf(pointer) !== undefined;
  const used = new Set<string>();
  walkSchemas(
    copy,
    (node) => {
      if (typeof node.$anchor === "string") used.add(node.$anchor);
    },
    [],
    true
  );
  let count = 0;
  const uriFor = (pointer: string): string => {
    const resource = resourceOf(pointer);
    if (resource) {
      // hyperjump reaches an embedded resource only through a reference
      // from the registered document (not by a pointer across its
      // boundary, nor by its own URI): a generated `$defs` entry of the
      // copy refers to the location
      const [uri, root] = resource;
      const inner = pointer.slice(root.length);
      const defs = isObject(copy.$defs) ? copy.$defs : {};
      // eslint-disable-next-line no-param-reassign
      copy.$defs = defs;
      let name: string;
      do {
        count += 1;
        name = `ecc-location-${count}`;
      } while (name in defs || used.has(name));
      defs[name] = { $ref: inner === "" ? uri : `${uri}${fragment(inner)}` };
      return `${base}${fragment(`/$defs/${name}`)}`;
    }
    const byPointer = `${base}${fragment(pointer)}`;
    const node = valueAt(copy, pointer);
    // Only schemas of the root resource that the copy owns get an anchor
    if (
      !misread(fragment(pointer)) ||
      !isObject(node) ||
      node === valueAt(document, pointer)
    ) {
      return byPointer;
    }
    if (typeof node.$anchor !== "string") {
      let name: string;
      do {
        count += 1;
        name = `ecc-location-${count}`;
      } while (used.has(name));
      used.add(name);
      node.$anchor = name;
    }
    return `${base}#${node.$anchor as string}`;
  };
  walkSchemas(
    copy,
    (node, at) => {
      const ref = node.$ref;
      if (
        typeof ref !== "string" ||
        !ref.startsWith("#") ||
        !misread(ref) ||
        inEmbedded(toPointer(at))
      ) {
        return;
      }
      const target = uriFor(fragmentPointer(ref) as string);
      // The copy's own schema objects (from `forValues`), not the document's
      // eslint-disable-next-line no-param-reassign
      if (!target.startsWith(`${base}#/`)) node.$ref = target;
    },
    [],
    true
  );
  return uriFor;
}

/** Checks a document that names the profile; may throw. */
async function checkDocument(
  document: Record<string, unknown>
): Promise<IoSchemaCheck> {
  setUpHyperjump();
  const output = await validate(PROFILE_ID, document as SchemaObject, "BASIC");
  if (!output.valid) {
    const errors = toErrors(output.errors, document, metaSchemaLocation);
    return { valid: false, errors };
  }

  // Compile the schema of the values, which resolves every `$ref` from
  // the document itself, as nothing can be fetched. The document is
  // registered under its own `$id` (absolute), else under a URI of its own
  registrations += 1;
  const ownId =
    typeof document.$id === "string" && isAbsolute(document.$id)
      ? document.$id.split("#")[0]
      : undefined;
  const base =
    ownId ?? `https://ecc-io-schema.invalid/${registrations}/schema.json`;
  const embedded = new Map<string, string>();
  const copy = forValues(document, base, embedded);
  const ids = [base, ...embedded.keys()];
  const taken = ids.find((uri) => hasSchema(uri));
  if (taken !== undefined) {
    throw new Error(`The $id ${taken} is the $id of a schema in use.`);
  }
  const uriFor = anchorLocations(copy, document, base, embedded);
  const others = otherLocations(document).map(uriFor);
  const decidingUris = decidingLocations(document).map(
    (location) => [location, uriFor(location)] as const
  );
  let compiled: Awaited<ReturnType<typeof validate>>;
  let compiledOutputs: Awaited<ReturnType<typeof validate>> | undefined;
  const deciding = new Map<string, Awaited<ReturnType<typeof validate>>>();
  let registered = false;
  try {
    registerSchema(copy as SchemaObject, base);
    registered = true;
    compiled = await validate(`${base}#/properties/inputs`);
    for (const uri of others) {
      // eslint-disable-next-line no-await-in-loop
      await validate(uri);
    }
    if (isObject(document.properties) && "outputs" in document.properties) {
      compiledOutputs = await validate(uriFor("/properties/outputs"));
    }
    for (const [location, uri] of decidingUris) {
      // eslint-disable-next-line no-await-in-loop
      deciding.set(location, await validate(uri));
    }
  } finally {
    if (registered) {
      for (const uri of ids) {
        if (hasSchema(uri)) unregisterSchema(uri);
      }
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
  const validateAt: SubschemaValidator = (pointer, value) => {
    const validator = deciding.get(pointer);
    if (!validator) {
      throw new Error(`No validator for the subschema at ${pointer}.`);
    }
    return validator(value as never, "FLAG").valid;
  };
  const declared = new Set(outputNames(document));
  const validateOutputs: OutputsValidator = (value, name) => {
    if (!compiledOutputs) return { valid: true, errors: [] };
    if (name !== undefined && !declared.has(name)) {
      return { valid: true, errors: [] };
    }
    // One output is validated as the only member of the outputs object,
    // keeping only the errors at or below it (no `required`): no subschema
    // is compiled by a name that would have to survive a URI fragment
    const instance: Record<string, unknown> = {};
    if (name !== undefined) {
      Object.defineProperty(instance, name, {
        value,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    const target = name === undefined ? value : instance;
    const result = compiledOutputs(target as never, "BASIC");
    if (result.valid) return { valid: true, errors: [] };
    const prefix = name === undefined ? "" : toPointer([name]);
    const errors = toErrors(result.errors, target, valuesLocation).filter(
      (error) =>
        name === undefined ||
        error.pointer === prefix ||
        error.pointer.startsWith(`${prefix}/`)
    );
    return { valid: errors.length === 0, errors };
  };
  return {
    valid: true,
    errors: [],
    validateInputs,
    validateAt,
    validateOutputs,
  };
}

/** Checks run one after the other: hyperjump's registry is global */
let queue: Promise<unknown> = Promise.resolve();

/** The default validator: @hyperjump/json-schema, offline. */
export const hyperjumpValidator: IoSchemaValidator = {
  check(document) {
    if (!isObject(document)) {
      return Promise.resolve({
        valid: false,
        errors: [
          {
            pointer: "",
            keyword: "type",
            schemaPointer: "",
            message: "An IO schema must be a JSON object.",
          },
        ],
      });
    }
    if (document.$schema !== PROFILE_ID) {
      return Promise.resolve({
        valid: false,
        errors: [
          {
            pointer: "/$schema",
            keyword: "$schema",
            schemaPointer: "",
            message: keywordMessage("$schema", undefined, document.$schema),
          },
        ],
      });
    }
    const result = queue.then(() =>
      checkDocument(document).catch((error) => unusable(error))
    );
    queue = result;
    return result;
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
