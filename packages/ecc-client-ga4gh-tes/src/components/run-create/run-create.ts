import { LitElement, html, css } from "lit";
import { property, state } from "lit/decorators.js";
import { ComponentStyles as TailwindStyles } from "./tw-styles.js";
import { GlobalStyles } from "../../global.js";
import {
  TesProvider,
  TaskRequest,
  Executor,
  Input,
  Output,
} from "../../providers/tes-provider.js";
import { RestTesProvider } from "../../providers/rest-tes-provider.js";
import "@elixir-cloud/design/components/button/index.js";
import "@elixir-cloud/design/components/input/index.js";
import "@elixir-cloud/design/components/label/index.js";
import "@elixir-cloud/design/components/textarea/index.js";
import "@elixir-cloud/design/components/checkbox/index.js";
import "@elixir-cloud/design/components/separator/index.js";
import "@elixir-cloud/design/components/collapsible/index.js";

type Row = Record<string, string>;

interface ExecutorForm {
  image: string;
  command: string;
  original?: Executor;
  workdir: string;
  stdin: string;
  stdout: string;
  stderr: string;
  env: Row[];
  ignoreError: boolean;
}

interface FormState {
  name: string;
  description: string;
  executors: ExecutorForm[];
  inputs: Row[];
  outputs: Row[];
  tags: Row[];
  volumes: Row[];
  cpuCores: string;
  ramGb: string;
  diskGb: string;
  zones: string;
  preemptible: boolean;
  backendParametersStrict: boolean;
  backendParameters: Row[];
}

type ListKey = "inputs" | "outputs" | "tags" | "volumes" | "backendParameters";

const NO_SOURCE_ERROR =
  "Please provide either a base URL for the TES API or a custom provider.";

const emptyExecutor = (): ExecutorForm => ({
  image: "",
  command: "",
  workdir: "",
  stdin: "",
  stdout: "",
  stderr: "",
  env: [],
  ignoreError: false,
});

const emptyForm = (): FormState => ({
  name: "",
  description: "",
  executors: [emptyExecutor()],
  inputs: [],
  outputs: [],
  tags: [],
  volumes: [],
  cpuCores: "",
  ramGb: "",
  diskGb: "",
  zones: "",
  preemptible: false,
  backendParametersStrict: false,
  backendParameters: [],
});

// Servers may return null for unset fields. Normalize the copy used by
// both the editable form and an unchanged submission.
const copyTask = (source: TaskRequest): TaskRequest => {
  // JSON snapshots reactive proxies and omits undefined optional fields.
  const task: TaskRequest = JSON.parse(JSON.stringify(source));
  const fields = [
    task,
    task.resources,
    ...(task.executors ?? []),
    ...(task.inputs ?? []),
    ...(task.outputs ?? []),
  ];
  for (const record of fields) {
    if (record) {
      for (const [key, value] of Object.entries(record)) {
        if (value === null) Reflect.deleteProperty(record, key);
      }
    }
  }
  return task;
};

const toRows = (record: Record<string, string> = {}): Row[] =>
  Object.entries(record).map(([key, value]) => ({
    key,
    value,
    originalKey: key,
  }));

const taskToForm = (task: TaskRequest): FormState => {
  const { resources } = task;
  return {
    name: task.name ?? "",
    description: task.description ?? "",
    executors: (task.executors ?? []).map((ex) => ({
      ...emptyExecutor(),
      ...ex,
      command: (ex.command ?? []).join("\n"),
      original: ex,
      env: toRows(ex.env),
      ignoreError: ex.ignore_error ?? false,
    })),
    inputs: (task.inputs ?? []).map(({ streamable, ...input }) => ({
      ...input,
      ...(streamable === undefined ? {} : { streamable: String(streamable) }),
    })),
    outputs: (task.outputs ?? []).map((output) => ({ ...output })),
    volumes: (task.volumes ?? []).map((value) => ({ value })),
    tags: toRows(task.tags),
    cpuCores: resources?.cpu_cores?.toString() ?? "",
    ramGb: resources?.ram_gb?.toString() ?? "",
    diskGb: resources?.disk_gb?.toString() ?? "",
    zones: resources?.zones?.join(", ") ?? "",
    preemptible: resources?.preemptible ?? false,
    backendParameters: toRows(resources?.backend_parameters),
    backendParametersStrict: resources?.backend_parameters_strict ?? false,
  };
};

