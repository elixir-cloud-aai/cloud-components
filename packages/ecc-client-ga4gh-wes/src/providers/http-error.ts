/**
 * An HTTP response that wasn't `ok`, with its status, e.g. from
 * `WesProvider.getLog()`. Elements tell missing resources (404) from other
 * failures by `status`, so providers of their own should throw errors with
 * a numeric `status` too: this class, or any error with that property.
 */
export class HttpError extends Error {
  /** The HTTP status code of the response */
  readonly status: number;

  /**
   * @param status - The HTTP status code of the response.
   * @param message - The message, e.g. `HTTP 404: Not Found`.
   */
  constructor(status: number, message: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
  }

  /** The error of a response that isn't `ok`: `HTTP <status>[: <text>]`. */
  static fromResponse(response: Response): HttpError {
    return new HttpError(
      response.status,
      `HTTP ${response.status}${
        response.statusText ? `: ${response.statusText}` : ""
      }`
    );
  }
}

/** The HTTP status of an error, if it has one (see `HttpError`). */
export function statusOf(error: unknown): number | undefined {
  const status =
    typeof error === "object" && error !== null
      ? (error as { status?: unknown }).status
      : undefined;
  return typeof status === "number" ? status : undefined;
}
