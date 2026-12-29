/* eslint-disable import/no-extraneous-dependencies */
import { expect } from "@open-wc/testing";
import {
  displaySchema,
  matchGlob,
  NormalisationError,
  normaliseOutputs,
  secondaryName,
} from "../outputs.js";
import { PROFILE_SCHEMA } from "../profile.js";
import { getIoSchemaValidator, setIoSchemaValidator } from "../validator.js";
import { WES_OUTPUTS_CASES } from "./fixtures/wes-outputs.js";

const PROFILE_ID = PROFILE_SCHEMA.$id as string;

/** An IO schema with the given outputs. */
const ioSchema = (
  outputs: Record<string, unknown> | undefined,
  extra: Record<string, unknown> = {}
): Record<string, unknown> => ({
  $schema: PROFILE_ID,
  type: "object",
  properties: {
    inputs: { type: "object" },
    ...(outputs ? { outputs: { type: "object", ...outputs } } : {}),
  },
  ...extra,
});

const FILE = { type: "string", "x-ga4gh-file": { kind: "file" } };

/** The error that a promise rejects with. */
async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("The promise was fulfilled.");
}

const sortedKeys = (value: Record<string, unknown>) =>
  Object.keys(value).sort();

describe("normaliseOutputs", () => {
  describe("test vectors (wes-outputs)", () => {
    for (const vector of WES_OUTPUTS_CASES) {
      it(vector.name, async () => {
        const result = normaliseOutputs(
          vector.schema,
          vector.run_log,
          vector.options ?? {}
        );
        if (vector.error) {
          expect(await rejection(result)).to.be.instanceOf(NormalisationError);
          return;
        }
        const { expected } = vector;
        if (!expected) throw new Error("The vector has no expected result.");
        const actual = await result;
        expect(actual.conformance).to.equal(expected.conformance);
        expect(actual.outputs).to.deep.equal(expected.outputs);
        expect(sortedKeys(actual.removed)).to.deep.equal(
          expected.removed ?? []
        );
        expect(actual.ambiguous).to.deep.equal(expected.ambiguous ?? {});
        expect(
          actual.unconverted.map(({ output }) => output).sort()
        ).to.deep.equal(expected.unconverted ?? []);
        expect(sortedKeys(actual.undeclared)).to.deep.equal(
          expected.undeclared ?? []
        );
        expect(actual.unmatchedFiles).to.deep.equal(
          expected.unmatchedFiles ?? []
        );
        expect(actual.skippedFiles.map(({ entry }) => entry)).to.deep.equal(
          expected.skippedFiles ?? []
        );
      });
    }
  });

  it("rejects a schema that doesn't conform to the profile", async () => {
    const error = await rejection(
      normaliseOutputs(
        { $schema: PROFILE_ID, type: "array" },
        {
          state: "COMPLETE",
        }
      )
    );
    expect(error).to.be.instanceOf(NormalisationError);
    expect((error as NormalisationError).schemaErrors.length).to.be.above(0);
  });

  it("rejects a run that hasn't ended, and a run log that isn't an object", async () => {
    const schema = ioSchema({ properties: { r: FILE } });
    for (const runLog of [{ state: "RUNNING" }, {}, null, []]) {
      // eslint-disable-next-line no-await-in-loop
      const error = await rejection(normaliseOutputs(schema, runLog));
      expect(error).to.be.instanceOf(NormalisationError);
    }
  });

  it("rejects outputs of an unsupported shape and inconsistent options", async () => {
    const schema = ioSchema({ properties: { r: FILE } });
    const cases: [unknown, Record<string, unknown>][] = [
      [{ state: "COMPLETE", outputs: "out.txt" }, {}],
      [{ state: "COMPLETE" }, { outputDir: "out" }],
      [{ state: "COMPLETE" }, { outputDir: "s3://b/out?x=1" }],
      [{ state: "COMPLETE" }, { localDir: "/data" }],
      [{ state: "COMPLETE" }, { outputDir: "s3://b/o", localDir: "data" }],
      [{ state: "COMPLETE" }, { files: "a.txt" }],
      [{ state: "COMPLETE" }, { files: ["a.txt"] }],
    ];
    for (const [runLog, options] of cases) {
      // eslint-disable-next-line no-await-in-loop
      const error = await rejection(normaliseOutputs(schema, runLog, options));
      expect(error, JSON.stringify(options)).to.be.instanceOf(
        NormalisationError
      );
    }
  });

  it("rejects outputs with the same name in the engine", async () => {
    const schema = ioSchema({
      properties: {
        a: { ...FILE, "x-ga4gh-parameter": { name: "x" } },
        x: FILE,
      },
    });
    const error = await rejection(
      normaliseOutputs(schema, { state: "COMPLETE", outputs: {} })
    );
    expect(error).to.be.instanceOf(NormalisationError);
  });

  it("validates file references: absolute URIs with one of the schemes", async () => {
    const schema = ioSchema(
      {
        properties: {
          r: {
            type: "string",
            "x-ga4gh-file": { kind: "file", schemes: ["s3"] },
          },
          list: { type: "array", items: { $ref: "#/$defs/file" } },
        },
      },
      { $defs: { file: FILE } }
    );
    const result = await normaliseOutputs(schema, {
      state: "COMPLETE",
      outputs: { r: "https://data.example.org/r.txt", list: [{ a: 1 }] },
    });
    expect(result.conformance).to.equal("non-conformant");
    expect(result.outputs.r).to.equal("https://data.example.org/r.txt");
    expect(result.errors.map(({ pointer }) => pointer)).to.deep.equal([
      "/list/0",
      "/r",
    ]);
    expect(result.errors.map(({ output }) => output)).to.deep.equal([
      "list",
      "r",
    ]);
  });

  it("reports an error of the whole object without an output", async () => {
    const schema = ioSchema({ properties: { r: FILE }, required: ["r"] });
    const result = await normaliseOutputs(schema, {
      state: "COMPLETE",
      outputs: {},
    });
    expect(result.conformance).to.equal("non-conformant");
    expect(result.errors[0].output).to.equal(null);
    expect(result.errors[0].pointer).to.equal("");
  });

  it("takes everything as undeclared from a schema without outputs", async () => {
    const result = await normaliseOutputs(ioSchema(undefined), {
      state: "COMPLETE",
      outputs: { report: "s3://b/r.html" },
    });
    expect(result.conformance).to.equal("conformant");
    expect(result.outputs).to.deep.equal({});
    expect(result.undeclared).to.deep.equal({ report: "s3://b/r.html" });
  });

  it("converts paths in records, files keyed by name and single branches", async () => {
    const schema = ioSchema(
      {
        properties: {
          rec: {
            type: "object",
            properties: { f: { anyOf: [{ type: "null" }, FILE] }, n: {} },
          },
          keyed: { type: "object", additionalProperties: FILE },
          ref: { $ref: "https://example.org/s#/$defs/file" },
        },
      },
      {
        $id: "https://example.org/s",
        $defs: { file: FILE },
      }
    );
    const result = await normaliseOutputs(
      schema,
      {
        state: "COMPLETE",
        outputs: {
          rec: { f: "/work/out/a b.txt", n: null },
          keyed: { s1: "file:///work/out/s1.tsv", s2: null },
          ref: { class: "File", path: "x/y.txt" },
        },
      },
      { outputDir: "s3://bucket/run/", localDir: "/work/out/" }
    );
    expect(result.outputs.rec).to.deep.equal({
      f: "s3://bucket/run/a%20b.txt",
      n: null,
    });
    expect(result.outputs.keyed).to.deep.equal({
      s1: "s3://bucket/run/s1.tsv",
      s2: null,
    });
    expect(result.outputs.ref).to.equal("s3://bucket/run/x/y.txt");
    // null in an object is kept, for validation to report
    expect(result.conformance).to.equal("non-conformant");
  });

  it("reports values that can't be given as URIs", async () => {
    const schema = ioSchema({
      properties: {
        a: FILE,
        b: FILE,
        c: FILE,
        d: FILE,
        e: FILE,
        f: FILE,
        g: FILE,
      },
    });
    const result = await normaliseOutputs(
      schema,
      {
        state: "COMPLETE",
        outputs: {
          a: "C:\\data\\r.html",
          b: "/other/r.html",
          c: "file://host/work/r.html",
          d: { class: "File" },
          e: "file:///work/%E0%A4%A.txt",
          f: "file:///work/%C3%28.txt",
          g: "../r.html",
        },
      },
      { outputDir: "s3://bucket/run", localDir: "/work" }
    );
    expect(result.unconverted.map(({ output }) => output)).to.deep.equal([
      "a",
      "b",
      "c",
      "d",
      "e",
      "f",
      "g",
    ]);
    expect(result.outputs).to.deep.equal({});
  });

  it("reports a relative path without an output directory", async () => {
    const result = await normaliseOutputs(
      ioSchema({ properties: { a: FILE } }),
      { state: "COMPLETE", outputs: { a: "r.html" } }
    );
    expect(result.unconverted[0].reason).to.match(/no output directory/);
  });

  it("drops WESkit's presigned URLs unless the schema declares S3", async () => {
    const outputs = {
      filesystem: ["r.html"],
      S3: ["https://b.example.org/r.html?Signature=secret"],
    };
    const withoutS3 = await normaliseOutputs(
      ioSchema({
        properties: { r: { ...FILE, "x-ga4gh-output-glob": "*.html" } },
      }),
      { state: "COMPLETE", outputs },
      { outputDir: "s3://bucket/run" }
    );
    expect(withoutS3.outputs).to.deep.equal({ r: "s3://bucket/run/r.html" });
    expect(JSON.stringify(withoutS3)).not.to.contain("secret");

    const withS3 = await normaliseOutputs(
      ioSchema({ properties: { S3: { type: "array" } } }),
      { state: "COMPLETE", outputs }
    );
    expect(withS3.outputs.S3).to.deep.equal(outputs.S3);
    expect(withS3.undeclared).to.have.property("filesystem");
  });

  it("checks listed paths and URIs", async () => {
    const schema = ioSchema({
      properties: {
        all: {
          type: "array",
          items: FILE,
          "x-ga4gh-output-glob": "**",
        },
      },
    });
    const files = [
      "ok/a.txt",
      "/abs.txt",
      "a//b.txt",
      "./a.txt",
      "a/../b.txt",
      "a\\b.txt",
      "a\u0007.txt",
      "c:d/e.txt",
      "\uD800.txt",
      42,
      { name: "x" },
      "s3://bucket/run/ok/b%20c.txt",
      "s3://bucket/run/x%2F..%2Fy.txt",
      "s3://bucket/run/q.txt?x=1",
      "s3://user:pw@bucket/run/elsewhere.txt#f",
      "s3://other/run/a.txt",
      "s3://bucket/run/bad%zz.txt",
      "s3://bucket/run/bad%C3%28.txt",
    ];
    const result = await normaliseOutputs(
      schema,
      { state: "COMPLETE" },
      { outputDir: "s3://bucket/run", files }
    );
    expect(result.outputs.all).to.deep.equal([
      "s3://bucket/run/ok/a.txt",
      "s3://bucket/run/ok/b%20c.txt",
    ]);
    expect(result.skippedFiles.map(({ entry }) => entry)).to.deep.equal([
      "/abs.txt",
      "a//b.txt",
      "./a.txt",
      "a/../b.txt",
      "a\\b.txt",
      "a\u0007.txt",
      "c:d/e.txt",
      "\uD800.txt",
      42,
      { type: "object" },
      "s3://bucket/run/x%2F..%2Fy.txt",
      "s3://bucket/run/q.txt",
      "s3://bucket/run/elsewhere.txt",
      "s3://other/run/a.txt",
      "s3://bucket/run/bad%zz.txt",
      "s3://bucket/run/bad%C3%28.txt",
    ]);
  });

  it("encodes every character but the unreserved ones", async () => {
    const schema = ioSchema({
      properties: { r: { ...FILE, "x-ga4gh-output-glob": "*" } },
    });
    const result = await normaliseOutputs(
      schema,
      { state: "COMPLETE" },
      { outputDir: "s3://bucket/run", files: ["s 1#!'()*~é.tsv"] }
    );
    expect(result.outputs.r).to.equal(
      "s3://bucket/run/s%201%23%21%27%28%29%2A~%C3%A9.tsv"
    );
  });

  it("finds directories that contain listed files", async () => {
    const schema = ioSchema({
      properties: {
        dirs: {
          type: "array",
          items: { type: "string", "x-ga4gh-file": { kind: "directory" } },
          "x-ga4gh-output-glob": "results/*",
        },
      },
    });
    const result = await normaliseOutputs(
      schema,
      { state: "COMPLETE" },
      {
        outputDir: "s3://bucket/run",
        files: ["results/b/x.txt", "results/a/y/z.txt", "other.txt"],
      }
    );
    expect(result.outputs.dirs).to.deep.equal([
      "s3://bucket/run/results/a",
      "s3://bucket/run/results/b",
    ]);
    expect(result.unmatchedFiles).to.deep.equal(["s3://bucket/run/other.txt"]);
  });

  it("sorts by code points, not by UTF-16 code units", async () => {
    const schema = ioSchema({
      properties: {
        all: { type: "array", items: FILE, "x-ga4gh-output-glob": "*" },
      },
    });
    const result = await normaliseOutputs(
      schema,
      { state: "COMPLETE" },
      { outputDir: "s3://b/r", files: ["\uFF5E.txt", "\u{1F600}.txt"] }
    );
    expect(result.outputs.all).to.deep.equal([
      "s3://b/r/%EF%BD%9E.txt",
      "s3://b/r/%F0%9F%98%80.txt",
    ]);
  });

  it("doesn't change the schema or the run log", async () => {
    const schema = ioSchema({ properties: { r: FILE } });
    const runLog = { state: "COMPLETE", outputs: { r: "x.txt", S3: [] } };
    const copies = JSON.stringify([schema, runLog]);
    await normaliseOutputs(schema, runLog, { outputDir: "s3://b/r" });
    expect(JSON.stringify([schema, runLog])).to.equal(copies);
  });

  it("keeps members named __proto__", async () => {
    const schema = ioSchema({
      properties: { rec: { type: "object", additionalProperties: FILE } },
    });
    const outputs = JSON.parse('{"rec": {"__proto__": "s3://b/r/a.txt"}}');
    const result = await normaliseOutputs(schema, {
      state: "COMPLETE",
      outputs,
    });
    expect(
      Object.prototype.hasOwnProperty.call(result.outputs.rec, "__proto__")
    ).to.equal(true);
  });

  it("needs a validator that validates outputs", async () => {
    const original = getIoSchemaValidator();
    setIoSchemaValidator({
      check: async () => ({
        valid: true,
        errors: [],
        validateInputs: () => ({ valid: true, errors: [] }),
      }),
    });
    try {
      const error = await rejection(
        normaliseOutputs(ioSchema({ properties: {} }), { state: "COMPLETE" })
      );
      expect(error).to.be.instanceOf(NormalisationError);
    } finally {
      setIoSchemaValidator(original);
    }
  });
});

