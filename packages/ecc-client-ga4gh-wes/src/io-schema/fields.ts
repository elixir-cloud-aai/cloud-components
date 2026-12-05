/**
 * Field descriptors of IO schema forms: what to render for each input of
 * `inputs`, at any depth, independent of how it is rendered. The form
 * element renders descriptors with controls, so that another source of
 * descriptors (e.g. a form library) could replace this module without
 * changing the element's API.
 *
 * Controls are chosen by the widget hint (`x-ga4gh-ui-widget`) where it
 * fits its schema (UI widgets, "Rules"), else as the portals guide says
 * (step 4, "Fallbacks"): by `type`, `format` and `enum`. Only local references (`#/...`) are followed;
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
  | "json"
  | "textarea"
  | "slider"
  | "multiselect"
  | "typeahead"
  | "color"
  | "tags"
  | "file"
  | "list"
  | "union"
  | "section";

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
  /**
   * The `x-ga4gh-file` annotation of a file reference, also of the file
   * branch of an `anyOf`/`oneOf` union (e.g. CWL's `[File, string]`)
   */
  file?: Record<string, unknown>;
}

const MAX_DEPTH = 32;

/** Fields that a form describes at most; deeper inputs become JSON */
export const MAX_FIELDS = 1000;

/** State of one walk over the inputs */
interface Walk {
  /** Fields described so far */
  count: number;
}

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

/** Keywords whose tighter value wins when a reference and its schema both have them */
const LOWER_BOUNDS = [
  "minimum",
  "exclusiveMinimum",
  "minLength",
  "minItems",
  "minProperties",
];
const UPPER_BOUNDS = [
  "maximum",
  "exclusiveMaximum",
  "maxLength",
  "maxItems",
  "maxProperties",
];

/**
 * A referenced schema combined with the referencing schema's own keywords,
 * as both apply in 2020-12: `required` and `allOf` are joined,
 * `properties` merged, bounds take the tighter value, `enum`s the values
 * in both; other keywords are the referencing schema's own.
 */
function combine(referenced: Schema, own: Schema): Schema {
  const result: Schema = { ...referenced, ...own };
  const both = (key: string) => key in referenced && key in own;
  if (both("required") && Array.isArray(referenced.required)) {
    const owned = Array.isArray(own.required) ? own.required : [];
    result.required = [...new Set([...referenced.required, ...owned])];
  }
  if (
    both("allOf") &&
    Array.isArray(referenced.allOf) &&
    Array.isArray(own.allOf)
  ) {
    result.allOf = [...referenced.allOf, ...own.allOf];
  }
  for (const key of ["properties", "patternProperties"]) {
    const theirs = referenced[key];
    const ours = own[key];
    if (isObject(theirs) && isObject(ours)) {
      result[key] = { ...theirs, ...ours };
    }
  }
  for (const key of [...LOWER_BOUNDS, ...UPPER_BOUNDS]) {
    if (
      both(key) &&
      typeof referenced[key] === "number" &&
      typeof own[key] === "number"
    ) {
      const pick = LOWER_BOUNDS.includes(key) ? Math.max : Math.min;
      result[key] = pick(referenced[key] as number, own[key] as number);
    }
  }
  if (
    both("enum") &&
    Array.isArray(referenced.enum) &&
    Array.isArray(own.enum)
  ) {
    const theirs = referenced.enum.map((value) => JSON.stringify(value));
    result.enum = own.enum.filter((value) =>
      theirs.includes(JSON.stringify(value))
    );
  }
  return result;
}

