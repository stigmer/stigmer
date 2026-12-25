// Effective-value resolution with env > config > default precedence. These are
// the settings the backend client and read verbs depend on; centralizing the
// precedence keeps every call site consistent.
//
// All resolvers read the ACTIVE named backend (config.ts): local is the
// managed daemon (fixed endpoint, never requires auth), cloud entries carry
// a sign-in's token set, selfhost entries an endpoint and a sign-in or an
// api_key.

import { CliExitError, ExitCode, UsageError } from "../errors/index.js";
import { SERVER_PORT } from "../local/constants.js";
import type { ServerAddress } from "../runtime.js";
import { type Config, activeBackend } from "./config.js";

/** Stigmer Cloud's API, where a cloud entry with no endpoint of its own points. */
export const DEFAULT_CLOUD_ENDPOINT = "api.stigmer.ai:443";
const DEFAULT_LOCAL_ENDPOINT = "localhost:7234";

/** Well-known URL for the Stigmer Cloud web console. */
export const DEFAULT_CLOUD_CONSOLE_URL = "https://app.stigmer.ai";

/**
 * Resolve the server endpoint.
 *   STIGMER_SERVER_ADDRESS   (explicit override, any backend)
 *   > the active entry's endpoint (cloud falls back to api.stigmer.ai:443)
 *   > localhost:7234          (the local daemon)
 *
 * A selfhost entry without an endpoint is a loud configuration error —
 * `config backend add` requires one, so this only happens to hand-edited
 * files, and guessing an address for a self-hosted server helps nobody.
 */
export function resolveEndpoint(config: Config): string {
  return resolveServerAddress(config).address;
}

/**
 * The endpoint {@link resolveEndpoint} names, with where it came from: the
 * override's name, or the active backend's kind. The backend client records
 * it when made, so a failure names the address tried and the fix that fits
 * its source. `env` is the environment the override is read from; `stigmer
 * status` passes the one it was given, so its tests need no process state.
 */
export function resolveServerAddress(config: Config, env: NodeJS.ProcessEnv = process.env): ServerAddress {
  const override = env.STIGMER_SERVER_ADDRESS;
  if (override !== undefined && override !== "") {
    return { address: override, source: "environment" };
  }
  const { name, entry } = activeBackend(config);
  if (entry === undefined) {
    return { address: DEFAULT_LOCAL_ENDPOINT, source: "local" };
  }
  if (entry.endpoint !== undefined && entry.endpoint !== "") {
    return { address: entry.endpoint, source: entry.type };
  }
  if (entry.type === "cloud") {
    return { address: DEFAULT_CLOUD_ENDPOINT, source: "cloud" };
  }
  throw new CliExitError(
    `backend "${name}" has no endpoint configured`,
    ExitCode.Usage,
    [
      `Re-add it with one:`,
      `  stigmer config backend add ${name} --endpoint <host:port>`,
    ],
  );
}

/**
 * Resolve the auth token.
 *   STIGMER_API_KEY   (env, also where the --api-key global is bridged)
 *   > the active entry's credential (its sign-in's token; else a selfhost api_key)
 *   > ""              (unauthenticated)
 */
export function resolveToken(config: Config): string {
  const env = process.env.STIGMER_API_KEY;
  if (env !== undefined && env !== "") {
    return env;
  }
  const { entry } = activeBackend(config);
  if (entry === undefined) {
    return "";
  }
  if (entry.token !== undefined && entry.token !== "") return entry.token;
  return (entry.type === "selfhost" ? entry.api_key : undefined) ?? "";
}

/**
 * Resolve the active organization.
 *   --org flag override > STIGMER_ORG env > context.org
 *   > the active entry's org_id (`config set backend.cloud.org_id`)
 */
export function resolveOrganization(config: Config, flagOrg?: string): string {
  if (flagOrg !== undefined && flagOrg !== "") {
    return flagOrg;
  }
  const env = process.env.STIGMER_ORG;
  if (env !== undefined && env !== "") {
    return env;
  }
  const context = resolveContextOrganization(config);
  if (context !== "") {
    return context;
  }
  // Nothing names one: the CLI never invents an organization. A server that
  // holds one fills it into every request that names none (its
  // getServerInfo answers single_org); a server that holds several refuses
  // the request, and the commands that need one say so first.
  return "";
}

/**
 * Resolve the web console URL:
 *   1. `STIGMER_CONSOLE_URL` (explicit override)
 *   2. `STIGMER_SERVER_ADDRESS` naming Stigmer Cloud's API or the local daemon
 *      (the console is known for those two; any other server is refused —
 *      the CLI cannot guess its console address)
 *   3. local daemon → `http://localhost:{SERVER_PORT}` — the server's own
 *      unified port serves the console (one origin for UI and
 *      API)
 *   4. selfhost → the entry's endpoint on the same one-origin rule
 *      (https for :443, http otherwise)
 *   5. cloud → {@link DEFAULT_CLOUD_CONSOLE_URL}
 *
 * The console origin is also the app origin that serves the hosted chat
 * page (`/chat/<share id>`) and the embed loader (`/embed.js`), so
 * chat-link builders use this same resolver — both routes live in the
 * same static export the server serves.
 */
