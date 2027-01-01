import {
  fetchWithTimeout,
  resolveRequestTimeout,
} from "@elixir-cloud/design/utils";
import type { RestProviderOptions } from "@elixir-cloud/design/utils";
import {
  DrsFilerProvider,
  DrsObject,
  AccessURL,
  Service,
  DrsObjectRegister,
  ServiceRegister,
  RegisterResponse,
} from "./drs-filer-provider.js";

/**
 * Implementation of the DrsFilerProvider interface using direct REST API calls
 * This class provides DRS-Filer specific functionality for object management
 */
export class RestDrsFilerProvider implements DrsFilerProvider {
  /** Deadline of each request in milliseconds, `0` for none. */
  public readonly timeout: number;

  /**
   * @param baseUrl Base URL of the DRS-Filer API
   * @param options `timeout`: deadline of each request in milliseconds
   *   (default 30 s, `0` for none)
   */
  constructor(
    public readonly baseUrl: string,
    options: RestProviderOptions = {}
  ) {
    this.timeout = resolveRequestTimeout(options);
  }

  /**
   * Sends every request of this provider, with the provider's deadline.
   * Override it in a subclass to add headers (e.g. `Authorization`) or
   * otherwise change requests; call `super.fetch()` to keep the deadline.
   * @param input Resource to fetch
   * @param init Options of the request
   * @param timeout Deadline of this request in milliseconds, `0` for none
   *   (default: the provider's)
   */
  protected fetch(
    input: RequestInfo | URL,
    init?: RequestInit,
    timeout: number = this.timeout
  ) {
    return fetchWithTimeout(input, init, timeout);
  }

  private get apiRoot(): string {
    return this.baseUrl.replace(/\/+$/, "");
  }

  async getObjects(
    pageSize?: number,
    pageToken?: string
  ): Promise<{ objects: DrsObject[]; nextPageToken?: string }> {
    const params = new URLSearchParams();
    if (pageSize !== undefined) params.set("pageSize", String(pageSize));
    if (pageToken !== undefined) params.set("pageToken", pageToken);

    const query = params.toString();
    const response = await this.fetch(
      `${this.apiRoot}/objects${query ? `?${query}` : ""}`
    );
    if (!response.ok) {
      throw new Error(`Failed to fetch objects: ${response.statusText}`);
    }
    return response.json();
  }

  async getObject(objectId: string, expand = false): Promise<DrsObject> {
    const encodedObjectId = encodeURIComponent(objectId);
    let url = `${this.apiRoot}/objects/${encodedObjectId}`;

    if (expand) {
      url += "?expand=true";
    }

    const response = await this.fetch(url);
    if (!response.ok) {
      throw new Error(`Failed to fetch object: ${response.statusText}`);
    }
    return response.json();
  }

  async getAccessURL(objectId: string, accessId: string): Promise<AccessURL> {
    const encodedObjectId = encodeURIComponent(objectId);
    const encodedAccessId = encodeURIComponent(accessId);
    const response = await this.fetch(
      `${this.apiRoot}/objects/${encodedObjectId}/access/${encodedAccessId}`
    );
    if (!response.ok) {
      throw new Error(`Failed to fetch access URL: ${response.statusText}`);
    }
    return response.json();
  }

  async getServiceInfo(): Promise<Service> {
    const response = await this.fetch(`${this.apiRoot}/service-info`);
    if (!response.ok) {
      throw new Error(`Failed to fetch service info: ${response.statusText}`);
    }
    return response.json();
  }

  // DRS-Filer specific operations
  private async registerObject(
    object: DrsObjectRegister,
    id?: string
  ): Promise<RegisterResponse> {
    const path = id === undefined ? "register" : encodeURIComponent(id);
    const response = await this.fetch(`${this.apiRoot}/objects/${path}`, {
      method: id === undefined ? "POST" : "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(object),
    });

    if (!response.ok) {
      throw new Error(`Failed to register object: ${response.statusText}`);
    }

    const result = await response.json();
    if (typeof result !== "string" || !result) {
      throw new Error("Expected a DRS object identifier");
    }
    return result;
  }

  createObject(object: DrsObjectRegister): Promise<string> {
    return this.registerObject(object);
  }

  createObjectWithId(id: string, object: DrsObjectRegister): Promise<string> {
    return this.registerObject(object, id);
  }

  updateObject(id: string, object: DrsObjectRegister): Promise<string> {
    return this.registerObject(object, id);
  }

  async deleteObject(id: string): Promise<void> {
    const encodedObjectId = encodeURIComponent(id);
    const response = await this.fetch(
      `${this.apiRoot}/objects/${encodedObjectId}`,
      {
        method: "DELETE",
      }
    );

    if (!response.ok) {
      throw new Error(`Failed to delete object: ${response.statusText}`);
    }
  }

  async deleteAccessMethod(objectId: string, accessId: string): Promise<void> {
    const encodedObjectId = encodeURIComponent(objectId);
    const encodedAccessId = encodeURIComponent(accessId);
    const response = await this.fetch(
      `${this.apiRoot}/objects/${encodedObjectId}/access/${encodedAccessId}`,
      {
        method: "DELETE",
      }
    );

    if (!response.ok) {
      throw new Error(`Failed to delete access method: ${response.statusText}`);
    }
  }

  async updateServiceInfo(service: ServiceRegister): Promise<void> {
    const response = await this.fetch(`${this.apiRoot}/service-info`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(service),
    });

    if (!response.ok) {
      throw new Error(`Failed to update service info: ${response.statusText}`);
    }
  }
}
