/**
 * TemporalManager: the Temporal
 * connection lifecycle with non-fatal initial connect, a periodic health
 * monitor, automatic reconnection with worker recreation, worker-start retry
 * while the connection stays healthy, and reconnect hooks.
 *
 * The ephemeral-dev-server posture is the design driver: in OSS the
 * managed Temporal dev server can restart at any time (often with EMPTY
 * state), so the manager must survive outages, recreate every worker on
 * reconnect (a worker missing from the reconnect path silently dies after
 * the first Temporal blip), and let domain code observe the CURRENT
 * client at call time.
 *
 * How the current client reaches its readers:
 *
 *   - the domain's engine implementation reads getClient() at call time —
 *     the engine-state provider IS the injection mechanism, so reconnects
 *     propagate with no reinject step and "forgot to wire it" is a compile
 *     error;
 *   - activities that call CompleteExternalActivity receive a live client
 *     PROVIDER (worker factory deps), which reads the current client when
 *     the activity runs.
 *
 * Availability semantics: the engine is "unavailable" only until the FIRST
 * successful connect. After that, getClient() keeps returning the most
 * recent client even during an outage; operations fail with connection
 * errors, and the health monitor swaps in a fresh client when the server
 * returns.
 *
 * Boot schedule (#2178): boot awaits exactly ONE dial. A running engine is
 * therefore connected, and its workers started, before the server answers,
 * so no run create, approval or purge meets a disconnected engine on a
 * healthy boot. An absent engine costs boot one dial window instead of the
 * whole initial schedule (about 6s, spent on every boot of every composed
 * test against a closed port); the schedule's remaining attempts run in the
 * background, at the reconnect backoff's own delays, through the reconnect
 * path, so a late first connect gets its single-flight guard, its
 * post-close re-checks, its worker recreation and its hooks from the same
 * code as every later reconnect.
 *
 * A healthy connection is not enough on its own: if its workers never started
 * (for example, Temporal registered its namespace after the dial succeeded),
 * each health check retries the worker start without redialing or firing
 * reconnect hooks.
 *
 * One choke point for connection security: `connection` (TLS, mutual TLS,
 * an API key; `@stigmer/temporal-codecs`' `loadTemporalConnectionConfig`)
 * is spread into BOTH connects, the client's and the workers' native one,
 * so every worker, OSS and extension alike, authenticates the same way
 * through createWorker. Absent settings keep the plaintext connection.
 *
 * One choke point for payload decryption: the codecs are installed on the
 * client at dial AND wired into every worker by the deps' createWorker
 * capability (the TS SDK's Worker.create takes its own dataConverter, so
 * there are two installation sites: one source array, one construction
 * path).
 *
 * One choke point for the SDK's own log lines: every native connect is
 * preceded by attaching this manager's logger to the process's SDK log
 * bridge (sdk-logger.ts), so the Runtime logger every worker inherits is
 * the server logger, with its threshold and its sink (#1037).
 */
import { Client, Connection } from "@temporalio/client";
import type { PayloadCodec } from "@temporalio/common";
import type { TemporalConnectionConfig } from "@stigmer/temporal-codecs";
import {
  NativeConnection,
  Worker,
  type WorkerOptions,
} from "@temporalio/worker";

import type { Logger } from "../boot/logger.js";
import { processSdkLogBridge } from "./sdk-logger.js";

/**
 * The initial schedule: 3 attempts, 1s and 2s apart (the reconnect
 * backoff's first two steps). Boot awaits the first; the monitor makes the
 * other two while the engine has never connected, then its own 15s ticks
 * take over. Every failure is NON-fatal: the server serves with the engine
 * unavailable.
 */
const INITIAL_CONNECT_MAX_ATTEMPTS = 3;

