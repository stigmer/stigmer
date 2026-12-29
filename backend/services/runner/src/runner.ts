/**
 * Public factory for the unified Stigmer runner.
 *
 * Encapsulates the full boot sequence: harness boot, bootstrap resolution,
 * dynamic activity imports, Temporal worker creation. Consumers call
 * {@link createStigmerRunner} with typed options and get back a handle
 * to start/shutdown the worker.
 *
 * OTel tracing and metrics are intentionally excluded — they mutate
 * global state and should be initialized by the consumer before calling
 * this factory. The Temporal OTel activity interceptor is still wired
 * internally when the standard settings export traces (`otel-export.ts`).
 *
 * A runner that serves only conversations without a computer
 * (`serves: "computerless"`, `runner-serves.ts`) is shared by many
 * organizations, and its `STIGMER_TOKEN` is a static key the server accepts
 * at its Temporal door alone. So its boot uses that key for nothing else: it
 * discovers no bootstrap (its Temporal address is the explicit one, else the
 * server's own door, `temporal-lane.ts`), adopts no minted runner token,
 * renews nothing, and refuses to start without the payload key that opens
 * its turns' sealed credentials. Every server call it makes for a turn goes
 * out under that turn's credential (`shared/run-credential-store.ts`).
 */

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { homedir, tmpdir } from "node:os";
import { releasingOnFailure, type HostedBoot } from "./agent-host/failed-boot.js";
import type { Config, TokenRef } from "./config.js";
import type { HarnessRow } from "./harness/registry.js";
import {
  DEFAULT_CURSOR_STREAM_STALL_TIMEOUT_MS,
  DEFAULT_DRAIN_GRACE_MS,
  DEFAULT_LIVENESS_INTERVAL_MS,
  DEFAULT_OPEN_OPERATION_MAX_MS,
  DEFAULT_SHELL_TIMEOUT_MAX_SECONDS,
  DEFAULT_WORKSPACE_LOCK_TIMEOUT_MS,
} from "./config.js";
import type { NativeConnection } from "@temporalio/worker";
import type { WorkerActivities } from "./worker.js";
import { resolveRunnerBootstrap, refreshRunnerAccessToken } from "./bootstrap.js";
import { createRunnerTokenCoordinator } from "./runner-token-coordinator.js";
import { assertLlmBackendsPreflight } from "./preflight.js";
import {
  captureRunnerSecrets,
  getRunnerSecret,
  setRunnerSecret,
} from "./shared/runner-credential-store.js";
import { loadTemporalConnectionConfig } from "@stigmer/temporal-codecs";
import type { TemporalConnectionConfig } from "@stigmer/temporal-codecs";
import { markBoot, emitRunnerBootTiming } from "./shared/cold-start-timing.js";
import { bootTemporalLane, newTemporalApiKeySink, serverDoorAddress } from "./temporal-lane.js";
import type { RunnerBootstrapConfig } from "./client/stigmer-client.js";
import {
  DEFAULT_TURN_MEMORY_MB,
  assertServesCanBoot,
  credentialRequiredActivities,
  parseTurnMemoryMb,
  type RunnerServes,
} from "./runner-serves.js";
import { startRunnerGitSweep } from "./shared/workspace/runner-git.js";

/**
 * Configuration for creating a Stigmer runner.
 *
 * Required fields must be provided by the consumer. Optional fields
 * have sensible defaults for local development.
 */
export interface StigmerRunnerOptions {
  /** Temporal task queue to poll for work. */
  readonly taskQueue: string;

  /**
   * Temporal server address (e.g. "localhost:7233"). Optional: when omitted, the
   * runner self-discovers it during boot from the control plane using
   * {@link stigmerToken} (see bootstrap.ts). An explicit value always wins.
   */
  readonly temporalAddress?: string;

  /** Stigmer server endpoint for status updates, artifacts, and blueprints. */
  readonly stigmerEndpoint: string;

