import { LitElement, html, css } from "lit";
import { property, state } from "lit/decorators.js";
import {
  mapFieldErrors,
  parseProblemDetails,
} from "@elixir-cloud/design/utils";
import type { FieldLocation } from "@elixir-cloud/design/utils";
import { ComponentStyles as TailwindStyles } from "./tw-styles.js";
import { GlobalStyles } from "../../global.js";
import { RestCloudRegistryProvider } from "../../providers/rest-cr-provider.js";
import {
  CloudRegistryProvider,
  ExternalServiceRegister,
  RegistryServiceInfo,
  ServiceType,
  ServiceTypeRegister,
} from "../../providers/index.js";
import { nonBlankString } from "../../providers/errors.js";
import type { EccServiceCreateFailedEvent } from "../../events/index.js";
import "@elixir-cloud/design/components/button/index.js";
import "@elixir-cloud/design/components/input/index.js";
import "@elixir-cloud/design/components/select/index.js";
import "@elixir-cloud/design/components/label/index.js";
import "@elixir-cloud/design/components/textarea/index.js";
import "@elixir-cloud/design/components/collapsible/index.js";

/** Choice of an environment: its value, and an optional label to show */
export interface EnvironmentOption {
  value: string;
  label?: string;
}

// Environments that the GA4GH specification suggests, and Cloud Registry
// allows by default
const DEFAULT_ENVIRONMENTS: EnvironmentOption[] = [
  { value: "prod", label: "Production" },
  { value: "test", label: "Test" },
  { value: "dev", label: "Development" },
  { value: "staging", label: "Staging" },
];

/**
 * Attribute converter of boolean properties that default to `true`:
 * `type: Boolean` can't turn them off from HTML (any attribute value is
 * `true`), so only `"false"` (in any case) does
 */
const trueUnlessFalse = {
  fromAttribute: (value: string | null) => value?.toLowerCase() !== "false",
};

/**
 * Value of the choice "Add new service type" in the type list; keys of
 * listed types are JSON arrays (cf. `typeKey()`), so they never equal it
 */
const NEW_TYPE = "new";

/** Key of a service type, as the value of its choice in the type list */
function typeKey({ group, artifact, version }: ServiceTypeRegister): string {
  return JSON.stringify([group, artifact, version]);
}

/** Label of a service type in the type list, e.g. `org.ga4gh · tes · 1.1.0` */
function typeLabel({ group, artifact, version }: ServiceTypeRegister): string {
  return `${group} · ${artifact} · ${version}`;
}

/** Keys of the form's admin-only fields in `fieldErrors` */
const ADMIN_FIELDS = ["serviceId", "createdAt", "updatedAt"];

/**
 * Detail of `ecc-service-create-failed` for an error that a provider threw:
 * its message, and the status and problem details if it has them. They are
 * read from the error's fields, as `CloudRegistryError` has them, so that
 * errors of custom providers with the same fields work too: the field
 * errors from `problem`, the body of the response.
 * @param err The error
 * @param action The failed action, e.g. "Failed to create service"
 * @param options.prefix Whether the message starts with the action
 * @param options.locations The form's fields, by their keys in
 * `fieldErrors`, and their locations in the request; without them, field
 * errors aren't read
 * @returns The event's detail
 */
const failureDetail = (
  err: unknown,
  action: string,
  {
    prefix = false,
    locations,
  }: { prefix?: boolean; locations?: Record<string, FieldLocation> } = {}
): EccServiceCreateFailedEvent["detail"] => {
  const fields =
    err && typeof err === "object" ? (err as Record<string, unknown>) : {};
  const detail = nonBlankString(fields.detail);
  const message =
    nonBlankString(fields.message) ?? detail ?? nonBlankString(err);
  let error = message ?? action;
  if (prefix && message) error = `${action}: ${message}`;
  let fieldErrors: Record<string, string> = {};
  let generalError: string | undefined = error;
  const problem = locations ? parseProblemDetails(fields.problem) : undefined;
  if (locations && problem && problem.errors.length > 0) {
    const mapped = mapFieldErrors(problem, locations, error);
    fieldErrors = mapped.fieldErrors;
    generalError = mapped.generalError;
  }
  return {
    error,
    status: typeof fields.status === "number" ? fields.status : undefined,
    title: nonBlankString(fields.title),
    detail,
    serviceId: nonBlankString(fields.serviceId),
    fieldErrors,
    generalError,
    cause: err,
  };
};

/**
 * Whether a service info has its rules only under the name up to
 * cloud-registry 1.0.0rc1, which the form doesn't read
 * @param info The service info
 * @returns Whether it has `registration_rules`, but no `registrationRules`
 */
const hasOnlyFormerRules = (info: RegistryServiceInfo | undefined): boolean =>
  !info?.registrationRules &&
  Boolean(
    (info as { registration_rules?: unknown } | undefined)?.registration_rules
  );

