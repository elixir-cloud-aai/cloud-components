/* eslint-disable import/no-extraneous-dependencies, @typescript-eslint/no-explicit-any */
// Every camelCase property listens to its kebab-case attribute (#617): Lit
// maps a property to its lower-case name unless the decorator names one
import { expect } from "@open-wc/testing";
import "./index.js";

// Tag, attribute, attribute value, property, expected property value
const cases: [string, string, string, string, unknown][] = [
  [
    "ecc-client-ga4gh-tes-run",
    "base-url",
    "https://example.org/api",
    "baseUrl",
    "https://example.org/api",
  ],
  ["ecc-client-ga4gh-tes-run", "run-id", "task-1", "runId", "task-1"],
  [
    "ecc-client-ga4gh-tes-run-create",
    "base-url",
    "https://example.org/api",
    "baseUrl",
    "https://example.org/api",
  ],
  [
    "ecc-client-ga4gh-tes-runs",
    "base-url",
    "https://example.org/api",
    "baseUrl",
    "https://example.org/api",
  ],
  ["ecc-client-ga4gh-tes-runs", "page-size", "7", "pageSize", 7],
];

describe("TES attributes", () => {
  for (const [tag, attribute, value, property, expected] of cases) {
    it(`${tag} sets ${property} from ${attribute}`, () => {
      // Not connected, so that no component loads data
      const el = document.createElement(tag) as any;
      // Unset first, so that a default equal to the expected value can't pass
      // the test (disconnected elements don't reflect it to the attribute)
      el[property] = undefined;
      el.setAttribute(attribute, value);
      expect(el[property]).to.deep.equal(expected);
    });
  }
});
