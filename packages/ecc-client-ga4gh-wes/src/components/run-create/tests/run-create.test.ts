/* eslint-disable import/no-extraneous-dependencies */
import { expect, fixture, html, oneEvent, waitUntil } from "@open-wc/testing";
import "../index.js";
import type { ECCClientGa4ghWesRunCreate } from "../run-create.js";
import type {
  RunRequest,
  ServiceInfo,
  WesProvider,
} from "../../../providers/wes-provider.js";
import { PROFILE_ID } from "../../../io-schema/validator.js";
import { conquestEngineProfile } from "../../../io-schema/engine-profiles.js";

const SHA = "3c2cdc9823c2b4636e5e3e73e223878099ff5dc9";

const SCHEMA = {
  $schema: PROFILE_ID,
  "x-ga4gh-workflow": { descriptor_type: "NFL" },
  type: "object",
  properties: {
    inputs: {
      type: "object",
      properties: {
        reads: {
          type: "string",
          title: "Reads",
          "x-ga4gh-file": { kind: "file" },
        },
        threads: { type: "integer", minimum: 1, default: 2 },
      },
      required: ["reads"],
    },
  },
};

const TRS = {
  trsUrl: "https://trs.example.org/ga4gh/trs/v2",
  toolId: "demo",
  versionId: "1.0.0",
  primaryDescriptorPath: "main.nf",
  descriptorTypeVersions: ["DSL1", "DSL2"],
  primaryDescriptorUrl: `https://raw.githubusercontent.com/org/repo/${SHA}/main.nf`,
};

/** A provider that records submitted requests. */
class FakeProvider implements WesProvider {
  submitted: RunRequest[] = [];

  private types: ServiceInfo["workflow_type_versions"];

  constructor(types: ServiceInfo["workflow_type_versions"]) {
    this.types = types;
  }

  async getServiceInfo() {
    return {
      workflow_type_versions: this.types,
      supported_wes_versions: ["1.1.0"],
      supported_filesystem_protocols: ["https"],
      workflow_engine_versions: {},
      default_workflow_engine_parameters: [],
      system_state_counts: {},
    } as ServiceInfo;
  }

  async runWorkflow(request: RunRequest) {
    this.submitted.push(request);
    return { run_id: "run-1" };
  }

  // eslint-disable-next-line class-methods-use-this
  async listRuns() {
    return { runs: [] };
  }

  // eslint-disable-next-line class-methods-use-this
  async getRunLog(): Promise<never> {
    throw new Error("not used");
  }

  // eslint-disable-next-line class-methods-use-this
  async getRunStatus(): Promise<never> {
    throw new Error("not used");
  }

  // eslint-disable-next-line class-methods-use-this
  async cancelRun(): Promise<never> {
    throw new Error("not used");
  }
}

const NFL_ONLY = { NFL: { workflow_type_version: ["DSL2"] } };

const root = (el: Element) => el.shadowRoot as ShadowRoot;

const ioForm = (el: ECCClientGa4ghWesRunCreate) =>
  root(el).querySelector("ecc-client-ga4gh-wes-io-form");

/** Sets the values as if the user had entered them in the I/O form. */
const enter = async (
  el: ECCClientGa4ghWesRunCreate,
  values: Record<string, unknown>,
  valid = true
) => {
  ioForm(el)?.dispatchEvent(
    new CustomEvent("ecc-io-form-changed", {
      detail: { values, valid, errors: [] },
      bubbles: true,
      composed: true,
    })
  );
  await el.updateComplete;
};

const submitButton = (el: ECCClientGa4ghWesRunCreate) =>
  root(el).querySelector(
    'ecc-utils-design-button[type="submit"]'
  ) as HTMLElement & { disabled: boolean };

const render = async (
  provider: WesProvider,
  extra: Partial<ECCClientGa4ghWesRunCreate> = {}
) => {
  const el = await fixture<ECCClientGa4ghWesRunCreate>(
    html`<ecc-client-ga4gh-wes-run-create
      .provider=${provider}
      .ioSchema=${SCHEMA}
      .trsToolVersion=${TRS}
      .engineProfile=${extra.engineProfile}
    ></ecc-client-ga4gh-wes-run-create>`
  );
  await waitUntil(() => ioForm(el), "no I/O form", { timeout: 5000 });
  await el.updateComplete;
  return el;
};

