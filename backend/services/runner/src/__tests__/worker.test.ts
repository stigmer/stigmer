/**
 * Pins what startWorker hands Temporal: it waits for Temporal to answer
 * instead of crashing when the two start together, retrying on the server's
 * backoff and warning on each failed try; an ACTIVITY worker only (no
 * workflow code at all), the run credential's activity interceptor on every
 * worker (the dispatch's input key is the credential's one channel) and
 * OpenTelemetry's beside it when traces export, the lane's connection
 * options (temporal-lane.ts) with a fixed poll count behind the server, and
 * the heartbeat throttle a cancellation is delivered within
 * (`shared/heartbeat.ts`). NativeConnection and Worker are mocked; the
 * connection and worker the SDK returns are handed back unchanged. The poll
 * count is read where the SDK's native core reads it, through the SDK's own
 * option compiler (unmocked): an option the SDK ignores passes a check on
 * the object handed to `Worker.create` (stigmer#2982).
 */
import { compileWorkerOptions, toNativeWorkerOptions } from "@temporalio/worker/lib/worker-options.js";
import type { WorkerOptions } from "@temporalio/worker";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sdk = vi.hoisted(() => ({
  connection: { kind: "connection" },
  worker: { kind: "worker" },
  connect: vi.fn(),
  create: vi.fn(),
}));

vi.mock("@temporalio/worker", () => ({
  NativeConnection: { connect: sdk.connect },
  Worker: { create: sdk.create },
}));

import type { Config } from "../config.js";
import { runCredentialActivityInterceptor } from "../interceptors/run-credential-activity.js";
import { CANCELLATION_PULSE_MS } from "../shared/heartbeat.js";
import { startWorker, type WorkerActivities } from "../worker.js";
import { resetTelemetrySettingsForTests } from "../otel-export.js";
import { THROUGH_SERVER_ACTIVITY_POLLS, type TemporalLane } from "../temporal-lane.js";

const direct: TemporalLane = { kind: "direct", connection: {} };

const config = {
  temporalAddress: "127.0.0.1:7233",
  temporalConnection: {},
  temporalNamespace: "default",
  taskQueue: "stigmer_runner",
  maxConcurrentActivities: 4,
  drainGraceMs: 30_000,
} as unknown as Config;

const activities: WorkerActivities = {
  ExecuteClaude: async () => ({}),
  ExecuteDeepAgent: async () => ({}),
};

