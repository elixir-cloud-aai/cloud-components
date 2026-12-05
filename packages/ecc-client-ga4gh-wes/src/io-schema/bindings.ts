/**
 * Engine bindings of the GA4GH IO Schema Profile (profile version 0.3.0,
 * `docs/specification/engine-bindings.md`): input values that are valid
 * against the `inputs` of an IO schema become the `workflow_params` of a
 * GA4GH WES run request, in the shape that the engine of the schema's
 * descriptor type (`NFL`, `SMK`, `WDL`, `CWL`) expects; with the workflow
 * URL from TRS, they become a run request.
 *
 * The translation follows the reference implementation of the profile
 * (`ga4gh_io_schema.wes`) and passes its language-neutral test vectors
 * (`tests/vectors/wes-params/`). The schemas that apply to a value are
 * found as JSON Schema evaluates them: `$ref`, `allOf`, the branches of
 * `anyOf` and `oneOf` that the value is valid against, `if` with `then` or
 * `else`, `dependentSchemas`, and for members and items `properties`,
 * `patternProperties`, `additionalProperties`, `prefixItems`, `items`,
 * `contains` (if the item is valid against it) and the `unevaluated*`
 * keywords. It fails closed: references that don't resolve within the
 * document, references inside embedded `$id` resources and `$dynamicRef`
 * are rejected rather than skipped.
 */
import type { RunRequest, ServiceInfo } from "../providers/wes-provider.js";
import {
  checkFileValue,
  DEFAULT_ALLOWED_SCHEMES,
  FORBIDDEN_SCHEMES,
} from "./files.js";
import { withErrorMessages } from "./error-messages.js";
import {
  fragmentPointer,
  parsePointer,
  toPointer,
  valueAt,
} from "./pointer.js";
import { checkIoSchema } from "./validator.js";
import type { SubschemaValidator } from "./validator.js";

/** Descriptor types with an engine binding in version 0.3.0. */
export const DESCRIPTOR_TYPES: readonly string[] = ["CWL", "NFL", "SMK", "WDL"];

/** A location in the input values: keys of objects and indexes of arrays. */
type Path = (string | number)[];

/** Input values that can't be translated, with their location. */
export class TranslationError extends Error {
  /** The location of the offending value in the input values */
  readonly path: Path;

  constructor(message: string, path: Path = []) {
    super(message);
    this.name = "TranslationError";
    this.path = [...path];
  }

  /** JSON Pointer of the offending value in the input values. */
  get pointer(): string {
    return toPointer(this.path);
  }
}

/** The parts of the workflow block that the translation uses. */
export interface EngineBinding {
  /** TRS descriptor type, also the WES `workflow_type` */
  descriptorType: string;
  /** Version of the workflow language, the WES `workflow_type_version` */
  descriptorTypeVersion?: string;
  /** Entry point of the engine; required for `WDL` */
  entryPoint?: string;
}

/** Options of a translation. */
export interface TranslationOptions {
  /**
   * Fields that the schema's `x-ga4gh-workflow` lacks (e.g. the descriptor
   * type version from TRS); fields that it has must match
   */
  binding?: Partial<EngineBinding>;
  /** URI schemes of the deployment's allow-list (default `drs`, `https`) */
  allowedSchemes?: readonly string[];
  /** Whether file values may be absolute paths (shared file systems only) */
  allowAbsolutePaths?: boolean;
}

/** Options of a run request: a translation's, plus the workflow URL. */
export interface RunRequestOptions extends TranslationOptions {
  /**
   * URL of the workflow, typically its plain primary descriptor in TRS (see
   * `trsDescriptorUrl`); a CWL entry point becomes its fragment
   */
  workflowUrl: string;
}

const CWL_CLASSES = ["File", "Directory"];
const CWL_DIRECTIVE =
  "Keys that start with '$' or contain ':' aren't accepted in CWL input values: the CWL loader takes them for directives or namespaced fields, e.g. $include or cwltool:overrides.";