/**
 * Per-dial connect window. grpc-js keeps re-dialing a refused connection
 * inside its connectTimeout (default 10s), which would turn boot's one
 * awaited dial into a ~10s stall when Temporal is absent (the Class A
 * conformance harness deliberately points at a closed port). A short window
 * keeps the boot fail-fast; it is also the whole of what an absent engine
 * costs a boot. The background attempts and the health monitor supply all
 * the patience a slow-starting Temporal needs.
 */
const DIAL_CONNECT_TIMEOUT_MS = 1_000;

/**
 * Health monitor cadence: 15s ticks with a 5s CheckHealth deadline. Fast enough
 * that a dev-server restart is healed within one schedule-reconcile
 * window; slow enough to be free at idle.
 */
const HEALTH_CHECK_INTERVAL_MS = 15_000;
const HEALTH_CHECK_TIMEOUT_MS = 5_000;

/**
 * Reconnect backoff: exponential 1s, 2s, 4s… capped at 30s — the cap keeps recovery latency
 * bounded when the dev server has been down a while.
 */
const RECONNECT_BACKOFF_CAP_MS = 30_000;

/** The gRPC health service name the health check probes. */
const TEMPORAL_HEALTH_SERVICE =
  "temporal.api.workflowservice.v1.WorkflowService";

/**
 * The workflow code a worker serves — exactly one source, structurally.
 * `workflowsPath` bundles on boot inside Worker.create (the SDK's webpack
 * path); `workflowBundle` carries a prebuilt bundle, in-memory (`code`,
 * a factory's own bundleWorkflowCode output) or on disk (`codePath`, the
 * slim-artifact sibling from workflow-source.ts).
 */
export type WorkerWorkflowSource =
  | { readonly workflowsPath: string }
  | {
      readonly workflowBundle:
        | { readonly code: string }
        | { readonly codePath: string };
    };

/**
 * What a factory decides about its worker — the queue, the activity
 * registrations, and the workflow source; nothing more (derived from what
 * every real factory passes, OSS and extension alike). Connection,
 * namespace, and the codec chain are deliberately NOT options: createWorker
 * owns them (see WorkerFactoryDeps.createWorker).
 */
export interface CreateWorkerOptions {
  readonly taskQueue: string;
  /** Activity registrations keyed by activity name (the SDK's own shape). */
  readonly activities: object;
  readonly workflows: WorkerWorkflowSource;
}

export interface WorkerFactoryDeps {
  /**
   * The ONLY way a factory constructs its Worker. The capability closes
   * over the manager's NativeConnection, namespace, and decode-only codec
   * chain, so every worker — OSS and extension alike — is built by THIS
   * package's @temporalio/worker instance. Handing factories the raw
   * NativeConnection instead was a trap: a composition's own
   * @temporalio/worker copy pairs the
   * foreign connection with its own Tokio bridge, every extension poller
   * dies at boot with "there is no reactor running", and the worker still
   * reports RUNNING.
   */
  readonly createWorker: (options: CreateWorkerOptions) => Promise<Worker>;
  /**
   * Live client provider for activities that call the Temporal API
   * (CompleteExternalActivity) and for factories' boot-time side work
   * (extension schedule upserts). Reads the manager's CURRENT client, so a
   * reconnect needs no re-registration. Throws if no client ever
   * connected — unreachable from a running activity, because a polling
   * worker implies a connect succeeded.
   */
  readonly client: () => Client;
}

/**
 * Creates one domain worker (agent-execution here; the schedule clock
 * appends its own; extension workers append after the OSS set via the registry).
 */
export type WorkerFactory = (deps: WorkerFactoryDeps) => Promise<Worker>;

export interface TemporalManagerOptions {
  readonly hostPort: string;
  readonly namespace: string;
  /** TLS and API key for both connections; `{}` for plaintext. */
  readonly connection: TemporalConnectionConfig;
  readonly logger: Logger;
  readonly payloadCodecs: PayloadCodec[];
  readonly workerFactories: readonly WorkerFactory[];
}

interface RunningWorker {
  readonly worker: Worker;
  readonly runPromise: Promise<void>;
}

