import ECCClientGa4ghWesRunOutput from "./run-output.js";

export * from "./run-output.js";
export default ECCClientGa4ghWesRunOutput;

/**
 * Defines the custom element `ecc-client-ga4gh-wes-run-output`, only in
 * browsers and only once: if it is defined already (e.g. by another copy of
 * this module in a second bundle), nothing happens.
 */
export function defineRunOutput(): void {
  if (
    typeof window !== "undefined" &&
    window.customElements &&
    !window.customElements.get("ecc-client-ga4gh-wes-run-output")
  ) {
    window.customElements.define(
      "ecc-client-ga4gh-wes-run-output",
      ECCClientGa4ghWesRunOutput
    );
  }
}

defineRunOutput();

declare global {
  interface HTMLElementTagNameMap {
    "ecc-client-ga4gh-wes-run-output": ECCClientGa4ghWesRunOutput;
  }
}