/**
 * A schema with its local `$ref`s combined in (see `combine`), for
 * describing fields; validation uses the schema itself.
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
    current = combine(target(document, ref), own);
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
  if (
    type === undefined &&
    (Array.isArray(schema.anyOf) || Array.isArray(schema.oneOf))
  ) {
    return "union";
  }
  switch (type) {
    case "boolean":
      return "checkbox";
    case "integer":
    case "number":
      return "number";
    case "string":
      if (isObject(schema["x-ga4gh-file"])) return "file";
      if (schema.format === "date") return "date";
      if (schema.format === "time") return "time";
      if (schema.format === "date-time") return "datetime";
      return "text";
    case "object":
      return isObject(schema.properties) ? "group" : "json";
    case "array":
      return isObject(schema.items) && !("prefixItems" in schema)
        ? "list"
        : "json";
    default:
      return "json";
  }
}

const NUMERIC = ["integer", "number"];

const hasLower = (schema: Schema) =>
  typeof schema.minimum === "number" ||
  typeof schema.exclusiveMinimum === "number";
const hasUpper = (schema: Schema) =>
  typeof schema.maximum === "number" ||
  typeof schema.exclusiveMaximum === "number";

/** Whether an array schema's `items` are strings, and their `enum`. */
function stringItems(schema: Schema): { strings: boolean; choices: boolean } {
  const items = isObject(schema.items) ? schema.items : undefined;
  if (!items) return { strings: false, choices: false };
  const choices = Array.isArray(items.enum);
  const strings =
    items.type === "string" ||
    (choices && (items.enum as unknown[]).every((v) => typeof v === "string"));
  return { strings, choices };
}

/**
 * The control of a widget hint if it fits the schema that carries it, else
 * `undefined`. The keywords that a widget needs must be in that schema (not
 * behind `$ref`), so the fit is checked on `own`. Radio buttons, switches
 * and typeaheads with `enum` render as dropdowns and checkboxes, which the
 * profile allows, until the design package has those controls.
 */
function widgetControl(widget: string, own: Schema): ControlKind | undefined {
  const { type } = typeOf(own);
  const enumOwn = Array.isArray(own.enum) || "const" in own;
  switch (widget) {
    case "text":
      return type === "string" ? "text" : undefined;
    case "textarea":
      return type === "string" ? "textarea" : undefined;
    case "number":
      return type && NUMERIC.includes(type) ? "number" : undefined;
    case "slider":
      return type && NUMERIC.includes(type) && hasLower(own) && hasUpper(own)
        ? "slider"
        : undefined;
    case "dropdown":
      if (type === "array") {
        const items = stringItems(own);
        return items.choices && items.strings ? "multiselect" : undefined;
      }
      return enumOwn ? "select" : undefined;
    case "radio":
      return enumOwn ? "select" : undefined;
    case "typeahead":
      if (type !== "string") return undefined;
      if (enumOwn) return "select";
      return Array.isArray(own.examples) ? "typeahead" : undefined;
    case "checkbox":
    case "switch":
      return type === "boolean" ? "checkbox" : undefined;
    case "date-picker":
      return type === "string" && own.format === "date" ? "date" : undefined;
    case "time-picker":
      return type === "string" && own.format === "time" ? "time" : undefined;
    case "datetime-picker":
      return type === "string" && own.format === "date-time"
        ? "datetime"
        : undefined;
    case "color-picker":
      return type === "string" ? "color" : undefined;
    case "tags": {
      if (type !== "array") return undefined;
      const items = stringItems(own);
      if (!items.strings) return undefined;
      return items.choices ? "multiselect" : "tags";
    }
    case "file-picker":
    case "directory-picker":
      return isObject(own["x-ga4gh-file"]) ? "file" : undefined;
    default:
      // Viewers, custom and unknown widgets render by type
      return undefined;
  }
}

/**
 * The control of an input: by its widget hint where it fits (checked on
 * the schema as written), else by `type`, `format` and `enum` of the
 * resolved schema.
 */
export function controlOf(own: Schema, schema: Schema): ControlKind {
  const widget = own["x-ga4gh-ui-widget"];
  if (typeof widget === "string") {
    const control = widgetControl(widget, own);
    if (control) return control;
  }
  return controlByType(schema);
}

/**
 * The file reference annotation of a schema: its own `x-ga4gh-file`, or
 * that of a branch of `anyOf`/`oneOf` (after local references).
 */