const toRecord = (rows: Row[]): Record<string, string> | undefined => {
  const entries: [string, string][] = [];
  for (const { key, originalKey, value } of rows) {
    // Only normalize new or edited keys. Supplied keys may differ by whitespace.
    const name = key === originalKey ? key : key?.trim() || undefined;
    if (name !== undefined) entries.push([name, value ?? ""]);
  }
  return entries.length ? Object.fromEntries(entries) : undefined;
};

const compact = <T extends object>(obj: T): T =>
  Object.fromEntries(
    Object.entries(obj).filter(([, v]) => v !== "" && v !== undefined)
  ) as T;

const optionalNumber = (value: string): number | undefined =>
  value.trim() ? Number(value) : undefined;

const optionalFlag = (value: boolean, initial?: boolean) =>
  value || initial !== undefined ? value : undefined;

const isAbsolutePath = (path: string): boolean => path.startsWith("/");

const cleanRow = (row: Row): Row => {
  const out: Row = {};
  Object.entries(row).forEach(([k, v]) => {
    // Inline `content` is data, so it is the only value kept untrimmed.
    const value = k === "content" ? v : v?.trim();
    if (value) out[k] = value;
  });
  return out;
};

const hasWildcardMarker = (path: string): boolean =>
  path.includes("*") || path.includes("?") || path.includes("[");

/**
 * @summary Component for creating tasks on a TES service
 * @since 2.0.0
 *
 * @property {string} baseUrl - Base URL of the TES instance/gateway
 * @property {TaskRequest} task - Initial task, copied into the editable form
 * @property {TesProvider} provider - Custom data provider (optional, overrides baseUrl)
 *
 * @fires ecc-run-submitted - Fired when a task is successfully created
 * @fires ecc-run-create-failed - Fired when task creation fails
 * @fires ecc-run-create-reset - Fired when the form is reset
 */
export class ECCClientGa4ghTesRunCreate extends LitElement {
  static styles = [
    TailwindStyles,
    GlobalStyles,
    css`
      :host {
        display: block;
        width: 100%;
      }

      .success-message {
        color: var(--ecc-success, #15803d);
        font-size: 0.875rem;
      }
      :host([dark]) .success-message {
        color: var(--ecc-success, #86efac);
      }
    `,
  ];

  @property({ type: String, reflect: true }) baseUrl = "";
  @property({ attribute: false }) provider?: TesProvider;

  @property({ attribute: false }) task?: TaskRequest;

  private prefill?: { task: TaskRequest; form: FormState };

  protected willUpdate(changed: Map<PropertyKey, unknown>): void {
    if (changed.has("task") && this.task) {
      const task = copyTask(this.task);
      this.form = taskToForm(task);
      this.prefill = { task, form: this.form };
      this.error = null;
      this.success = null;
    }
  }

  @state() private form: FormState = emptyForm();
  @state() private submitting = false;
  @state() private error: string | null = null;
  @state() private success: string | null = null;

  private get activeProvider(): TesProvider | null {
    if (this.provider) return this.provider;
    return this.baseUrl ? new RestTesProvider(this.baseUrl) : null;
  }

  private setField<K extends keyof FormState>(key: K, value: FormState[K]) {
    this.form = { ...this.form, [key]: value };
  }

  private setRow(key: ListKey, index: number, field: string, value: string) {
    this.setField(
      key,
      this.form[key].map((row, i) =>
        i === index ? { ...row, [field]: value } : row
      )
    );
  }

  private addRow(key: ListKey) {
    this.setField(key, [...this.form[key], {}]);
  }

  private removeRow(key: ListKey, index: number) {
    this.setField(
      key,
      this.form[key].filter((_, i) => i !== index)
    );
  }

  private updateExecutor(index: number, patch: Partial<ExecutorForm>) {
    this.setField(
      "executors",
      this.form.executors.map((ex, i) =>
        i === index ? { ...ex, ...patch } : ex
      )
    );
  }