/**
 * @summary Component for creating new services in Cloud Registry
 * @since 2.0.0
 *
 * @property {string} baseUrl - Base URL of the Cloud Registry instance/gateway
 * @property {CloudRegistryProvider} provider - Custom data provider (optional, overrides baseUrl); replacing it makes later requests use the new one
 * @property {boolean} admin - Whether to offer the admin-only fields (custom service ID, timestamps); default `true`, set `admin="false"` for other users
 * @property {boolean} allowNewType - Whether users may add a new service type instead of choosing a listed one; default `true`, set `allow-new-type="false"` to offer listed types only
 * @property {(string | EnvironmentOption)[]} environments - Environments to offer if the registry doesn't publish its own (default: prod, test, dev, staging)
 * @property {boolean} dirty - Whether the form has unsaved input (read-only)
 *
 * @fires ecc-service-created - Fired when a service is successfully created (includes serviceId, serviceData, and success message)
 * @fires ecc-service-create-failed - Fired when service creation or loading the service types fails (includes the error message and, if the registry sent them, the status and problem details; the form shows the registry's field errors at its fields, except those of fields changed while the create ran, and `generalError` is the rest)
 * @fires ecc-service-create-validation-failed - Fired when there are validation errors during service creation
 * @fires ecc-service-form-changed - Fired when the form's values change (includes dirty: whether they differ from the empty form; false again after Reset or a successful create)
 */
export class ECCClientElixirCloudRegistryServiceCreate extends LitElement {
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

  @property({ type: String, reflect: true, attribute: "base-url" })
  baseUrl = "";

  @property({ attribute: false, reflect: true })
  provider?: CloudRegistryProvider;

  /**
   * Whether to offer the fields that only admins may set: a custom service
   * ID and the timestamps (`createdAt`, `updatedAt`), which Cloud Registry
   * sets itself for other users. If `false`, the form hides them, and with
   * them "Advanced Configuration", and never sends them. Defaults to `true`
   * for compatibility; as an attribute, `admin="false"` turns it off.
   */
  @property({ converter: trueUnlessFalse })
  admin = true;

  /**
   * Whether users may add a new service type instead of choosing one of the
   * registered types (`GET /services/types`): the type list then starts with
   * "Add new service type", which shows fields for the group, artifact and
   * version. Apps set it from `mayAddServiceTypes` of the registry's
   * `GET /me`. Defaults to `true` for compatibility; as an attribute,
   * `allow-new-type="false"` turns it off.
   */
  @property({ attribute: "allow-new-type", converter: trueUnlessFalse })
  allowNewType = true;

  /**
   * Environments to offer, as values or `{ value, label }` objects; an empty
   * list allows any value (free text). Registries that publish their rules
   * (`registrationRules` of `GET /service-info`, cloud-registry 1.0.0rc2 and
   * later) override it with their allowed environments, which take the labels
   * given here. Defaults to `prod`, `test`, `dev` and `staging`.
   */
  @property({ type: Array })
  environments?: (string | EnvironmentOption)[];

  @state() private serviceTypes: ServiceType[] = [];
  // Choice in the type list: the key of a listed type, `NEW_TYPE`, or empty
  @state() private typeChoice = "";
  // Whether the type list is loading, loaded or failed to load
  @state() private typesStatus: "loading" | "loaded" | "failed" = "loading";
  // Number of the latest request for types, so that older answers are ignored
  private typesRequest = 0;
  // Environments allowed by the registry; null if it doesn't publish them
  @state() private registryEnvironments: string[] | null = null;
  // Number of the latest request for the rules, so that older answers are
  // ignored (e.g. of a previous registry)
  private rulesRequest = 0;
  @state() private loading = false;
  @state() private error: string | null = null;
  @state() private success: string | null = null;
  // The registry's field errors of the last failed create, by field (keys
  // as in `fieldErrors` of `ecc-service-create-failed`); a field's error is
  // cleared when the field changes
  @state() private fieldErrors: Record<string, string> = {};
  // The create that runs, with the fields that changed since it was sent
  // (keys as in `fieldErrors`), so that its field errors don't show at
  // values that weren't sent; null when none runs or after a reset, so that
  // its field errors don't show then at all
  private runningCreate: { changed: Set<string> } | null = null;

  // Form state
  @state() private formData: {
    name: string;
    url: string;
    organization: {
      name: string;
      url: string;
    };
    type: {
      group: string;
      artifact: string;
      version: string;
    };
    version: string;
    description: string;
    contactUrl: string;
    documentationUrl: string;
    environment: string;
    createdAt: string;
    updatedAt: string;
    customServiceId: string;
    useCustomId: boolean;
  } = {
    name: "",
    url: "",
    organization: {
      name: "",
      url: "",
    },
    type: {
      group: "org.ga4gh",
      artifact: "",
      version: "",
    },
    version: "",
    description: "",
    contactUrl: "",
    documentationUrl: "",
    environment: "",
    createdAt: "",
    updatedAt: "",
    customServiceId: "",
    useCustomId: false,
  };

  /** The provider in use: `provider`, else `restProvider`. */
  private _provider: CloudRegistryProvider | null = null;

  /** The provider for `baseUrl`, used if `provider` isn't set. */
  private restProvider: RestCloudRegistryProvider | null = null;

  // Values of the empty form (declared after `formData`, which it copies),
  // and the values of the last `ecc-service-form-changed`; snapshots as JSON,
  // as every change keeps the order of the keys
  private readonly emptyValues = JSON.stringify(this.formData);
  private lastValues = this.emptyValues;

  /**
   * Whether the form has unsaved input: values that differ from the empty
   * form. False again after Reset or a successful create (already while
   * `ecc-service-created` is handled).
   */
  get dirty(): boolean {
    return JSON.stringify(this.formData) !== this.emptyValues;
  }

