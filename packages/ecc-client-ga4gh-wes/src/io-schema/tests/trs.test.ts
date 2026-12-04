/* eslint-disable import/no-extraneous-dependencies */
import { expect } from "@open-wc/testing";
import {
  findPrimaryDescriptorPath,
  findSchemaFile,
  normalisePath,
  trsDescriptorUrl,
} from "../trs.js";
import { TRS_FILES_CASES, WORKFLOW_URL_CASES } from "./fixtures/trs.js";

describe("trsDescriptorUrl", () => {
  describe("test vectors (workflow-urls)", () => {
    for (const vector of WORKFLOW_URL_CASES) {
      it(vector.name, () => {
        const build = () =>
          trsDescriptorUrl(
            vector.trsUrl,
            vector.toolId,
            vector.versionId,
            vector.descriptorType,
            vector.primaryDescriptorPath
          );
        if (vector.error) {
          expect(build).to.throw();
          return;
        }
        const url = build();
        expect(url).to.equal(vector.workflowUrl);
        for (const { reference, url: expected } of vector.imports ?? []) {
          expect(new URL(reference, url).href).to.equal(expected);
        }
      });
    }
  });

  it("encodes the characters that encodeURIComponent keeps", () => {
    expect(
      trsDescriptorUrl("https://trs.example.org/", "a(b)", "1!", "WDL")
    ).to.equal(
      "https://trs.example.org/tools/a%28b%29/versions/1%21/PLAIN_WDL/descriptor"
    );
  });

  it("accepts null for no path", () => {
    expect(
      trsDescriptorUrl("https://trs.example.org", "a", "1", "CWL", null)
    ).to.equal(
      "https://trs.example.org/tools/a/versions/1/PLAIN_CWL/descriptor"
    );
  });
});

describe("findSchemaFile and findPrimaryDescriptorPath", () => {
  describe("test vectors (trs-files)", () => {
    for (const vector of TRS_FILES_CASES) {
      it(vector.name, () => {
        expect(findSchemaFile(vector.files)).to.deep.equal(vector.schemaFile);
        if (vector.primaryDescriptorPath !== undefined) {
          expect(findPrimaryDescriptorPath(vector.files)).to.equal(
            vector.primaryDescriptorPath
          );
        }
      });
    }
  });

  it("finds nothing in an answer that isn't a list", () => {
    expect(findSchemaFile({})).to.equal(null);
    expect(findPrimaryDescriptorPath("main.wdl")).to.equal(null);
  });
});

describe("normalisePath", () => {
  it("removes empty and dot segments", () => {
    expect(normalisePath("./wdl//main.wdl")).to.equal("wdl/main.wdl");
    expect(normalisePath("/wdl/main.wdl")).to.equal("wdl/main.wdl");
  });

  it("refuses paths that leave the tool version or are empty", () => {
    expect(normalisePath("wdl/../main.wdl")).to.equal(null);
    expect(normalisePath("./")).to.equal(null);
    expect(normalisePath(3)).to.equal(null);
  });
});
