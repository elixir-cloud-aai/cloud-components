/* eslint-disable import/no-extraneous-dependencies */
/* eslint-disable no-script-url -- tests that script URLs are refused */
import { expect } from "@open-wc/testing";
import {
  DEFAULT_ALLOWED_SCHEMES,
  checkFileValue,
  checkOutputUri,
  isFileReference,
} from "../files.js";
import * as runOutputUtils from "../../components/run-output/utils.js";
import { FILE_VALUE_CASES } from "./fixtures/file-values.js";

describe("checkFileValue", () => {
  describe("file-values vectors of the profile", () => {
    for (const testCase of FILE_VALUE_CASES) {
      it(`${testCase.valid ? "accepts" : "refuses"} ${testCase.name}`, () => {
        const problem = checkFileValue(
          testCase.annotation,
          testCase.value,
          testCase.allowedSchemes ?? DEFAULT_ALLOWED_SCHEMES,
          testCase.allowAbsolutePaths ?? false
        );
        if (testCase.valid) expect(problem).to.equal(null);
        else expect(problem).to.be.a("string");
      });
    }
  });

  it("refuses forbidden schemes even if the allow-list has them", () => {
    expect(
      checkFileValue({ kind: "file" }, "javascript:alert(1)", ["javascript"])
    ).to.contain("javascript");
  });

  it("refuses values that aren't strings", () => {
    expect(checkFileValue({ kind: "file" }, 1 as unknown as string)).to.be.a(
      "string"
    );
  });

  it("doesn't repeat the value in its messages", () => {
    const value = "inputs/../secret";
    expect(checkFileValue({ kind: "file" }, value)).to.not.contain(value);
  });

  it("keeps percent signs that don't encode a byte", () => {
    expect(checkFileValue({ kind: "file" }, "inputs/100%.txt")).to.equal(null);
  });
});

describe("shared with run-output", () => {
  it("is the check that run-output uses", () => {
    expect(runOutputUtils.checkOutputUri).to.equal(checkOutputUri);
    expect(runOutputUtils.isFileReference).to.equal(isFileReference);
  });

  it("refuses paths as outputs, but takes them as inputs", () => {
    expect(checkOutputUri("inputs/a.txt", DEFAULT_ALLOWED_SCHEMES)).to.be.a(
      "string"
    );
    expect(checkFileValue({ kind: "file" }, "inputs/a.txt")).to.equal(null);
  });
});
