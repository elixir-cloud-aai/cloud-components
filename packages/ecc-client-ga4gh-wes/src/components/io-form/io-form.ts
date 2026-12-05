import { LitElement, html, css, nothing, PropertyValues } from "lit";
import { property, state } from "lit/decorators.js";
import { ComponentStyles as TailwindStyles } from "./tw-styles.js";
import { GlobalStyles } from "../../global.js";
import {
  checkIoSchema,
  InputsValidator,
  ValidationError,
} from "../../io-schema/validator.js";
import {
  branchesOf,
  branchLabel,
  defaultOf,
  describeBranch,
  describeInputs,
  describeItem,
  emptyValue,
  Field,
  jsonType,
  MAX_FIELDS,
  resolve,
  typeOf,
  withoutSections,
} from "../../io-schema/fields.js";
import {
  fromDateTimeInput,
  fromTimeInput,
  getAt,
  parseNumber,
  setAt,
  toDateTimeInput,
  toTimeInput,
} from "../../io-schema/values.js";
import { DEFAULT_ALLOWED_SCHEMES } from "../../io-schema/files.js";
import { fileValueErrors } from "../../io-schema/file-values.js";
import { parsePointer } from "../../io-schema/pointer.js";
import { withErrorMessages } from "../../io-schema/error-messages.js";
import { descriptionTemplate } from "../../io-schema/descriptions.js";
import "@elixir-cloud/design/components/input/index.js";
import "@elixir-cloud/design/components/textarea/index.js";
import "@elixir-cloud/design/components/select/index.js";
import "@elixir-cloud/design/components/checkbox/index.js";
import "@elixir-cloud/design/components/label/index.js";
import "@elixir-cloud/design/components/skeleton/index.js";
import "@elixir-cloud/design/components/multi-select/index.js";
import "@elixir-cloud/design/components/collapsible/index.js";

/** The payload of `ecc-io-form-changed`. */
export interface IoFormChange {
  /** The input values, without unset inputs */
  values: Record<string, unknown>;
  /** Whether the values pass the IO schema and the form's own checks */
  valid: boolean;
  /** The failures, with JSON Pointers into the values */
  errors: { pointer: string; message: string }[];
}

type Status = "empty" | "checking" | "invalid" | "ready";

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Compares lists of schemes by content, ignoring case. */
const sameSchemes = (a: unknown, b: unknown): boolean =>
  Array.isArray(a) && Array.isArray(b)
    ? a.join(" ").toLowerCase() === b.join(" ").toLowerCase()
    : a === b;

/** A choice of `enum` as text. */
const choiceLabel = (value: unknown) =>
  typeof value === "string" ? value : JSON.stringify(value);

/** Whether a pointer is the same as or inside another. */
const within = (pointer: string, outer: string) =>
  pointer === outer || pointer.startsWith(`${outer}/`);

/**
 * The bounds and step of a slider. The tighter of `minimum` and
 * `exclusiveMinimum` (and of the maxima) wins; an exclusive bound moves
 * inward to the next step (`multipleOf`, 1 for integers, else a thousandth
 * of the range), so that the slider can't reach it.
 */
function sliderRange(field: Field): { min: number; max: number; step: string } {
  const { schema } = field;
  const num = (value: unknown) =>
    typeof value === "number" ? value : undefined;
  const multipleOf = num(schema.multipleOf);
  const unit = multipleOf ?? (field.type === "integer" ? 1 : undefined);
  const lowIn = num(schema.minimum);
  const lowEx = num(schema.exclusiveMinimum);
  const highIn = num(schema.maximum);
  const highEx = num(schema.exclusiveMaximum);
  const low = Math.max(lowIn ?? -Infinity, lowEx ?? -Infinity);
  const high = Math.min(highIn ?? Infinity, highEx ?? Infinity);
  let min = Number.isFinite(low) ? low : 0;
  let max = Number.isFinite(high) ? high : 100;
  const nudge = unit ?? (max - min) / 1000;
  // Rounded to the decimals of the step, so that steps like 0.1 don't
  // drift (4.4, not 4.4000000000000004)
  const decimals = (() => {
    if (unit === undefined) return 0;
    const [digits, exponent] = String(unit).split("e");
    const fraction = digits.split(".")[1]?.length ?? 0;
    return Math.min(20, Math.max(0, fraction - Number(exponent ?? 0)));
  })();
  const at = (k: number) => Number((k * (unit as number)).toFixed(decimals));
  // The next step beyond a bound, in a direction (+1 or -1); the bound
  // itself where numbers are too coarse to step past it
  const beyond = (bound: number, direction: number): number => {
    const u = unit as number;
    const k = direction > 0 ? Math.floor(bound / u) : Math.ceil(bound / u);
    for (const next of [k + direction, k + 2 * direction]) {
      const value = at(next);
      if (direction > 0 ? value > bound : value < bound) return value;
    }
    return bound;
  };
  // An exclusive bound wins over an equal inclusive one
  if (lowEx !== undefined && lowEx === low) {
    min = unit === undefined ? low + nudge : beyond(low, 1);
  }
  if (highEx !== undefined && highEx === high) {
    max = unit === undefined ? high - nudge : beyond(high, -1);
  }
  const step = unit === undefined ? "any" : String(unit);
  return { min, max, step };
}