const NEXTFLOW_DASH =
  "Keys with '-' aren't accepted for Nextflow: Nextflow renames them to camelCase (e.g. out-dir to outDir), so the parameter that it sets isn't the key that was checked; use the camelCase name.";
const NEXTFLOW_PLACEHOLDER = "${";
const NEXTFLOW_VARIABLE =
  // eslint-disable-next-line no-template-curly-in-string
  "Strings with '${' aren't accepted for Nextflow: Nextflow replaces variables such as ${launchDir} or ${secrets} in the params file before it reads it, so the engine would get another value than the one checked.";
const NON_JSON =
  "Values must be JSON: objects, arrays, strings, finite numbers, booleans or null, without cycles.";
/** Applicators whose dynamic scope the translation doesn't model */
const UNSUPPORTED = ["$dynamicRef"];

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const has = (object: Record<string, unknown>, key: string) =>
  Object.prototype.hasOwnProperty.call(object, key);

/** The first key that the CWL loader takes for a directive or namespace. */
const directive = (keys: Iterable<string>): string | undefined => {
  for (const key of keys) {
    if (key.startsWith("$") || key.includes(":")) return key;
  }
  return undefined;
};

/** The deepest nesting of values that is translated. */
const MAX_VALUE_DEPTH = 64;

/**
 * The first part of a value that isn't JSON, depth first, or `null`.
 *
 * @throws {TranslationError} If values are nested more than
 *   `MAX_VALUE_DEPTH` levels deep (so that no later walk overflows).
 */
function nonJson(value: unknown): Path | null {
  const ancestors = new Set<object>();
  const visit = (item: unknown, path: Path): Path | null => {
    if (path.length > MAX_VALUE_DEPTH) {
      throw new TranslationError(
        `The values are nested more than ${MAX_VALUE_DEPTH} levels deep.`,
        path
      );
    }
    if (item === null || ["string", "boolean"].includes(typeof item)) {
      return null;
    }
    if (typeof item === "number") return Number.isFinite(item) ? null : path;
    if (typeof item !== "object" || ancestors.has(item as object)) return path;
    const prototype = Object.getPrototypeOf(item);
    if (
      !Array.isArray(item) &&
      prototype !== Object.prototype &&
      prototype !== null
    ) {
      return path;
    }
    ancestors.add(item as object);
    const entries: [string | number, unknown][] = Array.isArray(item)
      ? item.map((child, i) => [i, child])
      : Object.entries(item as Record<string, unknown>);
    for (const [key, child] of entries) {
      const found = visit(child, [...path, key]);
      if (found) return found;
    }
    ancestors.delete(item as object);
    return null;
  };
  return visit(value, []);
}

/** The first string (or key) with `${`, depth first, or `null`. */
function placeholder(value: unknown, path: Path = []): Path | null {
  if (typeof value === "string") {
    return value.includes(NEXTFLOW_PLACEHOLDER) ? path : null;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      const found = placeholder(value[i], [...path, i]);
      if (found) return found;
    }
  } else if (isObject(value)) {
    for (const key of Object.keys(value)) {
      if (key.includes(NEXTFLOW_PLACEHOLDER)) return [...path, key];
    }
    for (const [key, child] of Object.entries(value)) {
      const found = placeholder(child, [...path, key]);
      if (found) return found;
    }
  }
  return null;
}

/**
 * Gets the engine binding of an IO schema from its `x-ga4gh-workflow`, with
 * the given fields for those that it lacks.
 *
 * @param schema - The IO schema.
 * @param given - Fields from elsewhere, e.g. the version from TRS.
 * @returns The binding.
 * @throws {TranslationError} If a given field differs from the schema, if
 *   the descriptor type is unknown or has no binding, or if `WDL` lacks the
 *   entry point.
 */