describe("startWorker", () => {
  let otelEndpoint: string | undefined;

  beforeEach(() => {
    otelEndpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
    delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
    resetTelemetrySettingsForTests();
    sdk.connect.mockReset().mockResolvedValue(sdk.connection);
    sdk.create.mockReset().mockResolvedValue(sdk.worker);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    if (otelEndpoint === undefined)
      delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
    else process.env.OTEL_EXPORTER_OTLP_ENDPOINT = otelEndpoint;
  });

  it("waits for Temporal instead of crashing when the connection is refused", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    sdk.connect
      .mockRejectedValueOnce(new Error("tcp connect error"))
      .mockRejectedValueOnce(new Error("tcp connect error"))
      .mockResolvedValue(sdk.connection);

    const started = startWorker({ config, activities, lane: direct });
    await vi.advanceTimersByTimeAsync(0);
    expect(sdk.connect).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      "Temporal at 127.0.0.1:7233 is not answering (try 1): tcp connect error; trying again in 1s",
    );

    await vi.advanceTimersByTimeAsync(1_000);
    expect(sdk.connect).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledWith(
      "Temporal at 127.0.0.1:7233 is not answering (try 2): tcp connect error; trying again in 2s",
    );

    await vi.advanceTimersByTimeAsync(2_000);
    await expect(started).resolves.toEqual({ worker: sdk.worker, connection: sdk.connection });
    expect(sdk.connect).toHaveBeenCalledTimes(3);
    expect(sdk.create).toHaveBeenCalledTimes(1);
  });

  it("stops growing the wait at 30 seconds however long Temporal stays down", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (let i = 0; i < 7; i++)
      sdk.connect.mockRejectedValueOnce(new Error("tcp connect error"));
    sdk.connect.mockResolvedValue(sdk.connection);

    const started = startWorker({ config, activities, lane: direct });
    // 1 + 2 + 4 + 8 + 16 + 30 + 30 seconds of waiting, then the eighth try.
    await vi.advanceTimersByTimeAsync(91_000);
    await expect(started).resolves.toEqual({ worker: sdk.worker, connection: sdk.connection });
    expect(sdk.connect).toHaveBeenCalledTimes(8);
    const waits = warn.mock.calls.map(([line]) => /trying again in (\d+)s/.exec(line as string)?.[1]);
    expect(waits).toEqual(["1", "2", "4", "8", "16", "30", "30"]);
  });

  it("presents a token renewed while waiting as the next try's API key behind the server", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    sdk.connect
      .mockRejectedValueOnce(new Error("PERMISSION_DENIED"))
      .mockResolvedValue(sdk.connection);
    let token: string | null = "boot-token";

    const started = startWorker({
      config,
      activities,
      lane: { kind: "through-server", connection: { apiKey: "boot-token", tls: false } },
      currentToken: () => token,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(sdk.connect).toHaveBeenNthCalledWith(1, {
      address: "127.0.0.1:7233",
      apiKey: "boot-token",
      tls: false,
    });

    // The renewal lands while the wait runs; the boot token then expires.
    token = "renewed-token";
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(started).resolves.toEqual({ worker: sdk.worker, connection: sdk.connection });
    expect(sdk.connect).toHaveBeenNthCalledWith(2, {
      address: "127.0.0.1:7233",
      apiKey: "renewed-token",
      tls: false,
    });
  });

  it("adds OpenTelemetry's activity interceptor when the settings export traces", async () => {
    process.env.OTEL_EXPORTER_OTLP_ENDPOINT = "http://127.0.0.1:4318";
    resetTelemetrySettingsForTests();
    vi.spyOn(console, "log").mockImplementation(() => {});
    await startWorker({ config, activities, lane: direct });
    const options = sdk.create.mock.calls[0]![0] as { interceptors: { activity: unknown[] } };
    expect(options.interceptors.activity).toHaveLength(2);
    resetTelemetrySettingsForTests();
  });

  it("registers the run credential's activity interceptor alone without OpenTelemetry", async () => {
    const started = await startWorker({ config, activities, lane: direct });

    expect(sdk.connect).toHaveBeenCalledWith({ address: "127.0.0.1:7233" });
    expect(sdk.create).toHaveBeenCalledTimes(1);
    const options = sdk.create.mock.calls[0]![0];
    expect(options.interceptors).toEqual({
      activity: [runCredentialActivityInterceptor],
    });
    expect(options.dataConverter).toBeUndefined();
    expect(started).toEqual({ worker: sdk.worker, connection: sdk.connection });
  });

  it("serves activities only, on the configured queue, with the codec chain", async () => {
    const codec = { encode: async () => [], decode: async () => [] };
    await startWorker({ config, activities, payloadCodecs: [codec], lane: direct });

    const options = sdk.create.mock.calls[0]![0];
    expect(options.workflowBundle).toBeUndefined();
    expect(options.workflowsPath).toBeUndefined();
    expect(options.activityTaskPollerBehavior).toBeUndefined();
    expect(options.taskQueue).toBe("stigmer_runner");
    expect(options.namespace).toBe("default");
    expect(options.maxConcurrentActivityTaskExecutions).toBe(4);
    expect(options.activities).toBe(activities);
    expect(options.dataConverter).toEqual({ payloadCodecs: [codec] });
  });

  it("sends a heartbeat within the cancellation pulse, so a pause reaches a running turn in seconds", async () => {
    await startWorker({ config, activities, lane: direct });

    const options = sdk.create.mock.calls[0]![0];
    expect(options.maxHeartbeatThrottleInterval).toBe(CANCELLATION_PULSE_MS);
  });

  it("connects with the lane's options and polls a fixed few behind the server", async () => {
    await startWorker({
      config,
      activities,
      lane: { kind: "through-server", connection: { apiKey: "tok", tls: false } },
    });
    expect(sdk.connect).toHaveBeenCalledWith({ address: "127.0.0.1:7233", apiKey: "tok", tls: false });
    expect(nativeActivityPollers(sdk.create.mock.calls[0]![0])).toEqual({
      type: "simple-maximum",
      maximum: THROUGH_SERVER_ACTIVITY_POLLS,
    });
  });
});

/** The activity poller behaviour the SDK's native core receives for these worker options. */
function nativeActivityPollers(options: WorkerOptions): unknown {
  const quiet = { log() {}, trace() {}, debug() {}, info() {}, warn() {}, error() {} };
  const meter = {
    createCounter: () => ({ add() {} }),
    createHistogram: () => ({ record() {} }),
    createGauge: () => ({ set() {} }),
    withTags() {
      return meter;
    },
  };
  // The compiler's logger and meter parameters are the SDK's internal types.
  const compiled = compileWorkerOptions(
    options,
    quiet as unknown as Parameters<typeof compileWorkerOptions>[1],
    meter as unknown as Parameters<typeof compileWorkerOptions>[2],
  );
  // `Worker.create` stamps a build id before this step; its value is not read here.
  return toNativeWorkerOptions({ ...compiled, buildId: "test" }).activityTaskPollerBehavior;
}