describe("ecc-client-ga4gh-wes-run-create", () => {
  describe("raw mode", () => {
    it("shows the raw fields without a schema", async () => {
      const el = await fixture<ECCClientGa4ghWesRunCreate>(
        html`<ecc-client-ga4gh-wes-run-create
          .provider=${new FakeProvider(NFL_ONLY)}
        ></ecc-client-ga4gh-wes-run-create>`
      );
      await el.updateComplete;
      expect(root(el).querySelector("#workflow-url")).to.not.equal(null);
      expect(ioForm(el)).to.equal(null);
    });
  });

  describe("schema mode", () => {
    it("shows the I/O form and the workflow instead of the raw fields", async () => {
      const el = await render(new FakeProvider(NFL_ONLY));
      expect(root(el).querySelector("#workflow-url")).to.equal(null);
      expect(root(el).querySelector("#workflow-params")).to.equal(null);
      // The I/O form is loaded on demand
      await waitUntil(() => customElements.get("ecc-client-ga4gh-wes-io-form"));
      const summary = root(el).querySelector("[data-workflow]");
      expect(summary?.textContent).to.contain("NFL");
      expect(summary?.textContent).to.contain("DSL2");
      expect(summary?.textContent).to.contain(
        "/tools/demo/versions/1.0.0/PLAIN_NFL/descriptor/main.nf"
      );
    });

    it("submits the request built from the values", async () => {
      const provider = new FakeProvider(NFL_ONLY);
      const el = await render(provider);
      await enter(el, { reads: "drs://drs.example.org/1", threads: 4 });
      expect(submitButton(el).disabled).to.equal(false);
      const submitted = oneEvent(el, "ecc-run-submitted");
      submitButton(el).click();
      const event = await submitted;
      expect(event.detail.runId).to.equal("run-1");
      expect(provider.submitted).to.have.length(1);
      const [request] = provider.submitted;
      expect(request).to.include({
        workflow_type: "NFL",
        workflow_type_version: "DSL2",
        workflow_url:
          "https://trs.example.org/ga4gh/trs/v2/tools/demo/versions/1.0.0/PLAIN_NFL/descriptor/main.nf",
      });
      expect(request.workflow_params).to.deep.equal({
        reads: "drs://drs.example.org/1",
        threads: 4,
      });
    });

    it("applies the engine profile", async () => {
      const provider = new FakeProvider(NFL_ONLY);
      const el = await render(provider, {
        engineProfile: conquestEngineProfile,
      });
      await enter(el, { reads: "drs://drs.example.org/1" });
      const submitted = oneEvent(el, "ecc-run-submitted");
      submitButton(el).click();
      await submitted;
      const [request] = provider.submitted;
      expect(request.workflow_url).to.equal("https://github.com/org/repo");
      expect(request.workflow_engine_parameters).to.deep.equal({
        revision: SHA,
        main_script: "main.nf",
      });
    });

    it("keeps the submit button off while the values are invalid", async () => {
      const el = await render(new FakeProvider(NFL_ONLY));
      await enter(el, {}, false);
      expect(submitButton(el).disabled).to.equal(true);
    });

    it("says when the service doesn't run the workflow", async () => {
      const el = await render(
        new FakeProvider({ CWL: { workflow_type_version: ["v1.2"] } })
      );
      await waitUntil(
        () => root(el).querySelector(".error-message"),
        "no error shown"
      );
      expect(root(el).querySelector(".error-message")?.textContent).to.contain(
        "doesn't run NFL"
      );
      await enter(el, { reads: "drs://drs.example.org/1" });
      expect(submitButton(el).disabled).to.equal(true);
    });

    it("reports values that the binding refuses", async () => {
      const provider = new FakeProvider(NFL_ONLY);
      const el = await render(provider);
      await enter(el, { reads: "file:///etc/passwd" });
      const failed = oneEvent(el, "ecc-run-create-failed");
      submitButton(el).click();
      const event = await failed;
      expect(event.detail.error).to.contain("/reads");
      expect(provider.submitted).to.have.length(0);
    });

    it("refuses engine parameters that aren't an object", async () => {
      const provider = new FakeProvider(NFL_ONLY);
      const el = await render(provider, {
        engineProfile: conquestEngineProfile,
      });
      await enter(el, { reads: "drs://drs.example.org/1" });
      el.handleInputChange("workflowEngineParams", '"abc"');
      await el.updateComplete;
      submitButton(el).click();
      await waitUntil(() => root(el).querySelector(".error-message"));
      expect(root(el).querySelector(".error-message")?.textContent).to.contain(
        "JSON object"
      );
      expect(provider.submitted).to.have.length(0);
    });

    it("needs a TRS tool version", async () => {
      const el = await fixture<ECCClientGa4ghWesRunCreate>(
        html`<ecc-client-ga4gh-wes-run-create
          .provider=${new FakeProvider(NFL_ONLY)}
          .ioSchema=${SCHEMA}
        ></ecc-client-ga4gh-wes-run-create>`
      );
      await waitUntil(() => root(el).querySelector(".error-message"));
      expect(root(el).querySelector(".error-message")?.textContent).to.contain(
        "TRS tool version"
      );
    });
  });
});
