/**
 * Server configuration — stage 1 of the composition root
 * (config → storage → temporal → controllers → routes → listen).
 *
 * Covers ONLY the env contract the server consumes: a config entry lands
 * with the code that reads it, never before.
 *
 * Env semantics are lenient: a missing OR malformed value falls back to the
 * default, silently, and an empty string is absent. That leniency is
 * contract — a stricter loader would turn working `stigmer up` setups into
 * boot failures.
 *
 * One deliberate exception to the leniency: the operator identity
 * (STIGMER_OPERATOR_EMAIL/NAME) is boot-fatal on certain misconfiguration
 * (loadOperatorIdentity) — silently stamping a typo'd identity on every
 * audit record is worse than refusing to boot.
 */
import os from "node:os";
import path from "node:path";

import { isReleaseVersion } from "@stigmer/plugin-package/client";
import {
  loadTemporalConnectionConfig,
  TEMPORAL_CONNECTION_ENV_NAMES,
} from "@stigmer/temporal-codecs";
import type { TemporalConnectionConfig } from "@stigmer/temporal-codecs";

import {
  isModelProvider,
  MODEL_PROVIDERS,
  type ModelProvider,
} from "../modelcatalog/provider-need.js";

import { DEFAULT_FILE_MAX_BYTES } from "../domain/file/constants.js";
import {
  DEFAULT_POOL_CHECKOUT_TIMEOUT_MS,
  DEFAULT_POOL_MAX,
} from "../store/postgres/pool.js";
import { DEFAULT_ROUTINE_FIRES_PER_HOUR } from "../domain/routine/fire-rate.js";
import {
  loginProviderSettingNames,
  loginProviderSettings,
} from "../domain/vault/login-providers.js";
import type { LoginProviderSettings } from "../domain/vault/login-providers.js";
import {
  SANDBOX_CLEARED_RUNNER_ENV,
  SANDBOX_DRIVER_OWNED_RUNNER_ENV,
  SANDBOX_DRIVERS_WITHOUT_RUNNER_IMAGE,
  SANDBOX_IMAGE_DRIVER_OWNED_RUNNER_ENV,
} from "../sandbox/provisioner.js";
import { RUNNER_SECRET_NAMES } from "../sandbox/runner-secret-names.js";
import { DEFAULT_SANDBOX_WAIT_SECONDS } from "../temporal/agentexecution/sandbox-wait.js";

