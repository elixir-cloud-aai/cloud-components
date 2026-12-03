/**
 * Checks of the file reference values in input values, by the schema rather
 * than by the form's controls: JSON Schema can't check them (files,
 * "Values"), and a form shows only one branch of a union, so the checks
 * walk the values along the schema and check every string at a location
 * where a file reference applies: its own schema, a branch of `anyOf` or
 * `oneOf` (whichever branch the form shows), `allOf`, items, `prefixItems`,
 * `properties`, `patternProperties` and `additionalProperties`. Only
 * references by JSON Pointer from the root are followed, and none inside an
 * embedded resource (`$id`), as by the form's fields.
 */
import { checkFileValue, DEFAULT_ALLOWED_SCHEMES } from "./files.js";
import { parsePointer, toPointer } from "./pointer.js";
import type { Path } from "./values.js";

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Locations of the values deeper than this aren't walked */
const MAX_DEPTH = 64;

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

/**
 * The refused file reference values in input values.
 *
 * @param document - The IO schema.
 * @param schema - The schema of the values (`inputs`).
 * @param values - The input values.
 * @param allowedSchemes - The deployment's allow-list.
 */
export function fileValueErrors(
  document: unknown,
  schema: unknown,
  values: unknown,
  allowedSchemes: readonly string[] = DEFAULT_ALLOWED_SCHEMES
): FileValueError[] {
  const errors = new Map<string, FileValueError>();
  const walk = (
    node: unknown,
    value: unknown,
    path: (string | number)[],
    refs: readonly string[],
    outerResource = false
  ): void => {
    if (!isObject(node) || path.length > MAX_DEPTH) return;
    const inResource =
      outerResource || (node !== schema && typeof node.$id === "string");
    // Schemas that apply at the same location
    if (
      !inResource &&
      typeof node.$ref === "string" &&
      !refs.includes(node.$ref)
    ) {
      walk(target(document, node.$ref), value, path, [...refs, node.$ref]);
    }
    for (const keyword of ["allOf", "anyOf", "oneOf"]) {
      const branches = node[keyword];
      if (Array.isArray(branches)) {
        for (const branch of branches) {
          walk(branch, value, path, refs, inResource);
        }
      }
    }
    const file = node["x-ga4gh-file"];
    if (isObject(file) && typeof value === "string") {
      const pointer = toPointer(path);
      const message = checkFileValue(file, value, allowedSchemes);
      if (message && !errors.has(pointer)) {
        errors.set(pointer, { pointer, path: [...path], message });
      }
    }
    // Values inside, which reset the references on the path
    if (Array.isArray(value)) {
      const prefix = Array.isArray(node.prefixItems) ? node.prefixItems : [];
      value.forEach((item, i) => {
        const itemSchema = i < prefix.length ? prefix[i] : node.items;
        walk(itemSchema, item, [...path, i], [], inResource);
      });
    } else if (isObject(value)) {
      const properties = isObject(node.properties) ? node.properties : {};
      const patterns = isObject(node.patternProperties)
        ? Object.entries(node.patternProperties)
        : [];
      for (const [key, item] of Object.entries(value)) {
        let matched = false;
        if (Object.prototype.hasOwnProperty.call(properties, key)) {
          walk(properties[key], item, [...path, key], [], inResource);
          matched = true;
        }
        for (const [pattern, patternSchema] of patterns) {
          let regex: RegExp | undefined;
          try {
            regex = new RegExp(pattern, "u");
          } catch {
            regex = undefined;
          }
          if (regex?.test(key)) {
            walk(patternSchema, item, [...path, key], [], inResource);
            matched = true;
          }
        }
        if (!matched) {
          walk(node.additionalProperties, item, [...path, key], [], inResource);
        }
      }
    }
  };
  walk(schema, values, [], []);
  return [...errors.values()];
}