  protected firstUpdated(): void {
    if (!this.baseUrl && !this.provider) {
      this.dispatchEvent(
        new CustomEvent("ecc-service-create-validation-failed", {
          detail: {
            error:
              "Please provide either a base URL for the Cloud Registry API or a custom provider.",
          },
          bubbles: true,
          composed: true,
        })
      );
    }
  }

  protected willUpdate(changedProperties: Map<PropertyKey, unknown>): void {
    // the admin-only fields are hidden, and no longer sent, without `admin`
    if (changedProperties.has("admin") && !this.admin) {
      this.clearFieldErrors(...ADMIN_FIELDS);
    }
    // switching adding types off discards a new type entered so far
    if (
      changedProperties.has("allowNewType") &&
      !this.allowNewType &&
      !this.listedChoice
    ) {
      this.clearType();
    }
    // a new type entered while none was listed stays when types show up
    if (
      changedProperties.has("serviceTypes") &&
      this.allowNewType &&
      this.typeChoice === "" &&
      (this.formData.type.artifact ||
        this.formData.type.version ||
        this.formData.type.group !== "org.ga4gh")
    ) {
      this.typeChoice = NEW_TYPE;
    }
    // a chosen type that is no longer listed (e.g. after a reload) is dropped
    if (
      changedProperties.has("serviceTypes") &&
      this.typeChoice !== "" &&
      this.typeChoice !== NEW_TYPE &&
      !this.listedChoice
    ) {
      this.clearType();
    }
    // an environment that is no longer offered is dropped
    if (
      (changedProperties.has("environments") ||
        changedProperties.has("registryEnvironments")) &&
      this.formData.environment
    ) {
      const options = this.environmentOptions;
      if (
        !this.anyEnvironment &&
        !options.some((option) => option.value === this.formData.environment)
      ) {
        this.clearFieldErrors("environment");
        this.formData = { ...this.formData, environment: "" };
      }
    }
  }

  protected updated(changedProperties: Map<PropertyKey, unknown>): void {
    if (changedProperties.has("formData")) {
      this.notifyChange();
    }
    if (changedProperties.has("provider") || changedProperties.has("baseUrl")) {
      this.useProvider();
    }
    // errors of admin-only fields would be hidden in the closed section
    if (
      changedProperties.has("fieldErrors") &&
      ADMIN_FIELDS.some((key) => this.fieldError(key))
    ) {
      const advanced = this.renderRoot.querySelector(
        "ecc-utils-design-collapsible"
      ) as { open: boolean } | null;
      if (advanced) advanced.open = true;
    }
  }

  /**
   * The registry's error for a field, or `""`
   * @param key The field's key, as in `fieldErrors`
   * @returns The message
   */
  private fieldError(key: string): string {
    return Object.prototype.hasOwnProperty.call(this.fieldErrors, key)
      ? this.fieldErrors[key]
      : "";
  }

  /**
   * Clear the registry's errors of fields that changed, and note them as
   * changed for a create that runs (every change of a field calls this)
   * @param keys The fields' keys, as in `fieldErrors`
   */
  private clearFieldErrors(...keys: string[]): void {
    keys.forEach((key) => this.runningCreate?.changed.add(key));
    if (!keys.some((key) => this.fieldError(key))) return;
    const remaining = { ...this.fieldErrors };
    keys.forEach((key) => {
      delete remaining[key];
    });
    this.fieldErrors = remaining;
  }

  /**
   * The form's fields that a create sends, by their keys in `fieldErrors`,
   * and their locations in the request, for the registry's field errors
   * @param customId Whether the create sends a custom service ID
   * @returns The fields
   */
  private fieldLocations(customId: boolean): Record<string, FieldLocation> {
    const locations: Record<string, FieldLocation> = {
      name: "/name",
      url: "/url",
      "organization.name": "/organization/name",
      "organization.url": "/organization/url",
      // a listed type shows the errors of its parts too
      type: "/type",
      version: "/version",
      description: "/description",
      contactUrl: "/contactUrl",
      documentationUrl: "/documentationUrl",
      environment: "/environment",
    };
    if (this.newType) {
      locations["type.group"] = "/type/group";
      locations["type.artifact"] = "/type/artifact";
      locations["type.version"] = "/type/version";
    }
    if (this.admin) {
      locations.createdAt = "/createdAt";
      locations.updatedAt = "/updatedAt";
    }
    if (customId) locations.serviceId = { parameter: "serviceId" };
    return locations;
  }

  /**
   * Fire `ecc-service-form-changed` if the values have changed since it was
   * last fired; after each update, and right away on resets
   */
  private notifyChange(): void {
    const values = JSON.stringify(this.formData);
    if (values === this.lastValues) return;
    this.lastValues = values;
    this.dispatchEvent(
      new CustomEvent("ecc-service-form-changed", {
        detail: { dirty: this.dirty },
        bubbles: true,
        composed: true,
      })
    );
  }

  /**
   * Uses `provider` or, without one, a REST provider for `baseUrl`, and
   * loads its service types and registration rules. Apps may replace either
   * property at any time, e.g. once the user's token is known or has changed.
   */
  private useProvider(): void {
    const provider = this.currentProvider();
    if (provider === this._provider) return;

    // the types shown stay until those of the new provider are loaded
    this._provider = provider;
    if (provider) {
      this.loadServiceTypes();
      this.loadRegistrationRules();
    } else {
      this.serviceTypes = [];
      this.registryEnvironments = null;
    }
  }

