/* eslint-disable import/no-extraneous-dependencies */
import { expect } from "@open-wc/testing";
import sinon from "sinon";
import { RestWesProvider } from "../rest-wes-provider.js";
import { HttpError } from "../http-error.js";

const BASE_URL = "https://wes.example.org/ga4gh/wes/v1";

/** Provider that adds a bearer token to every request, as in the docs. */
class TokenWesProvider extends RestWesProvider {
  protected fetch(input: RequestInfo | URL, init: RequestInit = {}) {
    const headers = new Headers(init.headers);
    headers.set("Authorization", "Bearer test-token");
    return super.fetch(input, { ...init, headers });
  }
}

const requestWorkflow = (provider: RestWesProvider) =>
  provider.runWorkflow({
    workflow_params: {},
    workflow_type: "CWL",
    workflow_type_version: "v1.0",
    workflow_url: "workflow.cwl",
  });

/** Every provider method, so a new method can't bypass `fetch`. */
const callAllMethods = async (provider: RestWesProvider) => {
  await provider.getServiceInfo();
  await provider.listRuns(10, "next");
  await requestWorkflow(provider);
  await provider.getRunLog("run-1");
  await provider.getRunStatus("run-1");
  await provider.cancelRun("run-1");
  await provider.listRunTasks("run-1", 10, "next");
  await provider.getLog(`${BASE_URL}/runs/run-1/logs/stdout`);
};

describe("RestWesProvider", () => {
  let fetchStub: sinon.SinonStub;

  beforeEach(() => {
    fetchStub = sinon
      .stub(window, "fetch")
      .callsFake(async () => new Response("{}", { status: 200 }));
  });

  afterEach(() => {
    sinon.restore();
  });

  it("sends requests without headers by default", async () => {
    await callAllMethods(new RestWesProvider(BASE_URL));

    expect(fetchStub.callCount).to.equal(8);
    fetchStub.getCalls().forEach((call) => {
      expect(call.args[1]?.headers).to.equal(undefined);
    });
  });

  it("sends every request through an overridden fetch", async () => {
    await callAllMethods(new TokenWesProvider(BASE_URL));

    expect(fetchStub.callCount).to.equal(8);
    fetchStub.getCalls().forEach((call) => {
      const headers = new Headers(call.args[1]?.headers);
      expect(headers.get("Authorization")).to.equal("Bearer test-token");
    });
  });

  it("keeps the workflow upload multipart when adding headers", async () => {
    await requestWorkflow(new TokenWesProvider(BASE_URL));

    const [url, init] = fetchStub.firstCall.args;
    expect(url).to.equal(`${BASE_URL}/runs`);
    expect(init.body).to.be.instanceOf(FormData);
    // The browser sets the multipart boundary only if Content-Type is unset
    expect(new Headers(init.headers).has("Content-Type")).to.equal(false);
  });

  it("lists a run's tasks by page", async () => {
    fetchStub.callsFake(
      async () =>
        new Response(
          JSON.stringify({
            task_logs: [{ id: "t1", name: "align" }],
            next_page_token: "p2",
          }),
          { status: 200 }
        )
    );
    const page = await new RestWesProvider(BASE_URL).listRunTasks(
      "run/1",
      50,
      "p1"
    );
    expect(fetchStub.firstCall.args[0]).to.equal(
      `${BASE_URL}/runs/run%2F1/tasks?page_size=50&page_token=p1`
    );
    expect(page.task_logs[0].id).to.equal("t1");
    expect(page.next_page_token).to.equal("p2");
  });

  it("lists tasks without a query when no page is given", async () => {
    fetchStub.callsFake(
      async () =>
        new Response(JSON.stringify({ task_logs: [] }), { status: 200 })
    );
    await new RestWesProvider(BASE_URL).listRunTasks("run-1");
    expect(fetchStub.firstCall.args[0]).to.equal(
      `${BASE_URL}/runs/run-1/tasks`
    );
  });

  it("reports a task listing that fails", async () => {
    fetchStub.callsFake(
      async () => new Response("{}", { status: 500, statusText: "Oops" })
    );
    let error: unknown;
    try {
      await new RestWesProvider(BASE_URL).listRunTasks("run-1");
    } catch (err) {
      error = err;
    }
    expect(error).to.be.instanceOf(Error);
  });

  it("fetches logs with a base URL relative to the page", async () => {
    fetchStub.callsFake(async () => new Response("hello", { status: 200 }));
    const text = await new TokenWesProvider("/ga4gh/wes/v1").getLog(
      "logs/run-1/stdout"
    );
    expect(text).to.equal("hello");
    expect(fetchStub.firstCall.args[0]).to.equal(
      new URL("/ga4gh/wes/v1/logs/run-1/stdout", window.location.href).href
    );
    const headers = new Headers(fetchStub.firstCall.args[1]?.headers);
    expect(headers.get("Authorization")).to.equal("Bearer test-token");
  });

  it("fetches logs on the service's origin with its fetch", async () => {
    fetchStub.callsFake(async () => new Response("hello", { status: 200 }));
    const text = await new TokenWesProvider(BASE_URL).getLog(
      "https://wes.example.org/logs/run-1/stdout"
    );
    expect(text).to.equal("hello");
    expect(fetchStub.firstCall.args[0]).to.equal(
      "https://wes.example.org/logs/run-1/stdout"
    );
    const headers = new Headers(fetchStub.firstCall.args[1]?.headers);
    expect(headers.get("Authorization")).to.equal("Bearer test-token");
  });

  it("fetches logs on other origins without credentials", async () => {
    fetchStub.callsFake(async () => new Response("hello", { status: 200 }));
    await new TokenWesProvider(BASE_URL).getLog(
      "https://storage.example.com/run-1/stdout"
    );
    const [url, init] = fetchStub.firstCall.args;
    expect(url).to.equal("https://storage.example.com/run-1/stdout");
    expect(new Headers(init?.headers).has("Authorization")).to.equal(false);
    expect(init?.credentials).to.equal("omit");
  });

  it("refuses log URLs that aren't http(s)", async () => {
    let error: unknown;
    try {
      await new RestWesProvider(BASE_URL).getLog("file:///etc/passwd");
    } catch (err) {
      error = err;
    }
    expect(error).to.be.instanceOf(Error);
    expect(fetchStub.callCount).to.equal(0);
  });

  it("reports a log that can't be fetched", async () => {
    fetchStub.callsFake(
      async () => new Response("", { status: 404, statusText: "Not Found" })
    );
    let error: unknown;
    try {
      await new RestWesProvider(BASE_URL).getLog(`${BASE_URL}/logs/x`);
    } catch (err) {
      error = err;
    }
    expect((error as Error).message).to.contain("404");
    expect(error).to.be.instanceOf(HttpError);
    expect((error as HttpError).status).to.equal(404);
  });
});
