/* eslint-disable import/no-extraneous-dependencies */
import { expect } from "@open-wc/testing";
import sinon from "sinon";
import {
  DEFAULT_REQUEST_TIMEOUT,
  RequestTimeoutError,
} from "@elixir-cloud/design/utils";
import { RestWesProvider } from "../rest-wes-provider.js";

const BASE_URL = "https://wes.example.org/ga4gh/wes/v1";

/** Provider that adds a bearer token to every request, as in the docs. */
class TokenProvider extends RestWesProvider {
  protected fetch(input: RequestInfo | URL, init: RequestInit = {}) {
    const headers = new Headers(init.headers);
    headers.set("Authorization", "Bearer test-token");
    return super.fetch(input, { ...init, headers });
  }
}

/** Provider methods, one of each kind of request. */
const CALLS: [string, (p: RestWesProvider) => Promise<unknown>][] = [
  ["getServiceInfo", (p) => p.getServiceInfo()],
  ["getRunLog", (p) => p.getRunLog("run-1")],
];

/** Provider that also passes the deadline of each request on. */
class ForwardingProvider extends RestWesProvider {
  protected fetch(
    input: RequestInfo | URL,
    init?: RequestInit,
    timeout?: number
  ) {
    return super.fetch(input, init, timeout);
  }
}

const RUN_REQUEST = {
  workflow_params: {},
  workflow_type: "CWL",
  workflow_type_version: "v1.0",
  workflow_url: "workflow.cwl",
  workflow_attachment: [new File(["content"], "workflow.cwl")],
};

/** A `fetch` that settles only when its signal aborts, like a silent server. */
const neverAnswer = (_input: RequestInfo | URL, init: RequestInit = {}) =>
  new Promise<Response>((_resolve, reject) => {
    init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
  });

/** The error that a call rejects with. */
const rejection = async (call: () => Promise<unknown>): Promise<unknown> => {
  try {
    await call();
  } catch (err) {
    return err;
  }
  throw new Error("Expected the call to reject");
};

describe("RestWesProvider request timeout", () => {
  let fetchStub: sinon.SinonStub;

  beforeEach(() => {
    fetchStub = sinon.stub(window, "fetch").callsFake(neverAnswer);
  });

  afterEach(() => {
    sinon.restore();
  });

  it("defaults to 30 s", () => {
    expect(new RestWesProvider(BASE_URL).timeout).to.equal(
      DEFAULT_REQUEST_TIMEOUT
    );
  });

  it("rejects an invalid timeout", () => {
    expect(() => new RestWesProvider(BASE_URL, { timeout: -1 })).to.throw(
      RangeError
    );
  });

  CALLS.forEach(([name, call]) => {
    it(`${name} rejects when the server doesn't answer in time`, async () => {
      const provider = new RestWesProvider(BASE_URL, { timeout: 20 });

      const error = await rejection(() => call(provider));

      expect(error).to.be.instanceOf(RequestTimeoutError);
      expect((error as Error).message).to.equal(
        "Request timed out after 20 ms"
      );
    });
  });

  it("keeps the timeout with an overridden fetch", async () => {
    const provider = new TokenProvider(BASE_URL, { timeout: 20 });

    const error = await rejection(() => CALLS[0][1](provider));

    expect(error).to.be.instanceOf(RequestTimeoutError);
    const headers = new Headers(fetchStub.firstCall.args[1]?.headers);
    expect(headers.get("Authorization")).to.equal("Bearer test-token");
  });

  it("sends requests without a deadline with a timeout of 0", async () => {
    fetchStub.callsFake(async () => new Response("{}", { status: 200 }));

    await CALLS[0][1](new RestWesProvider(BASE_URL, { timeout: 0 }));

    expect(fetchStub.firstCall.args[1]?.signal).to.equal(undefined);
  });

  [RestWesProvider, ForwardingProvider].forEach((Provider) => {
    it(`runWorkflow sends no deadline (${Provider.name})`, async () => {
      fetchStub.callsFake(async () => new Response('{"run_id":"run-1"}'));
      const provider = new Provider(BASE_URL, { timeout: 20 });

      const run = await provider.runWorkflow(RUN_REQUEST);

      expect(run).to.deep.equal({ run_id: "run-1" });
      expect(fetchStub.firstCall.args[1]?.method).to.equal("POST");
      expect(Boolean(fetchStub.firstCall.args[1]?.signal)).to.equal(false);
    });
  });

  it("runWorkflow keeps the deadline with a two-argument fetch", async () => {
    const provider = new TokenProvider(BASE_URL, { timeout: 20 });

    const error = await rejection(() => provider.runWorkflow(RUN_REQUEST));

    expect(error).to.be.instanceOf(RequestTimeoutError);
  });

  it("cancelRun keeps the deadline", async () => {
    const provider = new RestWesProvider(BASE_URL, { timeout: 20 });

    const error = await rejection(() => provider.cancelRun("run-1"));

    expect(error).to.be.instanceOf(RequestTimeoutError);
  });
});