  /** Temporal namespace. @default "default" */
  readonly temporalNamespace?: string;

  /**
   * How the runner authenticates to the Temporal frontend: TLS, mutual TLS
   * or an API key, in the SDK's own shape (`@stigmer/temporal-codecs`'
   * `TemporalConnectionConfig`). When omitted, the runner reads the
   * `STIGMER_TEMPORAL_*` settings from its environment, through its secret
   * store. `{}` forces a plaintext connection.
   */
  readonly temporalConnection?: TemporalConnectionConfig;

  /** Auth token for authenticating with the Stigmer server. */
  readonly stigmerToken?: string;

  /** Root directory for agent workspaces. Defaults to ~/.stigmer/workspaces/runner. */
  readonly workspaceRootDir?: string;

  /** Maximum concurrent Temporal activity executions. @default 5 */
  readonly maxConcurrentActivities?: number;

  /**
   * Stigmer proxy endpoint. When set, activates proxy mode: model calls go
   * through the proxy, and cloud-specific behaviors (HTTP checkpointer, required auth) activate.
   */
  readonly proxyEndpoint?: string;

  /** The model a run that names none is titled on; empty, the Stigmer harness's default. @default "" */
  readonly primaryModel?: string;

  /** No-progress bound for every harness's engine stream (ms). An open operation holds it. @default 180000 */
  readonly cursorStreamStallTimeoutMs?: number;

  /** The backstop for one open operation (ms): an operation open this long is stopped and the turn fails. @default 3600000 */
  readonly openOperationMaxMs?: number;

  /** How often a working turn says what it has open (ms): its `stigmer.run.liveness` interval. @default 30000 */
  readonly livenessIntervalMs?: number;

  /** The most the model may raise one command's timeout to in the Stigmer harness's shell (seconds). @default 3300 */
  readonly shellTimeoutMaxSeconds?: number;

  /** Whether the model may start a command in the background in the Stigmer harness's shell. @default true */
  readonly shellBackgroundEnabled?: boolean;

  /** Max wait for the per-workspace turn lock (ms). @default 900000 */
  readonly workspaceLockTimeoutMs?: number;

  /**
   * How long `shutdown()` waits for in-flight turns to reach a step boundary
   * before they are stopped (ms); either way a turn continues on the next
   * runner. Set it under the host's own termination grace. @default 25000
   */
  readonly drainGraceMs?: number;

  /** Checkpointer type for LangGraph agent state. @default "sqlite" (or "http" if proxyEndpoint is set) */
  readonly checkpointerType?: "memory" | "http" | "sqlite";

  /** Checkpointer proxy endpoint. Falls back to proxyEndpoint. */
  readonly checkpointerProxyEndpoint?: string;

  /** Artifact presign endpoint (stigmer#803). Falls back to proxyEndpoint. */
  readonly artifactProxyEndpoint?: string;

  /**
   * Workspace/filesystem execution location — where the agent actually runs.
   *
   * - "local": the agent operates on the host filesystem (local-path workspace
   *   entries are valid; the desktop app and CLI daemon use this).
   * - "cloud": the agent runs in a server-provisioned sandbox (git-only).
   *
   * This is intentionally distinct from {@link proxyEndpoint}, which controls
   * credential/artifact *transport*. The desktop runner is the canonical case
   * where the two diverge: it executes locally while routing model traffic and
   * artifacts through the proxy.
   *
   * When unset, the location is derived from {@link proxyEndpoint} for backward
   * compatibility (proxy ⇒ "cloud", otherwise "local"). Set this explicitly to
   * express local execution with proxy transport — the same decoupling
   * {@link createStigmerRunnerManager} provides via its own `executionMode`.
   */
  readonly executionMode?: "local" | "cloud";

