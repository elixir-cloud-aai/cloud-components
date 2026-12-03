/* eslint-disable import/no-extraneous-dependencies */
import { expect } from "@open-wc/testing";
import { fileValueErrors } from "../file-values.js";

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
      [FILE, { type: "string" }],
      [{ type: "string" }, FILE],
    ]) {
      expect(
        pointers({ properties: { u: { anyOf } } }, { u: BAD })
      ).to.deep.equal(["/u"]);
    }
    expect(
      pointers(
        {
          properties: {
            l: { type: "array", items: { oneOf: [{ type: "string" }, FILE] } },
          },
        },
        { l: ["drs://h/1", BAD] }
      )
    ).to.deep.equal(["/l/1"]);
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
});
