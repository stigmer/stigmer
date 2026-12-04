/**
 * Login-refusal classification for HTTP MCP endpoints.
 *
 * When an HTTP MCP endpoint requires OAuth (per the MCP Authorization spec /
 * RFC 9728), an unauthenticated or statically-tokened request is answered with
 * `401` and a `WWW-Authenticate: Bearer ...` header pointing at OAuth protected
 * resource metadata. The MCP client SDK surfaces this only as an opaque
 * aggregate error ("unhandled errors in a TaskGroup"), which tells the user
 * nothing.
 *
 * This module turns that opaque failure into a precise, actionable signal: it
 * re-probes the endpoint once (only on the failure path, so the happy path pays
 * nothing). An OAuth challenge returns an {@link OAuthRequiredError} whose
 * message tells the user to connect via OAuth instead of a manual token; any
 * other 401 (a static key or token the server refused) returns a {@link
 * LoginRefusedError}. Both are a refused login, which a tools listing types
 * for its callers (activities/list-plugin-tools.ts), so a client tells a
 * refused login from an unreachable server without reading a sentence
 * (stigmer/stigmer#3571). Only a 401 counts: a 403 is often a block in front
 * of the server (a WAF, an egress rule), and signing in again would not fix
 * it.
 *
 * The rule and the request have one home, `@stigmer/outbound/mcp-oauth`,
 * shared with the control plane (which asks the same question of a URL-only
 * server at save time, so the Sign in button exists before the first run)
 * and the catalogue audit. The request is the complete `initialize`
 * (protocol version, capabilities, client info): several hosted servers
 * validate the request before they check authentication and answer a bare
 * one with HTTP 200 and a JSON-RPC error, so the bare request this module
 * once sent never reached their 401 (stigmer #1188). What stays here is the
 * runner's own: its deadline, its name in the handshake, and the sentence
 * the user reads.
 */
import { probeEndpointAuth } from "@stigmer/outbound/mcp-oauth";

export { isOAuthChallenge, parseResourceMetadataUrl } from "@stigmer/outbound/mcp-oauth";

/** The failure path can afford a patient probe; a save cannot, and uses its own. */
const OAUTH_PROBE_TIMEOUT_MS = 10_000;

/** How the runner names itself in the handshake's `clientInfo`. */
const PROBE_CLIENT_NAME = "stigmer-runner";

/**
 * Raised when an HTTP MCP endpoint answers with an OAuth authentication
 * challenge. The message is self-contained and user-facing: it survives the
 * Temporal boundary and is shown by the connect error wrappers verbatim.
 * Its name is read by turns (shared/stop-kind.ts) and, as the failure type
 * a runner before stigmer/stigmer#3571 sent, by the server's tool listing.
 */
export class OAuthRequiredError extends Error {
  constructor(
    public readonly serverSlug: string,
    public readonly resourceMetadataUrl?: string,
  ) {
    super(
      `MCP server '${serverSlug}' requires OAuth: its endpoint returned an ` +
        `authentication challenge (HTTP 401). A manually-entered API token will ` +
        `not work here — connect it with the OAuth "Sign in" flow instead.`,
    );
    this.name = "OAuthRequiredError";
  }
}

/**
 * Raised when a login was refused: an HTTP MCP endpoint answered the key or
 * token it was sent with a 401 that is not an OAuth challenge, or the
 * person's sign-in expired and could not be renewed. The constructor takes
 * the finished, self-contained sentence, so each source words its own cause.
 */
export class LoginRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LoginRefusedError";
  }
}

/** The sentence of an endpoint that refused the login or key it was sent. */
export function endpointRefusedLoginMessage(serverSlug: string): string {
  return (
    `MCP server '${serverSlug}' refused its login: its endpoint answered HTTP 401, ` +
    `so the key or token it was sent is missing, wrong or expired. Sign in again, ` +
    `or save a valid key, then list the tools again.`
  );
}

/**
 * Probe an HTTP MCP endpoint once to decide whether its failure is a refused
 * login. Returns an {@link OAuthRequiredError} for an OAuth challenge, a
 * {@link LoginRefusedError} for any other 401, or `null` when the endpoint
 * did not refuse a login (so the caller rethrows the original error).
 *
 * Never throws: any probe/network failure returns `null` so this classification
 * step can never mask or replace the original discovery error.
 */
export async function detectLoginRefusal(
  url: string,
  headers: Record<string, string> | undefined,
  slug: string,
): Promise<OAuthRequiredError | LoginRefusedError | null> {
  const outcome = await probeEndpointAuth(url, headers, {
    fetchImpl: fetch,
    timeoutMs: OAUTH_PROBE_TIMEOUT_MS,
    clientName: PROBE_CLIENT_NAME,
  });
  switch (outcome.kind) {
    case "oauth":
      return new OAuthRequiredError(slug, outcome.resourceMetadataUrl);
    case "challenge-not-oauth":
      return new LoginRefusedError(endpointRefusedLoginMessage(slug));
    case "accepted":
    case "http-other":
    case "unreachable":
      return null;
    /* v8 ignore next -- @preserve: the exhaustiveness guard over a closed union; no value reaches it */
    default: {
      const exhaustive: never = outcome;
      throw new Error(`unhandled probe outcome ${String(exhaustive)}`);
    }
  }
}
