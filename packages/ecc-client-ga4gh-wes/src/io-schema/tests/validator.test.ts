/* eslint-disable import/no-extraneous-dependencies */
import { expect } from "@open-wc/testing";
import {
  checkIoSchema,
  decidingLocations,
  getIoSchemaValidator,
  IoSchemaValidator,
  setIoSchemaValidator,
} from "../validator.js";
import { PROFILE_SCHEMA } from "../profile.js";
import { INVALID, VALID } from "./fixtures/conformance.js";
import { EXAMPLES } from "./fixtures/examples.js";

const PROFILE_ID = PROFILE_SCHEMA.$id as string;

/** An IO schema with the given inputs object and `$defs`. */
const ioSchema = (
  inputs: Record<string, unknown>,
  extra: Record<string, unknown> = {}
): Record<string, unknown> => ({
  $schema: PROFILE_ID,
  type: "object",
  properties: { inputs: { type: "object", ...inputs } },
  ...extra,
});

/** The profile's example for error messages (keywords.md). */
const SAMPLES = ioSchema(
  {
    properties: {
      samples: {
        type: "array",
        items: { $ref: "#/$defs/sample_id" },
        minItems: 1,
      },
      control: { $ref: "#/$defs/sample_id" },
      threads: { type: "integer", minimum: 1, maximum: 64 },
      when: { type: "string", format: "date" },
    },
    required: ["samples"],
  },
  {
    $defs: { sample_id: { type: "string", pattern: "^S[0-9]+$" } },
  }
);

describe("checkIoSchema", () => {
  describe("conformance suite (valid)", () => {
    for (const [name, document] of VALID) {
      it(`accepts ${name}`, async () => {
        const result = await checkIoSchema(document);
        expect(result.errors, JSON.stringify(result.errors)).to.deep.equal([]);
        expect(result.valid).to.equal(true);
      });
    }
  });

  describe("conformance suite (invalid)", () => {
    for (const [name, document] of INVALID) {
      it(`rejects ${name}`, async () => {
        const result = await checkIoSchema(document);
        expect(result.valid).to.equal(false);
        expect(result.errors).to.have.length.above(0);
        for (const error of result.errors) {
          expect(error.message).to.be.a("string").and.not.equal("");
          expect(error.pointer).to.match(/^(\/.*)?$/);
        }
      });
    }
  });

  describe("examples of the profile", () => {
    for (const [name, document] of Object.entries(EXAMPLES)) {
      it(`accepts ${name}`, async () => {
        const result = await checkIoSchema(document);
        expect(result.errors, JSON.stringify(result.errors)).to.deep.equal([]);
      });
    }
  });

  it("checks $schema before the meta-schema", async () => {
    const result = await checkIoSchema({ ...SAMPLES, $schema: undefined });
    expect(result.valid).to.equal(false);
    expect(result.errors).to.have.length(1);
    expect(result.errors[0]).to.include({ pointer: "/$schema" });
  });

  it("rejects documents that aren't objects", async () => {
    for (const document of [null, 1, "x", [], true]) {
      // eslint-disable-next-line no-await-in-loop
      const result = await checkIoSchema(document);
      expect(result.valid).to.equal(false);
      expect(result.errors[0].pointer).to.equal("");
    }
  });

  it("names the location and the keyword of meta-schema failures", async () => {
    const result = await checkIoSchema(
      ioSchema({
        properties: { a: { type: "string", "x-ga4gh-hidden": "yes" } },
      })
    );
    expect(result.valid).to.equal(false);
    const pointers = result.errors.map((error) => error.pointer);
    expect(pointers).to.include(
      "/properties/inputs/properties/a/x-ga4gh-hidden"
    );
  });

  it("rejects a remote $ref without a network request", async () => {
    const fetched: string[] = [];
    const { fetch } = window;
    window.fetch = (input: RequestInfo | URL) => {
      fetched.push(String(input));
      return Promise.reject(new Error("no network in this test"));
    };
    try {
      const result = await checkIoSchema(
        ioSchema({
          properties: { a: { $ref: "https://example.org/remote.json" } },
        })
      );
      expect(result.valid).to.equal(false);
      expect(result.errors[0].message).to.contain("https://example.org");
    } finally {
      window.fetch = fetch;
    }
    expect(fetched).to.deep.equal([]);
  });

  it("rejects a local $ref to nowhere", async () => {
    const result = await checkIoSchema(
      ioSchema({ properties: { a: { $ref: "#/$defs/missing" } } })
    );
    expect(result.valid).to.equal(false);
  });

  it("accepts the same schema twice, also with an $id", async () => {
    const withId = { ...SAMPLES, $id: "https://example.org/io.schema.json" };
    const first = await checkIoSchema(withId);
    const second = await checkIoSchema(withId);
    expect(first.valid).to.equal(true);
    expect(second.valid).to.equal(true);
  });
});

