/**
 * Access to the files that workflow runs produce (their outputs), for the
 * elements that show outputs (e.g. `ecc-client-ga4gh-wes-run-output`).
 *
 * The app implements it: it decides how the URIs of outputs (e.g. `s3://`
 * or `drs://`) become URLs that the browser can fetch, and adds
 * credentials. Elements call it only for URIs whose scheme is on their
 * allow-list; they never fetch or link the URIs themselves.
 *
 * The allow-list doesn't check hosts, and output URIs come from the run:
 * an `https` URI can name an internal service. Implementations that fetch
 * or sign URIs on a server (a proxy, a presigning service) must accept only
 * the deployment's own storage and DRS hosts, and must not follow
 * redirects elsewhere.
 */
export interface WesOutputProvider {
  /**
   * Fetches the content of an output file, for a viewer (e.g. a table or a
   * sandboxed HTML frame). Responses that aren't `ok` are shown as errors.
   *
   * @param uri - URI of the output, as in the normalised outputs object.
   * @param init - Options of the request; `signal` aborts it when the
   *   element no longer needs the content.
   */
  fetchOutput(uri: string, init?: { signal?: AbortSignal }): Promise<Response>;

  /**
   * Returns an `http:` or `https:` URL that downloads an output file. The
   * response to that URL must make the browser save the file rather than
   * show it: `Content-Disposition: attachment` and
   * `X-Content-Type-Options: nosniff`, set by a proxy or by the storage
   * (e.g. the `response-content-disposition` parameter of a presigned S3
   * URL). Stored files can contain active content (HTML, SVG, PDF), which
   * would otherwise open unsandboxed on the origin of the storage.
   *
   * Elements also offer the URL as a download link to copy, which they
   * describe as opening in a browser without a login: return a URL that
   * carries its own authorisation (e.g. a presigned URL), not one that
   * needs the app's session, and a `DownloadLink` with `expiresAt` to say
   * how long it works. A plain string is a URL whose lifetime the provider
   * doesn't tell. Relative URLs are taken relative to the page.
   *
   * @param uri - URI of the output, as in the normalised outputs object.
   */
  getDownloadUrl(uri: string): Promise<string | DownloadLink>;

  /**
   * Whether the provider handles a URI that the run names without an IO
   * schema to vouch for it (optional). `ecc-client-ga4gh-wes-run` finds
   * URLs in the system logs of tasks (e.g. a file of the run on a route of
   * the service) and, without an IO schema, among the top-level values of
   * the run's outputs, and its `stdout` and `stderr` log URLs (to download
   * the whole log); it offers to view and download through this
   * provider only those it accepts and whose scheme is on the allow-list
   * (HTML and table files among the outputs are fetched when shown);
   * without this method it offers none. Accept only URIs that `fetchOutput()` and
   * `getDownloadUrl()` can serve with the deployment's credentials (e.g.
   * the service's own origin and path, and the run shown), as the logs
   * and outputs come from the run. Neither the scheme allow-list nor the
   * element checks hosts: implementations that resolve URIs server-side
   * (proxies, presigning services) must accept only the deployment's own
   * storage and DRS hosts and must not follow redirects elsewhere.
   *
   * @param uri - The URL as it appears in the logs or outputs.
   * @param context - Where the URL was found: `runId`, the ID of the run
   *   whose logs or outputs name it (e.g. to accept only that run's
   *   files).
   */
  accepts?(uri: string, context: { runId: string }): boolean;
}

/**
 * A download URL as `WesOutputProvider.getDownloadUrl()` may return it: the
 * URL, and when it stops working.
 */
export interface DownloadLink {
  /** The `http:` or `https:` URL that downloads the file */
  url: string;
  /**
   * When the URL stops working, if known: a `Date`, or a timestamp that
   * `Date` parses (e.g. RFC 3339, as in `2026-12-08T13:15:00Z`)
   */
  expiresAt?: Date | string;
}
