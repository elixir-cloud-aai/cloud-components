// eslint-disable-next-line import/no-extraneous-dependencies
import { expect } from "@open-wc/testing";
import { RequestTimeoutError } from "@elixir-cloud/design/utils";
import type { DrsObjectRegister } from "./drs-filer-provider.js";
import { RestDrsFilerProvider } from "./rest-drs-filer-provider.js";

const base = "https://example.org/ga4gh/drs/v1";
const metadata: DrsObjectRegister = {
  name: "empty.txt",
  size: 0,
  created_time: "2026-01-01T00:00:00Z",
  access_methods: [{ type: "https" }],
  checksums: [{ type: "md5", checksum: "d41d8cd98f00b204e9800998ecf8427e" }],
};

describe("DRS-Filer REST provider", () => {
  const provider = new RestDrsFilerProvider(`${base}/`);
  const originalFetch = window.fetch;
  let request: Request;
  let response: Response;

  beforeEach(() => {
    window.fetch = async (input, init) => {
      request = new Request(input, init);
      return response;
    };
  });

  afterEach(() => {
    window.fetch = originalFetch;
  });

  function checkRequest(method: string, path: string) {
    expect(request.method).to.equal(method);
    expect(request.url).to.equal(base + path);
  }

  it("registers metadata and returns the generated string ID", async () => {
    response = new Response('"generated"');
    expect(await provider.createObject(metadata)).to.equal("generated");
    checkRequest("POST", "/objects/register");
    expect(request.headers.get("Content-Type")).to.equal("application/json");
    expect(await request.json()).to.deep.equal(metadata);
  });

  it("rejects unauthorized registration with the HTTP error", async () => {
    response = new Response(null, { status: 401, statusText: "Unauthorized" });

    try {
      await provider.createObject(metadata);
    } catch (error) {
      checkRequest("POST", "/objects/register");
      expect(error).to.be.instanceOf(Error);
      expect((error as Error).message).to.equal(
        "Failed to register object: Unauthorized"
      );
      return;
    }
    expect.fail("Expected registration to reject");
  });

  it("rejects a response without a string identifier", async () => {
    response = new Response('{"id":"legacy"}');
    try {
      await provider.createObject(metadata);
      expect.fail("Expected registration to fail");
    } catch (error) {
      expect((error as Error).message).to.include("DRS object identifier");
    }
  });

  it("follows an opaque page token until the last page", async () => {
    const page = { objects: [{ id: "a" }], nextPageToken: "a+/=" };
    response = new Response(JSON.stringify(page));
    const first = await provider.getObjects(1);
    checkRequest("GET", "/objects?pageSize=1");
    expect(first).to.deep.equal(page);

    response = new Response('{"objects":[]}');
    const last = await provider.getObjects(1, first.nextPageToken);
    checkRequest("GET", "/objects?pageSize=1&pageToken=a%2B%2F%3D");
    expect(last).to.deep.equal({ objects: [] });
  });

  (["createObjectWithId", "updateObject"] as const).forEach((method) => {
    it(`${method} replaces metadata and returns the string ID`, async () => {
      response = new Response('"a:b"');
      expect(await provider[method]("a:b", metadata)).to.equal("a:b");
      checkRequest("PUT", "/objects/a%3Ab");
      expect(await request.json()).to.deep.equal(metadata);
    });
  });

  it("deletes an object without parsing an empty response", async () => {
    response = new Response(null, { status: 204 });
    await provider.deleteObject("a:b");
    checkRequest("DELETE", "/objects/a%3Ab");
  });

  it("uses the current token on each request through the fetch override", async () => {
    let token = "first";
    class AuthenticatedProvider extends RestDrsFilerProvider {
      protected fetch(
        input: RequestInfo | URL,
        init?: RequestInit,
        timeout?: number
      ) {
        const headers = new Headers(init?.headers);
        headers.set("Authorization", `Bearer ${token}`);
        return super.fetch(input, { ...init, headers }, timeout);
      }
    }

    const local = "http://localhost:8080/ga4gh/drs/v1";
    const client = new AuthenticatedProvider(local);
    response = new Response('{"objects":[]}');
    await client.getObjects();
    expect(request.url).to.equal(`${local}/objects`);
    expect(request.headers.get("Authorization")).to.equal("Bearer first");

    token = "refreshed";
    response = new Response('"id"');
    await client.createObject(metadata);
    expect(request.headers.get("Authorization")).to.equal("Bearer refreshed");
    expect(request.headers.get("Content-Type")).to.equal("application/json");
    expect(request.method).to.equal("POST");
    expect(await request.json()).to.deep.equal(metadata);
  });

  it("applies the configured deadline to registration", async () => {
    window.fetch = (_, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new Error("aborted"))
        );
      });
    const client = new RestDrsFilerProvider(base, { timeout: 10 });
    const result = await client
      .createObject(metadata)
      .catch((error: Error) => error);
    expect(result).to.be.instanceOf(RequestTimeoutError);
  });

  it("omits credentials when no token is configured", async () => {
    response = new Response('{"objects":[]}');
    const local = "http://localhost:8080/ga4gh/drs/v1";
    await new RestDrsFilerProvider(local).getObjects();
    expect(request.url).to.equal(`${local}/objects`);
    expect(request.headers.has("Authorization")).to.equal(false);
  });

  it("reports denied listing instead of returning an empty page", async () => {
    response = new Response(null, { status: 403, statusText: "Forbidden" });
    try {
      await provider.getObjects();
      expect.fail("Expected listing to fail");
    } catch (error) {
      expect((error as Error).message).to.include("Forbidden");
    }
  });
});