export interface ServerConfig {
  /** Unified transport port: gRPC, gRPC-Web, Connect, and the REST lanes. */
  readonly grpcPort: number;
  /** Log level threshold: debug | info | warn | error (default info). */
  readonly logLevel: string;
  /** Deployment environment; "local" selects human-readable log output. */
  readonly env: string;
  /** Origin the model-registry background refresh fetches from. */
  readonly modelRegistryUpstream: string;
  /** The refresh is on unless STIGMER_MODEL_REGISTRY_REFRESH=off. */
  readonly modelRegistryRefreshEnabled: boolean;
  /**
   * Where the process announces the ports its listeners bound, once it is
   * listening (STIGMER_READY_LINE). Only the word "stdout" turns it on;
   * otherwise the process writes nothing to stdout. The line and why it
   * exists: boot/ready-line.ts.
   */
  readonly readyLine: "stdout" | undefined;
  /** SQLite database file (DB_PATH; default ~/.stigmer/stigmer.db). */
  readonly dbPath: string;
  /**
   * Postgres connection URL (DATABASE_URL). PRECEDENCE: when set
   * (non-empty), the Postgres driver is selected and dbPath is ignored —
   * DB_PATH always has a value (it defaults), so "Postgres wins" is the
   * only order under which DATABASE_URL can select anything. "" = sqlite,
   * the laptop-tier default; there is no half-configured state to
   * validate (the URL's reachability is proven by the boot connect, which
   * fails loudly).
   */
  readonly databaseUrl: string;
  /**
   * The most connections the store's Postgres pool holds
   * (DATABASE_POOL_MAX, default 20); a value below 1 keeps the default.
   * Every replica holds its own pool, so replicas times this, plus every
   * other pool on the database, must fit its `max_connections`. Ignored on
   * SQLite (store/postgres/pool.ts).
   */
  readonly databasePoolMax: number;
  /**
   * How long a request waits for a pooled Postgres connection, free or
   * new, before it is answered Unavailable instead of hanging
   * (DATABASE_POOL_CHECKOUT_TIMEOUT_MS, default 10000); a value below 1
   * keeps the default. It never bounds how long a connection is held.
   * Ignored on SQLite (store/postgres/pool.ts).
   */
  readonly databasePoolCheckoutTimeoutMs: number;
  /**
   * Operator identity for audit stamping (stigmer/stigmer#400). Empty email
   * keeps the "system" placeholder; the runner demotes that to anonymous.
   */
  readonly operatorEmail: string;
  readonly operatorName: string;
  /**
   * Temporal coordinates this server runs against. The Temporal workers
   * read the same fields; connection failure is NON-fatal (the server
   * serves with the engine unavailable and the TemporalManager's health
   * monitor keeps retrying). The address runners are told to
   * dial is a separate fact: runnerBootstrapTemporalAddress below.
   */
  readonly temporalHostPort: string;
  readonly temporalNamespace: string;
  /**
   * How both Temporal connections authenticate to that frontend: TLS,
   * mutual TLS or an API key, read from the `STIGMER_TEMPORAL_*` settings
   * by `@stigmer/temporal-codecs`' `loadTemporalConnectionConfig` (its
   * header lists them and says why they are not Temporal's own names).
   * `{}` is today's plaintext connection. A contradictory or unreadable
   * setting fails the boot, like OIDC's half configuration.
   */
  readonly temporalConnection: TemporalConnectionConfig;
  /**
   * The Temporal address getRunnerBootstrapConfig publishes to runners
   * that discover their coordinates from this server instead of being
   * given them (STIGMER_RUNNER_BOOTSTRAP_TEMPORAL_ADDRESS; stigmer#1357).
   * Defaults to TEMPORAL_HOST_PORT — right whenever those runners share
   * this server's network (a laptop, the compose stack, the Kubernetes
   * operator's shared runner). Set
   * it when they do not: a server in a cluster that dials Temporal by its
   * internal service name, and a desktop runner that must dial the
   * frontend's external ingress. The namespace is not split; one
   * namespace is served on every ingress. Sandboxes reach Temporal only
   * through this server (transport/temporal-worker-door), never by this.
   */
  readonly runnerBootstrapTemporalAddress: string;
  /**
   * The MCP bridge getRunnerBootstrapConfig publishes to the same
   * runners (STIGMER_RUNNER_BOOTSTRAP_MCP_BRIDGE_ENDPOINT; stigmer#1374):
   * the base URL their built-in Stigmer tools (memory, channels,
   * conversations) connect to over HTTP instead of a local
   * `stigmer mcp-server` child. Empty, the default, publishes none, and
   * those runners keep the local child, which is right wherever they run
   * beside a `stigmer` install. Set it where they do not: a hosted server
   * whose runners are desktop apps. A runner's own
   * STIGMER_MCP_BRIDGE_ENDPOINT wins over it, and sandboxes are handed
   * their bridge by the provisioner, never by this. A value that is not
   * an https URL (http on loopback) fails the boot: the runner sends each
   * turn's credential to it.
   */
  readonly runnerBootstrapMcpBridgeEndpoint: string;
  /**
   * Artifact blob storage (attachments + execution outputs). "local" is
   * the OSS default; "s3" selects an S3-compatible bucket with the S3_*
   * settings below.
   */
  readonly artifactStorageType: string;
  /** The artifact root — shared with the runner's LOCAL_ARTIFACT_PATH (#285). */
  readonly artifactLocalBasePath: string;
  /**
   * Base URL for local artifact download URLs (ARTIFACT_LOCAL_SERVE_URL);
   * no trailing path segment (the storage key carries the full path).
   * "" = unset: the URL follows the port the artifact file server actually
   * bound (boot/artifact-lane.ts), so an ephemeral lane mints URLs that
   * reach it.
   */
  readonly artifactLocalServeUrl: string;
  /**
   * The artifact file server's own port (ARTIFACT_HTTP_PORT). Undefined =
   * unset: the lane follows the unified port, +1, or ephemeral when that
   * port is 0 — the rule lives in boot/artifact-lane.ts, because only the
   * composition knows the port the unified listener binds. Only bound when
   * artifact storage is local, and a lane that cannot bind fails the boot.
   */
  readonly artifactHttpPort: number | undefined;
  /**
   * The artifact file server's bind host (ARTIFACT_HTTP_HOST;
   * shipped with the Docker image). Defaults to 127.0.0.1 for every
   * bare-metal install: download URLs are minted for the local machine. Containers
   * set 0.0.0.0 (the official image does, with its rationale) because a
   * loopback bind is unreachable through the container boundary even
   * with the port published.
   */
  readonly artifactHttpHost: string;
  /**
   * The unified port's bind host (GRPC_HOST), or undefined to follow the
   * sign-in posture: every interface when callers are signed in, loopback
   * when they are not, because a server without sign-in treats every
   * tokenless request as its operator (boot/listen-host.ts). Containers set
   * 0.0.0.0 (the official images do), since a loopback bind is unreachable
   * through the container boundary.
   */
  readonly grpcHost: string | undefined;
  /**
   * The bucket's settings (any S3-compatible store; validated when either
   * storage type is "s3"). S3_ENDPOINT empty means AWS S3 itself.
   */
  readonly s3Bucket: string;
  readonly s3Endpoint: string;
  readonly s3AccessKeyId: string;
  readonly s3SecretAccessKey: string;
  readonly s3Region: string;
  /**
   * S3_RUNNER_ENDPOINT: the address runners dial the store at, when it is
   * not S3_ENDPOINT (a local cluster whose sandboxes reach a store on the
   * host's loopback by another name). Links a runner downloads or uploads
   * through are signed for it; "" signs every link for S3_ENDPOINT.
   */
  readonly s3RunnerEndpoint: string;
  /**
   * Stigmer's own login apps switched on (domain/vault/login-providers.ts):
   * each catalog entry's STIGMER_<KEY>_CLIENT_ID and
   * STIGMER_<KEY>_CLIENT_SECRET. GitHub's pair defaults to the bundled
   * "Stigmer Local" OAuth App, and an empty value is treated as unset (the
   * lenient loader), so no configuration can blank it on OSS.
   */
  readonly loginProviders: LoginProviderSettings;
  /**
   * The OAuth callback URL every sign-in returns to (the vault's sign-in
   * and Connect links)
   * (STIGMER_OAUTH_REDIRECT_URI). Unset, a
   * server that serves the web console on its unified port derives the
   * console's own callback page on the origin browsers reach it on:
   * SKILL_TRANSFER_BASE_URL when set (the address a team install was told
   * its clients use, stigmer#1200), else `http://localhost:<port>`
   * (boot/oauth-redirect-uri.ts), so neither a team install nor a local one
   * has to be told. Unset on a server that serves no
   * console is a WARN at wiring time, not a boot failure — a sign-in that
   * returns to the console (and a Connect link) refuses with a
   * FailedPrecondition naming the variable (the pinned copy), and the
   * desktop's loopback sign-in works without it.
   */
  readonly oauthRedirectUri: string;
  /**
   * Skill artifact storage root (STORAGE_PATH; default
   * ~/.stigmer/storage). Artifacts live at {storagePath}/skills/ and upload
   * staging at {storagePath}/skills/staging/,
   * the prefix the domain names (domain/skill/constants.ts).
   */
  readonly storagePath: string;
  /**
   * Skill artifact storage backend (SKILL_ARTIFACT_STORAGE_TYPE) — the
   * per-domain opt-in, deliberately SEPARATE from
   * ARTIFACT_STORAGE_TYPE: skill artifacts stay on the local storagePath
   * root regardless of the
   * generic artifact store's backend, until a deployment opts skill in
   * here explicitly. "" or "local" is today's local arm; "s3" shares the
   * artifact store's S3_* settings; any other name selects a
   * composition-registered driver.
   */
  readonly skillArtifactStorageType: string;
  /**
   * Externally-reachable base of the skill artifact transfer lane's
   * capability URLs (#675; SKILL_TRANSFER_BASE_URL), set when the server
   * is reached through a tunnel or reverse proxy (the
   * ARTIFACT_LOCAL_SERVE_URL idiom). "" = unset: the
   * base is the server's own port on localhost, read from the port the
   * unified listener actually binds (boot/skill-transfer-origin.ts), so a
   * server on an ephemeral port mints URLs that reach it (stigmer#1386).
   * It is the unified port's public origin, so the served console's MCP
   * OAuth callback derives on it too (boot/oauth-redirect-uri.ts).
   */
  readonly skillTransferBaseUrl: string;
  /**
   * Web console asset directory override (STIGMER_CONSOLE_DIR). Empty —
   * the default — discovers the export as a `console/` sibling of the
   * running bundle (slim artifacts ship it there; dev dist trees have
   * none, so dev/test servers boot without the console lane). The
   * override serves a local `client-apps/web/out` build in development
   * and pins fixture exports in tests.
   */
  readonly consoleDir: string;
  /**
   * The OIDC issuer URL (STIGMER_OIDC_ISSUER) — THE auth-enabled switch
   * non-empty registers the OSS
   * identity verifiers (API tokens + OIDC) on the chassis and turns on
   * the require-authentication posture (absent token → UNAUTHENTICATED
   * except is_public methods). Empty — the default — is the trusted-local
   * single-operator state, where no request carries a credential. Any OIDC issuer works here: sign-in is configuration, not
   * code.
   */
  readonly oidcIssuer: string;
  /**
   * The audience OIDC access tokens must carry (STIGMER_OIDC_AUDIENCE).
   * Required whenever the issuer is set — a verifier that skipped
   * audience validation would accept any token the issuer ever minted
   * for any other service (the confused-deputy failure). Half-configured
   * OIDC is boot-fatal, the S3/operator-identity loud-fail precedent.
   */
  readonly oidcAudience: string;
  /**
   * Where this server fetches its issuer's discovery document from
   * (STIGMER_OIDC_DISCOVERY_URL), when that is not the issuer's public
   * name: a sign-in server beside Stigmer in one cluster answers browsers at
   * the public name and this process at an in-cluster address. The document
   * must still name STIGMER_OIDC_ISSUER as its issuer
   * (identity/oidc-discovery.ts). An http address is accepted anywhere: it
   * is an address inside the operator's own network, the one hop the
   * operator controls. Empty, the default, fetches from the issuer.
   * Boot-fatal when it is not a URL or is set without the issuer.
   */
  readonly oidcDiscoveryUrl: string;
  /**
   * The OAuth client the served web console signs in with
   * (STIGMER_OIDC_CONSOLE_CLIENT_ID):
   * a PUBLIC client the operator registers at the issuer for the browser's
   * Authorization Code + PKCE flow — a public identifier, never a secret.
   * Deliberately lenient beside the two boot-fatal OIDC fields: a
   * self-host that set the issuer before this knob existed, and uses the
   * CLI and SDKs with API keys, must keep booting on upgrade. Empty means
   * the console cannot sign in; the composition root WARNs and the served
   * console says so itself. Named for the console on purpose — a
   * desktop or CLI sign-in is a different client type (loopback/native)
   * and reads its own, below.
   */
  readonly oidcConsoleClientId: string;
  /**
   * The OAuth client an app installed on a person's computer signs in with
   * (STIGMER_OIDC_NATIVE_CLIENT_ID): a PUBLIC native client the operator
   * registers at the issuer for the Authorization Code + PKCE flow, with
   * `stigmer://auth/callback` and the loopback callbacks as its redirects
   * (RFC 8252) — an identifier, never a secret. `getServerInfo` announces
   * it, with the issuer and audience, as `native_sign_in`, which is how the
   * desktop app learns where to sign in. Separate from the console's
   * client on purpose: that one is registered for a browser origin's
   * redirect. Lenient like the console's: empty means no app can sign in
   * here, and the composition root WARNs; set without the issuer, it has
   * nothing to describe, and the composition root WARNs that it is unused.
   */
  readonly oidcNativeClientId: string;
  /**
   * The shared runner's API key (STIGMER_RUNNER_API_KEY): an `stk_` key the
   * operator generated and also hands the runner as STIGMER_TOKEN. On a
   * server that holds one organization with sign-in on, boot stores it as
   * the `runner` service account's key (boot/runner-key.ts), so the runner
   * starts signed in. Empty, the default, stores nothing. Boot-fatal when it
   * is not an `stk_` key; a server holding several organizations refuses it
   * at start, and one with sign-in off ignores it with a log line.
   */
  readonly runnerApiKey: string;
  /**
   * Where a person stuck on this server asks for help (STIGMER_HELP_URL):
   * the operator's support desk, team chat or community, as an absolute
   * https:, http: or mailto: address. `getServerInfo` announces it, with
   * {@link helpLabel}, as `help`, and every console and the command line
   * show it. Lenient (boot/help-link.ts): empty announces nothing; a value
   * that is not such an address is dropped with a WARN, never served.
   */
  readonly helpUrl: string;
  /**
   * The help link's words (STIGMER_HELP_LABEL), at most 40 characters;
   * empty says "Get help". Unused, with a WARN, without STIGMER_HELP_URL.
   */
  readonly helpLabel: string;
  /**
   * The sign-in addresses of the people who run this server
   * (STIGMER_INTERNAL_ACCOUNTS): comma-separated, each exact
   * (`sam@example.com`) or with one `*` (`*@example.com`). The onboarding
   * count leaves out the organizations they made. Lenient
   * (boot/internal-accounts.ts): empty lists nobody; a bad entry is dropped
   * with a WARN.
   */
  readonly internalAccounts: string;
  /**
   * Sandbox provisioner driver (SANDBOX_PROVISIONER_TYPE). ""
   * — the default — is the external-runner posture: no provisioner is
   * constructed and an operator-managed runner polls the queues (today's
   * behavior, named). "local-process" / "docker" / "agent-sandbox" /
   * "substrate" select the built-in isolation tiers (weakest to strongest); any other name
   * selects a composition-registered driver, and an unknown name is a
   * boot throw. Routing coherence (a selected driver requires at least
   * one per-queue routing mode) is validated in compose.ts where the
   * temporal configs live — one definition, oss#397's discipline.
   */
  readonly sandboxProvisionerType: string;
  /**
   * The operator's acknowledgement that an install serving more than one
   * organization runs every agent on one shared runner, with no sandbox
   * driver (STIGMER_SHARED_RUNNER_ACROSS_ORGANIZATIONS=accepted). A shared
   * runner is one trust domain: every agent it runs shares its user, its
   * workspace root and its reach to Temporal, so such an install refuses to
   * boot without it (compose.ts `sharedRunnerRefusal`). Any value other
   * than `accepted` fails the boot, so a typo never boots unsafe.
   */
  readonly sharedRunnerAcrossOrganizations: boolean;
  /**
   * The server endpoint as reachable FROM INSIDE a provisioned sandbox
   * (STIGMER_SANDBOX_BACKEND_ENDPOINT) — a container cannot use this
   * process's localhost. Required (boot-fatal in compose.ts) when a
   * container-based provisioner is selected; ignored on the default arm.
   */
  readonly sandboxBackendEndpoint: string;
  /**
   * The server's public address as a remote MCP server reaches it
   * (STIGMER_SANDBOX_MCP_PUBLIC_ENDPOINT), handed to every provisioned
   * sandbox's runner as STIGMER_MCP_PUBLIC_ENDPOINT
   * (sandbox/provisioner.ts, SandboxDriverConfig.mcpPublicEndpoint).
   * Optional: empty hands nothing, and remote servers that template
   * STIGMER_SERVER_ADDRESS get no address.
   */
  readonly sandboxMcpPublicEndpoint: string;
  /**
   * The runner image container-based provisioners launch, as the operator
   * named it (STIGMER_SANDBOX_RUNNER_IMAGE). Empty means the composition's
   * release default: composeServer hands the drivers
   * defaultSandboxRunnerImage of the version it states.
   */
  readonly sandboxRunnerImage: string;
  /**
   * The runner executable the local-process driver spawns
   * (STIGMER_SANDBOX_RUNNER_COMMAND). The default is the npm-distributed
   * `stigmer-runner` binary on PATH.
   */
  readonly sandboxRunnerCommand: string;
  /**
   * The namespace the agent-sandbox driver provisions into
   * (STIGMER_SANDBOX_K8S_NAMESPACE) — one shared namespace, never
   * per-sandbox namespaces (the cloud provisioner's verified posture).
   */
  readonly sandboxKubernetesNamespace: string;
  /**
   * The runner's own settings every provisioned sandbox receives
   * (STIGMER_SANDBOX_RUNNER_ENV: a comma-separated list of variable names,
   * each value read from this server's environment at boot). For values
   * that are not secret, such as a model gateway's address
   * (ANTHROPIC_BASE_URL). Every driver delivers them the way it delivers
   * its other plain settings (sandbox/provisioner.ts,
   * SandboxDriverConfig.runnerEnv).
   */
  readonly sandboxRunnerEnv: Readonly<Record<string, string>>;
  /**
   * The runner's secrets every provisioned sandbox receives
   * (STIGMER_SANDBOX_RUNNER_SECRETS, the same list form), such as the
   * direct-mode model keys an open-source runner authenticates with: a runner outside the cloud has no proxy to hold them for it
   * (the runner's config.ts, "Direct mode"). Every driver delivers them
   * through the channel it uses for the runner's token, never a plain
   * manifest value or argv.
   */
  readonly sandboxRunnerSecretEnv: Readonly<Record<string, string>>;
  /**
   * How long a turn may wait for a sandbox with room before it ends with a
   * plain message (STIGMER_SANDBOX_WAIT_SECONDS; default 900, 15 minutes;
   * `0` = not at all). A driver whose fleet can be full (`substrate`) says
   * "no room", and the turn asks again until room comes or this runs out
   * (temporal/agentexecution/sandbox-wait.ts). It says how long a person
   * waits, never how many sandboxes run. A value that is not a
   * non-negative whole number fails the boot.
   */
  readonly sandboxWaitSeconds: number;
  /**
   * The shared-runner key (STIGMER_SHARED_RUNNER_KEY; empty when unset).
   * Set, it turns shared runners on: under per-session routing, a turn of a
   * conversation without a computer goes to the runner queue a shared
   * runner polls, not to a sandbox (domain/run/placement.ts), and a runner
   * presenting this key as its token is admitted to the server's Temporal
   * worker lane for that queue and nothing else
   * (transport/temporal-worker-door/shared-runner-key.ts). Unset, every turn
   * is placed as before. The same value is the shared runners' STIGMER_TOKEN.
   * A value shorter than 32 characters fails the boot, and so does a key
   * with no payload-encryption key: each shared turn's credential is sealed
   * in its task with that key (boot/compose.ts).
   */
  readonly sharedRunnerKey: string;
  /**
   * The model providers this server's runners reach
   * (STIGMER_RUNNER_PROVIDERS: a comma-separated list of `anthropic`,
   * `openai` and `google`), as names, never values. Undefined when unset:
   * the server cannot see a runner that runs as its own process, so every
   * provider is unknown and nothing is refused for it. Set but empty: the
   * runners reach none, and a run that needs one is refused at create
   * (extensions/provider-availability.ts). `stigmer up` sets it from the
   * runner environment it builds; an operator whose runners hold keys sets
   * it for a compose install, or in a Kubernetes install's
   * spec.server.extraEnv.
   */
  readonly runnerProviders: ReadonlySet<ModelProvider> | undefined;
  /**
   * How many times one routine may be started by hand (Run now or the API)
   * in an hour (STIGMER_ROUTINE_FIRES_PER_HOUR, default 30); below 1, no
   * limit. A routine's own schedule is never limited by it
   * (domain/routine/fire-rate.ts).
   */
  readonly routineFiresPerHour: number;
  /**
   * The largest File an upload may carry, in bytes (FILE_MAX_BYTES, default
   * 500 MB, Claude's Files limit); a value below 1 keeps the default. Every
   * File store honours it, the local one included, since its transfer lane
   * streams an upload to disk (domain/file/constants.ts).
   */
  readonly fileMaxBytes: number;
}