export function getBinding(
  schema: unknown,
  given: Partial<EngineBinding> = {}
): EngineBinding {
  const block =
    isObject(schema) && isObject(schema["x-ga4gh-workflow"])
      ? schema["x-ga4gh-workflow"]
      : {};
  const field = (name: string, key: keyof EngineBinding) => {
    const declared = typeof block[name] === "string" ? block[name] : undefined;
    const other = given[key];
    if (declared !== undefined && other !== undefined && declared !== other) {
      throw new TranslationError(
        `The ${name} '${other}' differs from '${declared}' in x-ga4gh-workflow.`
      );
    }
    return (declared ?? other) as string | undefined;
  };
  const descriptorType = field("descriptor_type", "descriptorType");
  const descriptorTypeVersion = field(
    "descriptor_type_version",
    "descriptorTypeVersion"
  );
  const entryPoint = field("entry_point", "entryPoint");
  if (descriptorType === undefined) {
    throw new TranslationError(
      "The descriptor type is unknown: the schema has no x-ga4gh-workflow.descriptor_type, and none was given."
    );
  }
  if (!DESCRIPTOR_TYPES.includes(descriptorType)) {
    throw new TranslationError(
      `The descriptor type '${descriptorType}' has no engine binding; supported: ${DESCRIPTOR_TYPES.join(
        ", "
      )}.`
    );
  }
  if (descriptorType === "WDL" && !entryPoint) {
    throw new TranslationError(
      "WDL needs the entry point (x-ga4gh-workflow.entry_point): the name of the workflow, or of the task."
    );
  }
  const binding: EngineBinding = { descriptorType };
  if (descriptorTypeVersion !== undefined) {
    binding.descriptorTypeVersion = descriptorTypeVersion;
  }
  if (entryPoint !== undefined) binding.entryPoint = entryPoint;
  return binding;
}

/** A subschema with its JSON Pointer in the document (`null` if unknown). */
interface Scope {
  schema: unknown;
  pointer: string | null;
}

/** Validates and translates the input values of one IO schema. */
class Translator {
  private readonly inPlaceCache = new Map<unknown, Map<unknown, Scope[]>>();

  private readonly document: Record<string, unknown>;

  private readonly binding: EngineBinding;

  private readonly validateAt: SubschemaValidator;

  private readonly allowedSchemes: readonly string[];

  private readonly allowAbsolutePaths: boolean;

  constructor(
    document: Record<string, unknown>,
    binding: EngineBinding,
    validateAt: SubschemaValidator,
    allowedSchemes: readonly string[],
    allowAbsolutePaths: boolean
  ) {
    this.document = document;
    this.binding = binding;
    this.validateAt = validateAt;
    this.allowedSchemes = allowedSchemes;
    this.allowAbsolutePaths = allowAbsolutePaths;
  }

  private get type() {
    return this.binding.descriptorType;
  }

  /** Translates validated values, member by member. */
  translate(values: unknown): Record<string, unknown> {
    if (!isObject(values)) {
      throw new TranslationError("The input values must be a JSON object.");
    }
    const inputsScope = this.descend({ schema: this.document, pointer: "" }, [
      "properties",
      "inputs",
    ]);
    const inputs = this.expand([inputsScope], values);
    const params: [string, unknown][] = [];
    const names = new Set<string>();
    for (const [key, value] of Object.entries(values)) {
      const scopes = this.expand(
        this.children(inputs, key, value, values),
        value
      );
      const name = this.qualify(Translator.nameOf(scopes, key));
      if (names.has(name)) {
        throw new TranslationError(
          `Two inputs bind to the engine parameter '${name}'.`,
          [key]
        );
      }
      if (this.type === "NFL" && name.includes("-")) {
        throw new TranslationError(NEXTFLOW_DASH, [key]);
      }
      if (this.type === "NFL" && name.includes(NEXTFLOW_PLACEHOLDER)) {
        throw new TranslationError(NEXTFLOW_VARIABLE, [key]);
      }
      if (this.type === "CWL" && directive([key, name]) !== undefined) {
        throw new TranslationError(CWL_DIRECTIVE, [key]);
      }
      names.add(name);
      params.push([name, this.value(scopes, value, [key])]);
    }
    // Entries, not assignments: a key `__proto__` stays a key
    return Object.fromEntries(params);
  }

