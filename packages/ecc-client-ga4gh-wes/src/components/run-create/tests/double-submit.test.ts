/* eslint-disable import/no-extraneous-dependencies */
import { expect, fixture, html, waitUntil } from "@open-wc/testing";
import "../index.js";
import type { ECCClientGa4ghWesRunCreate } from "../run-create.js";
import type { RunRequest } from "../../../providers/wes-provider.js";

describe("ecc-client-ga4gh-wes-run-create", () => {
  it("sends one request if Submit is clicked again while submitting", async () => {
    const requests: RunRequest[] = [];
    const provider = {
      getServiceInfo: async () => ({
        workflow_type_versions: { CWL: { workflow_type_version: ["v1.2"] } },
      }),
      runWorkflow: (request: RunRequest) => {
        requests.push(request);
        return new Promise(() => {
          // Never settles, so the form keeps submitting
        });
      },
    };
    const el = await fixture<ECCClientGa4ghWesRunCreate>(html`
      <ecc-client-ga4gh-wes-run-create
        .provider=${provider}
      ></ecc-client-ga4gh-wes-run-create>
    `);
    const query = (selector: string) =>
      el.shadowRoot?.querySelector(selector) as HTMLElement;
    query("#workflow-url").dispatchEvent(
      new CustomEvent("ecc-input-changed", {
        detail: { value: "https://example.org/demo.cwl" },
      })
    );
    const submit = query('[type="submit"]') as HTMLButtonElement;
    await waitUntil(() => !submit.disabled);

    submit.click();
    submit.click();
    await el.updateComplete;
    submit.click();
    expect(requests).to.have.length(1);
  });
});
