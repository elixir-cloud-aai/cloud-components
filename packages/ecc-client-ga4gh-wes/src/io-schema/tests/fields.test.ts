/* eslint-disable import/no-extraneous-dependencies */
import { expect } from "@open-wc/testing";
import {
  allFields,
  controlByType,
  controlOf,
  defaultOf,
  describeInputs,
  MAX_FIELDS,
  resolve,
  typeOf,
  withoutSections,
} from "../fields.js";
import { EXAMPLES } from "./fixtures/examples.js";

const doc = (
  inputs: Record<string, unknown>,
  extra: Record<string, unknown> = {}
) => ({
  type: "object",
  properties: { inputs: { type: "object", ...inputs } },
  ...extra,
});

describe("controlByType", () => {
  const cases: [Record<string, unknown>, string][] = [
    [{ type: "string" }, "text"],
    [{ type: "string", format: "date" }, "date"],
    [{ type: "string", format: "time" }, "time"],
    [{ type: "string", format: "date-time" }, "datetime"],
    [{ type: "string", format: "email" }, "text"],
    [{ type: "integer" }, "number"],
    [{ type: ["number", "null"] }, "number"],
    [{ type: "boolean" }, "checkbox"],
    [{ type: "string", enum: ["a", "b"] }, "select"],
    [{ enum: [1, "a", null] }, "select"],
    [{ const: 3 }, "select"],
    [{ type: "object", properties: {} }, "group"],
    [{ type: "object" }, "json"],
    [{ type: ["string", "integer"] }, "json"],
    [{ type: "array", items: { type: "string" } }, "list"],
    [{ type: "array", prefixItems: [{}], items: {} }, "json"],
    [{ anyOf: [{ type: "string" }, { type: "integer" }] }, "union"],
    [{}, "json"],
  ];
  for (const [schema, control] of cases) {
    it(`renders ${JSON.stringify(schema)} as ${control}`, () => {
      expect(controlByType(schema)).to.equal(control);
    });
  }
});

describe("typeOf", () => {
  it("separates null from the type", () => {
    expect(typeOf({ type: ["string", "null"] })).to.deep.equal({
      type: "string",
      nullable: true,
    });
    expect(typeOf({ enum: ["a", null] })).to.deep.equal({
      type: "string",
      nullable: true,
    });
    expect(typeOf({ properties: {} }).type).to.equal("object");
  });
});

describe("resolve", () => {
  it("merges local references, the schema's own keywords winning", () => {
    const document = {
      $defs: {
        a: { $ref: "#/$defs/b", title: "A" },
        b: { type: "integer", title: "B", minimum: 1 },
      },
    };
    expect(
      resolve(document, { $ref: "#/$defs/a", title: "own" })
    ).to.deep.equal({ type: "integer", title: "own", minimum: 1 });
  });

  it("combines keywords that both the reference and the schema have", () => {
    const document = {
      $defs: {
        o: {
          type: "object",
          required: ["a"],
          properties: { a: { type: "integer" } },
          allOf: [{ title: "x" }],
        },
        n: { type: "integer", minimum: 0, maximum: 5, enum: [1, 2, 3] },
      },
    };
    expect(
      resolve(document, {
        $ref: "#/$defs/o",
        required: ["b"],
        properties: { b: { type: "string" } },
        allOf: [{ title: "y" }],
      })
    ).to.deep.equal({
      type: "object",
      required: ["a", "b"],
      properties: { a: { type: "integer" }, b: { type: "string" } },
      allOf: [{ title: "x" }, { title: "y" }],
    });
    expect(
      resolve(document, {
        $ref: "#/$defs/n",
        minimum: 2,
        maximum: 9,
        enum: [2, 3, 4],
      })
    ).to.deep.equal({ type: "integer", minimum: 2, maximum: 5, enum: [2, 3] });
  });

  it("stops at cycles and missing targets", () => {
    const document = { $defs: { a: { $ref: "#/$defs/a" } } };
    expect(resolve(document, { $ref: "#/$defs/a" })).to.deep.equal({});
    expect(resolve(document, { $ref: "#/nowhere" })).to.deep.equal({});
    expect(resolve(document, { $ref: "https://example.org/x" })).to.deep.equal(
      {}
    );
  });

  it("decodes pointers of references", () => {
    const document = {
      $defs: { "a b": { type: "string" }, "c/d": { type: "integer" } },
    };
    expect(resolve(document, { $ref: "#/$defs/a%20b" }).type).to.equal(
      "string"
    );
    expect(resolve(document, { $ref: "#/$defs/c~1d" }).type).to.equal(
      "integer"
    );
  });
});

