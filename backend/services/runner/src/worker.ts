/**
 * Temporal worker setup for the unified runner service.
 *
 * The runner polls ACTIVITY tasks only, on its one queue, and registers no
 * workflow: every workflow is the server's, which schedules the runner's
 * activities on this queue (the connect listing's workflow moved to the
 * server in 2026-11). A worker that serves workflow tasks keeps state per
 * workflow on a sticky queue of its own, which a runner reaching Temporal
 * through the Stigmer server (temporal-lane.ts) cannot be given.
 */

import { NativeConnection, Worker, type ActivityInterceptorsFactory } from "@temporalio/worker";
import type { PayloadCodec } from "@temporalio/common";
import type { Config } from "./config.js";
import { telemetrySettings } from "./otel-export.js";
import { THROUGH_SERVER_ACTIVITY_POLLS, type TemporalLane } from "./temporal-lane.js";
import { runCredentialActivityInterceptor } from "./interceptors/run-credential-activity.js";
import { heartbeatWorkerOptions } from "./shared/heartbeat.js";

export interface WorkerActivities {
  [key: string]: (...args: any[]) => Promise<unknown>;
}

export interface StartWorkerOptions {
  config: Config;
  activities: WorkerActivities;
  /** Ordered codec chain from createPayloadCodecs (order is load-bearing). */
  payloadCodecs?: PayloadCodec[];
  /** How the worker reaches Temporal (temporal-lane.ts). */
  lane: TemporalLane;
  /**
   * The control-plane token as it stands now, read on every connection
   * try. Behind the server the token is the Temporal API key and it is
   * renewed while the runner waits for Temporal to answer, so a try must
   * present the current token, not the one the lane was decided with at
   * boot: past the boot token's lifetime the server's door refuses it
   * (PERMISSION_DENIED) and no later try could ever connect. Ignored on
   * a direct lane, whose key is its own setting.
   */
  currentToken?: () => string | null | undefined;
}

/**
 * The worker and the connection it polls on. The caller owns both: it runs
 * and shuts down the worker, then closes the connection once `run()` has
 * resolved (the SDK refuses to close a connection a worker still holds).
 */
export interface StartedWorker {
  readonly worker: Worker;
  readonly connection: NativeConnection;
}

export async function startWorker(opts: StartWorkerOptions): Promise<StartedWorker> {
  const { config, activities, payloadCodecs, lane, currentToken } = opts;

  const connection = await connectToTemporal(config.temporalAddress, () => {
    const token = lane.kind === "through-server" ? currentToken?.()?.trim() : undefined;
    return NativeConnection.connect({
      address: config.temporalAddress,
      ...lane.connection,
      ...(token ? { apiKey: token } : {}),
    });
  });

  // The run credential (shared/run-credential.ts): the activity interceptor
  // enters the credential a dispatch carries for the client to present.
  // Always on; inert without a credential.
  const activityInterceptors: ActivityInterceptorsFactory[] = [runCredentialActivityInterceptor];

  const telemetry = telemetrySettings();
  if (telemetry.traces.enabled) {
    const { OpenTelemetryActivityInboundInterceptor } = await import(
      "@temporalio/interceptors-opentelemetry"
    );
    activityInterceptors.push(
      (ctx) => ({ inbound: new OpenTelemetryActivityInboundInterceptor(ctx) }),
    );
    console.log("Temporal OpenTelemetry activity interceptor enabled");
  }

  const worker = await Worker.create({
    connection,
    namespace: config.temporalNamespace,
    taskQueue: config.taskQueue,
    activities,
    maxConcurrentActivityTaskExecutions: config.maxConcurrentActivities,
    // Behind the server, a fixed few polls: the server bounds what one
    // sandbox may hold open (temporal-lane.ts). Stated as the poller
    // behaviour, the one option the SDK reads: 1.16.2 ignores
    // `maxConcurrentActivityTaskPolls` and opens up to ten (stigmer#2982).
    ...(lane.kind === "through-server"
      ? {
          activityTaskPollerBehavior: {
            type: "simple-maximum",
            maximum: THROUGH_SERVER_ACTIVITY_POLLS,
          },
        }
      : {}),
    // In-flight turns yield at a step boundary within it (`Config.drainGraceMs`).
    shutdownGraceTime: config.drainGraceMs,
    // A pause reaches a turn on its next heartbeat; sent within seconds.
    ...heartbeatWorkerOptions,
    dataConverter: payloadCodecs?.length ? { payloadCodecs } : undefined,
    interceptors: { activity: activityInterceptors },
  });

  return { worker, connection };
}

/** The longest wait between connection tries, the server's own cap. */
const CONNECT_RETRY_CAP_MS = 30_000;

/**
 * Connect to Temporal, waiting for it to answer instead of crashing.
 *
 * The runner and Temporal usually come up together — a fresh install, a
 * Temporal upgrade, a machine rebooting — so a refused first connection is
 * the normal case, not a fatal one: without the wait an orchestrator
 * restarts the runner again and again until Temporal is up. The delays are
 * the server's (`calculateBackoff` in stigmer-server's temporal manager):
 * 1 second, then 2, 4, 8, 16, and then every 30 seconds, for as long as it
 * takes. Every failure is retried the same way, whatever its cause; the
 * warning on each try is how an operator finds a wrong address or a bad
 * certificate. Stopping the runner while it waits needs nothing here: the
 * signal handlers are installed only once the worker exists, so the
 * default handling ends the process straight away.
 */
async function connectToTemporal(
  address: string,
  connect: () => Promise<NativeConnection>,
  wait: (ms: number) => Promise<void> = (ms) =>
    new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<NativeConnection> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await connect();
    } catch (err) {
      const waitMs = Math.min(2 ** (attempt - 1) * 1_000, CONNECT_RETRY_CAP_MS);
      const message = err instanceof Error ? err.message : String(err);
      console.warn(
        `Temporal at ${address} is not answering (try ${attempt}): ${message}; trying again in ${waitMs / 1_000}s`,
      );
      await wait(waitMs);
    }
  }
}