// The bundled "Stigmer Local" OAuth App credentials (callback:
// localhost:3000), hardcoded in source following the GitHub CLI (gh)
// pattern: a localhost-only OAuth App's client_secret has negligible
// security value. Release
// bundles may stamp the Cloud OAuth App via the esbuild defines in
// scripts/bundle-slim.mjs — the ldflags equivalent.
declare const __STIGMER_GITHUB_CLIENT_ID__: string | undefined;
declare const __STIGMER_GITHUB_CLIENT_SECRET__: string | undefined;

const DEFAULT_GITHUB_OAUTH_CLIENT_ID: string =
  typeof __STIGMER_GITHUB_CLIENT_ID__ === "string" &&
  __STIGMER_GITHUB_CLIENT_ID__ !== ""
    ? __STIGMER_GITHUB_CLIENT_ID__
    : "Ov23li4q5kgj90QMr226";
const DEFAULT_GITHUB_OAUTH_CLIENT_SECRET: string =
  typeof __STIGMER_GITHUB_CLIENT_SECRET__ === "string" &&
  __STIGMER_GITHUB_CLIENT_SECRET__ !== ""
    ? __STIGMER_GITHUB_CLIENT_SECRET__
    : "edc089d10b6cc0dcee898f9680d62d1504e2c89a";

