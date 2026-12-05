/**
 * What a client takes from the GA4GH Tool Registry Service (TRS) for a run
 * request: the IO schema among the files of a tool version, the path of its
 * primary descriptor, and the `workflow_url` of the plain primary
 * descriptor (profile version 0.3.0: "Workflow URLs in TRS" of
 * `docs/specification/engine-bindings.md`, and "Discovery by clients" of
 * `docs/adoption/trs.md`).
 */

/** The TRS file type of IO schemas that the profile proposes. */
export const IO_SCHEMA_FILE_TYPE = "IO_SCHEMA";

/** The TRS file type of IO schemas on TRS servers without `IO_SCHEMA`. */
export const OTHER_FILE_TYPE = "OTHER";

/** The TRS file type of the primary descriptor. */
export const PRIMARY_DESCRIPTOR_FILE_TYPE = "PRIMARY_DESCRIPTOR";

/** The name of the IO schema file next to the primary descriptor. */
export const SCHEMA_FILE_NAME = "ga4gh-io.schema.json";

/** The entry of the IO schema in the files of a TRS tool version. */
export interface SchemaFile {
  /** The path as listed (not normalised), for `.../descriptor/{path}` */
  path: string;
  /** `IO_SCHEMA` or `OTHER` */
  file_type: typeof IO_SCHEMA_FILE_TYPE | typeof OTHER_FILE_TYPE;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Normalises the path of a TRS file entry for comparison: empty and `.`
 * segments are removed (`./wdl/main.wdl`, `/wdl/main.wdl` and
 * `wdl//main.wdl` all become `wdl/main.wdl`).
 *
 * @param path - The `path` of a `ToolFile` entry.
 * @returns The normalised path, or `null` if it isn't a string, is empty
 *   after normalisation, or has a `..` segment.
 */
export function normalisePath(path: unknown): string | null {
  if (typeof path !== "string") return null;
  const segments = path
    .split("/")
    .filter((segment) => segment !== "" && segment !== ".");
  if (segments.length === 0 || segments.includes("..")) return null;
  return segments.join("/");
}

/**
 * Finds the path of the primary descriptor in the files of a tool version,
 * for the `workflow_url` (see `trsDescriptorUrl`).
 *
 * @param files - The answer of `GET .../{type}/files`.
 * @returns The normalised path of the first `PRIMARY_DESCRIPTOR` entry with
 *   a usable path; a path with a leading `/` as listed; or `null`.
 */
export function findPrimaryDescriptorPath(files: unknown): string | null {
  if (!Array.isArray(files)) return null;
  for (const entry of files) {
    if (isObject(entry)) {
      const { path } = entry;
      const normalised = normalisePath(path);
      if (
        entry.file_type === PRIMARY_DESCRIPTOR_FILE_TYPE &&
        typeof path === "string" &&
        normalised
      ) {
        return path.startsWith("/") ? path : normalised;
      }
    }
  }
  return null;
}

/**
 * Percent-encodes a path segment: every character but the unreserved ones
 * of RFC 3986 (`encodeURIComponent` also keeps `!'()*`).
 */
export const encodeSegment = (segment: string) =>
  encodeURIComponent(segment).replace(
    /[!'()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`
  );

const dirname = (path: string) =>
  path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";

/**
 * Finds the entry of the IO schema in the files of a tool version.
 *
 * @param files - The answer of `GET .../{type}/files`.
 * @returns The one entry of type `IO_SCHEMA`; else, if there is none, the
 *   one entry of type `OTHER` named `ga4gh-io.schema.json` in the
 *   directory of the primary descriptors (which must all be in one
 *   directory); `null` if none or several match (a client doesn't guess).
 */
export function findSchemaFile(files: unknown): SchemaFile | null {
  if (!Array.isArray(files)) return null;
  const entries: { type: string; normalised: string; path: string }[] = [];
  for (const entry of files) {
    if (isObject(entry) && typeof entry.file_type === "string") {
      const normalised = normalisePath(entry.path);
      if (normalised !== null) {
        entries.push({
          type: entry.file_type,
          normalised,
          path: entry.path as string,
        });
      }
    }
  }
  const typed = entries.filter((entry) => entry.type === IO_SCHEMA_FILE_TYPE);
  if (typed.length > 0) {
    return typed.length === 1
      ? { path: typed[0].path, file_type: IO_SCHEMA_FILE_TYPE }
      : null;
  }
  const directories = new Set(
    entries
      .filter((entry) => entry.type === PRIMARY_DESCRIPTOR_FILE_TYPE)
      .map((entry) => dirname(entry.normalised))
  );
  if (directories.size !== 1) return null;
  const [directory] = [...directories];
  const expected = directory
    ? `${directory}/${SCHEMA_FILE_NAME}`
    : SCHEMA_FILE_NAME;
  const other = entries.filter(
    (entry) => entry.type === OTHER_FILE_TYPE && entry.normalised === expected
  );
  return other.length === 1
    ? { path: other[0].path, file_type: OTHER_FILE_TYPE }
    : null;
}

/**
 * Builds the TRS URL of the plain primary descriptor of a tool version.
 * With the path of the primary descriptor, relative imports of a
 * multi-file workflow resolve (RFC 3986) to files that TRS serves under
 * `.../descriptor/`; without it, or with a path that starts with `/`, the
 * URL has no path, which suits single-file workflows only.
 *
 * @param trsUrl - Base URL of the TRS API, e.g.
 *   `https://trs.example.org/ga4gh/trs/v2`.
 * @param toolId - Id of the tool.
 * @param versionId - Id of the tool version.
 * @param descriptorType - TRS descriptor type, e.g. `WDL`.
 * @param primaryDescriptorPath - Path of the primary descriptor as TRS
 *   lists it (see `findPrimaryDescriptorPath`).
 * @returns The URL, with the ids, the type and each segment of the path
 *   percent-encoded.
 * @throws If the path is empty, or has empty, `.` or `..` segments.
 */
export function trsDescriptorUrl(
  trsUrl: string,
  toolId: string,
  versionId: string,
  descriptorType: string,
  primaryDescriptorPath?: string | null
): string {
  const url = `${trsUrl.replace(/\/+$/, "")}/tools/${encodeSegment(
    toolId
  )}/versions/${encodeSegment(versionId)}/PLAIN_${encodeSegment(
    descriptorType
  )}/descriptor`;
  if (
    primaryDescriptorPath === undefined ||
    primaryDescriptorPath === null ||
    primaryDescriptorPath.startsWith("/")
  ) {
    return url;
  }
  const segments = primaryDescriptorPath.split("/");
  if (segments.some((segment) => ["", ".", ".."].includes(segment))) {
    throw new Error(
      "The primary descriptor path must be a relative file path without empty, '.' or '..' segments."
    );
  }
  return `${url}/${segments.map(encodeSegment).join("/")}`;
}

/**
 * The TRS tool version that a run in schema mode runs: where the workflow
 * URL and, if the IO schema has none, the descriptor type version come
 * from.
 */
export interface TrsToolVersionRef {
  /** Base URL of the TRS API, e.g. `https://trs.example.org/ga4gh/trs/v2` */
  trsUrl: string;
  /** `Tool.id` */
  toolId: string;
  /** `ToolVersion.id` */
  versionId: string;
  /**
   * Path of the primary descriptor as TRS lists it (see
   * `findPrimaryDescriptorPath`); else `primary_descriptor_path` of the
   * schema's `x-ga4gh-workflow`; without either, the URL has no path
   */
  primaryDescriptorPath?: string | null;
  /** `descriptor_type_version` values of the tool version for the type */
  descriptorTypeVersions?: string[];
  /**
   * URL of the primary descriptor at its source (the TRS descriptor's
   * `url`), for engine profiles that fetch from there
   */
  primaryDescriptorUrl?: string;
}
