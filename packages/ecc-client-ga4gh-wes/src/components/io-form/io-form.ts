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
  allFields,
  defaultOf,
  describeInputs,
  Field,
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
import { parsePointer } from "../../io-schema/pointer.js";
import { descriptionTemplate } from "../../io-schema/descriptions.js";
import "@elixir-cloud/design/components/input/index.js";
import "@elixir-cloud/design/components/textarea/index.js";
import "@elixir-cloud/design/components/select/index.js";
import "@elixir-cloud/design/components/checkbox/index.js";
import "@elixir-cloud/design/components/label/index.js";
import "@elixir-cloud/design/components/skeleton/index.js";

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

  private validateInputs?: InputsValidator;

  /** Number of the latest schema check, to drop stale results */
  private checks = 0;

  /** The current input values (a copy). */
  get inputValues(): Record<string, unknown> {
    return deepCopy(this.current);
  }

  protected willUpdate(changed: PropertyValues<this>): void {
    if (changed.has("schema")) {
      this.load();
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
    this.showAll = false;
    if (this.schema === undefined || this.schema === null) {
      this.status = "empty";
      return;
    }
    this.status = "checking";
    const result = await checkIoSchema(this.schema);
    if (check !== this.checks) return;
    if (!result.valid) {
      this.status = "invalid";
      this.schemaErrors = result.errors;
      return;
    }
    this.schemaErrors = [];
    this.validateInputs = result.validateInputs;
    this.fields = describeInputs(this.schema as Record<string, unknown>);
    this.current = this.values ? deepCopy(this.values) : this.defaults();
    this.status = "ready";
    this.revalidate();
  }

  /** The defaults of all inputs. */
  private defaults(): Record<string, unknown> {
    let values: unknown = {};
    for (const field of this.fields) {
      const value = defaultOf(field);
      if (value !== undefined) values = setAt(values, field.path, value);
    }
    return isObject(values) ? values : {};
  }

  private revalidate(): void {
    const result = this.validateInputs?.(this.current);
    this.errors = result?.errors ?? [];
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
    const next = setAt(this.current, field.path, value);
    this.current = isObject(next) ? next : {};
    this.touched = new Set(this.touched).add(field.pointer);
    const localErrors = new Map(this.localErrors);
    if (problem) localErrors.set(field.pointer, problem);
    else localErrors.delete(field.pointer);
    this.localErrors = localErrors;
    this.revalidate();
  }

  private setRaw(field: Field, text: string | undefined): void {
    const rawText = new Map(this.rawText);
    if (text === undefined) rawText.delete(field.pointer);
    else rawText.set(field.pointer, text);
    this.rawText = rawText;
  }

  /** The field that shows an error: at its pointer, or the nearest above. */
  private fieldFor(pointer: string): Field | undefined {
    let best: Field | undefined;
    for (const field of allFields(this.fields)) {
      if (
        within(pointer, field.pointer) &&
        (!best || field.pointer.length > best.pointer.length)
      ) {
        best = field;
      }
    }
    return best;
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
    const pointers = new Set(
      [...allFields(this.fields)].map((field) => field.pointer)
    );
    for (const error of this.errors) {
      let placed = false;
      if (error.keyword === "required") {
        const object = getAt(this.current, parsePointer(error.pointer));
        for (const field of allFields(this.fields)) {
          const parent = field.pointer.slice(0, field.pointer.lastIndexOf("/"));
          if (
            parent === error.pointer &&
            field.required &&
            !(isObject(object) && field.name in object) &&
            pointers.has(field.pointer)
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
        : this.fields.map((field) => this.renderField(field, messages))}
    </form>`;
  }

  private renderField(field: Field, messages: Map<string, string[]>): unknown {
    const fieldMessages = this.shows(field.pointer)
      ? messages.get(field.pointer) ?? []
      : [];
    const id = `input${field.pointer.replace(/[^A-Za-z0-9_-]/g, "_")}`;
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
        ${field.children.map((child) => this.renderField(child, messages))}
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
      ${this.renderControl(field, id, fieldMessages.length > 0)}
      ${this.renderDescription(field)} ${renderMessages(fieldMessages)}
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

  private renderControl(field: Field, id: string, invalid: boolean) {
    const value = getAt(this.current, field.path);
    const raw = this.rawText.get(field.pointer);
    switch (field.control) {
      case "checkbox":
        return html`<label class="flex items-center gap-2 text-sm font-medium">
          <ecc-utils-design-checkbox
            id=${id}
            data-pointer=${field.pointer}
            .checked=${value === true}
            ?invalid=${invalid}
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
          .value=${raw ?? (value === undefined ? "" : String(value))}
          ?invalid=${invalid}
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
          (text) => (text === "" ? undefined : text)
        );
      case "time":
        return this.renderInput(
          field,
          id,
          "time",
          typeof value === "string" ? toTimeInput(value) : "",
          invalid,
          (text) => fromTimeInput(text, new Date())
        );
      case "datetime":
        return this.renderInput(
          field,
          id,
          "datetime-local",
          typeof value === "string" ? toDateTimeInput(value) : "",
          invalid,
          fromDateTimeInput
        );
      case "json":
        return this.renderJson(field, id, value, raw, invalid);
      default:
        return this.renderInput(
          field,
          id,
          "text",
          textOf(value),
          invalid,
          (text) => (text === "" ? undefined : text)
        );
    }
  }

  private renderInput(
    field: Field,
    id: string,
    type: string,
    shown: string,
    invalid: boolean,
    parse: (text: string) => unknown
  ) {
    return html`<ecc-utils-design-input
      id=${id}
      data-pointer=${field.pointer}
      type=${type}
      .label=${field.title}
      .value=${shown}
      ?invalid=${invalid}
      @ecc-input-changed=${(e: CustomEvent) =>
        this.setValue(field, parse(String(e.detail.value)))}
    ></ecc-utils-design-input>`;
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
