/**
 * Checks of the file reference values in input values, by the schema rather
 * than by the form's controls: JSON Schema can't check them (files,
 * "Values"), and a form shows only one branch of a union, so the checks
 * walk the values along the schema and check strings at the locations where
 * a file reference applies.
 *
 * The walk follows `$ref` (by JSON Pointer from the root, none inside an
 * embedded `$id` resource), `allOf`, `anyOf`, `oneOf`, `if`/`then`/`else`
 * (both branches), `dependentSchemas`, `properties`, `patternProperties`,
 * `additionalProperties`, `unevaluatedProperties`, `prefixItems`, `items`,
 * `unevaluatedItems` and `contains`. In a union, a string that a branch
 * without a file reference takes (by `type`, `const`, `enum` and `pattern`)
 * isn't checked as a file reference. Values nested too deeply, or schemas
 * too large to walk, fail closed.
 */
import { checkFileValue, DEFAULT_ALLOWED_SCHEMES } from "./files.js";
import { parsePointer, toPointer } from "./pointer.js";
import type { Path } from "./values.js";

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Values nested deeper than this fail the checks */
const MAX_DEPTH = 64;

/** Schema nodes visited at most, over all locations */
const MAX_VISITS = 100000;

/** A refused file reference value. */
export interface FileValueError {
  /** JSON Pointer of the value in the input values */
  pointer: string;
  path: Path;
  message: string;
}

/** The schema at a local reference (`#/...`), or `undefined`. */
function target(document: unknown, ref: string): unknown {
  if (!ref.startsWith("#")) return undefined;
  try {
    let value: unknown = document;
    for (const segment of parsePointer(decodeURIComponent(ref.slice(1)))) {
      if (!isObject(value) && !Array.isArray(value)) return undefined;
      value = (value as Record<string, unknown>)[segment];
    }
    return value;
  } catch {
    return undefined;
  }
}

/** A regular expression of a schema, or `undefined` if it doesn't compile. */
function regexOf(pattern: string): RegExp | undefined {
  try {
    return new RegExp(pattern, "u");
  } catch {
    return undefined;
  }
}

/**
 * Whether a union branch without a file reference takes a string, by its
 * `type`, `const`, `enum` and `pattern` (after one local `$ref`).
 */
function takesString(document: unknown, branch: unknown, value: string) {
  let schema = branch;
  if (isObject(schema) && typeof schema.$ref === "string") {
    schema = target(document, schema.$ref);
  }
  if (!isObject(schema) || isObject(schema["x-ga4gh-file"])) return false;
  const { type } = schema;
  if (
    type !== undefined &&
    !(Array.isArray(type) ? type : [type]).includes("string")
  ) {
    return false;
  }
  if ("const" in schema && schema.const !== value) return false;
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) return false;
  if (typeof schema.pattern === "string") {
    const regex = regexOf(schema.pattern);
    if (!regex || !regex.test(value)) return false;
  }
  return true;
}

/**
 * The refused file reference values in input values.
 *
 * @param document - The IO schema.
 * @param schema - The schema of the values (`inputs`).
 * @param values - The input values.
 * @param allowedSchemes - The deployment's allow-list.
 * @returns The refused values, in the order of the values.
 */
export function fileValueErrors(
  document: unknown,
  schema: unknown,
  values: unknown,
  allowedSchemes: readonly string[] = DEFAULT_ALLOWED_SCHEMES
): FileValueError[] {
  const errors = new Map<string, FileValueError>();
  const refuse = (path: (string | number)[], message: string) => {
    const pointer = toPointer(path);
    if (!errors.has(pointer)) {
      errors.set(pointer, { pointer, path: [...path], message });
    }
  };
  let visits = 0;
  let tooLarge = false;

  /**
   * Walks the schemas at one location of the values. `seen` holds the
   * schema nodes already walked there, which bounds the walk by the size of
   * the schema and stops cycles.
   */
  const walk = (
    node: unknown,
    value: unknown,
    path: (string | number)[],
    seen: Set<object>,
    outerResource = false
  ): void => {
    if (!isObject(node) || seen.has(node) || tooLarge) return;
    seen.add(node);
    visits += 1;
    if (visits > MAX_VISITS) {
      tooLarge = true;
      return;
    }
    if (path.length > MAX_DEPTH) {
      refuse(path, "These values are nested too deeply to check.");
      return;
    }
    const inResource =
      outerResource || (node !== schema && typeof node.$id === "string");
    const here = (child: unknown) => walk(child, value, path, seen, inResource);

    // Schemas that apply at the same location
    if (!inResource && typeof node.$ref === "string") {
      here(target(document, node.$ref));
    }
    for (const keyword of ["allOf", "then", "else"]) {
      const applied = node[keyword];
      if (Array.isArray(applied)) applied.forEach(here);
      else here(applied);
    }
    for (const keyword of ["anyOf", "oneOf"]) {
      const branches = node[keyword];
      if (Array.isArray(branches)) {
        // A string that a branch without a file reference takes isn't one
        const plain =
          typeof value === "string" &&
          branches.some((branch) => takesString(document, branch, value));
        if (!plain) branches.forEach(here);
      }
    }
    if (isObject(value) && isObject(node.dependentSchemas)) {
      for (const [key, dependent] of Object.entries(node.dependentSchemas)) {
        if (Object.prototype.hasOwnProperty.call(value, key)) here(dependent);
      }
    }
    const file = node["x-ga4gh-file"];
    if (isObject(file) && typeof value === "string") {
      const message = checkFileValue(file, value, allowedSchemes);
      if (message) refuse(path, message);
    }

    // Values inside: a new location, with its own schema nodes
    const inside = (child: unknown, item: unknown, key: string | number) =>
      walk(child, item, [...path, key], new Set(), inResource);
    if (Array.isArray(value)) {
      const prefix = Array.isArray(node.prefixItems) ? node.prefixItems : [];
      const rest = "items" in node ? node.items : node.unevaluatedItems;
      value.forEach((item, i) => {
        inside(i < prefix.length ? prefix[i] : rest, item, i);
        if ("contains" in node) inside(node.contains, item, i);
      });
    } else if (isObject(value)) {
      const properties = isObject(node.properties) ? node.properties : {};
      const patterns = isObject(node.patternProperties)
        ? Object.entries(node.patternProperties).map(
            ([pattern, patternSchema]) =>
              [regexOf(pattern), patternSchema] as const
          )
        : [];
      const rest =
        "additionalProperties" in node
          ? node.additionalProperties
          : node.unevaluatedProperties;
      for (const [key, item] of Object.entries(value)) {
        let matched = false;
        if (Object.prototype.hasOwnProperty.call(properties, key)) {
          inside(properties[key], item, key);
          matched = true;
        }
        for (const [regex, patternSchema] of patterns) {
          if (regex?.test(key)) {
            inside(patternSchema, item, key);
            matched = true;
          }
        }
        if (!matched) inside(rest, item, key);
      }
    }
  };
  walk(schema, values, [], new Set());
  if (tooLarge) {
    return [
      {
        pointer: "",
        path: [],
        message: "The input schema is too large to check file references.",
      },
    ];
  }
  return [...errors.values()];
}