  /** Enters a subschema by keyword (and key or index). */
  // eslint-disable-next-line class-methods-use-this
  private descend(scope: Scope, segments: (string | number)[]): Scope {
    let { schema } = scope;
    for (const segment of segments) {
      schema = (schema as Record<string, unknown>)[segment as string];
    }
    // An embedded resource has its own base URI: no pointers inside it
    const embedded = isObject(schema) && typeof schema.$id === "string";
    const pointer =
      scope.pointer === null || embedded
        ? null
        : scope.pointer + toPointer(segments);
    return { schema, pointer };
  }

  /** Whether a value is valid against the subschema of a scope. */
  private valid(scope: Scope, value: unknown): boolean {
    if (scope.schema === true) return true;
    if (scope.schema === false) return false;
    if (scope.pointer === null) {
      throw new TranslationError(
        "The schema applies subschemas conditionally inside an embedded $id resource, which the translation doesn't support."
      );
    }
    try {
      return this.validateAt(scope.pointer, value);
    } catch (err) {
      // E.g. a subschema under a keyword that isn't a schema keyword
      throw new TranslationError(
        `The schema applies a subschema conditionally where the validator can't check it (${
          scope.pointer
        }): ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  /** The subschema that a `$ref` names, within the document. */
  private resolve(scope: Scope, ref: string): Scope {
    if (scope.pointer === null) {
      throw new TranslationError(
        `The schema references '${ref}' inside an embedded $id resource, which the translation doesn't support.`
      );
    }
    const id =
      typeof this.document.$id === "string"
        ? this.document.$id.split("#")[0]
        : undefined;
    const [uri] = ref.split("#");
    const pointer = fragmentPointer(ref);
    if ((uri === "" || uri === id) && ref.includes("#") && pointer !== null) {
      // A target in an embedded resource (or the resource itself) resolves
      // its own references against its `$id`, not the document: fail closed
      const segments = parsePointer(pointer);
      for (let i = 1; i <= segments.length; i += 1) {
        const along = valueAt(this.document, toPointer(segments.slice(0, i)));
        if (isObject(along) && typeof along.$id === "string") {
          throw new TranslationError(
            `The schema references '${ref}', inside an embedded $id resource, which the translation doesn't support.`
          );
        }
      }
      const schema = valueAt(this.document, pointer);
      if (schema !== undefined) return { schema, pointer };
    }
    throw new TranslationError(
      `The schema references '${ref}', which can't be resolved within the document; IO schemas must be bundled.`
    );
  }

  /** The subschemas that apply to a value at one location. */
  private expand(scopes: Scope[], value: unknown): Scope[] {
    const found: Scope[] = [];
    const seen = new Set<unknown>();
    const queue = [...scopes];
    while (queue.length > 0) {
      const scope = queue.shift() as Scope;
      const { schema } = scope;
      if (isObject(schema) && !seen.has(schema)) {
        seen.add(schema);
        found.push(scope);
        for (const keyword of UNSUPPORTED) {
          if (keyword in schema) {
            throw new TranslationError(
              `The schema uses '${keyword}', which the translation doesn't support.`
            );
          }
        }
        if ("if" in schema) {
          const condition = this.descend(scope, ["if"]);
          const valid = this.valid(condition, value);
          if (valid) queue.push(condition);
          const branch = valid ? "then" : "else";
          if (branch in schema) queue.push(this.descend(scope, [branch]));
        }
        if (isObject(schema.dependentSchemas) && isObject(value)) {
          for (const name of Object.keys(schema.dependentSchemas)) {
            if (has(value, name)) {
              queue.push(this.descend(scope, ["dependentSchemas", name]));
            }
          }
        }
        if (typeof schema.$ref === "string") {
          queue.push(this.resolve(scope, schema.$ref));
        }
        if (Array.isArray(schema.allOf)) {
          schema.allOf.forEach((_, i) =>
            queue.push(this.descend(scope, ["allOf", i]))
          );
        }
        for (const keyword of ["anyOf", "oneOf"]) {
          const branches = schema[keyword];
          if (Array.isArray(branches)) {
            branches.forEach((_, i) => {
              const branch = this.descend(scope, [keyword, i]);
              if (this.valid(branch, value)) queue.push(branch);
            });
          }
        }
      }
    }
    return found;
  }