  /**
   * The provider to use now: `provider`, else a REST provider for `baseUrl`
   * (also right after an app set them, before the component updated).
   */
  private currentProvider(): CloudRegistryProvider | null {
    if (this.baseUrl && this.restProvider?.baseUrl !== this.baseUrl) {
      this.restProvider = new RestCloudRegistryProvider(this.baseUrl);
    } else if (!this.baseUrl) {
      this.restProvider = null;
    }
    return this.provider ?? this.restProvider;
  }

  /**
   * Load the registry's rules for registrations, if it publishes them; older
   * registries (and other providers) fall back to the properties
   */
  private async loadRegistrationRules(): Promise<void> {
    const provider = this._provider;
    if (!provider) return;

    this.rulesRequest += 1;
    const request = this.rulesRequest;
    let environments: unknown;
    try {
      // `registrationRules` is optional, so any service info will do
      const info: RegistryServiceInfo | undefined =
        await provider.getServiceInfo();
      environments = info?.registrationRules?.environments;
      if (hasOnlyFormerRules(info)) {
        console.warn(
          "Ignoring `registration_rules` (Cloud Registry before 1.0.0rc2): the form reads `registrationRules` and otherwise uses its properties"
        );
      }
    } catch (error) {
      // without rules, the properties apply
      console.warn("Failed to load the registration rules:", error);
    }
    if (request !== this.rulesRequest) return;
    const valid =
      Array.isArray(environments) &&
      environments.every((value) => typeof value === "string");
    if (environments !== undefined && !valid) {
      console.warn(
        "Ignoring invalid registration rules (environments):",
        environments
      );
    }
    this.registryEnvironments = valid ? (environments as string[]) : null;
  }

  /**
   * Whether any environment is allowed (free text): the registry's list, else
   * the property's, is empty
   */
  private get anyEnvironment(): boolean {
    return this.registryEnvironments === null
      ? Array.isArray(this.environments) && this.environments.length === 0
      : this.registryEnvironments.length === 0;
  }

  /**
   * Environments to offer: the registry's, else the property's, else the
   * defaults (cf. `anyEnvironment` for empty lists)
   */
  private get environmentOptions(): EnvironmentOption[] {
    // the property may come from an attribute (JSON), so it is checked
    const configured = (
      Array.isArray(this.environments)
        ? this.environments
        : DEFAULT_ENVIRONMENTS
    ).flatMap((option): EnvironmentOption[] => {
      if (typeof option === "string") return [{ value: option }];
      if (option && typeof option.value === "string") {
        return [
          {
            value: option.value,
            label: typeof option.label === "string" ? option.label : undefined,
          },
        ];
      }
      return [];
    });
    const options =
      this.registryEnvironments === null
        ? configured
        : this.registryEnvironments.map((value) => ({
            value,
            label:
              configured.find((option) => option.value === value)?.label ??
              DEFAULT_ENVIRONMENTS.find((option) => option.value === value)
                ?.label,
          }));
    // empty values mean "no environment", offered anyway; no duplicates
    return options.filter(
      (option, index) =>
        option.value !== "" &&
        options.findIndex((other) => other.value === option.value) === index
    );
  }

  /**
   * Load the service types of the provider in use
   * @param reportErrors Whether to fire `ecc-service-create-failed` if they
   * can't be loaded (not for reloads after a service was created)
   */
  private async loadServiceTypes(reportErrors = true): Promise<void> {
    const provider = this._provider;
    if (!provider) return;
    // only the latest request counts, also if a provider comes back
    this.typesRequest += 1;
    const request = this.typesRequest;
    // a reload after a create keeps the list; other loads start over
    if (reportErrors) this.typesStatus = "loading";
    try {
      const types = await provider.getServiceTypes();
      if (request !== this.typesRequest) return;
      this.serviceTypes = types;
      this.typesStatus = "loaded";
    } catch (error) {
      if (request !== this.typesRequest) return;
      // a failed reload after a create keeps the list; others don't (nor
      // those of a replaced provider)
      if (reportErrors) this.serviceTypes = [];
      this.typesStatus = this.serviceTypes.length > 0 ? "loaded" : "failed";
      console.error("Failed to load service types:", error);
      if (!reportErrors) return;
      this.dispatchEvent(
        new CustomEvent("ecc-service-create-failed", {
          detail: failureDetail(error, "Failed to load service types", {
            prefix: true,
          }),
          bubbles: true,
          composed: true,
        })
      );
    }
  }

  /**
   * Whether the form asks for a new type: chosen in the type list, or, if no
   * types are registered, the only choice, as long as adding types is allowed
   */
  private get newType(): boolean {
    return (
      this.allowNewType &&
      (this.typeChoice === NEW_TYPE ||
        (this.typeChoice === "" &&
          this.typesStatus === "loaded" &&
          this.serviceTypes.length === 0))
    );
  }

  /** Whether a listed type is chosen */
  private get listedChoice(): boolean {
    return this.serviceTypes.some((type) => typeKey(type) === this.typeChoice);
  }

