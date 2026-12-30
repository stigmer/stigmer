/**
 * TemporalManager lifecycle tests — pins the shutdown race and the
 * partial-start tracking, the availability posture, and the worker-construction
 * capability:
 *
 *   - close() racing an in-flight reconnect must NOT resurrect the
 *     manager (fresh dial discarded; no workers recreated; no hooks
 *     fired after shutdown) — the manager re-checks `closed` across every
 *     await;
 *   - a worker factory throwing mid-loop must leave the already-started
 *     workers TRACKED so close() can stop them (an untracked poller
 *     lives forever);
 *   - the availability posture: getClient() is undefined only until
 *     the first successful connect;
 *   - both connections, the client's and the workers' native one, carry
 *     the configured connection security (TLS and API key) beside the
 *     address, and a plaintext manager passes neither;
 *   - deps.createWorker builds through THIS package's Worker.create with
 *     the manager's connection, namespace, and codec chain pre-wired
 *     (factories never see the NativeConnection);
 *   - a worker's run() rejection logs at ERROR with its queue identity
 *     (a permanent death re-dies on every recreate while the worker
 *     reports RUNNING — the log line is the only signal);
 *   - the manager's logger is attached to the SDK log bridge before
 *     every native connect, first start and reconnect alike (#1037: the
 *     first native connect creates the Runtime, after which its logger
 *     cannot be installed);
 *   - the boot schedule (#2178): initialConnect() makes exactly one dial,
 *     so an absent engine costs boot one dial window, and a healthy one is
 *     connected before it resolves; while the engine has never connected,
 *     the monitor makes the initial schedule's remaining attempts at 1s
 *     and 2s through the reconnect path (workers recreated, each hook
 *     fired once), then falls back to its own cadence; close() inside
 *     that window leaves no timer and adopts nothing.
 *   - a healthy connection without workers retries the failed start on each
 *     health check, without another dial or reconnect hook, and a retry that
 *     crosses close() stops the workers and native connection it started.
 *   - a reconnect whose worker restart fails is retried on the next healthy
 *     check with no further dial or hook; a healthy reconnect's workers are
 *     not recreated on later checks; and a health check that resolves after
 *     close() starts no worker and opens no native connection.
 *
 * The manager's private dial, the SDK's NativeConnection/Worker.create and
 * the process SDK log bridge are stubbed (module mock + private-seam
 * override), so no test here creates the native Runtime: the real connect
 * path is proven end-to-end by local-execution; these tests pin the
 * manager's OWN state machine and wiring, which only misbehave in windows
 * no live harness can schedule deterministically.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { createLogger, type Logger } from "../../boot/logger.js";
import { TemporalManager, type WorkerFactory } from "../manager.js";

const sdkSpy = vi.hoisted(() => ({
  /** Options of every Worker.create call, in order. */
  createCalls: [] as Record<string, unknown>[],
  /** The connection object the mocked NativeConnection.connect returned last. */
  lastConnection: undefined as unknown,
  /** Number of NativeConnection.close calls. */
  nativeCloseCalls: 0,
  /** A gate a test can hold NativeConnection.connect behind. */
  nativeConnectGate: undefined as Promise<void> | undefined,
  /** Options of every NativeConnection.connect and Connection.connect call. */
  nativeConnectCalls: [] as Record<string, unknown>[],
  clientConnectCalls: [] as Record<string, unknown>[],
  /** Bridge attaches and native connects, in the order they happened. */
  order: [] as Array<"attach" | "native-connect">,
  /** The logger of every SDK log bridge attach, in order. */
  attachedLoggers: [] as unknown[],
}));

vi.mock("../sdk-logger.js", () => ({
  processSdkLogBridge: {
    attach: (logger: unknown) => {
      sdkSpy.order.push("attach");
      sdkSpy.attachedLoggers.push(logger);
    },
  },
}));

vi.mock("@temporalio/client", async (importOriginal) => {
  const original = await importOriginal<typeof import("@temporalio/client")>();
  return {
    ...original,
    Connection: {
      connect: async (options: Record<string, unknown>) => {
        sdkSpy.clientConnectCalls.push(options);
        return {
          close: async () => {},
          healthService: { check: async () => ({ status: 1 }) },
        };
      },
    },
    Client: class {
      constructor(readonly options: Record<string, unknown>) {}
    },
  };
});

vi.mock("@temporalio/worker", async (importOriginal) => {
  const original = await importOriginal<typeof import("@temporalio/worker")>();
  return {
    ...original,
    NativeConnection: {
      connect: async (options: Record<string, unknown>) => {
        sdkSpy.nativeConnectCalls.push(options);
        sdkSpy.order.push("native-connect");
        if (sdkSpy.nativeConnectGate !== undefined) {
          await sdkSpy.nativeConnectGate;
        }
        const connection = {
          close: async () => {
            sdkSpy.nativeCloseCalls++;
          },
        };
        sdkSpy.lastConnection = connection;
        return connection;
      },
    },
    Worker: {
      create: async (options: Record<string, unknown>) => {
        sdkSpy.createCalls.push(options);
        let release: (() => void) | undefined;
        const done = new Promise<void>((resolve) => {
          release = resolve;
        });
        return {
          options: { taskQueue: options["taskQueue"] },
          run: () => done,
          shutdown: () => release?.(),
        };
      },
    },
  };
});

