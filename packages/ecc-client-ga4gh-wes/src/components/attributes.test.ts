/* eslint-disable import/no-extraneous-dependencies, @typescript-eslint/no-explicit-any */
// Every camelCase property listens to its kebab-case attribute (#617): Lit
// maps a property to its lower-case name unless the decorator names one
import { expect } from "@open-wc/testing";
import "./index.js";

// Tag, attribute, attribute value, property, expected property value
const cases: [string, string, string, string, unknown][] = [
  [
    "ecc-client-ga4gh-wes-run",
    "base-url",
    "https://example.org/api",
    "baseUrl",
    "https://example.org/api",
  ],
  ["ecc-client-ga4gh-wes-run", "run-id", "run-1", "runId", "run-1"],
  [
    "ecc-client-ga4gh-wes-run-create",
    "base-url",
    "https://example.org/api",
    "baseUrl",
    "https://example.org/api",
  ],
  [
    "ecc-client-ga4gh-wes-run-create",
    "default-params",
    '{"threads":2}',
    "defaultParams",
    { threads: 2 },
  ],
  [
    "ecc-client-ga4gh-wes-run-create",
    "default-workflow-type",
    "NFL",
    "defaultWorkflowType",
    "NFL",
  ],
  [
    "ecc-client-ga4gh-wes-run-create",
    "allow-file-upload",
    "",
    "allowFileUpload",
    true,
  ],
  [
    "ecc-client-ga4gh-wes-run-create",
    "allow-file-upload",
    "false",
    "allowFileUpload",
    false,
  ],
  [
    "ecc-client-ga4gh-wes-runs",
    "base-url",
    "https://example.org/api",
    "baseUrl",
    "https://example.org/api",
  ],
  ["ecc-client-ga4gh-wes-runs", "page-size", "7", "pageSize", 7],
];

describe("WES attributes", () => {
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