  private buildRequest(): TaskRequest {
    const { form } = this;
    // Edits replace the form. Preserve even explicit false and empty fields
    // when submitting the untouched task.
    if (form === this.prefill?.form) return structuredClone(this.prefill.task);

    const executors: Executor[] = form.executors.map((ex) => ({
      ...compact({
        image: ex.image.trim(),
        workdir: ex.workdir.trim(),
        stdin: ex.stdin.trim(),
        stdout: ex.stdout.trim(),
        stderr: ex.stderr.trim(),
        ignore_error: optionalFlag(ex.ignoreError, ex.original?.ignore_error),
      }),
      command:
        ex.original && ex.original.command?.join("\n") === ex.command
          ? [...ex.original.command]
          : ex.command.split(/\r?\n/),
      env: toRecord(ex.env),
    })) as Executor[];

    const initial = this.prefill?.task.resources;
    const resources = compact({
      cpu_cores: optionalNumber(form.cpuCores),
      ram_gb: optionalNumber(form.ramGb),
      disk_gb: optionalNumber(form.diskGb),
      zones: form.zones
        ? form.zones
            .split(",")
            .map((z) => z.trim())
            .filter(Boolean)
        : undefined,
      preemptible: optionalFlag(form.preemptible, initial?.preemptible),
      backend_parameters: toRecord(form.backendParameters),
      backend_parameters_strict: optionalFlag(
        form.backendParametersStrict,
        initial?.backend_parameters_strict
      ),
    });

    const request: TaskRequest = {
      ...compact({
        name: form.name.trim(),
        description: form.description.trim(),
      }),
      executors,
    };

    const inputs = form.inputs
      .map(cleanRow)
      .filter((r) => r.path || r.url || r.content)
      .map(({ streamable, ...input }) => ({
        ...input,
        ...(streamable === undefined
          ? {}
          : { streamable: streamable === "true" }),
      })) as Input[];
    const outputs = form.outputs
      .map(cleanRow)
      .filter((r) => r.path || r.url) as unknown as Output[];
    const volumes = form.volumes.map((v) => v.value?.trim()).filter(Boolean);

    if (inputs.length) request.inputs = inputs;
    if (outputs.length) request.outputs = outputs;
    if (volumes.length) request.volumes = volumes;
    if (Object.keys(resources).length) request.resources = resources;
    const tags = toRecord(form.tags);
    if (tags) request.tags = tags;

    return request;
  }

  private validate(): string | null {
    if (this.form.executors.length === 0)
      return "At least one executor is required";

    for (const [i, ex] of this.form.executors.entries()) {
      if (!ex.image.trim()) return `Executor ${i + 1}: image is required`;
      if (!ex.command.trim()) return `Executor ${i + 1}: command is required`;
      for (const [field, path] of [
        ["stdin", ex.stdin],
        ["stdout", ex.stdout],
        ["stderr", ex.stderr],
      ] as const) {
        if (path.trim() && !isAbsolutePath(path.trim())) {
          return `Executor ${i + 1}: ${field} path must be absolute`;
        }
      }
    }

    const resourceValues = [
      this.form.cpuCores,
      this.form.ramGb,
      this.form.diskGb,
    ];
    if (
      resourceValues.some(
        (value) => value.trim() && !Number.isFinite(Number(value))
      )
    ) {
      return "Resource values must be finite numbers";
    }
    if (
      this.form.cpuCores.trim() &&
      !Number.isInteger(Number(this.form.cpuCores))
    ) {
      return "CPU core count must be an integer";
    }

    const rows = (key: "inputs" | "outputs") =>
      this.form[key].filter(
        (r) =>
          r.path?.trim() || r.url?.trim() || (key === "inputs" && r.content)
      );
    for (const [i, r] of rows("inputs").entries()) {
      if (!r.path?.trim()) return `Input ${i + 1}: path is required`;
      if (!isAbsolutePath(r.path.trim())) {
        return `Input ${i + 1}: path must be absolute`;
      }
      if (!r.url?.trim() && !r.content) {
        return `Input ${i + 1}: url or content is required`;
      }
    }
    for (const [i, r] of rows("outputs").entries()) {
      if (!r.path?.trim()) return `Output ${i + 1}: path is required`;
      if (!isAbsolutePath(r.path.trim())) {
        return `Output ${i + 1}: path must be absolute`;
      }
      if (!r.url?.trim()) return `Output ${i + 1}: url is required`;
      if (hasWildcardMarker(r.path) && !r.path_prefix?.trim()) {
        return `Output ${i + 1}: path prefix is required for wildcard paths`;
      }
    }
    const badType = [...rows("inputs"), ...rows("outputs")].find(
      (r) => r.type && !["FILE", "DIRECTORY"].includes(r.type.trim())
    );
    if (badType) return "Type must be FILE or DIRECTORY";

    return null;
  }