describe("checkIoSchema with $id", () => {
  for (const id of [
    PROFILE_ID,
    "https://json-schema.org/draft/2020-12/schema",
    "https://json-schema.org/draft/2020-12/meta/core",
  ]) {
    it(`refuses an embedded $id ${id} and keeps working`, async () => {
      const result = await checkIoSchema(
        ioSchema({
          properties: { a: { $id: id, type: "integer" } },
        })
      );
      expect(result.valid).to.equal(false);
      const after = await checkIoSchema(SAMPLES);
      expect(after.valid).to.equal(true);
    });
  }

  it("refuses a root $id of a schema in use and keeps working", async () => {
    const result = await checkIoSchema({ ...SAMPLES, $id: PROFILE_ID });
    expect(result.valid).to.equal(false);
    expect((await checkIoSchema(SAMPLES)).valid).to.equal(true);
  });

  it("resolves references by the root $id", async () => {
    const id = "https://example.org/io/1.0/schema.json";
    const byRoot = await checkIoSchema(
      ioSchema(
        { properties: { a: { $ref: `${id}#/$defs/n` } } },
        { $id: id, $defs: { n: { type: "integer" } } }
      )
    );
    expect(byRoot.valid).to.equal(true);
    const relative = await checkIoSchema(
      ioSchema(
        {
          properties: { a: { $ref: "https://example.org/io/1.0/defs/n.json" } },
        },
        { $id: id, $defs: { n: { $id: "defs/n.json", type: "integer" } } }
      )
    );
    expect(relative.valid).to.equal(true);
    if (relative.valid) {
      expect(relative.validateInputs({ a: "x" }).errors[0]).to.include({
        pointer: "/a",
        schemaPointer: "/$defs/n",
        message: "Must be of type integer.",
      });
    }
  });

  it("points into embedded resources with relative $ids", async () => {
    const result = await checkIoSchema(
      ioSchema({
        properties: { a: { $ref: "x" }, b: { $id: "x", type: "integer" } },
      })
    );
    expect(result.valid).to.equal(true);
    if (result.valid) {
      expect(result.validateInputs({ a: "s" }).errors[0]).to.include({
        pointer: "/a",
        schemaPointer: "/properties/inputs/properties/b",
        message: "Must be of type integer.",
      });
    }
  });

  it("checks two schemas with the same $id at the same time", async () => {
    const withId = { ...SAMPLES, $id: "https://example.org/same.json" };
    const results = await Promise.all([
      checkIoSchema(withId),
      checkIoSchema(withId),
    ]);
    expect(results.map((r) => r.valid)).to.deep.equal([true, true]);
  });

  const unresolved: [string, Record<string, unknown>][] = [
    [
      "a remote $ref in outputs",
      {
        properties: {
          inputs: { type: "object" },
          outputs: {
            type: "object",
            properties: { o: { $ref: "https://example.org/x.json" } },
          },
        },
      },
    ],
    [
      "a local $ref to nowhere in outputs",
      {
        properties: {
          inputs: { type: "object" },
          outputs: {
            type: "object",
            properties: { o: { $ref: "#/$defs/missing" } },
          },
        },
      },
    ],
    [
      "a remote $ref in unused $defs",
      { $defs: { u: { $ref: "https://example.org/y.json" } } },
    ],
  ];
  for (const [name, extra] of unresolved) {
    it(`rejects ${name}`, async () => {
      const result = await checkIoSchema({ ...ioSchema({}), ...extra });
      expect(result.valid).to.equal(false);
    });
  }
});