/** The bundled defaults of the login catalog's settings: GitHub's pair. */
const LOGIN_PROVIDER_DEFAULTS: ReadonlyMap<string, string> = new Map([
  [loginProviderSettingNames("github").clientId, DEFAULT_GITHUB_OAUTH_CLIENT_ID],
  [loginProviderSettingNames("github").clientSecret, DEFAULT_GITHUB_OAUTH_CLIENT_SECRET],
]);

/** Default unified port; the CLI's env contract pins the same value. */
export const DEFAULT_GRPC_PORT = 7234;

/** Default model-registry origin. */
export const DEFAULT_MODEL_REGISTRY_UPSTREAM = "https://api.stigmer.ai";

/**
 * The sandbox runner image a server launches when the operator names none:
 * the image of its own release, `ghcr.io/stigmer/runner:v<version>`
 * (release.sandbox-cloud.yaml tags one per release, `X.Y.Z` and
 * `X.Y.Z-rc.N`), because the launch command (sandbox/runner-launch.ts) is
 * a contract between a server and the image it starts, and `latest` moves
 * on every runner change to `main`. composeServer calls it with the one
 * version the server states: a bundled server's SERVER_VERSION (the
 * release lane stamps it into the server image, the all-in-one image and
 * @stigmer/server-slim), or the release a composition embedding the
 * library states (ComposeOptions.version). A server that states no release
 * (`dev` unbundled, a local build `0.0.0-local.<stamp>` with no published
 * image, a dev build whose runner lives in Stigmer's own image repository
 * rather than ghcr.io, release.dev.yaml) falls back to `latest`.
 * isReleaseVersion is the one test of which versions the release lane
 * publishes.
 */
