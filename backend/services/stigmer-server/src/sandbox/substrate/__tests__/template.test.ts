/**
 * Pins the shared template and its keeper (template.ts):
 *
 *   - the template runs the attach waiter behind its /readyz probe, holds
 *     only plain per-target settings (no runner secret, no token), gives the
 *     runner root's HOME (its user is the image's, which Substrate cannot
 *     set; the start script refuses one that is not root), mounts
 *     the workspace and the actor's own name, names no sandbox class or
 *     configuration (the WorkerPool chooses both), limits the runner to the
 *     settings' CPU and memory in Substrate's integer units, and keeps its
 *     golden snapshot on;
 *   - a snapshot keeps the volumes and the disk's changes, never memory: a
 *     woken sandbox finds the packages its Environment installed, so the
 *     install skips them (stigmer#3360), and starts a fresh runner, so no
 *     runner comes back with the secrets it slept with;
 *   - the agent's home is a durable volume of its own, named as the
 *     agent-sandbox driver names its claim, so a sleep keeps the agent's
 *     conversation and outputs as well as its workspace (stigmer#3349);
 *   - at the default settings its limits are exactly the 2 CPU and 2 GiB
 *     the template carried before they were settings, so an upgrade that
 *     sets neither keeps its template and its awake sandboxes; a changed
 *     CPU or memory names a new template;
 *   - it adds the runner's five capabilities to Substrate's default set and
 *     drops none, so the runner can run the agent as its own user and the
 *     waiter keeps port 80 (#2339);
 *   - HTTPS egress adds the gateway's trust bundle and points every tool's
 *     trust variable at it; off, neither is there;
 *   - its name is its content: the same input the same name, a new image a
 *     new name;
 *   - its name also carries the configuration's network lanes, which are
 *     no part of its content: an operator's cleartext destination
 *     narrowed, a platform HTTPS host changed, HTTPS egress off or a moved
 *     backend each name a new template, so a sandbox awake under the old
 *     lanes runs on another template (stigmer#2984);
 *   - a release server's release reaches the start script, and so names a
 *     new template; a development server adds nothing, so a re-pin between
 *     development builds keeps the template (stigmer/stigmer#1831);
 *   - it writes the runner's mode it is given (`cloud` for a composition
 *     hosting many organisations), which no operator setting overrides;
 *   - the keeper says once per process that an owner must grant the
 *     atespace's bindings when it may not write them;
 *   - the keeper tells its listeners once when it becomes ready and once
 *     when it is invalidated, and nothing after they stop listening;
 *   - the keeper prepares once however many callers wait, waits for the
 *     golden snapshot, recreates a failed template once and then fails, and
 *     gives up after its cap;
 *   - a golden actor that crashed (Substrate's GoldenActorCrashed, in
 *     0.6's short form and 1.0's longer one) is logged and thrown with
 *     where a refusing runner's own line is, by the template's label; any
 *     other golden error passes through as Substrate wrote it
 *     (stigmer/stigmer#1848).
 */
import { describe, expect, it } from "vitest";

import { createLogger } from "../../../boot/logger.js";
import type { SandboxDriverConfig } from "../../provisioner.js";
import {
  AGENT_HOME,
  RUNNER_CAPABILITIES,
  RUNNER_HOME,
  SERVER_RELEASE_ENV,
  waiterCommand,
} from "../../runner-launch.js";
import { FakeSubstrate } from "../__test-utils__/fake-gateway.js";
import {
  newSubstrateSettingsFromEnv,
  type SubstrateDriverSettings,
} from "../config.js";
import {
  ActorMetadataField,
  GoldenSnapshotMode,
  SnapshotFidelity,
} from "../gen/api/ateapi/v1/ateapi_pb.js";
import {
  buildRunnerTemplate,
  goldenFailureMessage,
  newTemplateKeeper,
} from "../template.js";

const silentLogger = createLogger({
  level: "error",
  pretty: false,
  write: () => {},
});

/** Substrate 0.6's golden error for a crashed golden actor, as it reads. */
const CRASHED_06 =
  "GoldenActorCrashed: golden actor crashed before its snapshot was taken";
