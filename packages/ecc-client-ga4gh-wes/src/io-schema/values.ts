/**
 * Input values of IO schema forms: reading and writing them by path, and the
 * values of controls (numbers, times) as the profile's widget table defines
 * them.
 */

/** A path of property names and array indexes into the values. */
export type Path = readonly (string | number)[];

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const own = (value: unknown, key: string | number): boolean =>
  (isObject(value) || Array.isArray(value)) &&
  Object.prototype.hasOwnProperty.call(value, key);

/** The value at a path, or `undefined`. */
export function getAt(values: unknown, path: Path): unknown {
  let value = values;
  for (const key of path) {
    if (!own(value, key)) return undefined;
    value = (value as Record<string | number, unknown>)[key];
  }
  return value;
}

/**
 * A copy of the values with the value at a path set; `undefined` leaves it
 * out (an array item is removed), and objects that become empty on the way
 * are left out too, except list items, which stay, empty. Keys are set as
 * own properties, so `__proto__` is an input like any other.
 */
export function setAt(
  values: unknown,
  path: Path,
  value: unknown,
  nested = false
): unknown {
  if (path.length === 0) return value;
  const [key, ...rest] = path;
  if (typeof key === "number") {
    const array = Array.isArray(values) ? [...values] : [];
    const item = setAt(array[key], rest, value, true);
    if (item !== undefined) array[key] = item;
    else if (rest.length === 0) array.splice(key, 1);
    // The item itself stays, empty, so that later items don't shift
    else array[key] = typeof rest[0] === "number" ? [] : {};
    return array;
  }
  const object: Record<string, unknown> = isObject(values) ? { ...values } : {};
  const item = setAt(
    own(object, key) ? object[key] : undefined,
    rest,
    value,
    true
  );
  if (item === undefined) delete object[key];
  else {
    Object.defineProperty(object, key, {
      value: item,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  if (Object.keys(object).length === 0 && nested && value === undefined) {
    return undefined;
  }
  return object;
}

/**
 * The number that a text field holds, `undefined` if it is empty, or the
 * text itself if it isn't a number, so that validation reports it.
 */
export function parseNumber(text: string): number | string | undefined {
  const trimmed = text.trim();
  if (trimmed === "") return undefined;
  if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(trimmed)) return text;
  const number = Number(trimmed);
  return Number.isFinite(number) ? number : text;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** An offset in minutes east of UTC as `+hh:mm`, or `Z`. */
const formatOffset = (minutes: number) =>
  minutes === 0
    ? "Z"
    : `${minutes > 0 ? "+" : "-"}${pad(
        Math.floor(Math.abs(minutes) / 60)
      )}:${pad(Math.abs(minutes) % 60)}`;

const TIME = /^(\d\d):(\d\d)(?::(\d\d)(?:\.\d+)?)?(Z|[+-]\d\d:\d\d)?$/i;

/**
 * The value of a time widget: an RFC 3339 `full-time` with the offset of
 * the local time zone on the given day (the zone that the widget shows).
 */
export function fromTimeInput(text: string, day: Date): string | undefined {
  const match = /^(\d\d):(\d\d)(?::(\d\d))?$/.exec(text);
  if (!match) return undefined;
  const offset = -new Date(
    day.getFullYear(),
    day.getMonth(),
    day.getDate(),
    Number(match[1]),
    Number(match[2])
  ).getTimezoneOffset();
  return `${match[1]}:${match[2]}:${match[3] ?? "00"}${formatOffset(offset)}`;
}

/** A `full-time` as the local time of a time input (`HH:MM`), or "". */
export function toTimeInput(value: string): string {
  const match = TIME.exec(value);
  if (!match) return "";
  let minutes = Number(match[1]) * 60 + Number(match[2]);
  const zone = match[4];
  if (zone) {
    const offset =
      zone.toUpperCase() === "Z"
        ? 0
        : (zone[0] === "-" ? -1 : 1) *
          (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(4, 6)));
    minutes = minutes - offset - new Date().getTimezoneOffset();
  }
  minutes = ((minutes % 1440) + 1440) % 1440;
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

/** The value of a date-time widget: an RFC 3339 `date-time` in UTC. */
export function fromDateTimeInput(text: string): string | undefined {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?$/.test(text)) return undefined;
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return undefined;
  return date.toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** A `date-time` as the local value of a `datetime-local` input, or "". */
export function toDateTimeInput(value: string): string {
  if (!/^\d{4}-\d\d-\d\dT/.test(value)) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate()
  )}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