export function resolveConsoleURL(
  config: Config,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const override = env.STIGMER_CONSOLE_URL;
  if (override !== undefined && override !== "") return override;
  const serverOverride = env.STIGMER_SERVER_ADDRESS;
  if (serverOverride !== undefined && serverOverride !== "") {
    if (serverOverride === DEFAULT_CLOUD_ENDPOINT) return DEFAULT_CLOUD_CONSOLE_URL;
    if (serverOverride === DEFAULT_LOCAL_ENDPOINT) return `http://localhost:${SERVER_PORT}`;
    throw new UsageError(
      "the CLI does not know this server's console address\n\n" +
        "Set STIGMER_CONSOLE_URL to it (for example https://console.example.com) and run this again.",
    );
  }
  const { entry } = activeBackend(config);
  if (entry === undefined) return `http://localhost:${SERVER_PORT}`;
  if (entry.type === "selfhost") {
    const endpoint = entry.endpoint ?? "";
    const scheme = endpoint.endsWith(":443") ? "https" : "http";
    return `${scheme}://${endpoint.replace(/:443$/, "")}`;
  }
  return DEFAULT_CLOUD_CONSOLE_URL;
}

/**
 * The console's address when the CLI knows it for certain, or `undefined`:
 * the `STIGMER_CONSOLE_URL` override; Stigmer Cloud's console when
 * `STIGMER_SERVER_ADDRESS` names Stigmer Cloud's API; the local daemon's
 * console when it names `localhost:7234`; or Stigmer Cloud's own console for
 * a `cloud` entry that talks to Stigmer Cloud's own API. Where a person is
 * sent to a page, a guess must not stand in for it: a hosted deployment
 * registered by its API address (an address entry, or a `cloud` entry given
 * another endpoint) can serve its console from another origin, so the rule
 * {@link resolveConsoleURL} applies there would name the wrong host.
 */
export function knownConsoleURL(
  config: Config,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const override = env.STIGMER_CONSOLE_URL;
  if (override !== undefined && override !== "") return override;
  const serverOverride = env.STIGMER_SERVER_ADDRESS;
  if (serverOverride !== undefined && serverOverride !== "") {
    if (serverOverride === DEFAULT_CLOUD_ENDPOINT) return DEFAULT_CLOUD_CONSOLE_URL;
    if (serverOverride === DEFAULT_LOCAL_ENDPOINT) return `http://localhost:${SERVER_PORT}`;
    return undefined;
  }
  const { entry } = activeBackend(config);
  if (entry?.type !== "cloud") return undefined;
  const endpoint = entry.endpoint ?? "";
  return endpoint === "" || endpoint === DEFAULT_CLOUD_ENDPOINT ? DEFAULT_CLOUD_CONSOLE_URL : undefined;
}

/**
 * The configured organization, with the active entry's org_id fallback.
 * Reports only what is explicitly set (no implicit local default) so
 * config/context display can faithfully show "(not set)".
 */
export function resolveContextOrganization(config: Config): string {
  if (
    config.context?.org !== undefined &&
    config.context.org !== ""
  ) {
    return config.context.org;
  }
  return activeBackend(config).entry?.org_id ?? "";
}

/**
 * Fail fast with a clear "please log in" error when a CLOUD command has no
 * usable credential. The local daemon never requires auth. Selfhost
 * backends are deliberately not gated client-side: an unauthenticated
 * self-host (no issuer configured) is a legitimate posture, and an
 * authenticated one answers UNAUTHENTICATED with a clear message — the
 * server owns that decision. A credential is any of: the STIGMER_API_KEY
 * env (or bridged --api-key), a persisted access token, or a refresh token
 * (which the token provider can exchange for a fresh access token).
 */
export function ensureAuthenticated(config: Config): void {
  const { entry } = activeBackend(config);
  if (entry?.type !== "cloud") return;
  if (process.env.STIGMER_API_KEY) return;
  if (entry.token || entry.refresh_token) return;
  throw new CliExitError("Not authenticated", ExitCode.Auth, [
    "Please sign in:",
    "  stigmer auth login",
  ]);
}

/** How output names the context organization: the slug `set` stored with its id, else the value as configured. */
export function contextOrganizationLabel(config: Config): string {
  const org = resolveContextOrganization(config);
  const slug = config.context?.org_slug ?? "";
  return org === "" || slug === "" ? org : slug;
}

/** The context organization's id, shown beside its label; "" when the label already is the configured value. */
export function contextOrganizationId(config: Config): string {
  const org = resolveContextOrganization(config);
  return contextOrganizationLabel(config) === org ? "" : org;
}
