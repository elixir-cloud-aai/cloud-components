// eslint-disable-next-line import/no-extraneous-dependencies
import { expect } from "@open-wc/testing";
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
  const provider = new RestDrsFilerProvider(`${base}/`, "test-token");
  const originalFetch = window.fetch;
  let request: Request;
  let fetchCount: number;
  let response: Response;

  beforeEach(() => {
    fetchCount = 0;
    window.fetch = async (input, init) => {
      fetchCount += 1;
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
    expect(request.headers.get("Authorization")).to.equal("Bearer test-token");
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

  it("refuses to send a bearer token over HTTP, even on localhost", async () => {
    const insecure = new RestDrsFilerProvider(
      "http://localhost:8080",
      "secret"
    );
    response = new Response('"id"');
    try {
      await insecure.createObject(metadata);
    } catch (error) {
      expect((error as Error).message).to.equal(
        "Bearer authentication requires HTTPS"
      );
      expect(fetchCount).to.equal(0);
      return;
    }
    expect.fail("Expected insecure registration to be rejected");
  });

  it("uses the resolved protocol for relative API endpoints", async () => {
    const relative = new RestDrsFilerProvider("/ga4gh/drs/v1", "test-token");
    const baseElement = document.createElement("base");
    document.head.prepend(baseElement);
    try {
      baseElement.href = "http://example.org/";
      response = new Response('{"objects":[]}');
      const error = await relative.getObjects().catch((err: Error) => err);
      expect(error).to.be.instanceOf(Error);
      expect(fetchCount).to.equal(0);

      baseElement.href = "https://example.org/";
      await relative.getObjects();
      checkRequest("GET", "/objects");
    } finally {
      baseElement.remove();
    }
  });

  it("does not echo a malformed bearer token in errors", async () => {
    const invalid = new RestDrsFilerProvider(base, "secret\ninvalid");
    try {
      await invalid.getObjects();
    } catch (error) {
      expect((error as Error).message).to.equal("Invalid bearer token");
      expect(fetchCount).to.equal(0);
      return;
    }
    expect.fail("Expected the malformed token to be rejected");
  });

  it("keeps the token out of serialized provider settings", () => {
    expect(JSON.stringify(provider)).not.to.include("test-token");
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