describe("normaliseOutputs shapes", () => {
  const LOCAL = { outputDir: "s3://b/r", localDir: "/out" };
  /** The normalised outputs of a run with one output, `r`. */
  const normaliseOne = (
    output: Record<string, unknown>,
    value: unknown,
    $defs: Record<string, unknown> = {},
    options: Record<string, unknown> = LOCAL
  ) =>
    normaliseOutputs(
      ioSchema(
        { properties: { r: output } },
        { $defs: { file: FILE, ...$defs } }
      ),
      { state: "COMPLETE", outputs: { r: value } },
      options
    );
  const REF = { $ref: "#/$defs/file" };

  const converted: [
    string,
    Record<string, unknown>,
    Record<string, unknown>
  ][] = [
    [
      "allOf next to a $ref without a shape",
      { $ref: "#/$defs/text", allOf: [REF] },
      { text: { type: "string" } },
    ],
    [
      "a single branch next to a $ref",
      { $ref: "#/$defs/text", anyOf: [REF, { type: "null" }] },
      { text: { type: "string" } },
    ],
    [
      "allOf in a single branch",
      { oneOf: [{ allOf: [REF] }, { type: "null" }] },
      {},
    ],
    [
      "allOf next to a union",
      { anyOf: [{ minLength: 1 }, { maxLength: 99 }], allOf: [REF] },
      {},
    ],
    ["the same definition twice", { allOf: [REF, REF] }, {}],
    [
      "a single branch, not the items of allOf",
      {
        anyOf: [REF, { type: "null" }],
        allOf: [{ items: { minLength: 1 } }],
      },
      {},
    ],
  ];
  for (const [name, output, defs] of converted) {
    it(`converts files behind ${name}`, async () => {
      const result = await normaliseOne(output, "/out/a.txt", defs);
      expect(result.outputs.r).to.equal("s3://b/r/a.txt");
    });
  }

  // Unions with a branch that allows more than null
  const kept: [string, unknown][] = [
    ["whose type has null and another type", { type: ["null", "integer"] }],
    ["without a type", { title: "Anything" }],
    ["that is true", true],
  ];
  for (const [name, branch] of kept) {
    it(`keeps values of unions with a branch ${name}`, async () => {
      const result = await normaliseOne({ anyOf: [REF, branch] }, "/out/a.txt");
      expect(result.outputs.r).to.equal("/out/a.txt");
    });
  }

  it("converts files behind allOf in lists, records and files by name", async () => {
    const file = { title: "A file", allOf: [REF] };
    const list = await normaliseOne({ type: "array", items: file }, [
      "/out/a.txt",
      null,
    ]);
    expect(list.outputs.r).to.deep.equal(["s3://b/r/a.txt"]);
    const record = await normaliseOne(
      { type: "object", properties: { f: file }, additionalProperties: file },
      { f: "/out/a.txt", g: "/out/b.txt" }
    );
    expect(record.outputs.r).to.deep.equal({
      f: "s3://b/r/a.txt",
      g: "s3://b/r/b.txt",
    });
  });

  it("keeps values of tuples, also behind allOf", async () => {
    const tuple = { type: "array", prefixItems: [FILE] };
    const result = await normaliseOne({ allOf: [tuple] }, ["/out/a.txt"]);
    expect(result.outputs.r).to.deep.equal(["/out/a.txt"]);
    expect(result.errors.map(({ pointer }) => pointer)).to.deep.equal(["/r/0"]);
  });

  it("checks file references next to a $ref", async () => {
    const s3Only = { "x-ga4gh-file": { kind: "file", schemes: ["s3"] } };
    const result = await normaliseOne(
      { $ref: "#/$defs/text", allOf: [{ type: "string", ...s3Only }] },
      "https://example.org/a.txt",
      { text: { type: "string" } }
    );
    expect(result.conformance).to.equal("non-conformant");
    expect(result.errors.map(({ pointer }) => pointer)).to.deep.equal(["/r"]);
  });

  it("visits cycles and shared definitions once", async () => {
    const defs: Record<string, unknown> = {
      loop: { allOf: [{ $ref: "#/$defs/loop" }, REF] },
      d0: REF,
    };
    // 2^60 ways to the file
    for (let i = 1; i <= 60; i += 1) {
      const ref = { $ref: `#/$defs/d${i - 1}` };
      defs[`d${i}`] = { allOf: [ref, { ...ref }] };
    }
    // The validator, which isn't bounded, is left out
    const original = getIoSchemaValidator();
    const valid = () => ({ valid: true, errors: [] });
    setIoSchemaValidator({
      check: async () => ({
        ...valid(),
        validateInputs: valid,
        validateOutputs: valid,
      }),
    });
    try {
      for (const name of ["loop", "d60"]) {
        // eslint-disable-next-line no-await-in-loop
        const result = await normaliseOne(
          { $ref: `#/$defs/${name}` },
          "/out/a.txt",
          defs,
          { ...LOCAL, files: ["a.txt"] }
        );
        expect(result.outputs.r, name).to.equal("s3://b/r/a.txt");
        expect(result.unmatchedFiles, name).to.deep.equal([]);
      }
    } finally {
      setIoSchemaValidator(original);
    }
  });

  it("takes the root directory as the output directory", async () => {
    const directory = { type: "string", "x-ga4gh-file": { kind: "directory" } };
    const result = await normaliseOne(
      directory,
      "/",
      {},
      {
        outputDir: "s3://b/r/",
        localDir: "/",
      }
    );
    expect(result.outputs.r).to.equal("s3://b/r");
  });

  it("finds listed files in the place of file references only", async () => {
    const uri = (name: string) => `s3://b/r/${name}.txt`;
    const options = {
      ...LOCAL,
      files: ["a", "b", "c", "d", "e", "f"].map((name) => `${name}.txt`),
    };
    const result = await normaliseOne(
      {
        oneOf: [
          {
            type: "object",
            properties: {
              tuple: {
                type: "array",
                prefixItems: [REF, { type: "string" }],
                items: { allOf: [REF] },
              },
              text: { type: "string" },
            },
            additionalProperties: { anyOf: [REF, { type: "integer" }] },
          },
          { type: "array", items: REF },
        ],
      },
      {
        tuple: [uri("a"), uri("b"), uri("c")],
        text: uri("d"),
        other: uri("e"),
      },
      {},
      options
    );
    expect(result.conformance).to.equal("conformant");
    expect(result.unmatchedFiles).to.deep.equal([uri("b"), uri("d"), uri("f")]);
  });
});