  /** Whether the form has a complete service type to send */
  private get typeComplete(): boolean {
    const { group, artifact, version } = this.formData.type;
    return (
      (this.newType || this.listedChoice) &&
      Boolean(group && artifact && version)
    );
  }

  /** Clear the type choice and the type */
  private clearType(): void {
    this.clearTypeErrors();
    this.typeChoice = "";
    this.formData = {
      ...this.formData,
      type: { group: "org.ga4gh", artifact: "", version: "" },
    };
  }

  private selectType(choice: string): void {
    // choosing the current choice again keeps what was entered
    if (choice === (this.newType ? NEW_TYPE : this.typeChoice)) return;
    this.clearTypeErrors();
    this.typeChoice = choice;
    const listed = this.serviceTypes.find((type) => typeKey(type) === choice);
    this.formData = {
      ...this.formData,
      type: listed
        ? {
            group: listed.group,
            artifact: listed.artifact,
            version: listed.version,
          }
        : { group: "org.ga4gh", artifact: "", version: "" },
    };
  }

  /** Clear the registry's errors of the type and its parts */
  private clearTypeErrors(): void {
    this.clearFieldErrors(
      "type",
      "type.group",
      "type.artifact",
      "type.version"
    );
  }

  private handleInputChange(
    field: keyof typeof this.formData,
    value: string | boolean
  ): void {
    // the custom ID is sent as the parameter `serviceId`
    this.clearFieldErrors(field === "customServiceId" ? "serviceId" : field);
    this.formData = { ...this.formData, [field]: value };
  }

  private handleNestedInputChange(
    parent: keyof typeof this.formData,
    field: string,
    value: string
  ): void {
    // a changed part of the type changes the type
    if (parent === "type") this.clearFieldErrors("type");
    this.clearFieldErrors(`${parent}.${field}`);
    const parentObject = this.formData[parent];
    if (typeof parentObject === "object" && parentObject !== null) {
      this.formData = {
        ...this.formData,
        [parent]: { ...parentObject, [field]: value },
      };
    }
  }

  private async handleSubmit(): Promise<void> {
    const provider = this.currentProvider();
    this.fieldErrors = {};
    if (!provider || !provider.createService) {
      const error = "Service creation is not supported by the current provider";
      this.dispatchEvent(
        new CustomEvent("ecc-service-create-failed", {
          detail: { error, fieldErrors: {}, generalError: error },
          bubbles: true,
          composed: true,
        })
      );
      return;
    }

    this.loading = true;
    const run = { changed: new Set<string>() };
    this.runningCreate = run;
    const customId = Boolean(
      this.admin && this.formData.useCustomId && this.formData.customServiceId
    );
    // the fields as sent, before the user changes the form
    const locations = this.fieldLocations(customId);

    try {
      // Validate required fields
      if (!this.formData.name) {
        throw new Error("Service name is required");
      }
      if (!this.formData.url) {
        throw new Error("Service URL is required");
      }
      if (!this.formData.organization.name) {
        throw new Error("Organization name is required");
      }
      if (!this.formData.organization.url) {
        throw new Error("Organization URL is required");
      }
      if (!this.typeComplete) {
        throw new Error(
          this.newType
            ? "Service type group, artifact and version are required"
            : "Service type is required"
        );
      }
      if (!this.formData.version) {
        throw new Error("Service version is required");
      }

      // Prepare service data
      const serviceData: ExternalServiceRegister = {
        name: this.formData.name,
        url: this.formData.url,
        organization: {
          name: this.formData.organization.name,
          url: this.formData.organization.url,
        },
        type: {
          group: this.formData.type.group,
          artifact: this.formData.type.artifact,
          version: this.formData.type.version,
        } as ServiceTypeRegister,
        version: this.formData.version,
        description: this.formData.description || undefined,
        contactUrl: this.formData.contactUrl || undefined,
        documentationUrl: this.formData.documentationUrl || undefined,
        environment: this.formData.environment || undefined,
      };
      // admin-only fields (cf. `admin`), sent by admins only
      if (this.admin) {
        serviceData.createdAt = this.formData.createdAt || undefined;
        serviceData.updatedAt = this.formData.updatedAt || undefined;
      }

      let serviceId: string;
      if (customId) {
        serviceId = await provider.createServiceWithId!(
          this.formData.customServiceId,
          serviceData
        );
      } else {
        serviceId = await provider.createService(serviceData);
      }

      const successMessage = `Service created successfully with ID: ${serviceId}`;

      // Reset form, first, so that it isn't dirty for listeners of the event
      this.resetForm();

      // Emit success event with comprehensive data
      this.dispatchEvent(
        new CustomEvent("ecc-service-created", {
          detail: { serviceId, serviceData, message: successMessage },
          bubbles: true,
          composed: true,
        })
      );

      // list a type that the service added
      this.loadServiceTypes(false);
    } catch (err) {
      const detail = failureDetail(err, "Failed to create service", {
        locations,
      });
      // the registry's field errors show at the fields, unless they changed
      // (or the form was reset) since the request was sent
      this.fieldErrors =
        run === this.runningCreate
          ? Object.fromEntries(
              Object.entries(detail.fieldErrors).filter(
                ([key]) => !run.changed.has(key)
              )
            )
          : {};
      this.dispatchEvent(
        new CustomEvent("ecc-service-create-failed", {
          detail,
          bubbles: true,
          composed: true,
        })
      );
    } finally {
      this.loading = false;
      if (this.runningCreate === run) this.runningCreate = null;
    }
  }