/** The same crash on Substrate 1.0, which appends the actor's crash message. */
const CRASHED_10 = `${CRASHED_06}: gVisor sandbox exited`;
/** A golden error Substrate's own detail already explains. */
const INVALID = "GoldenActorInvalid: the golden actor's spec is invalid";
const REFUSAL_POINTER = (template: string) =>
  "If the runner refused to start (a runner layer from another release " +
  "than this server's, or a base image the layer cannot run), its " +
  "one-line reason is in the Substrate worker's log, in the runner " +
  `container's entry labelled ate.template.name=${template}.`;

const config: SandboxDriverConfig = {
  backendEndpoint: "http://stigmer.stigmer.svc:7234",
  mcpPublicEndpoint: "http://stigmer-mcp.stigmer.svc:8080",
  temporalNamespace: "default",
  runnerImage: `localhost:5001/runner@sha256:${"a".repeat(64)}`,
  runnerCommand: "unused",
  kubernetesNamespace: "unused",
  runnerEnv: { ANTHROPIC_BASE_URL: "http://fake-model.example:18555" },
  runnerSecretEnv: { ANTHROPIC_API_KEY: "sk-test" },
  serverRelease: "",
  artifactLane: false,
};

const settings: SubstrateDriverSettings = {
  apiEndpoint: "https://api.ate-system.svc:443",
  apiServerName: "",
  apiCaFile: "",
  apiTokenFile: "/unused",
  routerUrl: "http://router.example:18200",
  routerCaFile: "",
  routerServerName: "",
  routerClientCertFile: "",
  atespace: "stigmer",
  workerSelector: { workload: "stigmer" },
  httpsEgress: "all",
  extraHttpEgress: [],
  platformHttpsHosts: [],
  suspendAfterSeconds: 1800,
  sweepIntervalSeconds: 60,
  cpuMillicores: 2000,
  memoryMib: 2048,
};

function envOf(
  template: ReturnType<typeof buildRunnerTemplate>,
): Record<string, string> {
  return Object.fromEntries(
    (template.containers[0]?.env ?? []).map((e) => [e.name, e.value]),
  );
}

/** A template's volume by its name, never by its place in the list. */
function volumeNamed(
  template: ReturnType<typeof buildRunnerTemplate>,
  name: string,
): (typeof template.volumes)[number] {
  const volume = template.volumes.find((v) => v.name === name);
  if (volume === undefined) {
    throw new Error(`the template has no volume named ${name}`);
  }
  return volume;
}

