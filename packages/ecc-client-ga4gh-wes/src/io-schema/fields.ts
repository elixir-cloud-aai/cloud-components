/**
 * Field descriptors of IO schema forms: what to render for each input of
 * `inputs`, at any depth, independent of how it is rendered. The form
 * element renders descriptors with controls, so that another source of
 * descriptors (e.g. a form library) could replace this module without
 * changing the element's API.
 *
 * Controls are chosen as the portals guide says (step 4, "Fallbacks"): by
 * `type`, `format` and `enum`. Only local references (`#/...`) are followed;
 * the schema has been checked before, so they all resolve.
 */
import { parsePointer, toPointer } from "./pointer.js";
import type { Path } from "./values.js";

/** A JSON Schema of an input, or `true`/`false`. */
export type Schema = Record<string, unknown>;

/** How an input is edited. */
export type ControlKind =
  | "text"
  | "number"
  | "checkbox"
  | "select"
  | "date"
  | "time"
  | "datetime"
  | "group"
  | "json";

/** One input of the form. */
export interface Field {
  /** Property name, or the item index in a list */
  name: string;
  /** Path of the value in the input values */
  path: Path;
  /** JSON Pointer of the value in the input values */
  pointer: string;
  /** The schema of the input, with local `$ref`s merged in */
  schema: Schema;
  /** The schema as written, with the input's own keywords (e.g. widgets) */
  ownSchema: Schema;
  title: string;
  control: ControlKind;
  /** The JSON type of the value, without `null` */
  type?: string;
  /** Whether the value may be `null` */
  nullable: boolean;
  /** Whether the enclosing object lists the input in `required` */
  required: boolean;
  /** The values of `enum` (or `const`), for choices */
  choices?: unknown[];
  /** The fields of an object */
  children: Field[];
}

const MAX_DEPTH = 32;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The schema at a local reference (`#/...`) of a document, or `{}`. */
function target(document: Schema, ref: string): Schema {
  if (!ref.startsWith("#")) return {};
  let pointer: string;
  try {
    pointer = decodeURIComponent(ref.slice(1));
    let value: unknown = document;
    for (const segment of parsePointer(pointer)) {
      if (!isObject(value) && !Array.isArray(value)) return {};
      value = (value as Record<string, unknown>)[segment];
    }
    return isObject(value) ? value : {};
  } catch {
    return {};
  }
}

/**
 * A schema with its local `$ref`s merged in: the referenced schema's
 * keywords, overridden by the schema's own (as both apply in 2020-12).
 */
export function resolve(document: Schema, schema: unknown): Schema {
  let current: Schema = isObject(schema) ? schema : {};
  const seen = new Set<string>();
  for (let depth = 0; depth < MAX_DEPTH; depth += 1) {
    const ref = current.$ref;
    if (typeof ref !== "string" || seen.has(ref)) break;
    seen.add(ref);
    const own: Schema = { ...current };
    delete own.$ref;
    current = { ...target(document, ref), ...own };
    if (current.$ref === ref) delete current.$ref;
  }
  return current;
}

/** The JSON type of a schema without `null`, and whether it allows `null`. */
export function typeOf(schema: Schema): { type?: string; nullable: boolean } {
  const { type } = schema;
  if (typeof type === "string") return { type, nullable: type === "null" };
  if (Array.isArray(type)) {
    const others = type.filter((t) => t !== "null");
    return {
      type: others.length === 1 ? String(others[0]) : undefined,
      nullable: type.includes("null"),
    };
  }
  // Without `type`: what the other keywords imply
  if (isObject(schema.properties)) return { type: "object", nullable: false };
  if (isObject(schema.items)) return { type: "array", nullable: false };
  if (isObject(schema["x-ga4gh-file"])) {
    return { type: "string", nullable: false };
  }
  const choices = choicesOf(schema);
  if (choices && choices.length > 0) {
    const types = new Set(choices.map((c) => jsonType(c)));
    types.delete("null");
    return {
      type: types.size === 1 ? [...types][0] : undefined,
      nullable: choices.includes(null),
    };
  }
  return { nullable: false };
}

