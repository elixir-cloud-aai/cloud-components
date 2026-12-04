/**
 * Checks of the file reference values in input values, by the schema rather
 * than by the form's controls: JSON Schema can't check them (files,
 * "Values"), and a form shows only one branch of a union, so the checks
 * walk the values along the schema and check strings at the locations where
 * a file reference applies.
 *
 * The walk follows `$ref` (JSON Pointers, `$anchor`s, `$dynamicAnchor`s
 * and absolute URIs of the document and its embedded `$id` resources;
 * the meta-schemas have no file references), `$dynamicRef` (to every
 * schema with its anchor name), `allOf`, `anyOf`,
 * `oneOf`, `if`/`then`/`else` (both branches), `dependentSchemas`,
 * `properties`, `patternProperties`, `additionalProperties`,
 * `unevaluatedProperties`, `prefixItems`, `items`, `unevaluatedItems` and
 * `contains`. It doesn't evaluate which branches apply, so it may check
 * more than validation does, never less. In a union, a string isn't
 * checked as a file reference if a branch without a file reference surely
 * takes it: one with only `type`, `const`, `enum`, `pattern`,
 * `minLength`, `maxLength`, `allOf` and `$ref` (and annotations). Values
 * nested too deeply, behind references that can't be followed, or in
 * schemas too large to walk, fail closed.
 */
import { hasSchema } from "@hyperjump/json-schema/draft-2020-12";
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

/** The base URI of a document without an absolute `$id` of its own */
const ROOT = "https://ecc-io-schema.invalid/root.json";

/** Keywords whose values are data, not schemas */
const DATA_KEYWORDS = new Set(["const", "enum", "default", "examples"]);

/**
 * A schema the validator knows from elsewhere (the meta-schemas): no file
 * references to walk, and, with a keyword `takesString` doesn't know, no
 * branch that surely takes a string
 */
const EXTERNAL = Object.freeze({ "x-ecc-external": true });

/** Keywords whose values map names to schemas */
const MAP_KEYWORDS = new Set([
  "properties",
  "patternProperties",
  "dependentSchemas",
  "$defs",
  "definitions",
]);

/**
 * Resolves a `$ref` held by a schema node of the document; `EXTERNAL` for
 * a schema that the validator knows from elsewhere (the meta-schemas),
 * `undefined` if it can't.
 */
type Resolve = ((ref: string, holder: object) => unknown) & {
  /** The schemas with a `$dynamicAnchor` of a name, in any resource */
  dynamic: (name: string) => unknown[];
};

/** A URI resolved against a base, or `undefined` if it isn't one. */
function resolveUri(reference: string, base: string): string | undefined {
  try {
    return new URL(reference, base).href;
  } catch {
    return undefined;
  }
}

/**
 * A resolver of the references in a document: by the `$id`s of the
 * document and its embedded resources, their `$anchor`s and JSON Pointers.
 */
function resolverOf(document: unknown): Resolve {
  const resources = new Map<string, unknown>();
  const anchors = new Map<string, unknown>();
  // Schemas by `$dynamicAnchor` name, in every resource
  const dynamic = new Map<string, unknown[]>();
  const bases = new WeakMap<object, string>();
  const rootId =
    isObject(document) && typeof document.$id === "string"
      ? resolveUri(document.$id, ROOT)?.split("#")[0]
      : undefined;
  // Iterative, so that no depth limit leaves a target out. Names in maps
  // (`properties`, `$defs`, ...) may be anything, also "default" or
  // "enum"; only keyword positions hold data that isn't a schema
  const root = rootId ?? ROOT;
  resources.set(root, document);
  const stack: [unknown, string, boolean][] = [[document, root, false]];
  const seen = new Set<object>();
  while (stack.length > 0) {
    const [node, base, names] = stack.pop() as [unknown, string, boolean];
    if (typeof node === "object" && node !== null && !seen.has(node)) {
      seen.add(node);
      if (Array.isArray(node)) {
        for (const item of node) stack.push([item, base, false]);
      } else if (names) {
        for (const value of Object.values(node)) {
          stack.push([value, base, false]);
        }
      } else {
        const record = node as Record<string, unknown>;
        let inner = base;
        if (typeof record.$id === "string") {
          inner = resolveUri(record.$id, base)?.split("#")[0] ?? base;
          if (!resources.has(inner)) resources.set(inner, node);
        }
        if (typeof record.$dynamicAnchor === "string") {
          const list = dynamic.get(record.$dynamicAnchor) ?? [];
          list.push(node);
          dynamic.set(record.$dynamicAnchor, list);
        }
        // A `$dynamicAnchor` is also a plain anchor
        for (const keyword of ["$anchor", "$dynamicAnchor"]) {
          const anchor = record[keyword];
          const key = `${inner}#${String(anchor)}`;
          if (typeof anchor === "string" && !anchors.has(key)) {
            anchors.set(key, node);
          }
        }
        bases.set(node, inner);
        for (const [key, value] of Object.entries(record)) {
          if (!DATA_KEYWORDS.has(key)) {
            stack.push([value, inner, MAP_KEYWORDS.has(key)]);
          }
        }
      }
    }
  }
  const resolve = (ref: string, holder: object): unknown => {
    const uri = resolveUri(ref, bases.get(holder) ?? root);
    if (uri === undefined) return undefined;
    const hash = uri.indexOf("#");
    const resource = hash === -1 ? uri : uri.slice(0, hash);
    const fragment = hash === -1 ? "" : uri.slice(hash + 1);
    if (!resources.has(resource)) {
      // The meta-schemas and the profile: they have no file references
      return hasSchema(resource) ? EXTERNAL : undefined;
    }
    if (fragment === "") return resources.get(resource);
    let pointer: string;
    try {
      pointer = decodeURIComponent(fragment);
    } catch {
      return undefined;
    }
    if (!pointer.startsWith("/")) return anchors.get(`${resource}#${pointer}`);
    let value = resources.get(resource);
    for (const segment of parsePointer(pointer)) {
      if (!isObject(value) && !Array.isArray(value)) return undefined;
      value = (value as Record<string, unknown>)[segment];
    }
    return value;
  };
  return Object.assign(resolve, {
    dynamic: (name: string) => dynamic.get(name) ?? [],
  });
}

