/**
 * The output normaliser of the GA4GH IO Schema Profile (profile version
 * 0.3.0, `docs/specification/outputs.md`): what a WES server reports for a
 * run (`RunLog.outputs`, and the files of the run if it lists them) becomes
 * the *normalised outputs object* of the run, keyed by the outputs of an IO
 * schema. Outputs are found by name first and otherwise by
 * `x-ga4gh-output-glob` among the listed files; the object is validated
 * against `outputs` (for a run that completed) or output by output (for a
 * run that didn't); everything that doesn't fit is reported, never dropped
 * silently.
 *
 * It follows the reference implementation of the profile
 * (`ga4gh_io_schema.outputs`) and passes its language-neutral test vectors
 * (`tests/vectors/wes-outputs/`). It never fetches anything: not the files
 * of the run, not the URIs of outputs, and not references of the schema.
 */
import {
  fragmentPointer,
  parsePointer,
  toPointer,
  valueAt,
} from "./pointer.js";
import { FINAL_STATES } from "./states.js";
import { encodeSegment } from "./trs.js";
import { checkIoSchema } from "./validator.js";
import type { OutputsValidator, ValidationError } from "./validator.js";

/** Conformance of the outputs of a run (see `NormalisedOutputs`). */
export type Conformance = "conformant" | "non-conformant" | "partial";

/** What the deployment gives the normaliser about a run. */
export interface OutputOptions {
  /**
   * URI of the output directory of the run: the URI prefix under which the
   * server keeps its files (a trailing `/` is removed). Needed to match
   * globs against a listing, and to turn paths into URIs.
   */
  outputDir?: string;
  /**
   * Absolute local path of the output directory, as the engine sees it;
   * absolute paths and `file:` URIs that the engine reports under it
   * become URIs under `outputDir`. Needs `outputDir`.
   */
  localDir?: string;
  /**
   * The files of the run, as paths relative to the output directory or as
   * URIs under it; replaces the listing of the run log, if any.
   */
  files?: unknown[];
}

/** A value of the normalised outputs object that fails validation. */
export interface OutputError {
  /** Name of the output, or `null` for the whole object (e.g. `required`) */
  output: string | null;
  /** JSON Pointer of the value in the normalised outputs object */
  pointer: string;
  message: string;
}

/** An output reported by name whose value can't be given as URIs. */
export interface UnconvertedOutput {
  output: string;
  /** The value that the engine reported */
  value: unknown;
  reason: string;
}

/** An entry of the listing that failed the checks. */
export interface SkippedFile {
  /**
   * The entry as it can be reported: URIs without user information, query
   * and fragment (they may carry credentials), objects and arrays as
   * `{type: "object"}` or `{type: "array"}`
   */
  entry: unknown;
  reason: string;
}

/** The normalised outputs object of a run, with the report on it. */
export interface NormalisedOutputs {
  /** The WES state of the run */
  state: string;
  /**
   * `conformant` or `non-conformant` for a run that completed, `partial`
   * for a run that ended in another final state
   */
  conformance: Conformance;
  /** The normalised outputs object; outputs not produced are absent */
  outputs: Record<string, unknown>;
  /**
   * Validation errors: of the object, which is kept as it is, for a run
   * that completed; of the outputs that were left out, for one that didn't
   */
  errors: OutputError[];
  /** Outputs of a partial run left out because they are invalid, by name */
  removed: Record<string, unknown>;
  /** Outputs of one file whose glob matches several files: the matches */
  ambiguous: Record<string, string[]>;
  /** Outputs reported by name whose values can't be given as URIs */
  unconverted: UnconvertedOutput[];
  /** Outputs reported by name that the schema doesn't declare, by name */
  undeclared: Record<string, unknown>;
  /** URIs of listed files that no output found, sorted by code point */
  unmatchedFiles: string[];
  /** Entries of the listing that failed the checks, in listed order */
  skippedFiles: SkippedFile[];
}

/**
 * The outputs of a run can't be normalised as a whole: the schema doesn't
 * conform to the profile, the run hasn't ended, `RunLog.outputs` has no
 * supported shape, or the options are inconsistent.
 */
export class NormalisationError extends Error {
  /** Errors of the schema, if it doesn't conform to the profile */
  readonly schemaErrors: ValidationError[];

  constructor(message: string, schemaErrors: ValidationError[] = []) {
    super(message);
    this.name = "NormalisationError";
    this.schemaErrors = schemaErrors;
  }
}

/** A reported value or listed entry that can't be given as a URI. */
class Unconvertible extends Error {}

type Schema = Record<string, unknown>;
type Segments = string[];