export class TemporalManager {
  private readonly hostPort: string;
  private readonly namespace: string;
  private readonly connectionSecurity: TemporalConnectionConfig;
  private readonly logger: Logger;
  private readonly payloadCodecs: PayloadCodec[];
  private readonly workerFactories: readonly WorkerFactory[];

  private client: Client | undefined;
  private connection: Connection | undefined;
  private nativeConnection: NativeConnection | undefined;
  private workers: RunningWorker[] = [];
  /** Whether the last worker start completed for the current connection. */
  private workersRunning = false;

  private connected = false;
  private consecutiveFails = 0;
  private lastAttemptMs = 0;
  /** One connection recovery or worker-start retry at a time. */
  private reconnecting = false;
  private monitor: NodeJS.Timeout | undefined;
  /** The initial schedule's next background attempt, while one is pending. */
  private initialRetry: NodeJS.Timeout | undefined;
  private closed = false;
  private readonly reconnectHooks: Array<() => void> = [];

  constructor(options: TemporalManagerOptions) {
    this.hostPort = options.hostPort;
    this.namespace = options.namespace;
    this.connectionSecurity = options.connection;
    this.logger = options.logger;
    this.payloadCodecs = options.payloadCodecs;
    this.workerFactories = options.workerFactories;
  }

  /**
   * The current client, or undefined until the FIRST successful connect
   * (see the module header's availability note). After an outage this
   * keeps returning the stale client on purpose; operations fail until the
   * monitor swaps in a fresh one.
   */
  getClient(): Client | undefined {
    return this.client;
  }

  isConnected(): boolean {
    return this.connected;
  }

  /**
   * Registers a callback run after every successful RECONNECTION, once
   * workers are recreated; a first connect made in the background after a
   * failed initialConnect() is one. Its consumer is the
   * schedule reconciliation kick — an OSS reconnect very
   * often means the dev server restarted with empty state.
   */
  addReconnectHook(hook: () => void): void {
    this.reconnectHooks.push(hook);
  }

  /**
   * The initial schedule's first attempt, the only one boot awaits (the
   * module header's boot schedule): true when the engine answered, false
   * after one dial window (NON-fatal). A failure counts as the reconnect
   * path's first, so startHealthMonitor() continues the schedule from it.
   */
  async initialConnect(): Promise<boolean> {
    this.logger.info("Attempting initial Temporal connection", {
      host_port: this.hostPort,
      namespace: this.namespace,
    });
    try {
      const { connection, client } = await this.dial();
      this.connection = connection;
      this.client = client;
      this.connected = true;
      this.consecutiveFails = 0;
      this.logger.info("Initial Temporal connection successful", {
        host_port: this.hostPort,
      });
      return true;
    } catch (error) {
      this.connected = false;
      this.consecutiveFails = 1;
      this.lastAttemptMs = Date.now();
      this.logger.warn(
        "Initial Temporal connection failed - serving without the engine, retrying in the background",
        {
          error: errorMessage(error),
          retry_in_ms: this.calculateBackoff(),
        },
      );
      return false;
    }
  }

  /**
   * Creates and starts all workers for the first time.
   * No client → warn and return; a worker-start failure is a warning, not
   * a boot failure; the health monitor's next check retries the start while
   * the connection stays healthy.
   */
  async startWorkers(): Promise<void> {
    this.workersRunning = false;
    if (this.client === undefined) {
      this.logger.warn("No Temporal client available, workers not started");
      return;
    }
    try {
      await this.createAndRunWorkers();
      this.workersRunning = true;
      // This exact wording is LOAD-BEARING: scripts/verify-slim-artifact.mjs
      // (the slim-artifact CI/release gate) waits for it. Reword both
      // together or the gate fails as an opaque timeout.
      this.logger.info("All Temporal workers started", {
        worker_count: this.workers.length,
      });
    } catch (error) {
      this.workersRunning = false;
      this.logger.warn(
        "Failed to start Temporal workers - health monitor will retry",
        {
          error: errorMessage(error),
        },
      );
    }
  }