describe("describeInputs", () => {
  it("describes inputs at any depth", () => {
    const fields = describeInputs(
      doc(
        {
          properties: {
            name: { type: "string", title: "Name" },
            options: {
              type: "object",
              properties: { threads: { $ref: "#/$defs/threads" } },
              required: ["threads"],
            },
          },
          required: ["name"],
        },
        { $defs: { threads: { type: "integer", default: 2 } } }
      )
    );
    expect(fields.map((f) => [f.name, f.control, f.required])).to.deep.equal([
      ["name", "text", true],
      ["options", "group", false],
    ]);
    const [threads] = fields[1].children;
    expect(threads).to.include({
      name: "threads",
      pointer: "/options/threads",
      control: "number",
      required: true,
      title: "threads",
    });
    expect(defaultOf(fields[1])).to.deep.equal({ threads: 2 });
  });

  it("escapes pointers", () => {
    const [field] = describeInputs(doc({ properties: { "a/b": {} } }));
    expect(field.pointer).to.equal("/a~1b");
  });

  it("stops at recursive objects", () => {
    const fields = describeInputs(
      doc(
        { properties: { node: { $ref: "#/$defs/node" } } },
        {
          $defs: {
            node: {
              type: "object",
              properties: { child: { $ref: "#/$defs/node" } },
            },
          },
        }
      )
    );
    const depth = [...allFields(fields)].length;
    expect(depth).to.be.below(40);
    expect([...allFields(fields)].pop()?.control).to.equal("json");
  });

  it("describes every input of the profile's examples", () => {
    for (const [name, example] of Object.entries(EXAMPLES)) {
      const inputs = (example.properties as Record<string, unknown>)
        .inputs as Record<string, unknown>;
      const properties = Object.keys(
        (inputs.properties as Record<string, unknown>) ?? {}
      );
      const fields = describeInputs(example);
      expect(
        fields.filter((f) => f.control !== "section").map((f) => f.name),
        name
      ).to.deep.equal(properties);
    }
  });
});

