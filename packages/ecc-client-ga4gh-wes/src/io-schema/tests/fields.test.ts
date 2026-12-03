/* eslint-disable import/no-extraneous-dependencies */
import { expect } from "@open-wc/testing";
import {
  allFields,
  controlByType,
  defaultOf,
  describeInputs,
  resolve,
  typeOf,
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
        fields.map((f) => f.name),
        name
      ).to.deep.equal(properties);
    }
  });
});