const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/;
// C0 and C1 control characters and DEL, which listed paths must not contain
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001F\u007F-\u009F]/;
/** A UTF-16 surrogate without its pair, which has no UTF-8 encoding */
const LONE_SURROGATE =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const USERINFO = /^([A-Za-z][A-Za-z0-9+.-]*:\/\/)[^/]*@/;
const WINDOWS_PATH = /^[A-Za-z]:[\\/]/;
const BAD_ESCAPE = /%(?![0-9A-Fa-f]{2})/;
/** Most schemas followed in a row to a shape, against stack exhaustion */
const MAX_STEPS = 500;
/** Deepest value that is converted, against stack exhaustion */
const MAX_DEPTH = 64;
/**
 * Keywords that give a schema a shape that values are converted by, or kept
 * as they are (`prefixItems`)
 */
const SHAPE = [
  "x-ga4gh-file",
  "items",
  "prefixItems",
  "properties",
  "additionalProperties",
];

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const own = (object: Record<string, unknown>, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(object, key);

/** Sets a member, also one named `__proto__`. */
function put(object: Record<string, unknown>, key: string, value: unknown) {
  Object.defineProperty(object, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

/** Compares strings by Unicode code points (as the profile sorts). */
function byCodePoint(a: string, b: string): number {
  const x = Array.from(a);
  const y = Array.from(b);
  for (let i = 0; i < Math.min(x.length, y.length); i += 1) {
    const d = (x[i].codePointAt(0) ?? 0) - (y[i].codePointAt(0) ?? 0);
    if (d !== 0) return d;
  }
  return x.length - y.length;
}

/** Decodes percent-encoding strictly (valid escapes, UTF-8). */
function decodeStrict(text: string): string {
  if (BAD_ESCAPE.test(text))
    throw new Unconvertible("invalid percent-encoding");
  try {
    return decodeURIComponent(text);
  } catch {
    throw new Unconvertible("percent-encoding that isn't UTF-8");
  }
}

/** Keywords whose schemas apply to the same value as the schema itself */
const IN_PLACE = ["$ref", "anyOf", "oneOf", "allOf"];

/** Whether a schema has a shape of its own (see `SHAPE`). */
const hasShape = (schema: Schema): boolean =>
  SHAPE.some((keyword) => keyword in schema);

/**
 * Whether the type of a schema is only `null` (`"null"` or `["null"]`), also
 * with other keywords, such as a `title`: these can't allow another value.
 */
const isNullSchema = (schema: unknown): boolean => {
  if (!isObject(schema)) return false;
  const { type } = schema;
  return (
    type === "null" ||
    (Array.isArray(type) && type.length === 1 && type[0] === "null")
  );
};

/**
 * Resolves the references of an IO schema within the document. Unlike
 * `resolve()` of `fields.ts` (which merges a missing target into `{}` for
 * the form) and the fail-closed walk of `bindings.ts` (which throws), the
 * normaliser follows the reference implementation: a reference that
 * doesn't resolve, or whose target lies in an embedded `$id` resource,
 * leads to no shape, for validation to report.
 */
class Resolver {
  private readonly base?: string;

  // Results of `branches()` and `shape()` by schema, as many values can have
  // the same schema
  private readonly branchesOf = new Map<Schema, [string, unknown[]][]>();

  private readonly shapes = new Map<unknown, unknown>();

  constructor(private readonly document: Schema) {
    const id = document.$id;
    this.base =
      typeof id === "string" && SCHEME.test(id) ? id.split("#")[0] : undefined;
  }

  /**
   * The schema at a reference, or `undefined` if it doesn't resolve within
   * the document or lies in an embedded `$id` resource (whose own relative
   * references would resolve elsewhere).
   */
  lookup(ref: string): unknown {
    let pointer: string | null = null;
    if (ref.startsWith("#")) pointer = fragmentPointer(ref);
    else if (this.base) {
      try {
        const url = new URL(ref, this.base).href;
        if (url.split("#")[0] === this.base) pointer = fragmentPointer(url);
      } catch {
        return undefined;
      }
    }
    if (pointer === null) return undefined;
    let segments: string[];
    try {
      segments = parsePointer(pointer);
    } catch {
      return undefined;
    }
    for (let i = 1; i <= segments.length; i += 1) {
      const step = valueAt(this.document, toPointer(segments.slice(0, i)));
      if (step === undefined || (isObject(step) && "$id" in step)) {
        return undefined;
      }
    }
    return valueAt(this.document, pointer);
  }

  /**
   * The branches of a schema that apply to the same value, by keyword and
   * without those for `null` (see `isNullSchema`): the target of `$ref`, if
   * it resolves, and those of `anyOf`, `oneOf` and `allOf`.
   */
  branches(schema: Schema): [string, unknown[]][] {
    const known = this.branchesOf.get(schema);
    if (known) return known;
    const found: [string, unknown[]][] = [];
    if (typeof schema.$ref === "string") {
      const target = this.lookup(schema.$ref);
      if (target !== undefined) found.push(["$ref", [target]]);
    }
    for (const keyword of IN_PLACE.slice(1)) {
      const options = schema[keyword];
      if (Array.isArray(options)) {
        found.push([keyword, options.filter((o) => !isNullSchema(o))]);
      }
    }
    this.branchesOf.set(schema, found);
    return found;
  }

  /**
   * The schemas from a schema to the one that gives a value its shape: the
   * schema itself if it has a keyword of `SHAPE`; otherwise the first found
   * behind `$ref`, the only branch of `anyOf` or of `oneOf` besides `null`,
   * or `allOf`, if exactly one of its branches leads to a shape. Empty if
   * there is none.
   *
   * @param visited - The schemas seen before in this search. Each is
   *   visited once, as there can be cycles and, with shared definitions,
   *   exponentially many ways to a schema.
   */
  pathToShape(
    schema: unknown,
    visited: Set<unknown> = new Set(),
    steps = 0
  ): Schema[] {
    if (!isObject(schema) || visited.has(schema) || steps > MAX_STEPS) {
      return [];
    }
    visited.add(schema);
    if (hasShape(schema)) return [schema];
    for (const [keyword, options] of this.branches(schema)) {
      if (keyword === "allOf" || options.length === 1) {
        const paths = options
          .map((option) => this.pathToShape(option, visited, steps + 1))
          .filter((path) => path.length > 0);
        if (paths.length === 1) return [schema, ...paths[0]];
      }
    }
    return [];
  }

  /**
   * The schemas from a schema to the last one behind `$ref`s and single
   * branches besides `null`, whether it has a shape or not.
   */
  pathToEnd(schema: unknown): Schema[] {
    const path = new Set<Schema>();
    let next = schema;
    while (isObject(next) && !path.has(next)) {
      path.add(next);
      const step = this.branches(next).find(
        ([keyword, options]) => keyword !== "allOf" && options.length === 1
      );
      next = step?.[1][0];
    }
    return [...path];
  }

  /** The schema that gives a value its shape, or the given one if none. */
  shape(schema: unknown): unknown {
    if (!this.shapes.has(schema)) {
      const path = this.pathToShape(schema);
      this.shapes.set(schema, path.length > 0 ? path[path.length - 1] : schema);
    }
    return this.shapes.get(schema);
  }

  /**
   * All schemas that may apply to the same value as the given ones: these
   * and those behind `$ref`, `allOf`, `anyOf` and `oneOf`, at any depth,
   * without boolean schemas, each once.
   *
   * @param unions - Whether to take every branch of `anyOf` and `oneOf`, or
   *   only a single one besides `null`.
   */
  applied(schemas: unknown[], unions: boolean): Schema[] {
    const found = new Set<Schema>();
    const pending = [...schemas];
    while (pending.length > 0) {
      const schema = pending.pop();
      if (isObject(schema) && !found.has(schema)) {
        found.add(schema);
        for (const [keyword, options] of this.branches(schema)) {
          const isUnion = keyword === "anyOf" || keyword === "oneOf";
          if (unions || !isUnion || options.length === 1) {
            for (const option of options) pending.push(option);
          }
        }
      }
    }
    return [...found];
  }
}

/**
 * The schema of an output as a viewer needs it: the schema that gives its
 * value a shape, or else what local references and single branches besides
 * `null` lead to, with the keywords next to the references and branches on
 * the way (e.g. `title`) over its own; and the same for `items` and
 * `additionalProperties`, so that file references are seen where the
 * normaliser found them.
 */
export function displaySchema(document: unknown, schema: unknown): unknown {
  if (!isObject(document)) return schema;
  const resolver = new Resolver(document);
  const flatten = (value: unknown, depth: number): unknown => {
    let path = resolver.pathToShape(value);
    if (path.length === 0) path = resolver.pathToEnd(value);
    if (path.length === 0) return value;
    // A copy also of a path of one schema, which is the caller's
    const merged = path.reduceRight((target, step) => ({
      ...target,
      ...Object.fromEntries(
        Object.entries(step).filter(([keyword]) => !IN_PLACE.includes(keyword))
      ),
    }));
    const result: Schema = { ...merged };
    if (depth >= 2) return result;
    for (const keyword of ["items", "additionalProperties"]) {
      if (isObject(result[keyword])) {
        result[keyword] = flatten(result[keyword], depth + 1);
      }
    }
    return result;
  };
  return flatten(schema, 0);
}

/** The output schemas of an IO schema (`outputs.properties`), by name. */
export function outputProperties(schema: unknown): Record<string, unknown> {
  if (!isObject(schema)) return {};
  const properties = isObject(schema.properties) ? schema.properties : {};
  const outputs = own(properties, "outputs") ? properties.outputs : undefined;
  return isObject(outputs) && isObject(outputs.properties)
    ? outputs.properties
    : {};
}

/** The name of each output in the engine, qualified for WDL. */
function engineNames(
  schema: Schema,
  properties: Record<string, unknown>
): Map<string, string> {
  const workflow = isObject(schema["x-ga4gh-workflow"])
    ? schema["x-ga4gh-workflow"]
    : {};
  const prefix =
    workflow.descriptor_type === "WDL" &&
    typeof workflow.entry_point === "string" &&
    workflow.entry_point
      ? `${workflow.entry_point}.`
      : "";
  const names = new Map<string, string>();
  const taken = new Set<string>();
  for (const [name, prop] of Object.entries(properties)) {
    const binding = isObject(prop) ? prop["x-ga4gh-parameter"] : undefined;
    const engineName =
      prefix +
      (isObject(binding) && typeof binding.name === "string"
        ? binding.name
        : name);
    if (taken.has(engineName)) {
      throw new NormalisationError(
        `Several outputs have the name "${engineName}" in the engine.`
      );
    }
    taken.add(engineName);
    names.set(name, engineName);
  }
  return names;
}

/** The state of a run that has ended. */
function finalState(runLog: unknown): string {
  if (!isObject(runLog)) {
    throw new NormalisationError("The run log must be a JSON object.");
  }
  const { state } = runLog;
  if (typeof state !== "string" || !FINAL_STATES.includes(state)) {
    throw new NormalisationError(
      `The run is in the state ${JSON.stringify(
        state ?? null
      )}, not in a final state (${FINAL_STATES.join(
        ", "
      )}): outputs are normalised only for runs that have ended.`
    );
  }
  return state;
}

function checkOutputDir(outputDir: unknown): string | undefined {
  if (outputDir === undefined || outputDir === null) return undefined;
  if (
    typeof outputDir !== "string" ||
    !SCHEME.test(outputDir) ||
    /[?#]/.test(outputDir)
  ) {
    throw new NormalisationError(
      "The output directory must be an absolute URI without query or fragment."
    );
  }
  return outputDir.endsWith("/") ? outputDir.slice(0, -1) : outputDir;
}

function checkLocalDir(
  localDir: unknown,
  base: string | undefined
): string | undefined {
  if (localDir === undefined || localDir === null) return undefined;
  if (typeof localDir !== "string" || !localDir.startsWith("/")) {
    throw new NormalisationError("The local directory must be absolute.");
  }
  if (base === undefined) {
    throw new NormalisationError(
      "A local directory needs the URI of the output directory."
    );
  }
  return localDir.replace(/\/+$/, "");
}

/** Splits `RunLog.outputs` into outputs by name and a listing of files. */
function splitRunLog(
  outputs: unknown,
  names: Set<string>
): { named: Map<string, unknown>; listing: unknown[] } {
  if (outputs === undefined || outputs === null) {
    return { named: new Map(), listing: [] };
  }
  if (Array.isArray(outputs)) {
    // Sapporo: objects with file_name (and file_url), or plain entries
    const listing = outputs.map((entry) =>
      isObject(entry) && typeof entry.file_name === "string"
        ? entry.file_name
        : entry
    );
    return { named: new Map(), listing };
  }
  if (!isObject(outputs)) {
    throw new NormalisationError(
      "RunLog.outputs must be an object, an array or null."
    );
  }
  const named = new Map(Object.entries(outputs));
  // WESkit's presigned URLs: credentials, never copied into a report
  if (!names.has("S3")) named.delete("S3");
  const filesystem = named.get("filesystem");
  if (
    !names.has("filesystem") &&
    Array.isArray(filesystem) &&
    named.size === 1
  ) {
    return { named: new Map(), listing: [...filesystem] };
  }
  return { named, listing: [] };
}

/** Checks the segments of a relative path from a run. */
function checkSegments(segments: Segments): void {
  for (const segment of segments) {
    if (!segment) throw new Unconvertible("an empty segment");
    if (segment === "." || segment === "..") {
      throw new Unconvertible(`a '${segment}' segment`);
    }
    if (segment.includes("\\")) throw new Unconvertible("a backslash");
    if (CONTROL.test(segment)) throw new Unconvertible("a control character");
    if (LONE_SURROGATE.test(segment)) {
      throw new Unconvertible("a character that isn't valid Unicode");
    }
  }
  if (segments[0].includes(":")) {
    throw new Unconvertible("a colon in the first segment");
  }
}

/** The decoded segments of a listed URI under the output directory. */
function uriSegments(uri: string, base: string): Segments {
  const prefix = `${base}/`;
  if (!uri.startsWith(prefix)) {
    throw new Unconvertible("not under the output directory");
  }
  const rest = uri.slice(prefix.length);
  if (/[?#]/.test(rest))
    throw new Unconvertible("a URI with a query or fragment");
  const segments = rest.split("/").map(decodeStrict);
  if (segments.some((segment) => segment.includes("/"))) {
    // A %2F would hide several segments in one (e.g. x%2F..%2F..%2Fy)
    throw new Unconvertible("an encoded '/'");
  }
  return segments;
}

/** A listed entry as it can be reported (see `SkippedFile.entry`). */
function redact(entry: unknown): unknown {
  if (Array.isArray(entry)) return { type: "array" };
  if (isObject(entry)) return { type: "object" };
  if (typeof entry === "string" && SCHEME.test(entry)) {
    return entry.split(/[?#]/)[0].replace(USERINFO, "$1");
  }
  return entry;
}

/** Checks the listed files; returns the safe ones, without duplicates. */
function checkListing(
  listing: unknown[],
  base: string | undefined,
  skipped: SkippedFile[]
): Map<string, Segments> {
  const checked = new Map<string, Segments>();
  for (const entry of listing) {
    try {
      if (typeof entry !== "string") {
        throw new Unconvertible("not a path or URI");
      }
      let segments: Segments;
      if (SCHEME.test(entry)) segments = uriSegments(entry, base ?? "");
      else if (entry.startsWith("/")) {
        throw new Unconvertible("an absolute path");
      } else segments = entry.split("/");
      checkSegments(segments);
      // Checked segments contain no '/', so the joined path is a key
      checked.set(segments.join("/"), segments);
    } catch (error) {
      if (!(error instanceof Unconvertible)) throw error;
      skipped.push({ entry: redact(entry), reason: error.message });
    }
  }
  return checked;
}

/** The URI of a file of the run from its relative path. */
const buildUri = (base: string, segments: Segments): string =>
  [base, ...segments.map(encodeSegment)].join("/");

/** The local path of a `file:` URI. */
function fileUriPath(uri: string): string {
  let rest = uri.slice("file:".length);
  if (/[?#]/.test(rest)) {
    throw new Unconvertible("a file URI of another host, or with a query");
  }
  if (rest.startsWith("//")) {
    const end = rest.indexOf("/", 2);
    const host = end === -1 ? rest.slice(2) : rest.slice(2, end);
    if (host !== "" && host !== "localhost") {
      throw new Unconvertible("a file URI of another host, or with a query");
    }
    rest = end === -1 ? "" : rest.slice(end);
  }
  return decodeStrict(rest);
}

interface Context {
  resolver: Resolver;
  base?: string;
  local?: string;
}

/** Turns a reported file reference with the given annotation into a URI. */
function convertFile(
  reported: unknown,
  annotation: unknown,
  context: Context
): unknown {
  let value = reported;
  if (
    isObject(value) &&
    (value.class === "File" || value.class === "Directory")
  ) {
    value = value.location || value.path;
    if (typeof value !== "string") {
      throw new Unconvertible("a File or Directory object without location");
    }
  }
  if (typeof value !== "string") return value;
  if (WINDOWS_PATH.test(value)) throw new Unconvertible("a Windows path");
  if (SCHEME.test(value)) {
    if (!value.toLowerCase().startsWith("file:")) return value;
    value = fileUriPath(value);
  }
  let path = value as string;
  if (path.startsWith("/")) {
    if (
      isObject(annotation) &&
      annotation.kind === "directory" &&
      context.local !== undefined &&
      (path === context.local || path === `${context.local}/`)
    ) {
      // The output directory itself
      return context.base;
    }
    if (context.local === undefined || !path.startsWith(`${context.local}/`)) {
      throw new Unconvertible("a local path outside the output directory");
    }
    path = path.slice(context.local.length + 1);
  }
  if (context.base === undefined) {
    throw new Unconvertible("a relative path, and no output directory given");
  }
  const segments = path.split("/");
  checkSegments(segments);
  return buildUri(context.base, segments);
}

/**
 * Converts a reported value into its shape: file references become URIs;
 * arrays, records and files keyed by name are converted item by item.
 * `null` items of arrays are left out, `null` members of objects kept.
 * Other values are kept as they are, for validation to report.
 *
 * @param value - The reported value, not nested too deeply (`tooDeep()`).
 * @param shape - The schema that gives it its shape (`Resolver.shape()`).
 * @param context - What the conversion needs of the run and its schema.
 */
function convert(value: unknown, shape: unknown, context: Context): unknown {
  const { resolver } = context;
  if (!isObject(shape)) return value;
  if ("x-ga4gh-file" in shape) {
    return convertFile(value, shape["x-ga4gh-file"], context);
  }
  if (Array.isArray(value) && !("prefixItems" in shape)) {
    const items = resolver.shape(shape.items);
    return value
      .filter((item) => item !== null)
      .map((item) => convert(item, items, context));
  }
  if (isObject(value)) {
    const properties = isObject(shape.properties) ? shape.properties : {};
    const additional = resolver.shape(shape.additionalProperties);
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      const itemShape = own(properties, key)
        ? resolver.shape(properties[key])
        : additional;
      put(
        result,
        key,
        item === null ? null : convert(item, itemShape, context)
      );
    }
    return result;
  }
  return value;
}

/**
 * Matches a glob against a relative path, segment by segment: `**` matches
 * any number of segments. Time polynomial in the lengths (globs come from
 * untrusted schemas).
 */
export function matchGlob(glob: Segments, path: Segments): boolean {
  let ends = [true, ...path.map(() => false)];
  for (const segment of glob) {
    if (segment === "**") {
      for (let j = 1; j <= path.length; j += 1) {
        ends[j] = ends[j] || ends[j - 1];
      }
    } else {
      const previous = ends;
      ends = [
        false,
        // eslint-disable-next-line no-use-before-define
        ...path.map((name, j) => previous[j] && matchSegment(segment, name)),
      ];
    }
  }
  return ends[path.length];
}

/**
 * Matches a segment of a glob against a segment of a path: `*` matches
 * any characters (also none), `?` exactly one (code point); others match
 * themselves. Greedy, with backtracking to the last `*` only.
 */
function matchSegment(globText: string, nameText: string): boolean {
  const glob = Array.from(globText);
  const name = Array.from(nameText);
  let g = 0;
  let n = 0;
  let star = -1;
  let mark = 0;
  while (n < name.length) {
    if (g < glob.length && glob[g] === "*") {
      star = g;
      mark = n;
      g += 1;
    } else if (g < glob.length && (glob[g] === "?" || glob[g] === name[n])) {
      g += 1;
      n += 1;
    } else if (star >= 0) {
      g = star + 1;
      mark += 1;
      n = mark;
    } else return false;
  }
  return glob.slice(g).every((c) => c === "*");
}

/**
 * The name of a secondary file: the pattern's suffix appended, after one
 * extension is removed for each leading `^`.
 */
export function secondaryName(name: string, pattern: string): string {
  const suffix = pattern.replace(/^\^+/, "");
  let base = name;
  for (let i = 0; i < pattern.length - suffix.length; i += 1) {
    if (base.includes(".")) base = base.slice(0, base.lastIndexOf("."));
  }
  return base + suffix;
}

/** Adds an output found by its `x-ga4gh-output-glob`. */
function takeGlob(
  name: string,
  prop: Schema,
  checked: Map<string, Segments>,
  base: string,
  result: NormalisedOutputs,
  covered: Set<string>
): void {
  const globText = prop["x-ga4gh-output-glob"];
  if (typeof globText !== "string") return;
  const isArray = prop.type === "array";
  const reference = isArray ? prop.items : prop;
  const annotation =
    isObject(reference) && isObject(reference["x-ga4gh-file"])
      ? reference["x-ga4gh-file"]
      : {};
  const glob = globText.split("/");
  const files = [...checked.values()];
  let matches: Segments[];
  if (annotation.kind === "directory") {
    const candidates = new Map<string, Segments>();
    for (const segments of files) {
      for (let i = 1; i < segments.length; i += 1) {
        const prefix = segments.slice(0, i);
        candidates.set(prefix.join("/"), prefix);
      }
    }
    matches = [...candidates.values()].filter((c) => matchGlob(glob, c));
    for (const [key, segments] of checked) {
      if (
        matches.some((m) => m.every((segment, i) => segments[i] === segment))
      ) {
        covered.add(key);
      }
    }
  } else {
    matches = files.filter((segments) => matchGlob(glob, segments));
    const patterns = Array.isArray(annotation.secondaryFiles)
      ? annotation.secondaryFiles.filter(
          (p): p is string => typeof p === "string"
        )
      : [];
    const secondary = new Set<string>();
    for (const m of matches) {
      for (const pattern of patterns) {
        secondary.add(
          [...m.slice(0, -1), secondaryName(m[m.length - 1], pattern)].join("/")
        );
      }
    }
    for (const m of matches) covered.add(m.join("/"));
    for (const key of secondary) if (checked.has(key)) covered.add(key);
    matches = matches.filter((m) => !secondary.has(m.join("/")));
  }
  const uris = matches
    .sort((a, b) => byCodePoint(a.join("/"), b.join("/")))
    .map((m) => buildUri(base, m));
  if (uris.length === 0) return;
  if (isArray) put(result.outputs, name, uris);
  else if (uris.length === 1) put(result.outputs, name, uris[0]);
  else put(result.ambiguous, name, uris);
}

/** Whether a JSON value is nested more than `MAX_DEPTH` levels deep. */
function tooDeep(value: unknown): boolean {
  const stack: [unknown, number][] = [[value, 0]];
  while (stack.length > 0) {
    const [item, depth] = stack.pop() as [unknown, number];
    if (Array.isArray(item) || isObject(item)) {
      if (depth >= MAX_DEPTH) return true;
      for (const child of Object.values(item)) stack.push([child, depth + 1]);
    }
  }
  return false;
}

/** A string in the place of a file reference. */
interface FileString {
  value: string;
  path: string[];
  annotation: Record<string, unknown>;
}

/**
 * The strings of a value that are in the place of a file reference, by any
 * of the schemas that apply to them: those behind `$ref`, `allOf` and a
 * single branch of `anyOf` or `oneOf` besides `null` (with `unions`: behind
 * every branch), and in them `prefixItems`, `items`, `properties` and
 * `additionalProperties`.
 *
 * @param value - The value, not nested too deeply (see `tooDeep()`).
 * @param schemas - The schemas that apply to it (see `Resolver.applied()`).
 */
function* fileStrings(
  value: unknown,
  schemas: Schema[],
  resolver: Resolver,
  unions: boolean,
  path: string[] = []
): Generator<FileString> {
  if (typeof value === "string") {
    for (const schema of schemas) {
      const annotation = schema["x-ga4gh-file"];
      if (isObject(annotation)) yield { value, path, annotation };
    }
  }
  if (!Array.isArray(value) && !isObject(value)) return;
  const isArray = Array.isArray(value);
  // Of each schema: the schemas of members by name, and that of all others
  const members = schemas.map((schema) => ({
    named: ((isArray ? schema.prefixItems : schema.properties) ?? {}) as Schema,
    other: isArray ? schema.items : schema.additionalProperties,
  }));
  // For all members that no schema names; looked up once, if there are any
  let rest: Schema[] | undefined;
  for (const [key, member] of Object.entries(value)) {
    let applied: Schema[];
    if (members.some(({ named }) => own(named, key))) {
      applied = resolver.applied(
        members.map(({ named, other }) =>
          own(named, key) ? named[key] : other
        ),
        unions
      );
    } else {
      rest ??= resolver.applied(
        members.map(({ other }) => other),
        unions
      );
      applied = rest;
    }
    yield* fileStrings(member, applied, resolver, unions, [...path, key]);
  }
}

/**
 * Checks output values of file references: absolute URIs, with one of the
 * annotation's `schemes` if it has any. It checks file references only
 * where `fileStrings()` looks without `unions`, not in one of several
 * branches of `anyOf` or `oneOf` (the value may be of another branch) or
 * under other keywords (e.g. `patternProperties`, `then`). Clients check every output URI against their
 * allow-list before they show it either way.
 */
function fileErrors(
  schema: unknown,
  value: unknown,
  path: string[],
  resolver: Resolver
): { path: string[]; message: string }[] {
  const errors: { path: string[]; message: string }[] = [];
  const schemas = resolver.applied([schema], false);
  for (const file of fileStrings(value, schemas, resolver, false, path)) {
    const { schemes } = file.annotation;
    const match = SCHEME.exec(file.value);
    if (!match) {
      errors.push({
        path: file.path,
        message: "The value is not an absolute URI.",
      });
    } else if (Array.isArray(schemes)) {
      const scheme = match[0].slice(0, -1).toLowerCase();
      if (!schemes.includes(scheme)) {
        errors.push({
          path: file.path,
          message: `The scheme "${scheme}" is not one of ${schemes.join(
            ", "
          )}.`,
        });
      }
    }
  }
  return errors;
}

/**
 * The validation errors of the normalised outputs object: of the whole
 * object for a run that completed, of each output for one that didn't.
 */
function validationErrors(
  schema: Schema,
  complete: boolean,
  outputs: Record<string, unknown>,
  validateOutputs: OutputsValidator,
  resolver: Resolver
): OutputError[] {
  const properties = outputProperties(schema);
  const found: OutputError[] = [];
  const collect = (value: unknown, name?: string) => {
    for (const error of validateOutputs(value, name).errors) {
      const [first] = parsePointer(error.pointer);
      found.push({
        output: first ?? null,
        pointer: error.pointer,
        message: error.message,
      });
    }
    let files;
    if (name === undefined) {
      const schemaProperties = isObject(schema.properties)
        ? schema.properties
        : {};
      files = fileErrors(schemaProperties.outputs, value, [], resolver);
    } else files = fileErrors(properties[name], value, [name], resolver);
    for (const { path, message } of files) {
      found.push({
        output: String(path[0]),
        pointer: toPointer(path),
        message,
      });
    }
  };
  if (complete) collect(outputs);
  else {
    for (const [name, value] of Object.entries(outputs)) collect(value, name);
  }
  return found.sort((a, b) => byCodePoint(a.pointer, b.pointer));
}

/**
 * Builds the normalised outputs object of a WES run. The shape of
 * `RunLog.outputs` is detected: an object keyed by output name (cwltool,
 * Toil; Cromwell, miniwdl and Conquest with names qualified by the WDL
 * workflow); an array of files (Sapporo); an object with only
 * `filesystem` (and `S3`; WESkit, whose presigned URLs are dropped); or
 * nothing.
 *
 * @param schema - The IO schema; it must conform to the profile.
 * @param runLog - The WES `RunLog` of the run, with `state` and `outputs`.
 * @param options - What the deployment gives (see `OutputOptions`).
 * @returns The normalised outputs object and the report on it.
 * @throws NormalisationError - If the outputs can't be normalised as a
 *   whole.
 */
export async function normaliseOutputs(
  schema: unknown,
  runLog: unknown,
  options: OutputOptions = {}
): Promise<NormalisedOutputs> {
  const check = await checkIoSchema(schema);
  if (!check.valid) {
    throw new NormalisationError(
      "The IO schema doesn't conform to the profile.",
      check.errors
    );
  }
  if (!check.validateOutputs) {
    throw new NormalisationError(
      "The IO schema validator can't validate outputs."
    );
  }
  const document = schema as Schema;
  const state = finalState(runLog);
  const base = checkOutputDir(options.outputDir);
  const local = checkLocalDir(options.localDir, base);
  const properties = outputProperties(document);
  const names = engineNames(document, properties);
  const split = splitRunLog(
    (runLog as Record<string, unknown>).outputs,
    new Set(names.values())
  );
  const { named } = split;
  let { listing } = split;
  if (options.files !== undefined) {
    if (!Array.isArray(options.files)) {
      throw new NormalisationError("The listing of files must be an array.");
    }
    listing = [...options.files];
  }
  if (listing.length > 0 && base === undefined) {
    throw new NormalisationError(
      "The run lists files: give the URI of its output directory."
    );
  }

  const resolver = new Resolver(document);
  const context: Context = { resolver, base, local };
  const result: NormalisedOutputs = {
    state,
    conformance: "conformant",
    outputs: {},
    errors: [],
    removed: {},
    ambiguous: {},
    unconverted: [],
    undeclared: {},
    unmatchedFiles: [],
    skippedFiles: [],
  };

  const checked = checkListing(listing, base, result.skippedFiles);
  const covered = new Set<string>();
  for (const [name, engineName] of names) {
    const prop = properties[name];
    if (named.has(engineName)) {
      const value = named.get(engineName);
      if (value !== null && value !== undefined) {
        try {
          // The validator recurses into values: refuse what's too deep
          if (tooDeep(value)) throw new Unconvertible("nested too deeply");
          put(
            result.outputs,
            name,
            convert(value, resolver.shape(prop), context)
          );
        } catch (error) {
          if (!(error instanceof Unconvertible)) throw error;
          result.unconverted.push({
            output: name,
            value,
            reason: error.message,
          });
        }
      }
    } else if (isObject(prop) && "x-ga4gh-output-glob" in prop) {
      takeGlob(name, prop, checked, base as string, result, covered);
    }
  }

  const engineNameSet = new Set(names.values());
  for (const [engineName, value] of named) {
    if (!engineNameSet.has(engineName))
      put(result.undeclared, engineName, value);
  }
  const found = new Set<string>();
  for (const [name, value] of Object.entries(result.outputs)) {
    const schemas = resolver.applied([properties[name]], true);
    for (const file of fileStrings(value, schemas, resolver, true)) {
      found.add(file.value);
    }
  }
  result.unmatchedFiles = [...checked]
    .filter(([key]) => !covered.has(key))
    .map(([, segments]) => buildUri(base as string, segments))
    .filter((uri) => !found.has(uri))
    .sort(byCodePoint);

  const complete = state === "COMPLETE";
  result.errors = validationErrors(
    document,
    complete,
    result.outputs,
    check.validateOutputs,
    resolver
  );
  if (!complete) {
    result.conformance = "partial";
    for (const { output } of result.errors) {
      if (output !== null && own(result.outputs, output)) {
        put(result.removed, output, result.outputs[output]);
        delete result.outputs[output];
      }
    }
  } else if (result.errors.length > 0) {
    result.conformance = "non-conformant";
  }
  return result;
}