  private async handleSubmit(): Promise<void> {
    if (this.submitting) return;

    const provider = this.activeProvider;
    if (!provider) {
      this.error = NO_SOURCE_ERROR;
      return;
    }

    const validationError = this.validate();
    if (validationError) {
      this.error = validationError;
      return;
    }

    // A new prefill owns the form, but the pending request still emits its event.
    const submittedPrefill = this.prefill;
    this.submitting = true;
    this.error = null;
    this.success = null;

    try {
      const request = this.buildRequest();
      const result = await provider.createTask(request);

      if (this.prefill === submittedPrefill) {
        this.success = `Task submitted successfully! Task ID: ${result.id}`;
      }
      this.dispatchEvent(
        new CustomEvent("ecc-run-submitted", {
          detail: { runId: result.id, request },
          bubbles: true,
          composed: true,
        })
      );
      if (this.prefill === submittedPrefill) {
        this.prefill = undefined;
        this.form = emptyForm();
      }
    } catch (err) {
      const error =
        err instanceof Error ? err.message : "Failed to submit task";
      if (this.prefill === submittedPrefill) this.error = error;
      console.error({
        error,
        breakPoint: "ECCClientGa4ghTesRunCreate.handleSubmit",
      });
      this.dispatchEvent(
        new CustomEvent("ecc-run-create-failed", {
          detail: { error },
          bubbles: true,
          composed: true,
        })
      );
    } finally {
      this.submitting = false;
    }
  }

  private resetForm(): void {
    this.prefill = undefined;
    this.form = emptyForm();
    this.error = null;
    this.success = null;
    this.dispatchEvent(
      new CustomEvent("ecc-run-create-reset", {
        bubbles: true,
        composed: true,
      })
    );
  }

  private static renderText(
    label: string,
    current: string,
    onChange: (next: string) => void,
    options: { required?: boolean; placeholder?: string; type?: string } = {}
  ) {
    return html`
      <div class="grid gap-2">
        <ecc-utils-design-label class="text-sm font-medium">
          ${label}
          ${options.required
            ? html`<span class="text-destructive">*</span>`
            : ""}
        </ecc-utils-design-label>
        <ecc-utils-design-input
          label=${label}
          .value=${current}
          type=${options.type ?? "text"}
          placeholder=${options.placeholder ?? ""}
          class="h-10"
          @ecc-input-changed=${(e: CustomEvent) => onChange(e.detail.value)}
        ></ecc-utils-design-input>
      </div>
    `;
  }

  private static renderRemoveButton(onClick: () => void) {
    return html`
      <ecc-utils-design-button
        type="button"
        variant="ghost"
        size="sm"
        class="part:h-9 part:w-9 part:p-0"
        title="Remove"
        @click=${onClick}
      >
        <span class="sr-only">Remove</span>
        <svg
          class="w-4 h-4"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M18 6 6 18M6 6l12 12"></path>
        </svg>
      </ecc-utils-design-button>
    `;
  }

