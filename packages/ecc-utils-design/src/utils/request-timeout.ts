/**
 * Request deadlines for the REST providers of the client packages, so that a
 * request that never settles (e.g. to a server that accepts the connection
 * but never answers) rejects, and components show their usual error instead
 * of loading forever.
 *
 * The deadline covers the whole request: from sending it until its response
 * body has been read: `response.json()` and the other methods that read it
 * reject with the `RequestTimeoutError` too. Code that reads the stream
 * `response.body` itself gets the error of the browser (in Chromium, a plain
 * `AbortError`).
 */

/** `AbortSignal` with its abort reason (newer than TypeScript 4.3's DOM). */
interface AbortSignalWithReason extends AbortSignal {
  readonly reason: unknown;
}

/** `AbortController` that aborts with a reason. */
interface AbortControllerWithReason extends AbortController {
  readonly signal: AbortSignalWithReason;
  abort(reason?: unknown): void;
}

/** Default deadline of a request of the REST providers: 30 s. */
export const DEFAULT_REQUEST_TIMEOUT = 30_000;

/**
 * Longest deadline that timers support (2^31 - 1 ms, about 24.8 days);
 * longer ones would expire at once.
 */
export const MAX_REQUEST_TIMEOUT = 2_147_483_647;

/** Options of the REST providers of the client packages. */
export interface RestProviderOptions {
  /**
   * Deadline of each request in milliseconds, until its response body has
   * been read; `0` for none. Defaults to `DEFAULT_REQUEST_TIMEOUT` (30 s).
   */
  timeout?: number;
}

/** Reason of a request that was aborted because its deadline expired. */
export class RequestTimeoutError extends Error {
  /** The deadline that expired, in milliseconds. */
  readonly timeout: number;

  constructor(timeout: number) {
    super(`Request timed out after ${timeout} ms`);
    this.name = "RequestTimeoutError";
    this.timeout = timeout;
  }
}

/**
 * Returns the request deadline of the given provider options: the default if
 * none is set, else the value.
 * @param options Options of a REST provider
 * @returns Deadline in milliseconds, `0` for none
 * @throws {RangeError} If the timeout is not an integer from `0` to
 *   `MAX_REQUEST_TIMEOUT`
 */
export function resolveRequestTimeout(
  options: RestProviderOptions = {}
): number {
  const { timeout = DEFAULT_REQUEST_TIMEOUT } = options;
  if (
    !Number.isInteger(timeout) ||
    timeout < 0 ||
    timeout > MAX_REQUEST_TIMEOUT
  ) {
    throw new RangeError(
      `timeout must be an integer from 0 to ${MAX_REQUEST_TIMEOUT} (ms), got ${timeout}`
    );
  }
  return timeout;
}

/** Methods of a response that read its body (`bytes()` only in newer browsers). */
const BODY_METHODS = [
  "arrayBuffer",
  "blob",
  "bytes",
  "formData",
  "json",
  "text",
] as const;

/**
 * Makes the methods that read the body of a response, and of its clones,
 * reject with the timeout error once the deadline has expired. Browsers
 * ignore the abort reason there and reject with a plain `AbortError`.
 * @param response Response to change
 * @param getTimeoutError Returns the error once the deadline has expired
 * @returns The same response
 */
function withBodyTimeout(
  response: Response,
  getTimeoutError: () => RequestTimeoutError | undefined
): Response {
  const define = (name: string, value: unknown) =>
    Object.defineProperty(response, name, {
      value,
      configurable: true,
      writable: true,
    });
  // Typed for TypeScript 4.3's DOM, which lacks `bytes()`
  const methods = response as unknown as Record<
    string,
    (() => Promise<unknown>) | undefined
  >;
  BODY_METHODS.forEach((name) => {
    const read = methods[name];
    if (!read) return;
    define(name, async () => {
      try {
        return await read.call(response);
      } catch (error) {
        const aborted = (error as Error | undefined)?.name === "AbortError";
        throw (aborted && getTimeoutError()) || error;
      }
    });
  });
  const { clone } = response;
  define("clone", () => withBodyTimeout(clone.call(response), getTimeoutError));
  return response;
}

/**
 * Sends a request with `fetch` that is aborted with a `RequestTimeoutError`
 * once the deadline expires. A `signal` of the request still aborts it, with
 * its own reason.
 * @param input Resource to fetch
 * @param init Options of the request
 * @param timeout Deadline in milliseconds, `0` for none
 * @returns The response; its methods that read the body also reject with the
 *   `RequestTimeoutError` once the deadline has expired. Rejects with a
 *   `RangeError` for an invalid timeout (see `resolveRequestTimeout()`)
 */
export async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeout: number = DEFAULT_REQUEST_TIMEOUT
): Promise<Response> {
  resolveRequestTimeout({ timeout });
  // Typed for the DOM library of TypeScript 4.3, which the packages build
  // with: it lacks `URL` inputs, `abort(reason)` and `signal.reason`
  const request = input as RequestInfo;
  if (timeout === 0) {
    return fetch(request, init);
  }
  const controller = new AbortController() as AbortControllerWithReason;
  // As in `fetch`, a `signal` in `init` (even `null`) replaces the one of a
  // `Request`; read without `instanceof`, which misses other realms' requests
  const requestSignal =
    typeof input === "object" && "signal" in input ? input.signal : undefined;
  const signal = ("signal" in init ? init.signal : requestSignal) as
    | AbortSignalWithReason
    | null
    | undefined;
  // Kept here too, as browsers without abort reasons drop it from the signal
  let timeoutError: RequestTimeoutError | undefined;
  // Deliberately not cleared when the response arrives, so that the
  // deadline also covers reading the body; aborting afterwards is a no-op
  const timer = setTimeout(() => {
    signal?.removeEventListener("abort", followSignal);
    timeoutError = new RequestTimeoutError(timeout);
    controller.abort(timeoutError);
  }, timeout);
  // Don't keep Node processes (SSR, tests) alive for the deadline; the cast
  // is for Node's timer object (in browsers, timers are numbers)
  (timer as { unref?: () => void }).unref?.();
  function followSignal() {
    clearTimeout(timer);
    controller.abort(signal?.reason);
  }
  if (signal?.aborted) {
    followSignal();
  } else {
    signal?.addEventListener("abort", followSignal, { once: true });
  }
  return fetch(request, { ...init, signal: controller.signal }).then(
    (response) => withBodyTimeout(response, () => timeoutError),
    (error: unknown) => {
      // The request is over: release the timer and the caller's signal
      clearTimeout(timer);
      signal?.removeEventListener("abort", followSignal);
      // Fetch implementations that reject with a plain `AbortError`
      // instead of the abort reason still reject with the timeout error
      throw timeoutError ?? error;
    }
  );
}