  /** The subschemas of a member or item that a schema names directly. */
  private evaluating(scope: Scope, key: string | number, item: unknown) {
    const schema = scope.schema as Record<string, unknown>;
    const children: Scope[] = [];
    if (typeof key === "number") {
      const prefix = schema.prefixItems;
      if (Array.isArray(prefix) && key < prefix.length) {
        children.push(this.descend(scope, ["prefixItems", key]));
      } else if ("items" in schema) {
        children.push(this.descend(scope, ["items"]));
      }
      if ("contains" in schema) {
        const contains = this.descend(scope, ["contains"]);
        if (this.valid(contains, item)) children.push(contains);
      }
      return children;
    }
    let matched = false;
    if (isObject(schema.properties) && has(schema.properties, key)) {
      children.push(this.descend(scope, ["properties", key]));
      matched = true;
    }
    if (isObject(schema.patternProperties)) {
      for (const pattern of Object.keys(schema.patternProperties)) {
        // The values passed validation, which compiled the same patterns
        if (new RegExp(pattern, "u").test(key)) {
          children.push(this.descend(scope, ["patternProperties", pattern]));
          matched = true;
        }
      }
    }
    if (!matched && "additionalProperties" in schema) {
      children.push(this.descend(scope, ["additionalProperties"]));
    }
    return children;
  }

  /** The subschemas that a schema applies in place to a value (cached). */
  private inPlace(scope: Scope, parent: unknown): Scope[] {
    let byParent = this.inPlaceCache.get(scope.schema);
    if (!byParent) {
      byParent = new Map();
      this.inPlaceCache.set(scope.schema, byParent);
    }
    let cached = byParent.get(parent);
    if (!cached) {
      cached = this.expand([scope], parent);
      byParent.set(parent, cached);
    }
    return cached;
  }

  /**
   * The subschemas of a member or item. `unevaluated*` applies only if
   * neither the schema nor the schemas that it applies in place evaluate
   * the member or item.
   */
  private children(
    scopes: Scope[],
    key: string | number,
    item: unknown,
    parent: unknown
  ): Scope[] {
    const keyword =
      typeof key === "number" ? "unevaluatedItems" : "unevaluatedProperties";
    const children: Scope[] = [];
    for (const scope of scopes) {
      children.push(...this.evaluating(scope, key, item));
      const schema = scope.schema as Record<string, unknown>;
      if (
        keyword in schema &&
        !this.inPlace(scope, parent).some(
          (other) =>
            this.evaluating(other, key, item).length > 0 ||
            (other.schema !== schema &&
              keyword in (other.schema as Record<string, unknown>))
        )
      ) {
        children.push(this.descend(scope, [keyword]));
      }
    }
    return children;
  }

