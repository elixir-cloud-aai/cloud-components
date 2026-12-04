/* eslint-disable import/no-extraneous-dependencies */
import { expect, fixture, html, oneEvent, waitUntil } from "@open-wc/testing";
import "../index.js";
import type { ECCClientGa4ghWesIoForm, IoFormChange } from "../io-form.js";
import {
  getIoSchemaValidator,
  PROFILE_ID,
  setIoSchemaValidator,
} from "../../../io-schema/validator.js";
import { EXAMPLES } from "../../../io-schema/tests/fixtures/examples.js";

/** An IO schema with the given inputs object. */
const ioSchema = (
  inputs: Record<string, unknown>,
  extra: Record<string, unknown> = {}
) => ({
  $schema: PROFILE_ID,
  type: "object",
  properties: { inputs: { type: "object", ...inputs } },
  ...extra,
});

const SCHEMA = ioSchema({
  properties: {
    sample: { type: "string", title: "Sample", pattern: "^S[0-9]+$" },
    threads: {
      type: "integer",
      minimum: 1,
      maximum: 64,
      default: 4,
      description: "CPU threads",
    },
    ratio: { type: "number" },
    paired: { type: "boolean", default: true },
    mode: { type: "string", enum: ["fast", "exact"], default: "fast" },
    level: { enum: [1, 2, null] },
    day: { type: "string", format: "date" },
    at: { type: "string", format: "time" },
    when: { type: "string", format: "date-time" },
    options: {
      type: "object",
      title: "Options",
      properties: { seed: { type: "integer" } },
    },
    extra: { type: "object" },
  },
  required: ["sample"],
});

const root = (el: ECCClientGa4ghWesIoForm) => el.shadowRoot as ShadowRoot;

const ready = async (el: ECCClientGa4ghWesIoForm) => {
  await waitUntil(
    () => root(el).querySelector("form, [data-schema-errors]"),
    "the form didn't render",
    { timeout: 5000 }
  );
  await el.updateComplete;
};

const render = async (schema: unknown, values?: Record<string, unknown>) => {
  const el = await fixture<ECCClientGa4ghWesIoForm>(
    html`<ecc-client-ga4gh-wes-io-form
      .schema=${schema}
      .values=${values}
    ></ecc-client-ga4gh-wes-io-form>`
  );
  await ready(el);
  return el;
};

const control = (el: ECCClientGa4ghWesIoForm, pointer: string) => {
  const found = root(el).querySelector(`[data-pointer="${pointer}"]`);
  if (!found) throw new Error(`no control for ${pointer}`);
  return found as HTMLElement & { value?: unknown; checked?: boolean };
};

/** Changes a control as the user would, and returns the emitted change. */
const change = async (
  el: ECCClientGa4ghWesIoForm,
  pointer: string,
  detail: Record<string, unknown>
): Promise<IoFormChange> => {
  const event = oneEvent(el, "ecc-io-form-changed");
  control(el, pointer).dispatchEvent(
    new CustomEvent("ecc-input-changed", {
      detail,
      bubbles: true,
      composed: true,
    })
  );
  const { detail: emitted } = await event;
  await el.updateComplete;
  return emitted as IoFormChange;
};

