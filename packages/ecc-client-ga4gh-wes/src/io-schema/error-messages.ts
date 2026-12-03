/**
 * Custom error messages of IO schemas (`x-ga4gh-error-message`, keywords,
 * "Error messages"): the message of a schema replaces the validator's
 * messages of the failures at the location of the value it applies to, once
 * per location. Of several schemas with a message at a location, the
 * outermost on the evaluation path wins: the schema of the input as written
 * (whose own keywords override those of its `$ref`), else the schema that
 * holds the failing keyword.
 */
import type { ValidationError } from "./validator.js";
import { valueAt } from "./pointer.js";

const KEYWORD = "x-ga4gh-error-message";

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const messageOf = (schema: unknown): string | undefined =>
  isObject(schema) && typeof schema[KEYWORD] === "string"
    ? (schema[KEYWORD] as string)
    : undefined;

/**
 * Errors with the schemas' own messages in place of the validator's.
 *
 * @param errors - Failures of the values, with `schemaPointer` into the
 *   IO schema.
 * @param document - The IO schema.
 * @param schemaAt - The schema of the input at a location of the values
 *   (with local references merged in), if the form has one there.
 */
export function withErrorMessages(
  errors: ValidationError[],
  document: unknown,
  schemaAt: (pointer: string) => unknown
): ValidationError[] {
  const result: ValidationError[] = [];
  const given = new Set<string>();
  for (const error of errors) {
    const message =
      messageOf(schemaAt(error.pointer)) ??
      messageOf(valueAt(document, error.schemaPointer));
    if (message === undefined) {
      result.push(error);
    } else if (!given.has(error.pointer)) {
      given.add(error.pointer);
      result.push({ ...error, keyword: KEYWORD, message });
    }
  }
  return result;
}