  /** Translates a value and the values nested in it. */
  private value(scopes: Scope[], value: unknown, path: Path): unknown {
    const applicable = this.expand(scopes, value);
    if (Array.isArray(value)) {
      return value.map((item, i) =>
        this.value(this.children(applicable, i, item, value), item, [
          ...path,
          i,
        ])
      );
    }
    if (isObject(value)) {
      if (this.type === "CWL") {
        if (CWL_CLASSES.includes(value.class as string)) {
          throw new TranslationError(
            "CWL File and Directory objects aren't input values: give a file reference as a string.",
            path
          );
        }
        const found = directive(Object.keys(value));
        if (found !== undefined) {
          throw new TranslationError(CWL_DIRECTIVE, [...path, found]);
        }
      }
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [
          key,
          this.value(this.children(applicable, key, item, value), item, [
            ...path,
            key,
          ]),
        ])
      );
    }
    if (typeof value !== "string") return value;
    const annotations = applicable
      .map((scope) => (scope.schema as Record<string, unknown>)["x-ga4gh-file"])
      .filter(isObject);
    if (annotations.length === 0) return value;
    for (const annotation of annotations) {
      const message = checkFileValue(
        annotation,
        value,
        this.allowedSchemes,
        this.allowAbsolutePaths
      );
      if (message) throw new TranslationError(message, path);
    }
    const kinds = new Set(annotations.map((annotation) => annotation.kind));
    if (kinds.size > 1) {
      throw new TranslationError(
        "File references of different kinds apply to this value.",
        path
      );
    }
    if (this.type === "CWL") {
      const kind = kinds.has("directory") ? "Directory" : "File";
      return { class: kind, location: value };
    }
    return value;
  }

  /**
   * The `x-ga4gh-parameter.name` of the schemas that apply to an input, or
   * `key`; schemas that name different parameters are an error.
   */
  private static nameOf(scopes: Scope[], key: string): string {
    const names = new Set<string>();
    for (const { schema } of scopes) {
      const parameter = isObject(schema)
        ? schema["x-ga4gh-parameter"]
        : undefined;
      if (isObject(parameter) && typeof parameter.name === "string") {
        names.add(parameter.name);
      }
    }
    if (names.size > 1) {
      throw new TranslationError(
        `The schemas of this input name different engine parameters: ${[
          ...names,
        ].join(", ")}.`,
        [key]
      );
    }
    return names.size === 1 ? [...names][0] : key;
  }

  /** Qualifies an engine name as the descriptor type requires. */
  private qualify(name: string): string {
    return this.type === "WDL" ? `${this.binding.entryPoint}.${name}` : name;
  }
}

/** Checks the allow-list of schemes. */
function allowList(schemes: readonly string[]): readonly string[] {
  const forbidden = schemes.filter((scheme) =>
    FORBIDDEN_SCHEMES.includes(scheme.toLowerCase())
  );
  if (forbidden.length > 0) {
    throw new TranslationError(
      `The allow-list names forbidden schemes: ${forbidden.join(", ")}.`
    );
  }
  return schemes;
}

/** Checks the schema and the values, and translates them. */
async function translate(
  schema: unknown,
  values: unknown,
  binding: EngineBinding,
  options: TranslationOptions
): Promise<Record<string, unknown>> {
  const allowed = allowList(options.allowedSchemes ?? DEFAULT_ALLOWED_SCHEMES);
  const found = nonJson(values);
  if (found) throw new TranslationError(NON_JSON, found);
  if (binding.descriptorType === "NFL") {
    const variable = placeholder(values);
    if (variable) throw new TranslationError(NEXTFLOW_VARIABLE, variable);
  }
  const check = await checkIoSchema(schema);
  if (!check.valid) {
    const [first] = check.errors;
    throw new TranslationError(
      `The IO schema isn't valid: ${first?.message ?? "unknown error"}`
    );
  }
  if (!check.validateAt) {
    throw new TranslationError(
      "The IO schema validator can't check subschemas (validateAt), which building run requests needs."
    );
  }
  const result = check.validateInputs(values);
  if (!result.valid) {
    const [first] = withErrorMessages(result.errors, schema, () => undefined);
    const path = parsePointer(first.pointer);
    const holder = valueAt(schema, first.schemaPointer);
    if (
      first.keyword === "validate" &&
      path.length > 0 &&
      isObject(holder) &&
      (holder.additionalProperties === false ||
        holder.unevaluatedProperties === false)
    ) {
      // A member that a false schema refuses: located at its object, as the
      // profile's vectors locate it (the validator reports the member)
      throw new TranslationError(
        `The member "${path[path.length - 1]}" isn't allowed here.`,
        path.slice(0, -1)
      );
    }
    throw new TranslationError(first.message, path);
  }
  return new Translator(
    schema as Record<string, unknown>,
    binding,
    check.validateAt,
    allowed,
    options.allowAbsolutePaths ?? false
  ).translate(values);
}

