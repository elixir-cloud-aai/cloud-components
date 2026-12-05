/* eslint-disable import/no-extraneous-dependencies */
import { expect } from "@open-wc/testing";
import { conquestEngineProfile } from "../engine-profiles.js";
import type { RunRequest } from "../../providers/wes-provider.js";

const SHA = "3c2cdc9823c2b4636e5e3e73e223878099ff5dc9";

const request = (type: string): RunRequest => ({
  workflow_params: { greeting: "hi" },
  workflow_type: type,
  workflow_type_version: "DSL2",
  workflow_url:
    "https://trs.example.org/tools/t/versions/1/PLAIN_NFL/descriptor/main.nf",
  workflow_engine_parameters: { profiles: "test" },
});

describe("conquestEngineProfile", () => {
  it("takes repository, commit and main script from a raw GitHub URL", () => {
    expect(
      conquestEngineProfile.apply(request("NFL"), {
        descriptorType: "NFL",
        primaryDescriptorUrl: `https://raw.githubusercontent.com/org/repo/${SHA}/flows/main.nf`,
      })
    ).to.deep.equal({
      ...request("NFL"),
      workflow_url: "https://github.com/org/repo",
      workflow_engine_parameters: {
        profiles: "test",
        revision: SHA,
        main_script: "flows/main.nf",
      },
    });
  });

  it("takes the blob form of GitHub URLs and the engine's own names", () => {
    const smk = conquestEngineProfile.apply(request("SMK"), {
      descriptorType: "SMK",
      primaryDescriptorUrl: `https://github.com/org/repo/blob/${SHA}/workflow/Snakefile`,
    });
    expect(smk.workflow_engine_parameters).to.deep.equal({
      profiles: "test",
      revision: SHA,
      snakefile: "workflow/Snakefile",
    });
    const wdl = conquestEngineProfile.apply(request("WDL"), {
      descriptorType: "WDL",
      primaryDescriptorUrl: `https://github.com/org/repo/raw/${SHA}/main.wdl`,
    });
    expect(wdl.workflow_engine_parameters).to.deep.equal({
      profiles: "test",
      revision: SHA,
      main_workflow_path: "main.wdl",
    });
  });

  it("refuses a context of another type than the request", () => {
    expect(() =>
      conquestEngineProfile.apply(request("SMK"), {
        descriptorType: "NFL",
        primaryDescriptorUrl: `https://raw.githubusercontent.com/org/repo/${SHA}/main.nf`,
      })
    ).to.throw("workflow type");
  });

  it("refuses what Conquest can't run", () => {
    const refused: [string, string | undefined][] = [
      ["CWL", `https://raw.githubusercontent.com/org/repo/${SHA}/main.cwl`],
      ["NFL", undefined],
      ["NFL", "https://raw.githubusercontent.com/org/repo/main/main.nf"],
      ["NFL", `https://gitlab.com/org/repo/-/raw/${SHA}/main.nf`],
      ["NFL", `https://raw.githubusercontent.com/org/repo/${SHA}/../main.nf`],
      [
        "NFL",
        `https://raw.githubusercontent.com/org/repo/${SHA}/a/%2e%2e/b.nf`,
      ],
      ["NFL", `https://raw.githubusercontent.com/org/repo/${SHA}/main.nf?x=1`],
      ["NFL", `http://raw.githubusercontent.com/org/repo/${SHA}/main.nf`],
      ["NFL", `https://github.com/org/repo/tree/${SHA}/main.nf`],
      ["NFL", `https://github.com/../../blob/${SHA}/main.nf`],
      ["NFL", `https://github.com/./evil/blob/${SHA}/main.nf`],
      ["NFL", `https://github.com/owner/.git/blob/${SHA}/main.nf`],
      ["NFL", `https://raw.githubusercontent.com/org/repo/${SHA}/main.nf\n-x`],
      ["NFL", `https://raw.githubusercontent.com/org/repo/${SHA}/a\\b.nf`],
      ["NFL", `https://raw.githubusercontent.com/org/repo/${SHA}/-main.nf`],
      ["NFL", `https://raw.githubusercontent.com/org/repo/${SHA}/a\u202eb.nf`],
      ["NFL", `https://raw.githubusercontent.com/org/repo/${SHA}/a\u0085b.nf`],
      ["NFL", `https://raw.githubusercontent.com/org/repo/${SHA}/ main.nf`],
    ];
    for (const [descriptorType, primaryDescriptorUrl] of refused) {
      expect(
        () =>
          conquestEngineProfile.apply(request(descriptorType), {
            descriptorType,
            primaryDescriptorUrl,
          }),
        `${descriptorType} ${primaryDescriptorUrl}`
      ).to.throw();
    }
  });
});