const silentLogger = createLogger({
  level: "error",
  pretty: false,
  write: () => {},
});

const managers: TemporalManager[] = [];
afterEach(async () => {
  sdkSpy.createCalls.length = 0;
  sdkSpy.lastConnection = undefined;
  sdkSpy.nativeCloseCalls = 0;
  sdkSpy.nativeConnectGate = undefined;
  sdkSpy.nativeConnectCalls.length = 0;
  sdkSpy.clientConnectCalls.length = 0;
  sdkSpy.order.length = 0;
  sdkSpy.attachedLoggers.length = 0;
  for (const manager of managers.splice(0)) {
    await manager.close();
  }
});

interface FakeWorkerRecord {
  shutdowns: number;
  runs?: number;
}

/** A Worker double: run() resolves when shutdown() is called. */
function fakeWorkerFactory(record: FakeWorkerRecord): WorkerFactory {
  return async () => {
    let release: (() => void) | undefined;
    const done = new Promise<void>((resolve) => {
      release = resolve;
    });
    return {
      options: { taskQueue: "fake-queue" },
      run: () => {
        record.runs = (record.runs ?? 0) + 1;
        return done;
      },
      shutdown: () => {
        record.shutdowns++;
        release?.();
      },
    } as unknown as Awaited<ReturnType<WorkerFactory>>;
  };
}

function newManager(
  factories: WorkerFactory[],
  options?: {
    logger?: typeof silentLogger;
    payloadCodecs?: ConstructorParameters<
      typeof TemporalManager
    >[0]["payloadCodecs"];
    connection?: ConstructorParameters<typeof TemporalManager>[0]["connection"];
  },
): TemporalManager {
  const manager = new TemporalManager({
    hostPort: "127.0.0.1:1",
    namespace: "default",
    connection: options?.connection ?? {},
    logger: options?.logger ?? silentLogger,
    payloadCodecs: options?.payloadCodecs ?? [],
    workerFactories: factories,
  });
  managers.push(manager);
  return manager;
}

/** Stubs the private dial seam with a controllable connection/client pair. */
function stubDial(
  manager: TemporalManager,
  impl: () => Promise<{ connection: unknown; client: unknown }>,
): void {
  (manager as unknown as { dial: typeof impl }).dial = impl;
}

/** A connection double the monitor's health check reads as SERVING. */
function healthyConnection(): unknown {
  return {
    close: async () => {},
    withDeadline: (_deadline: number, fn: () => Promise<unknown>) => fn(),
    healthService: { check: async () => ({ status: 1 }) },
  };
}

/**
 * Fails the first `failures` dials, then answers with a healthy pair;
 * `dials` counts every call.
 */
function flakyDial(failures: number): {
  readonly dial: () => Promise<{ connection: unknown; client: unknown }>;
  readonly dials: () => number;
} {
  let dials = 0;
  return {
    dial: async () => {
      dials++;
      if (dials <= failures) {
        throw new Error("connect ECONNREFUSED 127.0.0.1:1");
      }
      return { connection: healthyConnection(), client: { dial: dials } };
    },
    dials: () => dials,
  };
}

describe("TemporalManager close/reconnect race", () => {
  it("discards a dial that completes after close() — no resurrection, no hooks", async () => {
    const record: FakeWorkerRecord = { shutdowns: 0 };
    const manager = newManager([fakeWorkerFactory(record)]);
    let hookFired = false;
    manager.addReconnectHook(() => {
      hookFired = true;
    });

    let releaseDial: (() => void) | undefined;
    const dialGate = new Promise<void>((resolve) => {
      releaseDial = resolve;
    });
    const freshConnection = { closed: 0, close: async () => {} };
    freshConnection.close = async () => {
      freshConnection.closed++;
    };
    stubDial(manager, async () => {
      await dialGate;
      return { connection: freshConnection, client: {} };
    });

    // Drive attemptReconnection directly (the monitor path), then close()
    // while the dial is parked, then release the dial.
    const reconnectPromise = (
      manager as unknown as { attemptReconnection: () => Promise<void> }
    ).attemptReconnection();
    await manager.close();
    releaseDial!();
    await reconnectPromise;

    expect(manager.isConnected(), "a closed manager must stay down").toBe(
      false,
    );
    expect(
      manager.getClient(),
      "the fresh client must be discarded",
    ).toBeUndefined();
    expect(hookFired, "reconnect hooks must never fire after shutdown").toBe(
      false,
    );
    expect(
      freshConnection.closed,
      "the discarded dial's connection is closed",
    ).toBe(1);
    expect(record.shutdowns, "no workers may be created after close").toBe(0);
  });

  it("dials once while a reconnection is already in flight", async () => {
    const manager = newManager([]);
    let dials = 0;
    let releaseDial: (() => void) | undefined;
    const dialGate = new Promise<void>((resolve) => {
      releaseDial = resolve;
    });
    stubDial(manager, async () => {
      dials++;
      await dialGate;
      throw new Error("still down");
    });
    const reconnect = manager as unknown as {
      attemptReconnection: () => Promise<void>;
    };

    const first = reconnect.attemptReconnection();
    await reconnect.attemptReconnection();
    releaseDial!();
    await first;

    expect(dials, "the second attempt stands down while the first dials").toBe(
      1,
    );
  });
});

