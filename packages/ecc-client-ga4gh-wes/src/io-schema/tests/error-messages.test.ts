/* eslint-disable import/no-extraneous-dependencies */
import { expect } from "@open-wc/testing";
import { withErrorMessages } from "../error-messages.js";
import { checkIoSchema } from "../validator.js";
import { describeInputs, allFields } from "../fields.js";
import { PROFILE_SCHEMA } from "../profile.js";

/** The profile's example for error messages (keywords.md). */
const SCHEMA = {
  $schema: PROFILE_SCHEMA.$id,
  type: "object",
  properties: {
    inputs: {
      type: "object",
      properties: {
        samples: {
          type: "array",
          items: { $ref: "#/$defs/sample_id" },
          minItems: 1,
          "x-ga4gh-error-message": "Give at least one sample",
        },
        control: {
          $ref: "#/$defs/sample_id",
          "x-ga4gh-error-message": "The control is a sample ID such as S1",
        },
        threads: { type: "integer", minimum: 1, maximum: 64 },
      },
      required: ["samples"],
    },
  },
  $defs: {
    sample_id: {
      type: "string",
      pattern: "^S[0-9]+$",
      "x-ga4gh-error-message": "A sample ID is S followed by digits",
    },
  },
};

const check = async (values: unknown) => {
  const result = await checkIoSchema(SCHEMA);
  if (!result.valid) throw new Error("schema refused");
  const fields = [...allFields(describeInputs(SCHEMA))];
  const schemaAt = (pointer: string) =>
    fields.find((field) => field.pointer === pointer)?.schema;
  return withErrorMessages(
    result.validateInputs(values).errors,
    SCHEMA,
    schemaAt
  ).map(({ pointer, message }) => ({ pointer, message }));
};

describe("withErrorMessages", () => {
  it("gives the profile's example messages", async () => {
    expect(
      await check({ samples: ["S1", "x"], control: "y", threads: 0 })
    ).to.deep.equal([
      { pointer: "/samples/1", message: "A sample ID is S followed by digits" },
      { pointer: "/control", message: "The control is a sample ID such as S1" },
      { pointer: "/threads", message: "Must be at least 1." },
    ]);
  });

  it("gives a message once per location", async () => {
    const errors = await check({ samples: [] });
    expect(errors).to.deep.equal([
      { pointer: "/samples", message: "Give at least one sample" },
    ]);
  });

  it("keeps the message of a missing property at the object", async () => {
    const errors = await check({});
    expect(errors).to.have.length(1);
    expect(errors[0].pointer).to.equal("");
    expect(errors[0].message).to.contain("samples");
  });
});