/** The values of `items.enum` of an array input. */
const itemChoices = (field: Field): unknown[] => {
  const { items } = field.schema;
  return isObject(items) && Array.isArray(items.enum) ? items.enum : [];
};

/** A value as the text of a text field. */
const textOf = (value: unknown): string => {
  if (value === undefined) return "";
  return typeof value === "string" ? value : String(value);
};

const deepCopy = <T>(value: T): T =>
  value === undefined ? value : JSON.parse(JSON.stringify(value));

/** The error messages of a field. */
const renderMessages = (messages: string[]) =>
  messages.length
    ? html`<div class="text-xs text-destructive" data-error role="alert">
        ${messages.map((message) => html`<p>${message}</p>`)}
      </div>`
    : nothing;

/**
 * @summary Renders an input form from a GA4GH IO Schema, validates the
 * values in the browser and emits them.
 * @since 2.0.0
 *
 * @property {object} schema - The IO schema (GA4GH IO Schema Profile 0.3.0).
 *   It is checked offline against the profile; an invalid schema shows its
 *   errors and no form.
 * @property {object} values - Values to start from; without them, the
 *   defaults of the schema.
 * @property {string[]} allowedSchemes - URI schemes that file references
 *   and links in descriptions may have (attribute `allowed-schemes`,
 *   separated by spaces or commas); default `drs https`.
 *
 * @method reportValidity - Shows the errors of all inputs, also of those
 *   that the user hasn't changed yet, and returns whether the values are
 *   valid.
 *
 * @fires ecc-io-form-changed - When the schema is loaded and whenever a
 *   value changes, with `{values, valid, errors}`. Never `workflow_params`.
 *
 * @csspart base - The form.
 */
export class ECCClientGa4ghWesIoForm extends LitElement {
  static styles = [
    TailwindStyles,
    GlobalStyles,
    css`
      :host {
        display: block;
        width: 100%;
      }
    `,
  ];

  @property({ attribute: false }) schema?: unknown;
  @property({ attribute: false }) values?: Record<string, unknown>;
  @property({
    attribute: "allowed-schemes",
    hasChanged: (value: unknown, old: unknown) => !sameSchemes(value, old),
    converter: {
      fromAttribute: (value: string | null) =>
        value === null
          ? [...DEFAULT_ALLOWED_SCHEMES]
          : value
              .split(/[\s,]+/)
              .filter(Boolean)
              .map((scheme) => scheme.toLowerCase()),
      toAttribute: (value: string[]) => value.join(" "),
    },
  })
  allowedSchemes: string[] = [...DEFAULT_ALLOWED_SCHEMES];

  @state() private status: Status = "empty";
  @state() private schemaErrors: ValidationError[] = [];
  @state() private fields: Field[] = [];
  @state() private current: Record<string, unknown> = {};
  @state() private errors: ValidationError[] = [];
  /** Problems found by the form itself (e.g. JSON that doesn't parse) */
  @state() private localErrors = new Map<string, string>();
  /** Raw text of fields whose value couldn't be parsed */
  @state() private rawText = new Map<string, string>();
  @state() private touched = new Set<string>();
  @state() private showAll = false;
  /** The chosen branch of each union input, by pointer */
  @state() private branches = new Map<string, number>();

  private validateInputs?: InputsValidator;

  /** The defaults of the inputs, to tell which inputs must be set */
  private defaultValues: Record<string, unknown> = {};

  /** Number of the latest schema check, to drop stale results */
  private checks = 0;

  /** The current input values (a copy). */
  get inputValues(): Record<string, unknown> {
    return deepCopy(this.current);
  }

  protected willUpdate(changed: PropertyValues<this>): void {
    if (changed.has("schema")) {
      this.load();
    } else if (
      changed.has("allowedSchemes") &&
      !changed.has("values") &&
      this.status === "ready"
    ) {
      this.revalidate();
    } else if (changed.has("values") && this.status === "ready") {
      this.current = deepCopy(this.values) ?? {};
      this.localErrors = new Map();
      this.rawText = new Map();
      this.revalidate();
    }
  }

  /** Shows the errors of all inputs and returns whether the values pass. */
  reportValidity(): boolean {
    this.showAll = true;
    return this.status === "ready" && this.isValid;
  }

  private get isValid(): boolean {
    return this.errors.length === 0 && this.localErrors.size === 0;
  }

  private async load(): Promise<void> {
    this.checks += 1;
    const check = this.checks;
    this.validateInputs = undefined;
    this.fields = [];
    this.errors = [];
    this.localErrors = new Map();
    this.rawText = new Map();
    this.touched = new Set();
    this.branches = new Map();
    this.showAll = false;
    if (this.schema === undefined || this.schema === null) {
      this.status = "empty";
      return;
    }
    this.status = "checking";
    let result: Awaited<ReturnType<typeof checkIoSchema>>;
    try {
      result = await checkIoSchema(this.schema);
    } catch (error) {
      // A validator set by the app may fail instead of reporting errors
      result = {
        valid: false,
        errors: [
          {
            pointer: "",
            keyword: "",
            schemaPointer: "",
            message: `The schema couldn't be checked: ${
              error instanceof Error ? error.message : String(error)
            }`,
          },
        ],
      };
    }
    if (check !== this.checks) return;
    if (!result.valid) {
      this.status = "invalid";
      this.schemaErrors = result.errors;
      return;
    }
    this.schemaErrors = [];
    this.validateInputs = result.validateInputs;
    this.fields = describeInputs(this.schema as Record<string, unknown>);
    this.defaultValues = this.defaults();
    this.current = this.values
      ? deepCopy(this.values)
      : deepCopy(this.defaultValues);
    this.status = "ready";
    this.revalidate();
  }