export function defaultSandboxRunnerImage(serverVersion: string): string {
  return isReleaseVersion(serverVersion)
    ? `ghcr.io/stigmer/runner:v${serverVersion}`
    : "ghcr.io/stigmer/runner:latest";
}

/**
 * The runner image a sandbox driver launches: the one the operator names, or
 * the composition's default ({@link defaultSandboxRunnerImage}), refused at
 * boot when the Docker driver's default cannot run on this machine.
 *
 * `ghcr.io/stigmer/runner:latest` is published for linux/amd64 alone, so a
 * server that is not a release on an arm64 machine would otherwise start and
 * fail every conversation inside Docker with "no matching manifest for
 * linux/arm64/v8". Failing here names the setting that fixes it, before any
 * work is lost. Two images are never second-guessed: a release's tag is
 * published for both architectures, and an image the operator names is used as
 * it is — an amd64 image under emulation is a legitimate choice once it is
 * pulled, and only the operator knows whether it was. The architecture is an
 * argument rather than `process.arch` so a test can pin `arm64` on any machine.
 */
export function resolveSandboxRunnerImage(
  namedImage: string,
  driver: string,
  serverVersion: string,
  arch: string,
): string {
  if (namedImage !== "") {
    return namedImage;
  }
  const image = defaultSandboxRunnerImage(serverVersion);
  if (driver !== "docker" || arch === "x64" || isReleaseVersion(serverVersion)) {
    return image;
  }
  throw new Error(
    `sandbox provisioner 'docker' cannot launch its default runner image: ${image} is published for linux/amd64 only, and this machine is ${arch} — set STIGMER_SANDBOX_RUNNER_IMAGE to an image built for ${arch}, or pull the amd64 image with \`docker pull --platform linux/amd64 ${image}\` and name it in STIGMER_SANDBOX_RUNNER_IMAGE`,
  );
}

/** The one value STIGMER_SHARED_RUNNER_ACROSS_ORGANIZATIONS accepts. */
export const SHARED_RUNNER_ACKNOWLEDGED = "accepted";

function loadSharedRunnerAcknowledgement(env: NodeJS.ProcessEnv): boolean {
  const value = env["STIGMER_SHARED_RUNNER_ACROSS_ORGANIZATIONS"];
  if (value === undefined || value === "") {
    return false;
  }
  if (value !== SHARED_RUNNER_ACKNOWLEDGED) {
    throw new Error(
      `STIGMER_SHARED_RUNNER_ACROSS_ORGANIZATIONS is "${value}"; the one value it takes is "${SHARED_RUNNER_ACKNOWLEDGED}", or leave it unset`,
    );
  }
  return true;
}

/** STIGMER_SANDBOX_WAIT_SECONDS (ServerConfig.sandboxWaitSeconds): unset or empty is the default; anything else must be a whole number of seconds, 0 or more. */
function loadSandboxWaitSeconds(env: NodeJS.ProcessEnv): number {
  const value = env["STIGMER_SANDBOX_WAIT_SECONDS"];
  if (value === undefined || value === "") {
    return DEFAULT_SANDBOX_WAIT_SECONDS;
  }
  const seconds = envOptionalInt(env, "STIGMER_SANDBOX_WAIT_SECONDS");
  if (seconds === undefined || seconds < 0) {
    throw new Error(
      `STIGMER_SANDBOX_WAIT_SECONDS is "${value}"; it takes a whole number of seconds a turn may wait for a sandbox with room, 0 or more (0: not at all), or leave it unset for ${DEFAULT_SANDBOX_WAIT_SECONDS}`,
    );
  }
  return seconds;
}

/** The shortest shared-runner key the boot accepts: a key is a password, and a short one is guessable. */
export const MIN_SHARED_RUNNER_KEY_LENGTH = 32;

/** STIGMER_SHARED_RUNNER_KEY (ServerConfig.sharedRunnerKey): unset or empty is off; a set value must be long enough. */
function loadSharedRunnerKey(env: NodeJS.ProcessEnv): string {
  const value = (env["STIGMER_SHARED_RUNNER_KEY"] ?? "").trim();
  if (value !== "" && value.length < MIN_SHARED_RUNNER_KEY_LENGTH) {
    throw new Error(
      `STIGMER_SHARED_RUNNER_KEY is ${value.length} characters long; a shared-runner key must be at least ${MIN_SHARED_RUNNER_KEY_LENGTH} (for example \`openssl rand -base64 32\`), or leave it unset to run no shared runners`,
    );
  }
  return value;
}

/**
 * Settings the server no longer reads, each with the sentence a boot that
 * still sets one stops on: silently ignoring one would leave an operator
 * believing it still does what it did.
 */