describe("normaliseOutputs limits", () => {
  it("reads a schema as often for many values as for one", async () => {
    const original = getIoSchemaValidator();
    const valid = () => ({ valid: true, errors: [] });
    setIoSchemaValidator({
      check: async () => ({
        ...valid(),
        validateInputs: valid,
        validateOutputs: valid,
      }),
    });
    /** How often the properties are listed and the reference is read. */
    const reads = async (values: unknown[]) => {
      const count = { properties: 0, reference: 0 };
      const properties = new Proxy(
        { p: FILE },
        {
          ownKeys: (target) => {
            count.properties += 1;
            return Reflect.ownKeys(target);
          },
        }
      );
      const reference = {
        get $ref() {
          count.reference += 1;
          return "#/$defs/file";
        },
      };
      const items = {
        type: "object",
        properties,
        additionalProperties: { allOf: [reference] },
      };
      await normaliseOutputs(
        ioSchema(
          { properties: { r: { type: "array", items } } },
          { $defs: { file: FILE } }
        ),
        { state: "COMPLETE", outputs: { r: values } }
      );
      return count;
    };
    try {
      for (const value of [{}, { p: "s3://b/p" }, { other: "s3://b/o" }]) {
        // eslint-disable-next-line no-await-in-loop
        const one = await reads([value]);
        // eslint-disable-next-line no-await-in-loop
        const many = await reads(Array(50).fill(value));
        expect(many, JSON.stringify(value)).to.deep.equal(one);
      }
    } finally {
      setIoSchemaValidator(original);
    }
  });

  it("reports deeply nested values without exhausting the stack", async () => {
    let deep: unknown = ["x"];
    for (let i = 0; i < 6000; i += 1) deep = [deep];
    const result = await normaliseOutputs(
      ioSchema({ properties: { r: { type: "array", items: FILE } } }),
      { state: "COMPLETE", outputs: { r: deep } }
    );
    expect(result.unconverted.map(({ output }) => output)).to.deep.equal(["r"]);
  });
});

