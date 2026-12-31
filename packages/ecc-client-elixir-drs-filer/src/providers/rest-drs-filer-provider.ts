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
  readonly baseUrl: string;

  constructor(baseUrl: string, private readonly accessToken?: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
  }

  protected fetch(input: RequestInfo | URL, init?: RequestInit) {
    const headers = new Headers(init?.headers);
    if (this.accessToken) {
      headers.set("Authorization", `Bearer ${this.accessToken}`);
    }
    return fetch(input, { ...init, headers });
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
      `${this.baseUrl}/objects${query ? `?${query}` : ""}`
    );
    if (!response.ok) {
      throw new Error(`Failed to fetch objects: ${response.statusText}`);
    }
    return response.json();
  }

  async getObject(objectId: string, expand = false): Promise<DrsObject> {
    const encodedObjectId = encodeURIComponent(objectId);
    let url = `${this.baseUrl}/objects/${encodedObjectId}`;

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
      `${this.baseUrl}/objects/${encodedObjectId}/access/${encodedAccessId}`
    );
    if (!response.ok) {
      throw new Error(`Failed to fetch access URL: ${response.statusText}`);
    }
    return response.json();
  }

  async getServiceInfo(): Promise<Service> {
    const response = await this.fetch(`${this.baseUrl}/service-info`);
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
    const response = await this.fetch(`${this.baseUrl}/objects/${path}`, {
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
      `${this.baseUrl}/objects/${encodedObjectId}`,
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
      `${this.baseUrl}/objects/${encodedObjectId}/access/${encodedAccessId}`,
      {
        method: "DELETE",
      }
    );

    if (!response.ok) {
      throw new Error(`Failed to delete access method: ${response.statusText}`);
    }
  }

  async updateServiceInfo(service: ServiceRegister): Promise<void> {
    const response = await this.fetch(`${this.baseUrl}/service-info`, {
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
