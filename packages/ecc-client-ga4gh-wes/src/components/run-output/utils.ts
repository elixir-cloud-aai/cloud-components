/**
 * Helpers of `ecc-client-ga4gh-wes-run-output`: the rules of the GA4GH IO
 * Schema profile for showing outputs, as of commit
 * `2c3dc49ad89f0a556272f160369a2a2d7a21dac3` of
 * https://github.com/elixir-cloud-aai/ga4gh-io-schema (version 0.3.0, no
 * release yet): `docs/specification/widgets.md`,
 * `docs/specification/outputs.md`, `docs/specification/files.md` and
 * "Rendering schemas and outputs" in `docs/security.md`.
 */

import { fileOf, isFileReference } from "../../io-schema/files.js";

/** The schema of one output (a property of `outputs` of an IO schema). */
export type OutputSchema = Record<string, unknown>;

/** The viewers of version 0.3.0 of the profile's vocabulary. */
export type Viewer = "table-viewer" | "html-viewer";

/** One file of an output, or a value that isn't a file. */
export type OutputEntry =
  | {
      type: "file";
      /** File name of an item of a list, or key of files keyed by name */
      label?: string;
      uri: string;
      /** Schema of the file reference */
      schema: OutputSchema;
    }
  | { type: "value"; value: unknown };

export {
  DEFAULT_ALLOWED_SCHEMES,
  FORBIDDEN_SCHEMES,
  checkOutputUri,
  fileOf,
  isFileReference,
} from "../../io-schema/files.js";

/**
 * Content Security Policy of HTML outputs: no external loads, inline styles
 * and `data:` images only (the profile's example).
 */
export const HTML_OUTPUT_CSP =
  "default-src 'none'; img-src data:; style-src 'unsafe-inline'";

const VIEWERS: readonly string[] = ["table-viewer", "html-viewer"];

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Whether a URL (absolute, or relative to the page) is an `http:` or
 * `https:` URL, e.g. one that a provider returns for a download.
 */
