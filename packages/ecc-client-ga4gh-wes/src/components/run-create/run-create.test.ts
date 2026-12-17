/* eslint-disable import/no-extraneous-dependencies, @typescript-eslint/no-non-null-assertion */
import { expect, fixture, html, waitUntil } from "@open-wc/testing";
import "./index.js";
import type { ECCClientGa4ghWesRunCreate } from "./run-create.js";
import type { RunRequest, ServiceInfo } from "../../providers/wes-provider.js";

const request: RunRequest = {
  workflow_url: "https://example.org/demo.wdl",
  workflow_type: "WDL",
  workflow_type_version: "1.1",
  workflow_params: { input: { samples: [1, 2] } },
};

const serviceInfo: ServiceInfo = {
  workflow_type_versions: { WDL: { workflow_type_version: ["1.0", "1.1"] } },
  supported_wes_versions: [],
  supported_filesystem_protocols: [],
  workflow_engine_versions: {},
  default_workflow_engine_parameters: [],
  system_state_counts: {},
};

describe("ecc-client-ga4gh-wes-run-create", () => {
  it("keeps the supplied version when service info arrives and submits the full request", async () => {
    let resolveInfo!: (info: ServiceInfo) => void;
    const info = new Promise<ServiceInfo>((resolve) => {
      resolveInfo = resolve;
    });
    const initial = {
      ...request,
      workflow_engine_parameters: { queue: "short" },
      tags: { demo: "yes", empty: "" },
      workflow_attachment: [new File(["data"], "input.txt")],
    };
    let received: RunRequest | undefined;
    const provider = {
      getServiceInfo: () => info,
      runWorkflow: async (value: RunRequest) => {
        received = value;
        return { run_id: "created" };
      },
    };
    const el = await fixture<ECCClientGa4ghWesRunCreate>(
      html`<ecc-client-ga4gh-wes-run-create
        .provider=${provider}
        .runRequest=${initial}
      ></ecc-client-ga4gh-wes-run-create>`
    );
    const root = el.shadowRoot!;
    const submit = root.querySelector<HTMLButtonElement>('[type="submit"]')!;
    resolveInfo(serviceInfo);
    await waitUntil(() => !submit.disabled);
    expect(
      root.querySelector<HTMLInputElement>("#workflow-version")!.value
    ).to.equal("1.1");
    expect(
      root.querySelector<HTMLInputElement>("#workflow-url")!.value
    ).to.equal(request.workflow_url);
    submit.click();
    expect(received).to.deep.equal(initial);
  });

  it("replaces a failed request, clears stale fields and keeps edits local", async () => {
    const received: RunRequest[] = [];
    const provider = {
      getServiceInfo: async () => serviceInfo,
      runWorkflow: async (value: RunRequest) => {
        received.push(value);
        if (received.length === 1) throw new Error("Submission failed");
        return { run_id: "created" };
      },
    };
    const el = await fixture<ECCClientGa4ghWesRunCreate>(
      html`<ecc-client-ga4gh-wes-run-create
        .provider=${provider}
      ></ecc-client-ga4gh-wes-run-create>`
    );
    const root = el.shadowRoot!;
    el.runRequest = {
      ...request,
      tags: { old: "tag" },
      workflow_attachment: [new File([], "old.txt")],
    };
    await el.updateComplete;
    const submit = root.querySelector<HTMLButtonElement>('[type="submit"]')!;
    submit.click();
    await waitUntil(() => !!root.querySelector(".error-message"));
    el.runRequest = request;
    await el.updateComplete;
    expect(root.querySelector(".error-message")).to.equal(null);
    const url = "https://example.org/edited.wdl";
    root
      .querySelector("#workflow-url")!
      .dispatchEvent(
        new CustomEvent("ecc-input-changed", { detail: { value: url } })
      );
    await el.updateComplete;
    submit.click();
    expect(received[1]).to.deep.equal({ ...request, workflow_url: url });
    expect(request.workflow_url).to.equal("https://example.org/demo.wdl");
  });
});