  /**
   * Which conversations the runner serves: every one (`"all"`), or only
   * those without a computer (`"computerless"`, a runner shared by many
   * organizations; `runner-serves.ts` says what changes). @default "all"
   */
  readonly serves?: RunnerServes;

  /** The heap each turn without a computer may use, in megabytes (`runner-serves.ts`). @default 512 */
  readonly turnMemoryMb?: number;
}

/** Handle returned by {@link createStigmerRunner}. */
export interface StigmerRunner {
  /** Start polling for tasks. Blocks until the worker is shut down. */
  start(): Promise<void>;

  /**
   * Signal graceful shutdown: in-flight turns yield at their next step
   * boundary within the drain grace (`drainGraceMs`) and continue on the
   * next runner, then the worker stops. A second call stops every in-flight
   * turn at once (they continue too); a host calls it on a second signal.
   */
  shutdown(): void;
}

/**
 * Wire up self-renewal for a static cloud sandbox's control-plane credential
 * (see sandbox-token-renewal.ts for the model). The applied token reaches
 * every consumer through the ONE ref: activity gRPC clients read
 * {@code tokenRef} per request, the artifact store and the checkpoint saver
 * read it per request, the per-turn model clients read it at build, per-call
 * sites (the registry-endpoint headers) resolve it through the runner
 * credential store (which replaced the process.env.STIGMER_TOKEN channel,
 * #508), and the agent proxy's lanes read the same ref per request — a
 * static runner has no {@code RunnerTokenCoordinator} minting a separate
 * proxy credential, so one write here rotates it everywhere.
 * Nothing holds the value: `Config` carries the ref alone (config.ts header).
 */
export async function startStaticSandboxTokenRenewal(
  config: Config,
  tokenRef: TokenRef,
  onRenewed: (token: string) => void,
): Promise<{ stop(): void } | null> {
  const { isRenewableSandboxToken, startSandboxTokenRenewal } = await import(
    "./sandbox-token-renewal.js"
  );
  // Static mode's credential class never changes (it is baked into the pod's
  // env), so a non-renewable credential — desktop/OSS/local — never starts
  // the loop at all.
  if (!isRenewableSandboxToken(tokenRef.current)) {
    return null;
  }

  const { StigmerClient } = await import("./client/stigmer-client.js");
  const client = new StigmerClient({
    endpoint: config.stigmerBackendEndpoint,
    token: null,
    tokenRef,
  });

  return startSandboxTokenRenewal({
    getToken: () => tokenRef.current,
    renew: (currentToken) =>
      client.getRunnerScopedToken({ renewal: true }, currentToken),
    applyToken: (token) => {
      tokenRef.current = token;
      setRunnerSecret("STIGMER_TOKEN", token);
      onRenewed(token);
    },
  });
}

/**
 * Create a Stigmer runner ready to poll a Temporal task queue.
 *
 * Handles all internal setup: harness boot, activity registration, and
 * Temporal worker creation. Returns a handle with
 * `start()` and `shutdown()` methods.
 *
 * If Temporal is not answering yet, creation waits for it instead of
 * failing: it tries again after 1 second, then 2, 4, 8, 16, and then
 * every 30 seconds, warning on each failed try, until Temporal answers.
 *
 * @example
 * ```ts
 * import { createStigmerRunner } from '@stigmer/runner';
 *
 * const runner = await createStigmerRunner({
 *   taskQueue: 'session:abc-123',
 *   temporalAddress: 'localhost:7233',
 *   stigmerEndpoint: 'http://localhost:7234',
 * });
 *
 * process.on('SIGTERM', () => runner.shutdown());
 * await runner.start();
 * ```
 */
export async function createStigmerRunner(
  options: StigmerRunnerOptions,
): Promise<StigmerRunner> {
  return releasingOnFailure((boot) => buildStigmerRunner(options, boot));
}