/** The JSON type of a value. */
export function jsonType(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number") {
    return Number.isInteger(value) ? "integer" : "number";
  }
  return typeof value;
}

/** The values of `enum`, or of `const`, if any. */
export function choicesOf(schema: Schema): unknown[] | undefined {
  if (Array.isArray(schema.enum)) return schema.enum;
  if ("const" in schema) return [schema.const];
  return undefined;
}

/** The control for a schema without a widget hint (by type, format, enum). */
export function controlByType(schema: Schema): ControlKind {
  const { type } = typeOf(schema);
  if (choicesOf(schema)) return "select";
  switch (type) {
    case "boolean":
      return "checkbox";
    case "integer":
    case "number":
      return "number";
    case "string":
      if (schema.format === "date") return "date";
      if (schema.format === "time") return "time";
      if (schema.format === "date-time") return "datetime";
      return "text";
    case "object":
      return isObject(schema.properties) ? "group" : "json";
    default:
      return "json";
  }
}

/** The title of an input: its `title`, else its name. */
const titleOf = (schema: Schema, name: string) =>
  typeof schema.title === "string" && schema.title !== "" ? schema.title : name;

/**
 * Describes one input.
 *
 * @param document - The IO schema.
 * @param ownSchema - The schema of the input as written.
 * @param name - Its property name.
 * @param path - Path of its value.
 * @param required - Whether the enclosing object requires it.
 * @param depth - Nesting depth, to stop at cycles.
 */
export function describeField(
  document: Schema,
  ownSchema: unknown,
  name: string,
  path: Path,
  required: boolean,
  depth = 0
): Field {
  const own = isObject(ownSchema) ? ownSchema : {};
  const schema = resolve(document, own);
  const { type, nullable } = typeOf(schema);
  let control = controlByType(schema);
  if (control === "group" && depth >= MAX_DEPTH) control = "json";
  const field: Field = {
    name,
    path,
    pointer: toPointer(path),
    schema,
    ownSchema: own,
    title: titleOf(schema, name),
    control,
    type,
    nullable,
    required,
    choices: choicesOf(schema),
    children: [],
  };
  if (control === "group") {
    field.children = describeProperties(document, schema, path, depth + 1);
  }
  return field;
}

/** Describes the properties of an object schema. */
export function describeProperties(
  document: Schema,
  schema: Schema,
  path: Path,
  depth = 0
): Field[] {
  const properties = isObject(schema.properties) ? schema.properties : {};
  const required = Array.isArray(schema.required) ? schema.required : [];
  return Object.entries(properties).map(([name, property]) =>
    describeField(
      document,
      property,
      name,
      [...path, name],
      required.includes(name),
      depth
    )
  );
}

/** The schema of `inputs` of an IO schema, resolved. */
export function inputsSchema(document: Schema): Schema {
  const properties = isObject(document.properties) ? document.properties : {};
  return resolve(document, properties.inputs);
}

/** Describes the inputs of an IO schema. */
export function describeInputs(document: Schema): Field[] {
  return describeProperties(document, inputsSchema(document), []);
}

/**
 * The defaults of a field: its own `default`, else, for an object, the
 * defaults of its fields; `undefined` if none.
 */
export function defaultOf(field: Field): unknown {
  if ("default" in field.schema) return field.schema.default;
  if (field.control !== "group") return undefined;
  const value: Record<string, unknown> = {};
  for (const child of field.children) {
    const childDefault = defaultOf(child);
    if (childDefault !== undefined) value[child.name] = childDefault;
  }
  return Object.keys(value).length > 0 ? value : undefined;
}

/** The fields at any depth, depth first. */
export function* allFields(fields: Field[]): Generator<Field> {
  for (const field of fields) {
    yield field;
    yield* allFields(field.children);
  }
}