  /**
   * Starts the periodic health check + reconnection loop: an immediate check, then 15s ticks. While the engine
   * has never connected it also arms the initial schedule's next attempt.
   * Both timers are unref'd so an unclosed manager cannot keep the process
   * alive past main's intent; close() clears them deliberately.
   */
  startHealthMonitor(): void {
    this.logger.info("Starting Temporal health monitor");
    void this.checkAndReconnect();
    this.monitor = setInterval(() => {
      void this.checkAndReconnect();
    }, HEALTH_CHECK_INTERVAL_MS);
    this.monitor.unref();
    this.scheduleInitialRetry();
  }

  /** Stops the monitor, shuts down workers, closes connections. */
  async close(): Promise<void> {
    this.closed = true;
    if (this.monitor !== undefined) {
      clearInterval(this.monitor);
      this.monitor = undefined;
    }
    if (this.initialRetry !== undefined) {
      clearTimeout(this.initialRetry);
      this.initialRetry = undefined;
    }
    await this.shutdownWorkers();
    if (this.nativeConnection !== undefined) {
      await closeQuietly(() => this.nativeConnection!.close(), this.logger);
      this.nativeConnection = undefined;
    }
    if (this.connection !== undefined) {
      await closeQuietly(() => this.connection!.close(), this.logger);
      this.connection = undefined;
    }
    this.logger.info("Temporal manager closed");
  }

  private async dial(): Promise<{ connection: Connection; client: Client }> {
    const connection = await Connection.connect({
      address: this.hostPort,
      connectTimeout: DIAL_CONNECT_TIMEOUT_MS,
      ...this.connectionSecurity,
    });
    const client = new Client({
      connection,
      namespace: this.namespace,
      // When payload encryption is configured, the decode-only codec is
      // the single client-side choke point for runner-encrypted payload
      // reads. Absent config installs nothing.
      ...(this.payloadCodecs.length > 0
        ? { dataConverter: { payloadCodecs: this.payloadCodecs } }
        : {}),
    });
    return { connection, client };
  }

  private async checkAndReconnect(): Promise<void> {
    if (this.closed) {
      return;
    }
    if (this.connection !== undefined) {
      if (await this.testConnection(this.connection)) {
        // Healthy — repair the flag if a failed attempt left it false.
        if (!this.connected) {
          this.connected = true;
          this.consecutiveFails = 0;
        }
        if (!this.workersRunning) {
          await this.retryWorkerStart();
        }
        return;
      }
      this.logger.warn(
        "Temporal connection unhealthy, initiating reconnection",
      );
    }
    await this.attemptReconnection();
  }

  /**
   * Starts workers on the existing healthy connection after an earlier start
   * failed. The restart cleanup stops any partially started workers and closes
   * their connection before starting them all again. Sharing `reconnecting`
   * prevents overlap with another retry or a connection recovery.
   */
  private async retryWorkerStart(): Promise<void> {
    if (this.closed || this.workersRunning || this.reconnecting) {
      return;
    }
    this.reconnecting = true;
    try {
      this.workersRunning = await this.restartWorkers();
      // close() may have completed while workers were being recreated. Stop
      // what this retry started; the healthy connection belongs to close().
      if (this.closed) {
        await this.shutdownWorkers();
        if (this.nativeConnection !== undefined) {
          await closeQuietly(() => this.nativeConnection!.close(), this.logger);
          this.nativeConnection = undefined;
        }
      }
    } finally {
      this.reconnecting = false;
    }
  }

  private async testConnection(connection: Connection): Promise<boolean> {
    try {
      const response = await connection.withDeadline(
        Date.now() + HEALTH_CHECK_TIMEOUT_MS,
        () =>
          connection.healthService.check({ service: TEMPORAL_HEALTH_SERVICE }),
      );
      // 1 = SERVING in grpc.health.v1; anything else is unhealthy.
      return response.status === 1;
    } catch {
      return false;
    }
  }