  /** The defaults of all inputs. */
  private defaults(): Record<string, unknown> {
    let values: unknown = {};
    for (const field of withoutSections(this.fields)) {
      const value = defaultOf(field, this.document);
      if (value !== undefined) values = setAt(values, field.path, value);
    }
    // Defaults of file references that the checks refuse aren't prefilled
    // Last first, so that removing a list item doesn't shift later ones
    for (const error of this.fileValueErrors(values).reverse()) {
      values = setAt(values, error.path, undefined);
    }
    return isObject(values) ? values : {};
  }

  private get document(): Record<string, unknown> {
    return isObject(this.schema) ? this.schema : {};
  }

  /** The items of a list input, by the current value. */
  private itemsOf(field: Field): Field[] {
    const value = getAt(this.current, field.path);
    const count = Array.isArray(value) ? value.length : 0;
    return Array.from({ length: count }, (_, i) =>
      describeItem(this.document, field, i)
    );
  }

  /** The branch of a union input: as chosen, else by the value's type. */
  private branchOf(field: Field): number {
    const chosen = this.branches.get(field.pointer);
    if (chosen !== undefined) return chosen;
    const value = getAt(this.current, field.path);
    if (value === undefined) return 0;
    const type = jsonType(value);
    const index = branchesOf(field).findIndex((branch) => {
      const branchType = typeOf(resolve(this.document, branch)).type;
      return (
        branchType === type || (branchType === "number" && type === "integer")
      );
    });
    return index === -1 ? 0 : index;
  }

  private liveCache?: {
    fields: Field[];
    current: unknown;
    branches: Map<string, number>;
    live: Field[];
    byPointer: Map<string, Field>;
  };

  /**
   * The live fields, computed once per state of the fields, values and
   * union choices, which are replaced, never changed in place.
   */
  private live(): { live: Field[]; byPointer: Map<string, Field> } {
    const cache = this.liveCache;
    if (
      cache &&
      cache.fields === this.fields &&
      cache.current === this.current &&
      cache.branches === this.branches
    ) {
      return cache;
    }
    const live = [...this.walkFields()];
    this.liveCache = {
      fields: this.fields,
      current: this.current,
      branches: this.branches,
      live,
      byPointer: new Map(live.map((field) => [field.pointer, field])),
    };
    return this.liveCache;
  }

  /** The fields with the items of lists and the branches of unions. */
  private liveFields(): Field[] {
    return this.live().live;
  }

  private *walkFields(fields: Field[] = this.fields): Generator<Field> {
    for (const field of fields) {
      // Sections share the location of their object: only their fields count
      if (field.control === "section") {
        yield* this.walkFields(field.children);
        // eslint-disable-next-line no-continue
        continue;
      }
      yield field;
      if (field.control === "list") {
        yield* this.walkFields(this.itemsOf(field));
      } else if (field.control === "union") {
        const branch = describeBranch(
          this.document,
          field,
          this.branchOf(field)
        );
        yield* this.walkFields(branch.children.length ? [branch] : []);
        if (branch.file) yield branch;
      } else {
        yield* this.walkFields(field.children);
      }
    }
  }

  /**
   * Refused file reference values, by the schema of the inputs rather than
   * by the controls, so that union branches the form doesn't show, tags,
   * tuples and maps are checked too.
   */
  private fileValueErrors(values: unknown) {
    return fileValueErrors(
      this.document,
      isObject(this.document.properties)
        ? this.document.properties.inputs
        : undefined,
      values,
      this.allowedSchemes
    );
  }

  /** Failures of file reference values, which JSON Schema can't check. */
  private fileErrors(): ValidationError[] {
    return this.fileValueErrors(this.current).map((error) => ({
      pointer: error.pointer,
      keyword: "x-ga4gh-file",
      schemaPointer: "",
      message: error.message,
    }));
  }

  private revalidate(): void {
    const result = this.validateInputs?.(this.current);
    const fields = this.live().byPointer;
    this.errors = withErrorMessages(
      [...(result?.errors ?? []), ...this.fileErrors()],
      this.schema,
      (pointer) => fields.get(pointer)?.schema
    );
    this.dispatchEvent(
      new CustomEvent<IoFormChange>("ecc-io-form-changed", {
        detail: {
          values: deepCopy(this.current),
          valid: this.isValid,
          errors: [
            ...[...this.localErrors].map(([pointer, message]) => ({
              pointer,
              message,
            })),
            ...this.errors.map(({ pointer, message }) => ({
              pointer,
              message,
            })),
          ],
        },
        bubbles: true,
        composed: true,
      })
    );
  }