describe("TemporalManager worker tracking", () => {
  it("keeps already-started workers stoppable when a later factory throws", async () => {
    const record: FakeWorkerRecord = { shutdowns: 0 };
    const manager = newManager([
      fakeWorkerFactory(record),
      async () => {
        throw new Error("factory two exploded");
      },
    ]);
    stubDial(manager, async () => ({
      connection: { close: async () => {} },
      client: {},
    }));

    await manager.initialConnect();
    // startWorkers logs the factory failure as a warning…
    await manager.startWorkers();
    // …but the FIRST worker already started polling; close() must reach it.
    await manager.close();

    expect(
      record.shutdowns,
      "the started worker must be tracked and shut down despite the later factory failure",
    ).toBe(1);
  });
});

describe("TemporalManager availability posture", () => {
  it("getClient() is undefined until the first successful connect", async () => {
    const manager = newManager([]);
    expect(manager.getClient()).toBeUndefined();

    const client = { marker: "client-1" };
    stubDial(manager, async () => ({
      connection: { close: async () => {} },
      client,
    }));
    await manager.initialConnect();

    expect(manager.getClient()).toBe(client);
    expect(manager.isConnected()).toBe(true);
  });
});

describe("TemporalManager createWorker capability", () => {
  it("builds through this package's Worker.create with connection, namespace, and codecs pre-wired", async () => {
    const fakeCodec = { encode: async () => [], decode: async () => [] };
    const manager = newManager(
      [
        (deps) =>
          deps.createWorker({
            taskQueue: "capability-queue",
            activities: { doThing: async () => {} },
            workflows: { workflowsPath: "/tmp/workflows.js" },
          }),
      ],
      { payloadCodecs: [fakeCodec] },
    );
    stubDial(manager, async () => ({
      connection: { close: async () => {} },
      client: {},
    }));

    await manager.initialConnect();
    await manager.startWorkers();

    expect(sdkSpy.createCalls).toHaveLength(1);
    const created = sdkSpy.createCalls[0]!;
    expect(
      created["connection"],
      "the worker must be bound to the manager's own NativeConnection",
    ).toBe(sdkSpy.lastConnection);
    expect(created["namespace"]).toBe("default");
    expect(created["taskQueue"]).toBe("capability-queue");
    expect(created["workflowsPath"]).toBe("/tmp/workflows.js");
    expect(
      created["dataConverter"],
      "the decode-only codec chain must reach every worker (the choke point)",
    ).toEqual({ payloadCodecs: [fakeCodec] });
  });

  it("omits dataConverter when no codecs are configured (the SQLite-local shape)", async () => {
    const manager = newManager([
      (deps) =>
        deps.createWorker({
          taskQueue: "codecless-queue",
          activities: {},
          workflows: { workflowBundle: { code: "bundled" } },
        }),
    ]);
    stubDial(manager, async () => ({
      connection: { close: async () => {} },
      client: {},
    }));

    await manager.initialConnect();
    await manager.startWorkers();

    expect(sdkSpy.createCalls).toHaveLength(1);
    const created = sdkSpy.createCalls[0]!;
    expect("dataConverter" in created).toBe(false);
    expect(created["workflowBundle"]).toEqual({ code: "bundled" });
  });
});

describe("TemporalManager connection security", () => {
  it("spreads TLS and the API key into both the client's and the workers' connections", async () => {
    const security = {
      tls: { serverNameOverride: "temporal.internal" },
      apiKey: "api-key-1",
    };
    const manager = newManager([fakeWorkerFactory({ shutdowns: 0 })], {
      connection: security,
    });

    await manager.initialConnect();
    await manager.startWorkers();

    expect(sdkSpy.clientConnectCalls).toHaveLength(1);
    expect(sdkSpy.clientConnectCalls[0]).toMatchObject({
      address: "127.0.0.1:1",
      ...security,
    });
    expect(sdkSpy.nativeConnectCalls).toHaveLength(1);
    expect(sdkSpy.nativeConnectCalls[0]).toEqual({
      address: "127.0.0.1:1",
      ...security,
    });
  });

  it("passes neither for a plaintext manager", async () => {
    const manager = newManager([fakeWorkerFactory({ shutdowns: 0 })]);

    await manager.initialConnect();
    await manager.startWorkers();

    expect(sdkSpy.clientConnectCalls[0]).not.toHaveProperty("tls");
    expect(sdkSpy.clientConnectCalls[0]).not.toHaveProperty("apiKey");
    expect(sdkSpy.nativeConnectCalls[0]).toEqual({ address: "127.0.0.1:1" });
  });
});

