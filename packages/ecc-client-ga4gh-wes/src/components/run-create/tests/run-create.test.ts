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
      .ioSchema=${extra.ioSchema ?? SCHEMA}
      .trsToolVersion=${extra.trsToolVersion ?? TRS}
      .engineProfile=${extra.engineProfile}
      .serviceInfoTimeout=${extra.serviceInfoTimeout ?? 30000}
    ></ecc-client-ga4gh-wes-run-create>`
  );
  // The I/O form is loaded on demand: wait until it is defined and has
  // rendered (and emitted its first change) before tests enter values
  await waitUntil(() => ioForm(el), "no I/O form", { timeout: 5000 });
  await customElements.whenDefined("ecc-client-ga4gh-wes-io-form");
  await (ioForm(el) as unknown as { updateComplete: Promise<unknown> })
    .updateComplete;
  await el.updateComplete;
  return el;
};

/** A promise with its resolve function. */
const deferred = <T>() => {
  let settle: ((value: T) => void) | undefined;
  const promise = new Promise<T>((resolve) => {
    settle = resolve;
  });
  return { promise, resolve: (value: T) => settle?.(value) };
};

/** A promise that never settles. */
const never = <T>() =>
  new Promise<T>(() => {
    // Never settles
  });

/** Waits for the given time. */
const pause = (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

const errorText = (el: ECCClientGa4ghWesRunCreate) =>
  [...root(el).querySelectorAll(".error-message")]
    .map((node) => node.textContent)
    .join(" ");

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

    it("keeps the user's engine parameters under the profile's", async () => {
      const provider = new FakeProvider(NFL_ONLY);
      const el = await render(provider, {
        engineProfile: conquestEngineProfile,
      });
      await enter(el, { reads: "drs://drs.example.org/1" });
      el.handleInputChange(
        "workflowEngineParams",
        '{"profile": "docker", "revision": "main"}'
      );
      await el.updateComplete;
      const submitted = oneEvent(el, "ecc-run-submitted");
      submitButton(el).click();
      await submitted;
      expect(provider.submitted[0].workflow_engine_parameters).to.deep.equal({
        profile: "docker",
        revision: SHA,
        main_script: "main.nf",
      });
    });

    it("reports a request that the engine profile refuses", async () => {
      const provider = new FakeProvider(NFL_ONLY);
      const el = await render(provider, {
        engineProfile: conquestEngineProfile,
        trsToolVersion: {
          ...TRS,
          primaryDescriptorUrl:
            "https://raw.githubusercontent.com/org/repo/main/main.nf",
        },
      });
      await enter(el, { reads: "drs://drs.example.org/1" });
      const failed = oneEvent(el, "ecc-run-create-failed");
      submitButton(el).click();
      const event = await failed;
      expect(event.detail.error).to.contain("commit SHA");
      expect(provider.submitted).to.have.length(0);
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

    it("submits once when clicked twice", async () => {
      const provider = new FakeProvider(NFL_ONLY);
      const el = await render(provider);
      await enter(el, { reads: "drs://drs.example.org/1" });
      const submitted = oneEvent(el, "ecc-run-submitted");
      submitButton(el).click();
      submitButton(el).click();
      await submitted;
      // Give a second submission time to reach the provider
      await pause(100);
      expect(provider.submitted).to.have.length(1);
    });

    it("drops the values of a replaced schema", async () => {
      const el = await render(new FakeProvider(NFL_ONLY));
      await enter(el, { reads: "drs://drs.example.org/1" });
      expect(submitButton(el).disabled).to.equal(false);
      // A form without required inputs: the button would stay on with the
      // old values if they weren't dropped
      const optional = structuredClone(SCHEMA);
      optional.properties.inputs.required = [];
      el.ioSchema = optional;
      await el.updateComplete;
      expect(submitButton(el).disabled).to.equal(true);
    });

    it("submits the tags entered in the form", async () => {
      const provider = new FakeProvider(NFL_ONLY);
      const el = await render(provider, {
        engineProfile: conquestEngineProfile,
      });
      await enter(el, { reads: "drs://drs.example.org/1" });
      const type = async (index: number, text: string) => {
        const input = root(el).querySelectorAll("ecc-utils-design-input")[
          index
        ];
        const inner = input?.shadowRoot?.querySelector(
          "input"
        ) as HTMLInputElement;
        inner.value = text;
        inner.dispatchEvent(new Event("input", { bubbles: true }));
        await el.updateComplete;
      };
      const inputs = () =>
        [...root(el).querySelectorAll("ecc-utils-design-input")].map((node) =>
          node.getAttribute("placeholder")
        );
      const keyIndex = inputs().indexOf("Key");
      expect(keyIndex).to.be.greaterThan(-1);
      await type(keyIndex, "test");
      await type(keyIndex + 1, "expected_to_fail");
      const submitted = oneEvent(el, "ecc-run-submitted");
      submitButton(el).click();
      await submitted;
      const [request] = provider.submitted;
      expect(request.tags).to.deep.equal({ test: "expected_to_fail" });
    });

    it("refuses duplicate tag keys", async () => {
      const provider = new FakeProvider(NFL_ONLY);
      const el = await render(provider);
      await enter(el, { reads: "drs://drs.example.org/1" });
      (el as unknown as { tags: { key: string; value: string }[] }).tags = [
        { key: "a", value: "1" },
        { key: " a", value: "2" },
      ];
      await el.updateComplete;
      submitButton(el).click();
      await waitUntil(() => errorText(el).includes("Duplicate tag keys"));
      expect(provider.submitted).to.have.length(0);
    });

    it("refuses engine parameters that aren't strings", async () => {
      const provider = new FakeProvider(NFL_ONLY);
      const el = await render(provider);
      await enter(el, { reads: "drs://drs.example.org/1" });
      el.handleInputChange("workflowEngineParams", '{"cpus": 4}');
      await el.updateComplete;
      submitButton(el).click();
      await waitUntil(() => errorText(el).includes("strings"));
      expect(provider.submitted).to.have.length(0);
    });

    it("refuses to submit when service-info can't be loaded", async () => {
      const provider = new FakeProvider(NFL_ONLY);
      provider.getServiceInfo = () => Promise.reject(new Error("offline"));
      const el = await render(provider);
      await enter(el, { reads: "drs://drs.example.org/1" });
      await waitUntil(() => errorText(el).includes("service-info"));
      expect(submitButton(el).disabled).to.equal(true);
    });

    it("ignores service-info of a replaced provider", async () => {
      const old = new FakeProvider({
        CWL: { workflow_type_version: ["v1.2"] },
      });
      const pending = deferred<ServiceInfo>();
      const answer = old.getServiceInfo();
      old.getServiceInfo = () => pending.promise;
      const el = await render(old);
      el.provider = new FakeProvider(NFL_ONLY);
      await el.updateComplete;
      await waitUntil(() =>
        root(el).querySelector("[data-workflow]")?.textContent?.includes("DSL2")
      );
      pending.resolve(await answer);
      await pause(0);
      await el.updateComplete;
      expect(errorText(el)).to.not.contain("doesn't run NFL");
      expect(root(el).querySelector("[data-workflow]")?.textContent).to.contain(
        "DSL2"
      );
    });

    it("shows the loading of service-info without an error", async () => {
      const provider = new FakeProvider(NFL_ONLY);
      const pending = deferred<ServiceInfo>();
      const answer = provider.getServiceInfo();
      provider.getServiceInfo = () => pending.promise;
      const el = await render(provider);
      expect(root(el).querySelector('[role="alert"]')).to.equal(null);
      expect(root(el).textContent).to.contain("Loading the workflow types");
      pending.resolve(await answer);
      await waitUntil(() => root(el).querySelector("[data-workflow]"));
    });

    it("gives up on service-info that doesn't arrive", async () => {
      const provider = new FakeProvider(NFL_ONLY);
      provider.getServiceInfo = () => never<ServiceInfo>();
      const el = await render(provider, { serviceInfoTimeout: 50 });
      await enter(el, { reads: "drs://drs.example.org/1" });
      await waitUntil(() => errorText(el).includes("service-info"));
      expect(submitButton(el).disabled).to.equal(true);
    });

    it("forgets a failed service-info when loading it again", async () => {
      const failing = new FakeProvider(NFL_ONLY);
      failing.getServiceInfo = () => Promise.reject(new Error("offline"));
      const el = await render(failing);
      await waitUntil(() => errorText(el).includes("service-info"));
      const next = new FakeProvider(NFL_ONLY);
      next.getServiceInfo = () => never<ServiceInfo>();
      el.provider = next;
      await pause(50);
      expect(root(el).querySelector('[role="alert"]')).to.equal(null);
      expect(root(el).textContent).to.contain("Loading the workflow types");
    });

    it("doesn't submit when the provider changes while preparing", async () => {
      const first = new FakeProvider(NFL_ONLY);
      const second = new FakeProvider(NFL_ONLY);
      const el = await render(first);
      await enter(el, { reads: "drs://drs.example.org/1" });
      const failed = oneEvent(el, "ecc-run-create-failed");
      submitButton(el).click();
      el.provider = second;
      const event = await failed;
      expect(event.detail.error).to.contain("changed");
      await pause(50);
      expect(first.submitted).to.have.length(0);
      expect(second.submitted).to.have.length(0);
    });

    it("keeps a replaced form when an earlier run is submitted", async () => {
      const provider = new FakeProvider(NFL_ONLY);
      const answer = deferred<{ run_id: string }>();
      provider.runWorkflow = async (request: RunRequest) => {
        provider.submitted.push(request);
        return answer.promise;
      };
      const el = await render(provider);
      await enter(el, { reads: "drs://drs.example.org/1" });
      const submitted = oneEvent(el, "ecc-run-submitted");
      submitButton(el).click();
      await waitUntil(() => provider.submitted.length === 1);
      const optional = structuredClone(SCHEMA);
      optional.properties.inputs.required = [];
      el.ioSchema = optional;
      await el.updateComplete;
      await enter(el, { threads: 3 });
      answer.resolve({ run_id: "run-1" });
      await submitted;
      await el.updateComplete;
      expect(submitButton(el).disabled).to.equal(false);
    });

    it("takes the allowed schemes from the attribute", async () => {
      const el = await fixture<ECCClientGa4ghWesRunCreate>(
        html`<ecc-client-ga4gh-wes-run-create
          allowed-schemes="DRS, s3"
        ></ecc-client-ga4gh-wes-run-create>`
      );
      expect(el.allowedSchemes).to.deep.equal(["drs", "s3"]);
    });

    it("prefers a language version that the service runs", async () => {
      const el = await render(new FakeProvider(NFL_ONLY), {
        trsToolVersion: { ...TRS, descriptorTypeVersions: ["DSL1", "DSL2"] },
      });
      expect(root(el).querySelector("[data-workflow]")?.textContent).to.contain(
        "DSL2"
      );
    });

    it("needs a language version", async () => {
      const el = await render(new FakeProvider(NFL_ONLY), {
        trsToolVersion: { ...TRS, descriptorTypeVersions: [] },
      });
      await waitUntil(() => errorText(el).includes("language version"));
    });

    it("falls back to the schema's primary descriptor path", async () => {
      const el = await render(new FakeProvider(NFL_ONLY), {
        trsToolVersion: { ...TRS, primaryDescriptorPath: undefined },
        ioSchema: {
          ...SCHEMA,
          "x-ga4gh-workflow": {
            descriptor_type: "NFL",
            primary_descriptor_path: "wf/run.nf",
          },
        },
      });
      expect(root(el).querySelector("[data-workflow]")?.textContent).to.contain(
        "/PLAIN_NFL/descriptor/wf/run.nf"
      );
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