const RETIRED_SETTINGS: Readonly<Record<string, string>> = {
  STIGMER_SANDBOX_TEMPORAL_ADDRESS:
    "STIGMER_SANDBOX_TEMPORAL_ADDRESS is retired: a sandbox's runner reaches Temporal only through the Stigmer server, at STIGMER_SANDBOX_BACKEND_ENDPOINT; remove the setting",
  STIGMER_SANDBOX_SUBSTRATE_STORAGE_LOCATION:
    "STIGMER_SANDBOX_SUBSTRATE_STORAGE_LOCATION is retired: Agent Substrate v1.0 stores every snapshot under its API server's own --snapshot-location and refuses a template that names one; remove the setting",
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  for (const [name, sentence] of Object.entries(RETIRED_SETTINGS)) {
    if (env[name] !== undefined) {
      throw new Error(sentence);
    }
  }
  const { operatorEmail, operatorName } = loadOperatorIdentity(env);
  const grpcPort = envInt(env, "GRPC_PORT", DEFAULT_GRPC_PORT);
  // Unset (or malformed, the loader's leniency) leaves the lane to follow
  // the unified port; boot/artifact-lane.ts derives it at composition.
  const artifactHttpPort = envOptionalInt(env, "ARTIFACT_HTTP_PORT");
  const artifactHttpHost = envString(env, "ARTIFACT_HTTP_HOST", "127.0.0.1");
  const artifactStorageType = envString(env, "ARTIFACT_STORAGE_TYPE", "local");
  const s3 = {
    s3Bucket: envString(env, "S3_BUCKET", ""),
    s3Endpoint: envString(env, "S3_ENDPOINT", ""),
    s3AccessKeyId: envString(env, "S3_ACCESS_KEY_ID", ""),
    s3SecretAccessKey: envString(env, "S3_SECRET_ACCESS_KEY", ""),
    s3Region: envString(env, "S3_REGION", "us-east-1"),
    s3RunnerEndpoint: envString(env, "S3_RUNNER_ENDPOINT", ""),
  };
  const skillArtifactStorageType = envString(
    env,
    "SKILL_ARTIFACT_STORAGE_TYPE",
    "",
  );
  // validateS3Config: boot-fatal on incomplete s3 configuration — a
  // second deliberate exception to the lenient-loader posture (a server
  // that silently ignored half a bucket config would write blobs nowhere).
  // Skill's per-domain knob shares the settings, so its s3 arm gets
  // the same completeness gate.
  if (artifactStorageType === "s3" || skillArtifactStorageType === "s3") {
    validateS3Config(s3);
  }
  return {
    grpcPort,
    grpcHost: env.GRPC_HOST?.trim() || undefined,
    artifactHttpPort,
    artifactHttpHost,
    ...s3,
    temporalHostPort: envString(env, "TEMPORAL_HOST_PORT", "localhost:7233"),
    temporalNamespace: envString(env, "TEMPORAL_NAMESPACE", "default"),
    temporalConnection: loadTemporalConnectionConfig((name) => env[name]),
    runnerBootstrapTemporalAddress: envString(
      env,
      "STIGMER_RUNNER_BOOTSTRAP_TEMPORAL_ADDRESS",
      envString(env, "TEMPORAL_HOST_PORT", "localhost:7233"),
    ),
    runnerBootstrapMcpBridgeEndpoint: loadRunnerBootstrapMcpBridgeEndpoint(env),
    artifactStorageType,
    artifactLocalBasePath: envString(
      env,
      "ARTIFACT_LOCAL_BASE_PATH",
      defaultArtifactPath(),
    ),
    artifactLocalServeUrl: envString(env, "ARTIFACT_LOCAL_SERVE_URL", ""),
    logLevel: envString(env, "LOG_LEVEL", "info"),
    env: envString(env, "ENV", "local"),
    modelRegistryUpstream: envString(
      env,
      "STIGMER_MODEL_REGISTRY_UPSTREAM",
      DEFAULT_MODEL_REGISTRY_UPSTREAM,
    ),
    // Only the literal "off" disables the refresh — any other value keeps
    // the default-on behavior.
    modelRegistryRefreshEnabled:
      env["STIGMER_MODEL_REGISTRY_REFRESH"] !== "off",
    // A word, like the refresh switch above: the value names where the line
    // goes, and anything else leaves stdout untouched.
    readyLine: env["STIGMER_READY_LINE"] === "stdout" ? "stdout" : undefined,
    dbPath: envString(env, "DB_PATH", defaultDbPath()),
    databaseUrl: envString(env, "DATABASE_URL", ""),
    databasePoolMax: positiveOr(
      envInt(env, "DATABASE_POOL_MAX", DEFAULT_POOL_MAX),
      DEFAULT_POOL_MAX,
    ),
    databasePoolCheckoutTimeoutMs: positiveOr(
      envInt(
        env,
        "DATABASE_POOL_CHECKOUT_TIMEOUT_MS",
        DEFAULT_POOL_CHECKOUT_TIMEOUT_MS,
      ),
      DEFAULT_POOL_CHECKOUT_TIMEOUT_MS,
    ),
    storagePath: envString(env, "STORAGE_PATH", defaultStoragePath()),
    skillArtifactStorageType,
    skillTransferBaseUrl: envString(env, "SKILL_TRANSFER_BASE_URL", ""),
    operatorEmail,
    operatorName,
    loginProviders: loginProviderSettings((name) =>
      envString(env, name, LOGIN_PROVIDER_DEFAULTS.get(name) ?? ""),
    ),
    oauthRedirectUri: envString(env, "STIGMER_OAUTH_REDIRECT_URI", ""),
    consoleDir: envString(env, "STIGMER_CONSOLE_DIR", ""),
    ...loadOidcConfig(env),
    oidcConsoleClientId: envString(env, "STIGMER_OIDC_CONSOLE_CLIENT_ID", ""),
    oidcNativeClientId: envString(env, "STIGMER_OIDC_NATIVE_CLIENT_ID", "").trim(),
    runnerApiKey: loadRunnerApiKey(env),
    helpUrl: envString(env, "STIGMER_HELP_URL", "").trim(),
    helpLabel: envString(env, "STIGMER_HELP_LABEL", "").trim(),
    internalAccounts: envString(env, "STIGMER_INTERNAL_ACCOUNTS", "").trim(),
    sandboxProvisionerType: envString(env, "SANDBOX_PROVISIONER_TYPE", ""),
    sharedRunnerAcrossOrganizations: loadSharedRunnerAcknowledgement(env),
    sandboxBackendEndpoint: envString(
      env,
      "STIGMER_SANDBOX_BACKEND_ENDPOINT",
      "",
    ),
    sandboxMcpPublicEndpoint: envString(
      env,
      "STIGMER_SANDBOX_MCP_PUBLIC_ENDPOINT",
      "",
    ),
    sandboxRunnerImage: envString(env, "STIGMER_SANDBOX_RUNNER_IMAGE", ""),
    sandboxRunnerCommand: envString(
      env,
      "STIGMER_SANDBOX_RUNNER_COMMAND",
      "stigmer-runner",
    ),
    sandboxKubernetesNamespace: envString(
      env,
      "STIGMER_SANDBOX_K8S_NAMESPACE",
      "stigmer-sandboxes",
    ),
    ...loadSandboxRunnerEnv(env),
    sandboxWaitSeconds: loadSandboxWaitSeconds(env),
    sharedRunnerKey: loadSharedRunnerKey(env),
    runnerProviders: loadRunnerProviders(env),
    routineFiresPerHour: envInt(
      env,
      "STIGMER_ROUTINE_FIRES_PER_HOUR",
      DEFAULT_ROUTINE_FIRES_PER_HOUR,
    ),
    fileMaxBytes: positiveOr(
      envInt(env, "FILE_MAX_BYTES", DEFAULT_FILE_MAX_BYTES),
      DEFAULT_FILE_MAX_BYTES,
    ),
  };
}

/**
 * The hosts an http issuer or runner bridge may name: this machine's
 * loopback, where the test and e2e issuers listen (test/support's local OIDC
 * issuer) and a local stack serves its bridge. Discovery and the signing keys
 * are fetched from the issuer, and a runner sends each turn's credential to
 * the bridge, so plaintext anywhere else would let the network between them
 * vouch for every token or read one. Not the bind-any addresses (0.0.0.0,
 * [::]): those name no host a request could reach. `URL.hostname` keeps IPv6
 * brackets.
 */
const PLAINTEXT_LOOPBACK_HOSTS: ReadonlySet<string> = new Set([
  "localhost",
  "127.0.0.1",
  "[::1]",
]);