describe("the template", () => {
  it("runs the waiter behind its probe with plain per-target settings only", () => {
    const template = buildRunnerTemplate({
      config,
      settings,
      runnerMode: "local",
    });
    const container = template.containers[0];
    expect(container?.command).toEqual(waiterCommand());
    expect(container?.image).toBe(config.runnerImage);
    expect(container?.wakeupProbe?.httpGet).toMatchObject({
      path: "/readyz",
      port: 80,
    });
    expect(container?.securityContext?.capabilities?.add).toEqual([
      ...RUNNER_CAPABILITIES,
    ]);
    expect(container?.securityContext?.capabilities?.drop).toEqual([]);
    const env = envOf(template);
    expect(env).toMatchObject({
      MODE: "local",
      STIGMER_BACKEND_ENDPOINT: "http://stigmer.stigmer.svc:7234",
      // The server's own address: its Temporal worker lane, never Temporal's.
      TEMPORAL_SERVICE_ADDRESS: "stigmer.stigmer.svc:7234",
      TEMPORAL_NAMESPACE: "default",
      WORKSPACE_ROOT_DIR: "/workspace",
      HOME: RUNNER_HOME,
      STIGMER_MCP_PUBLIC_ENDPOINT: "http://stigmer-mcp.stigmer.svc:8080",
      ANTHROPIC_BASE_URL: "http://fake-model.example:18555",
      STIGMER_SANDBOX_NAME_FILE: "/run/ate/actor-name",
    });
    for (const secret of [
      "ANTHROPIC_API_KEY",
      "STIGMER_TOKEN",
      "STIGMER_TEMPORAL_API_KEY",
      "STIGMER_TASK_QUEUE",
    ]) {
      expect(env).not.toHaveProperty(secret);
    }
    expect(Object.keys(env)).toEqual([...Object.keys(env)].sort());
  });

  it("hands a bucket-store server's runner its artifact lane, the server's own address, and a local-store server's none", () => {
    const lane = envOf(buildRunnerTemplate({ config: { ...config, artifactLane: true }, settings, runnerMode: "local" }));
    expect(lane["STIGMER_ARTIFACT_PROXY_ENDPOINT"]).toBe(config.backendEndpoint);
    const none = envOf(buildRunnerTemplate({ config, settings, runnerMode: "local" }));
    expect(none).not.toHaveProperty("STIGMER_ARTIFACT_PROXY_ENDPOINT");
    expect(none).not.toHaveProperty("STIGMER_PROXY_ENDPOINT");
  });

  it("mounts the workspace and the actor's name, and snapshots for the ladder", () => {
    const template = buildRunnerTemplate({
      config,
      settings: { ...settings, httpsEgress: "none" },
      runnerMode: "local",
    });
    expect(template.volumes.map((v) => v.name)).toEqual([
      "workspace",
      "agent-home",
      "system-info",
    ]);
    expect(volumeNamed(template, "system-info").systemInfo?.dataSources).toEqual([
      expect.objectContaining({
        actorMetadata: expect.objectContaining({
          items: [
            expect.objectContaining({
              field: ActorMetadataField.NAME,
              path: "actor-name",
            }),
          ],
        }),
      }),
    ]);
    // Substrate has no such field, and refuses one it does not know.
    expect(Object.keys(template)).not.toContain("sandboxConfig");
    // Substrate 1.0 refuses a template that names its own snapshot
    // location; its API server's --snapshot-location is the store.
    expect(template.snapshotConfig?.storageLocation).toBe("");
    expect(template.snapshotConfig?.goldenSnapshotConfig).toMatchObject({
      mode: GoldenSnapshotMode.ENABLED,
    });
    expect(template.workerSelector?.matchLabels).toEqual({
      workload: "stigmer",
    });
    expect(template.resources?.limits).toMatchObject({
      cpuMillicores: 2000n,
      memoryBytes: 2147483648n,
    });
  });

  it("snapshots the disk but never memory: a woken sandbox keeps its packages and starts a fresh runner", () => {
    // VOLUMES drops the root filesystem, so every wake installs the
    // Environment's packages again (stigmer#3360); MEMORY brings a runner
    // back with the secrets it slept with (driver.ts). ROOTFS keeps the
    // disk and cold-boots the waiter.
    const template = buildRunnerTemplate({
      config,
      settings,
      runnerMode: "local",
    });
    expect(template.snapshotConfig?.preferredFidelity).toBe(
      SnapshotFidelity.ROOTFS,
    );
  });

  it("keeps the agent's home on a durable volume of its own, at the agent's home", () => {
    // Without it, the agent's outputs, its set-aside context and (with a
    // local runner) its conversation are gone after a sleep (stigmer#3349).
    const template = buildRunnerTemplate({
      config,
      settings,
      runnerMode: "local",
    });
    const home = volumeNamed(template, "agent-home");
    expect(home.durableDir).toBeDefined();
    expect(volumeNamed(template, "workspace").durableDir).toBeDefined();
    expect(template.containers[0]?.volumeMounts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "workspace", mountPath: "/workspace" }),
        expect.objectContaining({ name: "agent-home", mountPath: AGENT_HOME }),
      ]),
    );
    expect(AGENT_HOME).toBe("/home/stigmer-agent");
  });

  it("limits each sandbox to the settings' CPU and memory", () => {
    const template = buildRunnerTemplate({
      config,
      settings: { ...settings, cpuMillicores: 1000, memoryMib: 1536 },
      runnerMode: "local",
    });
    expect(template.resources?.limits).toMatchObject({
      cpuMillicores: 1000n,
      memoryBytes: 1536n * 1024n * 1024n,
    });
  });

  it("keeps today's limits at the default settings, so an upgrade keeps its template", () => {
    // The limits the template carried as a constant before they were
    // settings. The name hashes the encoding (template.ts), so equal limits
    // with everything else equal is an equal name.
    const defaults = newSubstrateSettingsFromEnv({
      STIGMER_SANDBOX_SUBSTRATE_API_ENDPOINT: "https://api.ate-system.svc:443",
      STIGMER_SANDBOX_SUBSTRATE_API_TOKEN_FILE: "/unused",
      STIGMER_SANDBOX_SUBSTRATE_ROUTER_URL: "http://router.example:18200",
      STIGMER_SANDBOX_SUBSTRATE_ATESPACE: "stigmer",
      STIGMER_SANDBOX_SUBSTRATE_WORKER_SELECTOR: "workload=stigmer",
    });
    const template = buildRunnerTemplate({
      config,
      settings: defaults,
      runnerMode: "local",
    });
    expect(template.resources?.limits).toMatchObject({
      cpuMillicores: 2000n,
      memoryBytes: 2147483648n,
    });
  });

  it("with HTTPS egress: projects the gateway's trust bundle and points every tool at it", () => {
    const template = buildRunnerTemplate({
      config,
      settings,
      runnerMode: "local",
    });
    expect(
      volumeNamed(template, "system-info").systemInfo?.dataSources[0]
        ?.trustBundle,
    ).toMatchObject({
      names: ["egress-mitm.ate.dev"],
      path: "trust-bundle.pem",
    });
    const env = envOf(template);
    for (const name of [
      "NODE_EXTRA_CA_CERTS",
      "SSL_CERT_FILE",
      "GIT_SSL_CAINFO",
      "CURL_CA_BUNDLE",
      "REQUESTS_CA_BUNDLE",
    ]) {
      expect(env[name]).toBe("/run/ate/trust-bundle.pem");
    }
    const off = envOf(
      buildRunnerTemplate({
        config,
        settings: { ...settings, httpsEgress: "none" },
        runnerMode: "local",
      }),
    );
    expect(off).not.toHaveProperty("NODE_EXTRA_CA_CERTS");
  });

  it("writes the runner's mode it is given, which names a different template", () => {
    const local = buildRunnerTemplate({
      config,
      settings,
      runnerMode: "local",
    });
    const cloud = buildRunnerTemplate({
      config,
      settings,
      runnerMode: "cloud",
    });
    expect(envOf(cloud)["MODE"]).toBe("cloud");
    expect(envOf(local)["MODE"]).toBe("local");
    expect(cloud.metadata?.name).not.toBe(local.metadata?.name);
  });

  it("keeps the mode its own: an operator's runner setting cannot name it", () => {
    const template = buildRunnerTemplate({
      config: { ...config, runnerEnv: { ...config.runnerEnv, MODE: "cloud" } },
      settings,
      runnerMode: "local",
    });
    expect(envOf(template)["MODE"]).toBe("local");
  });

  it("is named by its content", () => {
    const a = buildRunnerTemplate({ config, settings, runnerMode: "local" })
      .metadata?.name;
    const b = buildRunnerTemplate({ config, settings, runnerMode: "local" })
      .metadata?.name;
    const c = buildRunnerTemplate({
      config: {
        ...config,
        runnerImage: `localhost:5001/runner@sha256:${"b".repeat(64)}`,
      },
      settings,
      runnerMode: "local",
    }).metadata?.name;
    expect(a).toMatch(/^stigmer-runner-[0-9a-f]{12}$/);
    expect(b).toBe(a);
    expect(c).not.toBe(a);
  });

  it("hands the start script a release server's release, and nothing for a development server", () => {
    const dev = buildRunnerTemplate({ config, settings, runnerMode: "local" });
    const released = buildRunnerTemplate({
      config: { ...config, serverRelease: "3.42.0" },
      settings,
      runnerMode: "local",
    });
    expect(envOf(dev)).not.toHaveProperty(SERVER_RELEASE_ENV);
    expect(envOf(released)[SERVER_RELEASE_ENV]).toBe("3.42.0");
    expect(released.metadata?.name).not.toBe(dev.metadata?.name);
  });
});

