/* eslint-disable import/no-extraneous-dependencies, @typescript-eslint/no-non-null-assertion */
import {
  aTimeout,
  expect,
  fixture,
  html,
  oneEvent,
  waitUntil,
} from "@open-wc/testing";
import "./index.js";
import { RestWesProvider } from "../../providers/rest-wes-provider.js";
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

const pendingService = () => {
  let resolveInfo!: (info: ServiceInfo) => void;
  let rejectInfo!: (error: Error) => void;
  const info = new Promise<ServiceInfo>((resolve, reject) => {
    resolveInfo = resolve;
    rejectInfo = reject;
  });
  const provider = new RestWesProvider("");
  provider.getServiceInfo = () => info;
  return { provider, resolve: resolveInfo, reject: rejectInfo };
};

// Promise callbacks and Lit updates all run before the next task. Not
// `nextFrame`: WebKit can hold back animation frames for seconds on busy
// runners.
const settled = () => aTimeout(0);

const withService = (provider: RestWesProvider) =>
  fixture<ECCClientGa4ghWesRunCreate>(
    html`<ecc-client-ga4gh-wes-run-create
      .provider=${provider}
    ></ecc-client-ga4gh-wes-run-create>`
  );

const setup = async (
  runWorkflow: (input: RunRequest) => Promise<{ run_id: string }>,
  initial?: RunRequest
) => {
  const el = await fixture<ECCClientGa4ghWesRunCreate>(
    html`<ecc-client-ga4gh-wes-run-create
      .provider=${{ getServiceInfo: async () => serviceInfo, runWorkflow }}
      .runRequest=${initial}
    ></ecc-client-ga4gh-wes-run-create>`
  );
  const root = el.shadowRoot!;
  const submit = root.querySelector<HTMLButtonElement>('[type="submit"]')!;
  await waitUntil(
    () => !root.querySelector<HTMLSelectElement>("#workflow-type")!.disabled
  );
  const edit = (selector: string, value: string, index = 0) =>
    root
      .querySelectorAll(selector)
      [index].dispatchEvent(
        new CustomEvent("ecc-input-changed", { detail: { value } })
      );
  return { el, root, submit, edit };
};