/** A regular expression of a schema, or `undefined` if it doesn't compile. */
function regexOf(pattern: string): RegExp | undefined {
  try {
    return new RegExp(pattern, "u");
  } catch {
    return undefined;
  }
}

/** Keywords a branch may have and still surely take a string */
const PLAIN_KEYWORDS = new Set([
  "type",
  "const",
  "enum",
  "pattern",
  "minLength",
  "maxLength",
  "allOf",
  "$ref",
  "$id",
  "$anchor",
  "$schema",
  "$comment",
  "title",
  "description",
  "default",
  "examples",
  "deprecated",
  "readOnly",
  "writeOnly",
]);

/**
 * Whether a union branch without a file reference surely takes a string:
 * every keyword it has (also through `allOf` and `$ref`) is one of
 * `PLAIN_KEYWORDS` or an `x-ga4gh-*` annotation, and the value passes it.
 * Anything else counts as not taking it, so that the value is checked.
 */
function takesString(
  resolve: Resolve,
  branch: unknown,
  value: string,
  depth = 0
): boolean {
  if (branch === true) return true;
  if (!isObject(branch) || depth > MAX_DEPTH) return false;
  if (isObject(branch["x-ga4gh-file"])) return false;
  const known = Object.keys(branch).every(
    (key) => PLAIN_KEYWORDS.has(key) || key.startsWith("x-ga4gh-")
  );
  if (!known) return false;
  const { type } = branch;
  if (
    type !== undefined &&
    !(Array.isArray(type) ? type : [type]).includes("string")
  ) {
    return false;
  }
  if ("const" in branch && branch.const !== value) return false;
  if (Array.isArray(branch.enum) && !branch.enum.includes(value)) return false;
  if (typeof branch.pattern === "string") {
    const regex = regexOf(branch.pattern);
    if (!regex || !regex.test(value)) return false;
  }
  const { length } = [...value];
  if (typeof branch.minLength === "number" && length < branch.minLength) {
    return false;
  }
  if (typeof branch.maxLength === "number" && length > branch.maxLength) {
    return false;
  }
  if (
    typeof branch.$ref === "string" &&
    !takesString(resolve, resolve(branch.$ref, branch), value, depth + 1)
  ) {
    return false;
  }
  if (
    "allOf" in branch &&
    !(
      Array.isArray(branch.allOf) &&
      branch.allOf.every((part) => takesString(resolve, part, value, depth + 1))
    )
  ) {
    return false;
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
  const resolve = resolverOf(document);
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
    seen: Set<object>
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
    const here = (child: unknown) => walk(child, value, path, seen);

    // Schemas that apply at the same location
    // `$dynamicRef` is also followed like a `$ref` (to the static target);
    // a reference that can't be followed refuses the value (fail closed)
    // A `$dynamicRef` may reach any schema with its anchor name, in the
    // dynamic scope: all of them are walked
    if (typeof node.$dynamicRef === "string") {
      const hash = node.$dynamicRef.indexOf("#");
      const name = hash === -1 ? "" : node.$dynamicRef.slice(hash + 1);
      if (name !== "" && !name.startsWith("/")) {
        resolve.dynamic(name).forEach(here);
      }
    }
    for (const keyword of ["$ref", "$dynamicRef"]) {
      const ref = node[keyword];
      if (typeof ref === "string") {
        const target = resolve(ref, node);
        if (target === undefined) {
          refuse(
            path,
            "The schema of this value can't be followed to check its file references."
          );
        } else here(target);
      }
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
          branches.some((branch) => takesString(resolve, branch, value));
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
      walk(child, item, [...path, key], new Set());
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