/** The factory's body; `boot.release` is set once the agent host is up (`agent-host/failed-boot.ts`). */
async function buildStigmerRunner(
  options: StigmerRunnerOptions,
  boot: HostedBoot,
): Promise<StigmerRunner> {
  validateOptions(options);

  // Take custody of runner secrets BEFORE anything else can read them from
  // env — and before any agent code could spawn with them (#508). Runs here
  // (not only in main.ts) because this factory is a public library boot door
  // for in-process embedders.
  captureRunnerSecrets();

  // The control-plane credential lives in a shared mutable ref (as in manager
  // mode) so the sandbox-token renewal below can rotate it in-process:
  // activity clients read the ref per request instead of pinning the boot
  // token for the pod's whole life. This root owns the writable object; the
  // config carries it read-only (mapOptionsToConfig binds it as the
  // control-plane credential — see there).
  const tokenRef: TokenRef = { current: options.stigmerToken ?? null };
  // The runner-class credential the bootstrap below may mint (see there); the
  // ref exists from here so the boot config can carry it.
  const runnerTokenRef: TokenRef = { current: null };
  const bootConfig = mapOptionsToConfig(options, tokenRef, runnerTokenRef);
  const computerless = bootConfig.serves === "computerless";
  assertServesCanBoot(bootConfig.serves, getRunnerSecret("STIGMER_PAYLOAD_ENCRYPTION_KEY"));

  assertLlmBackendsPreflight(bootConfig.proxyEndpoint);

  // Resolve the runner bootstrap BEFORE hosting the harnesses, so the one
  // `config` the agent host and the worker both run with is final before
  // anything consumes it: the host builds its turns' configuration once, from
  // the config it starts with (`agent-host/supervisor.ts`, `wireConfig`), and
  // a turn reads the MCP bridge the bootstrap may publish (stigmer#1374).
  // Explicit address wins; otherwise a token triggers control-plane
  // discovery; otherwise localhost. Only the worker connection dials Temporal
  // — no activity does (emit-event, the last one, now routes signals through
  // the server's SendSignal lane; see oss#517).
  // A runner that serves only conversations without a computer never
  // discovers: its key opens the server's Temporal door and nothing else.
  const coordinates = computerless
    ? computerlessCoordinates(options, bootConfig.stigmerBackendEndpoint)
    : await resolveRunnerBootstrap({
        explicitAddress: options.temporalAddress,
        explicitNamespace: options.temporalNamespace,
        token: options.stigmerToken,
        stigmerEndpoint: bootConfig.stigmerBackendEndpoint,
      });
  const config: Config = {
    ...bootConfig,
    temporalAddress: coordinates.temporalAddress,
    temporalNamespace: coordinates.temporalNamespace,
    // The runner's own setting wins; a discovered bridge fills its absence.
    mcpBridgeEndpoint: bootConfig.mcpBridgeEndpoint ?? coordinates.mcpBridgeEndpoint ?? null,
  };
  markBoot("bootstrap_resolved");

  // Directly, or through the Stigmer server (temporal-lane.ts): decided
  // before anything dials, so a contradiction stops the boot with its
  // sentence.
  const lane = await bootTemporalLane({
    temporalAddress: config.temporalAddress,
    backendEndpoint: config.stigmerBackendEndpoint,
    token: tokenRef.current,
    directConnection: config.temporalConnection,
  });

  // Host and boot the harnesses. The modules imported here load no engine's
  // SDK (`harness-adapters.ts`, `harness/registry.ts`,
  // `agent-host/hosting.ts`; `__tests__/harness-boot-order.test.ts`). The
  // hosted harnesses' engines run in the agent host, behind their remote
  // adapters (`agent-host/`).
  const [{ HARNESS_ADAPTERS }, { adaptersOf, bootHarnesses, shutdownHarnesses }, { hostHarnesses }] = await Promise.all([
    import("./harness-adapters.js"),
    import("./harness/registry.js"),
    import("./agent-host/hosting.js"),
  ]);
  const hosted = await hostHarnesses(HARNESS_ADAPTERS, config);
  const releaseHosted = async (): Promise<void> => {
    try {
      await shutdownHarnesses(adaptersOf(hosted.rows));
    } finally {
      await hosted.close();
    }
  };
  boot.release = releaseHosted;
  await bootHarnesses(adaptersOf(hosted.rows), config);
  markBoot("harnesses_booted");

  // Adopt the bootstrap-minted embedded_runner credential for gRPC runner-class
  // calls. The static path historically discarded it ("the
  // static token is already proxy-valid") — true for the PROXY lane, but the
  // value fetch is gated on runner-class token_type: a user-token static
  // runner (conformance harness, CLI daemon with a cloud token) had its
  // scoped-token exchange refused and could not fetch a run's values. The coordinator owns the mint's TTL
  // (same module the desktop manager uses — one refresh implementation, not
  // two); its only sink here is the gRPC runner-credential ref, because the
  // static host's proxy token is provided by the host and stays untouched.
  // Servers that mint nothing (explicit-address boots, tokenless OSS, cloud
  // sandboxes with baked credentials) leave the ref null — byte-identical
  // behavior to before.
  const runnerTokenCoordinator = createRunnerTokenCoordinator({
    applyProxyToken: (token) => {
      runnerTokenRef.current = token;
    },
    reMint: () =>
      refreshRunnerAccessToken({
        token: tokenRef.current,
        stigmerEndpoint: bootConfig.stigmerBackendEndpoint,
      }),
  });
  if (coordinates.runnerAccessToken) {
    runnerTokenCoordinator.adoptMintedToken(
      coordinates.runnerAccessToken,
      coordinates.runnerAccessTokenExpiresInSeconds,
    );
  }

  // Cloud sandbox credential self-renewal (no-op for desktop/OSS/local
  // credentials — see the helper). Started before the worker so the first
  // renewal point is scheduled even if the pod boots with a part-used token.
  // A renewed token is also the Temporal API key behind the server; the
  // connection exists only once the worker is created below.
  const temporalApiKey = newTemporalApiKeySink();
  // A shared runner's key is static, never a token: nothing renews it.
  const tokenRenewal = computerless ? null : await startStaticSandboxTokenRenewal(config, tokenRef, temporalApiKey.apply);

  const activities = await createAllActivities(config, hosted.rows);
  markBoot("activities_imported");

  console.log(
    `[runner] Registered activities: ${Object.keys(activities).join(", ")}`,
  );
  console.log(
    `[runner] Task queue: ${config.taskQueue} | ` +
      `Mode: ${config.mode} | ` +
      `Serves: ${config.serves} | ` +
      `Max concurrency: ${config.maxConcurrentActivities}`,
  );
  // Surface the resolved artifact store at boot so a path/type misconfiguration
  // (the #285 class of failure) is visible immediately instead of only when an
  // artifact or offload read fails minutes into an execution.
  try {
    const { loadArtifactStorageConfig } = await import(
      "./shared/artifact-storage.js"
    );
    const artifactCfg = loadArtifactStorageConfig(config);
    console.log(
      `[runner] Artifact store: type=${artifactCfg.type}` +
        (artifactCfg.type === "local"
          ? ` | root=${artifactCfg.localPath}`
          : ` | proxy=${artifactCfg.proxyEndpoint ?? "(unset)"}`),
    );
  } catch (err) {
    console.warn(
      `[runner] Artifact store: could not resolve config for boot log: ${err}`,
    );
  }

  const { createPayloadCodecs, sealedValueOpener } = await import("./payload-codecs.js");
  // Server-managed keys from the bootstrap response apply here too (a CLI
  // daemon with a cloud token is desktop-class); cloud sandboxes are
  // unaffected — their env-injected platform key wins inside the loader.
  const payloadCodecs = await createPayloadCodecs(coordinates.payloadEncryption);
  // The activity boundary opens a sealed run credential with the same codec,
  // and on a shared cloud runner refuses a turn that carries none.
  const { configureRunCredentialBoundary } = await import("./interceptors/run-credential-activity.js");
  const openSealed = sealedValueOpener(payloadCodecs);
  configureRunCredentialBoundary({
    ...(openSealed === undefined ? {} : { openSealed }),
    requireCredentialFor: credentialRequiredActivities(config.serves, config.mode),
  });

  // Register the queue's shutdown signal BEFORE the worker can poll, so an
  // activity interrupted by shutdown() below classifies the cancellation as a
  // worker shutdown, not a user pause (issue #776). Static mode historically
  // never registered one, leaving CLI daemons with the same misclassification
  // the desktop manager had.
  const { registerWorkerShutdownSignal, signalWorkerStopNow } = await import(
    "./shared/worker-shutdown.js"
  );
  const shutdownController = registerWorkerShutdownSignal(config.taskQueue);

  const { startWorker } = await import("./worker.js");
  const { worker, connection } = await startWorker({
    config,
    activities,
    payloadCodecs,
    lane,
    // Read per connection try: a token renewed while the worker waits for
    // Temporal to answer is the key the next try presents (worker.ts).
    currentToken: () => tokenRef.current,
  });
  temporalApiKey.attach(lane, connection);
  markBoot("worker_created");

  let gitSweep: { stop(): void } | null = null;

  return {
    async start() {
      gitSweep = startRunnerGitSweep();
      console.log("Worker ready, polling for tasks...");
      // The boot timeline ends here: the worker is about to poll, so the
      // sandbox can now receive its first activity. The final mark closes the
      // worker_created → about-to-poll span — without it, total_ms would stop
      // at worker_created and understate the boot time a sandbox's first turn
      // waits on.
      markBoot("worker_polling");
      emitRunnerBootTiming({ task_queue: config.taskQueue, mode: config.mode });
      // Released however the worker ended, so a run that fails leaves no
      // host child holding an embedder's event loop open.
      try {
        await worker.run();
        console.log("Worker stopped");
      } finally {
        gitSweep?.stop();
        await releaseAfterDrain({ shutdownHarnesses: releaseHosted, connection });
      }
    },
    shutdown() {
      if (shutdownController.signal.aborted) {
        // Asked again: the drain cannot wait for the turns' boundaries.
        signalWorkerStopNow(config.taskQueue);
        return;
      }
      gitSweep?.stop();
      tokenRenewal?.stop();
      runnerTokenCoordinator.stop();
      // The signal first, the drain second: every in-flight turn yields at
      // its next step boundary within the worker's grace, and one Temporal
      // stops after it reads as a worker shutdown (see
      // shared/worker-shutdown.ts for the ownership contract).
      shutdownController.abort();
      worker.shutdown();
    },
  };
}