describe("the template's name, the network lanes (stigmer#2984) and each sandbox's size", () => {
  const nameOf = (
    c: SandboxDriverConfig,
    s: SubstrateDriverSettings,
  ): string | undefined =>
    buildRunnerTemplate({ config: c, settings: s, runnerMode: "local" })
      .metadata?.name;
  const wide = {
    ...settings,
    extraHttpEgress: [
      { host: "fake-model.example", port: 18555 },
      { host: "temporal-frontend.temporal.svc", port: 7233 },
    ],
    platformHttpsHosts: ["vertex.example.com"],
  };
  const base = nameOf(config, wide);

  it("keeps the name for the same configuration, and a development re-pin changes nothing", () => {
    expect(nameOf({ ...config }, { ...wide })).toBe(base);
    expect(nameOf({ ...config, serverRelease: "" }, wide)).toBe(base);
  });

  it("keeps the name across a regeneration of Substrate's stubs, so a new Substrate release restarts no sandbox", () => {
    // Literal names: the hash covers the template's binary encoding, which
    // regenerated stubs must leave byte for byte as it was for the same
    // fields set (stigmer/stigmer#3782).
    expect(nameOf(config, settings)).toBe("stigmer-runner-50f0879ed848");
    expect(base).toBe("stigmer-runner-b6e09df02d2c");
  });

  it.each([
    [
      "an operator's cleartext destination narrowed",
      config,
      { ...wide, extraHttpEgress: wide.extraHttpEgress.slice(0, 1) },
    ],
    [
      "a platform HTTPS host changed",
      config,
      { ...wide, platformHttpsHosts: ["foundry.example.com"] },
    ],
    ["HTTPS egress switched off", config, { ...wide, httpsEgress: "none" as const }],
    ["each sandbox's CPU changed", config, { ...wide, cpuMillicores: 1000 }],
    ["each sandbox's memory changed", config, { ...wide, memoryMib: 1024 }],
    [
      "the backend lane moved",
      { ...config, backendEndpoint: "http://stigmer.stigmer.svc:7300" },
      wide,
    ],
  ])("names a new template for %s", (_name, c, s) => {
    expect(nameOf(c, s)).not.toBe(base);
  });
});