  private resetForm(): void {
    this.runningCreate = null;
    this.fieldErrors = {};
    this.typeChoice = "";
    this.formData = {
      name: "",
      url: "",
      organization: {
        name: "",
        url: "",
      },
      type: {
        group: "org.ga4gh",
        artifact: "",
        version: "",
      },
      version: "",
      description: "",
      contactUrl: "",
      documentationUrl: "",
      environment: "",
      createdAt: "",
      updatedAt: "",
      customServiceId: "",
      useCustomId: false,
    };
    this.notifyChange();
  }

  private renderBasicFields() {
    return html`
      <div class="grid gap-4">
        <!-- Service Name and URL in same row on desktop -->
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div class="grid gap-2">
            <ecc-utils-design-label
              for="service-name"
              class="text-sm font-medium"
            >
              Service Name <span class="text-destructive">*</span>
            </ecc-utils-design-label>
            <ecc-utils-design-input
              id="service-name"
              .error=${this.fieldError("name")}
              .value=${this.formData.name}
              @ecc-input-changed=${(e: CustomEvent) =>
                this.handleInputChange("name", e.detail.value)}
              placeholder="Enter a descriptive name for your service"
              required
              class="h-10"
            ></ecc-utils-design-input>
          </div>

          <div class="grid gap-2">
            <ecc-utils-design-label
              for="service-url"
              class="text-sm font-medium"
            >
              Service URL <span class="text-destructive">*</span>
            </ecc-utils-design-label>
            <ecc-utils-design-input
              id="service-url"
              .error=${this.fieldError("url")}
              .value=${this.formData.url}
              @ecc-input-changed=${(e: CustomEvent) =>
                this.handleInputChange("url", e.detail.value)}
              placeholder="https://api.example.com/v1"
              required
              class="h-10"
            ></ecc-utils-design-input>
          </div>
        </div>

        <!-- Organization fields -->
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div class="grid gap-2">
            <ecc-utils-design-label for="org-name" class="text-sm font-medium">
              Organization Name <span class="text-destructive">*</span>
            </ecc-utils-design-label>
            <ecc-utils-design-input
              id="org-name"
              .error=${this.fieldError("organization.name")}
              .value=${this.formData.organization.name}
              @ecc-input-changed=${(e: CustomEvent) =>
                this.handleNestedInputChange(
                  "organization",
                  "name",
                  e.detail.value
                )}
              placeholder="Enter your organization name"
              required
              class="h-10"
            ></ecc-utils-design-input>
          </div>

          <div class="grid gap-2">
            <ecc-utils-design-label for="org-url" class="text-sm font-medium">
              Organization URL <span class="text-destructive">*</span>
            </ecc-utils-design-label>
            <ecc-utils-design-input
              id="org-url"
              .error=${this.fieldError("organization.url")}
              .value=${this.formData.organization.url}
              @ecc-input-changed=${(e: CustomEvent) =>
                this.handleNestedInputChange(
                  "organization",
                  "url",
                  e.detail.value
                )}
              placeholder="https://example.com"
              required
              class="h-10"
            ></ecc-utils-design-input>
          </div>
        </div>

        ${this.renderTypeFields()}

        <!-- Service Version -->
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div class="grid gap-2">
            <ecc-utils-design-label
              for="service-version"
              class="text-sm font-medium"
            >
              Service Version <span class="text-destructive">*</span>
            </ecc-utils-design-label>
            <ecc-utils-design-input
              id="service-version"
              .error=${this.fieldError("version")}
              .value=${this.formData.version}
              @ecc-input-changed=${(e: CustomEvent) =>
                this.handleInputChange("version", e.detail.value)}
              placeholder="1.0.0"
              required
              class="h-10"
            ></ecc-utils-design-input>
          </div>

          <div class="grid gap-2">
            <ecc-utils-design-label
              for="environment"
              class="text-sm font-medium"
            >
              Environment
            </ecc-utils-design-label>
            ${this.renderEnvironmentField()}
          </div>
        </div>

        <!-- Contact and Documentation URLs -->
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div class="grid gap-2">
            <ecc-utils-design-label
              for="contact-url"
              class="text-sm font-medium"
            >
              Contact URL
            </ecc-utils-design-label>
            <ecc-utils-design-input
              id="contact-url"
              .error=${this.fieldError("contactUrl")}
              .value=${this.formData.contactUrl}
              @ecc-input-changed=${(e: CustomEvent) =>
                this.handleInputChange("contactUrl", e.detail.value)}
              placeholder="mailto:support@example.com or https://contact.example.com"
              class="h-10"
            ></ecc-utils-design-input>
          </div>

          <div class="grid gap-2">
            <ecc-utils-design-label
              for="documentation-url"
              class="text-sm font-medium"
            >
              Documentation URL
            </ecc-utils-design-label>
            <ecc-utils-design-input
              id="documentation-url"
              .error=${this.fieldError("documentationUrl")}
              .value=${this.formData.documentationUrl}
              @ecc-input-changed=${(e: CustomEvent) =>
                this.handleInputChange("documentationUrl", e.detail.value)}
              placeholder="https://docs.example.com"
              class="h-10"
            ></ecc-utils-design-input>
          </div>
        </div>

        <!-- Description spans full width -->
        <div class="grid gap-2">
          <ecc-utils-design-label for="description" class="text-sm font-medium">
            Description
          </ecc-utils-design-label>
          <ecc-utils-design-textarea
            id="description"
            .error=${this.fieldError("description")}
            .value=${this.formData.description}
            @ecc-input-changed=${(e: CustomEvent) =>
              this.handleInputChange("description", e.detail.value)}
            placeholder="Provide a detailed description of what your service does"
            rows="4"
            class="resize-none"
          ></ecc-utils-design-textarea>
        </div>

        ${this.renderAdvancedFields()}
      </div>
    `;
  }

