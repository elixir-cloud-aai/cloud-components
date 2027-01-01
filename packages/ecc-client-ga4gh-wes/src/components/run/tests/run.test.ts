/* eslint-disable import/no-extraneous-dependencies */
/* eslint-disable no-script-url -- verify script URLs render as text */
import { expect, fixture, html, waitUntil } from "@open-wc/testing";
import "../index.js";

async function renderWorkflowUrl(workflowUrl: string) {
  const provider = {
    getRunLog: async () => ({
      run_id: "test",
      state: "COMPLETE",
      request: { workflow_url: workflowUrl, workflow_type: "CWL" },
    }),
  };
  const run = await fixture(html`
    <ecc-client-ga4gh-wes-run .provider=${provider} .runId=${"test"}>
    </ecc-client-ga4gh-wes-run>
  `);
  const label = () =>
    Array.from(run.shadowRoot?.querySelectorAll("dt") ?? []).find(
      (dt) => dt.textContent?.trim() === "Workflow URL"
    );
  await waitUntil(label);
  const field = label()?.nextElementSibling;
  if (!field) throw new Error("Missing Workflow URL field");
  return field;
}

describe("Workflow URL", () => {
  for (const url of ["http://localhost/job", "https://example.org/job"]) {
    it(`links ${url}`, async () => {
      const field = await renderWorkflowUrl(url);
      const link = field.querySelector("a");
      expect(link).to.have.attribute("href", url);
      expect(link?.textContent?.trim()).to.equal(url);
    });
  }

  for (const url of [
    "logreg-fedavg",
    "/jobs/workflow.cwl",
    "//example.org/job",
    "javascript:alert(1)",
    "ftp://example.org/job",
    "https://",
  ]) {
    it(`shows ${url} as plain text`, async () => {
      const field = await renderWorkflowUrl(url);
      expect(field.querySelector("a")).to.equal(null);
      expect(field.textContent?.trim()).to.equal(url);
    });
  }
});