describe("TemporalManager worker-death observability", () => {
  it("logs a run() rejection at ERROR with the dead worker's queue identity", async () => {
    const lines: string[] = [];
    const capturingLogger = createLogger({
      level: "error",
      pretty: false,
      write: (line) => {
        lines.push(line);
      },
    });
    const manager = newManager(
      [
        async () =>
          ({
            options: { taskQueue: "doomed-queue" },
            run: () => Promise.reject(new Error("poller exploded")),
            shutdown: () => {},
          }) as unknown as Awaited<ReturnType<WorkerFactory>>,
      ],
      { logger: capturingLogger },
    );
    stubDial(manager, async () => ({
      connection: { close: async () => {} },
      client: {},
    }));

    await manager.initialConnect();
    await manager.startWorkers();
    // The rejection is handled asynchronously; drain the microtask queue.
    await new Promise((resolve) => setImmediate(resolve));

    const death = lines.find((line) =>
      line.includes("Temporal worker stopped with error"),
    );
    expect(death, "the death must be logged").toBeDefined();
    expect(death).toContain('"level":"error"');
    expect(death).toContain('"task_queue":"doomed-queue"');
    expect(death).toContain("poller exploded");
  });
});

describe("TemporalManager SDK log routing (#1037)", () => {
  it("attaches its logger to the SDK log bridge before every native connect", async () => {
    const logger: Logger = createLogger({
      level: "error",
      pretty: false,
      write: () => {},
    });
    const manager = newManager([fakeWorkerFactory({ shutdowns: 0 })], {
      logger,
    });
    stubDial(manager, async () => ({
      connection: { close: async () => {} },
      client: {},
    }));

    await manager.initialConnect();
    await manager.startWorkers();
    await (
      manager as unknown as { attemptReconnection: () => Promise<void> }
    ).attemptReconnection();

    expect(sdkSpy.order).toEqual([
      "attach",
      "native-connect",
      "attach",
      "native-connect",
    ]);
    expect(sdkSpy.attachedLoggers).toEqual([logger, logger]);
  });
});