function validateOptions(options: StigmerRunnerOptions): void {
  if (!options.taskQueue) {
    throw new Error(
      "StigmerRunnerOptions.taskQueue is required — specify the Temporal task queue to poll",
    );
  }
  if (!options.stigmerEndpoint) {
    throw new Error(
      "StigmerRunnerOptions.stigmerEndpoint is required — specify the Stigmer server endpoint (e.g. 'http://localhost:7234')",
    );
  }
  // temporalAddress is intentionally NOT required: when omitted, the runner
  // discovers it from the control plane (token-only embedding), falling back to
  // localhost when no token is present.
  if (options.turnMemoryMb !== undefined) parseTurnMemoryMb(String(options.turnMemoryMb));
}

/**
 * The Temporal coordinates of a runner that serves only conversations
 * without a computer: the explicit address, else the server's own Temporal
 * door (`temporal-lane.ts`), never discovered (the module header).
 */
export function computerlessCoordinates(
  options: Pick<StigmerRunnerOptions, "temporalAddress" | "temporalNamespace">,
  backendEndpoint: string,
): RunnerBootstrapConfig {
  const temporalAddress = options.temporalAddress?.trim() || serverDoorAddress(backendEndpoint);
  if (!temporalAddress) {
    throw new Error(
      `STIGMER_RUNNER_SERVES=computerless reaches Temporal through the Stigmer server or at TEMPORAL_SERVICE_ADDRESS, and the backend endpoint ${backendEndpoint} names no server door; set TEMPORAL_SERVICE_ADDRESS`,
    );
  }
  return { temporalAddress, temporalNamespace: options.temporalNamespace?.trim() || "default" };
}

