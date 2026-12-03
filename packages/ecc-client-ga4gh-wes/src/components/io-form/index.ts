import ECCClientGa4ghWesIoForm from "./io-form.js";

export * from "./io-form.js";
export default ECCClientGa4ghWesIoForm;

// Define the custom element
customElements.define("ecc-client-ga4gh-wes-io-form", ECCClientGa4ghWesIoForm);

declare global {
  interface HTMLElementTagNameMap {
    "ecc-client-ga4gh-wes-io-form": ECCClientGa4ghWesIoForm;
  }
}