  /** Sets the value of a field (`undefined` leaves it out). */
  private setValue(field: Field, value: unknown, problem?: string): void {
    // A cleared list item stays in the list, empty
    const item = typeof field.path[field.path.length - 1] === "number";
    const next = setAt(
      this.current,
      field.path,
      item && value === undefined ? emptyValue(field) : value
    );
    this.current = isObject(next) ? next : {};
    this.touched = new Set(this.touched).add(field.pointer);
    const localErrors = new Map(this.localErrors);
    if (problem) localErrors.set(field.pointer, problem);
    else localErrors.delete(field.pointer);
    this.localErrors = localErrors;
    this.revalidate();
  }

  /**
   * Removes an item of a list. The state kept by pointer (choices of union
   * branches, unparsed text, local errors, touched fields) moves with the
   * later items; a required list stays, empty.
   */
  private removeItem(field: Field, list: unknown, index: number): void {
    const next = (Array.isArray(list) ? list : []).filter(
      (_, j) => j !== index
    );
    const prefix = `${field.pointer}/`;
    const moved = (pointer: string): string | null => {
      if (!pointer.startsWith(prefix)) return pointer;
      const rest = pointer.slice(prefix.length);
      const slash = rest.indexOf("/");
      const item = Number(slash === -1 ? rest : rest.slice(0, slash));
      if (item === index) return null;
      if (item < index) return pointer;
      return `${prefix}${item - 1}${slash === -1 ? "" : rest.slice(slash)}`;
    };
    const move = <T>(map: Map<string, T>): Map<string, T> => {
      const result = new Map<string, T>();
      for (const [pointer, value] of map) {
        const to = moved(pointer);
        if (to !== null) result.set(to, value);
      }
      return result;
    };
    this.branches = move(this.branches);
    this.rawText = move(this.rawText);
    this.localErrors = move(this.localErrors);
    this.touched = new Set(
      [...this.touched].map(moved).filter((p): p is string => p !== null)
    );
    this.setValue(
      field,
      next.length || field.required ? next : undefined,
      this.localErrors.get(field.pointer)
    );
  }

  private setRaw(field: Field, text: string | undefined): void {
    const rawText = new Map(this.rawText);
    if (text === undefined) rawText.delete(field.pointer);
    else rawText.set(field.pointer, text);
    this.rawText = rawText;
  }

  /** The field that shows an error: at its pointer, or the nearest above. */
  private fieldFor(pointer: string): Field | undefined {
    const { byPointer } = this.live();
    let at = pointer;
    for (;;) {
      const field = byPointer.get(at);
      if (field) return field;
      if (at === "") return undefined;
      at = at.slice(0, at.lastIndexOf("/"));
    }
  }

  /**
   * The messages to show, by the pointer of the field that shows them; ""
   * for errors of the values as a whole. A missing required input is shown
   * at that input.
   */
  private messages(): Map<string, string[]> {
    const messages = new Map<string, string[]>();
    const add = (pointer: string, message: string) => {
      const list = messages.get(pointer) ?? [];
      if (!list.includes(message)) list.push(message);
      messages.set(pointer, list);
    };
    // The fields by the pointer of their object
    const byParent = new Map<string, Field[]>();
    for (const field of this.liveFields()) {
      const parent = field.pointer.slice(0, field.pointer.lastIndexOf("/"));
      byParent.set(parent, [...(byParent.get(parent) ?? []), field]);
    }
    for (const error of this.errors) {
      let placed = false;
      if (error.keyword === "required") {
        const object = getAt(this.current, parsePointer(error.pointer));
        for (const field of byParent.get(error.pointer) ?? []) {
          if (
            field.required &&
            !(
              isObject(object) &&
              Object.prototype.hasOwnProperty.call(object, field.name)
            )
          ) {
            add(field.pointer, "This input is required.");
            placed = true;
          }
        }
      }
      if (!placed) {
        const field = this.fieldFor(error.pointer);
        add(field?.pointer ?? "", error.message);
      }
    }
    for (const [pointer, message] of this.localErrors) add(pointer, message);
    return messages;
  }

  /** Whether the errors of a field are shown. */
  private shows(pointer: string): boolean {
    if (this.showAll) return true;
    for (const touched of this.touched) {
      if (within(touched, pointer) || within(pointer, touched)) return true;
    }
    return false;
  }

  render() {
    switch (this.status) {
      case "empty":
        return nothing;
      case "checking":
        return html`<div class="space-y-2" data-checking>
          <ecc-utils-design-skeleton
            class="h-9 w-full"
          ></ecc-utils-design-skeleton>
          <ecc-utils-design-skeleton
            class="h-9 w-full"
          ></ecc-utils-design-skeleton>
        </div>`;
      case "invalid":
        return this.renderSchemaErrors();
      default:
        return this.renderForm();
    }
  }

  private renderSchemaErrors() {
    return html`<div
      class="rounded-md border border-destructive p-3 text-sm"
      role="alert"
      data-schema-errors
    >
      <p class="font-medium text-destructive">
        This IO schema can't be used: it doesn't conform to the GA4GH IO Schema
        Profile.
      </p>
      <ul class="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
        ${this.schemaErrors
          .slice(0, 20)
          .map(
            (error) =>
              html`<li>
                <code class="font-mono text-xs">${error.pointer || "/"}</code>:
                ${error.message}
              </li>`
          )}
      </ul>
    </div>`;
  }