describe("controlOf (widgets)", () => {
  const cases: [Record<string, unknown>, string][] = [
    [{ type: "string", "x-ga4gh-ui-widget": "text" }, "text"],
    [{ type: "string", "x-ga4gh-ui-widget": "textarea" }, "textarea"],
    [{ type: "integer", "x-ga4gh-ui-widget": "number" }, "number"],
    [
      {
        type: "number",
        minimum: 0,
        maximum: 1,
        "x-ga4gh-ui-widget": "slider",
      },
      "slider",
    ],
    [
      {
        type: "integer",
        exclusiveMinimum: 0,
        maximum: 9,
        "x-ga4gh-ui-widget": "slider",
      },
      "slider",
    ],
    [{ type: "integer", minimum: 0, "x-ga4gh-ui-widget": "slider" }, "number"],
    [{ enum: ["a", "b"], "x-ga4gh-ui-widget": "dropdown" }, "select"],
    [
      {
        type: "array",
        items: { type: "string", enum: ["a", "b"] },
        "x-ga4gh-ui-widget": "dropdown",
      },
      "multiselect",
    ],
    [{ enum: ["a", "b"], "x-ga4gh-ui-widget": "radio" }, "select"],
    [{ type: "string", "x-ga4gh-ui-widget": "radio" }, "text"],
    [
      { type: "string", enum: ["a"], "x-ga4gh-ui-widget": "typeahead" },
      "select",
    ],
    [
      { type: "string", examples: ["a"], "x-ga4gh-ui-widget": "typeahead" },
      "typeahead",
    ],
    [{ type: "boolean", "x-ga4gh-ui-widget": "switch" }, "checkbox"],
    [
      { type: "string", format: "date", "x-ga4gh-ui-widget": "date-picker" },
      "date",
    ],
    [{ type: "string", "x-ga4gh-ui-widget": "date-picker" }, "text"],
    [{ type: "string", "x-ga4gh-ui-widget": "color-picker" }, "color"],
    [
      {
        type: "array",
        items: { type: "string" },
        "x-ga4gh-ui-widget": "tags",
      },
      "tags",
    ],
    [
      {
        type: "array",
        items: { type: "string", enum: ["x", "y"] },
        "x-ga4gh-ui-widget": "tags",
      },
      "multiselect",
    ],
    [{ type: "integer", "x-ga4gh-ui-widget": "tags" }, "number"],
    [{ type: "string", "x-ga4gh-ui-widget": "custom:fancy" }, "text"],
    [{ type: "string", "x-ga4gh-ui-widget": "table-viewer" }, "text"],
    [{ type: ["string", "null"], "x-ga4gh-ui-widget": "textarea" }, "textarea"],
  ];
  for (const [schema, control] of cases) {
    it(`renders ${JSON.stringify(schema)} as ${control}`, () => {
      expect(controlOf(schema, schema)).to.equal(control);
    });
  }

  it("needs the keywords next to the widget, not behind $ref", () => {
    const own = { $ref: "#/$defs/n", "x-ga4gh-ui-widget": "slider" };
    const resolved = {
      type: "integer",
      minimum: 0,
      maximum: 9,
      "x-ga4gh-ui-widget": "slider",
    };
    expect(controlOf(own, resolved)).to.equal("number");
  });
});

describe("describeInputs (limits)", () => {
  it("stops at a schema that refers to itself twice", () => {
    const fields = describeInputs(
      doc(
        { properties: { tree: { $ref: "#/$defs/n" } } },
        {
          $defs: {
            n: {
              type: "object",
              properties: {
                l: { $ref: "#/$defs/n" },
                r: { $ref: "#/$defs/n" },
              },
            },
          },
        }
      )
    );
    const all = [...allFields(fields)];
    expect(all.length).to.equal(3);
    expect(all.slice(1).map((f) => f.control)).to.deep.equal(["json", "json"]);
  });

  it("caps the number of fields", () => {
    const wide = Object.fromEntries(
      Array.from({ length: 60 }, (_, i) => [`p${i}`, { $ref: "#/$defs/row" }])
    );
    const row = Object.fromEntries(
      Array.from({ length: 60 }, (_, i) => [`c${i}`, { type: "string" }])
    );
    const fields = describeInputs(
      doc(
        { properties: wide },
        { $defs: { row: { type: "object", properties: row } } }
      )
    );
    // Expanded groups stop at 1000 fields; the 60 inputs are always listed
    expect([...allFields(fields)].length).to.be.at.most(1060);
  });

  it("edits inputs with too many properties as JSON", () => {
    const properties = Object.fromEntries(
      Array.from({ length: MAX_FIELDS + 1 }, (_, i) => [
        `p${i}`,
        { type: "string" },
      ])
    );
    const fields = describeInputs(doc({ properties }));
    expect(fields.length).to.equal(1);
    expect(fields[0]).to.include({ control: "json", pointer: "" });
  });

  it("doesn't follow references inside embedded resources", () => {
    const fields = describeInputs({
      type: "object",
      $defs: { t: { type: "string", enum: ["x", "y"] } },
      properties: {
        inputs: {
          $id: "https://e.example/inputs",
          type: "object",
          $defs: { t: { type: "integer" } },
          properties: { n: { $ref: "#/$defs/t" } },
        },
      },
    });
    expect(fields[0].control).to.equal("json");
  });
});