/** What a drained static worker still holds, released by {@link releaseAfterDrain}. */
export interface DrainedWorkerResources {
  /** Releases what every harness still holds (the registry's `shutdownHarnesses` over the table). */
  readonly shutdownHarnesses: () => Promise<void>;
  /** The Temporal connection the drained worker polled on; this runner opened it, so it closes it. */
  readonly connection: Pick<NativeConnection, "close">;
}

/**
 * The static runner's teardown once `worker.run()` has resolved, in the
 * manager's order (runner-manager.ts `shutdown`): harnesses, then the
 * Temporal connection.
 *
 * - Harnesses first: they release what they still hold (the agent host and
 *   its engines) over their own channels, never the Temporal one.
 * - The connection last, and only after the drain: the SDK refuses to close
 *   a connection a worker still holds, and `run()` releases it on its way
 *   out.
 *
 * Each step is logged, never thrown: the drain has already happened and the
 * process is exiting, so a teardown failure must not mask a clean stop, and
 * one step failing does not skip the next.
 */
export async function releaseAfterDrain(
  resources: DrainedWorkerResources,
  logError: (line: string) => void = (line) => console.error(line),
): Promise<void> {
  try {
    await resources.shutdownHarnesses();
  } catch (err) {
    logError(
      `[runner] Harness shutdown failed after the worker drained (continuing): ${errorText(err)}`,
    );
  }
  try {
    await resources.connection.close();
  } catch (err) {
    logError(
      `[runner] Temporal connection close failed after the worker drained (continuing): ${errorText(err)}`,
    );
  }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * The runtime `Config` for the static root. The refs are the root's: it
 * creates them before mapping and writes them on every rotation (the
 * sandbox-token renewal), so a `Config` never carries a credential by value
 * (config.ts header). `tokenRef` is the control-plane credential — a static
 * host provides the proxy token itself and mints no separate one, so the
 * agent proxy's lanes read this same ref per request.
 */
export function mapOptionsToConfig(
  options: StigmerRunnerOptions,
  tokenRef: TokenRef,
  runnerTokenRef: TokenRef,
): Config {
  const proxyActive = !!options.proxyEndpoint;

  // Execution location is independent of proxy transport. An explicit
  // `executionMode` always wins; otherwise fall back to the proxy-derived
  // default for backward compatibility. Setting `executionMode: "local"` with a
  // proxy is the desktop case (local-path workspaces + proxied model traffic).
  const mode = options.executionMode ?? (proxyActive ? "cloud" : "local");

  return {
    taskQueue: options.taskQueue,
    // May be empty here; createStigmerRunner resolves it via
    // resolveRunnerBootstrap before anything consumes the config.
    temporalAddress: options.temporalAddress ?? "",
    temporalNamespace: options.temporalNamespace ?? "default",
    temporalConnection:
      options.temporalConnection ?? loadTemporalConnectionConfig(getRunnerSecret),
    stigmerBackendEndpoint: normalizeEndpoint(options.stigmerEndpoint),
    stigmerTokenRef: tokenRef,
    stigmerRunnerTokenRef: runnerTokenRef,
    // The runner's own settings, as in the env-loaded path (loadConfig): the
    // bridge and public endpoints are deployment topology, not per-session
    // state. An unset bridge may still come from the bootstrap (the root).
    mcpBridgeEndpoint: process.env.STIGMER_MCP_BRIDGE_ENDPOINT ?? null,
    mcpPublicEndpoint: process.env.STIGMER_MCP_PUBLIC_ENDPOINT || null,
    workspaceRootDir: options.workspaceRootDir ?? resolveDefaultWorkspaceDir(),
    mode,
    proxyEndpoint: options.proxyEndpoint ?? null,
    maxConcurrentActivities: options.maxConcurrentActivities ?? 5,
    idleTimeoutSeconds: null,
    checkpointerType: options.checkpointerType
      ?? (proxyActive ? "http" : "sqlite"),
    checkpointerProxyEndpoint: options.checkpointerProxyEndpoint
      ?? options.proxyEndpoint
      ?? null,
    artifactProxyEndpoint: options.artifactProxyEndpoint
      ?? options.proxyEndpoint
      ?? null,
    primaryModel: options.primaryModel ?? "",
    cursorStreamStallTimeoutMs:
      options.cursorStreamStallTimeoutMs ?? DEFAULT_CURSOR_STREAM_STALL_TIMEOUT_MS,
    openOperationMaxMs: options.openOperationMaxMs ?? DEFAULT_OPEN_OPERATION_MAX_MS,
    livenessIntervalMs: options.livenessIntervalMs ?? DEFAULT_LIVENESS_INTERVAL_MS,
    shellTimeoutMaxSeconds: options.shellTimeoutMaxSeconds ?? DEFAULT_SHELL_TIMEOUT_MAX_SECONDS,
    shellBackgroundEnabled: options.shellBackgroundEnabled ?? true,
    workspaceLockTimeoutMs:
      options.workspaceLockTimeoutMs ?? DEFAULT_WORKSPACE_LOCK_TIMEOUT_MS,
    drainGraceMs: options.drainGraceMs ?? DEFAULT_DRAIN_GRACE_MS,
    serves: options.serves ?? "all",
    turnMemoryMb: options.turnMemoryMb ?? DEFAULT_TURN_MEMORY_MB,
  };
}

/**
 * Dynamically import all activity factories and merge into a single map.
 *
 * Dynamic imports, after the harnesses have booted: several of these modules
 * transitively load `@connectrpc/connect-node` and LangChain, which the
 * runner's boot path does not need. The harness rows and the registry were
 * imported by the factory for the boot, which hands this function the rows it
 * booted (the hosted harnesses' remote adapters among them); the imports here
 * hit the module cache.
 */
async function createAllActivities(config: Config, harnessRows: readonly HarnessRow[]): Promise<WorkerActivities> {
  const [
    { createHarnessActivities },
    { createEnsureThreadActivities },
    { createGenerateSessionSubjectActivities },
    { createListPluginToolsActivities },
  ] = await Promise.all([
    import("./harness/registry.js"),
    import("./activities/ensure-thread.js"),
    import("./activities/generate-session-subject.js"),
    import("./activities/list-plugin-tools.js"),
  ]);

  return {
    ...(await createHarnessActivities(harnessRows, config)),
    ...createEnsureThreadActivities(),
    ...createGenerateSessionSubjectActivities(config),
    ...createListPluginToolsActivities(config),
  };
}

function resolveDefaultWorkspaceDir(): string {
  try {
    const dir = join(homedir(), ".stigmer", "workspaces", "runner");
    mkdirSync(dir, { recursive: true });
    return dir;
  } catch {
    const dir = join(tmpdir(), "stigmer-runner-workspace");
    mkdirSync(dir, { recursive: true });
    return dir;
  }
}

function normalizeEndpoint(endpoint: string): string {
  if (endpoint.startsWith("http://") || endpoint.startsWith("https://")) {
    return endpoint;
  }
  if (endpoint.endsWith(":443")) {
    return `https://${endpoint}`;
  }
  return `http://${endpoint}`;
}