describe("validateInputs", () => {
  const validator = async (document: Record<string, unknown>) => {
    const result = await checkIoSchema(document);
    if (!result.valid) throw new Error(JSON.stringify(result.errors));
    return result.validateInputs;
  };

  it("accepts valid values", async () => {
    const validate = await validator(SAMPLES);
    expect(
      validate({ samples: ["S1"], control: "S2", threads: 4 })
    ).to.deep.equal({ valid: true, errors: [] });
  });

  it("gives JSON Pointers into the values and messages", async () => {
    const validate = await validator(SAMPLES);
    const result = validate({ samples: ["S1", "x2"], threads: 100 });
    expect(result.valid).to.equal(false);
    const byPointer = Object.fromEntries(
      result.errors.map((error) => [error.pointer, error])
    );
    expect(byPointer["/samples/1"]).to.include({ keyword: "pattern" });
    expect(byPointer["/samples/1"].schemaPointer).to.equal("/$defs/sample_id");
    expect(byPointer["/threads"]).to.include({ keyword: "maximum" });
    expect(byPointer["/threads"].message).to.contain("64");
  });

  it("reports missing required inputs at the object", async () => {
    const validate = await validator(SAMPLES);
    const result = validate({});
    expect(result.errors).to.have.length(1);
    expect(result.errors[0]).to.include({ pointer: "", keyword: "required" });
    expect(result.errors[0].message).to.contain("samples");
  });

  it("asserts formats of values", async () => {
    const validate = await validator(SAMPLES);
    expect(validate({ samples: ["S1"], when: "2026-12-14" }).valid).to.equal(
      true
    );
    const result = validate({ samples: ["S1"], when: "14.12.2026" });
    expect(result.errors[0]).to.include({
      pointer: "/when",
      keyword: "format",
    });
  });

  it("escapes pointers of property names with / and ~", async () => {
    const validate = await validator(
      ioSchema({ properties: { "a/b~c": { type: "integer" } } })
    );
    const result = validate({ "a/b~c": "x" });
    expect(result.errors[0].pointer).to.equal("/a~1b~0c");
  });

  it("validates values against the profile's examples", async () => {
    const validate = await validator(EXAMPLES.example_wdl);
    expect(validate("not an object").valid).to.equal(false);
  });

  it("validates embedded resources that name the profile", async () => {
    const validate = await validator(
      ioSchema(
        { properties: { a: { $ref: "https://example.org/shared" } } },
        {
          $defs: {
            shared: {
              $id: "https://example.org/shared",
              $schema: PROFILE_ID,
              type: "integer",
            },
          },
        }
      )
    );
    expect(validate({ a: 1 }).valid).to.equal(true);
    expect(validate({ a: "x" }).valid).to.equal(false);
  });
});

describe("setIoSchemaValidator", () => {
  it("replaces the validator behind checkIoSchema", async () => {
    const original = getIoSchemaValidator();
    const fake: IoSchemaValidator = {
      check: async () => ({
        valid: false,
        errors: [
          { pointer: "", keyword: "x", schemaPointer: "", message: "m" },
        ],
      }),
    };
    setIoSchemaValidator(fake);
    try {
      expect((await checkIoSchema(SAMPLES)).errors[0].message).to.equal("m");
    } finally {
      setIoSchemaValidator(original);
    }
    expect((await checkIoSchema(SAMPLES)).valid).to.equal(true);
  });
});

describe("decidingLocations and validateAt", () => {
  const DOCUMENT = ioSchema(
    {
      properties: {
        n: { anyOf: [{ type: "integer" }, { type: "string" }] },
        list: { type: "array", contains: { const: 1 } },
        rec: {
          type: "object",
          if: { required: ["a"] },
          then: { oneOf: [{ required: ["b"] }, { required: ["c"] }] },
        },
        embedded: {
          $id: "https://example.org/embedded",
          anyOf: [{ type: "integer" }, { type: "string" }],
        },
      },
    },
    { $defs: { d: { anyOf: [{ type: "null" }, { type: "boolean" }] } } }
  );

  it("lists the branches, if and contains, outside embedded resources", () => {
    expect(decidingLocations(DOCUMENT)).to.have.members([
      "/properties/inputs/properties/n/anyOf/0",
      "/properties/inputs/properties/n/anyOf/1",
      "/properties/inputs/properties/list/contains",
      "/properties/inputs/properties/rec/if",
      "/properties/inputs/properties/rec/then/oneOf/0",
      "/properties/inputs/properties/rec/then/oneOf/1",
      "/$defs/d/anyOf/0",
      "/$defs/d/anyOf/1",
    ]);
  });

  it("validates at those locations and throws elsewhere", async () => {
    const result = await checkIoSchema(DOCUMENT);
    if (!result.valid) throw new Error(JSON.stringify(result.errors));
    const validateAt = result.validateAt!;
    expect(validateAt("/properties/inputs/properties/n/anyOf/0", 3)).to.equal(
      true
    );
    expect(validateAt("/properties/inputs/properties/n/anyOf/0", "x")).to.equal(
      false
    );
    expect(validateAt("/$defs/d/anyOf/1", true)).to.equal(true);
    expect(() => validateAt("/properties/inputs", {})).to.throw();
    expect(() =>
      validateAt("/properties/inputs/properties/embedded/anyOf/0", 1)
    ).to.throw();
  });
});