describe("ecc-client-ga4gh-wes-run-create", () => {
  it("shows the run ID after clearing the form until Reset is clicked", async () => {
    const { el, root, submit } = await setup(
      async () => ({ run_id: "first" }),
      request
    );
    const submitted = oneEvent(el, "ecc-run-submitted");
    submit.click();
    await submitted;
    await el.updateComplete;

    expect(
      root.querySelector<HTMLInputElement>("#workflow-url")!.value
    ).to.equal("");
    expect(
      root.querySelector(".success-message")?.textContent?.trim()
    ).to.equal("Workflow submitted successfully! Run ID: first");

    root
      .querySelector<HTMLButtonElement>('[variant="outline"][type="button"]')!
      .click();
    await el.updateComplete;
    expect(root.querySelector(".success-message")).to.equal(null);
  });

  it("clears the previous run ID while submitting and shows the new ID on success", async () => {
    let finish!: () => void;
    const pending = new Promise<{ run_id: string }>((resolve) => {
      finish = () => resolve({ run_id: "second" });
    });
    const { el, root, submit, edit } = await setup(
      async (input) =>
        input.workflow_url === request.workflow_url
          ? { run_id: "first" }
          : pending,
      request
    );
    const first = oneEvent(el, "ecc-run-submitted");
    submit.click();
    await first;
    await el.updateComplete;

    edit("#workflow-url", "second.wdl");
    edit("#workflow-type", "WDL");
    edit("#workflow-version", "1.1");
    await el.updateComplete;
    expect(
      root.querySelector(".success-message")?.textContent?.trim()
    ).to.equal("Workflow submitted successfully! Run ID: first");
    expect(submit.disabled).to.equal(false);

    const second = oneEvent(el, "ecc-run-submitted");
    submit.click();
    await el.updateComplete;
    expect(submit.disabled).to.equal(true);
    expect(root.querySelector(".success-message")).to.equal(null);

    finish();
    await second;
    await el.updateComplete;
    expect(
      root.querySelector(".success-message")?.textContent?.trim()
    ).to.equal("Workflow submitted successfully! Run ID: second");
  });

  for (const params of [undefined, null]) {
    it(`submits empty workflow parameters when the server returns ${params}`, async () => {
      const received: RunRequest[] = [];
      const initial = JSON.parse(
        JSON.stringify({ ...request, workflow_params: params })
      );
      const { root, submit } = await setup(async (input) => {
        received.push(input);
        return { run_id: "created" };
      }, initial);
      expect(
        root.querySelector<HTMLTextAreaElement>("#workflow-params")!.value
      ).to.equal("{}");
      submit.click();
      expect(received).to.deep.equal([{ ...request, workflow_params: {} }]);
    });
  }

  it("shows a service error after a newer prefill and finishes loading", async () => {
    const service = pendingService();
    const el = await withService(service.provider);
    el.runRequest = request;
    await el.updateComplete;
    service.reject(new Error("service unavailable"));
    const root = el.shadowRoot!;
    await waitUntil(
      () => !root.querySelector<HTMLButtonElement>('[type="submit"]')!.disabled
    );
    expect(root.textContent).to.contain("service unavailable");
    expect(
      root.querySelector<HTMLInputElement>("#workflow-version")!.value
    ).to.equal("1.1");
  });

  it("keeps a visible service error across prefills until the provider changes", async () => {
    const service = pendingService();
    const el = await withService(service.provider);
    const root = el.shadowRoot!;
    service.reject(new Error("service unavailable"));
    await waitUntil(() => !!root.querySelector(".error-message"));
    el.runRequest = request;
    await el.updateComplete;
    expect(root.textContent).to.contain("service unavailable");
    const next = pendingService();
    el.provider = next.provider;
    next.resolve(serviceInfo);
    await settled();
    expect(root.textContent).not.to.contain("service unavailable");
  });

  for (const [type, version] of [
    ["CWL", "v1.2"],
    ["WDL", "2.0"],
    ["WDL", "1.1"],
  ] as const) {
    it(`selects ${type} ${version} exactly once when service info arrives`, async () => {
      const service = pendingService();
      const el = await withService(service.provider);
      el.runRequest = {
        ...request,
        workflow_type: type,
        workflow_type_version: version,
      };
      await el.updateComplete;
      service.resolve(serviceInfo);
      const root = el.shadowRoot!;
      await waitUntil(
        () => !root.querySelector<HTMLSelectElement>("#workflow-type")!.disabled
      );
      const checkSelection = async (
        id: string,
        value: string,
        placeholder: string
      ) => {
        const select = root.querySelector<HTMLSelectElement>(`#${id}`)!;
        const label = select.querySelector("ecc-utils-design-select-value")!;
        expect(label.getAttribute("placeholder")).to.equal(placeholder);
        expect(select.value).to.equal(value);
        expect(
          select.querySelectorAll(
            `ecc-utils-design-select-item[value="${value}"]`
          )
        ).to.have.length(1);
        await waitUntil(
          () => label.shadowRoot!.querySelector("span")?.textContent === value
        );
      };
      await checkSelection("workflow-type", type, "Select workflow type");
      await checkSelection("workflow-version", version, "Select version");
    });
  }

  it("keeps the latest provider's options and defaults after an older success", async () => {
    const old = pendingService();
    const current = pendingService();
    const el = await withService(old.provider);
    el.provider = current.provider;
    await el.updateComplete;
    current.resolve(serviceInfo);
    const root = el.shadowRoot!;
    const type = root.querySelector<HTMLSelectElement>("#workflow-type")!;
    await waitUntil(() => !type.disabled);
    old.resolve({
      ...serviceInfo,
      workflow_type_versions: { CWL: { workflow_type_version: ["v1.2"] } },
    });
    await settled();
    expect(type.value).to.equal("WDL");
    expect(type.textContent).to.contain("WDL");
    expect(
      root.querySelector<HTMLInputElement>("#workflow-version")!.value
    ).to.equal("1.0");
  });

  it("only lets the latest provider report errors and end loading", async () => {
    const old = pendingService();
    const current = pendingService();
    const el = await withService(old.provider);
    el.provider = current.provider;
    await el.updateComplete;
    old.reject(new Error("stale error"));
    await settled();
    const root = el.shadowRoot!;
    const type = root.querySelector<HTMLSelectElement>("#workflow-type")!;
    expect(root.textContent).not.to.contain("stale error");
    expect(type.disabled).to.equal(true);
    current.reject(new Error("current error"));
    await waitUntil(() => !type.disabled);
    expect(root.querySelector(".error-message")!.textContent).to.contain(
      "current error"
    );
  });

  for (const outcome of ["success", "failure"]) {
    it(`keeps a newer prefill after a pending ${outcome} and emits the original event`, async () => {
      let finish!: () => void;
      const pending = new Promise<{ run_id: string }>((resolve, reject) => {
        finish = () => {
          if (outcome === "success") resolve({ run_id: "first" });
          else reject(new Error("First failed"));
        };
      });
      const initial = request;
      const { el, root, submit } = await setup(() => pending, initial);
      const event = oneEvent(
        el,
        outcome === "success" ? "ecc-run-submitted" : "ecc-run-create-failed"
      );
      let resets = 0;
      el.addEventListener("ecc-run-create-reset", () => {
        resets += 1;
      });
      submit.click();
      el.runRequest = { ...initial, workflow_url: "second.wdl" };
      await el.updateComplete;
      expect(submit.disabled).to.equal(true);
      finish();
      expect((await event).detail).to.deep.equal(
        outcome === "success"
          ? { runId: "first", request: initial }
          : { error: "First failed" }
      );
      await el.updateComplete;
      expect(submit.disabled).to.equal(false);
      expect(resets).to.equal(0);
      expect(
        root.querySelector<HTMLInputElement>("#workflow-url")!.value
      ).to.equal("second.wdl");
      expect(root.querySelector(".success-message")).to.equal(null);
      expect(root.textContent).not.to.contain("First failed");
    });
  }

  it("blocks hidden attachments and retains them until uploads are enabled", async () => {
    const file = new File(["data"], "input.txt");
    const initial = { ...request, workflow_attachment: [file] };
    const received: RunRequest[] = [];
    const { el, root, submit } = await setup(async (input) => {
      received.push(input);
      return { run_id: "created" };
    }, initial);
    el.allowFileUpload = false;
    await el.updateComplete;
    expect(root.querySelector("#workflow-attachments")).to.equal(null);
    submit.click();
    await el.updateComplete;
    expect(received).to.have.length(0);
    expect(root.querySelector(".error-message")!.textContent).to.contain(
      "uploads are disabled"
    );
    el.allowFileUpload = true;
    await el.updateComplete;
    expect(root.textContent).to.contain(file.name);
    submit.click();
    expect(received[0].workflow_attachment![0]).to.equal(file);
  });

  it("preserves blank and whitespace-distinct keys and the original URL", async () => {
    const initial = {
      ...request,
      workflow_url: " demo.wdl ",
      tags: { "": "", " ": "  ", " key ": " padded ", key: "value" },
    };
    const { el, submit } = await setup(
      async () => ({ run_id: "created" }),
      initial
    );
    const submitted = oneEvent(el, "ecc-run-submitted");
    submit.click();
    expect((await submitted).detail.request).to.deep.equal(initial);
  });

  it("normalizes edited fields separately and rejects duplicate edited keys", async () => {
    const initial = {
      ...request,
      tags: {
        " keep ": "old",
        change: " padded ",
        other: "value",
        "": "blank",
      },
    };
    const { el, root, edit, submit } = await setup(
      async () => ({ run_id: "created" }),
      initial
    );
    edit("#workflow-url", " edited.wdl ");
    edit('[placeholder="Value"]', " new value ");
    edit('[placeholder="Key"]', " keep ", 1);
    submit.click();
    await el.updateComplete;
    expect(root.textContent).to.contain("Duplicate tag keys");
    edit('[placeholder="Key"]', " changed ", 1);
    edit('[placeholder="Value"]', "   ", 2);
    edit('[placeholder="Key"]', " added ", 4);
    edit('[placeholder="Value"]', " data ", 4);
    const submitted = oneEvent(el, "ecc-run-submitted");
    submit.click();
    expect((await submitted).detail.request).to.deep.equal({
      ...request,
      workflow_url: "edited.wdl",
      tags: {
        " keep ": "new value",
        changed: " padded ",
        "": "blank",
        added: "data",
      },
    });
  });

  it("trims manual entries and ignores incomplete rows without a prefill", async () => {
    const { el, edit, submit } = await setup(async () => ({
      run_id: "created",
    }));
    edit("#workflow-url", " manual.wdl ");
    edit('[placeholder="Key"]', " name ");
    edit('[placeholder="Value"]', " demo ");
    await el.updateComplete;
    edit('[placeholder="Key"]', "incomplete", 1);
    const submitted = oneEvent(el, "ecc-run-submitted");
    submit.click();
    const { detail } = await submitted;
    expect(detail.request.workflow_url).to.equal("manual.wdl");
    expect(detail.request.tags).to.deep.equal({ name: "demo" });
  });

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
