import type { IoFormChange } from "../components/io-form/io-form.js";

export type EccIoFormChangedEvent = CustomEvent<IoFormChange>;

declare global {
  interface GlobalEventHandlersEventMap {
    "ecc-io-form-changed": EccIoFormChangedEvent;
  }
}