  private renderForm() {
    const messages = this.messages();
    const general = this.shows("") || this.showAll ? messages.get("") : [];
    return html`<form
      part="base"
      class="space-y-4"
      novalidate
      @submit=${(e: Event) => e.preventDefault()}
    >
      ${general && general.length
        ? html`<div
            class="rounded-md border border-destructive p-3 text-sm text-destructive"
            role="alert"
            data-form-errors
          >
            ${general.map((message) => html`<p>${message}</p>`)}
          </div>`
        : nothing}
      ${this.fields.length === 0
        ? html`<p class="text-sm text-muted-foreground" data-no-inputs>
            This workflow has no inputs to set.
          </p>`
        : this.renderFields(this.fields, messages)}
    </form>`;
  }

  /**
   * Whether users must set an input: it is required, no default gives it a
   * value, and its object is set (keywords, "Hidden inputs").
   */
  private mustSet(field: Field): boolean {
    if (!field.required) return false;
    if (getAt(this.defaultValues, field.path) !== undefined) return false;
    const parent = field.path.slice(0, -1);
    return parent.length === 0 || getAt(this.current, parent) !== undefined;
  }

  /** Whether a value at or inside an input fails validation. */
  private failing(field: Field): boolean {
    return [
      ...this.errors,
      ...[...this.localErrors.keys()].map((pointer) => ({ pointer })),
    ].some((error) => within(error.pointer, field.pointer));
  }

  /**
   * Renders inputs; hidden ones (`x-ga4gh-hidden`) go under "Advanced",
   * except those that users must set or whose values fail.
   */
  private renderFields(fields: Field[], messages: Map<string, string[]>) {
    const advanced = fields.filter(
      (field) =>
        field.schema["x-ga4gh-hidden"] === true &&
        !this.mustSet(field) &&
        !this.failing(field)
    );
    const shown = fields.filter((field) => !advanced.includes(field));
    return html`${shown.map((field) => this.renderField(field, messages))}
    ${advanced.length
      ? html`<ecc-utils-design-collapsible data-advanced>
          <ecc-utils-design-collapsible-trigger>
            <span
              class="cursor-pointer text-sm font-medium text-muted-foreground hover:underline"
              >Advanced (${advanced.length})</span
            >
          </ecc-utils-design-collapsible-trigger>
          <ecc-utils-design-collapsible-content>
            <div class="space-y-4 pt-3">
              ${advanced.map((field) => this.renderField(field, messages))}
            </div>
          </ecc-utils-design-collapsible-content>
        </ecc-utils-design-collapsible>`
      : nothing}`;
  }

  private renderField(field: Field, messages: Map<string, string[]>): unknown {
    const fieldMessages = this.shows(field.pointer)
      ? messages.get(field.pointer) ?? []
      : [];
    const id = `input${field.pointer.replace(
      /[^A-Za-z0-9-]/g,
      (c) => `_${c.charCodeAt(0).toString(16)}_`
    )}`;
    if (field.control === "section") {
      return html`<section
        class="space-y-4 border-t border-border pt-4"
        data-section=${field.title}
      >
        ${field.title
          ? html`<h3 class="text-sm font-semibold">${field.title}</h3>`
          : nothing}
        ${this.renderDescription(field)}
        ${this.renderFields(field.children, messages)}
      </section>`;
    }
    if (field.control === "group") {
      return html`<fieldset
        class="space-y-4 rounded-md border border-border p-4"
        data-pointer=${field.pointer}
      >
        <legend class="px-1 text-sm font-medium">
          ${field.title}${field.required
            ? html`<span class="text-destructive"> *</span>`
            : nothing}
        </legend>
        ${this.renderDescription(field)} ${renderMessages(fieldMessages)}
        ${this.renderFields(field.children, messages)}
      </fieldset>`;
    }
    return html`<div class="grid gap-1.5" data-field=${field.pointer}>
      ${field.control === "checkbox"
        ? nothing
        : html`<ecc-utils-design-label for=${id} class="text-sm font-medium">
            ${field.title}${field.required
              ? html`<span class="text-destructive"> *</span>`
              : nothing}
          </ecc-utils-design-label>`}
      ${this.renderControl(field, id, fieldMessages.length > 0, messages)}
      ${this.renderNullToggle(field)} ${this.renderDescription(field)}
      ${renderMessages(fieldMessages)}
    </div>`;
  }

  private renderDescription(field: Field) {
    const description = descriptionTemplate(field.schema, this.allowedSchemes);
    return description === nothing
      ? nothing
      : html`<div
          class="whitespace-pre-line text-xs text-muted-foreground"
          data-description
        >
          ${description}
        </div>`;
  }