describe("names with '#'", () => {
  const nullable = { anyOf: [{ type: "null" }, { type: "integer" }] };
  const document = ioSchema(
    {
      properties: {
        "in#1": nullable,
        "rec#": {
          type: "object",
          properties: {
            "a#b": { oneOf: [{ type: "string" }, { type: "integer" }] },
            "c#d": { if: { type: "string" }, then: { minLength: 2 } },
            "e#f": { type: "array", contains: { const: 1 } },
          },
        },
        ref: { $ref: "#/$defs/x%23y" },
      },
    },
    {
      $defs: {
        "x#y": { type: "integer", $anchor: "own" },
        "unused#": { type: "string" },
        taken: { $anchor: "ecc-location-1", type: "string" },
        "z#": { $ref: "#/$defs/x%23y" },
      },
    }
  );
  document.properties = {
    ...(document.properties as Record<string, unknown>),
    outputs: { type: "object", properties: { "x#y": nullable } },
  };

  it("accepts the schema and leaves it unchanged", async () => {
    const before = JSON.stringify(document);
    const result = await checkIoSchema(document);
    expect(result.errors).to.deep.equal([]);
    expect(JSON.stringify(document)).to.equal(before);
  });

  it("validates values under such names", async () => {
    const result = await checkIoSchema(document);
    if (!result.valid) throw new Error(JSON.stringify(result.errors));
    const { validateInputs } = result;
    const ok = {
      "in#1": null,
      "rec#": { "a#b": "s", "c#d": "ab", "e#f": [2, 1] },
      ref: 2,
    };
    expect(validateInputs(ok).valid).to.equal(true);
    const bad = {
      "in#1": "x",
      "rec#": { "a#b": true, "c#d": "a", "e#f": [2] },
      ref: "y",
    };
    const pointers = validateInputs(bad).errors.map(({ pointer }) => pointer);
    expect(pointers).to.include.members([
      "/in#1",
      "/rec#/a#b",
      "/rec#/c#d",
      "/rec#/e#f",
      "/ref",
    ]);
    expect(
      validateInputs({ ref: "y" }).errors.find(
        ({ pointer }) => pointer === "/ref"
      )
    ).to.include({ schemaPointer: "/$defs/x#y" });
  });

  it("validates at deciding locations under such names", async () => {
    const result = await checkIoSchema(document);
    if (!result.valid) throw new Error(JSON.stringify(result.errors));
    const at = (pointer: string, value: unknown) =>
      result.validateAt?.(pointer, value);
    const inputs = "/properties/inputs/properties";
    expect(at(`${inputs}/in#1/anyOf/1`, 3)).to.equal(true);
    expect(at(`${inputs}/in#1/anyOf/1`, "x")).to.equal(false);
    const rec = `${inputs}/rec#/properties`;
    expect(at(`${rec}/a#b/oneOf/0`, "s")).to.equal(true);
    expect(at(`${rec}/a#b/oneOf/0`, 1)).to.equal(false);
    expect(at(`${rec}/c#d/if`, "s")).to.equal(true);
    expect(at(`${rec}/c#d/if`, 1)).to.equal(false);
    expect(at(`${rec}/e#f/contains`, 1)).to.equal(true);
    expect(at(`${rec}/e#f/contains`, 2)).to.equal(false);
    expect(at("/properties/outputs/properties/x#y/anyOf/0", null)).to.equal(
      true
    );
  });

  it("validates outputs under such names", async () => {
    const result = await checkIoSchema(document);
    if (!result.valid || !result.validateOutputs) {
      throw new Error("The schema wasn't accepted.");
    }
    const { validateOutputs } = result;
    expect(validateOutputs({ "x#y": null }).valid).to.equal(true);
    expect(validateOutputs(3, "x#y").valid).to.equal(true);
    const { valid, errors } = validateOutputs("s", "x#y");
    expect(valid).to.equal(false);
    expect(errors.map(({ pointer }) => pointer)).to.include("/x#y");
  });
});

