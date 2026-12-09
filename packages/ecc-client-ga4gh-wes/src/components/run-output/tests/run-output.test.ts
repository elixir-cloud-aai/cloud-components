/* eslint-disable import/no-extraneous-dependencies */
/* eslint-disable no-script-url -- tests that script URLs are refused */
import { expect, fixture, html, waitUntil } from "@open-wc/testing";
import sinon from "sinon";
import { defineRunOutput } from "../index.js";
import { ECCClientGa4ghWesRunOutput } from "../run-output.js";
import type { WesOutputProvider } from "../../../providers/index.js";
import { setDescriptionFormat } from "../../../io-schema/descriptions.js";

const REPORT = "s3://bucket/run/report.html";
const COUNTS = "s3://bucket/run/read_counts.tsv";
const BAM = "s3://bucket/run/filtered.bam";
const SCHEMES = ["drs", "https", "s3"];

/** A response that never arrives. */
const NEVER = new Promise<Response>(() => {
  // Never settles
});

const fileRef = (extra: Record<string, unknown> = {}) => ({
  type: "string",
  "x-ga4gh-file": { kind: "file" },
  ...extra,
});

const tableSchema = fileRef({
  title: "Read counts",
  "x-ga4gh-file": { kind: "file", mediaType: "text/tab-separated-values" },
  "x-ga4gh-ui-widget": "table-viewer",
});

const htmlSchema = fileRef({
  title: "Report",
  "x-ga4gh-file": { kind: "file", mediaType: "text/html" },
  "x-ga4gh-ui-widget": "html-viewer",
});

/** A provider that serves the given files and downloads by `/dl?`. */
const stubProvider = (files: Record<string, string> = {}) =>
  ({
    fetchOutput: sinon.stub().callsFake(async (uri: string) => {
      if (!(uri in files)) throw new Error(`not found: ${uri}`);
      return new Response(files[uri]);
    }),
    getDownloadUrl: sinon
      .stub()
      .callsFake(
        async (uri: string) =>
          `https://proxy.example.org/dl?u=${encodeURIComponent(uri)}`
      ),
  } satisfies WesOutputProvider);

const render = async (
  schema: unknown,
  value: unknown,
  provider?: WesOutputProvider,
  options: {
    maxRows?: number;
    maxColumns?: number;
    maxFiles?: number;
    maxBytes?: number;
    schemes?: string[];
  } = {}
) => {
  ECCClientGa4ghWesRunOutput.maxColumns = options.maxColumns ?? 100;
  ECCClientGa4ghWesRunOutput.maxFiles = options.maxFiles ?? 50;
  ECCClientGa4ghWesRunOutput.maxBytes = options.maxBytes ?? 1024 * 1024;
  return fixture<ECCClientGa4ghWesRunOutput>(html`<ecc-client-ga4gh-wes-run-output
    name="out"
    .schema=${schema}
    .value=${value}
    .provider=${provider}
    .allowedSchemes=${options.schemes ?? SCHEMES}
    .maxRows=${options.maxRows ?? 1000}
  ></ecc-client-ga4gh-wes-run-output>`);
};

const root = (el: ECCClientGa4ghWesRunOutput) => el.shadowRoot as ShadowRoot;

/** Waits until no entry of the element is loading. */
const settled = async (el: ECCClientGa4ghWesRunOutput) => {
  await waitUntil(() => !root(el).querySelector("[data-loading]"));
  await el.updateComplete;
};

const downloadButtons = (el: ECCClientGa4ghWesRunOutput) =>
  root(el).querySelectorAll("[data-download]");

describe("defineRunOutput", () => {
  afterEach(() => {
    sinon.restore();
  });

  it("doesn't define the element again", () => {
    // As when a second copy of the module runs: the element exists already
    const define = sinon.spy(window.customElements, "define");
    expect(() => defineRunOutput()).to.not.throw();
    expect(define.called).to.equal(false);
    expect(customElements.get("ecc-client-ga4gh-wes-run-output")).to.equal(
      ECCClientGa4ghWesRunOutput
    );
  });
});