export function isHttpUrl(url: unknown): url is string {
  if (typeof url !== "string") return false;
  try {
    const { protocol } = new URL(url, document.baseURI);
    return protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
}

/** A download URL that a provider returned, checked. */
export interface CheckedDownloadLink {
  /** An `http:` or `https:` URL */
  url: string;
  /** When the URL stops working, if the provider says so */
  expiresAt?: Date;
}

/**
 * The URL and expiry of what `WesOutputProvider.getDownloadUrl()`
 * returned: a URL as a string, or a `DownloadLink`, made absolute (relative
 * to the page).
 *
 * @throws Error If there is no `http:` or `https:` URL, or an expiry that
 *   isn't a valid date.
 */
export function downloadLinkOf(result: unknown): CheckedDownloadLink {
  const link = isObject(result) ? result : { url: result };
  // An empty URL would resolve to the page itself
  if (
    typeof link.url !== "string" ||
    link.url.trim() === "" ||
    !isHttpUrl(link.url)
  ) {
    throw new Error("the provider returned no http or https URL");
  }
  // Absolute, so that a copied link works outside the page
  const url = new URL(link.url, document.baseURI).href;
  const { expiresAt } = link;
  if (expiresAt === undefined || expiresAt === null) return { url };
  const date =
    expiresAt instanceof Date || typeof expiresAt === "string"
      ? new Date(expiresAt)
      : undefined;
  if (!date || Number.isNaN(date.getTime())) {
    throw new Error("the provider returned an invalid expiry");
  }
  return { url, expiresAt: date };
}

/**
 * How long a download link is valid, for the user (e.g. "valid for 15
 * minutes, until 14:15"), from its expiry, if known. Durations are rounded
 * down, so that a link never seems to last longer than it does.
 */
export function validityText(
  expiresAt: Date | undefined,
  now: Date = new Date()
): string {
  if (!expiresAt) {
    return "expiry unknown (the provider doesn't say)";
  }
  const left = expiresAt.getTime() - now.getTime();
  if (left <= 0) return "expired already";
  const minutes = Math.floor(left / 60000);
  const plural = (count: number, unit: string) =>
    `${count} ${unit}${count === 1 ? "" : "s"}`;
  const until = expiresAt.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
  if (minutes < 1) return `valid for less than a minute, until ${until}`;
  if (minutes < 60) {
    return `valid for ${plural(minutes, "minute")}, until ${until}`;
  }
  if (minutes < 48 * 60) {
    return `valid for ${plural(
      Math.floor(minutes / 60),
      "hour"
    )}, until ${until}`;
  }
  return `valid until ${expiresAt.toLocaleString()}`;
}

/**
 * The viewer of a file reference, if it is one of the profile's viewers and
 * fits the schema (a file, not a directory); `null` means download only.
 */
export function viewerOf(schema: unknown): Viewer | null {
  if (!isFileReference(schema)) return null;
  const file = fileOf(schema);
  const widget = schema["x-ga4gh-ui-widget"];
  if (file.kind !== "file" || typeof widget !== "string") return null;
  return VIEWERS.includes(widget) ? (widget as Viewer) : null;
}

/** The last segment of the path of a URI, for a label. */
export function fileName(uri: string): string {
  const path = uri.split(/[?#]/)[0].replace(/\/+$/, "");
  const name = path.slice(path.lastIndexOf("/") + 1);
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

/**
 * Splits an output into the files it has (one, a list, or files keyed by
 * name) and values that aren't files. Viewers go on the schema of the file
 * reference itself: `items` for a list, `additionalProperties` for files
 * keyed by name. Lists and files keyed by name give at most `limit`
 * entries; `total` is the number of entries without the limit.
 */
export function outputEntries(
  schema: unknown,
  value: unknown,
  limit = Infinity
): { entries: OutputEntry[]; total: number } {
  const fileOrValue = (
    fileSchema: OutputSchema,
    item: unknown,
    label?: string
  ): OutputEntry => {
    if (typeof item !== "string") return { type: "value", value: item };
    return label === undefined
      ? { type: "file", uri: item, schema: fileSchema }
      : { type: "file", label, uri: item, schema: fileSchema };
  };

  if (isFileReference(schema)) {
    return { entries: [fileOrValue(schema, value)], total: 1 };
  }
  if (isObject(schema)) {
    const { items, additionalProperties } = schema;
    if (
      schema.type === "array" &&
      isFileReference(items) &&
      Array.isArray(value)
    ) {
      return {
        entries: value
          .slice(0, limit)
          .map((item) =>
            fileOrValue(
              items,
              item,
              typeof item === "string" ? fileName(item) : undefined
            )
          ),
        total: value.length,
      };
    }
    if (
      schema.type === "object" &&
      isFileReference(additionalProperties) &&
      isObject(value)
    ) {
      const entries: OutputEntry[] = [];
      let total = 0;
      // eslint-disable-next-line no-restricted-syntax, guard-for-in
      for (const key in value) {
        if (Object.prototype.hasOwnProperty.call(value, key)) {
          if (entries.length < limit) {
            entries.push(fileOrValue(additionalProperties, value[key], key));
          }
          total += 1;
        }
      }
      return { entries, total };
    }
  }
  return { entries: [{ type: "value", value }], total: 1 };
}

/**
 * The delimiter of a tabular file: by its media type, else by the extension
 * of its URI, else a tab if the first line has one, else a comma.
 */
export function delimiterFor(
  mediaType: unknown,
  uri: string,
  text: string
): "\t" | "," {
  const type = typeof mediaType === "string" ? mediaType.toLowerCase() : "";
  if (type === "text/tab-separated-values") return "\t";
  if (type === "text/csv") return ",";
  const path = uri.split(/[?#]/)[0].toLowerCase();
  if (path.endsWith(".tsv") || path.endsWith(".tab")) return "\t";
  if (path.endsWith(".csv")) return ",";
  const firstLine = text.slice(0, text.search(/\r?\n|$/));
  return firstLine.includes("\t") ? "\t" : ",";
}

/**
 * The records of TSV: lines split at tabs, without quoting; at most
 * `maxFields` fields per record. Blank lines are skipped. Lines are read
 * one at a time, so that stopping early doesn't split the whole text.
 */
function* tsvRecords(text: string, maxFields: number): Generator<string[]> {
  let start = 0;
  while (start < text.length) {
    let end = text.indexOf("\n", start);
    if (end === -1) end = text.length;
    const line = text.slice(start, end).replace(/\r$/, "");
    if (line !== "") yield line.split("\t", maxFields);
    start = end + 1;
  }
}

/**
 * The records of CSV (RFC 4180): fields may be quoted with `"`; at most
 * `maxFields` fields per record. Blank lines are skipped, but not a record
 * of one quoted empty field (`""`).
 */
function* csvRecords(text: string, maxFields: number): Generator<string[]> {
  let record: string[] = [];
  let field = "";
  let quoted = false;
  // Whether the current line has content (also an empty quoted field)
  let content = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else quoted = false;
    } else if (c === '"' && field === "") {
      quoted = true;
      content = true;
    } else if (c === ",") {
      if (record.length < maxFields) record.push(field);
      field = "";
      content = true;
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i += 1;
      if (content || field !== "") {
        if (record.length < maxFields) record.push(field);
        yield record;
      }
      record = [];
      field = "";
      content = false;
    } else field += c;
  }
  if (content || field !== "") {
    if (record.length < maxFields) record.push(field);
    yield record;
  }
}

/** A table parsed from CSV or TSV. */
export interface ParsedTable {
  header: string[];
  rows: string[][];
  /** Whether rows were left out */
  more: boolean;
  /** Whether columns were left out */
  moreColumns: boolean;
}

/**
 * Parses CSV or TSV into a header (the first row) and at most `maxRows`
 * rows of at most `maxColumns` cells. Blank lines are skipped.
 */
export function parseDelimited(
  text: string,
  delimiter: "\t" | ",",
  maxRows: number,
  maxColumns: number
): ParsedTable {
  // One more field than shown, to know whether there are more
  const records =
    delimiter === "\t"
      ? tsvRecords(text, maxColumns + 1)
      : csvRecords(text, maxColumns + 1);
  let header: string[] = [];
  const rows: string[][] = [];
  let seenHeader = false;
  let moreColumns = false;
  const cut = (record: string[]) => {
    if (record.length > maxColumns) moreColumns = true;
    return record.slice(0, maxColumns);
  };
  for (const record of records) {
    if (!seenHeader) {
      header = cut(record);
      seenHeader = true;
    } else if (rows.length >= maxRows) {
      return { header, rows, more: true, moreColumns };
    } else rows.push(cut(record));
  }
  return { header, rows, more: false, moreColumns };
}

/**
 * Reads the text of a response, but no more than `maxBytes` bytes;
 * `truncated` says whether there was more.
 */
export async function readLimitedText(
  response: Response,
  maxBytes: number
): Promise<{ text: string; truncated: boolean }> {
  const decoder = new TextDecoder();
  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    return {
      text: decoder.decode(bytes.subarray(0, maxBytes)),
      truncated: bytes.length > maxBytes,
    };
  }
  const reader = response.body.getReader();
  let text = "";
  let read = 0;
  for (;;) {
    // eslint-disable-next-line no-await-in-loop
    const { done, value } = await reader.read();
    if (done) break;
    if (read + value.length > maxBytes) {
      text += decoder.decode(value.subarray(0, maxBytes - read));
      reader.cancel().catch(() => undefined);
      return { text, truncated: true };
    }
    read += value.length;
    text += decoder.decode(value, { stream: true });
  }
  return { text: text + decoder.decode(), truncated: false };
}

/**
 * Default styles of HTML outputs, so that reports without styles of their
 * own don't fall back to the browser's serif defaults. They come before the
 * markup, so the report's own styles override them.
 */
const HTML_OUTPUT_BASE_CSS =
  "body{margin:16px;font:14px/1.5 ui-sans-serif,system-ui,-apple-system,'Segoe UI',sans-serif;color:#18181b}" +
  "h1{font-size:20px;margin:0 0 8px}h2{font-size:15px;margin:20px 0 6px}" +
  "pre,code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px}" +
  "table{border-collapse:collapse}td,th{padding:4px 8px;border-bottom:1px solid #e4e4e7}";

/**
 * Elements removed from HTML outputs (a selector):
 *
 * - `base` and `meta` policies, which would override those of the preview.
 * - Every `link`: some make the browser contact a host without a request
 *   that the CSP covers (`preconnect`, `dns-prefetch`, and whatever `rel`
 *   values browsers add), and the CSP blocks what the others load
 *   (stylesheets, icons, preloads), so previews need none of them.
 * - `template`: its content isn't searched when cleaning, but becomes part
 *   of the page in the frame as a declarative shadow root.
 * - Nested frames and plugins (`iframe` with its own `srcdoc`, `frame`,
 *   `frameset`, `object`, `embed`), whose content isn't cleaned either.
 */
const HTML_OUTPUT_REMOVED_SELECTOR =
  "base, link, meta[http-equiv], meta[name], template, iframe, frame, frameset, object, embed";

/**
 * How often `htmlSrcdoc` parses cleaned HTML again at most, until parsing
 * no longer changes it.
 */
export const HTML_OUTPUT_MAX_PASSES = 5;

/**
 * HTML output without what `htmlSrcdoc` removes, serialized. It is parsed
 * in standards mode, as in the frame.
 */
function cleanHtml(markup: string): string {
  const doc = new DOMParser().parseFromString(
    `<!DOCTYPE html>${markup}`,
    "text/html"
  );
  doc
    .querySelectorAll(HTML_OUTPUT_REMOVED_SELECTOR)
    .forEach((element) => element.remove());
  doc.querySelectorAll("[target], [referrerpolicy]").forEach((element) => {
    element.removeAttribute("target");
    element.removeAttribute("referrerpolicy");
  });
  return doc.documentElement.outerHTML;
}

/**
 * The markup cleaned until parsing it again changes nothing (parsing
 * serialized markup again can give other elements than the first parse, a
 * mutation), or `undefined` if it still changes after
 * `HTML_OUTPUT_MAX_PASSES` passes.
 */
function stableCleanHtml(markup: string): string | undefined {
  let clean = cleanHtml(markup);
  for (let pass = 0; pass < HTML_OUTPUT_MAX_PASSES; pass += 1) {
    const again = cleanHtml(clean);
    if (again === clean) return clean;
    clean = again;
  }
  return undefined;
}

/**
 * The `srcdoc` of a sandboxed frame for an HTML output: a Content Security
 * Policy that blocks external loads, placed before the untrusted markup so
 * that it applies to all of it, and no referrer.
 *
 * Links open in a new window (`base`), which the sandbox doesn't allow, so
 * clicked links can't load other pages, which the CSP doesn't cover, into
 * the frame. The markup's own `base`, `meta` policies, and `target` and
 * `referrerpolicy` attributes are removed first, as they would override
 * that, and so are the elements that contact hosts without a request the
 * CSP covers (`link`) or hold content that isn't cleaned (`template`,
 * nested frames; see `HTML_OUTPUT_REMOVED_SELECTOR`). The markup is parsed
 * by `DOMParser`, which runs no scripts and loads nothing. Markup that
 * still changes when parsed again after a few passes is replaced by a
 * notice.
 */
export function htmlSrcdoc(markup: string): string {
  const clean =
    stableCleanHtml(markup) ??
    "<p>This HTML can't be shown safely. Download it instead.</p>";
  return `<!DOCTYPE html><meta http-equiv="Content-Security-Policy" content="${HTML_OUTPUT_CSP}"><meta name="referrer" content="no-referrer"><base target="_blank"><style>${HTML_OUTPUT_BASE_CSS}</style>${clean}`;
}
