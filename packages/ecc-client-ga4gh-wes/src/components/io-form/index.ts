import ECCClientGa4ghWesIoForm from "./io-form.js";

export * from "./io-form.js";
export default ECCClientGa4ghWesIoForm;

// Define the custom element, unless a host (e.g. the React wrapper) did
if (!customElements.get("ecc-client-ga4gh-wes-io-form")) {
  customElements.define(
    "ecc-client-ga4gh-wes-io-form",
    ECCClientGa4ghWesIoForm
  );
}

declare global {
  interface HTMLElementTagNameMap {
    "ecc-client-ga4gh-wes-io-form": ECCClientGa4ghWesIoForm;
  }
}
