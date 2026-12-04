/* eslint-disable import/no-extraneous-dependencies */
import { expect } from "@open-wc/testing";
import { fileValueErrors } from "../file-values.js";
import { checkIoSchema, PROFILE_ID } from "../validator.js";

const FILE = { type: "string", "x-ga4gh-file": { kind: "file" } };
const BAD = "file:///etc/passwd";

const pointers = (
  schema: Record<string, unknown>,
  values: unknown,
  document: Record<string, unknown> = {}
) => fileValueErrors(document, schema, values).map((error) => error.pointer);

describe("fileValueErrors", () => {
  it("checks file references at any depth", () => {
    expect(
      pointers(
        {
          properties: {
            a: FILE,
            o: { properties: { b: FILE } },
            ok: FILE,
          },
        },
        { a: BAD, o: { b: "../x" }, ok: "drs://h/1" }
      )
    ).to.deep.equal(["/a", "/o/b"]);
  });

  it("checks unions by every file branch, in any order", () => {
    for (const anyOf of [
      [FILE, { type: "integer" }],
      [{ type: "integer" }, FILE],
    ]) {
      expect(
        pointers({ properties: { u: { anyOf } } }, { u: BAD })
      ).to.deep.equal(["/u"]);
    }
    expect(
      pointers(
        {
          properties: {
            l: { type: "array", items: { oneOf: [{ type: "number" }, FILE] } },
          },
        },
        { l: ["drs://h/1", BAD] }
      )
    ).to.deep.equal(["/l/1"]);
  });

  it("leaves strings that a branch without a file reference takes", () => {
    const preset = {
      anyOf: [
        { type: "string", enum: ["GRCh38"] },
        {
          type: "string",
          "x-ga4gh-file": { kind: "file", schemes: ["https"] },
        },
      ],
    };
    const schema = {
      properties: {
        g: preset,
        text: { anyOf: [FILE, { type: "string" }] },
        p: { anyOf: [FILE, { type: "string", pattern: "^[a-z]+$" }] },
      },
    };
    expect(
      pointers(schema, { g: "GRCh38", text: " ../x", p: "abc" })
    ).to.deep.equal([]);
    expect(pointers(schema, { g: "x/y", p: BAD })).to.deep.equal(["/g", "/p"]);
  });

  it("checks conditional, dependent, unevaluated and contains schemas", () => {
    expect(
      pointers(
        {
          properties: {
            m: { type: "object", unevaluatedProperties: FILE },
            c: { if: { required: ["k"] }, then: { properties: { f: FILE } } },
            d: { dependentSchemas: { k: { properties: { f: FILE } } } },
            u: { type: "array", unevaluatedItems: FILE },
            h: { type: "array", contains: FILE },
          },
        },
        {
          m: { x: BAD },
          c: { k: 1, f: BAD },
          d: { k: 1, f: BAD },
          u: [BAD],
          h: [BAD],
        }
      )
    ).to.deep.equal(["/m/x", "/c/f", "/d/f", "/u/0", "/h/0"]);
  });

  it("walks references that branch twice in linear time", () => {
    const $defs: Record<string, unknown> = Object.fromEntries(
      Array.from({ length: 40 }, (_, i) => [
        `l${i}`,
        {
          allOf: [{ $ref: `#/$defs/l${i + 1}` }, { $ref: `#/$defs/l${i + 1}` }],
        },
      ])
    );
    $defs.l40 = FILE;
    const started = Date.now();
    expect(
      pointers(
        { properties: { a: { $ref: "#/$defs/l0" } } },
        { a: BAD },
        { $defs }
      )
    ).to.deep.equal(["/a"]);
    expect(Date.now() - started).to.be.below(1000);
  });

  it("refuses values nested too deeply to check", () => {
    let value: unknown = "x";
    for (let i = 0; i < 70; i += 1) value = { n: value };
    const document = {
      $defs: {
        node: { type: "object", properties: { n: { $ref: "#/$defs/node" } } },
      },
    };
    const errors = fileValueErrors(document, { $ref: "#/$defs/node" }, value);
    expect(errors.length).to.equal(1);
    expect(errors[0].message).to.contain("nested too deeply");
  });

  it("checks tags, tuples and maps of file references", () => {
    expect(
      pointers(
        {
          properties: {
            tags: { type: "array", items: FILE },
            pair: { type: "array", prefixItems: [{ type: "string" }, FILE] },
            byKey: { type: "object", additionalProperties: FILE },
            byPattern: { type: "object", patternProperties: { "^s": FILE } },
          },
        },
        {
          tags: [BAD],
          pair: [BAD, BAD],
          byKey: { x: BAD },
          byPattern: { s1: BAD, t: BAD },
        }
      )
    ).to.deep.equal(["/tags/0", "/pair/1", "/byKey/x", "/byPattern/s1"]);
  });

  it("follows local references and stops at cycles", () => {
    const document = {
      $defs: { f: FILE, loop: { $ref: "#/$defs/loop" } },
    };
    expect(
      pointers(
        {
          properties: { a: { $ref: "#/$defs/f" }, b: { $ref: "#/$defs/loop" } },
        },
        { a: BAD, b: BAD },
        document
      )
    ).to.deep.equal(["/a"]);
  });

  it("checks a string as a file reference unless another branch surely takes it", () => {
    const document = {
      $defs: {
        a: { $ref: "#/$defs/b" },
        b: { type: "string", pattern: "^z" },
      },
    };
    const schema = {
      properties: {
        nested: {
          anyOf: [FILE, { type: "string", allOf: [{ pattern: "^x" }] }],
        },
        chain: { anyOf: [FILE, { $ref: "#/$defs/a" }] },
        not: { anyOf: [FILE, { type: "string", not: { const: "y" } }] },
        format: { anyOf: [FILE, { type: "string", format: "date" }] },
        long: { anyOf: [FILE, { type: "string", maxLength: 3 }] },
      },
    };
    expect(
      pointers(
        schema,
        { nested: BAD, chain: BAD, not: BAD, format: BAD, long: BAD },
        document
      )
    ).to.deep.equal(["/nested", "/chain", "/not", "/format", "/long"]);
    expect(
      pointers(schema, { nested: "x:/a", chain: "z:/b", long: "a:b" }, document)
    ).to.deep.equal([]);
  });

  it("follows absolute, embedded and anchor references", () => {
    const document = {
      $id: "https://example.org/io.json",
      $defs: {
        f: FILE,
        embedded: { $id: "https://example.org/e.json", ...FILE },
        resource: {
          $id: "inner/r.json",
          $defs: { f: FILE },
          type: "object",
          properties: { x: { $ref: "#/$defs/f" } },
        },
        anchored: { $anchor: "file", ...FILE },
      },
    };
    const schema = {
      properties: {
        absolute: { $ref: "https://example.org/io.json#/$defs/f" },
        embedded: { $ref: "https://example.org/e.json" },
        relative: { $ref: "inner/r.json" },
        anchor: { $ref: "#file" },
      },
    };
    expect(
      pointers(
        schema,
        { absolute: BAD, embedded: BAD, relative: { x: BAD }, anchor: BAD },
        document
      )
    ).to.deep.equal(["/absolute", "/embedded", "/relative/x", "/anchor"]);
  });

  it("finds anchors under names like keywords, dynamic anchors and refs", () => {
    const check = (inputs: Record<string, unknown>, extra = {}) => {
      const document = { properties: { inputs }, ...extra };
      return pointers(inputs, { x: BAD }, document);
    };
    expect(
      check({
        properties: {
          default: { $anchor: "f", ...FILE },
          x: { $ref: "#f" },
        },
      })
    ).to.deep.equal(["/x"]);
    expect(
      check(
        { properties: { x: { $ref: "#f" } } },
        { $defs: { enum: { $anchor: "f", ...FILE } } }
      )
    ).to.deep.equal(["/x"]);
    expect(
      check(
        { properties: { x: { $ref: "#f" } } },
        { $defs: { f: { $dynamicAnchor: "f", ...FILE } } }
      )
    ).to.deep.equal(["/x"]);
    expect(
      check(
        { properties: { x: { $dynamicRef: "#f" } } },
        { $defs: { f: { $dynamicAnchor: "f", ...FILE } } }
      )
    ).to.deep.equal(["/x"]);
  });

  it("refuses values whose references it can't follow", () => {
    let deep: Record<string, unknown> = { $anchor: "f", ...FILE };
    for (let i = 0; i < 80; i += 1) deep = { allOf: [deep] };
    const document = { $defs: { deep } };
    const schema = {
      properties: { x: { $ref: "#f" }, y: { $ref: "#nowhere" } },
    };
    expect(pointers(schema, { x: BAD, y: 1 }, document)).to.deep.equal([
      "/x",
      "/y",
    ]);
    // Without a value there, nothing is refused
    expect(pointers(schema, {}, document)).to.deep.equal([]);
  });

  it("checks every schema a $dynamicRef may reach", () => {
    const document = {
      $defs: {
        tree: {
          $id: "https://example.org/tree.json",
          $dynamicAnchor: "node",
          type: "object",
          properties: {
            children: { type: "array", items: { $dynamicRef: "#node" } },
          },
        },
        filetree: {
          $id: "https://example.org/filetree.json",
          $dynamicAnchor: "node",
          $ref: "tree.json",
          properties: { data: FILE },
        },
      },
    };
    const schema = {
      properties: { t: { $ref: "https://example.org/filetree.json" } },
    };
    expect(
      pointers(schema, { t: { children: [{ data: BAD }] } }, document)
    ).to.deep.equal(["/t/children/0/data"]);
  });

  it("leaves values behind references to schemas known to the validator", async () => {
    // The meta-schemas are registered by the schema check
    await checkIoSchema({
      $schema: PROFILE_ID,
      type: "object",
      properties: { inputs: { type: "object" } },
    });
    const schema = {
      properties: {
        s: { $ref: "https://json-schema.org/draft/2020-12/schema" },
      },
    };
    expect(pointers(schema, { s: { type: "string" } })).to.deep.equal([]);
    // A string next to a file branch is still checked
    const union = {
      properties: {
        u: {
          anyOf: [
            { $ref: "https://json-schema.org/draft/2020-12/schema" },
            FILE,
          ],
        },
      },
    };
    expect(pointers(union, { u: BAD })).to.deep.equal(["/u"]);
  });
});
