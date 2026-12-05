/**
 * Final states of a WES 1.1 run: outputs are normalised only for runs in
 * one of them (`docs/specification/outputs.md`, profile version 0.3.0).
 * A module of its own, so that elements can tell whether to normalise
 * before they load the normaliser.
 */
export const FINAL_STATES: readonly string[] = [
  "CANCELED",
  "COMPLETE",
  "EXECUTOR_ERROR",
  "PREEMPTED",
  "SYSTEM_ERROR",
];
