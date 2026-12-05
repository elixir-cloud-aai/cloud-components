/* eslint-disable import/no-extraneous-dependencies */
import { expect } from "@open-wc/testing";
import {
  buildRunRequest,
  getBinding,
  toWorkflowParams,
  TranslationError,
  unsupportedBy,
} from "../bindings.js";
import { PROFILE_SCHEMA } from "../profile.js";
import { setIoSchemaValidator, getIoSchemaValidator } from "../validator.js";
import { WES_PARAMS_CASES } from "./fixtures/wes-params.js";

const PROFILE_ID = PROFILE_SCHEMA.$id as string;

/** An IO schema with a workflow block, inputs and `$defs`. */
const ioSchema = (
  inputs: Record<string, unknown>,
  workflow: Record<string, unknown> = {
    descriptor_type: "NFL",
    descriptor_type_version: "DSL2",
  },
  extra: Record<string, unknown> = {}
): Record<string, unknown> => ({
  $schema: PROFILE_ID,
  "x-ga4gh-workflow": workflow,
  type: "object",
  properties: { inputs: { type: "object", ...inputs } },
  ...extra,
});

/** The error that a promise rejects with. */
async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("The promise was fulfilled.");
}

describe("toWorkflowParams", () => {
  describe("test vectors (wes-params)", () => {
    for (const vector of WES_PARAMS_CASES) {
      it(`${vector.descriptorType}/${vector.name}`, async () => {
        const options = {
          allowedSchemes: vector.options?.allowedSchemes,
          allowAbsolutePaths: vector.options?.allowAbsolutePaths,
        };
        const result = toWorkflowParams(vector.schema, vector.values, options);
        if (vector.error) {
          const error = await rejection(result);
          expect(error).to.be.instanceOf(TranslationError);
          expect((error as TranslationError).pointer).to.equal(
            vector.error.pointer
          );
        } else {
          expect(await result).to.deep.equal(vector.workflow_params);
        }
      });
    }
  });

  it("doesn't change the values", async () => {
    const schema = ioSchema(
      {
        properties: {
          reads: { type: "string", "x-ga4gh-file": { kind: "file" } },
        },
      },
      { descriptor_type: "CWL", descriptor_type_version: "v1.2" }
    );
    const values = { reads: "https://data.example.org/a.bam" };
    await toWorkflowParams(schema, values);
    expect(values).to.deep.equal({ reads: "https://data.example.org/a.bam" });
  });

  it("doesn't insert defaults", async () => {
    const schema = ioSchema({
      properties: { threads: { type: "integer", default: 4 } },
    });
    expect(await toWorkflowParams(schema, {})).to.deep.equal({});
  });

  it("rejects two inputs that bind to one key", async () => {
    const schema = ioSchema({
      properties: {
        a: { type: "integer", "x-ga4gh-parameter": { name: "x" } },
        b: { type: "integer", "x-ga4gh-parameter": { name: "x" } },
      },
    });
    const error = await rejection(toWorkflowParams(schema, { a: 1, b: 2 }));
    expect((error as TranslationError).pointer).to.equal("/b");
  });

  it("rejects values that aren't an object", async () => {
    const schema = ioSchema({}, undefined);
    schema.properties = { inputs: {} };
    const error = await rejection(toWorkflowParams(schema, [1]));
    expect(error).to.be.instanceOf(TranslationError);
  });

  it("rejects values that aren't JSON", async () => {
    const schema = ioSchema({});
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    for (const values of [{ a: Infinity }, { a: () => 1 }, { a: cyclic }]) {
      // eslint-disable-next-line no-await-in-loop
      const error = await rejection(toWorkflowParams(schema, values));
      expect(error).to.be.instanceOf(TranslationError);
      expect((error as TranslationError).pointer.startsWith("/a")).to.equal(
        true
      );
    }
  });

  it("uses the schema's error message", async () => {
    const schema = ioSchema({
      properties: {
        id: {
          type: "string",
          pattern: "^S[0-9]+$",
          "x-ga4gh-error-message": "Sample ids look like S1.",
        },
      },
    });
    const error = await rejection(toWorkflowParams(schema, { id: "x" }));
    expect((error as TranslationError).message).to.equal(
      "Sample ids look like S1."
    );
    expect((error as TranslationError).pointer).to.equal("/id");
  });

  it("follows references to the root's own $id", async () => {
    const schema = ioSchema(
      {
        properties: {
          reads: { $ref: "https://example.org/io/1.0.0#/$defs/file" },
        },
      },
      { descriptor_type: "CWL", descriptor_type_version: "v1.2" },
      {
        $id: "https://example.org/io/1.0.0",
        $defs: { file: { type: "string", "x-ga4gh-file": { kind: "file" } } },
      }
    );
    expect(
      await toWorkflowParams(schema, { reads: "https://d.example.org/a" })
    ).to.deep.equal({
      reads: { class: "File", location: "https://d.example.org/a" },
    });
  });

  it("names the input by the parameter of a matching union branch", async () => {
    const schema = ioSchema({
      properties: {
        n: {
          anyOf: [
            { type: "string", "x-ga4gh-parameter": { name: "label" } },
            { type: "integer", "x-ga4gh-parameter": { name: "count" } },
          ],
        },
      },
    });
    expect(await toWorkflowParams(schema, { n: 3 })).to.deep.equal({
      count: 3,
    });
    expect(await toWorkflowParams(schema, { n: "a" })).to.deep.equal({
      label: "a",
    });
  });

  it("applies unevaluatedItems, prefixItems and patternProperties", async () => {
    const file = { type: "string", "x-ga4gh-file": { kind: "file" } };
    const schema = ioSchema(
      {
        properties: {
          pair: {
            type: "array",
            prefixItems: [{ type: "integer" }],
            unevaluatedItems: file,
          },
          map: { type: "object", patternProperties: { "^f_": file } },
        },
      },
      { descriptor_type: "CWL", descriptor_type_version: "v1.2" }
    );
    expect(
      await toWorkflowParams(schema, {
        pair: [1, "drs://d.example.org/a"],
        map: { f_x: "drs://d.example.org/b", other: "text" },
      })
    ).to.deep.equal({
      pair: [1, { class: "File", location: "drs://d.example.org/a" }],
      map: {
        f_x: { class: "File", location: "drs://d.example.org/b" },
        other: "text",
      },
    });
  });

  it("checks file references in the items of a contains match", async () => {
    const schema = ioSchema({
      properties: {
        list: {
          type: "array",
          contains: {
            type: "string",
            pattern: "^drs:",
            "x-ga4gh-file": { kind: "file", schemes: ["drs"] },
          },
        },
      },
    });
    expect(
      await toWorkflowParams(schema, { list: ["drs://a/b", "plain"] })
    ).to.deep.equal({ list: ["drs://a/b", "plain"] });
    const other = ioSchema({
      properties: {
        list: {
          type: "array",
          contains: {
            type: "string",
            pattern: "^[a-z]+:",
            "x-ga4gh-file": { kind: "file", schemes: ["drs"] },
          },
        },
      },
    });
    const error = await rejection(
      toWorkflowParams(other, { list: ["drs://a/b", "https://a/b"] })
    );
    expect(error).to.be.instanceOf(TranslationError);
    expect((error as TranslationError).path).to.deep.equal(["list", 1]);
  });

  it("rejects values nested too deeply, without overflowing", async () => {
    const schema = ioSchema({ properties: { deep: {} } });
    let deep: unknown = "leaf";
    for (let i = 0; i < 20000; i += 1) deep = [deep];
    const error = await rejection(toWorkflowParams(schema, { deep }));
    expect(error).to.be.instanceOf(TranslationError);
    expect((error as Error).message).to.contain("nested");
    expect((error as TranslationError).path.length).to.be.greaterThan(64);
  });

  it("rejects different parameter names for one input", async () => {
    const schema = ioSchema({
      properties: {
        a: { type: "string", "x-ga4gh-parameter": { name: "x" } },
      },
      allOf: [{ properties: { a: { "x-ga4gh-parameter": { name: "y" } } } }],
    });
    const error = await rejection(toWorkflowParams(schema, { a: "v" }));
    expect(error).to.be.instanceOf(TranslationError);
    expect((error as TranslationError).path).to.deep.equal(["a"]);
  });

  it("rejects file references of different kinds at one value", async () => {
    const schema = ioSchema(
      {
        properties: {
          x: {
            allOf: [
              { type: "string", "x-ga4gh-file": { kind: "file" } },
              { type: "string", "x-ga4gh-file": { kind: "directory" } },
            ],
          },
        },
      },
      { descriptor_type: "CWL", descriptor_type_version: "v1.2" }
    );
    const error = await rejection(toWorkflowParams(schema, { x: "drs://a/b" }));
    expect((error as TranslationError).pointer).to.equal("/x");
  });

  it("rejects $dynamicRef", async () => {
    const schema = ioSchema(
      { properties: { x: { $ref: "#/$defs/d" } } },
      undefined,
      { $defs: { d: { $dynamicRef: "#/$defs/e" }, e: { type: "integer" } } }
    );
    const error = await rejection(toWorkflowParams(schema, { x: 1 }));
    expect(error).to.be.instanceOf(TranslationError);
  });

  it("rejects references inside embedded resources", async () => {
    const schema = ioSchema(
      {
        properties: {
          x: {
            $id: "https://example.org/inner",
            $defs: { s: { type: "string" } },
            $ref: "#/$defs/s",
          },
        },
      },
      undefined
    );
    const error = await rejection(toWorkflowParams(schema, { x: "a" }));
    expect(error).to.be.instanceOf(TranslationError);
  });

  it("rejects references to embedded resources", async () => {
    // The embedded resource's own `#/$defs/f` is a file reference; the
    // root's `#/$defs/f` isn't: following the root would skip the checks
    const schema = ioSchema(
      { properties: { a: { $ref: "#/$defs/emb" } } },
      { descriptor_type: "CWL", descriptor_type_version: "v1.2" },
      {
        $defs: {
          emb: {
            $id: "https://example.org/emb.json",
            $ref: "#/$defs/f",
            $defs: {
              f: { type: "string", "x-ga4gh-file": { kind: "file" } },
            },
          },
          f: { type: "string" },
        },
      }
    );
    const error = await rejection(
      toWorkflowParams(schema, { a: "../../etc/passwd" })
    );
    expect(error).to.be.instanceOf(TranslationError);
  });

  it("rejects conditional subschemas outside schema keywords", async () => {
    const schema = ioSchema(
      { properties: { a: { $ref: "#/x-lib/s" } } },
      undefined,
      { "x-lib": { s: { anyOf: [{ type: "integer" }, { type: "string" }] } } }
    );
    const error = await rejection(toWorkflowParams(schema, { a: 1 }));
    expect(error).to.be.instanceOf(TranslationError);
  });

  it("keeps a member named __proto__ as a key", async () => {
    const schema = ioSchema({});
    const params = await toWorkflowParams(
      schema,
      JSON.parse('{"__proto__": {"x": 1}}')
    );
    expect(Object.keys(params)).to.deep.equal(["__proto__"]);
    expect(Object.getPrototypeOf(params)).to.equal(Object.prototype);
  });

  it("rejects a forbidden scheme on the allow-list", async () => {
    const schema = ioSchema({});
    const error = await rejection(
      toWorkflowParams(schema, {}, { allowedSchemes: ["https", "file"] })
    );
    expect(error).to.be.instanceOf(TranslationError);
    expect((error as Error).message).to.contain("forbidden schemes: file");
  });

  it("rejects schemas that aren't valid IO schemas", async () => {
    const error = await rejection(toWorkflowParams({ $schema: "x" }, {}));
    expect(error).to.be.instanceOf(TranslationError);
  });

  it("rejects a validator without subschema checks", async () => {
    const previous = getIoSchemaValidator();
    setIoSchemaValidator({
      async check(document) {
        const result = await previous.check(document);
        return result.valid
          ? {
              valid: true,
              errors: [],
              validateInputs: result.validateInputs,
            }
          : result;
      },
    });
    try {
      const error = await rejection(toWorkflowParams(ioSchema({}), {}));
      expect(error).to.be.instanceOf(TranslationError);
    } finally {
      setIoSchemaValidator(previous);
    }
  });
});