  /**
   * A checkbox that sets a nullable input to `null`, where `null` passes
   * its type (choices offer `null` themselves if `enum` has it).
   */
  private renderNullToggle(field: Field) {
    if (!field.nullable || field.choices || field.control === "group") {
      return nothing;
    }
    const isNull = getAt(this.current, field.path) === null;
    return html`<label
      class="flex items-center gap-2 text-xs text-muted-foreground"
    >
      <ecc-utils-design-checkbox
        aria-label=${`No value (null) for ${field.title}`}
        data-null=${field.pointer}
        .checked=${isNull}
        @ecc-input-changed=${(e: CustomEvent) => {
          this.setRaw(field, undefined);
          this.setValue(field, e.detail.checked ? null : undefined);
        }}
      ></ecc-utils-design-checkbox>
      No value (null)
    </label>`;
  }

  private renderControl(
    field: Field,
    id: string,
    invalid: boolean,
    messages: Map<string, string[]>
  ): unknown {
    const value = getAt(this.current, field.path);
    const raw = this.rawText.get(field.pointer);
    switch (field.control) {
      case "checkbox":
        return html`<label class="flex items-center gap-2 text-sm font-medium">
          <ecc-utils-design-checkbox
            id=${id}
            aria-label=${field.title}
            data-pointer=${field.pointer}
            .checked=${value === true}
            ?invalid=${invalid}
            ?disabled=${field.nullable && value === null}
            @ecc-input-changed=${(e: CustomEvent) =>
              this.setValue(field, Boolean(e.detail.checked))}
          ></ecc-utils-design-checkbox>
          <span
            >${field.title}${field.required
              ? html`<span class="text-destructive"> *</span>`
              : nothing}</span
          >
        </label>`;
      case "select":
        return this.renderSelect(field, id, value, invalid);
      case "number":
        return html`<ecc-utils-design-input
          id=${id}
          data-pointer=${field.pointer}
          type="text"
          inputmode=${field.type === "integer" ? "numeric" : "decimal"}
          .label=${field.title}
          .value=${raw ??
          (value === undefined || value === null ? "" : String(value))}
          ?invalid=${invalid}
          ?disabled=${field.nullable && value === null}
          @ecc-input-changed=${(e: CustomEvent) => {
            const text = String(e.detail.value);
            this.setRaw(field, text);
            this.setValue(field, parseNumber(text));
          }}
        ></ecc-utils-design-input>`;
      case "date":
        return this.renderInput(
          field,
          id,
          "date",
          String(value ?? ""),
          invalid,
          (text) => (text === "" ? undefined : text),
          field.nullable && value === null
        );
      case "time":
        return this.renderInput(
          field,
          id,
          "time",
          typeof value === "string" ? toTimeInput(value) : "",
          invalid,
          (text) => fromTimeInput(text, new Date()),
          field.nullable && value === null
        );
      case "datetime":
        return this.renderInput(
          field,
          id,
          "datetime-local",
          typeof value === "string" ? toDateTimeInput(value) : "",
          invalid,
          fromDateTimeInput,
          field.nullable && value === null
        );
      case "json":
        return this.renderJson(field, id, value, raw, invalid);
      case "list":
        // Too many items for fields: the list is edited as JSON
        return Array.isArray(value) && value.length > MAX_FIELDS
          ? this.renderJson(field, id, value, raw, invalid)
          : this.renderList(field, messages);
      case "union":
        return this.renderUnion(field, id, messages);
      case "textarea":
        return html`<ecc-utils-design-textarea
          id=${id}
          data-pointer=${field.pointer}
          rows="4"
          .label=${field.title}
          .value=${textOf(value)}
          ?invalid=${invalid}
          ?disabled=${field.nullable && value === null}
          @ecc-input-changed=${(e: CustomEvent) => {
            const text = String(e.detail.value);
            this.setValue(field, text === "" ? undefined : text);
          }}
        ></ecc-utils-design-textarea>`;
      case "slider":
        return this.renderSlider(field, id, value, invalid);
      case "file":
        return this.renderFile(field, id, value, invalid);
      case "multiselect":
        return this.renderMultiSelect(field, id, value, invalid);
      case "typeahead":
        return this.renderTypeahead(field, id, value, invalid);
      case "color":
        return html`<div class="flex items-center gap-2">
          <ecc-utils-design-input
            id=${id}
            data-pointer=${field.pointer}
            type="color"
            class="w-16"
            .label=${field.title}
            .value=${typeof value === "string" ? value : "#000000"}
            ?invalid=${invalid}
            ?disabled=${field.nullable && value === null}
            @ecc-input-changed=${(e: CustomEvent) =>
              this.setValue(field, String(e.detail.value).toLowerCase())}
          ></ecc-utils-design-input>
          <span class="font-mono text-xs text-muted-foreground"
            >${typeof value === "string" ? value : "(not set)"}</span
          >
        </div>`;
      case "tags":
        return html`<ecc-utils-design-textarea
          id=${id}
          data-pointer=${field.pointer}
          rows="3"
          .label=${field.title}
          placeholder="One per line"
          .value=${raw ??
          (Array.isArray(value) ? value.map((v) => String(v)).join("\n") : "")}
          ?invalid=${invalid}
          ?disabled=${field.nullable && value === null}
          @ecc-input-changed=${(e: CustomEvent) => {
            const text = String(e.detail.value);
            this.setRaw(field, text);
            const tags = text
              .split("\n")
              .map((tag) => tag.trim())
              .filter(Boolean);
            this.setValue(field, tags.length ? tags : undefined);
          }}
        ></ecc-utils-design-textarea>`;
      default:
        return this.renderInput(
          field,
          id,
          "text",
          textOf(value),
          invalid,
          (text) => (text === "" ? undefined : text),
          field.nullable && value === null
        );
    }
  }