describe("displaySchema", () => {
  it("doesn't change the document, which can be frozen", async () => {
    const freeze = <T>(value: T): T => {
      if (typeof value === "object" && value !== null) {
        Object.values(value).forEach(freeze);
        Object.freeze(value);
      }
      return value;
    };
    const file = { $ref: "#/$defs/file" };
    const outputs = {
      keyed: {
        type: "object",
        additionalProperties: { anyOf: [file, { type: "null" }] },
      },
      list: { type: "array", items: { allOf: [file, { maxLength: 5 }] } },
    };
    const document = freeze(
      ioSchema({ properties: outputs }, { $defs: { file: FILE } })
    );
    const copy = JSON.stringify(document);
    const shown = Object.values(outputs).map((o) => displaySchema(document, o));
    expect(shown).to.deep.equal([
      { type: "object", additionalProperties: FILE },
      { type: "array", items: FILE },
    ]);
    expect(JSON.stringify(document)).to.equal(copy);
  });

  it("finds file references behind allOf, as the normaliser", () => {
    const document = { $defs: { file: { ...FILE, title: "A file" } } };
    const report = {
      title: "Report",
      allOf: [{ $ref: "#/$defs/file" }, { minLength: 1 }],
    };
    expect(displaySchema(document, report)).to.deep.equal({
      ...FILE,
      title: "Report",
    });
    expect(
      displaySchema(document, { type: "array", items: report })
    ).to.deep.equal({ type: "array", items: { ...FILE, title: "Report" } });
  });

  it("follows references to schemas without a shape", () => {
    const document = {
      $defs: { text: { type: "string" }, loop: { $ref: "#/$defs/loop" } },
    };
    expect(
      displaySchema(document, { $ref: "#/$defs/text", title: "Text" })
    ).to.deep.equal({ type: "string", title: "Text" });
    expect(displaySchema(document, { $ref: "#/$defs/loop" })).to.deep.equal({
      $ref: "#/$defs/loop",
    });
    expect(displaySchema(document, true)).to.equal(true);
  });

  it("follows references and single branches, also of items", () => {
    const document = {
      $defs: {
        file: { ...FILE, title: "A file" },
        list: { type: "array", items: { $ref: "#/$defs/file" } },
      },
    };
    expect(
      displaySchema(document, { $ref: "#/$defs/list", title: "Chunks" })
    ).to.deep.equal({
      type: "array",
      title: "Chunks",
      items: { ...FILE, title: "A file" },
    });
    expect(
      displaySchema(document, {
        anyOf: [{ $ref: "#/$defs/file" }, { type: "null" }],
        title: "Optional",
      })
    ).to.deep.equal({ ...FILE, title: "Optional" });
    expect(
      displaySchema(document, {
        anyOf: [{ $ref: "#/$defs/file" }, { type: "null", title: "No file" }],
      })
    ).to.deep.equal({ ...FILE, title: "A file" });
    expect(displaySchema(document, { $ref: "#/nowhere" })).to.deep.equal({
      $ref: "#/nowhere",
    });
  });
});

