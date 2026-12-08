/* eslint-disable import/no-extraneous-dependencies */
/* eslint-disable no-script-url -- tests that script URLs are refused */
import { expect } from "@open-wc/testing";
import {
  HTML_OUTPUT_MAX_PASSES,
  checkOutputUri,
  delimiterFor,
  downloadLinkOf,
  htmlSrcdoc,
  isHttpUrl,
  outputEntries,
  parseDelimited,
  readLimitedText,
  validityText,
  viewerOf,
} from "../utils.js";

const entriesOf = (schema: unknown, value: unknown) =>
  outputEntries(schema, value).entries;

const fileRef = (extra: Record<string, unknown> = {}) => ({
  type: "string",
  "x-ga4gh-file": { kind: "file" },
  ...extra,
});

describe("checkOutputUri", () => {
  const allowed = ["drs", "https", "s3"];

  it("accepts URIs with an allowed scheme, in any case", () => {
    expect(checkOutputUri("https://example.org/a.tsv", allowed)).to.equal(null);
    expect(checkOutputUri("S3://bucket/a.tsv", allowed)).to.equal(null);
    expect(checkOutputUri("drs://dg.4503:6ca5c2a8", allowed)).to.equal(null);
  });

  it("rejects schemes that aren't on the allow-list", () => {
    expect(checkOutputUri("http://example.org/a", allowed)).to.be.a("string");
    expect(checkOutputUri("gs://bucket/a", allowed)).to.be.a("string");
  });

  it("rejects schemes that run code or refer to local data, even if allowed", () => {
    const all = [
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
    expect(checkOutputUri("javascript:alert(1)", all)).to.be.a("string");
    expect(checkOutputUri("JavaScript:alert(1)", all)).to.be.a("string");
    expect(checkOutputUri("data:text/html,<b>x</b>", all)).to.be.a("string");
    expect(checkOutputUri("file:///etc/passwd", all)).to.be.a("string");
    expect(checkOutputUri("blob:https://a/b", all)).to.be.a("string");
  });

  it("rejects paths, whitespace, control characters and non-strings", () => {
    expect(checkOutputUri("out/a.tsv", allowed)).to.be.a("string");
    expect(checkOutputUri("/data/a.tsv", allowed)).to.be.a("string");
    expect(checkOutputUri(" https://example.org/a", allowed)).to.be.a("string");
    expect(checkOutputUri("https://example.org/a\n", allowed)).to.be.a(
      "string"
    );
    expect(checkOutputUri("https://exa\u0000mple.org/a", allowed)).to.be.a(
      "string"
    );
    expect(checkOutputUri("https://exa\u007Fmple.org/a", allowed)).to.be.a(
      "string"
    );
    expect(checkOutputUri(42, allowed)).to.be.a("string");
  });

  it("narrows the allow-list by the schemes of the file reference", () => {
    expect(checkOutputUri("s3://bucket/a", allowed, ["drs"])).to.be.a("string");
    expect(checkOutputUri("drs://x/1", allowed, ["DRS"])).to.equal(null);
    // The file reference never extends the allow-list
    expect(checkOutputUri("gs://bucket/a", allowed, ["gs"])).to.be.a("string");
  });
});

describe("isHttpUrl", () => {
  it("accepts http and https URLs, also relative ones", () => {
    expect(isHttpUrl("https://example.org/a")).to.equal(true);
    expect(isHttpUrl("http://localhost:8080/a")).to.equal(true);
    expect(isHttpUrl("/downloads/a.tsv")).to.equal(true);
  });

  it("rejects other schemes and non-strings", () => {
    expect(isHttpUrl("javascript:alert(1)")).to.equal(false);
    expect(isHttpUrl("data:text/plain,a")).to.equal(false);
    expect(isHttpUrl("blob:https://example.org/1")).to.equal(false);
    expect(isHttpUrl(undefined)).to.equal(false);
  });
});

describe("viewerOf", () => {
  it("returns the viewers of the vocabulary for files", () => {
    expect(viewerOf(fileRef({ "x-ga4gh-ui-widget": "table-viewer" }))).to.equal(
      "table-viewer"
    );
    expect(viewerOf(fileRef({ "x-ga4gh-ui-widget": "html-viewer" }))).to.equal(
      "html-viewer"
    );
  });

  it("returns null for other, unknown and custom viewers", () => {
    expect(viewerOf(fileRef())).to.equal(null);
    expect(viewerOf(fileRef({ "x-ga4gh-ui-widget": "pdf-viewer" }))).to.equal(
      null
    );
    expect(viewerOf(fileRef({ "x-ga4gh-ui-widget": "custom:igv" }))).to.equal(
      null
    );
  });

  it("returns null for directories", () => {
    expect(
      viewerOf({
        type: "string",
        "x-ga4gh-file": { kind: "directory" },
        "x-ga4gh-ui-widget": "html-viewer",
      })
    ).to.equal(null);
  });
});

describe("outputEntries", () => {
  it("returns one entry for a file", () => {
    const schema = fileRef();
    expect(entriesOf(schema, "s3://b/a.html")).to.deep.equal([
      { type: "file", uri: "s3://b/a.html", schema },
    ]);
  });

  it("returns one entry per file of a list, labelled by file name", () => {
    const items = fileRef();
    const entries = entriesOf({ type: "array", items }, [
      "s3://b/x/s1.bam",
      "s3://b/x/s%202.bam",
    ]);
    expect(entries).to.deep.equal([
      { type: "file", label: "s1.bam", uri: "s3://b/x/s1.bam", schema: items },
      {
        type: "file",
        label: "s 2.bam",
        uri: "s3://b/x/s%202.bam",
        schema: items,
      },
    ]);
  });

  it("returns one entry per file keyed by name, labelled by key", () => {
    const additionalProperties = fileRef();
    const entries = entriesOf(
      { type: "object", additionalProperties },
      {
        s1: "s3://b/s1.tsv",
        s2: "s3://b/s2.tsv",
      }
    );
    expect(entries.map((e) => e.type === "file" && e.label)).to.deep.equal([
      "s1",
      "s2",
    ]);
  });

  it("gives at most `limit` entries and counts all", () => {
    const items = fileRef();
    const list = outputEntries(
      { type: "array", items },
      ["a:1", "a:2", "a:3"],
      2
    );
    expect(list.entries.length).to.equal(2);
    expect(list.total).to.equal(3);
    const keyed = outputEntries(
      { type: "object", additionalProperties: items },
      { x: "a:1", y: "a:2", z: "a:3" },
      1
    );
    expect(keyed.entries).to.deep.equal([
      { type: "file", label: "x", uri: "a:1", schema: items },
    ]);
    expect(keyed.total).to.equal(3);
  });

  it("returns values that aren't files as values", () => {
    expect(entriesOf({ type: "integer" }, 2)).to.deep.equal([
      { type: "value", value: 2 },
    ]);
    // A file reference whose value isn't a string
    expect(entriesOf(fileRef(), 3)).to.deep.equal([
      { type: "value", value: 3 },
    ]);
    expect(entriesOf(undefined, "s3://b/a")).to.deep.equal([
      { type: "value", value: "s3://b/a" },
    ]);
  });
});

describe("delimiterFor", () => {
  it("uses the media type first", () => {
    expect(
      delimiterFor("text/tab-separated-values", "s3://b/a.csv", "")
    ).to.equal("\t");
    expect(delimiterFor("text/csv", "s3://b/a.tsv", "")).to.equal(",");
  });

  it("then the extension, then the first line", () => {
    expect(delimiterFor(undefined, "s3://b/a.tsv", "a,b")).to.equal("\t");
    expect(delimiterFor(undefined, "s3://b/a.csv?x=1", "a\tb")).to.equal(",");
    expect(delimiterFor(undefined, "s3://b/a", "a\tb\n")).to.equal("\t");
    expect(delimiterFor(undefined, "s3://b/a", "a,b\n")).to.equal(",");
  });
});

describe("parseDelimited", () => {
  it("splits TSV into a header and rows", () => {
    expect(parseDelimited("a\tb\r\n1\t2\n3\t4\n", "\t", 10, 10)).to.deep.equal({
      header: ["a", "b"],
      rows: [
        ["1", "2"],
        ["3", "4"],
      ],
      more: false,
      moreColumns: false,
    });
  });

  it("parses quoted CSV fields", () => {
    const text = 'name,note\n"Smith, J.","said ""hi""\nthen left"\n';
    expect(parseDelimited(text, ",", 10, 10).rows).to.deep.equal([
      ["Smith, J.", 'said "hi"\nthen left'],
    ]);
  });

  it("stops at the row limit and says that there are more", () => {
    const text = "h\n1\n2\n3\n4\n";
    expect(parseDelimited(text, ",", 2, 10)).to.deep.equal({
      header: ["h"],
      rows: [["1"], ["2"]],
      more: true,
      moreColumns: false,
    });
  });

  ["\t", ","].forEach((delimiter) => {
    it(`cuts rows at the column limit (${JSON.stringify(delimiter)})`, () => {
      const line = (n: number) =>
        Array.from({ length: n }, (_, i) => `c${i}`).join(delimiter);
      const text = `${line(5)}\n${line(3)}\n${line(100000)}\n`;
      expect(
        parseDelimited(text, delimiter as "\t" | ",", 10, 3)
      ).to.deep.equal({
        header: ["c0", "c1", "c2"],
        rows: [
          ["c0", "c1", "c2"],
          ["c0", "c1", "c2"],
        ],
        more: false,
        moreColumns: true,
      });
    });
  });

  it("skips blank lines, but not a quoted empty CSV field", () => {
    expect(parseDelimited('h\n\n""\n\r\nx\n', ",", 10, 10).rows).to.deep.equal([
      [""],
      ["x"],
    ]);
    expect(parseDelimited("h\n\n\r\nx\n", "\t", 10, 10).rows).to.deep.equal([
      ["x"],
    ]);
  });

  it("returns an empty table for empty text", () => {
    expect(parseDelimited("", ",", 10, 10)).to.deep.equal({
      header: [],
      rows: [],
      more: false,
      moreColumns: false,
    });
  });
});

describe("readLimitedText", () => {
  it("reads the whole text below the limit", async () => {
    const result = await readLimitedText(new Response("héllo"), 100);
    expect(result).to.deep.equal({ text: "héllo", truncated: false });
  });

  it("stops at the limit and says so", async () => {
    const result = await readLimitedText(new Response("abcdefghij"), 4);
    expect(result).to.deep.equal({ text: "abcd", truncated: true });
  });
});

describe("htmlSrcdoc", () => {
  it("puts a Content Security Policy before the markup", () => {
    const doc = htmlSrcdoc("<!DOCTYPE html><html><head></head><p>x</p>");
    const csp = doc.indexOf('http-equiv="Content-Security-Policy"');
    expect(csp).to.be.greaterThan(-1);
    expect(csp).to.be.lessThan(doc.indexOf("<html>"));
    expect(doc).to.contain("default-src 'none'");
  });

  it("applies the policy in a parsed document", () => {
    const parsed = new DOMParser().parseFromString(
      htmlSrcdoc("<html><head><title>t</title></head><body>b</body></html>"),
      "text/html"
    );
    const meta = parsed.head.firstElementChild;
    expect(meta?.getAttribute("http-equiv")).to.equal(
      "Content-Security-Policy"
    );
  });

  it("keeps links from loading other pages into the frame", () => {
    const parsed = new DOMParser().parseFromString(
      htmlSrcdoc('<base target="_self"><a href="https://a.example/">a</a>'),
      "text/html"
    );
    // The first base element wins
    expect(parsed.querySelector("base")?.getAttribute("target")).to.equal(
      "_blank"
    );
    expect(
      parsed.querySelector('meta[name="referrer"]')?.getAttribute("content")
    ).to.equal("no-referrer");
  });

  it("removes what would override that from the markup", () => {
    const parsed = new DOMParser().parseFromString(
      htmlSrcdoc(
        '<meta name="referrer" content="unsafe-url">' +
          '<meta http-equiv="refresh" content="0;url=https://a.example/">' +
          '<a href="https://a.example/" target="_self">a</a>' +
          '<a href="https://a.example/" referrerpolicy="unsafe-url">b</a>' +
          '<svg><a href="https://a.example/" target="_self"><text>c</text></a></svg>'
      ),
      "text/html"
    );
    expect(parsed.querySelectorAll("base").length).to.equal(1);
    expect(parsed.querySelectorAll("meta[name]").length).to.equal(1);
    expect(parsed.querySelectorAll("meta[http-equiv]").length).to.equal(1);
    expect(parsed.querySelectorAll("[target]").length).to.equal(1);
    expect(parsed.querySelectorAll("[referrerpolicy]").length).to.equal(0);
    expect(parsed.querySelectorAll("a").length).to.equal(3);
  });

  it("removes link elements, which can contact hosts without a request", () => {
    const srcdoc = htmlSrcdoc(
      '<html><head><link rel="preconnect" href="https://a.example/">' +
        '<link rel="DNS-Prefetch" href="//b.example">' +
        '<link rel="prefetch" href="https://c.example/x">' +
        '<link rel="prerender" href="https://d.example/">' +
        '<link rel="preload" as="image" href="https://e.example/i.png">' +
        '<link rel="stylesheet" href="https://f.example/s.css">' +
        '<link rel="icon preconnect" href="https://g.example/">' +
        "</head><body><p>x</p>" +
        '<link rel="preconnect" href="https://h.example/">' +
        '<svg><link rel="preconnect" href="https://i.example/"/></svg>' +
        "</body></html>"
    );
    expect(srcdoc).not.to.match(/\.example/);
    const parsed = new DOMParser().parseFromString(srcdoc, "text/html");
    expect(parsed.querySelectorAll("link").length).to.equal(0);
    expect(parsed.querySelector("p")?.textContent).to.equal("x");
  });

  it("removes content that isn't cleaned: templates and nested frames", () => {
    const parsed = new DOMParser().parseFromString(
      htmlSrcdoc(
        '<div><template shadowrootmode="open">' +
          '<link rel="preconnect" href="https://a.example/">' +
          '<a target="_self" href="https://a.example/x">a</a></template></div>' +
          '<iframe srcdoc="&lt;link rel=preconnect href=https://b.example/&gt;"></iframe>' +
          '<object data="https://c.example/"></object>' +
          '<embed src="https://d.example/"><p>x</p>'
      ),
      "text/html"
    );
    expect(
      parsed.querySelectorAll("template, iframe, object, embed").length
    ).to.equal(0);
    expect(parsed.documentElement.outerHTML).not.to.match(/\.example/);
    expect(parsed.querySelector("p")?.textContent).to.equal("x");
  });

  // Nested forms with MathML parse differently when serialized and parsed
  // again, as the HTML spec says (the form element pointer): each nesting
  // changes the markup once more. Engines that follow the spec all do so.
  const NESTED_FORM = "<form><math><mtext></form><form><mglyph><style></math>";
  const notice = "This HTML can't be shown safely. Download it instead.";

  it("removes link elements that only parsing the result again makes", () => {
    // The style's text becomes a link element when parsed again
    const markup = `${NESTED_FORM}<link rel="preconnect" href="https://a.example/"><p>x</p>`;
    const once = new DOMParser().parseFromString(markup, "text/html");
    once.querySelectorAll("link").forEach((element) => element.remove());
    const reparsed = new DOMParser().parseFromString(
      once.documentElement.outerHTML,
      "text/html"
    );
    expect(
      reparsed.querySelectorAll("link").length,
      "precondition: this browser mutates nested forms"
    ).to.equal(1);

    const parsed = new DOMParser().parseFromString(
      htmlSrcdoc(markup),
      "text/html"
    );
    expect(parsed.querySelectorAll("link").length).to.equal(0);
    // The rest is shown, not the notice
    expect(parsed.querySelector("p")?.textContent).to.equal("x");
    expect(parsed.body.textContent).not.to.contain(notice);
  });

  const nestedForms = (count: number) =>
    `${NESTED_FORM.repeat(
      count
    )}<link rel="preconnect" href="https://a.example/"><p>x</p>`;

  it("shows markup that stops changing within the passes", () => {
    const parsed = new DOMParser().parseFromString(
      htmlSrcdoc(nestedForms(HTML_OUTPUT_MAX_PASSES - 1)),
      "text/html"
    );
    expect(parsed.querySelectorAll("link").length).to.equal(0);
    expect(parsed.querySelector("p")?.textContent).to.equal("x");
    expect(parsed.body.textContent).not.to.contain(notice);
  });

  it("doesn't show markup that keeps changing when parsed again", () => {
    const parsed = new DOMParser().parseFromString(
      htmlSrcdoc(nestedForms(HTML_OUTPUT_MAX_PASSES + 1)),
      "text/html"
    );
    expect(parsed.querySelectorAll("link, form, math").length).to.equal(0);
    expect(parsed.body.textContent).to.equal(notice);
  });
});

describe("downloadLinkOf", () => {
  it("takes a URL as a string, without expiry", () => {
    expect(downloadLinkOf("https://a.example/f")).to.deep.equal({
      url: "https://a.example/f",
    });
  });

  it("takes a URL with an expiry as a Date or a timestamp", () => {
    const at = new Date("2026-12-08T13:15:00Z");
    expect(
      downloadLinkOf({ url: "https://a.example/f", expiresAt: at })
    ).to.deep.equal({ url: "https://a.example/f", expiresAt: at });
    expect(
      downloadLinkOf({
        url: "https://a.example/f",
        expiresAt: "2026-12-08T13:15:00Z",
      })
    ).to.deep.equal({ url: "https://a.example/f", expiresAt: at });
  });

  it("makes a relative URL absolute", () => {
    expect(downloadLinkOf("/dl?u=1").url).to.equal(
      new URL("/dl?u=1", document.baseURI).href
    );
  });

  it("ignores an expiry that isn't a date", () => {
    expect(
      downloadLinkOf({ url: "https://a.example/f", expiresAt: "soon" })
    ).to.deep.equal({ url: "https://a.example/f" });
    expect(
      downloadLinkOf({ url: "https://a.example/f", expiresAt: 5 })
    ).to.deep.equal({ url: "https://a.example/f" });
  });

  it("refuses what isn't an http or https URL", () => {
    for (const result of [
      "javascript:alert(1)",
      { url: "javascript:alert(1)" },
      { href: "https://a.example/f" },
      null,
      undefined,
    ]) {
      expect(() => downloadLinkOf(result)).to.throw(
        "the provider returned no http or https URL"
      );
    }
  });
});

describe("validityText", () => {
  const now = new Date("2026-12-08T13:00:00Z");
  const after = (ms: number) => new Date(now.getTime() + ms);
  const MINUTE = 60 * 1000;
  const until = (date: Date) =>
    date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const check = (ms: number, text: string) => {
    const at = after(ms);
    expect(validityText(at, now)).to.equal(`${text}, until ${until(at)}`);
  };

  it("says how long a link is valid, rounded down", () => {
    check(15 * MINUTE, "valid for 15 minutes");
    check(14.9 * MINUTE, "valid for 14 minutes");
    check(MINUTE, "valid for 1 minute");
    check(59 * 1000, "valid for less than a minute");
    check(60 * MINUTE, "valid for 1 hour");
    check(179 * MINUTE, "valid for 2 hours");
    check(47 * 60 * MINUTE, "valid for 47 hours");
  });

  it("gives a date for links valid for two days or more", () => {
    for (const at of [after(48 * 60 * MINUTE), after(3 * 24 * 60 * MINUTE)]) {
      expect(validityText(at, now)).to.equal(
        `valid until ${at.toLocaleString()}`
      );
    }
  });

  it("says when a link has expired", () => {
    expect(validityText(now, now)).to.equal("expired already");
  });

  it("says so if the provider doesn't tell", () => {
    expect(validityText(undefined, now)).to.equal(
      "valid for a limited time (the provider doesn't say how long)"
    );
  });
});