describe("TemporalManager boot schedule (#2178)", () => {
  afterEach(async () => {
    // Closed under the fake clock that armed their timers, before it goes.
    for (const manager of managers.splice(0)) {
      await manager.close();
    }
    vi.useRealTimers();
  });

  it("a refused first dial returns from initialConnect after one attempt", async () => {
    const manager = newManager([]);
    const dial = flakyDial(Number.POSITIVE_INFINITY);
    stubDial(manager, dial.dial);

    const started = Date.now();
    const connected = await manager.initialConnect();

    expect(connected).toBe(false);
    expect(dial.dials(), "boot makes one dial, never the whole schedule").toBe(
      1,
    );
    expect(
      Date.now() - started,
      "no retry sleep inside the awaited connect",
    ).toBeLessThan(500);
    expect(manager.getClient()).toBeUndefined();
  });

  it("a healthy first dial is connected before initialConnect resolves, and the monitor dials nothing more", async () => {
    vi.useFakeTimers({
      toFake: [
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "Date",
      ],
    });
    const record: FakeWorkerRecord = { shutdowns: 0 };
    let created = 0;
    const factory = fakeWorkerFactory(record);
    const manager = newManager([
      async (deps) => {
        created++;
        return factory(deps);
      },
    ]);
    const dial = flakyDial(0);
    stubDial(manager, dial.dial);

    const connected = await manager.initialConnect();
    expect(connected).toBe(true);
    expect(manager.isConnected()).toBe(true);
    expect(manager.getClient()).toEqual({ dial: 1 });
    await manager.startWorkers();
    manager.startHealthMonitor();
    await vi.advanceTimersByTimeAsync(31_000);

    expect(dial.dials(), "a healthy engine is never re-dialed").toBe(1);
    expect(created, "workers are started once, by startWorkers").toBe(1);
  });

  it("makes the remaining initial attempts at 1s and 2s through the reconnect path", async () => {
    vi.useFakeTimers({
      toFake: [
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "Date",
      ],
    });
    let created = 0;
    const factory = fakeWorkerFactory({ shutdowns: 0 });
    const manager = newManager([
      async (deps) => {
        created++;
        return factory(deps);
      },
    ]);
    let hooks = 0;
    manager.addReconnectHook(() => {
      hooks++;
    });
    const dial = flakyDial(2);
    stubDial(manager, dial.dial);

    expect(await manager.initialConnect()).toBe(false);
    await manager.startWorkers();
    manager.startHealthMonitor();

    await vi.advanceTimersByTimeAsync(999);
    expect(dial.dials(), "the second attempt waits the first backoff").toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(dial.dials(), "the second attempt runs at 1s").toBe(2);
    expect(manager.isConnected()).toBe(false);

    await vi.advanceTimersByTimeAsync(1_999);
    expect(dial.dials(), "the third attempt waits the second backoff").toBe(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(dial.dials(), "the third attempt runs 2s later").toBe(3);

    expect(manager.isConnected()).toBe(true);
    expect(manager.getClient()).toEqual({ dial: 3 });
    expect(created, "the late connect creates the workers").toBe(1);
    expect(hooks, "each reconnect hook fires once on the late connect").toBe(1);

    await vi.advanceTimersByTimeAsync(31_000);
    expect(dial.dials(), "a connected engine is not re-dialed").toBe(3);
    expect(hooks).toBe(1);
  });

  it("falls back to the monitor's cadence once the initial schedule is spent", async () => {
    vi.useFakeTimers({
      toFake: [
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "Date",
      ],
    });
    const manager = newManager([]);
    const dial = flakyDial(Number.POSITIVE_INFINITY);
    stubDial(manager, dial.dial);

    await manager.initialConnect();
    manager.startHealthMonitor();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(dial.dials(), "three attempts on the initial schedule").toBe(3);

    await vi.advanceTimersByTimeAsync(11_999);
    expect(dial.dials(), "nothing more before the monitor's tick").toBe(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(dial.dials(), "the monitor's 15s tick dials next").toBe(4);
  });

  it("close() in the window leaves no timer and adopts nothing", async () => {
    vi.useFakeTimers({
      toFake: [
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "Date",
      ],
    });
    const manager = newManager([]);
    let hooks = 0;
    manager.addReconnectHook(() => {
      hooks++;
    });
    const dial = flakyDial(1);
    stubDial(manager, dial.dial);

    await manager.initialConnect();
    manager.startHealthMonitor();
    await manager.close();
    expect(vi.getTimerCount(), "close() clears the pending attempt").toBe(0);

    await vi.advanceTimersByTimeAsync(31_000);
    expect(dial.dials(), "no dial after close").toBe(1);
    expect(manager.getClient()).toBeUndefined();
    expect(hooks).toBe(0);
  });

  it("a scheduled dial that lands after close() is discarded, with no hook fired", async () => {
    vi.useFakeTimers({
      toFake: [
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "Date",
      ],
    });
    const manager = newManager([]);
    let hooks = 0;
    manager.addReconnectHook(() => {
      hooks++;
    });
    let dials = 0;
    let releaseDial: (() => void) | undefined;
    const dialGate = new Promise<void>((resolve) => {
      releaseDial = resolve;
    });
    let closes = 0;
    stubDial(manager, async () => {
      dials++;
      if (dials === 1) {
        throw new Error("connect ECONNREFUSED 127.0.0.1:1");
      }
      await dialGate;
      return {
        connection: {
          close: async () => {
            closes++;
          },
        },
        client: {},
      };
    });

    await manager.initialConnect();
    manager.startHealthMonitor();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(dials, "the scheduled attempt is dialing").toBe(2);
    await manager.close();
    releaseDial!();
    await vi.advanceTimersByTimeAsync(0);

    expect(manager.getClient(), "the late dial is not adopted").toBeUndefined();
    expect(closes, "its connection is closed").toBe(1);
    expect(hooks).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("TemporalManager worker retry after a failed start", () => {
  afterEach(async () => {
    // Close under the fake clock that armed any timers, before restoring it.
    for (const manager of managers.splice(0)) {
      await manager.close();
    }
    vi.useRealTimers();
  });

  it("starts workers on the next healthy check after the first start fails", async () => {
    vi.useFakeTimers({
      toFake: [
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "Date",
      ],
    });
    const record: FakeWorkerRecord = { shutdowns: 0 };
    const worker = fakeWorkerFactory(record);
    let attempts = 0;
    const manager = newManager([
      async (deps) => {
        attempts++;
        if (attempts === 1) {
          throw new Error("Namespace default is not found");
        }
        return worker(deps);
      },
    ]);
    let hooks = 0;
    manager.addReconnectHook(() => {
      hooks++;
    });
    const dial = flakyDial(0);
    stubDial(manager, dial.dial);

    expect(await manager.initialConnect()).toBe(true);
    await manager.startWorkers();
    expect(attempts).toBe(1);
    manager.startHealthMonitor();
    await vi.advanceTimersByTimeAsync(0);

    expect(attempts, "the immediate health check retries the start").toBe(2);
    expect(record.runs, "the recovered worker is polling").toBe(1);
    expect(dial.dials(), "recovery keeps the healthy client connection").toBe(
      1,
    );
    expect(hooks, "worker recovery is not a reconnection").toBe(0);
    expect(record.shutdowns, "the healthy retry stops no workers").toBe(0);
  });

  it("stops a partially started worker set before retrying all factories", async () => {
    vi.useFakeTimers({
      toFake: [
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "Date",
      ],
    });
    const firstRecord: FakeWorkerRecord = { shutdowns: 0 };
    const secondRecord: FakeWorkerRecord = { shutdowns: 0 };
    const firstWorker = fakeWorkerFactory(firstRecord);
    const secondWorker = fakeWorkerFactory(secondRecord);
    let secondAttempts = 0;
    const manager = newManager([
      (deps) => firstWorker(deps),
      async (deps) => {
        secondAttempts++;
        if (secondAttempts === 1) {
          throw new Error("Factory two exploded");
        }
        return secondWorker(deps);
      },
    ]);
    const dial = flakyDial(0);
    stubDial(manager, dial.dial);

    await manager.initialConnect();
    await manager.startWorkers();
    expect(firstRecord.runs, "the first factory started a worker").toBe(1);
    expect(
      secondRecord.runs ?? 0,
      "the failed start ran no second worker",
    ).toBe(0);
    expect(firstRecord.shutdowns, "the partial worker is still running").toBe(
      0,
    );

    manager.startHealthMonitor();
    await vi.advanceTimersByTimeAsync(0);

    expect(firstRecord.shutdowns, "the retry stops the partial worker").toBe(1);
    expect(
      sdkSpy.nativeCloseCalls,
      "the retry closes the failed start's native connection",
    ).toBe(1);
    expect(firstRecord.runs, "the first factory starts again").toBe(2);
    expect(secondRecord.runs, "the second factory starts after the retry").toBe(
      1,
    );
    expect(dial.dials(), "recovery keeps the healthy client connection").toBe(
      1,
    );
  });

  it("retries a failed start on each health check until it succeeds", async () => {
    vi.useFakeTimers({
      toFake: [
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "Date",
      ],
    });
    const lines: string[] = [];
    const logger = createLogger({
      level: "info",
      pretty: false,
      write: (line) => {
        lines.push(line);
      },
    });
    const record: FakeWorkerRecord = { shutdowns: 0 };
    const worker = fakeWorkerFactory(record);
    let attempts = 0;
    const manager = newManager(
      [
        async (deps) => {
          attempts++;
          if (attempts <= 2) {
            throw new Error("Namespace default is not found");
          }
          return worker(deps);
        },
      ],
      { logger },
    );
    const dial = flakyDial(0);
    stubDial(manager, dial.dial);

    await manager.initialConnect();
    await manager.startWorkers();
    manager.startHealthMonitor();
    await vi.advanceTimersByTimeAsync(0);
    expect(attempts, "the immediate check makes the first retry").toBe(2);
    expect(record.runs ?? 0, "a failed retry runs no worker").toBe(0);

    await vi.advanceTimersByTimeAsync(15_000);
    expect(attempts, "the next tick retries again").toBe(3);
    expect(record.runs, "the worker runs once the namespace is ready").toBe(1);
    expect(dial.dials(), "neither retry dialed a new client connection").toBe(
      1,
    );

    const retryWarnings = lines.filter((line) =>
      line.includes("Failed to restart workers"),
    );
    expect(retryWarnings).toHaveLength(1);
    expect(retryWarnings[0]).toContain("Namespace default is not found");
    const restarts = lines.filter((line) =>
      line.includes("Workers restarted successfully"),
    );
    expect(restarts).toHaveLength(1);
    expect(restarts[0]).toContain('"worker_count":1');

    await vi.advanceTimersByTimeAsync(31_000);
    expect(attempts, "a running worker set is not recreated").toBe(3);
    expect(record.runs).toBe(1);
  });

  it("does not overlap another health check or a reconnect with an in-flight retry", async () => {
    const record: FakeWorkerRecord = { shutdowns: 0 };
    const worker = fakeWorkerFactory(record);
    let attempts = 0;
    let releaseRetry: (() => void) | undefined;
    const retryGate = new Promise<void>((resolve) => {
      releaseRetry = resolve;
    });
    let signalRetryEntered: (() => void) | undefined;
    const retryEntered = new Promise<void>((resolve) => {
      signalRetryEntered = resolve;
    });
    const manager = newManager([
      async (deps) => {
        attempts++;
        if (attempts === 1) {
          throw new Error("Namespace default is not found");
        }
        signalRetryEntered!();
        await retryGate;
        return worker(deps);
      },
    ]);
    const dial = flakyDial(0);
    stubDial(manager, dial.dial);
    const lifecycle = manager as unknown as {
      checkAndReconnect: () => Promise<void>;
      attemptReconnection: () => Promise<void>;
    };

    await manager.initialConnect();
    await manager.startWorkers();
    const firstCheck = lifecycle.checkAndReconnect();
    const retryStarted = await Promise.race([
      retryEntered.then(() => "retrying" as const),
      firstCheck.then(() => "returned" as const),
    ]);
    expect(retryStarted, "the healthy check must enter the worker retry").toBe(
      "retrying",
    );
    await lifecycle.checkAndReconnect();
    await lifecycle.attemptReconnection();

    expect(attempts, "the concurrent checks start no second retry").toBe(2);
    expect(
      dial.dials(),
      "the reconnect attempt does not dial over the retry",
    ).toBe(1);

    releaseRetry!();
    await firstCheck;
    expect(record.runs, "the one in-flight retry starts the worker").toBe(1);
  });

  it("stops a worker started by a retry that finishes after close()", async () => {
    const record: FakeWorkerRecord = { shutdowns: 0 };
    const worker = fakeWorkerFactory(record);
    let attempts = 0;
    let releaseRetry: (() => void) | undefined;
    const retryGate = new Promise<void>((resolve) => {
      releaseRetry = resolve;
    });
    let signalRetryEntered: (() => void) | undefined;
    const retryEntered = new Promise<void>((resolve) => {
      signalRetryEntered = resolve;
    });
    const manager = newManager([
      async (deps) => {
        attempts++;
        if (attempts === 1) {
          throw new Error("Namespace default is not found");
        }
        signalRetryEntered!();
        await retryGate;
        return worker(deps);
      },
    ]);
    const dial = flakyDial(0);
    stubDial(manager, dial.dial);

    await manager.initialConnect();
    await manager.startWorkers();
    const healthCheck = (
      manager as unknown as { checkAndReconnect: () => Promise<void> }
    ).checkAndReconnect();
    const retryStarted = await Promise.race([
      retryEntered.then(() => "retrying" as const),
      healthCheck.then(() => "returned" as const),
    ]);
    expect(retryStarted, "the healthy check must enter the worker retry").toBe(
      "retrying",
    );

    const closing = manager.close();
    await closing;
    releaseRetry!();
    await healthCheck;

    expect(
      record.runs,
      "the retry started its worker after close finished",
    ).toBe(1);
    expect(record.shutdowns, "the retry stops the worker it started").toBe(1);
    expect(dial.dials(), "closing does not cause another dial").toBe(1);
  });

  it("closes a native connection that finishes connecting after close()", async () => {
    const record: FakeWorkerRecord = { shutdowns: 0 };
    const worker = fakeWorkerFactory(record);
    let attempts = 0;
    const manager = newManager([
      async (deps) => {
        attempts++;
        if (attempts === 1) {
          throw new Error("Namespace default is not found");
        }
        return worker(deps);
      },
    ]);
    const dial = flakyDial(0);
    stubDial(manager, dial.dial);

    await manager.initialConnect();
    await manager.startWorkers();
    expect(sdkSpy.nativeConnectCalls).toHaveLength(1);

    let releaseNativeConnect: (() => void) | undefined;
    sdkSpy.nativeConnectGate = new Promise<void>((resolve) => {
      releaseNativeConnect = resolve;
    });
    const healthCheck = (
      manager as unknown as { checkAndReconnect: () => Promise<void> }
    ).checkAndReconnect();
    await vi.waitFor(() => {
      expect(
        sdkSpy.nativeConnectCalls,
        "the retry opened a fresh native connection",
      ).toHaveLength(2);
    });
    expect(
      sdkSpy.nativeCloseCalls,
      "the retry closed the failed start's native connection",
    ).toBe(1);

    await manager.close();
    releaseNativeConnect!();
    await healthCheck;

    expect(record.runs, "the worker started after close() finished").toBe(1);
    expect(record.shutdowns, "the retry stopped that worker").toBe(1);
    expect(
      sdkSpy.nativeCloseCalls,
      "the retry closed the connection it created after close()",
    ).toBe(2);
    expect(dial.dials(), "closing did not trigger a client reconnect").toBe(1);
  });

  it("retries a reconnect's failed worker restart on the next healthy tick, with no further dial or hook", async () => {
    vi.useFakeTimers({
      toFake: [
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "Date",
      ],
    });
    const record: FakeWorkerRecord = { shutdowns: 0 };
    const worker = fakeWorkerFactory(record);
    let attempts = 0;
    const manager = newManager([
      async (deps) => {
        attempts++;
        if (attempts === 2) {
          throw new Error("Namespace default is not found");
        }
        return worker(deps);
      },
    ]);
    let serving = true;
    const firstConnection = {
      close: async () => {},
      withDeadline: (_deadline: number, fn: () => Promise<unknown>) => fn(),
      healthService: { check: async () => ({ status: serving ? 1 : 0 }) },
    };
    let dials = 0;
    stubDial(manager, async () => {
      dials++;
      return dials === 1
        ? { connection: firstConnection, client: { dial: dials } }
        : { connection: healthyConnection(), client: { dial: dials } };
    });
    let hooks = 0;
    manager.addReconnectHook(() => {
      hooks++;
    });

    expect(await manager.initialConnect()).toBe(true);
    await manager.startWorkers();
    expect(attempts, "the first start runs the worker").toBe(1);
    expect(record.runs, "the worker polls before the reconnect").toBe(1);

    manager.startHealthMonitor();
    await vi.advanceTimersByTimeAsync(0);
    expect(hooks, "a healthy check is not a reconnection").toBe(0);

    serving = false;
    await vi.advanceTimersByTimeAsync(15_000);

    expect(dials, "the unhealthy check dials the new connection").toBe(2);
    expect(
      attempts,
      "the reconnect's restart tries the factory again",
    ).toBe(2);
    expect(record.runs, "the failed restart runs no new worker").toBe(1);
    expect(hooks, "the reconnected server fires the hook once").toBe(1);

    await vi.advanceTimersByTimeAsync(15_000);

    expect(attempts, "the next healthy tick retries the worker start").toBe(3);
    expect(record.runs, "the retried restart runs the worker").toBe(2);
    expect(dials, "the retry keeps the reconnected client, no new dial").toBe(
      2,
    );
    expect(hooks, "a worker retry is not a reconnection").toBe(1);

    await vi.advanceTimersByTimeAsync(31_000);
    expect(attempts, "a running worker set is not recreated").toBe(3);
    expect(record.runs).toBe(2);
    expect(dials).toBe(2);
  });

  it("does not recreate the workers of a healthy reconnect on later health checks", async () => {
    vi.useFakeTimers({
      toFake: [
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "Date",
      ],
    });
    const record: FakeWorkerRecord = { shutdowns: 0 };
    const worker = fakeWorkerFactory(record);
    let attempts = 0;
    const manager = newManager([
      async (deps) => {
        attempts++;
        return worker(deps);
      },
    ]);
    let serving = true;
    const firstConnection = {
      close: async () => {},
      withDeadline: (_deadline: number, fn: () => Promise<unknown>) => fn(),
      healthService: { check: async () => ({ status: serving ? 1 : 0 }) },
    };
    let dials = 0;
    stubDial(manager, async () => {
      dials++;
      return dials === 1
        ? { connection: firstConnection, client: { dial: dials } }
        : { connection: healthyConnection(), client: { dial: dials } };
    });
    let hooks = 0;
    manager.addReconnectHook(() => {
      hooks++;
    });

    expect(await manager.initialConnect()).toBe(true);
    await manager.startWorkers();
    manager.startHealthMonitor();
    await vi.advanceTimersByTimeAsync(0);
    expect(attempts).toBe(1);
    expect(record.runs).toBe(1);

    serving = false;
    await vi.advanceTimersByTimeAsync(15_000);

    expect(dials, "the unhealthy check dials the new connection").toBe(2);
    expect(attempts, "the reconnect restarts the workers once").toBe(2);
    expect(record.runs, "the recreated worker polls").toBe(2);
    expect(record.shutdowns, "the old worker is stopped").toBe(1);
    expect(hooks, "the reconnect fires the hook once").toBe(1);

    await vi.advanceTimersByTimeAsync(31_000);

    expect(
      attempts,
      "the reconnected workers are not recreated on later healthy ticks",
    ).toBe(2);
    expect(record.runs).toBe(2);
    expect(record.shutdowns, "the running workers are not shut down again").toBe(
      1,
    );
    expect(dials, "no further dial after the reconnect").toBe(2);
  });

  it("starts no worker or native connection when a health check resolves after close()", async () => {
    const record: FakeWorkerRecord = { shutdowns: 0 };
    const worker = fakeWorkerFactory(record);
    let attempts = 0;
    const manager = newManager([
      async (deps) => {
        attempts++;
        if (attempts === 1) {
          throw new Error("Namespace default is not found");
        }
        return worker(deps);
      },
    ]);
    let releaseCheck: (() => void) | undefined;
    const checkGate = new Promise<void>((resolve) => {
      releaseCheck = resolve;
    });
    let signalCheckEntered: (() => void) | undefined;
    const checkEntered = new Promise<void>((resolve) => {
      signalCheckEntered = resolve;
    });
    const connection = {
      close: async () => {},
      withDeadline: (_deadline: number, fn: () => Promise<unknown>) => fn(),
      healthService: {
        check: async () => {
          signalCheckEntered!();
          await checkGate;
          return { status: 1 };
        },
      },
    };
    let dials = 0;
    stubDial(manager, async () => {
      dials++;
      return { connection, client: { dial: dials } };
    });

    await manager.initialConnect();
    await manager.startWorkers();
    expect(attempts, "the first start fails its factory").toBe(1);
    expect(sdkSpy.nativeConnectCalls).toHaveLength(1);

    const healthCheck = (
      manager as unknown as { checkAndReconnect: () => Promise<void> }
    ).checkAndReconnect();
    await checkEntered;

    await manager.close();
    releaseCheck!();
    await healthCheck;

    expect(attempts, "the retry starts no worker after close()").toBe(1);
    expect(
      sdkSpy.nativeConnectCalls,
      "no native connection opens after close()",
    ).toHaveLength(1);
    expect(dials, "no dial after close()").toBe(1);
    expect(record.runs ?? 0, "no worker runs after close()").toBe(0);
  });
});
