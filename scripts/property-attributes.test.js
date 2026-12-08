// The fixtures are template source text, with `${...}` in plain strings
/* eslint-disable no-template-curly-in-string */
// Checks that every camelCase Lit property of the packages names its
// kebab-case attribute; run with `node --test scripts/property-attributes.test.js`
//
// Lit maps a property to its name in lower case unless the decorator names
// an attribute, so `runId` would listen to `runid`, not to the `run-id` that
// HTML authors expect (#617). Properties that take no attribute set
// `attribute: false`.
//
// It covers `@property` decorators only (what the packages use), not
// `static properties` or `createProperty()`; the attribute tests of the
// packages check that values set as attributes reach the properties. It
// also checks the markup in the sources and tests: a camelCase attribute
// on an `ecc-` element (`<ecc-x isActive>`, `?isActive=${...}`) is read in
// lower case and so never reaches its property; such markup uses the
// kebab-case attribute or a property binding (`.isActive=${...}`).
// The markup check is a scanner, not a parser: it skips strings and
// template literals in `${...}` expressions, but not regular expressions or
// comments in them.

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

// All TypeScript files under `src/`, tests included (for the markup check)
function allSources(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "node_modules" ? [] : allSources(full);
    }
    return /\.ts$/.test(entry.name) && !/\.d\.ts$/.test(entry.name)
      ? [full]
      : [];
  });
}

// The opening tags of `ecc-` elements in a text, with the expressions of
// template literals (`${...}`) blanked, so that a `>` in them doesn't end
// the tag: [offset, tag text]
// The index of the quote that ends the string starting at `i`
function stringEnd(text, i) {
  let j = i + 1;
  while (j < text.length && text[j] !== text[i]) j += text[j] === "\\" ? 2 : 1;
  return j;
}

// The index of the backtick that ends the template literal starting at `i`
function templateEnd(text, i) {
  let j = i + 1;
  while (j < text.length && text[j] !== "`") {
    if (text[j] === "\\") j += 2;
    // eslint-disable-next-line no-use-before-define
    else if (text.startsWith("${", j)) j = expressionEnd(text, j + 2) + 1;
    else j += 1;
  }
  return j;
}

// The index of the `}` that ends the expression of a `${` before `i`;
// strings and template literals in it are skipped
function expressionEnd(text, i) {
  let depth = 0;
  let j = i;
  while (j < text.length) {
    const c = text[j];
    if (c === '"' || c === "'") j = stringEnd(text, j);
    else if (c === "`") j = templateEnd(text, j);
    else if (c === "{") depth += 1;
    else if (c === "}") {
      if (depth === 0) return j;
      depth -= 1;
    }
    j += 1;
  }
  return j;
}

function eccTags(text) {
  const tags = [];
  const start = /<ecc-[a-z0-9-]+/g;
  let match = start.exec(text);
  while (match) {
    let i = match.index + match[0].length;
    let tag = match[0];
    while (i < text.length && text[i] !== ">") {
      if (text.startsWith("${", i)) {
        i = expressionEnd(text, i + 2);
      } else if (text[i] === '"' || text[i] === "'") {
        // A quoted value, with expressions in it: a `>` in it doesn't end
        // the tag, and the check ignores its content
        const quote = text[i];
        i += 1;
        while (i < text.length && text[i] !== quote) {
          i = text.startsWith("${", i) ? expressionEnd(text, i + 2) + 1 : i + 1;
        }
        tag += '""';
      } else tag += text[i];
      i += 1;
    }
    tags.push([match.index, tag]);
    start.lastIndex = i;
    match = start.exec(text);
  }
  return tags;
}

// camelCase attributes set on `ecc-` elements in one file's markup (plain
// and boolean attributes; property and event bindings are fine), as
// "<file>:<line>: <message>"
function markupProblems(file, text) {
  return eccTags(text).flatMap(([offset, tag]) =>
    [
      ...tag
        .replace(/"[^"]*"|'[^']*'/g, '""')
        .matchAll(/\s(\??)([a-z]+[A-Z][A-Za-z]*)(?=[\s=/]|$)/g),
    ].map(
      ([, prefix, name]) =>
        `${file}:${
          text.slice(0, offset).split("\n").length
        }: ${prefix}${name} on ${tag
          .split(/\s/)[0]
          .slice(1)} is read as ${name.toLowerCase()}; use ${prefix}${kebab(
          name
        )} or .${name}`
    )
  );
}