export function fileAnnotation(
  document: Schema,
  schema: Schema
): Record<string, unknown> | undefined {
  if (isObject(schema["x-ga4gh-file"])) return schema["x-ga4gh-file"];
  for (const keyword of ["anyOf", "oneOf"]) {
    const branches = schema[keyword];
    if (Array.isArray(branches)) {
      for (const branch of branches) {
        const resolved = resolve(document, branch);
        if (isObject(resolved["x-ga4gh-file"])) {
          return resolved["x-ga4gh-file"];
        }
      }
    }
  }
  return undefined;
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
 * @param refs - References followed on the way, to stop at cycles.
 * @param inResource - Whether the input is in an embedded resource.
 * @param walk - State of the walk.
 */
export function describeField(
  document: Schema,
  ownSchema: unknown,
  name: string,
  path: Path,
  required: boolean,
  depth = 0,
  refs: readonly string[] = [],
  inResource = false,
  walk: Walk = { count: 0 }
): Field {
  // eslint-disable-next-line no-param-reassign
  walk.count += 1;
  const own = isObject(ownSchema) ? ownSchema : {};
  const inner = inResource || typeof own.$id === "string";
  const ref = typeof own.$ref === "string" ? own.$ref : undefined;
  const cyclic = ref !== undefined && refs.includes(ref);
  const followed = ref !== undefined && !inner && !cyclic;
  let schema: Schema = own;
  if (followed) schema = resolve(document, own);
  else if (ref !== undefined) {
    schema = { ...own };
    delete schema.$ref;
  }
  const { type, nullable } = typeOf(schema);
  let control =
    cyclic || (ref !== undefined && !followed)
      ? "json"
      : controlOf(own, schema);
  if (
    control === "group" &&
    (depth >= MAX_DEPTH ||
      walk.count +
        Object.keys(isObject(schema.properties) ? schema.properties : {})
          .length >
        MAX_FIELDS)
  ) {
    control = "json";
  }
  // File references are edited as files, whatever widget they carry;
  // unions with a file branch too
  let file: Record<string, unknown> | undefined;
  if (!cyclic && (ref === undefined || followed)) {
    file = fileAnnotation(document, schema);
    if (file && (isObject(schema["x-ga4gh-file"]) || control === "json")) {
      control = "file";
    } else {
      file = undefined;
    }
  }
  const field: Field = {
    name,
    path,
    pointer: toPointer(path),
    file,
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
    field.children = describeProperties(
      document,
      schema,
      path,
      depth + 1,
      ref === undefined ? refs : [...refs, ref],
      inner,
      walk
    );
  }
  return field;
}

/** Describes the properties of an object schema. */
export function describeProperties(
  document: Schema,
  schema: Schema,
  path: Path,
  depth = 0,
  refs: readonly string[] = [],
  inResource = false,
  walk: Walk = { count: 0 }
): Field[] {
  const properties = isObject(schema.properties) ? schema.properties : {};
  // Required names also come from allOf branches (with or without
  // properties of their own)
  const required = [
    ...(Array.isArray(schema.required) ? schema.required : []),
    ...(Array.isArray(schema.allOf) ? schema.allOf : []).flatMap((branch) => {
      const resolved = inResource ? branch : resolve(document, branch);
      return isObject(resolved) && Array.isArray(resolved.required)
        ? resolved.required
        : [];
    }),
  ];
  const fields = Object.entries(properties).map(([name, property]) =>
    describeField(
      document,
      property,
      name,
      [...path, name],
      required.includes(name),
      depth,
      refs,
      inResource,
      walk
    )
  );
  // Branches of `allOf` with properties (e.g. nf-core's parameter groups)
  // become sections of the same object
  const allOf = Array.isArray(schema.allOf) ? schema.allOf : [];
  allOf.forEach((branch, i) => {
    if (depth >= MAX_DEPTH || walk.count >= MAX_FIELDS || !isObject(branch)) {
      return;
    }
    const ref = typeof branch.$ref === "string" ? branch.$ref : undefined;
    if (ref && (inResource || refs.includes(ref))) return;
    const section = ref ? resolve(document, branch) : branch;
    if (!isObject(section.properties)) return;
    // eslint-disable-next-line no-param-reassign
    walk.count += 1;
    fields.push({
      name: `section-${i}`,
      path,
      pointer: toPointer(path),
      schema: section,
      ownSchema: branch,
      title: typeof section.title === "string" ? section.title : "",
      control: "section",
      nullable: false,
      required: false,
      children: describeProperties(
        document,
        section,
        path,
        depth + 1,
        ref ? [...refs, ref] : refs,
        inResource || typeof section.$id === "string",
        walk
      ),
    });
  });
  return fields;
}

/** The fields of an object with the fields of its sections in place. */
export function withoutSections(fields: Field[]): Field[] {
  return fields.flatMap((field) =>
    field.control === "section" ? withoutSections(field.children) : [field]
  );
}

/** The schema of `inputs` of an IO schema, resolved. */
export function inputsSchema(document: Schema): Schema {
  const properties = isObject(document.properties) ? document.properties : {};
  return resolve(document, properties.inputs);
}

/** Describes the inputs of an IO schema. */
export function describeInputs(document: Schema): Field[] {
  const properties = isObject(document.properties) ? document.properties : {};
  const inputs = isObject(properties.inputs) ? properties.inputs : {};
  if (typeof inputs.$id === "string") {
    // An embedded resource: its references resolve against its own $id
    const own = { ...inputs };
    delete own.$ref;
    return describeProperties(document, own, [], 0, [], true);
  }
  const schema = inputsSchema(document);
  const count = Object.keys(
    isObject(schema.properties) ? schema.properties : {}
  ).length;
  if (count > MAX_FIELDS) {
    // Too many inputs for fields: all of them are edited as one JSON value
    return [
      {
        name: "inputs",
        path: [],
        pointer: "",
        schema,
        ownSchema: inputs,
        title: typeof schema.title === "string" ? schema.title : "Inputs",
        control: "json",
        type: "object",
        nullable: false,
        required: true,
        children: [],
      },
    ];
  }
  return describeProperties(document, schema, []);
}

/**
 * The defaults of a field: its own `default`, else, for an object, the
 * defaults of its fields, and, given the document, for a union the default
 * of its first branch (the one a form shows first); `undefined` if none.
 */
export function defaultOf(
  field: Field,
  document?: Schema,
  unions: ReadonlySet<object> = new Set()
): unknown {
  if ("default" in field.schema) return field.schema.default;
  if (field.control === "union" && document) {
    // A first branch that leads back to a union on the way has no default
    if (unions.has(field.ownSchema) || unions.size >= MAX_DEPTH)
      return undefined;
    return defaultOf(
      // eslint-disable-next-line no-use-before-define
      describeBranch(document, field, 0),
      document,
      new Set(unions).add(field.ownSchema)
    );
  }
  if (field.control !== "group") return undefined;
  const value: Record<string, unknown> = {};
  for (const child of withoutSections(field.children)) {
    // The unions on the way go down too, so that a union met again below a
    // group (e.g. a tree) stops there
    const childDefault = defaultOf(child, document, unions);
    if (childDefault !== undefined) {
      // Own properties, so that a property named __proto__ is kept
      Object.defineProperty(value, child.name, {
        value: childDefault,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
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

/** The JSON value that a new list item or a chosen branch starts from. */
export function emptyValue(field: Field): unknown {
  const fallback = defaultOf(field);
  if (fallback !== undefined) return fallback;
  if (field.choices && field.choices.length > 0) return field.choices[0];
  switch (field.type) {
    case "string":
      return "";
    case "boolean":
      return false;
    case "object":
      return {};
    case "array":
      return [];
    default:
      return null;
  }
}

/** Describes item `index` of a list input. */
export function describeItem(
  document: Schema,
  list: Field,
  index: number
): Field {
  return describeField(
    document,
    list.schema.items,
    `Item ${index + 1}`,
    [...list.path, index],
    true,
    list.path.length + 1
  );
}

/** The branches of a union input (`anyOf` or `oneOf`). */
export function branchesOf(field: Field): unknown[] {
  const { anyOf, oneOf } = field.schema;
  if (Array.isArray(anyOf)) return anyOf;
  if (Array.isArray(oneOf)) return oneOf;
  return [];
}

/** Describes branch `index` of a union input, at the union's location. */
export function describeBranch(
  document: Schema,
  union: Field,
  index: number
): Field {
  const branch = branchesOf(union)[index];
  const field = describeField(
    document,
    branch,
    union.name,
    union.path,
    union.required,
    union.path.length + 1
  );
  return { ...field, title: union.title };
}

/** A label of a union branch: its title, else its type, else its number. */
export function branchLabel(
  document: Schema,
  branch: unknown,
  index: number
): string {
  const schema = resolve(document, branch);
  if (typeof schema.title === "string" && schema.title !== "") {
    return schema.title;
  }
  const { type } = typeOf(schema);
  if (isObject(schema["x-ga4gh-file"])) return "File";
  return type ? type[0].toUpperCase() + type.slice(1) : `Option ${index + 1}`;
}
