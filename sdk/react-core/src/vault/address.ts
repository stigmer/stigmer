/**
 * The address a vault connection is saved at, by the server's one rule
 * (`domain/vault/address.ts` in the server): a tool's address is its full
 * URL, with scheme and host lowercased, a default port dropped, one trailing
 * slash trimmed, query and fragment dropped; only an http or https URL
 * without credentials in it is one. A Git host's address is its bare host
 * name, lowercased, its default port dropped (`github.com`).
 *
 * The server normalizes every saved address itself. This mirror lives here,
 * below the React kit, because two layers match an address before anything
 * is saved: `ToolTokensProvider` refuses a host's key the server would
 * refuse, and the kit's setup matches a tool against the logins that fill
 * it. The kit's `vault/address.ts` builds its tool and Git-host rules on it.
 *
 * Pinned by the kit's `vault/__tests__/address.test.ts`.
 */

const DEFAULT_PORTS: Readonly<Record<string, string>> = {
  "http:": "80",
  "https:": "443",
};

/** A bare host: labels of letters, digits and hyphens, optionally with a port. */
const BARE_HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*(:[0-9]{1,5})?$/;

/**
 * Normalizes an address in either shape: a URL (`https://mcp.linear.app/mcp/`)
 * becomes a tool address, anything else a bare host. Returns `null` for input
 * the server would refuse (an unparseable URL, a scheme other than http or
 * https, credentials in the URL, a placeholder, a blank).
 */
export function normalizeAddress(input: string): string | null {
  const trimmed = input.trim();
  if (trimmed === "" || trimmed.includes("${")) return null;
  if (!trimmed.includes("://")) return normalizeHost(trimmed);
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username !== "" || url.password !== "") return null;
  const port = url.port !== "" && DEFAULT_PORTS[url.protocol] !== url.port ? `:${url.port}` : "";
  let path = url.pathname;
  if (path.endsWith("/")) path = path.slice(0, -1);
  return `${url.protocol}//${url.hostname.toLowerCase()}${port}${path}`;
}

/** A bare host name, lowercased, one trailing slash and the HTTPS port dropped; `null` when it is not one. */
function normalizeHost(input: string): string | null {
  const host = input.trim().toLowerCase().replace(/\/$/, "");
  return BARE_HOST.test(host) ? host.replace(/:443$/, "") : null;
}
