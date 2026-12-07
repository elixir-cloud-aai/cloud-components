// Checks that every camelCase Lit property of the packages names its
// kebab-case attribute; run with `node --test scripts/property-attributes.test.js`
//
// Lit maps a property to its name in lower case unless the decorator names
// an attribute, so `runId` would listen to `runid`, not to the `run-id` that
// HTML authors expect (#617). Properties that take no attribute set
// `attribute: false`.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { test } = require("node:test");
const ts = require("typescript");

const PACKAGES = path.join(__dirname, "..", "packages");

// The kebab-case form of a camelCase name (`runId` -> `run-id`)
const kebab = (name) => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

// The component sources (TypeScript files under `src/`, without tests)
function sources(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "tests" || entry.name === "node_modules"
        ? []
        : sources(full);
    }
    return /\.ts$/.test(entry.name) && !/\.(test|d)\.ts$/.test(entry.name)
      ? [full]
      : [];
  });
}

// The `attribute` option of a `@property(...)` decorator: the node of its
// value, or null if the decorator doesn't set it
function attributeOption(call) {
  const [options] = call.arguments;
  if (!options || !ts.isObjectLiteralExpression(options)) return null;
  const option = options.properties.find(
    (p) => ts.isPropertyAssignment(p) && p.name.getText() === "attribute"
  );
  return option ? option.initializer : null;
}

// Problems with the attributes of the `@property` decorators in one source
// file, as "<file>:<line>: <message>"
function problems(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found = [];
  const visit = (node) => {
    if (
      (ts.isPropertyDeclaration(node) || ts.isAccessor(node)) &&
      ts.getDecorators(node)
    ) {
      ts.getDecorators(node).forEach((decorator) => {
        const call = decorator.expression;
        if (
          !ts.isCallExpression(call) ||
          call.expression.getText() !== "property"
        ) {
          return;
        }
        const name = node.name.getText();
        const where = `${file}:${
          source.getLineAndCharacterOfPosition(node.getStart()).line + 1
        }`;
        const attribute = attributeOption(call);
        if (!/[A-Z]/.test(name)) return;
        if (attribute === null) {
          found.push(
            `${where}: ${name} needs attribute: "${kebab(name)}" (or false)`
          );
        } else if (
          ts.isStringLiteral(attribute) &&
          attribute.text !== kebab(name)
        ) {
          found.push(
            `${where}: ${name} has attribute "${attribute.text}", expected "${kebab(
              name
            )}"`
          );
        }
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

test("a camelCase property without an attribute is reported", () => {
  const text = [
    "class A {",
    '  @property({ type: String, reflect: true }) runId = "";',
    "  @property() pageSize = 5;",
    '  @property({ attribute: "run-id" }) okId = "";',
    "  @property({ attribute: false }) provider = null;",
    '  @property({ attribute: "base-url" }) baseUrl = "";',
    "  @property() name = '';",
    "}",
  ].join("\n");
  assert.deepStrictEqual(problems("a.ts", text), [
    'a.ts:2: runId needs attribute: "run-id" (or false)',
    'a.ts:3: pageSize needs attribute: "page-size" (or false)',
    'a.ts:4: okId has attribute "run-id", expected "ok-id"',
  ]);
});

test("every camelCase property of the packages names its kebab-case attribute", () => {
  const found = fs
    .readdirSync(PACKAGES)
    .map((pkg) => path.join(PACKAGES, pkg, "src"))
    .filter((dir) => fs.existsSync(dir))
    .flatMap(sources)
    .flatMap((file) =>
      problems(
        path.relative(path.join(__dirname, ".."), file),
        fs.readFileSync(file, "utf8")
      )
    );
  assert.deepStrictEqual(found, []);
});
