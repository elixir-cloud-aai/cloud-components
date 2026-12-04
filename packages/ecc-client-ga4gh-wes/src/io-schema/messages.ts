/**
 * Messages for failed JSON Schema keywords, for validators that report the
 * keyword but no text (e.g. @hyperjump/json-schema). The profile defines no
 * texts: a failure that no `x-ga4gh-error-message` covers gets a message
 * "built from the location and the keyword that failed" (Error messages).
 */

const MAX_SHOWN = 80;

/** A value as short JSON, for a message. */
function show(value: unknown): string {
  let text: string;
  try {
    text = JSON.stringify(value) ?? String(value);
  } catch {
    text = String(value);
  }
  return text.length > MAX_SHOWN ? `${text.slice(0, MAX_SHOWN - 1)}…` : text;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const plural = (count: unknown, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

/**
 * The message for a failed keyword.
 *
 * @param keyword - Name of the keyword, e.g. `minimum`.
 * @param schemaValue - The value of the keyword in the schema, if known.
 * @param instance - The value that failed, if known.
 */
export function keywordMessage(
  keyword: string,
  schemaValue: unknown,
  instance: unknown
): string {
  switch (keyword) {
    case "type":
      return `Must be ${
        Array.isArray(schemaValue)
          ? schemaValue.map(String).join(" or ")
          : `of type ${String(schemaValue)}`
      }.`;
    case "enum":
      return Array.isArray(schemaValue)
        ? `Must be one of ${schemaValue.map(show).join(", ")}.`
        : "Must be one of the allowed values.";
    case "const":
      return `Must be ${show(schemaValue)}.`;
    case "minimum":
      return `Must be at least ${schemaValue}.`;
    case "maximum":
      return `Must be at most ${schemaValue}.`;
    case "exclusiveMinimum":
      return `Must be greater than ${schemaValue}.`;
    case "exclusiveMaximum":
      return `Must be less than ${schemaValue}.`;
    case "multipleOf":
      return `Must be a multiple of ${schemaValue}.`;
    case "minLength":
      return `Must have at least ${plural(
        schemaValue,
        "character",
        "characters"
      )}.`;
    case "maxLength":
      return `Must have at most ${plural(
        schemaValue,
        "character",
        "characters"
      )}.`;
    case "pattern":
      return `Must match the pattern ${show(schemaValue)}.`;
    case "format":
      return `Must be a valid ${String(schemaValue)}.`;
    case "minItems":
      return `Must have at least ${plural(schemaValue, "item", "items")}.`;
    case "maxItems":
      return `Must have at most ${plural(schemaValue, "item", "items")}.`;
    case "uniqueItems":
      return "Must not have duplicate items.";
    case "contains":
    case "minContains":
    case "maxContains":
      return "Must contain the expected items.";
    case "minProperties":
      return `Must have at least ${plural(
        schemaValue,
        "property",
        "properties"
      )}.`;
    case "maxProperties":
      return `Must have at most ${plural(
        schemaValue,
        "property",
        "properties"
      )}.`;
    case "required": {
      const missing = Array.isArray(schemaValue)
        ? schemaValue.filter(
            (name) =>
              typeof name === "string" &&
              !(
                isObject(instance) &&
                Object.prototype.hasOwnProperty.call(instance, name)
              )
          )
        : [];
      return missing.length
        ? `Missing ${
            missing.length === 1 ? "a required value" : "required values"
          }: ${missing.join(", ")}.`
        : "Missing a required value.";
    }
    case "dependentRequired":
      return "Missing a value that another value requires.";
    case "additionalProperties":
    case "unevaluatedProperties":
      return "Has a property that isn't allowed here.";
    case "propertyNames":
      return "Has a property name that isn't allowed.";
    case "unevaluatedItems":
    case "items":
    case "prefixItems":
      return "Has items that aren't allowed here.";
    case "anyOf":
      return "Must match at least one of the allowed forms.";
    case "oneOf":
      return "Must match exactly one of the allowed forms.";
    case "not":
      return "Must not match the excluded form.";
    case "$schema":
      return "Must name the GA4GH IO Schema Profile in $schema.";
    default:
      return `Fails "${keyword}".`;
  }
}
