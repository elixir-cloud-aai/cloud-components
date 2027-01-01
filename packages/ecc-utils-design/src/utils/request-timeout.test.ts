/* eslint-disable import/no-extraneous-dependencies */
import { expect } from "@open-wc/testing";
import sinon from "sinon";
import {
  DEFAULT_REQUEST_TIMEOUT,
  MAX_REQUEST_TIMEOUT,
  RequestTimeoutError,
  fetchWithTimeout,
  resolveRequestTimeout,
} from "./index.js";

/** A `fetch` that settles only when its signal aborts, like a silent server. */
function neverAnswer(_input: RequestInfo | URL, init: RequestInit = {}) {
  return new Promise<Response>((_resolve, reject) => {
    init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
  });
}

const BODY_METHODS = [
  "arrayBuffer",
  "blob",
  // Not in all browsers, and not in TypeScript 4.3's DOM
  ...("bytes" in Response.prototype ? ["bytes" as "text"] : []),
  "formData",
  "json",
  "text",
] as const;

/**
 * A response that starts and then stalls. As browsers do for a real one,
 * reading the body rejects with a plain `AbortError` once the signal aborts,
 * whatever the abort reason is.
 */
class StalledResponse extends Response {
  constructor(private readonly abortSignal: AbortSignal) {
    super("");
    BODY_METHODS.forEach((method) => {
      this[method] = () =>
        new Promise((_resolve, reject) => {
          const abort = () =>
            reject(
              new DOMException("The user aborted a request.", "AbortError")
            );
          // The deadline may have expired before the body is read
          if (abortSignal.aborted) abort();
          else abortSignal.addEventListener("abort", abort);
        });
    });
  }

  clone() {
    return new StalledResponse(this.abortSignal);
  }
}

const stallInBody = async (_input: RequestInfo | URL, init?: RequestInit) =>
  new StalledResponse(init?.signal as AbortSignal);

/** Resolves with the rejection reason of a promise, fails if it fulfils. */
async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("Expected the promise to reject");
}

describe("resolveRequestTimeout()", () => {
  it("defaults to 30 s", () => {
    expect(DEFAULT_REQUEST_TIMEOUT).to.equal(30_000);
    expect(resolveRequestTimeout()).to.equal(DEFAULT_REQUEST_TIMEOUT);
    expect(resolveRequestTimeout({})).to.equal(DEFAULT_REQUEST_TIMEOUT);
  });

  it("returns a valid timeout as given", () => {
    expect(resolveRequestTimeout({ timeout: 0 })).to.equal(0);
    expect(resolveRequestTimeout({ timeout: 5000 })).to.equal(5000);
    expect(resolveRequestTimeout({ timeout: MAX_REQUEST_TIMEOUT })).to.equal(
      MAX_REQUEST_TIMEOUT
    );
  });

  [-1, 1.5, Number.NaN, Infinity, MAX_REQUEST_TIMEOUT + 1].forEach(
    (timeout) => {
      it(`rejects ${timeout}`, () => {
        expect(() => resolveRequestTimeout({ timeout })).to.throw(RangeError);
      });
    }
  );
});