  private renderRows(
    title: string,
    key: ListKey,
    fields: { name: string; placeholder: string }[]
  ) {
    return html`
      <div class="grid gap-2">
        <div class="flex items-center justify-between">
          <ecc-utils-design-label class="text-sm font-medium">
            ${title}
          </ecc-utils-design-label>
          <ecc-utils-design-button
            type="button"
            variant="outline"
            size="sm"
            @click=${() => this.addRow(key)}
            >Add</ecc-utils-design-button
          >
        </div>
        ${this.form[key].map(
          (row, index) => html`
            <div
              class="grid grid-cols-1 md:grid-cols-2 xl:flex gap-2 items-center"
            >
              ${fields.map(
                (field) => html`
                  <ecc-utils-design-input
                    class="flex-1 min-w-0 w-full h-9"
                    label="${title} ${index + 1}: ${field.placeholder}"
                    placeholder=${field.placeholder}
                    .value=${row[field.name] ?? ""}
                    @ecc-input-changed=${(e: CustomEvent) =>
                      this.setRow(key, index, field.name, e.detail.value)}
                  ></ecc-utils-design-input>
                `
              )}
              ${ECCClientGa4ghTesRunCreate.renderRemoveButton(() =>
                this.removeRow(key, index)
              )}
            </div>
          `
        )}
      </div>
    `;
  }

  private renderExecutor(executor: ExecutorForm, index: number) {
    const set = (patch: Partial<ExecutorForm>) =>
      this.updateExecutor(index, patch);

    return html`
      <section
        class="border rounded-lg overflow-hidden"
        aria-label="Executor ${index + 1}"
      >
        <div
          class="flex items-center justify-between h-11 px-4 border-b bg-muted/60"
        >
          <div class="text-sm font-medium">Executor ${index + 1}</div>
          ${this.form.executors.length > 1
            ? ECCClientGa4ghTesRunCreate.renderRemoveButton(() =>
                this.setField(
                  "executors",
                  this.form.executors.filter((_, i) => i !== index)
                )
              )
            : ""}
        </div>
        <div class="grid gap-4 p-4">
          ${ECCClientGa4ghTesRunCreate.renderText(
            "Image",
            executor.image,
            (image) => set({ image }),
            {
              required: true,
              placeholder: "ubuntu:latest",
            }
          )}
          <div class="grid gap-2">
            <ecc-utils-design-label class="text-sm font-medium">
              Command (one argument per line)
              <span class="text-destructive">*</span>
            </ecc-utils-design-label>
            <ecc-utils-design-textarea
              label="Executor ${index + 1} command"
              .value=${executor.command}
              placeholder="echo&#10;hello world"
              @ecc-input-changed=${(e: CustomEvent) =>
                set({ command: e.detail.value })}
            ></ecc-utils-design-textarea>
          </div>
          <ecc-utils-design-collapsible>
            <ecc-utils-design-collapsible-trigger>
              <div
                class="flex items-center justify-between w-full py-2 text-left hover:bg-muted/50 focus:outline-none focus:ring-1 focus:ring-ring rounded-md cursor-pointer transition-colors"
              >
                <div class="space-y-0.5">
                  <h4 class="text-sm font-medium text-muted-foreground">
                    Advanced executor options
                  </h4>
                </div>
                <svg
                  class="w-4 h-4 text-muted-foreground/60 transition-transform duration-200 shrink-0"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke-width="2"
                    d="M19 9l-7 7-7-7"
                  ></path>
                </svg>
              </div>
            </ecc-utils-design-collapsible-trigger>
            <ecc-utils-design-collapsible-content>
              <div class="grid gap-4 pt-2">
                ${ECCClientGa4ghTesRunCreate.renderText(
                  "Workdir",
                  executor.workdir,
                  (workdir) => set({ workdir })
                )}
                ${ECCClientGa4ghTesRunCreate.renderText(
                  "Stdin",
                  executor.stdin,
                  (stdin) => set({ stdin })
                )}
                ${ECCClientGa4ghTesRunCreate.renderText(
                  "Stdout",
                  executor.stdout,
                  (stdout) => set({ stdout })
                )}
                ${ECCClientGa4ghTesRunCreate.renderText(
                  "Stderr",
                  executor.stderr,
                  (stderr) => set({ stderr })
                )}
                <div class="flex items-center gap-2">
                  <ecc-utils-design-checkbox
                    ?checked=${executor.ignoreError}
                    @ecc-input-changed=${(e: CustomEvent) =>
                      set({ ignoreError: e.detail.checked })}
                  ></ecc-utils-design-checkbox>
                  <ecc-utils-design-label class="text-sm font-medium">
                    Ignore error (continue to next executor on failure)
                  </ecc-utils-design-label>
                </div>
                <div class="grid gap-2">
                  <div class="flex items-center justify-between">
                    <ecc-utils-design-label class="text-sm font-medium">
                      Environment
                    </ecc-utils-design-label>
                    <ecc-utils-design-button
                      type="button"
                      variant="outline"
                      size="sm"
                      @click=${() => set({ env: [...executor.env, {}] })}
                      >Add</ecc-utils-design-button
                    >
                  </div>
                  ${executor.env.map(
                    (row, envIndex) => html`
                      <div
                        class="grid grid-cols-1 md:grid-cols-2 xl:flex gap-2 items-center"
                      >
                        <ecc-utils-design-input
                          class="flex-1 min-w-0 w-full h-9"
                          label="Environment variable ${envIndex + 1} name"
                          placeholder="Name"
                          .value=${row.key ?? ""}
                          @ecc-input-changed=${(e: CustomEvent) =>
                            set({
                              env: executor.env.map((r, i) =>
                                i === envIndex
                                  ? { ...r, key: e.detail.value }
                                  : r
                              ),
                            })}
                        ></ecc-utils-design-input>
                        <ecc-utils-design-input
                          class="flex-1 min-w-0 w-full h-9"
                          label="Environment variable ${envIndex + 1} value"
                          placeholder="Value"
                          .value=${row.value ?? ""}
                          @ecc-input-changed=${(e: CustomEvent) =>
                            set({
                              env: executor.env.map((r, i) =>
                                i === envIndex
                                  ? { ...r, value: e.detail.value }
                                  : r
                              ),
                            })}
                        ></ecc-utils-design-input>
                        ${ECCClientGa4ghTesRunCreate.renderRemoveButton(() =>
                          set({
                            env: executor.env.filter((_, i) => i !== envIndex),
                          })
                        )}
                      </div>
                    `
                  )}
                </div>
              </div>
            </ecc-utils-design-collapsible-content>
          </ecc-utils-design-collapsible>
        </div>
      </section>
    `;
  }