describe("describeInputs (allOf sections)", () => {
  it("describes allOf branches with properties as sections", () => {
    const fields = describeInputs(
      doc(
        {
          properties: { top: { type: "string" } },
          allOf: [
            { $ref: "#/$defs/a" },
            { required: ["top"] },
            { title: "B", properties: { b: { type: "integer", default: 1 } } },
          ],
        },
        {
          $defs: {
            a: {
              title: "A",
              type: "object",
              properties: { a: { type: "string" } },
              required: ["a"],
            },
          },
        }
      )
    );
    expect(fields.map((f) => [f.control, f.title])).to.deep.equal([
      ["text", "top"],
      ["section", "A"],
      ["section", "B"],
    ]);
    expect(fields[1].children[0]).to.include({
      pointer: "/a",
      required: true,
    });
    expect(withoutSections(fields).map((f) => f.pointer)).to.deep.equal([
      "/top",
      "/a",
      "/b",
    ]);
  });

  it("caps sections that nest by reference", () => {
    // Each level refers to the next twice: 2^24 sections without the cap
    const $defs = Object.fromEntries(
      Array.from({ length: 24 }, (_, i) => [
        `l${i}`,
        {
          properties: { [`p${i}`]: { type: "string" } },
          allOf: [{ $ref: `#/$defs/l${i + 1}` }, { $ref: `#/$defs/l${i + 1}` }],
        },
      ])
    );
    const fields = describeInputs(
      doc({ allOf: [{ $ref: "#/$defs/l0" }] }, { $defs })
    );
    expect([...allFields(fields)].length).to.be.at.most(1100);
  });
});

describe("required inputs and union defaults", () => {
  it("takes required names from allOf branches without properties", () => {
    const fields = describeInputs(
      doc(
        {
          properties: { a: { type: "string" }, b: { type: "string" } },
          allOf: [{ required: ["a"] }, { $ref: "#/$defs/r" }],
        },
        { $defs: { r: { required: ["b"] } } }
      )
    );
    expect(fields.map((field) => [field.name, field.required])).to.deep.equal([
      ["a", true],
      ["b", true],
    ]);
  });

  it("gives a union without a default the default of its first branch", () => {
    const document = doc(
      {
        properties: {
          u: { anyOf: [{ $ref: "#/$defs/n" }, { type: "string" }] },
          own: {
            anyOf: [{ type: "integer", default: 3 }, { type: "string" }],
            default: "x",
          },
        },
      },
      { $defs: { n: { type: "integer", default: 7 } } }
    );
    const [u, own] = describeInputs(document);
    expect(defaultOf(u, document)).to.equal(7);
    expect(defaultOf(u)).to.equal(undefined);
    expect(defaultOf(own, document)).to.equal("x");
  });

  it("stops at unions whose first branch refers to the union", () => {
    const document = doc(
      { properties: { u: { $ref: "#/$defs/u" } } },
      { $defs: { u: { anyOf: [{ $ref: "#/$defs/u" }, { type: "string" }] } } }
    );
    const [u] = describeInputs(document);
    expect(defaultOf(u, document)).to.equal(undefined);
  });

  it("finds defaults of recursive unions with several recursive children fast", () => {
    const document = doc(
      { properties: { t: { $ref: "#/$defs/node" } } },
      {
        $defs: {
          node: {
            anyOf: [
              {
                type: "object",
                properties: {
                  l: { $ref: "#/$defs/node" },
                  r: { $ref: "#/$defs/node" },
                },
              },
              { type: "null" },
            ],
          },
        },
      }
    );
    const start = Date.now();
    expect(defaultOf(describeInputs(document)[0], document)).to.equal(
      undefined
    );
    expect(Date.now() - start).to.be.below(1000);
  });

  it("keeps the default of a property named __proto__", () => {
    const document = doc({
      properties: {
        g: {
          type: "object",
          properties: JSON.parse(
            '{"__proto__": {"type": "string", "default": "x"}, "b": {"type": "integer", "default": 2}}'
          ),
        },
      },
    });
    const value = defaultOf(describeInputs(document)[0], document);
    expect(JSON.stringify(value)).to.equal('{"__proto__":"x","b":2}');
    expect(Object.getPrototypeOf(value)).to.equal(Object.prototype);
  });
});