/**
 * Translates input values into the `workflow_params` of a WES run request.
 * Checks the schema against the profile, validates the values against its
 * `inputs` and checks the values of file references, then applies the
 * engine binding. Defaults of the schema aren't inserted.
 *
 * @param schema - The IO schema.
 * @param values - The input values (a JSON object).
 * @param options - Binding fields, allow-list and absolute paths.
 * @returns The `workflow_params`.
 * @throws {TranslationError} If the values can't be translated (with the
 *   JSON Pointer of the offending value), or the schema can't be used.
 */
export async function toWorkflowParams(
  schema: unknown,
  values: unknown,
  options: TranslationOptions = {}
): Promise<Record<string, unknown>> {
  const binding = getBinding(schema, options.binding);
  return translate(schema, values, binding, options);
}

/**
 * Builds a WES run request from input values: `workflow_params` (see
 * `toWorkflowParams`), `workflow_type`, `workflow_type_version` and
 * `workflow_url`. Tags, the engine and its parameters are left to the
 * caller (and to engine profiles, see `engine-profiles.ts`).
 *
 * @param schema - The IO schema.
 * @param values - The input values.
 * @param options - The workflow URL, and the options of a translation.
 * @returns The run request.
 * @throws {TranslationError} If the values can't be translated, the
 *   version is unknown, or a CWL entry point meets a URL with a fragment.
 */
export async function buildRunRequest(
  schema: unknown,
  values: unknown,
  options: RunRequestOptions
): Promise<RunRequest> {
  const binding = getBinding(schema, options.binding);
  if (binding.descriptorTypeVersion === undefined) {
    throw new TranslationError(
      "The descriptor type version is unknown: set x-ga4gh-workflow.descriptor_type_version, or take it from the TRS tool version (descriptor_type_version)."
    );
  }
  let { workflowUrl } = options;
  if (binding.descriptorType === "CWL" && binding.entryPoint) {
    if (workflowUrl.includes("#")) {
      throw new TranslationError(
        "The workflow URL has a fragment, so the CWL entry point can't be appended to it."
      );
    }
    workflowUrl = `${workflowUrl}#${binding.entryPoint.replace(/^#/, "")}`;
  }
  const params = await translate(schema, values, binding, options);
  return {
    workflow_params: params,
    workflow_type: binding.descriptorType,
    workflow_type_version: binding.descriptorTypeVersion,
    workflow_url: workflowUrl,
  };
}

/**
 * Whether a WES service runs workflows of a binding, by its `service-info`
 * (`workflow_type_versions`).
 *
 * @param serviceInfo - The service's `service-info`.
 * @param binding - The descriptor type and, if known, its version.
 * @returns `null` if it does, else why not.
 */
export function unsupportedBy(
  serviceInfo: Pick<ServiceInfo, "workflow_type_versions">,
  binding: Pick<EngineBinding, "descriptorType" | "descriptorTypeVersion">
): string | null {
  const versions =
    serviceInfo.workflow_type_versions?.[binding.descriptorType]
      ?.workflow_type_version;
  if (!versions) {
    return `This WES service doesn't run ${binding.descriptorType} workflows.`;
  }
  if (
    binding.descriptorTypeVersion !== undefined &&
    versions.length > 0 &&
    !versions.includes(binding.descriptorTypeVersion)
  ) {
    return `This WES service doesn't run ${binding.descriptorType} ${
      binding.descriptorTypeVersion
    } workflows (it runs ${versions.join(", ")}).`;
  }
  return null;
}