  private renderResources() {
    const { form } = this;

    return html`
      <div class="grid gap-4">
        <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
          ${ECCClientGa4ghTesRunCreate.renderText(
            "CPU cores",
            form.cpuCores,
            (v) => this.setField("cpuCores", v),
            { type: "number" }
          )}
          ${ECCClientGa4ghTesRunCreate.renderText(
            "RAM (GB)",
            form.ramGb,
            (v) => this.setField("ramGb", v),
            { type: "number" }
          )}
          ${ECCClientGa4ghTesRunCreate.renderText(
            "Disk (GB)",
            form.diskGb,
            (v) => this.setField("diskGb", v),
            { type: "number" }
          )}
        </div>
        ${ECCClientGa4ghTesRunCreate.renderText(
          "Zones (comma separated)",
          form.zones,
          (v) => this.setField("zones", v)
        )}
        <div class="flex items-center gap-2 justify-between">
          <ecc-utils-design-label class="text-sm font-medium">
            Preemptible
          </ecc-utils-design-label>
          <ecc-utils-design-checkbox
            ?checked=${form.preemptible}
            @ecc-input-changed=${(e: CustomEvent) =>
              this.setField("preemptible", e.detail.checked)}
          ></ecc-utils-design-checkbox>
        </div>
        <div class="flex items-center gap-2 justify-between">
          <ecc-utils-design-label class="text-sm font-medium">
            Backend parameters strict (fail if any are unsupported)
          </ecc-utils-design-label>
          <ecc-utils-design-checkbox
            ?checked=${form.backendParametersStrict}
            @ecc-input-changed=${(e: CustomEvent) =>
              this.setField("backendParametersStrict", e.detail.checked)}
          ></ecc-utils-design-checkbox>
        </div>
        ${this.renderRows("Backend parameters", "backendParameters", [
          { name: "key", placeholder: "Parameter name" },
          { name: "value", placeholder: "Parameter value" },
        ])}
      </div>
    `;
  }