describe("the keeper", () => {
  function keeper(substrate: FakeSubstrate, logger = silentLogger) {
    let t = 0;
    return newTemplateKeeper({
      gateway: substrate,
      template: buildRunnerTemplate({ config, settings, runnerMode: "local" }),
      logger,
      now: () => t,
      sleep: async (ms) => {
        t += ms;
      },
    });
  }

  it("says once per process that an owner must grant the atespace's bindings when it may not write them", async () => {
    const warnings: string[] = [];
    const logger = createLogger({
      level: "info",
      pretty: false,
      write: () => {},
      sink: (entry) => {
        if (entry.level === "warn") warnings.push(entry.message);
      },
    });
    const substrate = new FakeSubstrate();
    substrate.atespacePolicy = "denied";
    substrate.atespaceGrants = [
      { role: "editor", member: "user:system:serviceaccount:stigmer:stigmer-server" },
    ];
    const k = keeper(substrate, logger);
    await k.ready();
    k.invalidate();
    await k.ready();
    expect(substrate.calls.filter((c) => c.startsWith("ensureAtespace"))).toHaveLength(2);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/an owner of the atespace must grant/);
  });

  it("says when it granted the atespace's bindings", async () => {
    const infos: string[] = [];
    const logger = createLogger({
      level: "info",
      pretty: false,
      write: () => {},
      sink: (entry) => {
        if (entry.level === "info") infos.push(entry.message);
      },
    });
    const substrate = new FakeSubstrate();
    substrate.atespacePolicy = "added";
    await keeper(substrate, logger).ready();
    expect(infos).toContain(
      "Substrate atespace access policy granted this server's bindings",
    );
  });

  it("prepares once however many callers wait, and reports ready only after", async () => {
    const substrate = new FakeSubstrate();
    substrate.goldenPolls = 3;
    const k = keeper(substrate);
    expect(k.readyNow()).toBe(false);
    const [a, b] = await Promise.all([k.ready(), k.ready()]);
    expect(a).toBe(k.name);
    expect(b).toBe(k.name);
    expect(
      substrate.calls.filter((c) => c.startsWith("createTemplate")),
    ).toHaveLength(1);
    expect(k.readyNow()).toBe(true);
  });

  it("tells its listeners when it becomes ready and when it is invalidated, once each", async () => {
    const k = keeper(new FakeSubstrate());
    const seen: boolean[] = [];
    const stop = k.onReadyChange((ready) => seen.push(ready));
    await k.ready();
    await k.ready();
    k.invalidate();
    k.invalidate();
    stop();
    await k.ready();
    expect(seen).toEqual([true, false]);
  });

  it("recreates a template whose golden snapshot failed, once", async () => {
    const substrate = new FakeSubstrate();
    const k = keeper(substrate);
    substrate.goldenErrors.set(k.name, CRASHED_06);
    await expect(k.ready()).resolves.toBe(k.name);
    expect(
      substrate.calls.filter((c) => c.startsWith("deleteTemplate")),
    ).toHaveLength(1);
  });

  it("fails after the one recreation fails too, and a later call tries again", async () => {
    const substrate = new FakeSubstrate();
    const k = keeper(substrate);
    substrate.goldenErrors.set(k.name, CRASHED_06);
    const deleteTemplate = substrate.deleteTemplate.bind(substrate);
    substrate.deleteTemplate = async (t) => {
      await deleteTemplate(t);
      substrate.goldenErrors.set(k.name, INVALID);
    };
    await expect(k.ready()).rejects.toThrow(
      `Substrate template ${k.name} failed to publish its golden snapshot: ${INVALID}`,
    );
    expect(k.readyNow()).toBe(false);
  });

  it("logs and throws a crashed golden actor with where a refusing runner's line is", async () => {
    const logged: unknown[] = [];
    const logger = createLogger({
      level: "info",
      pretty: false,
      write: () => {},
      sink: (entry) => {
        if (
          entry.message ===
          "Substrate template failed its golden snapshot; recreating once"
        ) {
          logged.push(entry.fields?.["error"]);
        }
      },
    });
    const substrate = new FakeSubstrate();
    const k = keeper(substrate, logger);
    substrate.goldenErrors.set(k.name, CRASHED_06);
    const deleteTemplate = substrate.deleteTemplate.bind(substrate);
    substrate.deleteTemplate = async (t) => {
      await deleteTemplate(t);
      substrate.goldenErrors.set(k.name, CRASHED_06);
    };
    const expected = goldenFailureMessage(k.name, CRASHED_06);
    expect(expected).toContain(REFUSAL_POINTER(k.name));
    await expect(k.ready()).rejects.toThrow(expected);
    expect(logged).toEqual([expected]);
  });

  it("gives up when the golden snapshot never publishes", async () => {
    const substrate = new FakeSubstrate();
    substrate.goldenPolls = 1_000;
    await expect(keeper(substrate).ready()).rejects.toThrow(
      /did not publish its golden snapshot within 180 s/,
    );
  });
});