describe("getBinding", () => {
  it("takes the workflow block", () => {
    expect(
      getBinding(ioSchema({}, { descriptor_type: "WDL", entry_point: "wf" }), {
        descriptorTypeVersion: "1.0",
      })
    ).to.deep.equal({
      descriptorType: "WDL",
      descriptorTypeVersion: "1.0",
      entryPoint: "wf",
    });
  });

  it("rejects given fields that differ from the schema", () => {
    expect(() =>
      getBinding(ioSchema({}), { descriptorTypeVersion: "DSL1" })
    ).to.throw(TranslationError);
  });

  it("rejects unknown descriptor types, GALAXY and WDL without entry point", () => {
    expect(() => getBinding(ioSchema({}, {}))).to.throw(TranslationError);
    expect(() =>
      getBinding(ioSchema({}, { descriptor_type: "GALAXY" }))
    ).to.throw(TranslationError);
    expect(() => getBinding(ioSchema({}, { descriptor_type: "WDL" }))).to.throw(
      TranslationError
    );
  });
});

describe("buildRunRequest", () => {
  const url =
    "https://trs.example.org/tools/t/versions/1/PLAIN_CWL/descriptor/main.cwl";

  it("builds the request with the type, version and URL", async () => {
    const schema = ioSchema({ properties: { n: { type: "integer" } } });
    expect(
      await buildRunRequest(schema, { n: 1 }, { workflowUrl: url })
    ).to.deep.equal({
      workflow_params: { n: 1 },
      workflow_type: "NFL",
      workflow_type_version: "DSL2",
      workflow_url: url,
    });
  });

  it("takes the version from TRS if the schema has none", async () => {
    const schema = ioSchema({}, { descriptor_type: "SMK" });
    const request = await buildRunRequest(
      schema,
      {},
      { workflowUrl: url, binding: { descriptorTypeVersion: "8" } }
    );
    expect(request.workflow_type_version).to.equal("8");
  });

  it("rejects an unknown version", async () => {
    const schema = ioSchema({}, { descriptor_type: "SMK" });
    const error = await rejection(
      buildRunRequest(schema, {}, { workflowUrl: url })
    );
    expect(error).to.be.instanceOf(TranslationError);
  });

  it("appends a CWL entry point as the fragment", async () => {
    const schema = ioSchema(
      {},
      {
        descriptor_type: "CWL",
        descriptor_type_version: "v1.2",
        entry_point: "#main",
      }
    );
    const request = await buildRunRequest(schema, {}, { workflowUrl: url });
    expect(request.workflow_url).to.equal(`${url}#main`);
    const error = await rejection(
      buildRunRequest(schema, {}, { workflowUrl: `${url}#other` })
    );
    expect(error).to.be.instanceOf(TranslationError);
  });
});

describe("unsupportedBy", () => {
  const serviceInfo = {
    workflow_type_versions: {
      NFL: { workflow_type_version: ["DSL2"] },
      CWL: { workflow_type_version: [] },
    },
  };

  it("accepts listed types and versions, and any version of an empty list", () => {
    expect(
      unsupportedBy(serviceInfo, {
        descriptorType: "NFL",
        descriptorTypeVersion: "DSL2",
      })
    ).to.equal(null);
    expect(unsupportedBy(serviceInfo, { descriptorType: "NFL" })).to.equal(
      null
    );
    expect(
      unsupportedBy(serviceInfo, {
        descriptorType: "CWL",
        descriptorTypeVersion: "v1.2",
      })
    ).to.equal(null);
  });

  it("refuses other types and versions", () => {
    expect(unsupportedBy(serviceInfo, { descriptorType: "WDL" })).to.match(
      /doesn't run WDL/
    );
    expect(
      unsupportedBy(serviceInfo, {
        descriptorType: "NFL",
        descriptorTypeVersion: "DSL1",
      })
    ).to.match(/runs DSL2/);
  });
});