  private renderAdvanced() {
    return html`
      <ecc-utils-design-collapsible>
        <ecc-utils-design-collapsible-trigger>
          <div
            class="flex items-center justify-between w-full py-2 text-left hover:bg-muted/50 focus:outline-none focus:ring-1 focus:ring-ring rounded-t cursor-pointer transition-colors px-2"
          >
            <div class="space-y-0.5">
              <h4 class="text-sm font-medium text-muted-foreground">
                Inputs, outputs, resources and metadata
              </h4>
            </div>
            <svg
              class="w-4 h-4 text-muted-foreground/60 transition-transform duration-200 shrink-0"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="2"
                d="M19 9l-7 7-7-7"
              ></path>
            </svg>
          </div>
        </ecc-utils-design-collapsible-trigger>
        <ecc-utils-design-collapsible-content>
          <div class="pt-4 grid gap-6 border-t border-border/50">
            ${this.renderRows("Inputs", "inputs", [
              { name: "path", placeholder: "Path in container" },
              { name: "url", placeholder: "URL" },
              {
                name: "content",
                placeholder: "Inline content (instead of URL)",
              },
              { name: "type", placeholder: "Type (FILE or DIRECTORY)" },
            ])}
            ${this.renderRows("Outputs", "outputs", [
              { name: "path", placeholder: "Path in container" },
              { name: "url", placeholder: "URL" },
              { name: "path_prefix", placeholder: "Path prefix (wildcards)" },
              { name: "type", placeholder: "Type (FILE or DIRECTORY)" },
            ])}
            ${this.renderResources()}
            ${this.renderRows("Tags", "tags", [
              { name: "key", placeholder: "Tag name" },
              { name: "value", placeholder: "Tag value" },
            ])}
            ${this.renderRows("Volumes", "volumes", [
              { name: "value", placeholder: "Volume path" },
            ])}
          </div>
        </ecc-utils-design-collapsible-content>
      </ecc-utils-design-collapsible>
    `;
  }

  render() {
    const renderNoSourceErr = () =>
      !this.baseUrl && !this.provider
        ? html`
            <div
              class="p-4 border border-destructive rounded-md text-destructive bg-destructive/10"
            >
              ${NO_SOURCE_ERROR}
            </div>
          `
        : ``;

    return html`
      <form>
        ${renderNoSourceErr()}
        <div class="space-y-6">
          <div class="grid gap-4">
            ${ECCClientGa4ghTesRunCreate.renderText(
              "Name",
              this.form.name,
              (v) => this.setField("name", v)
            )}
            ${ECCClientGa4ghTesRunCreate.renderText(
              "Description",
              this.form.description,
              (v) => this.setField("description", v)
            )}
          </div>

          <div class="grid gap-4">
            <div class="flex items-center justify-between">
              <div class="font-bold text-base">Executors</div>
              <ecc-utils-design-button
                type="button"
                variant="outline"
                size="sm"
                @click=${() =>
                  this.setField("executors", [
                    ...this.form.executors,
                    emptyExecutor(),
                  ])}
                >Add executor</ecc-utils-design-button
              >
            </div>
            ${this.form.executors.map((ex, i) => this.renderExecutor(ex, i))}
          </div>

          ${this.renderAdvanced()}
        </div>

        ${this.error
          ? html`<div class="text-sm text-destructive mt-4">${this.error}</div>`
          : ""}
        ${this.success
          ? html`<div class="success-message mt-4" role="status">
              ${this.success}
            </div>`
          : ""}

        <div class="flex justify-end gap-2 mt-6">
          <ecc-utils-design-button
            type="button"
            variant="outline"
            ?disabled=${this.submitting}
            @click=${this.resetForm}
          >
            Reset
          </ecc-utils-design-button>
          <ecc-utils-design-button
            type="submit"
            ?disabled=${this.submitting ||
            !this.activeProvider ||
            this.form.executors.length === 0 ||
            this.form.executors.some(
              (executor) => !executor.image.trim() || !executor.command.trim()
            )}
            @click=${this.handleSubmit}
          >
            ${this.submitting ? "Submitting..." : "Submit Task"}
          </ecc-utils-design-button>
        </div>
      </form>
    `;
  }
}

export default ECCClientGa4ghTesRunCreate;