describe("ecc-client-ga4gh-wes-run-output", () => {
  afterEach(() => {
    sinon.restore();
    ECCClientGa4ghWesRunOutput.maxColumns = 100;
    ECCClientGa4ghWesRunOutput.maxFiles = 50;
    ECCClientGa4ghWesRunOutput.maxBytes = 5 * 1024 * 1024;
  });

  it("shows the title and description as text", async () => {
    const el = await render(
      {
        type: "integer",
        title: "<b>Samples</b>",
        description: "<img src=x onerror=alert(1)> passing *QC*",
      },
      2
    );
    expect(root(el).querySelector("b, img")).to.equal(null);
    expect(root(el).textContent).to.contain("<b>Samples</b>");
    expect(root(el).textContent).to.contain("<img src=x onerror=alert(1)>");
    expect(root(el).textContent).to.contain("2");
  });

  it("shows Markdown descriptions as text by default", async () => {
    const el = await render(
      {
        type: "integer",
        description: "see [docs](https://example.org) *now*",
        "x-ga4gh-description-format": "markdown",
      },
      2
    );
    expect(root(el).querySelector("a, em")).to.equal(null);
    expect(
      root(el).querySelector("[data-description]")?.textContent
    ).to.contain("[docs](https://example.org)");
  });

  it("renders Markdown descriptions once switched on", async () => {
    setDescriptionFormat("markdown");
    try {
      const el = await render(
        {
          type: "integer",
          description:
            "see [docs](https://example.org), [bad](javascript:x) *now*",
          "x-ga4gh-description-format": "markdown",
        },
        2
      );
      const description = root(el).querySelector("[data-description]");
      expect(description?.querySelector("em")?.textContent).to.equal("now");
      const links = description?.querySelectorAll("a") ?? [];
      expect(links).to.have.length(1);
      expect(links[0].getAttribute("href")).to.equal("https://example.org");
      expect(description?.textContent).to.contain("bad");
    } finally {
      setDescriptionFormat("plain");
    }
  });

  it("falls back to the name of the output as its title", async () => {
    const el = await render({ type: "integer" }, 2);
    expect(root(el).querySelector("[data-title]")?.textContent).to.contain(
      "out"
    );
  });

  describe("table-viewer", () => {
    it("shows TSV as a table with escaped cells", async () => {
      const provider = stubProvider({
        [COUNTS]: "reference\tmapped\nchr1\t<img src=x onerror=alert(1)>\n",
      });
      const el = await render(tableSchema, COUNTS, provider);
      await settled(el);

      expect(provider.fetchOutput.firstCall.args[0]).to.equal(COUNTS);
      const heads = root(el).querySelectorAll("th");
      expect(Array.from(heads, (h) => h.textContent?.trim())).to.deep.equal([
        "reference",
        "mapped",
      ]);
      const cells = root(el).querySelectorAll("td");
      expect(cells[1].textContent?.trim()).to.equal(
        "<img src=x onerror=alert(1)>"
      );
      expect(root(el).querySelector("img")).to.equal(null);
    });

    it("shows at most maxRows rows and offers the rest for download", async () => {
      const provider = stubProvider({ [COUNTS]: "h\n1\n2\n3\n4\n" });
      const el = await render(tableSchema, COUNTS, provider, { maxRows: 2 });
      await settled(el);

      const rows = root(el).querySelectorAll("tbody tr");
      expect(rows.length).to.equal(2);
      expect(root(el).textContent).to.contain("first 2 rows");
      expect(downloadButtons(el).length).to.equal(1);
    });

    it("shows a table cut at the byte limit as incomplete", async () => {
      const provider = stubProvider({ [COUNTS]: "h\nfirst\nsecond\n" });
      // "h\nfirst\nsec": the partial last line is dropped
      const el = await render(tableSchema, COUNTS, provider, { maxBytes: 11 });
      await settled(el);

      const rows = root(el).querySelectorAll("tbody tr");
      expect(rows.length).to.equal(1);
      expect(root(el).textContent).to.contain("first row only");
    });
  });

  describe("html-viewer", () => {
    it("shows HTML in a frame with an empty sandbox and a CSP", async () => {
      const markup = "<html><body><script>alert(1)</script>Hi</body></html>";
      const provider = stubProvider({ [REPORT]: markup });
      const el = await render(htmlSchema, REPORT, provider);
      await settled(el);

      const frame = root(el).querySelector("iframe") as HTMLIFrameElement;
      expect(frame).to.be.instanceOf(HTMLIFrameElement);
      expect(frame.hasAttribute("sandbox")).to.equal(true);
      expect(frame.getAttribute("sandbox")).to.equal("");
      expect(frame.sandbox.length).to.equal(0);
      expect(frame.hasAttribute("src")).to.equal(false);
      const srcdoc = frame.getAttribute("srcdoc") as string;
      expect(srcdoc.indexOf("Content-Security-Policy")).to.be.lessThan(
        srcdoc.indexOf("<script>alert(1)</script>Hi")
      );
      expect(srcdoc).to.contain("default-src 'none'");
      expect(frame.title).to.equal("Report");
    });

    it("runs no scripts of the HTML", async () => {
      const messages: unknown[] = [];
      const listener = (event: MessageEvent) => messages.push(event.data);
      window.addEventListener("message", listener);
      try {
        const provider = stubProvider({
          [REPORT]:
            '<script>parent.postMessage("ran", "*")</script>' +
            "<img src=\"x\" onerror=\"parent.postMessage('ran', '*')\">",
        });
        const el = await render(htmlSchema, REPORT, provider);
        await settled(el);
        const frame = root(el).querySelector("iframe") as HTMLIFrameElement;
        await new Promise((resolve) => {
          frame.addEventListener("load", resolve, { once: true });
          setTimeout(resolve, 1000);
        });
        await new Promise((resolve) => {
          setTimeout(resolve, 200);
        });

        expect(messages).to.deep.equal([]);
        // An opaque origin: the page can't reach into the frame either
        expect(frame.contentDocument).to.equal(null);
      } finally {
        window.removeEventListener("message", listener);
      }
    });

    it("offers HTML cut at the byte limit for download only", async () => {
      const provider = stubProvider({ [REPORT]: "<p>a long report</p>" });
      const el = await render(htmlSchema, REPORT, provider, { maxBytes: 4 });
      await settled(el);

      expect(root(el).querySelector("iframe")).to.equal(null);
      expect(root(el).textContent).to.contain("too large");
      expect(downloadButtons(el).length).to.equal(1);
    });

    it("offers directories for download only", async () => {
      const provider = stubProvider();
      const el = await render(
        {
          type: "string",
          "x-ga4gh-file": { kind: "directory" },
          "x-ga4gh-ui-widget": "html-viewer",
        },
        "s3://bucket/run/dir/",
        provider
      );
      await settled(el);

      expect(provider.fetchOutput.callCount).to.equal(0);
      expect(root(el).querySelector("iframe")).to.equal(null);
      expect(downloadButtons(el).length).to.equal(1);
    });
  });

  describe("other outputs", () => {
    [undefined, "pdf-viewer", "custom:igv", 42].forEach((widget) => {
      it(`offers files with viewer ${widget} for download only`, async () => {
        const provider = stubProvider();
        const el = await render(
          fileRef(widget === undefined ? {} : { "x-ga4gh-ui-widget": widget }),
          BAM,
          provider
        );
        await settled(el);

        expect(provider.fetchOutput.callCount).to.equal(0);
        expect(root(el).querySelector("iframe, table")).to.equal(null);
        expect(downloadButtons(el).length).to.equal(1);
        // Never a direct link to the stored file
        expect(root(el).querySelector("a[href]")).to.equal(null);
      });
    });

    it("shows one entry per file of a list", async () => {
      const el = await render(
        { type: "array", items: fileRef() },
        [BAM, "s3://bucket/run/other.bam"],
        stubProvider()
      );
      expect(downloadButtons(el).length).to.equal(2);
      expect(root(el).textContent).to.contain("other.bam");
    });

    it("shows one entry per file keyed by name, with its viewer", async () => {
      const provider = stubProvider({
        "s3://bucket/s1.tsv": "g\tn\nA\t1\n",
        "s3://bucket/s2.tsv": "g\tn\nB\t2\n",
      });
      const el = await render(
        { type: "object", additionalProperties: tableSchema },
        { s1: "s3://bucket/s1.tsv", s2: "s3://bucket/s2.tsv" },
        provider
      );
      await settled(el);

      expect(provider.fetchOutput.callCount).to.equal(2);
      const labels = root(el).querySelectorAll("[data-label]");
      expect(Array.from(labels, (l) => l.textContent?.trim())).to.deep.equal([
        "s1",
        "s2",
      ]);
      expect(root(el).querySelectorAll("table").length).to.equal(2);
    });

    it("shows records as JSON text", async () => {
      const el = await render(
        { type: "object", properties: { a: { type: "string" } } },
        { a: "<i>x</i>" }
      );
      expect(root(el).querySelector("i")).to.equal(null);
      expect(root(el).querySelector("pre")?.textContent).to.contain(
        '"a": "<i>x</i>"'
      );
    });
  });

  describe("fallbacks", () => {
    it("offers a file for download if fetching it fails", async () => {
      const provider = stubProvider();
      const el = await render(tableSchema, COUNTS, provider);
      await settled(el);

      expect(root(el).textContent).to.contain("not found");
      expect(root(el).querySelector("table")).to.equal(null);
      expect(downloadButtons(el).length).to.equal(1);
    });

    it("offers a file for download if the response is an error", async () => {
      const provider = stubProvider();
      provider.fetchOutput.callsFake(
        async () => new Response("<p>denied</p>", { status: 403 })
      );
      const el = await render(htmlSchema, REPORT, provider);
      await settled(el);

      expect(root(el).querySelector("iframe")).to.equal(null);
      expect(root(el).textContent).to.contain("403");
      expect(downloadButtons(el).length).to.equal(1);
    });

    it("shows the URI as text without a provider", async () => {
      const el = await render(htmlSchema, REPORT);
      expect(root(el).querySelector("iframe, a[href]")).to.equal(null);
      expect(downloadButtons(el).length).to.equal(0);
      expect(root(el).textContent).to.contain(REPORT);
      expect(root(el).textContent).to.contain("Download isn't available");
    });
  });

  describe("allow-list", () => {
    [
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "http://example.org/report.html",
      "file:///etc/passwd",
      "report.html",
    ].forEach((uri) => {
      it(`fetches and links nothing for ${uri}`, async () => {
        const provider = stubProvider({ [uri]: "<p>x</p>" });
        const el = await render(htmlSchema, uri, provider, {
          schemes: [...SCHEMES, "javascript", "data", "file"],
        });
        await settled(el);

        expect(provider.fetchOutput.callCount).to.equal(0);
        expect(provider.getDownloadUrl.callCount).to.equal(0);
        expect(root(el).querySelector("iframe, a[href]")).to.equal(null);
        expect(downloadButtons(el).length).to.equal(0);
        expect(root(el).textContent).to.contain("not allowed");
      });
    });

    it("narrows the allow-list by the schemes of the file reference", async () => {
      const provider = stubProvider({ [REPORT]: "<p>x</p>" });
      const el = await render(
        { ...htmlSchema, "x-ga4gh-file": { kind: "file", schemes: ["drs"] } },
        REPORT,
        provider
      );
      await settled(el);

      expect(provider.fetchOutput.callCount).to.equal(0);
      expect(downloadButtons(el).length).to.equal(0);
    });

    it("reads the allow-list from the allowed-schemes attribute", async () => {
      const el = await fixture<ECCClientGa4ghWesRunOutput>(
        html`<ecc-client-ga4gh-wes-run-output
          allowed-schemes="drs, HTTPS s3"
        ></ecc-client-ga4gh-wes-run-output>`
      );
      expect(el.allowedSchemes).to.deep.equal(["drs", "https", "s3"]);
    });

    it("allows only drs and https by default", async () => {
      const el = await fixture<ECCClientGa4ghWesRunOutput>(
        html`<ecc-client-ga4gh-wes-run-output></ecc-client-ga4gh-wes-run-output>`
      );
      expect(el.allowedSchemes).to.deep.equal(["drs", "https"]);
    });
  });

  describe("download", () => {
    let clicked: string[];

    beforeEach(() => {
      clicked = [];
      sinon
        .stub(HTMLAnchorElement.prototype, "click")
        .callsFake(function record(this: HTMLAnchorElement) {
          clicked.push(this.href);
          expect(this.hasAttribute("download")).to.equal(true);
          expect(this.rel).to.contain("noopener");
        });
    });

    it("downloads by the URL that the provider returns", async () => {
      const provider = stubProvider();
      const el = await render(fileRef(), BAM, provider);
      (downloadButtons(el)[0] as HTMLElement).click();
      await waitUntil(() => clicked.length === 1);

      expect(provider.getDownloadUrl.firstCall.args[0]).to.equal(BAM);
      expect(clicked[0]).to.equal(
        `https://proxy.example.org/dl?u=${encodeURIComponent(BAM)}`
      );
    });

    it("refuses download URLs that aren't http or https", async () => {
      const provider = stubProvider();
      provider.getDownloadUrl.callsFake(async () => "javascript:alert(1)");
      const el = await render(fileRef(), BAM, provider);
      (downloadButtons(el)[0] as HTMLElement).click();
      await waitUntil(() => root(el).textContent?.includes("Download failed"));

      expect(clicked).to.deep.equal([]);
    });

    it("says why a download URL couldn't be got", async () => {
      const provider = stubProvider();
      provider.getDownloadUrl.rejects(new Error("expired token"));
      const el = await render(fileRef(), BAM, provider);
      (downloadButtons(el)[0] as HTMLElement).click();
      await waitUntil(() => root(el).textContent?.includes("expired token"));

      expect(root(el).textContent).to.contain("Download failed");
      expect(clicked).to.deep.equal([]);
    });

    it("drops a download of an output that changed meanwhile", async () => {
      let release: (url: string) => void = () => undefined;
      const provider = stubProvider();
      provider.getDownloadUrl.callsFake(
        () =>
          new Promise<string>((resolve) => {
            release = resolve;
          })
      );
      const el = await render(fileRef(), BAM, provider);
      (downloadButtons(el)[0] as HTMLElement).click();
      el.value = "s3://bucket/run/other.bam";
      await el.updateComplete;
      release("https://proxy.example.org/dl?old");
      await new Promise((resolve) => {
        setTimeout(resolve, 50);
      });

      expect(clicked).to.deep.equal([]);
    });
  });

  describe("copy", () => {
    let copied: string[];

    beforeEach(() => {
      copied = [];
      // Clipboard items of text, as browsers that take promises write them
      sinon
        .stub(navigator.clipboard, "write")
        .callsFake(async (items: ClipboardItems) => {
          const blob = await items[0].getType("text/plain");
          copied.push(await blob.text());
        });
      sinon
        .stub(navigator.clipboard, "writeText")
        .callsFake(async (text: string) => {
          copied.push(text);
        });
    });

    const q = (el: ECCClientGa4ghWesRunOutput, selector: string) =>
      root(el).querySelector(selector) as HTMLElement | null;

    const openMenu = async (el: ECCClientGa4ghWesRunOutput) => {
      q(el, "[data-copy]")?.click();
      await el.updateComplete;
    };

    it("copies the URI at once without a provider", async () => {
      const el = await render(fileRef(), BAM);
      const button = q(el, "[data-copy]");
      expect(button?.getAttribute("aria-label")).to.equal(
        "Copy the URI of filtered.bam"
      );
      expect(button?.hasAttribute("aria-expanded")).to.equal(false);
      button?.click();
      await waitUntil(() => copied.length === 1);

      expect(copied).to.deep.equal([BAM]);
      expect(q(el, "[data-copy-link]")).to.equal(null);
    });

    it("copies the URI at once if the file can't be downloaded", async () => {
      const provider = stubProvider();
      const el = await render(fileRef(), BAM, provider, { schemes: ["drs"] });
      await settled(el);
      q(el, "[data-copy]")?.click();
      await waitUntil(() => copied.length === 1);

      expect(copied).to.deep.equal([BAM]);
      expect(q(el, "[data-copy-link]")).to.equal(null);
      expect(provider.getDownloadUrl.callCount).to.equal(0);
    });

    it("offers the URI and a download link with a provider", async () => {
      const el = await render(fileRef(), BAM, stubProvider());
      expect(q(el, "[data-copy]")?.getAttribute("aria-expanded")).to.equal(
        "false"
      );
      expect(q(el, "[data-copy-menu]")).to.equal(null);
      await openMenu(el);

      expect(q(el, "[data-copy]")?.getAttribute("aria-expanded")).to.equal(
        "true"
      );
      expect(q(el, "[data-copy-uri]")?.textContent).to.contain("Copy URI");
      expect(q(el, "[data-copy-link]")?.textContent).to.contain(
        "Copy download link"
      );
      expect(q(el, "[data-copy-menu]")?.textContent).to.contain(
        "Opens in a browser without a login"
      );

      q(el, "[data-copy-uri]")?.click();
      await waitUntil(() => copied.length === 1);
      expect(copied).to.deep.equal([BAM]);
    });

    it("copies the download link and says how long it is valid", async () => {
      const provider = stubProvider();
      provider.getDownloadUrl.callsFake(async () => ({
        url: "https://storage.example.org/signed",
        expiresAt: new Date(Date.now() + 15.5 * 60 * 1000),
      }));
      const el = await render(fileRef(), BAM, provider);
      await openMenu(el);
      q(el, "[data-copy-link]")?.click();
      await waitUntil(() => q(el, "[data-copy-link-status]"));

      expect(provider.getDownloadUrl.firstCall.args[0]).to.equal(BAM);
      expect(copied).to.deep.equal(["https://storage.example.org/signed"]);
      expect(q(el, "[data-copy-link-status]")?.textContent).to.contain(
        "Copied, valid for 15 minutes"
      );
    });

    it("says so if the provider doesn't tell how long", async () => {
      const el = await render(fileRef(), BAM, stubProvider());
      await openMenu(el);
      q(el, "[data-copy-link]")?.click();
      await waitUntil(() => q(el, "[data-copy-link-status]"));

      expect(copied).to.deep.equal([
        `https://proxy.example.org/dl?u=${encodeURIComponent(BAM)}`,
      ]);
      expect(q(el, "[data-copy-link-status]")?.textContent).to.contain(
        "expiry unknown"
      );
    });

    it("copies by text where clipboard items fail", async () => {
      (navigator.clipboard.write as sinon.SinonStub).rejects(
        new DOMException("not allowed", "NotAllowedError")
      );
      const el = await render(fileRef(), BAM, stubProvider());
      await openMenu(el);
      q(el, "[data-copy-link]")?.click();
      await waitUntil(() => q(el, "[data-copy-link-status]"));

      expect(copied).to.deep.equal([
        `https://proxy.example.org/dl?u=${encodeURIComponent(BAM)}`,
      ]);
    });

    it("copies nothing that isn't an http or https URL", async () => {
      const provider = stubProvider();
      provider.getDownloadUrl.callsFake(async () => "javascript:alert(1)");
      const el = await render(fileRef(), BAM, provider);
      await openMenu(el);
      q(el, "[data-copy-link]")?.click();
      await waitUntil(() => q(el, "[data-copy-link-error]"));

      expect(copied).to.deep.equal([]);
      expect(q(el, "[data-copy-link-error]")?.textContent).to.contain(
        "no http or https URL"
      );
    });

    it("closes the menu on Escape and focuses Copy", async () => {
      const el = await render(fileRef(), BAM, stubProvider());
      await openMenu(el);
      const outside = sinon.spy();
      el.addEventListener("keydown", outside);
      q(el, "[data-copy-uri]")?.focus();
      const escape = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
        composed: true,
      });
      q(el, "[data-copy-menu]")?.dispatchEvent(escape);
      await waitUntil(() => root(el).activeElement === q(el, "[data-copy]"));

      expect(q(el, "[data-copy-menu]")).to.equal(null);
      expect(q(el, "[data-copy]")?.getAttribute("aria-expanded")).to.equal(
        "false"
      );
      // Escape stays with the menu (e.g. a dialog around it stays open)
      expect(outside.callCount).to.equal(0);
      expect(escape.defaultPrevented).to.equal(true);
    });

    it("closes the menu with Copy and keeps the result", async () => {
      const el = await render(fileRef(), BAM, stubProvider());
      await openMenu(el);
      q(el, "[data-copy-link]")?.click();
      await waitUntil(() => q(el, "[data-copy-link-status]"));
      await openMenu(el);
      expect(q(el, "[data-copy-menu]")).to.equal(null);
      await openMenu(el);

      expect(q(el, "[data-copy-link-status]")).not.to.equal(null);
    });

    it("copies a relative download URL as an absolute one", async () => {
      const provider = stubProvider();
      provider.getDownloadUrl.callsFake(async () => "/dl?u=1");
      const el = await render(fileRef(), BAM, provider);
      await openMenu(el);
      q(el, "[data-copy-link]")?.click();
      await waitUntil(() => copied.length === 1);

      expect(copied).to.deep.equal([new URL("/dl?u=1", document.baseURI).href]);
    });

    it("copies no link that has expired already", async () => {
      const provider = stubProvider();
      provider.getDownloadUrl.callsFake(async () => ({
        url: "https://storage.example.org/signed",
        expiresAt: new Date(Date.now() - 1000),
      }));
      const el = await render(fileRef(), BAM, provider);
      await openMenu(el);
      q(el, "[data-copy-link]")?.click();
      await waitUntil(() => q(el, "[data-copy-link-error]"));

      expect(copied).to.deep.equal([]);
      expect(q(el, "[data-copy-link-error]")?.textContent).to.contain(
        "expired already"
      );
    });

    it("says why a download link couldn't be had", async () => {
      const provider = stubProvider();
      provider.getDownloadUrl.rejects(new Error("expired token"));
      const el = await render(fileRef(), BAM, provider);
      await openMenu(el);
      q(el, "[data-copy-link]")?.click();
      await waitUntil(() => q(el, "[data-copy-link-error]"));

      expect(copied).to.deep.equal([]);
      expect(q(el, "[data-copy-link-error]")?.textContent).to.contain(
        "expired token"
      );
    });

    it("keeps only the link of the latest click", async () => {
      const releases: ((url: string) => void)[] = [];
      const provider = stubProvider();
      provider.getDownloadUrl.callsFake(
        () =>
          new Promise<string>((resolve) => {
            releases.push(resolve);
          })
      );
      const el = await render(fileRef(), BAM, provider);
      await openMenu(el);
      q(el, "[data-copy-link]")?.click();
      q(el, "[data-copy-link]")?.click();
      await waitUntil(() => releases.length === 2);
      releases[1]("https://storage.example.org/second");
      await waitUntil(() => q(el, "[data-copy-link-status]"));
      releases[0]("https://storage.example.org/first");
      await new Promise((resolve) => {
        setTimeout(resolve, 50);
      });

      expect(copied).to.deep.equal(["https://storage.example.org/second"]);
      expect(q(el, "[data-copy-link-error]")).to.equal(null);
    });

    it("shows only the latest copy, and drops a pending link", async () => {
      let release: (url: string) => void = () => undefined;
      const provider = stubProvider();
      provider.getDownloadUrl.callsFake(
        () =>
          new Promise<string>((resolve) => {
            release = resolve;
          })
      );
      const el = await render(fileRef(), BAM, provider);
      await openMenu(el);
      q(el, "[data-copy-link]")?.click();
      q(el, "[data-copy-uri]")?.click();
      await waitUntil(() => q(el, "[data-copy-uri-status]"));
      release("https://storage.example.org/old");
      await new Promise((resolve) => {
        setTimeout(resolve, 1600);
      });

      expect(copied).to.deep.equal([BAM]);
      expect(q(el, "[data-copy-link-status]")).to.equal(null);
      // Kept while the actions are open
      expect(q(el, "[data-copy-uri-status]")).not.to.equal(null);
    });

    it("shows a copied link as expired when it expires", async () => {
      const provider = stubProvider();
      provider.getDownloadUrl.callsFake(async () => ({
        url: "https://storage.example.org/signed",
        expiresAt: new Date(Date.now() + 300),
      }));
      const el = await render(fileRef(), BAM, provider);
      await openMenu(el);
      q(el, "[data-copy-link]")?.click();
      await waitUntil(() =>
        q(el, "[data-copy-link-status]")?.textContent?.includes(
          "expired already"
        )
      );
    });

    it("closes the menu on a click outside without moving the focus", async () => {
      const el = await render(fileRef(), BAM, stubProvider());
      await openMenu(el);
      expect(q(el, "[data-copy-menu]") !== null).to.equal(true);
      // A click inside the menu keeps it open
      q(el, "[data-copy-menu] p")?.click();
      await el.updateComplete;
      expect(q(el, "[data-copy-menu]") !== null).to.equal(true);
      document.body.click();
      await el.updateComplete;

      expect(q(el, "[data-copy-menu]") === null).to.equal(true);
      expect(q(el, "[data-copy]")?.getAttribute("aria-expanded")).to.equal(
        "false"
      );
      expect(root(el).activeElement === null).to.equal(true);
    });

    it("closes the menu on Escape with the focus outside it", async () => {
      const el = await render(fileRef(), BAM, stubProvider());
      await openMenu(el);
      (document.activeElement as HTMLElement | null)?.blur();
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
      );

      await waitUntil(() => q(el, "[data-copy-menu]") === null);
    });

    it("closes the menu when the focus leaves it", async () => {
      const el = await render(fileRef(), BAM, stubProvider());
      await openMenu(el);
      q(el, "[data-copy-uri]")?.focus();
      // Moving within the actions keeps them open
      q(el, "[data-copy-link]")?.focus();
      await el.updateComplete;
      expect(q(el, "[data-copy-menu]") !== null).to.equal(true);
      (downloadButtons(el)[0] as HTMLElement).focus();
      await el.updateComplete;

      expect(q(el, "[data-copy-menu]") === null).to.equal(true);
      expect(root(el).activeElement === downloadButtons(el)[0]).to.equal(true);
    });

    it("keeps one menu open in an element", async () => {
      const el = await render(
        { type: "array", items: fileRef() },
        [BAM, "s3://bucket/run/other.bam"],
        stubProvider()
      );
      const buttons = root(el).querySelectorAll<HTMLElement>("[data-copy]");
      buttons[0].click();
      await el.updateComplete;
      buttons[1].click();
      await el.updateComplete;

      const menus = root(el).querySelectorAll("[data-copy-menu]");
      expect(menus.length).to.equal(1);
      expect(menus[0].id).to.equal("copy-1");
      expect(buttons[0].getAttribute("aria-expanded")).to.equal("false");
    });

    it("leaves Escape that another widget took to it", async () => {
      const el = await render(fileRef(), BAM, stubProvider());
      await openMenu(el);
      const event = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      });
      event.preventDefault();
      document.body.dispatchEvent(event);
      // Also when a listener after the element's takes it
      const later = (e: KeyboardEvent) => e.preventDefault();
      document.addEventListener("keydown", later);
      try {
        document.body.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Escape",
            bubbles: true,
            cancelable: true,
          })
        );
        await new Promise((resolve) => {
          setTimeout(resolve, 20);
        });
        await el.updateComplete;
      } finally {
        document.removeEventListener("keydown", later);
      }

      expect(q(el, "[data-copy-menu]") !== null).to.equal(true);
    });

    it("stops listening when the element is removed", async () => {
      const removed = await render(fileRef(), BAM, stubProvider());
      await openMenu(removed);
      const remove = sinon.spy(document, "removeEventListener");
      const removeFromWindow = sinon.spy(window, "removeEventListener");
      const disconnect = sinon.spy(
        IntersectionObserver.prototype,
        "disconnect"
      );
      removed.remove();
      expect(remove.calledWith("click")).to.equal(true);
      expect(remove.calledWith("keydown")).to.equal(true);
      expect(removeFromWindow.calledWith("blur")).to.equal(true);
      expect(disconnect.called).to.equal(true);
      remove.restore();
      removeFromWindow.restore();
      disconnect.restore();

      // Another element opens its menu and keeps it open
      const el = await render(fileRef(), COUNTS, stubProvider());
      await openMenu(el);
      await removed.updateComplete;
      expect(q(el, "[data-copy-menu]") !== null).to.equal(true);
      // Reconnected, the removed element shows its menu closed
      document.body.append(removed);
      await removed.updateComplete;
      expect(q(removed, "[data-copy-menu]") === null).to.equal(true);
      expect(q(el, "[data-copy-menu]") !== null).to.equal(true);
      removed.remove();
    });

    it("places the menu without the Popover API", async () => {
      // As in browsers without the Popover API
      // (not in the TypeScript version's DOM types yet)
      const prototype = HTMLElement.prototype as HTMLElement & {
        showPopover?: () => void;
      };
      sinon.stub(prototype, "showPopover").value(undefined);
      const el = await render(fileRef(), BAM, stubProvider());
      await openMenu(el);
      const menu = q(el, "[data-copy-menu]") as HTMLElement;

      expect(menu.dataset.side).to.equal("bottom");
      expect(getComputedStyle(menu).position).to.equal("fixed");
      expect(menu.getBoundingClientRect().top).to.be.at.least(
        (q(el, "[data-copy]") as HTMLElement).getBoundingClientRect().bottom
      );
    });

    it("opens the menu without IntersectionObserver", async () => {
      sinon.stub(window, "IntersectionObserver").value(undefined);
      const el = await render(fileRef(), BAM, stubProvider());
      await openMenu(el);
      const menu = q(el, "[data-copy-menu]") as HTMLElement;

      expect(menu.dataset.side).to.equal("bottom");
      document.body.click();
      await el.updateComplete;
      expect(q(el, "[data-copy-menu]") === null).to.equal(true);
    });

    it("keeps one menu open across elements", async () => {
      const container = await fixture<HTMLDivElement>(html`<div>
        <ecc-client-ga4gh-wes-run-output
          .schema=${fileRef()}
          .value=${BAM}
          .provider=${stubProvider()}
          .allowedSchemes=${SCHEMES}
        ></ecc-client-ga4gh-wes-run-output>
        <ecc-client-ga4gh-wes-run-output
          .schema=${fileRef()}
          .value=${COUNTS}
          .provider=${stubProvider()}
          .allowedSchemes=${SCHEMES}
        ></ecc-client-ga4gh-wes-run-output>
      </div>`);
      const [first, second] = Array.from(
        container.querySelectorAll<ECCClientGa4ghWesRunOutput>(
          "ecc-client-ga4gh-wes-run-output"
        )
      );
      await openMenu(first);
      // Opened without a click on the page, which would close the first
      // menu anyway
      (
        second as unknown as { toggleCopyMenu(index: number): void }
      ).toggleCopyMenu(0);
      await second.updateComplete;
      await first.updateComplete;

      expect(q(first, "[data-copy-menu]") === null).to.equal(true);
      expect(q(second, "[data-copy-menu]") !== null).to.equal(true);
      // Closing the second element's menu leaves the first one closed
      await openMenu(second);
      expect(q(first, "[data-copy-menu]") === null).to.equal(true);
    });

    /**
     * Renders files in a scrolling container of 120 px, `offset` px from the
     * top of the viewport, scrolled to its end.
     */
    const renderScrolled = async (offset: number) => {
      const files = Array.from(
        { length: 8 },
        (_, i) => `s3://bucket/run/file-${i}.bam`
      );
      const container = await fixture<HTMLDivElement>(html`<div
        style="position: absolute; top: ${offset}px; left: 0; width: 600px; height: 120px; overflow: auto"
      >
        <ecc-client-ga4gh-wes-run-output
          .schema=${{ type: "array", items: fileRef() }}
          .value=${files}
          .provider=${stubProvider()}
          .allowedSchemes=${SCHEMES}
        ></ecc-client-ga4gh-wes-run-output>
      </div>`);
      const el = container.querySelector(
        "ecc-client-ga4gh-wes-run-output"
      ) as ECCClientGa4ghWesRunOutput;
      await el.updateComplete;
      // Opens the list
      q(el, "[data-toggle]")?.click();
      await el.updateComplete;
      container.scrollTop = container.scrollHeight;
      const buttons = root(el).querySelectorAll<HTMLElement>("[data-copy]");
      const last = buttons[buttons.length - 1];
      last.click();
      await el.updateComplete;
      const menu = q(el, "[data-copy-menu]") as HTMLElement;
      return { container, el, last, menu };
    };

    /**
     * Whether the menu is on top near its corners (inside the rounded
     * ones), i.e. not clipped.
     */
    const visible = (el: ECCClientGa4ghWesRunOutput, menu: HTMLElement) => {
      const rect = menu.getBoundingClientRect();
      return [
        [rect.left + 8, rect.top + 8],
        [rect.right - 8, rect.top + 8],
        [rect.left + 8, rect.bottom - 8],
        [rect.right - 8, rect.bottom - 8],
      ].every(([x, y]) => {
        const hit = root(el).elementFromPoint(x, y);
        return !!hit && menu.contains(hit);
      });
    };

    it("shows the last row's menu whole in a scrolling container", async () => {
      const { container, el, last, menu } = await renderScrolled(0);
      const box = container.getBoundingClientRect();

      expect(menu.getBoundingClientRect().bottom).to.be.greaterThan(box.bottom);
      expect(visible(el, menu)).to.equal(true);
      expect(menu.dataset.side).to.equal("bottom");
      expect(menu.getBoundingClientRect().top).to.be.at.least(
        last.getBoundingClientRect().bottom
      );
    });

    it("opens the menu upwards without room below", async () => {
      const { el, last, menu } = await renderScrolled(window.innerHeight - 130);

      expect(menu.dataset.side).to.equal("top");
      expect(menu.getBoundingClientRect().bottom).to.be.at.most(
        last.getBoundingClientRect().top
      );
      expect(visible(el, menu)).to.equal(true);
    });

    it("closes the menu when its Copy scrolls out of view", async () => {
      const { container, el } = await renderScrolled(0);
      q(el, "[data-copy-uri]")?.focus();
      container.scrollTop = 0;

      await waitUntil(() => q(el, "[data-copy-menu]") === null, undefined, {
        timeout: 2500,
      });
      // The focus was in the menu: it goes back to Copy
      const buttons = root(el).querySelectorAll("[data-copy]");
      expect(root(el).activeElement === buttons[buttons.length - 1]).to.equal(
        true
      );
    });

    it("closes the menu when the focus moves into a frame", async () => {
      const frame = document.createElement("iframe");
      document.body.append(frame);
      try {
        const el = await render(fileRef(), BAM, stubProvider());
        await openMenu(el);
        // Window blur without a frame focused (e.g. another app) keeps it
        window.dispatchEvent(new Event("blur"));
        await el.updateComplete;
        expect(q(el, "[data-copy-menu]") !== null).to.equal(true);
        frame.focus();
        window.dispatchEvent(new Event("blur"));
        await el.updateComplete;

        expect(q(el, "[data-copy-menu]") === null).to.equal(true);
      } finally {
        frame.remove();
      }
    });

    it("shows the copy results below the descriptions", async () => {
      const provider = stubProvider();
      provider.getDownloadUrl.callsFake(async () => ({
        url: "https://storage.example.org/signed",
        expiresAt: new Date(Date.now() + 4 * 60 * 1000 + 30000),
      }));
      const el = await render(fileRef(), BAM, provider);
      await openMenu(el);
      q(el, "[data-copy-uri]")?.click();
      await waitUntil(() => q(el, "[data-copy-uri-status]"));
      const uri = q(el, "[data-copy-uri]") as HTMLElement;
      const uriStatus = q(el, "[data-copy-uri-status]") as HTMLElement;
      expect(uriStatus.getBoundingClientRect().top).to.be.at.least(
        uri.getBoundingClientRect().bottom
      );
      expect(uriStatus.previousElementSibling?.textContent).to.contain(
        "for tools that sign in themselves"
      );
      q(el, "[data-copy-link]")?.click();
      await waitUntil(() => q(el, "[data-copy-link-status]"));
      const link = q(el, "[data-copy-link]") as HTMLElement;
      const status = q(el, "[data-copy-link-status]") as HTMLElement;

      // The label keeps one line; the status starts below it
      expect(link.getBoundingClientRect().height).to.be.below(40);
      expect(status.getBoundingClientRect().top).to.be.at.least(
        link.getBoundingClientRect().bottom
      );
      expect(status.previousElementSibling?.textContent).to.contain(
        "Opens in a browser without a login"
      );
    });

    it("drops a link for an output that changed meanwhile", async () => {
      let release: (url: string) => void = () => undefined;
      const provider = stubProvider();
      provider.getDownloadUrl.callsFake(
        () =>
          new Promise<string>((resolve) => {
            release = resolve;
          })
      );
      const el = await render(fileRef(), BAM, provider);
      await openMenu(el);
      q(el, "[data-copy-link]")?.click();
      el.value = "s3://bucket/run/other.bam";
      await el.updateComplete;
      release("https://proxy.example.org/dl?old");
      await new Promise((resolve) => {
        setTimeout(resolve, 50);
      });

      expect(copied).to.deep.equal([]);
      expect(q(el, "[data-copy-link-status]")).to.equal(null);
      expect(q(el, "[data-copy-link-error]")).to.equal(null);
    });

    it("downloads by a download link with an expiry", async () => {
      const clicked: string[] = [];
      sinon
        .stub(HTMLAnchorElement.prototype, "click")
        .callsFake(function record(this: HTMLAnchorElement) {
          clicked.push(this.href);
        });
      const provider = stubProvider();
      provider.getDownloadUrl.callsFake(async () => ({
        url: "https://storage.example.org/signed",
        expiresAt: "2026-12-08T13:15:00Z",
      }));
      const el = await render(fileRef(), BAM, provider);
      (downloadButtons(el)[0] as HTMLElement).click();
      await waitUntil(() => clicked.length === 1);

      expect(clicked).to.deep.equal(["https://storage.example.org/signed"]);
    });
  });

  describe("limits", () => {
    it("offers a table for download if its header exceeds the byte limit", async () => {
      const provider = stubProvider({ [COUNTS]: "a very long header\n1\n" });
      const el = await render(tableSchema, COUNTS, provider, { maxBytes: 5 });
      await settled(el);

      expect(root(el).querySelector("table")).to.equal(null);
      expect(root(el).textContent).to.contain("too large");
      expect(downloadButtons(el).length).to.equal(1);
    });

    it("shows at most maxColumns columns", async () => {
      const provider = stubProvider({ [COUNTS]: "a\tb\tc\n1\t2\t3\n" });
      const el = await render(tableSchema, COUNTS, provider, {
        maxColumns: 2,
      });
      await settled(el);

      expect(root(el).querySelectorAll("th").length).to.equal(2);
      expect(root(el).querySelectorAll("td").length).to.equal(2);
      expect(root(el).textContent).to.contain("first 2 columns");
    });

    it("shows at most maxFiles files of a list, loaded one at a time", async () => {
      let inFlight = 0;
      let maxInFlight = 0;
      const provider = stubProvider();
      provider.fetchOutput.callsFake(async () => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => {
          setTimeout(resolve, 5);
        });
        inFlight -= 1;
        return new Response("h\n1\n");
      });
      const uris = Array.from(
        { length: 5 },
        (_, i) => `s3://bucket/run/s${i}.tsv`
      );
      const el = await render(
        { type: "array", items: tableSchema },
        uris,
        provider,
        { maxFiles: 3 }
      );
      await settled(el);

      expect(root(el).querySelectorAll("[data-entry]").length).to.equal(3);
      expect(provider.fetchOutput.callCount).to.equal(3);
      expect(maxInFlight).to.equal(1);
      expect(root(el).textContent).to.contain("2 more not shown");
    });

    it("uses the default row limit for an invalid one", async () => {
      const provider = stubProvider({ [COUNTS]: "h\n1\n2\n" });
      const el = await render(tableSchema, COUNTS, provider, {
        maxRows: Number.NaN,
      });
      await settled(el);

      expect(root(el).querySelectorAll("td").length).to.equal(2);
      expect(root(el).querySelector("[data-notice]")).to.equal(null);
    });
  });

  describe("reloads", () => {
    afterEach(() => {
      ECCClientGa4ghWesRunOutput.loadTimeout = 30000;
      ECCClientGa4ghWesRunOutput.maxCells = 200000;
    });

    it("shows at most maxCells cells over all tables", async () => {
      ECCClientGa4ghWesRunOutput.maxCells = 6;
      const provider = stubProvider({
        "s3://bucket/a.tsv": "h\tg\n1\t2\n3\t4\n",
        "s3://bucket/b.tsv": "h\tg\n5\t6\n",
        "s3://bucket/c.tsv": "h\tg\n7\t8\n",
      });
      const el = await render(
        { type: "array", items: tableSchema },
        ["s3://bucket/a.tsv", "s3://bucket/b.tsv", "s3://bucket/c.tsv"],
        provider
      );
      await settled(el);

      // a: header and 2 rows (6 cells); b: none left; c: none left
      const cells = root(el).querySelectorAll("td");
      expect(Array.from(cells, (c) => c.textContent?.trim())).to.deep.equal([
        "1",
        "2",
        "3",
        "4",
      ]);
      expect(root(el).textContent).to.contain("too large to show together");
    });

    it("gives up on a download URL that doesn't arrive", async () => {
      ECCClientGa4ghWesRunOutput.loadTimeout = 50;
      const provider = stubProvider();
      provider.getDownloadUrl.returns(
        new Promise<string>(() => {
          // Never settles
        })
      );
      const el = await render(fileRef(), BAM, provider);
      (downloadButtons(el)[0] as HTMLElement).click();
      await waitUntil(() => root(el).textContent?.includes("Download failed"));

      expect(root(el).textContent).to.contain("no response within");
    });

    it("drops a download if the same index now holds another file", async () => {
      let release: (url: string) => void = () => undefined;
      const provider = stubProvider();
      provider.getDownloadUrl.callsFake(
        () =>
          new Promise<string>((resolve) => {
            release = resolve;
          })
      );
      const click = sinon.stub(HTMLAnchorElement.prototype, "click");
      const el = await render(fileRef(), BAM, provider);
      (downloadButtons(el)[0] as HTMLElement).click();
      // Set, but not yet updated
      el.value = "s3://bucket/run/other.bam";
      release("https://proxy.example.org/dl?old");
      await new Promise((resolve) => {
        setTimeout(resolve, 20);
      });

      expect(click.callCount).to.equal(0);
    });

    it("keeps the result of the latest download request", async () => {
      const releases: ((url: string) => void)[] = [];
      const provider = stubProvider();
      provider.getDownloadUrl.callsFake(
        () =>
          new Promise<string>((resolve) => {
            releases.push(resolve);
          })
      );
      const click = sinon.stub(HTMLAnchorElement.prototype, "click");
      const el = await render(fileRef(), BAM, provider);
      (downloadButtons(el)[0] as HTMLElement).click();
      (downloadButtons(el)[0] as HTMLElement).click();
      releases[1]("https://proxy.example.org/dl?new");
      releases[0]("javascript:alert(1)");
      await new Promise((resolve) => {
        setTimeout(resolve, 20);
      });
      await el.updateComplete;

      expect(click.callCount).to.equal(1);
      expect(root(el).textContent).not.to.contain("Download failed");
    });

    it("gives up on a file that doesn't arrive and loads the next", async () => {
      ECCClientGa4ghWesRunOutput.loadTimeout = 50;
      const provider = stubProvider({ "s3://bucket/b.tsv": "h\nb\n" });
      provider.fetchOutput.withArgs("s3://bucket/a.tsv").returns(NEVER);
      const el = await render(
        { type: "array", items: tableSchema },
        ["s3://bucket/a.tsv", "s3://bucket/b.tsv"],
        provider
      );
      await settled(el);

      expect(root(el).textContent).to.contain("no response within 0.05 s");
      const cells = root(el).querySelectorAll("td");
      expect(Array.from(cells, (c) => c.textContent?.trim())).to.deep.equal([
        "b",
      ]);
    });

    it("retries failed viewers on reload()", async () => {
      const provider = stubProvider();
      provider.fetchOutput
        .onFirstCall()
        .resolves(new Response("busy", { status: 503 }));
      provider.fetchOutput.onSecondCall().resolves(new Response("h\n1\n"));
      const el = await render(tableSchema, COUNTS, provider);
      await settled(el);
      expect(root(el).textContent).to.contain("503");

      el.reload();
      await el.updateComplete;
      await settled(el);

      expect(provider.fetchOutput.callCount).to.equal(2);
      expect(root(el).querySelector("table")).not.to.equal(null);
    });

    it("counts files left out of a list that grows", async () => {
      const uris = (n: number) =>
        Array.from({ length: n }, (_, i) => `s3://bucket/run/s${i}.bam`);
      const el = await render(
        { type: "array", items: fileRef() },
        uris(3),
        stubProvider(),
        { maxFiles: 2 }
      );
      expect(root(el).textContent).to.contain("1 more not shown");

      el.value = uris(5);
      await el.updateComplete;
      expect(root(el).textContent).to.contain("3 more not shown");
    });

    it("doesn't refetch for equal but new properties", async () => {
      const provider = stubProvider({ [COUNTS]: "h\n1\n" });
      const el = await render(tableSchema, COUNTS, provider);
      await settled(el);

      el.schema = JSON.parse(JSON.stringify(tableSchema));
      el.allowedSchemes = [...SCHEMES];
      await el.updateComplete;

      expect(provider.fetchOutput.callCount).to.equal(1);
      expect(root(el).querySelector("table")).not.to.equal(null);
    });

    it("refetches when the allow-list changes", async () => {
      const provider = stubProvider({ [COUNTS]: "h\n1\n" });
      const el = await render(tableSchema, COUNTS, provider);
      await settled(el);

      el.allowedSchemes = ["https"];
      await el.updateComplete;

      expect(root(el).textContent).to.contain("not allowed");
    });

    it("uses the default allow-list for one that isn't an array", async () => {
      const el = await render(
        fileRef(),
        "https://example.org/a.bam",
        stubProvider(),
        {
          schemes: undefined,
        }
      );
      el.allowedSchemes = undefined as unknown as string[];
      await el.updateComplete;

      expect(downloadButtons(el).length).to.equal(1);
      el.value = BAM;
      await el.updateComplete;
      expect(root(el).textContent).to.contain("not allowed");
    });

    it("uses the default allow-list when the attribute is removed", async () => {
      const el = await fixture<ECCClientGa4ghWesRunOutput>(
        html`<ecc-client-ga4gh-wes-run-output
          allowed-schemes="s3"
        ></ecc-client-ga4gh-wes-run-output>`
      );
      el.removeAttribute("allowed-schemes");
      expect(el.allowedSchemes).to.deep.equal(["drs", "https"]);
    });

    it("aborts loads when removed and loads again when added", async () => {
      const signals: AbortSignal[] = [];
      const provider = stubProvider();
      provider.fetchOutput.callsFake(
        (_uri: string, init?: { signal?: AbortSignal }) => {
          signals.push(init?.signal as AbortSignal);
          return new Promise<Response>(() => {
            // Never settles
          });
        }
      );
      const el = await render(tableSchema, COUNTS, provider);
      const parent = el.parentNode as Node;
      el.remove();
      expect(signals[0].aborted).to.equal(true);

      parent.appendChild(el);
      await el.updateComplete;
      expect(provider.fetchOutput.callCount).to.equal(2);
      expect(signals[1].aborted).to.equal(false);
    });
  });

  it("drops results of a value that was replaced while loading", async () => {
    let release: (r: Response) => void = () => undefined;
    const provider = stubProvider({ "s3://bucket/new.tsv": "h\nnew\n" });
    provider.fetchOutput.onFirstCall().callsFake(
      () =>
        new Promise<Response>((resolve) => {
          release = resolve;
        })
    );
    const el = await render(tableSchema, COUNTS, provider);
    el.value = "s3://bucket/new.tsv";
    await settled(el);
    release(new Response("h\nold\n"));
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    await el.updateComplete;

    const cells = root(el).querySelectorAll("td");
    expect(Array.from(cells, (c) => c.textContent?.trim())).to.deep.equal([
      "new",
    ]);
  });
});