describe("fetchWithTimeout()", () => {
  let fetchStub: sinon.SinonStub;

  beforeEach(() => {
    fetchStub = sinon.stub(window, "fetch").callsFake(neverAnswer);
  });

  afterEach(() => {
    sinon.restore();
  });

  it("passes the request and its options on", async () => {
    fetchStub.callsFake(async () => new Response("ok"));

    const response = await fetchWithTimeout(
      "https://api.example.org/things",
      { method: "POST", headers: { "X-Test": "1" } },
      1000
    );

    expect(await response.text()).to.equal("ok");
    const [input, init] = fetchStub.firstCall.args;
    expect(input).to.equal("https://api.example.org/things");
    expect(init.method).to.equal("POST");
    expect(init.headers).to.deep.equal({ "X-Test": "1" });
    expect(init.signal).to.be.instanceOf(AbortSignal);
  });

  it("rejects with a RequestTimeoutError once the deadline expires", async () => {
    const error = await rejectionOf(
      fetchWithTimeout("https://api.example.org/things", {}, 20)
    );

    expect(error).to.be.instanceOf(RequestTimeoutError);
    expect((error as RequestTimeoutError).name).to.equal("RequestTimeoutError");
    expect((error as RequestTimeoutError).timeout).to.equal(20);
    expect((error as Error).message).to.equal("Request timed out after 20 ms");
  });

  it("keeps the deadline after the response arrived", async () => {
    // `fetch` aborts reading the body with the reason of its signal
    fetchStub.callsFake(async () => new Response("ok"));

    await fetchWithTimeout("https://api.example.org/things", {}, 20);
    const { signal } = fetchStub.firstCall.args[1] as RequestInit;
    expect(signal?.aborted).to.equal(false);
    await new Promise((resolve) => {
      signal?.addEventListener("abort", resolve);
    });

    expect(signal?.reason).to.be.instanceOf(RequestTimeoutError);
  });

  BODY_METHODS.forEach((method) => {
    it(`rejects with the timeout error if ${method}() stalls`, async () => {
      fetchStub.callsFake(stallInBody);

      const response = await fetchWithTimeout(
        "https://api.example.org/things",
        {},
        20
      );

      expect(response).to.be.instanceOf(Response);
      expect(response.ok).to.equal(true);
      const error = await rejectionOf(response[method]());
      expect(error).to.be.instanceOf(RequestTimeoutError);
      expect((error as RequestTimeoutError).timeout).to.equal(20);
    });
  });

  it("rejects with the timeout error if the body of a clone stalls", async () => {
    fetchStub.callsFake(stallInBody);

    const response = await fetchWithTimeout(
      "https://api.example.org/things",
      {},
      20
    );
    const errors = await Promise.all([
      rejectionOf(response.clone().json()),
      rejectionOf(response.clone().clone().text()),
      rejectionOf(response.json()),
    ]);

    errors.forEach((error) =>
      expect(error).to.be.instanceOf(RequestTimeoutError)
    );
  });

  it("passes other errors of reading the body on", async () => {
    fetchStub.callsFake(async () => new Response("no JSON"));

    const response = await fetchWithTimeout(
      "https://api.example.org/things",
      {},
      20
    );
    // By name: WebKit's is a `DOMException`
    const error = await rejectionOf(response.json());
    expect((error as Error).name).to.equal("SyntaxError");

    // Also once the deadline has expired
    await new Promise((resolve) => {
      setTimeout(resolve, 40);
    });
    expect(await rejectionOf(response.text())).to.be.instanceOf(TypeError);
  });

  it("keeps the error of a body that the caller aborts", async () => {
    fetchStub.callsFake(stallInBody);
    const caller = new AbortController();

    const response = await fetchWithTimeout(
      "https://api.example.org/things",
      { signal: caller.signal },
      1000
    );
    const error = rejectionOf(response.json());
    caller.abort();

    expect(((await error) as Error).name).to.equal("AbortError");
  });

  it("sets no deadline for a timeout of 0", async () => {
    fetchStub.callsFake(async () => new Response("ok"));

    await fetchWithTimeout("https://api.example.org/things", {}, 0);

    expect(fetchStub.firstCall.args[1].signal).to.equal(undefined);
  });

  [-1, Number.NaN, Infinity].forEach((timeout) => {
    it(`rejects a timeout of ${timeout} without a request`, async () => {
      const error = await rejectionOf(
        fetchWithTimeout("https://api.example.org/things", {}, timeout)
      );

      expect(error).to.be.instanceOf(RangeError);
      expect(fetchStub.callCount).to.equal(0);
    });
  });

  it("defaults to 30 s", async () => {
    const clock = sinon.useFakeTimers({ toFake: ["setTimeout"] });
    const request = rejectionOf(
      fetchWithTimeout("https://api.example.org/things")
    );

    clock.tick(DEFAULT_REQUEST_TIMEOUT - 1);
    let settled = false;
    request.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).to.equal(false);

    clock.tick(1);
    expect(await request).to.be.instanceOf(RequestTimeoutError);
  });

  it("aborts with the reason of the caller's signal", async () => {
    const caller = new AbortController();
    const request = rejectionOf(
      fetchWithTimeout(
        "https://api.example.org/things",
        { signal: caller.signal },
        1000
      )
    );

    caller.abort(new Error("cancelled"));

    expect(((await request) as Error).message).to.equal("cancelled");
  });

  it("aborts at once with a signal that is already aborted", async () => {
    const caller = new AbortController();
    caller.abort(new Error("cancelled"));
    fetchStub.callsFake(async (_input, init: RequestInit) => {
      if (init.signal?.aborted) {
        throw init.signal.reason;
      }
      return new Response("ok");
    });

    const error = await rejectionOf(
      fetchWithTimeout(
        "https://api.example.org/things",
        { signal: caller.signal },
        1000
      )
    );

    expect((error as Error).message).to.equal("cancelled");
  });

  it("follows the signal of a Request", async () => {
    const caller = new AbortController();
    const request = rejectionOf(
      fetchWithTimeout(
        new Request("https://api.example.org/things", {
          signal: caller.signal,
        }),
        {},
        1000
      )
    );

    caller.abort(new Error("cancelled"));

    expect(((await request) as Error).message).to.equal("cancelled");
  });

  it("rejects with the timeout error for a plain AbortError", async () => {
    // Like fetch implementations that ignore the abort reason
    fetchStub.callsFake(
      (_input, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError"))
          );
        })
    );

    const error = await rejectionOf(
      fetchWithTimeout("https://api.example.org/things", {}, 20)
    );

    expect(error).to.be.instanceOf(RequestTimeoutError);
  });

  it("rejects with the timeout error where signals drop the abort reason", async () => {
    // Like browsers without abort reasons: `abort()` ignores its argument
    const { abort } = AbortController.prototype;
    sinon
      .stub(AbortController.prototype, "abort")
      .callsFake(function abortWithoutReason(this: AbortController) {
        abort.call(this);
      });
    fetchStub.callsFake(
      (_input, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError"))
          );
        })
    );

    const error = await rejectionOf(
      fetchWithTimeout("https://api.example.org/things", {}, 20)
    );

    expect(error).to.be.instanceOf(RequestTimeoutError);
  });

  it("follows the signal of a Request-like input of another realm", async () => {
    const caller = new AbortController();
    // Not an instance of this realm's Request, as from an iframe
    const input = {
      url: "https://api.example.org/things",
      signal: caller.signal,
    } as unknown as Request;
    const request = rejectionOf(fetchWithTimeout(input, {}, 1000));

    caller.abort(new Error("cancelled"));

    expect(((await request) as Error).message).to.equal("cancelled");
  });

  it("ignores the signal of a Request for a signal of null", async () => {
    const caller = new AbortController();
    caller.abort(new Error("cancelled"));
    fetchStub.callsFake(async (_input, init: RequestInit) => {
      if (init.signal?.aborted) {
        throw init.signal.reason;
      }
      return new Response("ok");
    });

    const response = await fetchWithTimeout(
      new Request("https://api.example.org/things", { signal: caller.signal }),
      { signal: null },
      1000
    );

    expect(await response.text()).to.equal("ok");
  });

  it("releases the timer and the caller's signal when fetch fails", async () => {
    const caller = new AbortController();
    const removed = sinon.spy(caller.signal, "removeEventListener");
    const cleared = sinon.spy(window, "clearTimeout");
    fetchStub.rejects(new TypeError("Failed to fetch"));

    await rejectionOf(
      fetchWithTimeout(
        "https://api.example.org/things",
        { signal: caller.signal },
        1000
      )
    );

    expect(removed.calledWith("abort")).to.equal(true);
    expect(cleared.called).to.equal(true);
  });

  it("passes other errors on", async () => {
    fetchStub.rejects(new TypeError("Failed to fetch"));

    const error = await rejectionOf(
      fetchWithTimeout("https://api.example.org/things", {}, 1000)
    );

    expect(error).to.be.instanceOf(TypeError);
  });

  it("stops following the caller's signal once the deadline expires", async () => {
    const caller = new AbortController();
    const removed = sinon.spy(caller.signal, "removeEventListener");

    await rejectionOf(
      fetchWithTimeout(
        "https://api.example.org/things",
        { signal: caller.signal },
        20
      )
    );

    expect(removed.calledWith("abort")).to.equal(true);
  });
});