describe("matchGlob", () => {
  const cases: [string, string, boolean][] = [
    ["*.bam", "a.bam", true],
    ["*.bam", "dir/a.bam", false],
    ["**/*.bam", "a.bam", true],
    ["**/*.bam", "x/y/a.bam", true],
    ["a/**", "a", true],
    ["a/**", "b", false],
    ["a/**", "a/b/c", true],
    ["**", "a", true],
    ["?.txt", "a.txt", true],
    ["?.txt", "ab.txt", false],
    ["*", ".hidden", true],
    ["a*b*c", "aXbYc", true],
    ["a*b*c", "aXbY", false],
    ["A.txt", "a.txt", false],
  ];
  for (const [glob, path, expected] of cases) {
    it(`${glob} ${expected ? "matches" : "doesn't match"} ${path}`, () => {
      expect(matchGlob(glob.split("/"), path.split("/"))).to.equal(expected);
    });
  }

  it("takes time polynomial in the lengths", () => {
    const glob = `${"*a".repeat(30)}b`;
    const start = Date.now();
    expect(matchGlob([glob], ["a".repeat(5000)])).to.equal(false);
    expect(Date.now() - start).to.be.below(2000);
  });
});

describe("secondaryName", () => {
  it("appends a suffix, or replaces extensions with carets", () => {
    expect(secondaryName("s1.bam", ".bai")).to.equal("s1.bam.bai");
    expect(secondaryName("s1.bam", "^.bai")).to.equal("s1.bai");
    expect(secondaryName("s1.vcf.gz", "^^.idx")).to.equal("s1.idx");
    expect(secondaryName("noext", "^.idx")).to.equal("noext.idx");
  });
});
