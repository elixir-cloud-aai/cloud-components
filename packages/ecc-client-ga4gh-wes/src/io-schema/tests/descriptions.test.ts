/* eslint-disable import/no-extraneous-dependencies */
/* eslint-disable no-script-url -- tests that script URLs are refused */
import { expect, fixture, html } from "@open-wc/testing";
import {
  DescriptionFormat,
  descriptionTemplate,
  renderMarkdown,
  setDescriptionFormat,
  getDescriptionFormat,
} from "../descriptions.js";

const ALLOWED = ["drs", "https"];

/** The profile's example of a Markdown description (keywords.md). */
const EXAMPLE =
  'Reads in **FASTQ** format, see [the format](https://en.wikipedia.org/wiki/FASTQ_format).\n\n![Quality plot](https://example.org/plot.png)\n\n<b onclick="alert(1)">Paired-end</b> reads go into two files.';
const EXAMPLE_HTML =
  '<p>Reads in <strong>FASTQ</strong> format, see <a href="https://en.wikipedia.org/wiki/FASTQ_format">the format</a>.</p>\n' +
  "<p>Quality plot</p>\n" +
  "<p>&lt;b onclick=&quot;alert(1)&quot;&gt;Paired-end&lt;/b&gt; reads go into two files.</p>\n";

/** HTML without the attributes that open links in a new window. */
const withoutTarget = (text: string) =>
  text.replace(/ target="_blank" rel="noopener noreferrer"/g, "");

describe("renderMarkdown", () => {
  it("renders the profile's example as the profile shows", () => {
    expect(withoutTarget(renderMarkdown(EXAMPLE, ALLOWED))).to.equal(
      EXAMPLE_HTML
    );
  });

  it("opens allowed links in a new window, without referrer", () => {
    expect(renderMarkdown("[a](https://example.org)", ALLOWED)).to.equal(
      '<p><a href="https://example.org" target="_blank" rel="noopener noreferrer">a</a></p>\n'
    );
  });

  it("shows raw HTML blocks as text", () => {
    expect(
      renderMarkdown("<script>alert(1)</script>\n\n<div>x</div>", ALLOWED)
    ).to.equal(
      "<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>\n<p>&lt;div&gt;x&lt;/div&gt;</p>\n"
    );
  });

  it("decodes entities", () => {
    expect(renderMarkdown("a &amp; b &#60;", ALLOWED)).to.equal(
      "<p>a &amp; b &lt;</p>\n"
    );
  });

  for (const [name, source] of [
    ["javascript:", "[click](javascript:alert(1))"],
    ["JavaScript: in other case", "[click](JaVaScRiPt:alert(1))"],
    ["data:", "[click](data:text/html,x)"],
    ["a scheme not on the allow-list", "[click](ftp://example.org/x)"],
    ["a relative link", "[click](docs/readme.md)"],
    ["a fragment", "[click](#top)"],
    ["a reference link", "[click][r]\n\n[r]: javascript:alert(1)"],
  ]) {
    it(`shows only the text of a link with ${name}`, () => {
      expect(renderMarkdown(source, ALLOWED)).to.equal("<p>click</p>\n");
    });
  }

  it("shows images as their alt text, also inside links", () => {
    expect(
      renderMarkdown(
        "[![alt *text*](https://example.org/i.png)](https://example.org)",
        ALLOWED
      )
    ).to.equal(
      '<p><a href="https://example.org" target="_blank" rel="noopener noreferrer">alt text</a></p>\n'
    );
    expect(
      renderMarkdown('![<img src=x onerror="x">](x.png)', ALLOWED)
    ).to.equal("<p>&lt;img src=x onerror=&quot;x&quot;&gt;</p>\n");
  });

  it("renders autolinks and extended autolinks", () => {
    const out = renderMarkdown(
      "<https://example.org/a> and https://example.org/b and www.example.org",
      ALLOWED
    );
    expect(out).to.contain('href="https://example.org/a"');
    expect(out).to.contain('href="https://example.org/b"');
    expect(out).to.not.contain('href="http://www.example.org"');
    expect(out).to.contain("www.example.org");
  });

  it("links www. autolinks if http is allowed", () => {
    expect(
      renderMarkdown("see www.example.org", [...ALLOWED, "http"])
    ).to.contain('href="http://www.example.org"');
  });

  it("doesn't link host names without www.", () => {
    expect(renderMarkdown("see example.org", [...ALLOWED, "http"])).to.equal(
      "<p>see example.org</p>\n"
    );
  });

  it("renders GFM tables and strikethrough", () => {
    const out = renderMarkdown(
      "| a | b |\n|---|---|\n| 1 | 2 |\n\n~~old~~",
      ALLOWED
    );
    expect(out).to.contain("<table>");
    expect(out).to.contain("<s>old</s>");
  });

  it("doesn't render task lists or footnotes", () => {
    const out = renderMarkdown("- [ ] task\n\nx[^1]\n\n[^1]: note", ALLOWED);
    expect(out).to.not.contain("<input");
    expect(out).to.contain("[ ] task");
    expect(out).to.not.contain("footnote");
  });
});

describe("descriptionTemplate", () => {
  afterEach(() => setDescriptionFormat("plain"));

  const render = async (schema: Record<string, unknown>) =>
    fixture<HTMLDivElement>(
      html`<div>${descriptionTemplate(schema, ALLOWED)}</div>`
    );

  it("shows nothing without a description", async () => {
    const element = await render({});
    expect(element.textContent?.trim()).to.equal("");
  });

  it("shows descriptions as plain text by default", async () => {
    expect(getDescriptionFormat()).to.equal("plain");
    const element = await render({
      description: EXAMPLE,
      "x-ga4gh-description-format": "markdown",
    });
    expect(element.querySelector("a, b, img, strong")).to.equal(null);
    expect(element.textContent).to.contain("**FASTQ**");
    expect(element.textContent).to.contain('<b onclick="alert(1)">');
  });

  it("renders Markdown descriptions once switched on", async () => {
    setDescriptionFormat("markdown" as DescriptionFormat);
    const element = await render({
      description: EXAMPLE,
      "x-ga4gh-description-format": "markdown",
    });
    expect(element.querySelector("strong")?.textContent).to.equal("FASTQ");
    expect(element.querySelector("a")?.getAttribute("href")).to.equal(
      "https://en.wikipedia.org/wiki/FASTQ_format"
    );
    expect(element.querySelector("img, b")).to.equal(null);
  });

  it("keeps descriptions of other formats as plain text", async () => {
    setDescriptionFormat("markdown");
    const element = await render({ description: "**not** markdown" });
    expect(element.querySelector("strong")).to.equal(null);
    expect(element.textContent).to.contain("**not** markdown");
  });
});