  /**
   * Arms the initial schedule's next attempt, at the reconnect backoff's
   * delay, while the engine has never connected and the schedule is not
   * spent. Only a started monitor arms it, and only one is ever pending.
   */
  private scheduleInitialRetry(): void {
    if (
      this.closed ||
      this.monitor === undefined ||
      this.initialRetry !== undefined ||
      this.client !== undefined ||
      this.consecutiveFails >= INITIAL_CONNECT_MAX_ATTEMPTS
    ) {
      return;
    }
    this.initialRetry = setTimeout(() => {
      this.initialRetry = undefined;
      void this.attemptReconnection({ scheduled: true });
    }, this.calculateBackoff());
    this.initialRetry.unref();
  }

  /**
   * One reconnection attempt. `scheduled` marks the initial schedule's
   * timer, which IS the backoff: it skips the too-soon check, which reads
   * the wall clock and can see a timer fire a millisecond early.
   */
  private async attemptReconnection(
    options: { readonly scheduled?: boolean } = {},
  ): Promise<void> {
    if (this.reconnecting) {
      return; // Another attempt is in flight.
    }
    const backoffMs = this.calculateBackoff();
    if (
      options.scheduled !== true &&
      Date.now() - this.lastAttemptMs < backoffMs
    ) {
      return; // Too soon to retry.
    }
    this.reconnecting = true;
    this.lastAttemptMs = Date.now();
    try {
      this.logger.info("Attempting Temporal reconnection", {
        attempt: this.consecutiveFails + 1,
        backoff_ms: backoffMs,
      });

      let dialed: { connection: Connection; client: Client };
      try {
        dialed = await this.dial();
      } catch (error) {
        this.consecutiveFails++;
        this.connected = false;
        this.logger.warn("Temporal reconnection failed, will retry", {
          error: errorMessage(error),
          consecutive_failures: this.consecutiveFails,
        });
        this.scheduleInitialRetry();
        return;
      }

      // close() may have completed while the dial was in flight; adopting
      // the fresh connection now would RESURRECT the manager after
      // shutdown — live pollers, open connections, reconnect hooks firing
      // post-close. Discard and stand down.
      if (this.closed) {
        await closeQuietly(() => dialed.connection.close(), this.logger);
        return;
      }

      const oldConnection = this.connection;
      // Swap order is contract: the new client is
      // observable BEFORE workers restart, so an engine call racing the
      // reconnect sees the fresh client, never a closed one.
      this.connection = dialed.connection;
      this.client = dialed.client;
      this.consecutiveFails = 0;
      this.connected = true;
      this.logger.info("Temporal reconnected successfully");

      this.workersRunning = await this.restartWorkers();

      // Second closed-recheck: close() may have completed while the
      // workers were being recreated. Tear down everything this attempt
      // built and stand down — hooks must never fire after shutdown.
      if (this.closed) {
        await this.shutdownWorkers();
        if (this.nativeConnection !== undefined) {
          await closeQuietly(() => this.nativeConnection!.close(), this.logger);
          this.nativeConnection = undefined;
        }
        await closeQuietly(() => dialed.connection.close(), this.logger);
        return;
      }

      // No creator re-injection step: the engine-state provider reads
      // getClient() at call time (see the module header).

      // Reconnect hooks last, once workers poll again —
      // e.g. the schedule re-arm must find a worker to fire against.
      for (const hook of [...this.reconnectHooks]) {
        hook();
      }

      if (oldConnection !== undefined) {
        await closeQuietly(() => oldConnection.close(), this.logger);
      }
    } finally {
      this.reconnecting = false;
    }
  }

  private calculateBackoff(): number {
    if (this.consecutiveFails === 0) {
      return 0;
    }
    const backoff = 2 ** (this.consecutiveFails - 1) * 1_000;
    return Math.min(backoff, RECONNECT_BACKOFF_CAP_MS);
  }