describe("references in annotation schemas", () => {
  const withContent = (ref: string) =>
    ioSchema(
      {
        properties: {
          config: {
            type: "string",
            contentMediaType: "application/json",
            contentSchema: { $ref: ref },
          },
        },
      },
      { $defs: { config: { type: "object" } } }
    );

  it("must resolve in contentSchema", async () => {
    expect((await checkIoSchema(withContent("#/$defs/config"))).valid).to.equal(
      true
    );
    expect(
      (await checkIoSchema(withContent("#/$defs/missing"))).valid
    ).to.equal(false);
  });

  it("are found inside embedded resources", async () => {
    const tabular = {
      $schema: PROFILE_ID,
      type: "object",
      properties: {
        inputs: {
          $id: "https://example.org/embedded-inputs.json",
          type: "object",
          properties: {
            t: {
              type: "string",
              "x-ga4gh-file": { kind: "file" },
              "x-ga4gh-tabular-schema": { type: "object" },
            },
            c: {
              type: "string",
              contentMediaType: "application/json",
              contentSchema: { type: "object" },
            },
          },
        },
      },
    };
    const result = await checkIoSchema(tabular);
    expect(result.errors).to.deep.equal([]);
    expect(result.valid).to.equal(true);
    const inDefs = ioSchema(
      { properties: { x: { $ref: "#/$defs/d" } } },
      {
        $defs: {
          d: {
            $id: "https://example.org/embedded-def.json",
            type: "string",
            contentMediaType: "application/json",
            contentSchema: { type: "object" },
          },
        },
      }
    );
    expect((await checkIoSchema(inDefs)).valid).to.equal(true);
  });

  it("are found under names with '#', and refer to such names", async () => {
    const named = ioSchema({
      properties: {
        "a#b": {
          type: "string",
          contentMediaType: "application/json",
          contentSchema: { type: "object" },
        },
      },
    });
    expect((await checkIoSchema(named)).errors).to.deep.equal([]);
    const referring = ioSchema(
      {
        properties: {
          c: {
            type: "string",
            contentMediaType: "application/json",
            contentSchema: { $ref: "#/$defs/a%23b" },
          },
          t: {
            type: "string",
            "x-ga4gh-file": { kind: "file" },
            "x-ga4gh-tabular-schema": { $ref: "#/$defs/a%23b" },
          },
        },
      },
      { $defs: { "a#b": { type: "object" } } }
    );
    expect((await checkIoSchema(referring)).errors).to.deep.equal([]);
  });
});

describe("validateOutputs", () => {
  const PROFILE = PROFILE_SCHEMA.$id as string;
  const withOutputs = {
    $schema: PROFILE,
    type: "object",
    properties: {
      inputs: { type: "object" },
      outputs: {
        type: "object",
        properties: {
          "a/b": { type: "integer" },
          "x#y%z~": { type: "integer" },
          count: { $ref: "#/$defs/count" },
        },
        required: ["count"],
      },
    },
    $defs: { count: { type: "integer", minimum: 0 } },
  };

  const validatorOf = async (document: unknown) => {
    const result = await checkIoSchema(document);
    if (!result.valid || !result.validateOutputs) {
      throw new Error("The schema wasn't accepted.");
    }
    return result.validateOutputs;
  };

  it("validates the outputs object against outputs", async () => {
    const validateOutputs = await validatorOf(withOutputs);
    expect(validateOutputs({ count: 2 })).to.deep.equal({
      valid: true,
      errors: [],
    });
    const { valid, errors } = validateOutputs({ count: -1, "a/b": "x" });
    expect(valid).to.equal(false);
    expect(errors.map(({ pointer }) => pointer).sort()).to.deep.equal([
      "/a~1b",
      "/count",
    ]);
    expect(validateOutputs({}).errors[0].pointer).to.equal("");
  });

  it("validates one output, with pointers into the outputs object", async () => {
    const validateOutputs = await validatorOf(withOutputs);
    expect(validateOutputs(-1, "count").errors[0].pointer).to.equal("/count");
    expect(validateOutputs("x", "a/b").errors[0].pointer).to.equal("/a~1b");
    expect(validateOutputs(3, "count").valid).to.equal(true);
    expect(validateOutputs("x", "x#y%z~").errors[0].pointer).to.equal(
      "/x#y%z~0"
    );
  });

  it("accepts outputs that the schema doesn't declare, and schemas without outputs", async () => {
    const validateOutputs = await validatorOf(withOutputs);
    expect(validateOutputs("anything", "other").valid).to.equal(true);
    const without = await validatorOf({
      $schema: PROFILE,
      type: "object",
      properties: { inputs: { type: "object" } },
    });
    expect(without({ x: 1 }).valid).to.equal(true);
    expect(without(1, "x").valid).to.equal(true);
  });
});