// The `attribute` option of a `@property(...)` decorator: the node of its
// value, or null if the decorator doesn't set it
function attributeOption(call) {
  const [options] = call.arguments;
  if (!options) return null;
  // Options from a variable or a spread can't be checked: report them
  if (
    !ts.isObjectLiteralExpression(options) ||
    options.properties.some((p) => ts.isSpreadAssignment(p))
  ) {
    return options;
  }
  const option = options.properties.find(
    (p) =>
      ts.isPropertyAssignment(p) &&
      (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) &&
      p.name.text === "attribute"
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
        } else if (ts.isStringLiteral(attribute)) {
          if (attribute.text !== kebab(name)) {
            found.push(
              `${where}: ${name} has attribute "${
                attribute.text
              }", expected "${kebab(name)}"`
            );
          }
        } else if (attribute.kind !== ts.SyntaxKind.FalseKeyword) {
          // `true` maps to the lower-case name; other values can't be checked
          found.push(
            `${where}: ${name} has attribute ${attribute.getText()}, expected "${kebab(
              name
            )}" (or false)`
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
    "  @property({ attribute: true }) fooBar = '';",
    "  @property({ ...opts }) barBaz = '';",
    '  @property({ "attribute": "quo-ted" }) quoTed = "";',
    "}",
  ].join("\n");
  assert.deepStrictEqual(problems("a.ts", text), [
    'a.ts:2: runId needs attribute: "run-id" (or false)',
    'a.ts:3: pageSize needs attribute: "page-size" (or false)',
    'a.ts:4: okId has attribute "run-id", expected "ok-id"',
    'a.ts:8: fooBar has attribute true, expected "foo-bar" (or false)',
    'a.ts:9: barBaz has attribute { ...opts }, expected "bar-baz" (or false)',
  ]);
});

test("camelCase attributes in markup are reported", () => {
  const text = [
    "html`<ecc-a-b isActive></ecc-a-b>",
    "  <ecc-a-c",
    "    ?isActive=${a > b}",
    "    .runId=${id}",
    "    @ecc-x=${(e) => e}",
    '    run-id="x"',
    '    value="const readOnly = true;"',
    '    label="a > b" fooBar',
    '    .v=${a + "}"} .w=${`}${"{"}`} barBaz',
    '    title="${a ? \'>\' : "}"}" bazQux',
    "  ></ecc-a-c>",
    '  <div someThing="x"></div>`',
  ].join("\n");
  assert.deepStrictEqual(markupProblems("a.ts", text), [
    "a.ts:1: isActive on ecc-a-b is read as isactive; use is-active or .isActive",
    "a.ts:2: ?isActive on ecc-a-c is read as isactive; use ?is-active or .isActive",
    "a.ts:2: fooBar on ecc-a-c is read as foobar; use foo-bar or .fooBar",
    "a.ts:2: barBaz on ecc-a-c is read as barbaz; use bar-baz or .barBaz",
    "a.ts:2: bazQux on ecc-a-c is read as bazqux; use baz-qux or .bazQux",
  ]);
});

// Files with markup for HTML authors: the demos (`*.html`) and READMEs of
// the packages, and the documentation pages (`*.mdx`; their React tabs use
// the wrappers, `<ECC...>`, which the check skips)
function markupFiles(dir, pattern) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return ["node_modules", "dist", ".next"].includes(entry.name)
        ? []
        : markupFiles(full, pattern);
    }
    return pattern.test(entry.name) ? [full] : [];
  });
}

test("no markup of the packages and docs sets a camelCase attribute on an ecc- element", () => {
  const root = path.join(__dirname, "..");
  const found = [
    ...fs
      .readdirSync(PACKAGES)
      .map((pkg) => path.join(PACKAGES, pkg, "src"))
      .filter((dir) => fs.existsSync(dir))
      .flatMap(allSources),
    ...fs
      .readdirSync(PACKAGES)
      .flatMap((pkg) => [
        ...markupFiles(path.join(PACKAGES, pkg, "demo"), /\.html$/),
        ...markupFiles(path.join(PACKAGES, pkg), /^README\.md$/).filter(
          (file) => path.dirname(file) === path.join(PACKAGES, pkg)
        ),
      ]),
    ...markupFiles(path.join(root, "apps", "documentation", "pages"), /\.mdx$/),
    path.join(root, "README.md"),
  ]
    .filter((file) => fs.existsSync(file))
    .flatMap((file) =>
      markupProblems(
        path.relative(path.join(__dirname, ".."), file),
        fs.readFileSync(file, "utf8")
      )
    );
  assert.deepStrictEqual(found, []);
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