  private renderInput(
    field: Field,
    id: string,
    type: string,
    shown: string,
    invalid: boolean,
    parse: (text: string) => unknown,
    disabled = false
  ) {
    return html`<ecc-utils-design-input
      id=${id}
      data-pointer=${field.pointer}
      type=${type}
      .label=${field.title}
      .value=${shown}
      ?invalid=${invalid}
      ?disabled=${disabled}
      @ecc-input-changed=${(e: CustomEvent) =>
        this.setValue(field, parse(String(e.detail.value)))}
    ></ecc-utils-design-input>`;
  }

  private renderFile(
    field: Field,
    id: string,
    value: unknown,
    invalid: boolean
  ) {
    const declared = Array.isArray(field.file?.schemes)
      ? (field.file?.schemes as unknown[]).map(String)
      : undefined;
    const schemes = this.allowedSchemes.filter(
      (scheme) => !declared || declared.includes(scheme)
    );
    const kind = field.file?.kind === "directory" ? "directory" : "file";
    const placeholder = [
      ...schemes.map((scheme) => `${scheme}://...`),
      ...(declared ? [] : ["relative/path"]),
    ].join(" or ");
    return html`<ecc-utils-design-input
      id=${id}
      data-pointer=${field.pointer}
      data-file=${kind}
      type="text"
      .label=${field.title}
      placeholder=${placeholder}
      .value=${textOf(value)}
      ?invalid=${invalid}
      ?disabled=${field.nullable && value === null}
      @ecc-input-changed=${(e: CustomEvent) => {
        // Kept as entered, so that the checks refuse surrounding spaces
        const text = String(e.detail.value);
        this.setValue(field, text === "" ? undefined : text);
      }}
    ></ecc-utils-design-input>`;
  }

  private renderList(field: Field, messages: Map<string, string[]>) {
    const items = this.itemsOf(field);
    const { minItems, maxItems } = field.schema;
    const canAdd = typeof maxItems !== "number" || items.length < maxItems;
    const canRemove = typeof minItems !== "number" || items.length > minItems;
    const list = getAt(this.current, field.path);
    return html`<div class="space-y-2" data-list=${field.pointer}>
      ${items.map(
        (item, i) => html`<div class="flex items-start gap-2" data-item>
          <div class="flex-1">${this.renderField(item, messages)}</div>
          <button
            type="button"
            class="mt-6 rounded-md border border-border px-2 py-1 text-xs hover:bg-muted disabled:opacity-50"
            aria-label=${`Remove ${item.title} of ${field.title}`}
            data-remove
            ?disabled=${!canRemove || (field.nullable && list === null)}
            @click=${() => this.removeItem(field, list, i)}
          >
            Remove
          </button>
        </div>`
      )}
      <button
        type="button"
        class="rounded-md border border-border px-3 py-1 text-xs hover:bg-muted disabled:opacity-50"
        data-add
        aria-label=${`Add an item to ${field.title}`}
        ?disabled=${!canAdd || (field.nullable && list === null)}
        @click=${() => {
          const current = Array.isArray(list) ? list : [];
          const item = describeItem(this.document, field, current.length);
          this.setValue(field, [...current, emptyValue(item)]);
        }}
      >
        Add
      </button>
    </div>`;
  }

  private renderUnion(
    field: Field,
    id: string,
    messages: Map<string, string[]>
  ): unknown {
    const branches = branchesOf(field);
    const index = this.branchOf(field);
    const branch = describeBranch(this.document, field, index);
    return html`<div class="space-y-2" data-union=${field.pointer}>
      <select
        id=${id}
        class="h-9 rounded-md border border-input bg-transparent px-2 text-sm"
        aria-label=${`Form of ${field.title}`}
        data-branch
        .value=${String(index)}
        @change=${(e: Event) => {
          const next = Number((e.target as HTMLSelectElement).value);
          this.branches = new Map(this.branches).set(field.pointer, next);
          const chosen = describeBranch(this.document, field, next);
          this.setRaw(chosen, undefined);
          this.setValue(field, defaultOf(chosen));
        }}
      >
        ${branches.map(
          (b, i) =>
            html`<option value=${String(i)} ?selected=${i === index}>
              ${branchLabel(this.document, b, i)}
            </option>`
        )}
      </select>
      ${branch.control === "group"
        ? branch.children.map((child) => this.renderField(child, messages))
        : this.renderControl(
            { ...branch, pointer: field.pointer },
            `${id}-value`,
            (messages.get(field.pointer) ?? []).length > 0,
            messages
          )}
    </div>`;
  }