describe("a failed golden snapshot's message", () => {
  const template = "stigmer-runner-0123456789ab";

  it("says where a refusing runner's line is when the golden actor crashed", () => {
    expect(goldenFailureMessage(template, CRASHED_06)).toBe(
      `Substrate template ${template} failed to publish its golden snapshot: ` +
        `${CRASHED_06}. ${REFUSAL_POINTER(template)}`,
    );
  });

  it("reads the reason alone, so Substrate 1.0's longer detail says the same", () => {
    expect(goldenFailureMessage(template, CRASHED_10)).toBe(
      `Substrate template ${template} failed to publish its golden snapshot: ` +
        `${CRASHED_10}. ${REFUSAL_POINTER(template)}`,
    );
  });

  it("adds no second stop after a detail that ends with one", () => {
    expect(goldenFailureMessage(template, `${CRASHED_06}.`)).toBe(
      `Substrate template ${template} failed to publish its golden snapshot: ` +
        `${CRASHED_06}. ${REFUSAL_POINTER(template)}`,
    );
  });

  it("passes any other reason, or a text with none, through as Substrate wrote it", () => {
    for (const error of [
      INVALID,
      "golden actor crashed before its snapshot was taken",
      "GoldenActorCrashedSoon: not this reason",
    ]) {
      expect(goldenFailureMessage(template, error)).toBe(
        `Substrate template ${template} failed to publish its golden snapshot: ${error}`,
      );
    }
  });
});