describe("ecc-client-ga4gh-wes-io-form", () => {
  it("renders nothing without a schema", async () => {
    const el = await fixture<ECCClientGa4ghWesIoForm>(
      html`<ecc-client-ga4gh-wes-io-form></ecc-client-ga4gh-wes-io-form>`
    );
    expect(root(el).querySelector("form")).to.equal(null);
  });

  it("shows the errors of an invalid schema and no form", async () => {
    const el = await render(
      ioSchema({
        properties: { a: { type: "string", "x-ga4gh-ui-widget": "slider" } },
      })
    );
    expect(root(el).querySelector("form")).to.equal(null);
    const box = root(el).querySelector("[data-schema-errors]");
    expect(box?.textContent).to.contain("/properties/inputs/properties/a");
  });

  it("refuses schemas that don't name the profile", async () => {
    const el = await render({ type: "object" });
    expect(root(el).querySelector("[data-schema-errors]")).to.not.equal(null);
  });

  it("emits the defaults when the schema is loaded", async () => {
    const el = await fixture<ECCClientGa4ghWesIoForm>(
      html`<ecc-client-ga4gh-wes-io-form></ecc-client-ga4gh-wes-io-form>`
    );
    const event = oneEvent(el, "ecc-io-form-changed");
    el.schema = SCHEMA;
    const { detail } = await event;
    expect(detail.values).to.deep.equal({
      threads: 4,
      paired: true,
      mode: "fast",
    });
    expect(detail.valid).to.equal(false);
    expect(detail.errors[0].message).to.contain("sample");
  });

  it("renders one control per input, at any depth", async () => {
    const el = await render(SCHEMA);
    for (const pointer of [
      "/sample",
      "/threads",
      "/ratio",
      "/paired",
      "/mode",
      "/level",
      "/day",
      "/at",
      "/when",
      "/options/seed",
      "/extra",
    ]) {
      expect(control(el, pointer).tagName, pointer).to.be.a("string");
    }
    expect(control(el, "/sample").tagName).to.equal("ECC-UTILS-DESIGN-INPUT");
    expect(control(el, "/paired").tagName).to.equal(
      "ECC-UTILS-DESIGN-CHECKBOX"
    );
    expect(control(el, "/mode").tagName).to.equal("ECC-UTILS-DESIGN-SELECT");
    expect(control(el, "/extra").tagName).to.equal("ECC-UTILS-DESIGN-TEXTAREA");
    expect(
      root(el).querySelector('fieldset[data-pointer="/options"] legend')
        ?.textContent
    ).to.contain("Options");
  });

  it("gives values of the right type", async () => {
    const el = await render(SCHEMA);
    let result = await change(el, "/sample", { value: "S1" });
    expect(result.values.sample).to.equal("S1");
    expect(result.valid).to.equal(true);
    result = await change(el, "/threads", { value: "8" });
    expect(result.values.threads).to.equal(8);
    result = await change(el, "/ratio", { value: "0.5" });
    expect(result.values.ratio).to.equal(0.5);
    result = await change(el, "/paired", { checked: false });
    expect(result.values.paired).to.equal(false);
    result = await change(el, "/mode", { value: "1" });
    expect(result.values.mode).to.equal("exact");
    result = await change(el, "/level", { value: "2" });
    expect(result.values.level).to.equal(null);
    result = await change(el, "/day", { value: "2026-12-14" });
    expect(result.values.day).to.equal("2026-12-14");
    result = await change(el, "/at", { value: "14:30" });
    expect(result.values.at).to.match(/^14:30:00([+-]\d\d:\d\d|Z)$/);
    result = await change(el, "/when", { value: "2026-12-14T10:00" });
    expect(result.values.when).to.match(/^2026-12-1[34]T\d\d:00:00Z$/);
    result = await change(el, "/options/seed", { value: "7" });
    expect(result.values.options).to.deep.equal({ seed: 7 });
    result = await change(el, "/extra", { value: '{"a": [1]}' });
    expect(result.values.extra).to.deep.equal({ a: [1] });
    expect(result.valid).to.equal(true);
  });

  it("leaves cleared inputs out", async () => {
    const el = await render(SCHEMA);
    await change(el, "/options/seed", { value: "7" });
    const result = await change(el, "/options/seed", { value: "" });
    expect(result.values).to.not.have.property("options");
    const cleared = await change(el, "/mode", { value: "" });
    expect(cleared.values).to.not.have.property("mode");
    expect(Object.values(cleared.values)).to.not.include(null);
  });

  it("reports values that fail, at their input, once changed", async () => {
    const el = await render(SCHEMA);
    expect(root(el).querySelector("[data-error]")).to.equal(null);
    const result = await change(el, "/threads", { value: "100" });
    expect(result.valid).to.equal(false);
    expect(result.errors).to.deep.include({
      pointer: "/threads",
      message: "Must be at most 64.",
    });
    const field = root(el).querySelector('[data-field="/threads"]');
    expect(field?.querySelector("[data-error]")?.textContent).to.contain(
      "at most 64"
    );
    expect(control(el, "/threads").hasAttribute("invalid")).to.equal(true);
  });

  it("keeps text that isn't a number, and reports it", async () => {
    const el = await render(SCHEMA);
    const result = await change(el, "/threads", { value: "many" });
    expect(result.values.threads).to.equal("many");
    expect(result.valid).to.equal(false);
    expect(control(el, "/threads").value).to.equal("many");
  });

  it("reports JSON that doesn't parse", async () => {
    const el = await render(SCHEMA);
    const result = await change(el, "/extra", { value: "{oops" });
    expect(result.valid).to.equal(false);
    expect(result.errors).to.deep.include({
      pointer: "/extra",
      message: "This isn't valid JSON.",
    });
    expect(result.values).to.not.have.property("extra");
  });

  it("shows missing required inputs at the input on reportValidity()", async () => {
    const el = await render(SCHEMA);
    expect(el.reportValidity()).to.equal(false);
    await el.updateComplete;
    const field = root(el).querySelector('[data-field="/sample"]');
    expect(field?.querySelector("[data-error]")?.textContent).to.contain(
      "required"
    );
    await change(el, "/sample", { value: "S2" });
    expect(el.reportValidity()).to.equal(true);
  });

  it("starts from given values instead of the defaults", async () => {
    const el = await render(SCHEMA, { sample: "S9" });
    expect(el.inputValues).to.deep.equal({ sample: "S9" });
    expect(control(el, "/sample").value).to.equal("S9");
  });

  it("never renders titles, descriptions or choices as HTML", async () => {
    const el = await render(
      ioSchema({
        properties: {
          a: {
            type: "string",
            title: "<b>bold</b>",
            description: "<img src=x onerror=alert(1)>",
            enum: ["<i>x</i>"],
          },
        },
      })
    );
    expect(root(el).querySelector("b, img, i")).to.equal(null);
    expect(root(el).textContent).to.contain("<b>bold</b>");
    expect(root(el).textContent).to.contain("<img src=x onerror=alert(1)>");
    expect(root(el).textContent).to.contain("<i>x</i>");
  });

  it("drops the result of a schema that was replaced", async () => {
    const original = getIoSchemaValidator();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    setIoSchemaValidator({
      check: async (document) => {
        if (document === SCHEMA) await gate;
        return original.check(document);
      },
    });
    try {
      const el = await fixture<ECCClientGa4ghWesIoForm>(
        html`<ecc-client-ga4gh-wes-io-form
          .schema=${SCHEMA}
        ></ecc-client-ga4gh-wes-io-form>`
      );
      // The first check is pending when the schema is replaced
      el.schema = ioSchema({ properties: { only: { type: "string" } } });
      await ready(el);
      release();
      await new Promise((resolve) => {
        setTimeout(resolve, 100);
      });
      await el.updateComplete;
      expect(root(el).querySelector('[data-pointer="/sample"]')).to.equal(null);
      expect(root(el).querySelector('[data-pointer="/only"]')).to.not.equal(
        null
      );
      // Validation follows the second schema, which requires nothing
      const { valid, errors } = await change(el, "/only", { value: "x" });
      expect(errors).to.deep.equal([]);
      expect(valid).to.equal(true);
    } finally {
      setIoSchemaValidator(original);
    }
  });

  it("reports a validator that fails instead of checking", async () => {
    const original = getIoSchemaValidator();
    setIoSchemaValidator({
      check: async () => {
        throw new Error("offline");
      },
    });
    try {
      const el = await render(SCHEMA);
      const box = root(el).querySelector("[data-schema-errors]");
      expect(box?.textContent).to.contain("offline");
    } finally {
      setIoSchemaValidator(original);
    }
  });

  it("keeps an object list item whose field is cleared", async () => {
    const el = await render(
      ioSchema({
        properties: {
          rows: {
            type: "array",
            items: { type: "object", properties: { a: { type: "string" } } },
          },
        },
      }),
      { rows: [{ a: "x" }, { a: "y" }] }
    );
    const { values } = await change(el, "/rows/0/a", { value: "" });
    expect(values.rows).to.deep.equal([{}, { a: "y" }]);
    expect(
      root(el).querySelectorAll('[data-list="/rows"] [data-item]').length
    ).to.equal(2);
  });

  it("edits a list with too many items as JSON", async () => {
    const rows = Array.from({ length: 1001 }, (_, i) => `r${i}`);
    const el = await render(
      ioSchema({
        properties: { rows: { type: "array", items: { type: "string" } } },
      }),
      { rows }
    );
    expect(root(el).querySelector('[data-list="/rows"]')).to.equal(null);
    expect(control(el, "/rows").tagName.toLowerCase()).to.equal(
      "ecc-utils-design-textarea"
    );
  });

  it("sets an input named __proto__", async () => {
    const schema = ioSchema({
      properties: JSON.parse('{"__proto__": {"type": "string"}}'),
    });
    const el = await render(schema);
    const { values } = await change(el, "/__proto__", { value: "v" });
    expect(Object.prototype.hasOwnProperty.call(values, "__proto__")).to.equal(
      true
    );
    expect(Object.getPrototypeOf(values)).to.equal(Object.prototype);
    expect(JSON.stringify(values)).to.equal('{"__proto__":"v"}');
  });

  it("shows a missing required input named like a built-in at the input", async () => {
    const el = await render(
      ioSchema({
        properties: { constructor: { type: "string" } },
        required: ["constructor"],
      })
    );
    el.reportValidity();
    await el.updateComplete;
    const field = root(el).querySelector('[data-field="/constructor"]');
    expect(field?.querySelector("[data-error]")?.textContent).to.contain(
      "required"
    );
    const result = await change(el, "/constructor", { value: "v" });
    expect(result.valid).to.equal(true);
  });

  it("gives every control its own id", async () => {
    const el = await render(
      ioSchema({
        properties: { "a b": { type: "string" }, a_b: { type: "string" } },
      })
    );
    expect(control(el, "/a b").id).to.not.equal(control(el, "/a_b").id);
  });

  describe("file references", () => {
    const FILES = ioSchema({
      properties: {
        reads: {
          type: "string",
          "x-ga4gh-file": { kind: "file", schemes: ["drs", "https"] },
          default: "drs://example.org/abc",
        },
        any: { type: "string", "x-ga4gh-file": { kind: "file" } },
        bad: {
          type: "string",
          "x-ga4gh-file": { kind: "file" },
          default: "file:///etc/passwd",
        },
        dir: {
          type: "string",
          "x-ga4gh-file": { kind: "directory" },
          "x-ga4gh-ui-widget": "directory-picker",
        },
        union: {
          anyOf: [
            { type: "string", "x-ga4gh-file": { kind: "file" } },
            { type: "integer" },
          ],
        },
        tags: {
          type: "array",
          items: { type: "string", "x-ga4gh-file": { kind: "file" } },
          default: ["file:///a", "file:///b", "data/ok.txt"],
        },
      },
    });

    it("renders file references and unions with a file as file fields", async () => {
      const el = await render(FILES);
      expect(control(el, "/reads").dataset.file).to.equal("file");
      expect(control(el, "/dir").dataset.file).to.equal("directory");
      expect(control(el, "/union").dataset.file).to.equal("file");
    });

    it("prefills allowed defaults only", async () => {
      const el = await render(FILES);
      expect(el.inputValues).to.deep.equal({
        reads: "drs://example.org/abc",
        tags: ["data/ok.txt"],
      });
    });

    it("refuses values by the file reference rules", async () => {
      const el = await render(FILES);
      let result = await change(el, "/any", {
        value: ["javascript", "alert(1)"].join(":"),
      });
      expect(result.valid).to.equal(false);
      expect(result.errors.map((e) => e.pointer)).to.include("/any");
      result = await change(el, "/any", { value: "data/../../etc" });
      expect(result.valid).to.equal(false);
      result = await change(el, "/any", { value: "data/reads.fq" });
      expect(result.valid).to.equal(true);
      result = await change(el, "/reads", { value: "data/reads.fq" });
      expect(result.valid).to.equal(false);
      result = await change(el, "/reads", { value: "s3://bucket/x" });
      expect(result.valid).to.equal(false);
      result = await change(el, "/union", { value: "~/x" });
      expect(result.valid).to.equal(false);
    });

    it("keeps the text of a file reference as entered", async () => {
      const el = await render(
        ioSchema({
          properties: {
            f: { type: "string", "x-ga4gh-file": { kind: "file" } },
          },
        })
      );
      const { values, valid, errors } = await change(el, "/f", {
        value: " https://example.org/a.txt",
      });
      expect(values.f).to.equal(" https://example.org/a.txt");
      expect(valid).to.equal(false);
      expect(errors.map(({ pointer }) => pointer)).to.include("/f");
    });

    it("checks file references of union branches that aren't shown", async () => {
      const union = {
        anyOf: [
          { type: "integer" },
          { type: "string", "x-ga4gh-file": { kind: "file" } },
        ],
      };
      const el = await render(
        ioSchema({
          properties: {
            u: union,
            l: { type: "array", items: union },
            tags: {
              type: "array",
              items: { type: "string", "x-ga4gh-file": { kind: "file" } },
              "x-ga4gh-ui-widget": "tags",
            },
          },
        }),
        { u: "file:///etc/passwd", l: ["~/x"], tags: ["../x"] }
      );
      expect(el.reportValidity()).to.equal(false);
      const event = oneEvent(el, "ecc-io-form-changed");
      el.values = { u: "file:///etc/passwd", l: ["~/x"], tags: ["../x"] };
      const { detail } = await event;
      expect(
        detail.errors.map((e: { pointer: string }) => e.pointer)
      ).to.include.members(["/u", "/l/0", "/tags/0"]);
    });

    it("follows the deployment's allow-list", async () => {
      const el = await render(FILES);
      let result = await change(el, "/any", { value: "s3://bucket/x" });
      expect(result.valid).to.equal(false);
      const event = oneEvent(el, "ecc-io-form-changed");
      el.allowedSchemes = ["drs", "https", "s3"];
      result = (await event).detail;
      expect(result.valid).to.equal(true);
    });
  });

  describe("error messages and hidden inputs", () => {
    const SCHEMA7 = ioSchema(
      {
        properties: {
          control: {
            $ref: "#/$defs/sample_id",
            "x-ga4gh-error-message": "The control is a sample ID such as S1",
          },
          case: { $ref: "#/$defs/sample_id" },
          tuning: {
            type: "integer",
            default: 3,
            minimum: 1,
            "x-ga4gh-hidden": true,
          },
          seed: { type: "integer", "x-ga4gh-hidden": true },
          key: { type: "string", "x-ga4gh-hidden": true },
        },
        required: ["key"],
      },
      {
        $defs: {
          sample_id: {
            type: "string",
            pattern: "^S[0-9]+$",
            "x-ga4gh-error-message": "A sample ID is S followed by digits",
          },
        },
      }
    );

    it("shows the outermost custom message", async () => {
      const el = await render(SCHEMA7);
      let result = await change(el, "/control", { value: "x" });
      expect(result.errors).to.deep.include({
        pointer: "/control",
        message: "The control is a sample ID such as S1",
      });
      result = await change(el, "/case", { value: "x" });
      expect(result.errors).to.deep.include({
        pointer: "/case",
        message: "A sample ID is S followed by digits",
      });
      const field = root(el).querySelector('[data-field="/control"]');
      expect(field?.querySelector("[data-error]")?.textContent).to.contain(
        "such as S1"
      );
    });

    it("puts hidden inputs under Advanced, except those to set", async () => {
      const el = await render(SCHEMA7);
      const advanced = root(el).querySelector("[data-advanced]");
      expect(advanced?.querySelector('[data-field="/tuning"]')).to.not.equal(
        null
      );
      expect(advanced?.querySelector('[data-field="/seed"]')).to.not.equal(
        null
      );
      expect(advanced?.querySelector('[data-field="/key"]')).to.equal(null);
      expect(root(el).querySelector('[data-field="/key"]')).to.not.equal(null);
    });

    it("shows hidden inputs whose values fail", async () => {
      const el = await render(SCHEMA7, { key: "k", tuning: 0 });
      const advanced = root(el).querySelector("[data-advanced]");
      expect(advanced?.querySelector('[data-field="/tuning"]')).to.equal(null);
      expect(root(el).querySelector('[data-field="/tuning"]')).to.not.equal(
        null
      );
    });
  });

  describe("lists and unions", () => {
    const LISTS = ioSchema({
      properties: {
        samples: {
          type: "array",
          items: { type: "string", pattern: "^S[0-9]+$" },
          minItems: 1,
          maxItems: 2,
          default: ["S1"],
        },
        reads: {
          type: "array",
          items: { type: "string", "x-ga4gh-file": { kind: "file" } },
        },
        pairs: {
          type: "array",
          items: {
            type: "object",
            properties: { id: { type: "string" }, n: { type: "integer" } },
            required: ["id"],
          },
        },
        size: {
          anyOf: [
            { type: "integer", title: "Count" },
            {
              type: "object",
              title: "Range",
              properties: { min: { type: "integer" } },
            },
          ],
        },
        tuple: { type: "array", prefixItems: [{ type: "string" }] },
      },
    });

    const click = async (el: ECCClientGa4ghWesIoForm, selector: string) => {
      const event = oneEvent(el, "ecc-io-form-changed");
      (root(el).querySelector(selector) as HTMLButtonElement).click();
      const { detail } = await event;
      await el.updateComplete;
      return detail as IoFormChange;
    };

    it("edits lists item by item within minItems and maxItems", async () => {
      const el = await render(LISTS);
      const add = '[data-list="/samples"] > [data-add]';
      const remove = '[data-list="/samples"] [data-remove]';
      expect(
        (root(el).querySelector(remove) as HTMLButtonElement).disabled
      ).to.equal(true);
      let result = await click(el, add);
      expect(result.values.samples).to.deep.equal(["S1", ""]);
      expect(
        (root(el).querySelector(add) as HTMLButtonElement).disabled
      ).to.equal(true);
      result = await change(el, "/samples/1", { value: "S2" });
      expect(result.values.samples).to.deep.equal(["S1", "S2"]);
      result = await change(el, "/samples/1", { value: "" });
      expect(result.values.samples).to.deep.equal(["S1", ""]);
      result = await change(el, "/samples/1", { value: "x" });
      expect(result.errors.map((e) => e.pointer)).to.include("/samples/1");
      const field = root(el).querySelector('[data-field="/samples/1"]');
      expect(field?.querySelector("[data-error]")).to.not.equal(null);
    });

    it("lists objects and file references", async () => {
      const el = await render(LISTS);
      let result = await click(el, '[data-list="/pairs"] > [data-add]');
      expect(result.values.pairs).to.deep.equal([{}]);
      result = await change(el, "/pairs/0/id", { value: "a" });
      expect(result.values.pairs).to.deep.equal([{ id: "a" }]);
      await click(el, '[data-list="/reads"] > [data-add]');
      result = await change(el, "/reads/0", { value: "file:///etc/passwd" });
      expect(result.valid).to.equal(false);
      expect(result.errors.map((e) => e.pointer)).to.include("/reads/0");
    });

    it("moves the state of later items when an item is removed", async () => {
      const el = await render(LISTS);
      await click(el, '[data-list="/pairs"] > [data-add]');
      await click(el, '[data-list="/pairs"] > [data-add]');
      await change(el, "/pairs/0/n", { value: "x" });
      let result = await change(el, "/pairs/1/n", { value: "2" });
      expect(result.errors.map((e) => e.pointer)).to.include("/pairs/0/n");
      result = await click(el, '[data-list="/pairs"] [data-remove]');
      expect(result.values.pairs).to.deep.equal([{ n: 2 }]);
      expect(result.errors.map((e) => e.pointer)).to.not.include("/pairs/0/n");
    });

    it("keeps an emptied required list", async () => {
      const el = await render(
        ioSchema({
          properties: { l: { type: "array", items: { type: "string" } } },
          required: ["l"],
        }),
        { l: ["a"] }
      );
      const result = await click(el, '[data-list="/l"] [data-remove]');
      expect(result.values).to.deep.equal({ l: [] });
    });

    it("chooses a branch of a union", async () => {
      const el = await render(LISTS);
      let result = await change(el, "/size", { value: "5" });
      expect(result.values.size).to.equal(5);
      const select = root(el).querySelector(
        '[data-union="/size"] [data-branch]'
      ) as HTMLSelectElement;
      const event = oneEvent(el, "ecc-io-form-changed");
      select.value = "1";
      select.dispatchEvent(new Event("change"));
      await event;
      await el.updateComplete;
      result = await change(el, "/size/min", { value: "2" });
      expect(result.values.size).to.deep.equal({ min: 2 });
      expect(result.valid).to.equal(true);
    });

    it("edits other arrays as JSON", async () => {
      const el = await render(LISTS);
      expect(control(el, "/tuple").tagName).to.equal(
        "ECC-UTILS-DESIGN-TEXTAREA"
      );
    });
  });

  it("renders allOf groups as sections (nf-core fetchngs)", async () => {
    const el = await render(EXAMPLES["nextflow-fetchngs"]);
    const sections = [...root(el).querySelectorAll("[data-section]")].map(
      (section) => section.getAttribute("data-section")
    );
    expect(sections).to.include("Input/output options");
    expect(sections.length).to.be.at.least(4);
    const io = root(el).querySelector('[data-section="Input/output options"]');
    expect(io?.querySelector('[data-field="/outdir"]')).to.not.equal(null);
    expect(el.inputValues).to.have.property("sample_mapping_fields");
    expect(el.reportValidity()).to.equal(false);
    await el.updateComplete;
    const outdir = root(el).querySelector('[data-field="/outdir"]');
    expect(outdir?.querySelector("[data-error]")?.textContent).to.contain(
      "required"
    );
  });

  it("reads allowed-schemes from its attribute", async () => {
    const el = await fixture<ECCClientGa4ghWesIoForm>(
      html`<ecc-client-ga4gh-wes-io-form
        allowed-schemes="DRS, https s3"
      ></ecc-client-ga4gh-wes-io-form>`
    );
    expect(el.allowedSchemes).to.deep.equal(["drs", "https", "s3"]);
  });

  it("starts over from new values", async () => {
    const el = await render(SCHEMA);
    await change(el, "/extra", { value: "{oops" });
    const event = oneEvent(el, "ecc-io-form-changed");
    el.values = { sample: "S3" };
    const { detail } = await event;
    expect(detail.values).to.deep.equal({ sample: "S3" });
    expect(detail.valid).to.equal(true);
  });

  it("names controls and buttons for assistive technology", async () => {
    const el = await render(
      ioSchema({
        properties: {
          mode: { enum: ["a", "b"], title: "Mode" },
          on: { type: "boolean", title: "On" },
          list: { type: "array", items: { type: "string" }, title: "List" },
        },
      })
    );
    expect(control(el, "/mode").getAttribute("aria-label")).to.equal("Mode");
    expect(control(el, "/on").getAttribute("aria-label")).to.equal("On");
    expect(
      root(el)
        .querySelector('[data-list="/list"] > [data-add]')
        ?.getAttribute("aria-label")
    ).to.equal("Add an item to List");
  });

  describe("widgets", () => {
    const WIDGETS = ioSchema({
      properties: {
        notes: { type: "string", "x-ga4gh-ui-widget": "textarea" },
        quality: {
          type: "number",
          minimum: 0,
          maximum: 1,
          multipleOf: 0.05,
          "x-ga4gh-ui-widget": "slider",
        },
        labels: {
          type: "array",
          items: { type: "string", enum: ["tumour", "normal"] },
          uniqueItems: true,
          "x-ga4gh-ui-widget": "tags",
        },
        free: {
          type: "array",
          items: { type: "string" },
          "x-ga4gh-ui-widget": "tags",
        },
        genome: {
          type: "string",
          examples: ["GRCh38", "GRCm39"],
          "x-ga4gh-ui-widget": "typeahead",
        },
        colour: {
          type: "string",
          pattern: "^#[0-9a-f]{6}$",
          "x-ga4gh-ui-widget": "color-picker",
        },
        mode: { enum: ["a", "b"], "x-ga4gh-ui-widget": "radio" },
        on: { type: "boolean", "x-ga4gh-ui-widget": "switch" },
        limit: { type: ["integer", "null"] },
        misfit: { type: "string", "x-ga4gh-ui-widget": "custom:other" },
      },
    });

    it("renders each widget with a control that fits", async () => {
      const el = await render(WIDGETS);
      const tag = (pointer: string) => control(el, pointer).tagName;
      expect(tag("/notes")).to.equal("ECC-UTILS-DESIGN-TEXTAREA");
      expect(control(el, "/quality").getAttribute("type")).to.equal("range");
      expect(control(el, "/quality").getAttribute("step")).to.equal("0.05");
      expect(tag("/labels")).to.equal("ECC-UTILS-DESIGN-MULTI-SELECT");
      expect(tag("/free")).to.equal("ECC-UTILS-DESIGN-TEXTAREA");
      expect(control(el, "/colour").getAttribute("type")).to.equal("color");
      expect(tag("/mode")).to.equal("ECC-UTILS-DESIGN-SELECT");
      expect(tag("/on")).to.equal("ECC-UTILS-DESIGN-CHECKBOX");
      expect(control(el, "/misfit").getAttribute("type")).to.equal("text");
    });

    it("gives the values that the widget table defines", async () => {
      const el = await render(WIDGETS);
      let result = await change(el, "/notes", { value: "a\nb" });
      expect(result.values.notes).to.equal("a\nb");
      result = await change(el, "/quality", { value: "0.35" });
      expect(result.values.quality).to.equal(0.35);
      result = await change(el, "/labels", { value: ["1"] });
      expect(result.values.labels).to.deep.equal(["normal"]);
      result = await change(el, "/free", { value: " x \n\ny" });
      expect(result.values.free).to.deep.equal(["x", "y"]);
      result = await change(el, "/colour", { value: "#1F77B4" });
      expect(result.values.colour).to.equal("#1f77b4");
      expect(result.valid).to.equal(true);
    });

    it("offers examples as suggestions", async () => {
      const el = await render(WIDGETS);
      const event = oneEvent(el, "ecc-io-form-changed");
      const button = root(el).querySelector(
        '[data-field="/genome"] [data-suggestions] button'
      ) as HTMLButtonElement;
      button.click();
      const { detail } = await event;
      expect(detail.values.genome).to.equal("GRCh38");
    });

    it("sets nullable inputs to null", async () => {
      const el = await render(WIDGETS);
      const toggle = root(el).querySelector('[data-null="/limit"]');
      expect(toggle).to.not.equal(null);
      const event = oneEvent(el, "ecc-io-form-changed");
      toggle?.dispatchEvent(
        new CustomEvent("ecc-input-changed", {
          detail: { checked: true },
          bubbles: true,
          composed: true,
        })
      );
      const { detail } = await event;
      expect(detail.values.limit).to.equal(null);
      expect(detail.valid).to.equal(true);
      expect(root(el).querySelector('[data-null="/notes"]')).to.equal(null);
    });

    it("disables the controls of an input set to null", async () => {
      const el = await render(
        ioSchema({
          properties: {
            n: { type: ["number", "null"] },
            t: { type: ["string", "null"] },
            l: { type: ["array", "null"], items: { type: "string" } },
          },
        }),
        { n: null, t: null, l: null }
      );
      expect(control(el, "/n").hasAttribute("disabled")).to.equal(true);
      expect(control(el, "/t").hasAttribute("disabled")).to.equal(true);
      const add = root(el).querySelector(
        '[data-list="/l"] > [data-add]'
      ) as HTMLButtonElement;
      expect(add.disabled).to.equal(true);
    });

    it("starts a new number list item empty and editable", async () => {
      const el = await render(
        ioSchema({
          properties: { n: { type: "array", items: { type: "number" } } },
        })
      );
      const event = oneEvent(el, "ecc-io-form-changed");
      (
        root(el).querySelector(
          '[data-list="/n"] > [data-add]'
        ) as HTMLButtonElement
      ).click();
      const { detail } = await event;
      await el.updateComplete;
      // Not a number yet, so the form is invalid until it is filled
      expect(detail.valid).to.equal(false);
      const item = control(el, "/n/0") as HTMLElement & { value: string };
      expect(item.hasAttribute("disabled")).to.equal(false);
      expect(item.value).to.equal("");
      const { values, valid } = await change(el, "/n/0", { value: "2.5" });
      expect(values.n).to.deep.equal([2.5]);
      expect(valid).to.equal(true);
    });

    it("keeps sliders inside exclusive bounds", async () => {
      const el = await render(
        ioSchema({
          properties: {
            i: {
              type: "integer",
              exclusiveMinimum: 0,
              exclusiveMaximum: 10,
              "x-ga4gh-ui-widget": "slider",
            },
            m: {
              type: "number",
              exclusiveMinimum: 0,
              maximum: 1,
              multipleOf: 0.25,
              "x-ga4gh-ui-widget": "slider",
            },
            x: {
              type: "number",
              exclusiveMinimum: 0,
              exclusiveMaximum: 1,
              "x-ga4gh-ui-widget": "slider",
            },
          },
        })
      );
      const bound = (pointer: string, name: string) =>
        Number(control(el, pointer).getAttribute(name));
      expect([bound("/i", "min"), bound("/i", "max")]).to.deep.equal([1, 9]);
      expect([bound("/m", "min"), bound("/m", "max")]).to.deep.equal([0.25, 1]);
      expect(bound("/x", "min")).to.be.above(0);
      expect(bound("/x", "max")).to.be.below(1);
      const edge = await render(
        ioSchema({
          properties: {
            same: {
              type: "integer",
              minimum: 0,
              exclusiveMinimum: 0,
              maximum: 5,
              exclusiveMaximum: 5,
              "x-ga4gh-ui-widget": "slider",
            },
            float: {
              type: "number",
              exclusiveMinimum: 4.3,
              maximum: 5,
              multipleOf: 0.1,
              "x-ga4gh-ui-widget": "slider",
            },
          },
        })
      );
      const edgeBound = (pointer: string, name: string) =>
        Number(control(edge, pointer).getAttribute(name));
      expect([
        edgeBound("/same", "min"),
        edgeBound("/same", "max"),
      ]).to.deep.equal([1, 4]);
      expect(edgeBound("/float", "min")).to.be.above(4.3);
      const huge = await render(
        ioSchema({
          properties: {
            big: {
              type: "integer",
              exclusiveMinimum: 1e16,
              maximum: 2e16,
              "x-ga4gh-ui-widget": "slider",
            },
            exact: {
              type: "integer",
              exclusiveMinimum: 123456789012345,
              maximum: 123456789012400,
              "x-ga4gh-ui-widget": "slider",
            },
          },
        })
      );
      expect(Number(control(huge, "/exact").getAttribute("min"))).to.equal(
        123456789012346
      );
    });
  });

  for (const name of [
    "example_tool",
    "example_wdl",
    "example_workflow",
    "demo",
    "word-count-cwl",
  ]) {
    it(`renders the profile's example ${name}`, async () => {
      const el = await render(EXAMPLES[name]);
      expect(root(el).querySelector("form")).to.not.equal(null);
      expect(root(el).querySelector("[data-schema-errors]")).to.equal(null);
    });
  }
});
