/**
 * Descriptions of IO schemas. With `"x-ga4gh-description-format":
 * "markdown"`, a description is CommonMark with the profile's rules
 * ("Markdown descriptions" in `docs/specification/keywords.md`): raw HTML
 * is shown as escaped text, images as their alt text, links only with an
 * allowed scheme (else their text), and of GFM only tables, strikethrough
 * and autolinks. Clients may also show such descriptions as plain text.
 *
 * Which of the two the components do is one setting
 * (`setDescriptionFormat`); plain text is the default.
 */
import { html, nothing, TemplateResult } from "lit";
import { unsafeHTML } from "lit/directives/unsafe-html.js";
import MarkdownIt from "markdown-it";
import { FORBIDDEN_SCHEMES } from "./files.js";

/** How descriptions with `"x-ga4gh-description-format": "markdown"` show. */
export type DescriptionFormat = "plain" | "markdown";

let format: DescriptionFormat = "plain";

/** How the components show Markdown descriptions. */
export const getDescriptionFormat = (): DescriptionFormat => format;

/**
 * Sets how the components show Markdown descriptions. Call it before the
 * components render: components on the page keep the old format until
 * they render again.
 */
export function setDescriptionFormat(value: DescriptionFormat): void {
  format = value;
}

const SCHEME = /^([A-Za-z][A-Za-z0-9+.-]*):/;

interface RenderEnv {
  [key: string | symbol]: unknown;
  allowedSchemes: readonly string[];
  /** Whether each open link is rendered as a link */
  links: boolean[];
}

const markdown = new MarkdownIt("commonmark", {
  // Raw HTML comes out as escaped text
  html: false,
  // Extended autolinks of GFM (`www.`, bare URLs)
  linkify: true,
}).enable(["table", "strikethrough", "linkify"]);
// GFM links `www.` hosts too; a host without `www.` (`example.org`) stays
// text (see link_open)
markdown.linkify.set({ fuzzyLink: true });

// Links are checked by their renderers (against the allow-list), so that a
// refused link still shows its text, which markdown-it's own check doesn't
markdown.validateLink = () => true;

/** Whether a link destination is an absolute URI with an allowed scheme. */
function allowedLink(href: string, allowedSchemes: readonly string[]) {
  const match = SCHEME.exec(href);
  if (!match) return false;
  const scheme = match[1].toLowerCase();
  return (
    !FORBIDDEN_SCHEMES.includes(scheme) &&
    allowedSchemes.some((allowed) => allowed.toLowerCase() === scheme)
  );
}

markdown.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  const { links, allowedSchemes } = env as unknown as RenderEnv;
  const token = tokens[idx];
  const text = tokens[idx + 1]?.content ?? "";
  const allowed =
    allowedLink(String(token.attrGet("href") ?? ""), allowedSchemes) &&
    (token.markup !== "linkify" ||
      /^(www\.|[A-Za-z][A-Za-z0-9+.-]*:)/.test(text));
  links.push(allowed);
  if (!allowed) return "";
  token.attrSet("target", "_blank");
  token.attrSet("rel", "noopener noreferrer");
  return self.renderToken(tokens, idx, options);
};

markdown.renderer.rules.link_close = (tokens, idx, options, env, self) =>
  (env as unknown as RenderEnv).links.pop()
    ? self.renderToken(tokens, idx, options)
    : "";

// Images show their alt text and are never loaded
markdown.renderer.rules.image = (tokens, idx, options, env) =>
  markdown.utils.escapeHtml(
    markdown.renderer.renderInlineAsText(
      tokens[idx].children ?? [],
      options,
      env
    )
  );

/**
 * Renders a Markdown description to HTML by the profile's rules. The HTML
 * is safe to insert: it has no markup from the source, no images, and only
 * links with allowed schemes, which open in a new window.
 *
 * @param text - The description.
 * @param allowedSchemes - Schemes that links may have.
 */
export function renderMarkdown(
  text: string,
  allowedSchemes: readonly string[]
): string {
  const env: RenderEnv = { allowedSchemes, links: [] };
  return markdown.render(text, env);
}

/**
 * The description of a schema, as text, or rendered from Markdown if the
 * schema says it is Markdown and the components render Markdown.
 *
 * @param schema - A schema of an input or output.
 * @param allowedSchemes - Schemes that links may have.
 */
export function descriptionTemplate(
  schema: Record<string, unknown> | undefined,
  allowedSchemes: readonly string[]
): TemplateResult | typeof nothing {
  const description = schema?.description;
  if (typeof description !== "string" || description === "") return nothing;
  if (
    format === "markdown" &&
    schema?.["x-ga4gh-description-format"] === "markdown"
  ) {
    // The only HTML that is inserted as such: see renderMarkdown()
    return html`${unsafeHTML(renderMarkdown(description, allowedSchemes))}`;
  }
  // The caller's container keeps line breaks (`white-space: pre-line`)
  return html`${description}`;
}
