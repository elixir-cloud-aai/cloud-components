/**
 * File references of the GA4GH IO Schema Profile (`x-ga4gh-file`): the
 * checks of their values that JSON Schema can't express, by "Values" in
 * `docs/specification/files.md` and "URIs and file references" in
 * `docs/security.md` (profile version 0.3.0).
 */

/** The schema of a file reference, or of any input or output. */
export type FileSchema = Record<string, unknown>;

/** Schemes allowed when the app sets no allow-list. */
export const DEFAULT_ALLOWED_SCHEMES: readonly string[] = ["drs", "https"];

/**
 * Schemes that run code in a browser or refer to local data. They are never
 * allowed, whatever the allow-list says (the list of the profile's
 * meta-schema for `schemes`).
 */
export const FORBIDDEN_SCHEMES: readonly string[] = [
  "javascript",
  "vbscript",
  "livescript",
  "data",
  "blob",
  "filesystem",
  "file",
  "jar",
  "view-source",
  "about",
];

const SCHEME = /^([A-Za-z][A-Za-z0-9+.-]*):/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001F\u007F]/;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Whether a schema is a file reference (`x-ga4gh-file`). */
export const isFileReference = (schema: unknown): schema is FileSchema =>
  isObject(schema) &&
  schema.type === "string" &&
  isObject(schema["x-ga4gh-file"]);

/** The `x-ga4gh-file` annotation of a file reference. */
export const fileOf = (schema: FileSchema): Record<string, unknown> =>
  schema["x-ga4gh-file"] as Record<string, unknown>;

/** Why the scheme of a URI is refused, or `null` if it is allowed. */
function checkScheme(
  scheme: string,
  allowedSchemes: readonly string[],
  fileSchemes: unknown
): string | null {
  const allowed = allowedSchemes.map((s) => s.toLowerCase());
  const narrowed = Array.isArray(fileSchemes)
    ? fileSchemes.map((s) => String(s).toLowerCase())
    : null;
  if (
    FORBIDDEN_SCHEMES.includes(scheme) ||
    !allowed.includes(scheme) ||
    (narrowed !== null && !narrowed.includes(scheme))
  ) {
    return `The scheme "${scheme}" is not allowed.`;
  }
  return null;
}

/**
 * Checks the URI of an output before it is fetched or offered for
 * download.
 *
 * @param uri - The value of the file reference.
 * @param allowedSchemes - The allow-list of the deployment.
 * @param fileSchemes - `schemes` of the file reference, which narrows the
 *   allow-list but never extends it.
 * @returns Why the URI is refused, or `null` if it is allowed.
 */
export function checkOutputUri(
  uri: unknown,
  allowedSchemes: readonly string[],
  fileSchemes?: unknown
): string | null {
  if (typeof uri !== "string") return "The value isn't a URI.";
  if (CONTROL.test(uri) || uri.trim() !== uri) {
    return "The URI contains control characters or surrounding whitespace.";
  }
  const match = SCHEME.exec(uri);
  if (!match) return "The value is a path, not an absolute URI.";
  return checkScheme(match[1].toLowerCase(), allowedSchemes, fileSchemes);
}

/** Decodes `%XX` escapes byte by byte, leaving other `%` signs as they are. */
const percentDecode = (text: string): string =>
  text.replace(/%([0-9A-Fa-f]{2})/g, (_, hex: string) =>
    String.fromCharCode(parseInt(hex, 16))
  );

/**
 * Checks a value of a file reference of an input: an absolute URI whose
 * scheme is on the deployment's allow-list and, if the annotation has
 * `schemes`, on that list too; or, without `schemes`, a path without `..`
 * segments (also percent-encoded), not starting with `~` or two slashes,
 * and absolute only where the deployment allows it. Messages don't repeat
 * the value.
 *
 * @param annotation - The `x-ga4gh-file` annotation of the file reference.
 * @param value - The value.
 * @param allowedSchemes - The allow-list of the deployment.
 * @param allowAbsolutePaths - Whether absolute paths are allowed (only for
 *   deployments with a shared file system).
 * @returns Why the value is refused, or `null` if it is allowed.
 */
export function checkFileValue(
  annotation: Record<string, unknown>,
  value: string,
  allowedSchemes: readonly string[] = DEFAULT_ALLOWED_SCHEMES,
  allowAbsolutePaths = false
): string | null {
  if (typeof value !== "string") return "A file reference must be text.";
  if (CONTROL.test(value) || value.trim() !== value) {
    return "File references can't contain control characters, or start or end with whitespace.";
  }
  const declared = Array.isArray(annotation.schemes)
    ? annotation.schemes.map(String)
    : null;
  const match = SCHEME.exec(value);
  if (match)
    return checkScheme(match[1].toLowerCase(), allowedSchemes, declared);
  if (declared) {
    return `This input takes only URIs with the schemes ${declared.join(
      ", "
    )}, not paths.`;
  }
  if (value === "") return "A file reference can't be empty.";
  if (percentDecode(value).split(/[/\\]/).includes("..")) {
    return "Paths can't have '..' segments.";
  }
  if (value.startsWith("~")) return "Paths can't start with '~'.";
  if (/^[/\\]{2}/.test(value)) return "Paths can't start with two slashes.";
  if (/^[/\\]/.test(value) && !allowAbsolutePaths) {
    return "Absolute paths aren't allowed here; use a URI or a relative path.";
  }
  return null;
}
