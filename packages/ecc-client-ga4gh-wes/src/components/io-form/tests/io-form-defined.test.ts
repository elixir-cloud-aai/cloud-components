/* eslint-disable import/no-extraneous-dependencies */
import { expect, fixture, html } from "@open-wc/testing";
import ECCClientGa4ghWesIoForm from "../io-form.js";

const TAG = "ecc-client-ga4gh-wes-io-form";

describe("ecc-client-ga4gh-wes-io-form (defined elsewhere first)", () => {
  it("loads when a host has already defined its tag", async () => {
    // As the React wrappers do before the element's own module loads
    customElements.define(TAG, ECCClientGa4ghWesIoForm);
    await import("../index.js");
    expect(customElements.get(TAG)).to.equal(ECCClientGa4ghWesIoForm);
    const el = await fixture<ECCClientGa4ghWesIoForm>(
      html`<ecc-client-ga4gh-wes-io-form></ecc-client-ga4gh-wes-io-form>`
    );
    expect(el).to.be.instanceOf(ECCClientGa4ghWesIoForm);
  });
});