  private async restartWorkers(): Promise<boolean> {
    this.logger.info("Stopping old workers", {
      worker_count: this.workers.length,
    });
    await this.shutdownWorkers();
    if (this.nativeConnection !== undefined) {
      // The old NativeConnection is bound to the dead server; workers get
      // a fresh one.
      await closeQuietly(() => this.nativeConnection!.close(), this.logger);
      this.nativeConnection = undefined;
    }
    this.logger.info("Creating and starting new workers");
    try {
      await this.createAndRunWorkers();
      this.logger.info("Workers restarted successfully", {
        worker_count: this.workers.length,
      });
      return true;
    } catch (error) {
      // A worker failure never breaks the reconnect — the next monitor
      // tick tries again, either by reconnecting or by retrying the workers.
      this.logger.warn("Failed to restart workers", {
        error: errorMessage(error),
      });
      return false;
    }
  }

  private async createAndRunWorkers(): Promise<void> {
    // Before the connect: the first native connect creates the SDK's
    // Runtime, after which its logger can no longer be installed.
    processSdkLogBridge.attach(this.logger);
    const nativeConnection = await NativeConnection.connect({
      address: this.hostPort,
      ...this.connectionSecurity,
    });
    this.nativeConnection = nativeConnection;

    const deps: WorkerFactoryDeps = {
      createWorker: (options) => {
        // Widening the exactly-one union to the SDK's optional pair keeps
        // the spread below assignable without a per-variant Worker.create
        // call.
        const workflows: Pick<
          WorkerOptions,
          "workflowsPath" | "workflowBundle"
        > = options.workflows;
        return Worker.create({
          connection: nativeConnection,
          namespace: this.namespace,
          taskQueue: options.taskQueue,
          activities: options.activities,
          ...workflows,
          // The decode-only codec chain, wired here for EVERY worker (the
          // module header's choke-point note): workflow tasks replay
          // history containing runner-encrypted activity results, so each
          // worker's converter must match the client's.
          ...(this.payloadCodecs.length > 0
            ? { dataConverter: { payloadCodecs: this.payloadCodecs } }
            : {}),
        });
      },
      client: () => {
        if (this.client === undefined) {
          throw new Error(
            "Temporal client requested before any connection succeeded (boot ordering bug)",
          );
        }
        return this.client;
      },
    };

    // Each worker is tracked THE MOMENT it starts (not after the whole
    // loop): a later factory throwing must leave the earlier workers
    // stoppable by shutdownWorkers/close — an untracked running worker
    // polls forever.
    this.workers = [];
    for (const factory of this.workerFactories) {
      const worker = await factory(deps);
      const taskQueue = worker.options.taskQueue;
      this.logger.info("Temporal worker started", { task_queue: taskQueue });
      // run() resolves on graceful shutdown and rejects on fatal worker
      // errors; a rejection is logged and left to the health monitor (a
      // dead worker is recreated by the next reconnect). ERROR level with
      // the queue identity, deliberately: a PERMANENT death (the
      // dual-module-instance class) re-dies on every recreate while the
      // worker still reports RUNNING — this line is the only signal.
      const runPromise = worker.run().catch((error: unknown) => {
        this.logger.error("Temporal worker stopped with error", {
          task_queue: taskQueue,
          error: errorMessage(error),
        });
      });
      this.workers.push({ worker, runPromise });
    }
  }

  private async shutdownWorkers(): Promise<void> {
    for (const { worker } of this.workers) {
      try {
        worker.shutdown();
      } catch {
        // Already stopped — shutdown on a non-running worker throws in the
        // TS SDK, and idempotence is what the reconnect path needs here.
      }
    }
    await Promise.all(this.workers.map(({ runPromise }) => runPromise));
    this.workers = [];
    this.workersRunning = false;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function closeQuietly(
  close: () => Promise<void>,
  logger: Logger,
): Promise<void> {
  try {
    await close();
  } catch (error) {
    logger.warn("Error closing Temporal connection", {
      error: errorMessage(error),
    });
  }
}