  private renderEnvironmentField() {
    const options = this.environmentOptions;
    if (this.anyEnvironment) {
      return html`
        <ecc-utils-design-input
          id="environment"
          .error=${this.fieldError("environment")}
          .value=${this.formData.environment}
          @ecc-input-changed=${(e: CustomEvent) =>
            this.handleInputChange("environment", e.detail.value)}
          placeholder="Environment (optional)"
          class="h-10"
        ></ecc-utils-design-input>
      `;
    }
    return html`
      <ecc-utils-design-select
        id="environment"
        .error=${this.fieldError("environment")}
        .value=${this.formData.environment}
        @ecc-input-changed=${(e: CustomEvent) =>
          this.handleInputChange("environment", e.detail.value)}
      >
        <ecc-utils-design-select-trigger class="h-10">
          <ecc-utils-design-select-value
            placeholder="Select environment"
          ></ecc-utils-design-select-value>
        </ecc-utils-design-select-trigger>
        <ecc-utils-design-select-content>
          <ecc-utils-design-select-item value=""
            >No environment specified</ecc-utils-design-select-item
          >
          ${options.map(
            ({ value, label }) => html`
              <ecc-utils-design-select-item value=${value}
                >${label ?? value}</ecc-utils-design-select-item
              >
            `
          )}
        </ecc-utils-design-select-content>
      </ecc-utils-design-select>
    `;
  }

  private renderTypeFields() {
    const noChoice =
      this.typesStatus === "loaded" &&
      this.serviceTypes.length === 0 &&
      !this.allowNewType;
    return html`
      <div class="grid gap-2">
        <ecc-utils-design-label for="service-type" class="text-sm font-medium">
          Service Type <span class="text-destructive">*</span>
        </ecc-utils-design-label>
        ${noChoice
          ? html`<p id="service-type" class="text-sm text-muted-foreground">
              No service types are registered yet. Ask an admin of the registry
              to add one.
            </p>`
          : html`
              <ecc-utils-design-select
                id="service-type"
                .error=${this.fieldError("type")}
                .value=${this.newType ? NEW_TYPE : this.typeChoice}
                @ecc-input-changed=${(e: CustomEvent) =>
                  this.selectType(e.detail.value)}
              >
                <ecc-utils-design-select-trigger class="h-10">
                  <ecc-utils-design-select-value
                    placeholder=${this.typesStatus === "loading"
                      ? "Loading service types..."
                      : "Select a service type"}
                  ></ecc-utils-design-select-value>
                </ecc-utils-design-select-trigger>
                <ecc-utils-design-select-content>
                  ${this.allowNewType
                    ? html`
                        <!-- first and set apart, so that long lists don't hide it -->
                        <ecc-utils-design-select-item value=${NEW_TYPE}>
                          <span class="flex items-center gap-2 font-medium">
                            <svg
                              class="w-4 h-4 shrink-0"
                              fill="none"
                              stroke="currentColor"
                              viewBox="0 0 24 24"
                              aria-hidden="true"
                            >
                              <path
                                stroke-linecap="round"
                                stroke-linejoin="round"
                                stroke-width="2"
                                d="M12 5v14M5 12h14"
                              ></path>
                            </svg>
                            Add new service type
                          </span>
                        </ecc-utils-design-select-item>
                        ${this.serviceTypes.length > 0
                          ? html`<ecc-utils-design-select-separator></ecc-utils-design-select-separator>`
                          : ""}
                      `
                    : ""}
                  ${this.serviceTypes.map(
                    (type) => html`
                      <ecc-utils-design-select-item value=${typeKey(type)}
                        >${typeLabel(type)}</ecc-utils-design-select-item
                      >
                    `
                  )}
                </ecc-utils-design-select-content>
              </ecc-utils-design-select>
            `}
      </div>

      ${this.typesStatus === "failed"
        ? html`<p class="text-sm text-destructive">
            Could not load the registered service types.
          </p>`
        : ""}
      ${this.newType ? this.renderNewTypeFields() : ""}
    `;
  }

