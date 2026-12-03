/** JSON Pointers (RFC 6901). */

/** Escapes one segment of a JSON Pointer. */
export const escapeSegment = (segment: string | number): string =>
  String(segment).replace(/~/g, "~0").replace(/\//g, "~1");

/** The JSON Pointer of a path of property names and array indexes. */
export const toPointer = (path: readonly (string | number)[]): string =>
  path.map((segment) => `/${escapeSegment(segment)}`).join("");

/** The segments of a JSON Pointer; throws if it isn't one. */
export function parsePointer(pointer: string): string[] {
  if (pointer === "") return [];
  if (!pointer.startsWith("/"))
    throw new Error(`Not a JSON Pointer: ${pointer}`);
  return pointer
    .slice(1)
    .split("/")
    .map((segment) => segment.replace(/~1/g, "/").replace(/~0/g, "~"));
}

/**
 * The JSON Pointer in the fragment of a URI (e.g. `#/a%20b`), or `null` if
 * the fragment isn't one.
 */
export function fragmentPointer(uri: string): string | null {
  const hash = uri.indexOf("#");
  const fragment = hash === -1 ? "" : uri.slice(hash + 1);
  let pointer: string;
  try {
    pointer = decodeURIComponent(fragment);
  } catch {
    return null;
  }
  return pointer === "" || pointer.startsWith("/") ? pointer : null;
}

/** The value at a JSON Pointer, or `undefined` if there is none. */
export function valueAt(document: unknown, pointer: string): unknown {
  let value = document;
  for (const segment of parsePointer(pointer)) {
    if (Array.isArray(value) && /^(0|[1-9][0-9]*)$/.test(segment)) {
      value = value[Number(segment)];
    } else if (
      typeof value === "object" &&
      value !== null &&
      Object.prototype.hasOwnProperty.call(value, segment)
    ) {
      value = (value as Record<string, unknown>)[segment];
    } else return undefined;
  }
  return value;
}