/**
 * OIDC issuer/audience — boot-FATAL on the certain misconfigurations,
 * joining the operator-identity and S3 exceptions to the lenient-loader
 * posture: an issuer that is not an https URL (or an http URL on loopback)
 * can never be trusted for discovery, and an issuer without an audience (or
 * the reverse) is half an auth configuration — silently serving
 * trusted-local when the operator believes authentication is on would be a
 * security failure, not a convenience.
 */
function loadOidcConfig(env: NodeJS.ProcessEnv): {
  oidcIssuer: string;
  oidcAudience: string;
  oidcDiscoveryUrl: string;
} {
  const issuer = (env["STIGMER_OIDC_ISSUER"] ?? "").trim();
  const audience = (env["STIGMER_OIDC_AUDIENCE"] ?? "").trim();
  const discoveryUrl = (env["STIGMER_OIDC_DISCOVERY_URL"] ?? "").trim();
  if (issuer === "" && audience === "") {
    if (discoveryUrl !== "") {
      throw new Error(
        "STIGMER_OIDC_DISCOVERY_URL is set without STIGMER_OIDC_ISSUER — it names where the issuer's discovery document is fetched from, so set the issuer and audience too, or unset it",
      );
    }
    return { oidcIssuer: "", oidcAudience: "", oidcDiscoveryUrl: "" };
  }
  if (issuer === "" || audience === "") {
    throw new Error(
      "incomplete OIDC configuration: STIGMER_OIDC_ISSUER and STIGMER_OIDC_AUDIENCE must be set together — set both or neither",
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(issuer);
  } catch {
    throw new Error(
      `STIGMER_OIDC_ISSUER "${issuer}" is not a valid URL — OIDC discovery requires the issuer's https URL`,
    );
  }
  const plaintextAllowed =
    parsed.protocol === "http:" && PLAINTEXT_LOOPBACK_HOSTS.has(parsed.hostname);
  if (parsed.protocol !== "https:" && !plaintextAllowed) {
    throw new Error(
      `STIGMER_OIDC_ISSUER "${issuer}" must be an https URL — OIDC discovery and the signing keys are fetched from it; http is accepted only on localhost, 127.0.0.1 or [::1]`,
    );
  }
  if (discoveryUrl !== "") {
    let discoveryParsed: URL | undefined;
    try {
      discoveryParsed = new URL(discoveryUrl);
    } catch {
      discoveryParsed = undefined;
    }
    if (
      discoveryParsed === undefined ||
      (discoveryParsed.protocol !== "https:" && discoveryParsed.protocol !== "http:")
    ) {
      throw new Error(
        `STIGMER_OIDC_DISCOVERY_URL "${discoveryUrl}" is not an http or https URL — it names the address this server fetches the issuer's discovery document from`,
      );
    }
  }
  return { oidcIssuer: issuer, oidcAudience: audience, oidcDiscoveryUrl: discoveryUrl };
}

/** An `stk_` key as the server mints them: the prefix and 32 bytes, base64url. */
const RUNNER_API_KEY_SHAPE = /^stk_[A-Za-z0-9_-]{43}$/;

/** STIGMER_RUNNER_API_KEY, boot-fatal when it is not an `stk_` key. */
function loadRunnerApiKey(env: NodeJS.ProcessEnv): string {
  const key = (env["STIGMER_RUNNER_API_KEY"] ?? "").trim();
  if (key !== "" && !RUNNER_API_KEY_SHAPE.test(key)) {
    throw new Error(
      "STIGMER_RUNNER_API_KEY is not an stk_ key: generate one with  echo \"stk_$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=')\"  and hand the same value to the runner as STIGMER_TOKEN",
    );
  }
  return key;
}

/**
 * The runner bridge address getRunnerBootstrapConfig publishes — boot-FATAL
 * when set to anything but an https URL (or an http URL on loopback), the
 * issuer's rule: a typo would otherwise surface as a failed tool at a
 * person's first turn rather than at deploy, and a plaintext bridge would
 * carry every turn's credential across the network.
 */
function loadRunnerBootstrapMcpBridgeEndpoint(env: NodeJS.ProcessEnv): string {
  const endpoint = (
    env["STIGMER_RUNNER_BOOTSTRAP_MCP_BRIDGE_ENDPOINT"] ?? ""
  ).trim();
  if (endpoint === "") {
    return "";
  }
  let parsed: URL;
  try {
    parsed = new URL(endpoint);
  } catch {
    throw new Error(
      `STIGMER_RUNNER_BOOTSTRAP_MCP_BRIDGE_ENDPOINT "${endpoint}" is not a valid URL — runners connect to the bridge at its https URL`,
    );
  }
  const plaintextAllowed =
    parsed.protocol === "http:" && PLAINTEXT_LOOPBACK_HOSTS.has(parsed.hostname);
  if (parsed.protocol !== "https:" && !plaintextAllowed) {
    throw new Error(
      `STIGMER_RUNNER_BOOTSTRAP_MCP_BRIDGE_ENDPOINT "${endpoint}" must be an https URL — runners send each turn's credential to the bridge; http is accepted only on localhost, 127.0.0.1 or [::1]`,
    );
  }
  return endpoint;
}

/**
 * The three required s3 fields, each named in the boot refusal. The
 * endpoint is not among them: empty is AWS S3 itself.
 */
function validateS3Config(s3: {
  s3Bucket: string;
  s3AccessKeyId: string;
  s3SecretAccessKey: string;
}): void {
  const requirements: Array<[string, string]> = [
    [s3.s3Bucket, "S3_BUCKET"],
    [s3.s3AccessKeyId, "S3_ACCESS_KEY_ID"],
    [s3.s3SecretAccessKey, "S3_SECRET_ACCESS_KEY"],
  ];
  for (const [value, name] of requirements) {
    if (value === "") {
      throw new Error(
        `invalid S3 configuration: ${name} is required when a storage type is s3`,
      );
    }
  }
}

/** ~/.stigmer/storage, ./storage without a home. */
function defaultStoragePath(): string {
  try {
    return path.join(os.homedir(), ".stigmer", "storage");
  } catch {
    return "./storage";
  }
}

/** ~/.stigmer/stigmer.db, ./stigmer.db without a home. */
function defaultDbPath(): string {
  try {
    return path.join(os.homedir(), ".stigmer", "stigmer.db");
  } catch {
    return "./stigmer.db";
  }
}

/** ~/.stigmer/data/artifacts, ./artifacts without a home. */
function defaultArtifactPath(): string {
  try {
    return path.join(os.homedir(), ".stigmer", "data", "artifacts");
  } catch {
    return "./artifacts";
  }
}

/**
 * The two sandbox runner lists — boot-FATAL on the misconfigurations a
 * lenient read would turn into a runner that boots without its key and
 * fails every turn at its first model call: a listed name with no value
 * here, a name on both lists (plain and secret at once), and one of the
 * runner's secrets on the plain list (sandbox/runner-secret-names.ts). Names are
 * environment variable names, and never one a driver sets itself
 * (SANDBOX_DRIVER_OWNED_RUNNER_ENV and the Temporal connection names): a
 * list must not be able to replace a sandbox's queue, token or endpoints.
 * Under a driver that starts a runner image (every driver but
 * SANDBOX_DRIVERS_WITHOUT_RUNNER_IMAGE), nor HOME or the server's release,
 * which that driver sets (SANDBOX_IMAGE_DRIVER_OWNED_RUNNER_ENV), nor a
 * Node setting the runner layer clears at start (SANDBOX_CLEARED_RUNNER_ENV),
 * which would never reach the runner; `local-process` passes them all
 * through.
 */
function loadSandboxRunnerEnv(env: NodeJS.ProcessEnv): {
  sandboxRunnerEnv: Readonly<Record<string, string>>;
  sandboxRunnerSecretEnv: Readonly<Record<string, string>>;
} {
  const plain = sandboxRunnerList(env, "STIGMER_SANDBOX_RUNNER_ENV");
  const secret = sandboxRunnerList(env, "STIGMER_SANDBOX_RUNNER_SECRETS");
  const driver = envString(env, "SANDBOX_PROVISIONER_TYPE", "");
  if (!SANDBOX_DRIVERS_WITHOUT_RUNNER_IMAGE.includes(driver)) {
    for (const [key, list] of [
      ["STIGMER_SANDBOX_RUNNER_ENV", plain],
      ["STIGMER_SANDBOX_RUNNER_SECRETS", secret],
    ] as const) {
      for (const name of Object.keys(list)) {
        if (SANDBOX_IMAGE_DRIVER_OWNED_RUNNER_ENV.includes(name)) {
          throw new Error(
            `${key} lists ${name}, which the ${driver} sandbox driver sets itself — remove it from the list`,
          );
        }
        if (SANDBOX_CLEARED_RUNNER_ENV.includes(name)) {
          throw new Error(
            `${key} lists ${name}, which the runner layer clears when the runner starts, so the runner's Node and the commands its agents run never see it — remove it from the list`,
          );
        }
      }
    }
  }
  for (const name of Object.keys(plain)) {
    if (RUNNER_SECRET_NAMES.includes(name)) {
      throw new Error(
        `STIGMER_SANDBOX_RUNNER_ENV lists ${name}, one of the runner's secrets — a driver writes plain settings where anyone reading the sandbox's definition sees them; list it in STIGMER_SANDBOX_RUNNER_SECRETS`,
      );
    }
  }
  for (const name of Object.keys(plain)) {
    if (name in secret) {
      throw new Error(
        `${name} is listed in both STIGMER_SANDBOX_RUNNER_ENV and STIGMER_SANDBOX_RUNNER_SECRETS — a sandbox receives it one way; keep it in one list`,
      );
    }
  }
  return { sandboxRunnerEnv: plain, sandboxRunnerSecretEnv: secret };
}

/**
 * STIGMER_RUNNER_PROVIDERS, read strictly: a name that is not a provider is
 * boot-FATAL, because a lenient read would turn an operator's typo into a
 * provider reported missing and every run that needs it refused.
 */
function loadRunnerProviders(env: NodeJS.ProcessEnv): ReadonlySet<ModelProvider> | undefined {
  const raw = env.STIGMER_RUNNER_PROVIDERS;
  if (raw === undefined) {
    return undefined;
  }
  const providers = new Set<ModelProvider>();
  for (const part of raw.split(",")) {
    const name = part.trim();
    if (name === "") {
      continue;
    }
    if (!isModelProvider(name)) {
      throw new Error(
        `STIGMER_RUNNER_PROVIDERS lists "${name}", which is not a model provider — list any of ${MODEL_PROVIDERS.join(", ")}`,
      );
    }
    providers.add(name);
  }
  return providers;
}

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

function sandboxRunnerList(
  env: NodeJS.ProcessEnv,
  key: string,
): Readonly<Record<string, string>> {
  const values: Record<string, string> = {};
  for (const raw of (env[key] ?? "").split(",")) {
    const name = raw.trim();
    if (name === "") {
      continue;
    }
    if (!ENV_NAME.test(name)) {
      throw new Error(
        `${key} lists "${name}", which is not an environment variable name`,
      );
    }
    if (
      SANDBOX_DRIVER_OWNED_RUNNER_ENV.includes(name) ||
      TEMPORAL_CONNECTION_ENV_NAMES.includes(name)
    ) {
      throw new Error(
        `${key} lists ${name}, which every sandbox driver sets itself — remove it from the list`,
      );
    }
    const value = env[name];
    if (value === undefined || value === "") {
      throw new Error(
        `${key} lists ${name}, but this server's environment does not set it — set it or remove it from the list`,
      );
    }
    values[name] = value;
  }
  return values;
}

/**
 * The operator identity (#400): boot-FATAL on the two certain
 * misconfigurations, deliberately unlike the lenient loaders above — an
 * email without '@' can never be deliverable (certainly a typo), and a
 * name without an email is incoherent (the email IS the identity). The
 * error copy is pinned by the config tests.
 */
function loadOperatorIdentity(env: NodeJS.ProcessEnv): {
  operatorEmail: string;
  operatorName: string;
} {
  const email = (env["STIGMER_OPERATOR_EMAIL"] ?? "").trim();
  const name = (env["STIGMER_OPERATOR_NAME"] ?? "").trim();
  if (email !== "" && !email.includes("@")) {
    throw new Error(
      `STIGMER_OPERATOR_EMAIL "${email}" is not an email address (missing '@') — fix or unset it`,
    );
  }
  if (email === "" && name !== "") {
    throw new Error(
      "STIGMER_OPERATOR_NAME is set but STIGMER_OPERATOR_EMAIL is not — the email is the identity; set both or neither",
    );
  }
  return { operatorEmail: email, operatorName: name };
}

function envString(
  env: NodeJS.ProcessEnv,
  key: string,
  fallback: string,
): string {
  const value = env[key];
  return value !== undefined && value !== "" ? value : fallback;
}

/** The value when it is at least 1, else the fallback. */
function positiveOr(value: number, fallback: number): number {
  return value >= 1 ? value : fallback;
}

function envInt(env: NodeJS.ProcessEnv, key: string, fallback: number): number {
  return envOptionalInt(env, key) ?? fallback;
}

/** An integer setting, or undefined when it is unset or malformed. */
function envOptionalInt(
  env: NodeJS.ProcessEnv,
  key: string,
): number | undefined {
  const value = env[key];
  if (value === undefined || value === "") {
    return undefined;
  }
  const parsed = Number.parseInt(value, 10);
  // A port with trailing garbage ("7234x") is malformed; Number.parseInt
  // would accept it, so the round-trip check refuses it.
  return Number.isSafeInteger(parsed) && String(parsed) === value.trim()
    ? parsed
    : undefined;
}