  private renderSlider(
    field: Field,
    id: string,
    value: unknown,
    invalid: boolean
  ) {
    const { min, max, step } = sliderRange(field);
    return html`<div class="flex items-center gap-3">
      <ecc-utils-design-input
        id=${id}
        data-pointer=${field.pointer}
        type="range"
        min=${min}
        max=${max}
        step=${step}
        .label=${field.title}
        .value=${typeof value === "number" ? String(value) : String(min)}
        ?invalid=${invalid}
        ?disabled=${field.nullable && value === null}
        @ecc-input-changed=${(e: CustomEvent) =>
          this.setValue(field, parseNumber(String(e.detail.value)))}
      ></ecc-utils-design-input>
      <span
        class="w-16 text-right font-mono text-xs"
        aria-live="polite"
        data-slider-value
        >${typeof value === "number" ? value : "(not set)"}</span
      >
    </div>`;
  }

  private renderMultiSelect(
    field: Field,
    id: string,
    value: unknown,
    invalid: boolean
  ) {
    const choices = itemChoices(field);
    const chosen = Array.isArray(value)
      ? choices
          .map((choice, i) => (value.includes(choice) ? String(i) : ""))
          .filter(Boolean)
      : [];
    return html`<ecc-utils-design-multi-select
      id=${id}
      aria-label=${field.title}
      data-pointer=${field.pointer}
      .value=${chosen}
      ?invalid=${invalid}
      ?disabled=${field.nullable && value === null}
      @ecc-input-changed=${(e: CustomEvent) => {
        const indexes = (e.detail.value as string[]).map(Number);
        const values = choices.filter((_, i) => indexes.includes(i));
        this.setValue(field, values.length ? values : undefined);
      }}
    >
      <ecc-utils-design-multi-select-trigger></ecc-utils-design-multi-select-trigger>
      <ecc-utils-design-multi-select-content>
        ${choices.map(
          (choice, i) =>
            html`<ecc-utils-design-multi-select-item value=${String(i)}
              >${choiceLabel(choice)}</ecc-utils-design-multi-select-item
            >`
        )}
      </ecc-utils-design-multi-select-content>
    </ecc-utils-design-multi-select>`;
  }

  private renderTypeahead(
    field: Field,
    id: string,
    value: unknown,
    invalid: boolean
  ) {
    const examples = (
      Array.isArray(field.schema.examples) ? field.schema.examples : []
    ).filter((example): example is string => typeof example === "string");
    return html`${this.renderInput(
        field,
        id,
        "text",
        textOf(value),
        invalid,
        (text) => (text === "" ? undefined : text),
        field.nullable && value === null
      )}
      <div
        class="flex flex-wrap gap-1"
        role="group"
        aria-label=${`Suggestions for ${field.title}`}
        data-suggestions
      >
        ${examples.map(
          (example) =>
            html`<button
              type="button"
              class="rounded-md border border-border px-2 py-0.5 text-xs hover:bg-muted disabled:opacity-50"
              ?disabled=${field.nullable && value === null}
              @click=${() => this.setValue(field, example)}
            >
              ${example}
            </button>`
        )}
      </div>`;
  }

  private renderSelect(
    field: Field,
    id: string,
    value: unknown,
    invalid: boolean
  ) {
    const choices = field.choices ?? [];
    const index = choices.findIndex(
      (choice) => JSON.stringify(choice) === JSON.stringify(value)
    );
    return html`<ecc-utils-design-select
      id=${id}
      aria-label=${field.title}
      data-pointer=${field.pointer}
      .value=${index === -1 ? "" : String(index)}
      ?invalid=${invalid}
      @ecc-input-changed=${(e: CustomEvent) => {
        const chosen = String(e.detail.value);
        this.setValue(
          field,
          chosen === "" ? undefined : choices[Number(chosen)]
        );
      }}
    >
      <ecc-utils-design-select-trigger class="h-9">
        <ecc-utils-design-select-value
          placeholder="Choose a value"
        ></ecc-utils-design-select-value>
      </ecc-utils-design-select-trigger>
      <ecc-utils-design-select-content>
        ${field.required
          ? nothing
          : html`<ecc-utils-design-select-item value=""
              >(not set)</ecc-utils-design-select-item
            >`}
        ${choices.map(
          (choice, i) =>
            html`<ecc-utils-design-select-item value=${String(i)}
              >${choiceLabel(choice)}</ecc-utils-design-select-item
            >`
        )}
      </ecc-utils-design-select-content>
    </ecc-utils-design-select>`;
  }

  private renderJson(
    field: Field,
    id: string,
    value: unknown,
    raw: string | undefined,
    invalid: boolean
  ) {
    return html`<ecc-utils-design-textarea
      id=${id}
      data-pointer=${field.pointer}
      class="font-mono"
      rows="4"
      .label=${field.title}
      placeholder="JSON"
      .value=${raw ??
      (value === undefined ? "" : JSON.stringify(value, null, 2))}
      ?invalid=${invalid}
      ?disabled=${field.nullable && value === null}
      @ecc-input-changed=${(e: CustomEvent) => {
        const text = String(e.detail.value);
        this.setRaw(field, text);
        if (text.trim() === "") {
          this.setValue(field, undefined);
          return;
        }
        try {
          this.setValue(field, JSON.parse(text));
        } catch {
          this.setValue(field, undefined, "This isn't valid JSON.");
        }
      }}
    ></ecc-utils-design-textarea>`;
  }
}

export default ECCClientGa4ghWesIoForm;
