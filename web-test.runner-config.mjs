import { esbuildPlugin } from "@web/dev-server-esbuild";
import fg from "fast-glob";
import { playwrightLauncher } from "@web/test-runner-playwright";
import { a11ySnapshotPlugin } from "@web/test-runner-commands/plugins";
import { createRequire } from "node:module";
import { fromRollup } from "@web/dev-server-rollup";
import rollupCommonjs from "@rollup/plugin-commonjs";
import rollupJson from "@rollup/plugin-json";

// Dependencies that are CommonJS only, or import JSON, which browsers can't
// import as they are (bundlers convert them when packages are built): those
// of @hyperjump/json-schema, the validator of `@elixir-cloud/wes`. The
// CommonJS plugin gives them a default export only, so `cjsNamedExports`
// serves them through a module with their named exports.
// IMPORTED_BY_ESM: those of them that ES modules import (and so need the
// named exports); punycode is only required by the others. Verified with
// @hyperjump/json-schema 1.18.1; if a dependency bump breaks it, tests fail
// with "does not provide an export named ...". Drop the shim if the
// validator is replaced.
const COMMONJS_DEPENDENCIES = ["content-type", "idn-hostname", "punycode"];
const IMPORTED_BY_ESM = ["content-type", "idn-hostname"];
const commonjs = fromRollup(rollupCommonjs);
const json = fromRollup(rollupJson);
const require = createRequire(import.meta.url);
const SHIM = "/__cjs-named-exports__/";
const cjsNamedExports = {
  name: "cjs-named-exports",
  resolveImport({ source, context }) {
    if (IMPORTED_BY_ESM.includes(source) && !context.path.startsWith(SHIM)) {
      return `${SHIM}${source}.js`;
    }
    return undefined;
  },
  serve(context) {
    if (!context.path.startsWith(SHIM)) return undefined;
    const name = context.path.slice(SHIM.length, -".js".length);
    if (!IMPORTED_BY_ESM.includes(name)) return undefined;
    const names = Object.keys(require(name)).filter((key) =>
      /^[A-Za-z_$][\w$]*$/.test(key)
    );
    return {
      body: `import m from "${name}";\nexport default m;\nexport const { ${names.join(
        ", "
      )} } = m;\n`,
      type: "js",
    };
  },
};
const COMMONJS_FILES = new RegExp(
  `node_modules/(${COMMONJS_DEPENDENCIES.join("|")})/`
);

// Packages run tests in parallel (at most three at once, as more overload
// the browsers on CI runners), so each package's test
// scripts pass a unique --port: design 8000, wes 8001, cloud registry 8002,
// tes 8003, service registry 8004, trs 8005, trs-filer 8006, drs 8007.
export default {
  rootDir: ".",
  // JSON files of CommonJS dependencies are served as modules (see `json`)
  mimeTypes: { "**/node_modules/idn-hostname/*.json": "js" },
  files: "src/**/*.test.ts", // "default" group
  concurrentBrowsers: 3,
  nodeResolve: {
    exportConditions: ["production", "default"],
    // Take the browser builds of packages that name them in the `browser`
    // field of their package.json (e.g. @hyperjump/browser), as bundlers do
    browser: true,
  },
  testFramework: {
    config: {
      timeout: 3000,
      retries: 1,
    },
  },
  // With `--coverage` (as in CI): the coverage of the package's sources in
  // Chromium (the only browser that reports it), written to
  // `coverage/lcov.info` in the package, which CI uploads to Codecov
  coverageConfig: {
    include: ["src/**"],
    exclude: ["**/*.test.ts", "**/node_modules/**"],
    reportDir: "coverage",
    reporters: ["lcov"],
  },
  plugins: [
    esbuildPlugin({
      ts: true,
      target: "es2020",
      // Lit decorators need the package's experimentalDecorators setting
      // (relative to the working directory: run tests from the package)
      tsconfig: "./tsconfig.json",
    }),
    a11ySnapshotPlugin(),
    cjsNamedExports,
    json({ include: COMMONJS_FILES }),
    // Without strict requires: their wrappers don't load in the dev server
    commonjs({ include: COMMONJS_FILES, strictRequires: false }),
  ],
  browsers: [
    playwrightLauncher({ product: "chromium" }),
    playwrightLauncher({ product: "firefox" }),
    playwrightLauncher({ product: "webkit" }),
  ],
  testRunnerHtml: (testFramework) => `
    <html lang="en-US">
      <head></head>
      <body>
        <script>
          window.process = {env: { NODE_ENV: "production" }}
        </script>
        <script type="module" src="${testFramework}"></script>
      </body>
    </html>
  `,
  // Create a named group for every test file to enable running single tests. If a test file is `form.test.ts`
  // then you can run `npm run test -- --group form` to run only that component's tests.
  groups: fg.sync("src/**/*.test.ts").map((path) => {
    const groupName = path.match(/^.*\/(?<fileName>.*)\.test\.ts/).groups
      .fileName;
    return {
      name: groupName,
      files: path,
    };
  }),
};