  private renderNewTypeFields() {
    return html`
      <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div class="grid gap-2">
          <ecc-utils-design-label for="type-group" class="text-sm font-medium">
            Type Group <span class="text-destructive">*</span>
          </ecc-utils-design-label>
          <ecc-utils-design-input
            id="type-group"
            .error=${this.fieldError("type.group")}
            .value=${this.formData.type.group}
            @ecc-input-changed=${(e: CustomEvent) =>
              this.handleNestedInputChange("type", "group", e.detail.value)}
            placeholder="org.ga4gh"
            required
            class="h-10"
          ></ecc-utils-design-input>
        </div>

        <div class="grid gap-2">
          <ecc-utils-design-label
            for="type-artifact"
            class="text-sm font-medium"
          >
            Type Artifact <span class="text-destructive">*</span>
          </ecc-utils-design-label>
          <ecc-utils-design-input
            id="type-artifact"
            .error=${this.fieldError("type.artifact")}
            .value=${this.formData.type.artifact}
            @ecc-input-changed=${(e: CustomEvent) =>
              this.handleNestedInputChange("type", "artifact", e.detail.value)}
            placeholder="beacon, wes, trs, etc."
            required
            class="h-10"
          ></ecc-utils-design-input>
        </div>

        <div class="grid gap-2">
          <ecc-utils-design-label
            for="type-version"
            class="text-sm font-medium"
          >
            Type Version <span class="text-destructive">*</span>
          </ecc-utils-design-label>
          <ecc-utils-design-input
            id="type-version"
            .error=${this.fieldError("type.version")}
            .value=${this.formData.type.version}
            @ecc-input-changed=${(e: CustomEvent) =>
              this.handleNestedInputChange("type", "version", e.detail.value)}
            placeholder="1.0.0"
            required
            class="h-10"
          ></ecc-utils-design-input>
        </div>
      </div>
    `;
  }

  private renderAdvancedFields() {
    // "Advanced Configuration" holds admin-only fields only
    if (!this.admin) return html``;

    return html`
      <div class="space-y-6">
        <ecc-utils-design-collapsible>
          <ecc-utils-design-collapsible-trigger>
            <div
              class="flex items-center justify-between w-full py-2 text-left hover:bg-muted/50 focus:outline-none focus:ring-1 focus:ring-ring rounded-t cursor-pointer transition-colors px-2"
            >
              <div class="space-y-0.5">
                <h4 class="text-sm font-medium text-muted-foreground">
                  Advanced Configuration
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
            <div class="pt-4 space-y-4 border-t border-border/50">
              <!-- Custom Service ID -->
              <div class="grid gap-2">
                <ecc-utils-design-label
                  for="custom-service-id"
                  class="text-sm font-medium"
                >
                  Custom Service ID
                </ecc-utils-design-label>
                <ecc-utils-design-input
                  id="custom-service-id"
                  .error=${this.fieldError("serviceId")}
                  .value=${this.formData.customServiceId}
                  @ecc-input-changed=${(e: CustomEvent) => {
                    this.handleInputChange("customServiceId", e.detail.value);
                    this.handleInputChange(
                      "useCustomId",
                      Boolean(e.detail.value)
                    );
                  }}
                  placeholder="org.example.my-service (optional)"
                  class="h-10"
                ></ecc-utils-design-input>
              </div>

              <!-- Creation and Update timestamps -->
              <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div class="grid gap-2">
                  <ecc-utils-design-label
                    for="created-at"
                    class="text-sm font-medium"
                  >
                    Created At (RFC 3339)
                  </ecc-utils-design-label>
                  <ecc-utils-design-input
                    id="created-at"
                    .error=${this.fieldError("createdAt")}
                    .value=${this.formData.createdAt}
                    @ecc-input-changed=${(e: CustomEvent) =>
                      this.handleInputChange("createdAt", e.detail.value)}
                    placeholder="2019-06-04T12:58:19Z (optional)"
                    class="h-10"
                  ></ecc-utils-design-input>
                </div>

                <div class="grid gap-2">
                  <ecc-utils-design-label
                    for="updated-at"
                    class="text-sm font-medium"
                  >
                    Updated At (RFC 3339)
                  </ecc-utils-design-label>
                  <ecc-utils-design-input
                    id="updated-at"
                    .error=${this.fieldError("updatedAt")}
                    .value=${this.formData.updatedAt}
                    @ecc-input-changed=${(e: CustomEvent) =>
                      this.handleInputChange("updatedAt", e.detail.value)}
                    placeholder="2019-06-04T12:58:19Z (optional)"
                    class="h-10"
                  ></ecc-utils-design-input>
                </div>
              </div>
            </div>
          </ecc-utils-design-collapsible-content>
        </ecc-utils-design-collapsible>
      </div>
    `;
  }

  render() {
    return html`
      <div class="">
        <form
          @submit=${(e: Event) => {
            e.preventDefault();
            this.handleSubmit();
          }}
        >
          <div class="space-y-4">${this.renderBasicFields()}</div>

          <div class="flex justify-between items-center mt-4">
            <div></div>
            <div class="space-x-2">
              <ecc-utils-design-button
                type="button"
                variant="outline"
                @click=${this.resetForm}
              >
                Reset
              </ecc-utils-design-button>
              <ecc-utils-design-button
                type="submit"
                @click=${this.handleSubmit}
                .disabled=${this.loading ||
                !this.formData.name ||
                !this.formData.url ||
                !this.formData.organization.name ||
                !this.formData.organization.url ||
                !this.typeComplete ||
                !this.formData.version}
              >
                ${this.loading ? "Creating..." : "Create Service"}
              </ecc-utils-design-button>
            </div>
          </div>
        </form>
      </div>
    `;
  }
}

export default ECCClientElixirCloudRegistryServiceCreate;
