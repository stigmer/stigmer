/**
 * Pins the substrate driver's ensure state machine and lifecycle over a
 * fake Substrate (driver.ts), with no cluster and no real time:
 *
 *   - absent → the template prepared and awaited, the actor created, its
 *     egress policy written, resumed, attached by one push carrying the
 *     queue and exactly the secrets (never a plain setting);
 *   - the ensure's log line names the path it took from the first settled
 *     state it found (created, suspended, running, moved, crashed), never
 *     the arm it ended in, so a created sandbox is not counted as a wake
 *     from storage; a state in transition names nothing;
 *   - suspended → on another template, the current one waited for (as a
 *     create does) and the actor moved to it, a move Substrate refuses
 *     thrown as SandboxNotCarriedError with the actor left asleep and
 *     unpushed (stigmer#1843), but only once a fresh read shows the
 *     current template there and the actor still asleep: a template
 *     another server retired is prepared again and the move tried once
 *     more, and an actor being deleted fails as any ensure does; its policy repaired when missing, resumed,
 *     pushed: every wake is a fresh runner (the template keeps no memory,
 *     template.ts);
 *   - running → pushed only; on another template and only with the runner
 *     idle (the workflow's ensure), suspended, moved, woken and pushed, its
 *     volumes kept, the move logged from and to; a refused move there
 *     refuses too; `maintain` still leaves a refused sleeping sandbox on its
 *     own template without failing; crashed → reverted first; deleting →
 *     refused, and so is a state the driver has no word for; crashed for
 *     its memory → reverted, left asleep, unpushed and thrown as
 *     SandboxOutOfMemoryError (stigmer#3347), and the next ensure wakes it;
 *   - every wake, suspend and revert acts only on the actor read
 *     (Substrate's precondition, gateway.ts): a wake at the version the
 *     move left; a sandbox another server woke between the read and the
 *     wake is re-read and pushed, never counted as started here; a crash
 *     another server reverted between the read and the revert is re-read
 *     and woken; a guarded suspend acts at the version its guard judged,
 *     and one another server put to sleep and woke since is refused and
 *     thrown, left awake; its thaw names the uid alone, since this
 *     server's own suspend moves the version, and a thaw refused because
 *     the actor was made again started nothing here;
 *   - ABORTED → re-read, whether contention or a crash; no free worker →
 *     thrown at once; a sandbox larger than every worker → thrown at once
 *     as itself, never as no room, so nothing waits for room or puts
 *     another sandbox to sleep for it;
 *   - a running runner refusing rotated secrets keeps running;
 *   - a runner this process started that refuses a push as already
 *     attached elsewhere is suspended, and the ensure fails: at a wake, and
 *     at a later ensure when the waking one was cut short;
 *   - a waiter refusal throws with its code; a mismatched queue throws
 *     before any call;
 *   - one actor's operations never interleave;
 *   - deprovision, probe, reattach (a running sandbox only), and template
 *     retirement;
 *   - the lifecycle a composition's own sweep calls: a guarded suspend asks
 *     before the call from a fresh read and wakes the sandbox again when
 *     the sweep says it is no longer idle afterwards (a fresh runner, which
 *     the turn's own ensure pushes to); `maintain`
 *     repeats a stuck delete, writes no egress policy (an awake sandbox's
 *     is its next ensure's), moves only a sleeping sandbox
 *     off an older template, then retires, returning a sandbox whose upkeep fails (name, state,
 *     since when, error) in place of a warning of its own, and stopping before
 *     retirement when asked with what it gathered; `deleteByName` deletes only a name this driver
 *     gives (a leftover workflow-scope `sbx-wfx-` sandbox is refused before
 *     any gateway call, left for an operator), and with a guard asks it inside the actor's queue from a
 *     fresh read, so a sandbox a turn woke while the delete waited is
 *     skipped, never deleted; `prepare` readies the template and never
 *     rejects;
 *   - workers leaving: `draining` lists the workers once and, when none is
 *     draining, lists no actor; otherwise it names only the running
 *     sandboxes on a draining worker, each with when this process first saw
 *     that worker draining, kept across calls and forgotten once the worker
 *     is gone; a refused worker read answers empty and warns once, naming
 *     the grant; any other failure is thrown; a durable suspend asks the
 *     gateway for one, and every other suspend does not;
 *   - a session's Environment: the driver can limit networking only while
 *     HTTPS egress is `all` and installs packages either way; an ensure
 *     with a limited Environment writes a policy without the HTTPS
 *     wildcard and with its hosts; a running sandbox's next ensure with the
 *     same facts writes no policy, and one with a changed host list
 *     replaces it at that ensure; a wake from storage always reconciles;
 *     the attach push carries the runner's half (network and packages,
 *     never the hosts), and a push without an Environment carries none;
 *   - `currentTemplate` names the template of the configuration the driver
 *     booted with, so a driver booted with narrower lanes lists a sandbox
 *     from wider ones on another template (stigmer#2984).
 */
import { describe, expect, it } from "vitest";

import { createLogger, type LogEntry } from "../../../boot/logger.js";
import { sandboxBaseName } from "../../naming.js";
import { runnerEnvironmentOf } from "../../environment.js";
import {
  isSandboxNotCarried,
  isSandboxOutOfMemory,
  SandboxNoRoomError,
  SandboxNotCarriedError,
  SandboxOutOfMemoryError,
  type EnvironmentFacts,
  type SandboxDriverConfig,
  type SandboxFacts,
} from "../../provisioner.js";
import { FakeSubstrate, fakeRouter } from "../__test-utils__/fake-gateway.js";
import type { SubstrateDriverSettings } from "../config.js";
import {
  newSubstrateSandboxDriverOverGateway,
  validateSubstrateDriverConfig,
} from "../driver.js";
import type { EgressRule } from "../gen/api/ateapi/v1/ateapi_pb.js";
import {
  SubstrateAbortedError,
  SubstrateDoesNotFitError,
  SubstrateNoWorkerError,
  SubstratePermissionError,
  type SubstrateSandboxState,
} from "../gateway.js";

const silentLogger = createLogger({
  level: "error",
  pretty: false,
  write: () => {},
});

const config: SandboxDriverConfig = {
  backendEndpoint: "http://stigmer.stigmer.svc:7234",
  mcpPublicEndpoint: "",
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

const SESSION = "ses_01abc";
const ACTOR = sandboxBaseName("session", SESSION);
const facts: SandboxFacts = {
  taskQueue: `session:${SESSION}`,
  stigmerToken: "tok-1",
  callerClass: "user",
  executionId: "aex_test",
};

function harness(
  answer?: Parameters<typeof fakeRouter>[0],
  runnerMode?: "local" | "cloud",
  logger = silentLogger,
) {
  let t = Date.parse("2026-10-03T12:00:00Z");
  const now = () => t;
  const sleep = async (ms: number) => {
    t += ms;
  };
  const substrate = new FakeSubstrate(now);
  const router = fakeRouter(answer);
  const driver = newSubstrateSandboxDriverOverGateway({
    config,
    settings,
    logger,
    gateway: substrate,
    ...(runnerMode === undefined ? {} : { runnerMode }),
    fetch: router.fetch,
    now,
    sleep,
  });
  return {
    substrate,
    router,
    driver,
    advance: (ms: number) => {
      t += ms;
    },
    now,
  };
}

describe("ensure, from each state", () => {
  it("absent: prepares the template, creates the actor, writes its policy, resumes it and pushes once", async () => {
    const h = harness();
    h.substrate.goldenPolls = 2;
    await h.driver.provisioner.ensureSessionSandbox(SESSION, facts);

    const template = h.driver.internals.keeper.name;
    expect(template).toMatch(/^stigmer-runner-[0-9a-f]{12}$/);
    expect(h.substrate.calls).toEqual([
      `getActor ${ACTOR}`,
      "ensureAtespace ",
      `getTemplate ${template}`,
      `createTemplate ${template}`,
      `getTemplate ${template}`,
      `getTemplate ${template}`,
      `createActor ${ACTOR}`,
      `getActor ${ACTOR}`,
      `ensureEgressPolicy ${ACTOR}`,
      `resumeActor ${ACTOR}`,
    ]);
    expect(h.substrate.actors.get(ACTOR)?.state).toBe("running");
    expect(h.substrate.actors.get(ACTOR)?.policy?.length).toBeGreaterThan(0);
    expect(h.router.pushes).toEqual([
      {
        actor: ACTOR,
        taskQueue: `session:${SESSION}`,
        secrets: {
          ANTHROPIC_API_KEY: "sk-test",
          STIGMER_TOKEN: "tok-1",
        },
      },
    ]);
  });

  it("pushes no token when none was minted", async () => {
    const h = harness();
    await h.driver.provisioner.ensureSessionSandbox(SESSION, {
      ...facts,
      stigmerToken: "",
    });
    expect(h.router.pushes[0]?.secrets).not.toHaveProperty("STIGMER_TOKEN");
  });

  it("RUNNING: pushes only, so the waiter keeps its runner and takes the fresh token", async () => {
    const h = harness();
    h.substrate.put({
      name: ACTOR,
      state: "running",
      template: "stigmer-runner-old",
    });
    await h.driver.provisioner.ensureSessionSandbox(SESSION, facts);
    // Its egress policy is reconciled once in this process, then only pushes.
    expect(h.substrate.calls).toEqual([
      `getActor ${ACTOR}`,
      `ensureEgressPolicy ${ACTOR}`,
    ]);
    expect(h.router.pushes).toHaveLength(1);
  });

  it("SUSPENDED on an older template: waits for the current template while it is being prepared, then moves to it (stigmer#1843)", async () => {
    const h = harness();
    h.substrate.goldenPolls = 2;
    h.substrate.put({
      name: ACTOR,
      state: "suspended",
      template: "stigmer-runner-old",
    });
    await h.driver.provisioner.ensureSessionSandbox(SESSION, facts);
    const calls = h.substrate.calls;
    const template = h.driver.internals.keeper.name;
    expect(calls).toContain(`createTemplate ${template}`);
    expect(calls.lastIndexOf(`getTemplate ${template}`)).toBeLessThan(
      calls.indexOf(`moveActor ${ACTOR}`),
    );
    expect(h.substrate.actors.get(ACTOR)?.template).toBe(template);
    expect(h.substrate.actors.get(ACTOR)?.state).toBe("running");
  });

  it("SUSPENDED on an older template: moves to the current one once it is ready", async () => {
    const h = harness();
    await h.driver.internals.keeper.ready();
    h.substrate.put({
      name: ACTOR,
      state: "suspended",
      template: "stigmer-runner-old",
    });
    await h.driver.provisioner.ensureSessionSandbox(SESSION, facts);
    expect(h.substrate.actors.get(ACTOR)?.template).toBe(
      h.driver.internals.keeper.name,
    );
    const calls = h.substrate.calls;
    expect(calls.indexOf(`moveActor ${ACTOR}`)).toBeLessThan(
      calls.indexOf(`resumeActor ${ACTOR}`),
    );
  });

  it("SUSPENDED: refused, never woken on its own template, when Substrate refuses the move (stigmer#1843)", async () => {
    const h = harness();
    await h.driver.internals.keeper.ready();
    h.substrate.refuseMoves = true;
    h.substrate.put({
      name: ACTOR,
      state: "suspended",
      template: "stigmer-runner-old",
    });
    const ensured = h.driver.provisioner.ensureSessionSandbox(SESSION, facts);
    await expect(ensured).rejects.toBeInstanceOf(SandboxNotCarriedError);
    await expect(ensured).rejects.toThrow(/stigmer-runner-old/);
    expect(isSandboxNotCarried(await ensured.catch((e: unknown) => e))).toBe(true);
    expect(h.substrate.calls).not.toContain(`resumeActor ${ACTOR}`);
    expect(h.substrate.actors.get(ACTOR)?.template).toBe("stigmer-runner-old");
    expect(h.substrate.actors.get(ACTOR)?.state).toBe("suspended");
    expect(h.router.pushes).toEqual([]);
  });

  it("SUSPENDED without a policy (its creator died before writing it): the policy is written before the wake", async () => {
    const h = harness();
    h.substrate.put({
      name: ACTOR,
      state: "suspended",
      template: "stigmer-runner-old",
      policy: undefined,
    });
    await h.driver.provisioner.ensureSessionSandbox(SESSION, facts);
    expect(h.substrate.actors.get(ACTOR)?.policy?.length).toBeGreaterThan(0);
    const calls = h.substrate.calls;
    expect(calls.indexOf(`ensureEgressPolicy ${ACTOR}`)).toBeLessThan(
      calls.indexOf(`resumeActor ${ACTOR}`),
    );
  });

  it("CRASHED: reverts, then wakes from where that leaves it", async () => {
    const h = harness();
    h.substrate.put({
      name: ACTOR,
      state: "crashed",
      template: "stigmer-runner-old",
    });
    await h.driver.provisioner.ensureSessionSandbox(SESSION, facts);
    expect(h.substrate.calls.slice(0, 3)).toEqual([
      `getActor ${ACTOR}`,
      `revertActor ${ACTOR}`,
      `getActor ${ACTOR}`,
    ]);
    expect(h.substrate.actors.get(ACTOR)?.state).toBe("running");
  });

  it("CRASHED for its memory: reverts, leaves it asleep, and ends the ask (stigmer#3347)", async () => {
    const entries: LogEntry[] = [];
    const h = harness(
      undefined,
      undefined,
      createLogger({ level: "info", pretty: false, write: () => {}, sink: (entry) => entries.push(entry) }),
    );
    h.substrate.put({
      name: ACTOR,
      state: "crashed",
      template: "stigmer-runner-old",
      crash: { cause: "memory", message: "resume failed: killed for exceeding its memory limit" },
    });
    const ensured = h.driver.provisioner.ensureSessionSandbox(SESSION, facts);
    await expect(ensured).rejects.toBeInstanceOf(SandboxOutOfMemoryError);
    expect(isSandboxOutOfMemory(await ensured.catch((e: unknown) => e))).toBe(true);
    // Reverted and never woken: no resume, no push, its seat free.
    expect(h.substrate.calls).toEqual([`getActor ${ACTOR}`, `revertActor ${ACTOR}`]);
    expect(h.router.pushes).toHaveLength(0);
    const actor = h.substrate.actors.get(ACTOR);
    expect(actor?.state).toBe("suspended");
    expect(actor?.crash).toBeUndefined();
    expect(entries.find((e) => e.message.includes("memory limit"))).toMatchObject({
      level: "warn",
      fields: { actor: ACTOR, crash: "resume failed: killed for exceeding its memory limit" },
    });

    // The reason went with the revert: the next ask wakes it as any sleeping sandbox.
    await h.driver.provisioner.ensureSessionSandbox(SESSION, facts);
    expect(h.substrate.actors.get(ACTOR)?.state).toBe("running");
  });

  it("CRASHED for any other reason: reverts and wakes it, as before", async () => {
    const h = harness();
    h.substrate.put({
      name: ACTOR,
      state: "crashed",
      template: "stigmer-runner-old",
      crash: { cause: "other", message: "gVisor sandbox exited" },
    });
    await h.driver.provisioner.ensureSessionSandbox(SESSION, facts);
    expect(h.substrate.calls.slice(0, 3)).toEqual([
      `getActor ${ACTOR}`,
      `revertActor ${ACTOR}`,
      `getActor ${ACTOR}`,
    ]);
    expect(h.substrate.actors.get(ACTOR)?.state).toBe("running");
  });

  it("in transition: waits for it to settle", async () => {
    const h = harness();
    const actor = h.substrate.put({
      name: ACTOR,
      state: "suspending",
      template: "stigmer-runner-old",
    });
    let polls = 0;
    const getActor = h.substrate.getActor.bind(h.substrate);
    h.substrate.getActor = async (name) => {
      polls += 1;
      if (polls === 3) actor.state = "suspended";
      return getActor(name);
    };
    await h.driver.provisioner.ensureSessionSandbox(SESSION, facts);
    expect(h.substrate.actors.get(ACTOR)?.state).toBe("running");
  });

  it("in transition for longer than the settle wait: fails, naming the state", async () => {
    const h = harness();
    h.substrate.put({
      name: ACTOR,
      state: "suspending",
      template: "stigmer-runner-old",
    });
    await expect(
      h.driver.provisioner.ensureSessionSandbox(SESSION, facts),
    ).rejects.toThrow(/stayed suspending for 60 s/);
  });

  it("DELETING: refuses", async () => {
    const h = harness();
    h.substrate.put({
      name: ACTOR,
      state: "deleting",
      template: "stigmer-runner-old",
    });
    await expect(
      h.driver.provisioner.ensureSessionSandbox(SESSION, facts),
    ).rejects.toThrow(/being deleted/);
  });

  it("a state the driver has no word for: refuses, naming it", async () => {
    const h = harness();
    h.substrate.put({
      name: ACTOR,
      state: "hibernating" as SubstrateSandboxState,
      template: "t",
    });
    await expect(
      h.driver.provisioner.ensureSessionSandbox(SESSION, facts),
    ).rejects.toThrow(/is in an unknown state hibernating/);
  });
});

describe("failures", () => {
  it("ABORTED from contention: re-reads and carries on", async () => {
    const h = harness();
    h.substrate.put({
      name: ACTOR,
      state: "suspended",
      template: "stigmer-runner-old",
    });
    h.substrate.fail(
      "resumeActor",
      new SubstrateAbortedError("another operation is in progress"),
    );
    await h.driver.provisioner.ensureSessionSandbox(SESSION, facts);
    expect(
      h.substrate.calls.filter((c) => c === `resumeActor ${ACTOR}`),
    ).toHaveLength(2);
    expect(h.substrate.actors.get(ACTOR)?.state).toBe("running");
  });

  it("ABORTED from a crash during the resume: re-reads, reverts, wakes", async () => {
    const h = harness();
    const actor = h.substrate.put({
      name: ACTOR,
      state: "suspended",
      template: "stigmer-runner-old",
    });
    h.substrate.fail("resumeActor", () => {
      actor.state = "crashed";
      return new SubstrateAbortedError(`actor ${ACTOR} crashed`);
    });
    await h.driver.provisioner.ensureSessionSandbox(SESSION, facts);
    expect(h.substrate.calls).toContain(`revertActor ${ACTOR}`);
    expect(h.substrate.actors.get(ACTOR)?.state).toBe("running");
  });

  it("no free worker: throws the contract's no-room error at once, naming it", async () => {
    const h = harness();
    h.substrate.put({
      name: ACTOR,
      state: "suspended",
      template: "stigmer-runner-old",
    });
    h.substrate.fail(
      "resumeActor",
      new SubstrateNoWorkerError("no free workers available"),
    );
    const thrown = await h.driver.provisioner
      .ensureSessionSandbox(SESSION, facts)
      .then(() => undefined, (error: unknown) => error);
    expect(thrown).toBeInstanceOf(SandboxNoRoomError);
    expect((thrown as Error).message).toMatch(/no free Substrate worker/);
    expect(
      h.substrate.calls.filter((c) => c === `resumeActor ${ACTOR}`),
    ).toHaveLength(1);
  });

  it("a sandbox larger than every worker: thrown at once as itself, never as no room", async () => {
    const h = harness();
    h.substrate.put({
      name: ACTOR,
      state: "suspended",
      template: "stigmer-runner-old",
    });
    const tooLarge = new SubstrateDoesNotFitError(
      `Substrate cannot place sandbox ${ACTOR}: it is larger than every worker Substrate has`,
    );
    h.substrate.fail("resumeActor", tooLarge);
    const thrown = await h.driver.provisioner
      .ensureSessionSandbox(SESSION, facts)
      .then(() => undefined, (error: unknown) => error);
    expect(thrown).toBe(tooLarge);
    expect(thrown).not.toBeInstanceOf(SandboxNoRoomError);
    expect(
      h.substrate.calls.filter((c) => c === `resumeActor ${ACTOR}`),
    ).toHaveLength(1);
  });

  it("an actor that never settles fails loudly", async () => {
    const h = harness();
    h.substrate.put({
      name: ACTOR,
      state: "suspended",
      template: "stigmer-runner-old",
    });
    for (let i = 0; i < 20; i += 1) {
      h.substrate.fail("resumeActor", new SubstrateAbortedError("busy"));
    }
    await expect(
      h.driver.provisioner.ensureSessionSandbox(SESSION, facts),
    ).rejects.toThrow(/did not settle/);
  });

  it("a template another server retired: prepared again once, then the actor is created", async () => {
    const h = harness();
    await h.driver.internals.keeper.ready();
    h.substrate.templates.clear();
    await h.driver.provisioner.ensureSessionSandbox(SESSION, facts);
    expect(
      h.substrate.calls.filter((c) => c.startsWith("createTemplate")),
    ).toHaveLength(2);
    expect(h.substrate.actors.get(ACTOR)?.state).toBe("running");
  });

  it("a create that fails again after the template was prepared again: thrown", async () => {
    const h = harness();
    h.substrate.fail("createActor", new Error("boom one"));
    h.substrate.fail("createActor", new Error("boom two"));
    await expect(
      h.driver.provisioner.ensureSessionSandbox(SESSION, facts),
    ).rejects.toThrow(/boom two/);
  });

  it("a waiter refusal throws with its status and code", async () => {
    const h = harness(() => ({
      status: 403,
      body: { code: "binding", error: "this sandbox does not serve it" },
    }));
    await expect(
      h.driver.provisioner.ensureSessionSandbox(SESSION, facts),
    ).rejects.toThrow(/refused its attach push \(403 binding\)/);
  });

  it("a queue that is not the scope's and id's: throws before touching Substrate", async () => {
    const h = harness();
    await expect(
      h.driver.provisioner.ensureSessionSandbox(SESSION, {
        ...facts,
        taskQueue: "session:ses_other",
      }),
    ).rejects.toThrow(/serves session:ses_01abc/);
    expect(h.substrate.calls).toEqual([]);
  });
});

describe("rotated secrets", () => {
  it("a running runner refusing them keeps running, and the turn goes on", async () => {
    const h = harness(() => ({
      status: 409,
      body: { code: "secrets_changed", error: "ANTHROPIC_API_KEY differs" },
    }));
    h.substrate.put({
      name: ACTOR,
      state: "running",
      template: "stigmer-runner-old",
    });
    await h.driver.provisioner.ensureSessionSandbox(SESSION, facts);
    expect(h.router.pushes).toHaveLength(1);
    expect(h.substrate.calls).toEqual([
      `getActor ${ACTOR}`,
      `ensureEgressPolicy ${ACTOR}`,
    ]);
  });
});

describe("the ensure's log line names the path it took", () => {
  /** A harness whose logger keeps every "ensured" line's fields. */
  function logged() {
    const ensured: LogEntry[] = [];
    const logger = createLogger({
      level: "info",
      pretty: false,
      write: () => {},
      sink: (entry) => {
        if (entry.message === "Substrate sandbox ensured") ensured.push(entry);
      },
    });
    return { h: harness(undefined, undefined, logger), ensured };
  }

  async function armOf(
    h: ReturnType<typeof harness>,
    ensured: LogEntry[],
  ): Promise<unknown> {
    await h.driver.provisioner.ensureSessionSandbox(SESSION, facts);
    expect(ensured).toHaveLength(1);
    return ensured[0]?.fields?.["arm"];
  }

  it("created: an absent sandbox created and woken is not counted as a wake from storage", async () => {
    const { h, ensured } = logged();
    expect(await armOf(h, ensured)).toBe("created");
  });

  it("an absent sandbox another server created meanwhile is named by the state found next, not created", async () => {
    const { h, ensured } = logged();
    const create = h.substrate.createActor.bind(h.substrate);
    h.substrate.createActor = async (name, template) => {
      h.substrate.put({ name, state: "running", template });
      return create(name, template);
    };
    expect(await armOf(h, ensured)).toBe("running");
  });

  it("suspended: woken from its node or from storage", async () => {
    const { h, ensured } = logged();
    h.substrate.put({
      name: ACTOR,
      state: "suspended",
      template: "t",
    });
    expect(await armOf(h, ensured)).toBe("suspended");
  });

  it("running: already awake, pushed only", async () => {
    const { h, ensured } = logged();
    h.substrate.put({ name: ACTOR, state: "running", template: "t" });
    expect(await armOf(h, ensured)).toBe("running");
  });

  it("crashed: reverted, then brought up", async () => {
    const { h, ensured } = logged();
    h.substrate.put({ name: ACTOR, state: "crashed", template: "t" });
    expect(await armOf(h, ensured)).toBe("crashed");
  });

  it("a state in transition names nothing: the path is the settled state it acts on", async () => {
    const { h, ensured } = logged();
    const actor = h.substrate.put({
      name: ACTOR,
      state: "suspending",
      template: "t",
    });
    let polls = 0;
    const getActor = h.substrate.getActor.bind(h.substrate);
    h.substrate.getActor = async (name) => {
      polls += 1;
      if (polls === 2) actor.state = "suspended";
      return getActor(name);
    };
    expect(await armOf(h, ensured)).toBe("suspended");
  });
});

describe("a running sandbox started under another configuration (stigmer#1843)", () => {
  /** The facts of the workflow's ensure, right before it invokes the runner. */
  const idle: SandboxFacts = { ...facts, runnerIdle: true };

  it("with the runner idle: suspended, moved to the current template, woken and pushed, its files kept", async () => {
    const h = harness();
    await h.driver.internals.keeper.ready();
    h.substrate.put({
      name: ACTOR,
      state: "running",
      template: "stigmer-runner-old",
    });
    await h.driver.provisioner.ensureSessionSandbox(SESSION, idle);
    const calls = h.substrate.calls;
    const suspend = calls.indexOf(`suspendActor ${ACTOR}`);
    const move = calls.indexOf(`moveActor ${ACTOR}`);
    const resume = calls.indexOf(`resumeActor ${ACTOR}`);
    expect(suspend).toBeGreaterThan(-1);
    expect(suspend).toBeLessThan(move);
    expect(move).toBeLessThan(resume);
    // A suspend keeps the volumes: nothing is deleted or created again.
    expect(calls).not.toContain(`deleteActor ${ACTOR}`);
    expect(calls).not.toContain(`createActor ${ACTOR}`);
    expect(h.substrate.suspensions).toEqual([{ name: ACTOR, durable: false }]);
    expect(h.substrate.actors.get(ACTOR)?.template).toBe(
      h.driver.internals.keeper.name,
    );
    expect(h.substrate.actors.get(ACTOR)?.state).toBe("running");
    expect(h.router.pushes).toHaveLength(1);
  });

  it("with the runner idle, while the current template is being prepared: waits for it before the move", async () => {
    const h = harness();
    h.substrate.goldenPolls = 2;
    h.substrate.put({
      name: ACTOR,
      state: "running",
      template: "stigmer-runner-old",
    });
    await h.driver.provisioner.ensureSessionSandbox(SESSION, idle);
    expect(h.substrate.actors.get(ACTOR)?.template).toBe(
      h.driver.internals.keeper.name,
    );
    expect(h.substrate.actors.get(ACTOR)?.state).toBe("running");
  });

  it("without the runner idle (a caller not right before the runner): pushed only, never restarted", async () => {
    const h = harness();
    await h.driver.internals.keeper.ready();
    h.substrate.put({
      name: ACTOR,
      state: "running",
      template: "stigmer-runner-old",
    });
    await h.driver.provisioner.ensureSessionSandbox(SESSION, facts);
    expect(h.substrate.calls).not.toContain(`suspendActor ${ACTOR}`);
    expect(h.substrate.actors.get(ACTOR)?.template).toBe("stigmer-runner-old");
    expect(h.router.pushes).toHaveLength(1);
  });

  it("on the current template: pushed only, even with the runner idle", async () => {
    const h = harness();
    await h.driver.internals.keeper.ready();
    h.substrate.put({
      name: ACTOR,
      state: "running",
      template: h.driver.internals.keeper.name,
    });
    await h.driver.provisioner.ensureSessionSandbox(SESSION, idle);
    expect(h.substrate.calls).not.toContain(`suspendActor ${ACTOR}`);
    expect(h.router.pushes).toHaveLength(1);
  });

  it("a move Substrate refuses: refused with the typed error, the sandbox left asleep on its own template", async () => {
    const h = harness();
    await h.driver.internals.keeper.ready();
    h.substrate.refuseMoves = true;
    h.substrate.put({
      name: ACTOR,
      state: "running",
      template: "stigmer-runner-old",
    });
    await expect(
      h.driver.provisioner.ensureSessionSandbox(SESSION, idle),
    ).rejects.toBeInstanceOf(SandboxNotCarriedError);
    expect(h.substrate.calls).not.toContain(`resumeActor ${ACTOR}`);
    expect(h.substrate.actors.get(ACTOR)?.template).toBe("stigmer-runner-old");
  });

  it("a refused move whose current template another server retired: the template prepared again and the move tried once more, never refused", async () => {
    const h = harness();
    await h.driver.internals.keeper.ready();
    const template = h.driver.internals.keeper.name;
    h.substrate.put({
      name: ACTOR,
      state: "suspended",
      template: "stigmer-runner-old",
    });
    // Another server's retireTemplates deleted it: no actor used it yet.
    h.substrate.templates.delete(template);
    const before = h.substrate.calls.length;
    await h.driver.provisioner.ensureSessionSandbox(SESSION, facts);
    const calls = h.substrate.calls.slice(before);
    expect(calls.filter((c) => c === `moveActor ${ACTOR}`)).toHaveLength(2);
    expect(calls.filter((c) => c === `createTemplate ${template}`), "prepared again once").toHaveLength(1);
    expect(h.substrate.actors.get(ACTOR)?.template).toBe(template);
    expect(h.substrate.actors.get(ACTOR)?.state).toBe("running");
  });

  it("a current template gone again after it was prepared again: an ordinary failure, not one whose files cannot be carried", async () => {
    const h = harness();
    await h.driver.internals.keeper.ready();
    h.substrate.put({
      name: ACTOR,
      state: "suspended",
      template: "stigmer-runner-old",
    });
    const move = h.substrate.moveActor.bind(h.substrate);
    h.substrate.moveActor = async (actor, template) => {
      // Retired by another server every time, before the move lands.
      h.substrate.templates.delete(template);
      return move(actor, template);
    };
    const ensured = h.driver.provisioner.ensureSessionSandbox(SESSION, facts);
    await expect(ensured).rejects.toThrow(/was gone again/);
    await expect(ensured).rejects.not.toBeInstanceOf(SandboxNotCarriedError);
  });

  it("a refused move of a sandbox that changed meanwhile: the walk reads it again and moves it", async () => {
    const h = harness();
    await h.driver.internals.keeper.ready();
    h.substrate.put({
      name: ACTOR,
      state: "suspended",
      template: "stigmer-runner-old",
    });
    const move = h.substrate.moveActor.bind(h.substrate);
    let moves = 0;
    h.substrate.moveActor = async (actor, template) => {
      moves += 1;
      if (moves === 1) {
        // Another server wrote the actor between this one's read and its move.
        h.substrate.actors.get(actor.name)!.version += 1n;
        return "refused";
      }
      return move(actor, template);
    };
    await h.driver.provisioner.ensureSessionSandbox(SESSION, facts);
    expect(moves).toBe(2);
    expect(h.substrate.actors.get(ACTOR)?.template).toBe(h.driver.internals.keeper.name);
    expect(h.substrate.actors.get(ACTOR)?.state).toBe("running");
  });

  it("a refused move of a sandbox that is being deleted meanwhile: an ordinary failure, not one whose files cannot be carried", async () => {
    const h = harness();
    await h.driver.internals.keeper.ready();
    h.substrate.put({
      name: ACTOR,
      state: "suspended",
      template: "stigmer-runner-old",
    });
    const move = h.substrate.moveActor.bind(h.substrate);
    h.substrate.moveActor = async (actor, template) => {
      h.substrate.actors.get(actor.name)!.state = "deleting";
      return move(actor, template);
    };
    const ensured = h.driver.provisioner.ensureSessionSandbox(SESSION, facts);
    await expect(ensured).rejects.toThrow(/being deleted/);
    await expect(ensured).rejects.not.toBeInstanceOf(SandboxNotCarriedError);
  });

  it("logs the move with where it came from and went to, and names the path `moved`", async () => {
    const entries: LogEntry[] = [];
    const logger = createLogger({
      level: "info",
      pretty: false,
      write: () => {},
      sink: (entry) => entries.push(entry),
    });
    const h = harness(undefined, undefined, logger);
    await h.driver.internals.keeper.ready();
    h.substrate.put({
      name: ACTOR,
      state: "running",
      template: "stigmer-runner-old",
    });
    await h.driver.provisioner.ensureSessionSandbox(SESSION, idle);
    const restart = entries.find(
      (entry) =>
        entry.message ===
        "Substrate sandbox started under another configuration; restarting it on the current template",
    );
    expect(restart?.fields).toMatchObject({
      actor: ACTOR,
      from: "stigmer-runner-old",
      to: h.driver.internals.keeper.name,
    });
    const ensured = entries.filter((entry) => entry.message === "Substrate sandbox ensured");
    expect(ensured.map((entry) => entry.fields?.["arm"])).toEqual(["moved"]);
  });

  it("maintain still leaves a sleeping sandbox whose move is refused on its own template, without throwing", async () => {
    const h = harness();
    await h.driver.lifecycle.prepare();
    h.substrate.refuseMoves = true;
    h.substrate.put({
      name: ACTOR,
      state: "suspended",
      template: "stigmer-runner-old",
    });
    const result = await h.driver.lifecycle.maintain(await h.driver.lifecycle.list());
    expect(result.moved).toBe(0);
    expect(result.failed).toEqual([]);
    expect(h.substrate.actors.get(ACTOR)?.template).toBe("stigmer-runner-old");
  });
});

describe("one actor's operations never interleave", () => {
  it("a second ensure reads the actor only after the first has pushed", async () => {
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let pushes = 0;
    const h = harness(() => ({ status: 200, body: { started: true } }));
    h.substrate.put({
      name: ACTOR,
      state: "running",
      template: "stigmer-runner-old",
    });
    const fetchFirst = h.router.fetch;
    // A driver whose first push waits until released.
    const slow = newSubstrateSandboxDriverOverGateway({
      config,
      settings,
      logger: silentLogger,
      gateway: h.substrate,
      fetch: (async (...args: Parameters<typeof fetch>) => {
        pushes += 1;
        if (pushes === 1) await held;
        return fetchFirst(...args);
      }) as typeof fetch,
    });
    const first = slow.provisioner.ensureSessionSandbox(SESSION, facts);
    const second = slow.provisioner.ensureSessionSandbox(SESSION, facts);
    await new Promise((r) => setImmediate(r));
    expect(
      h.substrate.calls.filter((c) => c === `getActor ${ACTOR}`),
    ).toHaveLength(1);
    release();
    await Promise.all([first, second]);
    expect(
      h.substrate.calls.filter((c) => c === `getActor ${ACTOR}`),
    ).toHaveLength(2);
  });
});

describe("deprovision, probe, lifecycle", () => {
  it("deprovision deletes in any state; an absent actor is success", async () => {
    const h = harness();
    h.substrate.put({ name: ACTOR, state: "running", template: "t" });
    await h.driver.provisioner.deprovisionSessionSandbox(SESSION);
    await h.driver.provisioner.deprovisionSessionSandbox(SESSION);
    expect(h.substrate.actors.has(ACTOR)).toBe(false);
  });

  it("probe maps Substrate's states onto absent, running and stopped", async () => {
    const h = harness();
    expect(await h.driver.provisioner.probe("session", SESSION)).toBe("absent");
    const actor = h.substrate.put({
      name: ACTOR,
      state: "running",
      template: "t",
    });
    expect(await h.driver.provisioner.probe("session", SESSION)).toBe(
      "running",
    );
    actor.state = "resuming";
    expect(await h.driver.provisioner.probe("session", SESSION)).toBe(
      "running",
    );
    for (const state of ["suspending", "suspended", "crashed"] as const) {
      actor.state = state;
      expect(await h.driver.provisioner.probe("session", SESSION)).toBe(
        "stopped",
      );
    }
  });

  it("a connect sandbox follows the same machine under its own name", async () => {
    const h = harness();
    expect(
      await h.driver.provisioner.createConnectSandbox("mcx_1", {
        ...facts,
        taskQueue: "mcpconnect:mcx_1",
      }),
    ).toBe("mcx_1");
    expect(h.substrate.actors.has(sandboxBaseName("connect", "mcx_1"))).toBe(
      true,
    );
    await h.driver.provisioner.deprovisionConnectSandbox("mcx_1");
    expect(h.substrate.actors.size).toBe(0);
  });

  it("lifecycle.resume is the ensure", async () => {
    const h = harness();
    h.substrate.put({ name: ACTOR, state: "suspended", template: "t" });
    await h.driver.lifecycle.resume("session", SESSION, facts);
    expect(h.substrate.actors.get(ACTOR)?.state).toBe("running");
    expect(h.router.pushes).toHaveLength(1);
  });

  it("reattach pushes to a running sandbox and touches no lifecycle", async () => {
    const h = harness();
    h.substrate.put({ name: ACTOR, state: "running", template: "t" });
    expect(
      await h.driver.lifecycle.reattach("session", SESSION, facts),
    ).toEqual({
      pushed: true,
      result: { ok: true, started: true },
    });
    expect(h.substrate.calls).toEqual([`getActor ${ACTOR}`]);
  });

  it("reattach leaves a sandbox that is not running alone, so the router never wakes it", async () => {
    const h = harness();
    expect(
      await h.driver.lifecycle.reattach("session", SESSION, facts),
    ).toEqual({
      pushed: false,
      state: "absent",
    });
    h.substrate.put({ name: ACTOR, state: "suspended", template: "t" });
    expect(
      await h.driver.lifecycle.reattach("session", SESSION, facts),
    ).toEqual({
      pushed: false,
      state: "suspended",
    });
    expect(h.router.pushes).toEqual([]);
  });

  it("reattach suspends a runner this process started that another push attached", async () => {
    let reply: { status: number; body: Record<string, unknown> } = {
      status: 200,
      body: { started: true },
    };
    const h = harness(() => reply);
    await h.driver.provisioner.ensureSessionSandbox(SESSION, facts);
    reply = { status: 409, body: { code: "other_queue", error: "taken" } };
    await expect(
      h.driver.lifecycle.reattach("session", SESSION, facts),
    ).rejects.toThrow(/attached by another push before this one/);
    expect(h.substrate.actors.get(ACTOR)?.state).toBe("suspended");
  });

  it("suspend, list and delete act on the named actor", async () => {
    const h = harness();
    h.substrate.put({ name: ACTOR, state: "running", template: "t" });
    await h.driver.lifecycle.suspend("session", SESSION);
    expect((await h.driver.lifecycle.list())[0]).toMatchObject({
      name: ACTOR,
      state: "suspended",
      template: "t",
    });
    await h.driver.lifecycle.delete("session", SESSION);
    expect(await h.driver.lifecycle.list()).toEqual([]);
  });

  it("retires only this server's old templates that no actor uses", async () => {
    const h = harness();
    await h.driver.internals.keeper.ready();
    const current = h.driver.internals.keeper.name;
    // The current template is past the grace too: it is kept for being current.
    h.advance(20 * 60_000);
    h.substrate.putTemplate("stigmer-runner-aaaaaaaaaaaa", {
      createTime: new Date(h.now() - 60 * 60_000),
    });
    h.substrate.putTemplate("stigmer-runner-bbbbbbbbbbbb", {
      createTime: new Date(h.now() - 60 * 60_000),
    });
    h.substrate.putTemplate("stigmer-runner-cccccccccccc", {
      createTime: new Date(h.now() - 60_000),
    });
    h.substrate.putTemplate("someone-elses", {
      createTime: new Date(h.now() - 60 * 60_000),
    });
    h.substrate.put({
      name: "sbx-ses-000000000000",
      state: "suspended",
      template: "stigmer-runner-bbbbbbbbbbbb",
    });
    expect(await h.driver.lifecycle.retireTemplates()).toBe(1);
    expect([...h.substrate.templates.keys()].sort()).toEqual(
      [
        current,
        "someone-elses",
        "stigmer-runner-bbbbbbbbbbbb",
        "stigmer-runner-cccccccccccc",
      ].sort(),
    );
  });
});

describe("acting only on the actor read (Substrate's precondition)", () => {
  it("a wake acts at the version the move to the current template left", async () => {
    const h = harness();
    const stored = h.substrate.put({
      name: ACTOR,
      state: "suspended",
      template: "stigmer-runner-old",
    });
    await h.driver.provisioner.ensureSessionSandbox(SESSION, facts);
    const wake = h.substrate.preconditions.find(
      (p) => p.call === "resumeActor",
    );
    expect(wake?.precondition).toMatchObject({ uid: stored.uid, version: 2n });
    expect(stored.state).toBe("running");
  });

  it("a sandbox another server woke between the read and the wake: re-read and pushed, never counted as started here", async () => {
    let reply: { status: number; body: Record<string, unknown> } = {
      status: 200,
      body: { started: false },
    };
    const h = harness(() => reply);
    const stored = h.substrate.put({
      name: ACTOR,
      state: "suspended",
      template: "stigmer-runner-old",
    });
    // The egress write is the last call before the wake: another server
    // wakes the actor right after it.
    const write = h.substrate.ensureEgressPolicy.bind(h.substrate);
    let woken = false;
    h.substrate.ensureEgressPolicy = async (name, rules) => {
      const outcome = await write(name, rules);
      if (!woken) {
        woken = true;
        stored.state = "running";
        stored.version += 1n;
      }
      return outcome;
    };
    await h.driver.provisioner.ensureSessionSandbox(SESSION, facts);
    expect(
      h.substrate.calls.filter((c) => c.startsWith("resumeActor")),
    ).toHaveLength(1);
    expect(h.substrate.calls.at(-1)).toBe(`getActor ${ACTOR}`);
    expect(h.router.pushes).toHaveLength(1);
    // The runner is the other server's: a refusal of a later push as
    // attached elsewhere is not this process's to stop.
    reply = { status: 409, body: { code: "token_mismatch", error: "taken" } };
    const reattached = await h.driver.lifecycle.reattach(
      "session",
      SESSION,
      facts,
    );
    expect(reattached.pushed).toBe(true);
    expect(stored.state).toBe("running");
  });

  it("a crash another server reverted between the read and the revert: re-read and woken", async () => {
    const h = harness();
    const stored = h.substrate.put({
      name: ACTOR,
      state: "crashed",
      template: "stigmer-runner-old",
      crash: { cause: "other", message: "gVisor sandbox exited" },
    });
    const read = h.substrate.getActor.bind(h.substrate);
    let reverted = false;
    h.substrate.getActor = async (name) => {
      const view = await read(name);
      if (!reverted) {
        reverted = true;
        stored.state = "suspended";
        stored.version += 1n;
        delete stored.crash;
      }
      return view;
    };
    await h.driver.provisioner.ensureSessionSandbox(SESSION, facts);
    expect(h.substrate.calls.slice(0, 3)).toEqual([
      `getActor ${ACTOR}`,
      `revertActor ${ACTOR}`,
      `getActor ${ACTOR}`,
    ]);
    expect(h.substrate.preconditions[0]).toMatchObject({
      call: "revertActor",
      precondition: { uid: stored.uid, version: 1n },
    });
    expect(stored.state).toBe("running");
  });

  it("a guarded suspend acts at the version its guard judged; one put to sleep and woken since is refused, thrown and left awake", async () => {
    const h = harness();
    const stored = h.substrate.put({ name: ACTOR, state: "running", template: "t" });
    expect(
      await h.driver.lifecycle.suspend("session", SESSION, {
        proceed: async () => true,
        stillIdle: async () => true,
      }),
    ).toBe("done");
    expect(h.substrate.preconditions).toEqual([
      {
        call: "suspendActor",
        name: ACTOR,
        precondition: expect.objectContaining({ uid: stored.uid, version: 1n }),
      },
    ]);

    stored.state = "running";
    const outcome = h.driver.lifecycle.suspend("session", SESSION, {
      proceed: async () => {
        // Another server suspends it and a turn wakes it, while this
        // sweep decides.
        stored.version += 2n;
        return true;
      },
      stillIdle: async () => true,
    });
    await expect(outcome).rejects.toBeInstanceOf(SubstrateAbortedError);
    expect(stored.state).toBe("running");
  });

  it("a thaw names the uid alone: this server's own suspend moved the version", async () => {
    const h = harness();
    const stored = h.substrate.put({ name: ACTOR, state: "running", template: "t" });
    await h.driver.lifecycle.suspend("session", SESSION, {
      proceed: async () => true,
      stillIdle: async () => false,
    });
    expect(h.substrate.preconditions.map((p) => [p.call, p.precondition])).toEqual([
      ["suspendActor", expect.objectContaining({ uid: stored.uid, version: 1n })],
      ["resumeActor", { uid: stored.uid }],
    ]);
  });

  it("a thaw refused because the actor is no longer the one put to sleep started nothing here", async () => {
    let reply: { status: number; body: Record<string, unknown> } = {
      status: 200,
      body: { started: false },
    };
    const h = harness(() => reply);
    const stored = h.substrate.put({ name: ACTOR, state: "running", template: "t" });
    const outcome = h.driver.lifecycle.suspend("session", SESSION, {
      proceed: async () => true,
      stillIdle: async () => {
        // Another server deletes the sandbox and makes it again under the
        // same name while this one decides to thaw.
        stored.uid = "uid-made-again";
        return false;
      },
    });
    await expect(outcome).rejects.toBeInstanceOf(SubstrateAbortedError);
    // The runner the other server starts is its own: a refusal of a later
    // push as attached elsewhere is not this process's to stop.
    stored.state = "running";
    reply = { status: 409, body: { code: "token_mismatch", error: "taken" } };
    await h.driver.lifecycle.reattach("session", SESSION, facts);
    expect(stored.state).toBe("running");
  });

  it("an unguarded suspend, and a runner attached elsewhere, act without one", async () => {
    const h = harness();
    h.substrate.put({ name: ACTOR, state: "running", template: "t" });
    await h.driver.lifecycle.suspend("session", SESSION);
    expect(h.substrate.preconditions).toEqual([
      { call: "suspendActor", name: ACTOR, precondition: undefined },
    ]);
  });
});

describe("a waiter another push reached first", () => {
  it("on a wake, a refusal of the driver's first push suspends the sandbox and fails", async () => {
    for (const [code, asleep] of [
      ["secrets_changed", "suspended"],
      ["token_mismatch", "suspended"],
      ["other_queue", "suspended"],
    ] as const) {
      const h = harness(() => ({
        status: 409,
        body: { code, error: "taken" },
      }));
      h.substrate.put({
        name: ACTOR,
        state: asleep,
        template: "stigmer-runner-old",
      });
      await expect(
        h.driver.provisioner.ensureSessionSandbox(SESSION, facts),
      ).rejects.toThrow(
        new RegExp(`attached by another push before this one \\(${code}\\)`),
      );
      expect(h.substrate.actors.get(ACTOR)?.state).toBe("suspended");
    }
  });
});

describe("a runner this process started, attached elsewhere after a cut-short wake", () => {
  it("is suspended when a later ensure finds it running or asleep again, and the ensure fails", async () => {
    for (const later of ["running", "suspended"]) {
      let reply: { status: number; body: Record<string, unknown> } = {
        status: 400,
        body: { code: "malformed", error: "bad body" },
      };
      const h = harness(() => reply);
      h.substrate.put({
        name: ACTOR,
        state: "suspended",
        template: "stigmer-runner-old",
      });
      // The waking ensure is cut short after its resume: its push fails.
      await expect(
        h.driver.provisioner.ensureSessionSandbox(SESSION, facts),
      ).rejects.toThrow(/refused its attach push \(400 malformed\)/);
      if (later === "suspended") {
        await h.driver.lifecycle.suspend("session", SESSION);
      }
      // A push from elsewhere then won the waiter.
      reply = {
        status: 409,
        body: { code: "secrets_changed", error: "differs" },
      };
      await expect(
        h.driver.provisioner.ensureSessionSandbox(SESSION, facts),
      ).rejects.toThrow(/attached by another push before this one/);
      expect(h.substrate.actors.get(ACTOR)?.state).toBe("suspended");
    }
  });
});

describe("the runner's mode", () => {
  /** MODE in the template the driver created for its first sandbox. */
  async function modeOfCreatedTemplate(
    runnerMode?: "local" | "cloud",
  ): Promise<string | undefined> {
    const h = harness(undefined, runnerMode);
    await h.driver.provisioner.ensureSessionSandbox(SESSION, facts);
    const [template] = [...h.substrate.templates.values()];
    return template?.spec.containers[0]?.env.find((e) => e.name === "MODE")
      ?.value;
  }

  it("reaches the template a composition's driver creates", async () => {
    expect(await modeOfCreatedTemplate("cloud")).toBe("cloud");
  });

  it("is open source's own, local, when not given", async () => {
    expect(await modeOfCreatedTemplate()).toBe("local");
  });
});

describe("the lifecycle a composition's own sweep calls", () => {
  const idle = { proceed: async () => true, stillIdle: async () => true };

  it("suspends unguarded, answering done", async () => {
    const h = harness();
    h.substrate.put({ name: ACTOR, state: "running", template: "t" });
    expect(await h.driver.lifecycle.suspend("session", SESSION)).toBe("done");
    expect(h.substrate.actors.get(ACTOR)?.state).toBe("suspended");
  });

  it("asks a suspend's guard about the sandbox as it is now, and skips when it says no", async () => {
    const h = harness();
    h.substrate.put({ name: ACTOR, state: "running", template: "t" });
    const seen: string[] = [];
    const outcome = await h.driver.lifecycle.suspend("session", SESSION, {
      proceed: async (actor) => {
        seen.push(`${actor.name} ${actor.state}`);
        return false;
      },
      stillIdle: async () => true,
    });
    expect(outcome).toBe("skipped");
    expect(seen).toEqual([`${ACTOR} running`]);
    expect(h.substrate.calls).toEqual([`getActor ${ACTOR}`]);
  });

  it("suspends when its guard proceeds and the sandbox is still idle afterwards", async () => {
    const h = harness();
    h.substrate.put({ name: ACTOR, state: "running", template: "t" });
    expect(await h.driver.lifecycle.suspend("session", SESSION, idle)).toBe(
      "done",
    );
    expect(h.substrate.actors.get(ACTOR)?.state).toBe("suspended");
  });

  it("wakes the sandbox again when a turn arrived while the suspend was in flight, leaving the push to the turn's ensure", async () => {
    const h = harness();
    h.substrate.put({ name: ACTOR, state: "running", template: "t" });
    const outcome = await h.driver.lifecycle.suspend("session", SESSION, {
      proceed: async () => true,
      stillIdle: async () => false,
    });
    expect(outcome).toBe("thawed");
    expect(h.substrate.calls).toEqual([
      `getActor ${ACTOR}`,
      `suspendActor ${ACTOR}`,
      `resumeActor ${ACTOR}`,
    ]);
    expect(h.substrate.actors.get(ACTOR)?.state).toBe("running");
    expect(h.router.pushes).toEqual([]);
  });

  it("counts the runner a woken-again suspend starts as this process's: a refusal of its first push as attached elsewhere suspends it", async () => {
    const h = harness(() => ({
      status: 409,
      body: { code: "token_mismatch", error: "taken" },
    }));
    h.substrate.put({ name: ACTOR, state: "running", template: "t" });
    await h.driver.lifecycle.suspend("session", SESSION, {
      proceed: async () => true,
      stillIdle: async () => false,
    });
    await expect(
      h.driver.provisioner.ensureSessionSandbox(SESSION, facts),
    ).rejects.toThrow(/attached by another push before this one/);
    expect(h.substrate.actors.get(ACTOR)?.state).toBe("suspended");
  });

  it("never asks a guard about a sandbox that is gone", async () => {
    const h = harness();
    let asked = false;
    const guard = {
      proceed: async () => {
        asked = true;
        return true;
      },
      stillIdle: async () => true,
    };
    expect(await h.driver.lifecycle.suspend("session", SESSION, guard)).toBe(
      "skipped",
    );
    expect(asked).toBe(false);
  });

  it("suspends only when its guard proceeds", async () => {
    const h = harness();
    h.substrate.put({ name: ACTOR, state: "running", template: "t" });
    expect(
      await h.driver.lifecycle.suspend("session", SESSION, {
        proceed: async () => false,
        stillIdle: async () => true,
      }),
    ).toBe("skipped");
    expect(h.substrate.actors.get(ACTOR)?.state).toBe("running");
    expect(
      await h.driver.lifecycle.suspend("session", SESSION, {
        proceed: async (actor) => actor.state === "running",
        stillIdle: async () => true,
      }),
    ).toBe("done");
    expect(h.substrate.actors.get(ACTOR)?.state).toBe("suspended");
  });

  it("runs one pass of upkeep over the caller's listing", async () => {
    const h = harness();
    await h.driver.lifecycle.prepare();
    const current = h.driver.internals.keeper.name;
    h.advance(20 * 60_000);
    h.substrate.putTemplate("stigmer-runner-aaaaaaaaaaaa", {
      createTime: new Date(h.now() - 60 * 60_000),
    });
    h.substrate.put({
      name: "sbx-ses-000000000001",
      state: "deleting",
      template: current,
    });
    h.substrate.put({
      name: "sbx-ses-000000000002",
      state: "suspended",
      template: "stigmer-runner-aaaaaaaaaaaa",
    });
    h.substrate.put({
      name: "sbx-ses-000000000003",
      state: "suspended",
      template: current,
    });
    h.substrate.put({
      name: "sbx-mcp-000000000004",
      state: "running",
      template: current,
      policy: [],
    });
    h.substrate.put({
      name: "sbx-ses-000000000005",
      state: "suspending",
      template: current,
    });
    // Mid-transition: nothing to keep up this pass.
    h.substrate.put({
      name: "sbx-ses-000000000006",
      state: "resuming",
      template: current,
    });
    const listed = await h.driver.lifecycle.list();
    expect(await h.driver.lifecycle.maintain(listed)).toEqual({
      redeleted: 1,
      moved: 1,
      retired: 1,
      failed: [],
    });
    expect(h.substrate.actors.has("sbx-ses-000000000001")).toBe(false);
    expect(h.substrate.actors.get("sbx-ses-000000000002")?.template).toBe(
      current,
    );
    expect(h.substrate.calls.filter((c) => c.startsWith("moveActor"))).toEqual([
      "moveActor sbx-ses-000000000002",
    ]);
    // An awake sandbox's policy is its next ensure's to write: the sweep
    // does not know its Environment, and the bare rules would widen it.
    expect(h.substrate.actors.get("sbx-mcp-000000000004")?.policy).toEqual([]);
    expect(
      h.substrate.calls.filter((c) => c.startsWith("ensureEgressPolicy")),
    ).toEqual([]);
    expect(h.substrate.templates.has("stigmer-runner-aaaaaaaaaaaa")).toBe(
      false,
    );
  });

  it("moves a sleeping sandbox only if it is still asleep when its turn in the queue comes", async () => {
    const h = harness();
    await h.driver.lifecycle.prepare();
    const sleeping = h.substrate.put({
      name: ACTOR,
      state: "suspended",
      template: "stigmer-runner-old",
    });
    const listed = await h.driver.lifecycle.list();
    sleeping.state = "running";
    expect((await h.driver.lifecycle.maintain(listed)).moved).toBe(0);
    expect(h.substrate.calls).not.toContain(`moveActor ${ACTOR}`);
  });

  it("repeats a delete only for a sandbox still deleting when its turn in the queue comes", async () => {
    const h = harness();
    const stuck = h.substrate.put({
      name: ACTOR,
      state: "deleting",
      template: "t",
    });
    const listed = await h.driver.lifecycle.list();
    stuck.state = "suspended";
    expect((await h.driver.lifecycle.maintain(listed)).redeleted).toBe(0);
    expect(h.substrate.calls).not.toContain(`deleteActor ${ACTOR}`);
  });

  it("deletes a sandbox known only by its name, and refuses a name it never gives", async () => {
    const h = harness();
    h.substrate.put({ name: ACTOR, state: "running", template: "t" });
    expect(await h.driver.lifecycle.deleteByName(ACTOR)).toBe("done");
    expect(h.substrate.actors.has(ACTOR)).toBe(false);
    expect(await h.driver.lifecycle.deleteByName(ACTOR)).toBe("done");
    for (const foreign of [
      "golden-t",
      "sbx-anything",
      "sbx-ses-ABCDEF123456",
    ]) {
      h.substrate.put({
        name: foreign,
        state: "running",
        template: "t",
      });
      await expect(h.driver.lifecycle.deleteByName(foreign)).rejects.toThrow(
        /not a sandbox this driver names/,
      );
      expect(h.substrate.actors.has(foreign)).toBe(true);
    }
  });

  it("refuses a leftover workflow-scope sandbox by name without calling the gateway", async () => {
    const h = harness();
    const leftover = "sbx-wfx-0123456789ab";
    h.substrate.put({
      name: leftover,
      state: "suspended",
      template: "t",
    });
    await expect(h.driver.lifecycle.deleteByName(leftover)).rejects.toThrow(
      /not a sandbox this driver names/,
    );
    expect(h.substrate.calls).toEqual([]);
    expect(h.substrate.actors.has(leftover)).toBe(true);
  });

  it("asks a delete's guard inside the actor's queue, so a sandbox a turn woke meanwhile is skipped, not deleted", async () => {
    const h = harness();
    h.substrate.put({
      name: ACTOR,
      state: "suspended",
      template: "stigmer-runner-old",
    });
    const seen: string[] = [];
    // The wake is queued first; the delete's guard must see what it left.
    const wake = h.driver.provisioner.ensureSessionSandbox(SESSION, facts);
    const outcome = h.driver.lifecycle.deleteByName(ACTOR, {
      proceed: async (actor) => {
        seen.push(`${actor.name} ${actor.state}`);
        return actor.state === "suspended";
      },
    });
    await wake;
    expect(await outcome).toBe("skipped");
    expect(seen).toEqual([`${ACTOR} running`]);
    expect(h.substrate.calls).not.toContain(`deleteActor ${ACTOR}`);
    expect(h.substrate.actors.get(ACTOR)?.state).toBe("running");
    // A skipped delete forgets nothing this process knew of the sandbox.
    expect(h.driver.internals.lastEnsuredAt(ACTOR)).toBeDefined();
  });

  it("deletes when a delete's guard proceeds, and never asks about a sandbox that is gone", async () => {
    const h = harness();
    h.substrate.put({
      name: ACTOR,
      state: "suspended",
      template: "t",
    });
    let asked = 0;
    const guard = {
      proceed: async () => {
        asked += 1;
        return true;
      },
    };
    expect(await h.driver.lifecycle.deleteByName(ACTOR, guard)).toBe("done");
    expect(h.substrate.actors.has(ACTOR)).toBe(false);
    expect(await h.driver.lifecycle.deleteByName(ACTOR, guard)).toBe("skipped");
    expect(asked).toBe(1);
  });

  it("forgets a sandbox a guarded delete found already gone", async () => {
    const h = harness();
    await h.driver.provisioner.ensureSessionSandbox(SESSION, facts);
    expect(h.driver.internals.lastEnsuredAt(ACTOR)).toBeDefined();
    h.substrate.actors.delete(ACTOR);
    expect(
      await h.driver.lifecycle.deleteByName(ACTOR, {
        proceed: async () => true,
      }),
    ).toBe("skipped");
    expect(h.driver.internals.lastEnsuredAt(ACTOR)).toBeUndefined();
  });

  it("reports a sandbox whose upkeep fails instead of logging it, and stops before retiring when asked", async () => {
    const warned: LogEntry[] = [];
    const h = harness(
      undefined,
      undefined,
      createLogger({
        level: "warn",
        pretty: false,
        write: () => {},
        sink: (entry) => warned.push(entry),
      }),
    );
    // Substrate stamps a DELETING actor once, when it marks it; the stamp is
    // how long the delete has been failing.
    const stuckSince = new Date("2026-10-03T11:00:00Z");
    h.substrate.put({
      name: "sbx-ses-000000000001",
      state: "deleting",
      template: "t",
      updateTime: stuckSince,
    });
    h.substrate.put({
      name: "sbx-ses-000000000002",
      state: "deleting",
      template: "t",
    });
    h.substrate.fail("deleteActor", new Error("Substrate unavailable"));
    const listed = await h.driver.lifecycle.list();
    const pass = await h.driver.lifecycle.maintain(listed);
    expect(pass.redeleted).toBe(1);
    expect(pass.failed).toEqual([
      {
        name: "sbx-ses-000000000001",
        state: "deleting",
        since: stuckSince,
        error: "Substrate unavailable",
      },
    ]);
    // The caller sums a pass's failures in one line (sweep.ts).
    expect(warned).toEqual([]);
    expect(h.substrate.actors.size).toBe(1);
    const second = await h.driver.lifecycle.list();
    const before = h.substrate.calls.length;
    let checks = 0;
    expect(
      await h.driver.lifecycle.maintain(second, {
        stopping: () => (checks += 1) > 1,
      }),
    ).toEqual({ redeleted: 1, moved: 0, retired: 0, failed: [] });
    expect(h.substrate.calls.slice(before)).not.toContain("listTemplates ");
    // A shutdown before the first sandbox touches none.
    h.substrate.put({
      name: "sbx-ses-000000000003",
      state: "deleting",
      template: "t",
    });
    const untouched = h.substrate.calls.length;
    expect(
      await h.driver.lifecycle.maintain(await h.driver.lifecycle.list(), {
        stopping: () => true,
      }),
    ).toEqual({ redeleted: 0, moved: 0, retired: 0, failed: [] });
    expect(h.substrate.calls.slice(untouched)).toEqual(["listActors "]);
    // A shutdown between two sandboxes returns the failure it gathered
    // and leaves the second untouched.
    h.substrate.put({
      name: "sbx-ses-000000000004",
      state: "deleting",
      template: "t",
    });
    h.substrate.fail("deleteActor", new Error("Substrate unavailable"));
    let asked = 0;
    const listedTwo = await h.driver.lifecycle.list();
    const beforeStop = h.substrate.calls.length;
    const stopped = await h.driver.lifecycle.maintain(listedTwo, {
      stopping: () => (asked += 1) > 1,
    });
    expect(stopped.retired).toBe(0);
    expect(stopped.failed.map((failure) => failure.name)).toEqual([
      "sbx-ses-000000000003",
    ]);
    expect(h.substrate.calls.slice(beforeStop)).not.toContain(
      "getActor sbx-ses-000000000004",
    );
  });

  it("prepares the template, and logs instead of rejecting when it cannot", async () => {
    const h = harness();
    h.substrate.fail("ensureAtespace", new Error("no Substrate"));
    await expect(h.driver.lifecycle.prepare()).resolves.toBeUndefined();
    expect(h.driver.internals.keeper.readyNow()).toBe(false);
    await h.driver.lifecycle.prepare();
    expect(h.driver.internals.keeper.readyNow()).toBe(true);
  });
});

describe("the egress policy of an existing sandbox", () => {
  it("is replaced by a changed configuration's rules, once per process for a running one", async () => {
    const h = harness();
    h.substrate.put({
      name: ACTOR,
      state: "running",
      template: "stigmer-runner-old",
      policy: [],
    });
    await h.driver.provisioner.ensureSessionSandbox(SESSION, facts);
    expect(h.substrate.actors.get(ACTOR)?.policy?.length).toBeGreaterThan(0);
    await h.driver.provisioner.ensureSessionSandbox(SESSION, facts);
    expect(
      h.substrate.calls.filter((c) => c === `ensureEgressPolicy ${ACTOR}`),
    ).toHaveLength(1);
  });

  it("is reconciled on every wake from storage", async () => {
    const h = harness();
    h.substrate.put({
      name: ACTOR,
      state: "suspended",
      template: "stigmer-runner-old",
    });
    await h.driver.provisioner.ensureSessionSandbox(SESSION, facts);
    await h.driver.lifecycle.suspend("session", SESSION);
    await h.driver.provisioner.ensureSessionSandbox(SESSION, facts);
    expect(
      h.substrate.calls.filter((c) => c === `ensureEgressPolicy ${ACTOR}`),
    ).toHaveLength(2);
  });
});

describe("a driver booted with narrower lanes over a sandbox from wider ones (stigmer#2984)", () => {
  it("names another current template, so the sandbox lists as started under another configuration", async () => {
    let t = Date.parse("2026-10-03T12:00:00Z");
    const now = () => t;
    const substrate = new FakeSubstrate(now);
    const boot = (lanes: SubstrateDriverSettings) =>
      newSubstrateSandboxDriverOverGateway({
        config,
        settings: lanes,
        logger: silentLogger,
        gateway: substrate,
        fetch: fakeRouter().fetch,
        now,
        sleep: async (ms) => {
          t += ms;
        },
      });
    const wide = boot({
      ...settings,
      extraHttpEgress: [{ host: "temporal-frontend.temporal.svc", port: 7233 }],
    });
    await wide.provisioner.ensureSessionSandbox(SESSION, facts);
    const narrow = boot(settings);
    const other = sandboxBaseName("session", "ses_02new");
    await narrow.provisioner.ensureSessionSandbox("ses_02new", {
      ...facts,
      taskQueue: "session:ses_02new",
    });

    expect(narrow.lifecycle.currentTemplate()).not.toBe(
      wide.lifecycle.currentTemplate(),
    );
    const listed = new Map(
      (await narrow.lifecycle.list()).map((actor) => [actor.name, actor]),
    );
    expect(listed.get(ACTOR)?.state).toBe("running");
    expect(listed.get(ACTOR)?.template).toBe(wide.lifecycle.currentTemplate());
    expect(listed.get(other)?.template).toBe(
      narrow.lifecycle.currentTemplate(),
    );
  });
});

describe("a session's Environment", () => {
  function limitedTo(...hosts: string[]): EnvironmentFacts {
    return {
      id: "env_1",
      network: {
        mode: "limited",
        hosts: hosts.map((host) => ({ host, cleartext: false })),
      },
      packages: { apt: ["ripgrep"], cargo: [], gem: [], go: [], npm: [], pip: [] },
    };
  }

  function httpsHostsOf(policy: readonly EgressRule[] | undefined): string[] {
    return (policy ?? []).flatMap((rule) => rule.https?.hostnames ?? []);
  }

  function policyWrites(h: ReturnType<typeof harness>): number {
    return h.substrate.calls.filter((c) => c === `ensureEgressPolicy ${ACTOR}`)
      .length;
  }

  it("can be limited only while HTTPS egress is on, and its packages installed either way", () => {
    expect(harness().driver.provisioner.environmentSupport).toEqual({
      limitedNetworking: true,
      packages: true,
    });
    const closed = newSubstrateSandboxDriverOverGateway({
      config,
      settings: { ...settings, httpsEgress: "none" },
      logger: silentLogger,
      gateway: new FakeSubstrate(),
    });
    expect(closed.provisioner.environmentSupport).toEqual({
      limitedNetworking: false,
      packages: true,
    });
  });

  it("limited: the policy written has no HTTPS wildcard and names its hosts", async () => {
    const h = harness();
    await h.driver.provisioner.ensureSessionSandbox(SESSION, {
      ...facts,
      environment: limitedTo("example.com", "pypi.org"),
    });
    const https = httpsHostsOf(h.substrate.actors.get(ACTOR)?.policy);
    expect(https).not.toContain("*");
    expect(https).toEqual(expect.arrayContaining(["example.com", "pypi.org"]));
  });

  it("a running sandbox's next ensure with the same facts writes no policy; a changed host list replaces it at that ensure", async () => {
    const h = harness();
    h.substrate.put({
      name: ACTOR,
      state: "running",
      template: "stigmer-runner-old",
    });
    const first = { ...facts, environment: limitedTo("example.com") };
    await h.driver.provisioner.ensureSessionSandbox(SESSION, first);
    expect(policyWrites(h)).toBe(1);
    await h.driver.provisioner.ensureSessionSandbox(SESSION, first);
    expect(policyWrites(h)).toBe(1);

    await h.driver.provisioner.ensureSessionSandbox(SESSION, {
      ...facts,
      environment: limitedTo("example.org"),
    });
    expect(policyWrites(h)).toBe(2);
    const https = httpsHostsOf(h.substrate.actors.get(ACTOR)?.policy);
    expect(https).toContain("example.org");
    expect(https).not.toContain("example.com");
  });

  it("a wake from storage always reconciles, even with facts this process already wrote", async () => {
    const h = harness();
    const limited = { ...facts, environment: limitedTo("example.com") };
    h.substrate.put({
      name: ACTOR,
      state: "suspended",
      template: "stigmer-runner-old",
    });
    await h.driver.provisioner.ensureSessionSandbox(SESSION, limited);
    await h.driver.lifecycle.suspend("session", SESSION);
    await h.driver.provisioner.ensureSessionSandbox(SESSION, limited);
    expect(policyWrites(h)).toBe(2);
  });

  it("the attach push carries the runner's half, never the hosts; a push without an Environment carries none", async () => {
    const h = harness();
    const environment = limitedTo("example.com");
    await h.driver.provisioner.ensureSessionSandbox(SESSION, {
      ...facts,
      environment,
    });
    expect(h.router.pushes[0]?.environment).toEqual(
      runnerEnvironmentOf(environment),
    );
    expect(JSON.stringify(h.router.pushes[0])).not.toContain("example.com");

    const bare = harness();
    await bare.driver.provisioner.ensureSessionSandbox(SESSION, facts);
    expect(bare.router.pushes[0]).not.toHaveProperty("environment");
  });
});

describe("configuration the driver refuses", () => {
  it("no backend endpoint, an image not pinned by digest, or a secret the runner does not take", () => {
    expect(() =>
      validateSubstrateDriverConfig({ ...config, backendEndpoint: "" }),
    ).toThrow(/STIGMER_SANDBOX_BACKEND_ENDPOINT/);
    expect(() =>
      validateSubstrateDriverConfig({
        ...config,
        runnerImage: "ghcr.io/stigmer/runner:latest",
      }),
    ).toThrow(/pinned by digest/);
    expect(() =>
      validateSubstrateDriverConfig({
        ...config,
        runnerSecretEnv: { GITHUB_TOKEN: "ghp" },
      }),
    ).toThrow(/cannot push GITHUB_TOKEN/);
  });
});

describe("workers leaving", () => {
  const A = "sbx-ses-00000000000a";
  const B = "sbx-ses-00000000000b";
  const C = "sbx-ses-00000000000c";

  it("lists no actor when no worker is draining", async () => {
    const h = harness();
    h.substrate.workers.set("w-1", "active");
    h.substrate.workers.set("w-2", "unavailable");
    h.substrate.put({ name: A, state: "running", template: "t", worker: "w-1" });
    expect(await h.driver.lifecycle.draining()).toEqual([]);
    expect(h.substrate.calls).toEqual(["listWorkers "]);
  });

  it("names only the running sandboxes on a draining worker, each with when this process first saw the drain", async () => {
    const h = harness();
    const t0 = new Date(h.now());
    h.substrate.workers.set("w-1", "draining");
    h.substrate.workers.set("w-2", "active");
    h.substrate.put({ name: A, state: "running", template: "t", worker: "w-1" });
    h.substrate.put({ name: B, state: "running", template: "t", worker: "w-2" });
    h.substrate.put({ name: C, state: "suspended", template: "t" });
    const first = await h.driver.lifecycle.draining();
    expect(first.map((d) => [d.actor.name, d.actor.worker, d.drainingSince])).toEqual([
      [A, "w-1", t0],
    ]);
    expect(h.substrate.calls).toEqual(["listWorkers ", "listActors "]);

    h.advance(5 * 60_000);
    const t1 = new Date(h.now());
    h.substrate.workers.set("w-2", "draining");
    const second = await h.driver.lifecycle.draining();
    expect(second.map((d) => [d.actor.name, d.drainingSince])).toEqual([
      [A, t0],
      [B, t1],
    ]);
  });

  it("forgets a drain once its worker is gone, so a worker of that name starts its own clock", async () => {
    const h = harness();
    h.substrate.workers.set("w-1", "draining");
    h.substrate.put({ name: A, state: "running", template: "t", worker: "w-1" });
    await h.driver.lifecycle.draining();
    h.substrate.workers.delete("w-1");
    expect(await h.driver.lifecycle.draining()).toEqual([]);
    h.advance(60_000);
    h.substrate.workers.set("w-1", "draining");
    const [again] = await h.driver.lifecycle.draining();
    expect(again?.drainingSince).toEqual(new Date(h.now()));
  });

  it("answers empty when the worker read is refused, warning once with the grant named", async () => {
    const warned: LogEntry[] = [];
    const h = harness(
      undefined,
      undefined,
      createLogger({
        level: "warn",
        pretty: false,
        write: () => {},
        sink: (entry) => warned.push(entry),
      }),
    );
    const refusal = () =>
      new SubstratePermissionError(
        "Substrate's Control API refused to list workers (permission denied); ... needs the global viewer role ...",
      );
    h.substrate.fail("listWorkers", refusal);
    h.substrate.fail("listWorkers", refusal);
    h.substrate.put({ name: A, state: "running", template: "t", worker: "w-1" });
    expect(await h.driver.lifecycle.draining()).toEqual([]);
    expect(await h.driver.lifecycle.draining()).toEqual([]);
    expect(h.substrate.calls).toEqual(["listWorkers ", "listWorkers "]);
    expect(warned.map((entry) => entry.message)).toEqual([
      "Substrate refused this server the worker list, so a sandbox awake on a leaving worker is not stored before it goes; grant the server's identity Substrate's global viewer role to protect them",
    ]);
    expect(String(warned[0]?.fields?.error)).toMatch(/global viewer/);
  });

  it("throws any other failure of the worker read", async () => {
    const h = harness();
    h.substrate.fail("listWorkers", new Error("unavailable"));
    await expect(h.driver.lifecycle.draining()).rejects.toThrow("unavailable");
  });

  it("a durable suspend asks the gateway for one; every other suspend does not", async () => {
    const h = harness();
    h.substrate.put({ name: ACTOR, state: "running", template: "t", worker: "w-1" });
    expect(
      await h.driver.lifecycle.suspend("session", SESSION, undefined, {
        durable: true,
      }),
    ).toBe("done");
    await h.driver.lifecycle.resume("session", SESSION, facts);
    await h.driver.lifecycle.suspend("session", SESSION);
    expect(h.substrate.suspensions).toEqual([
      { name: ACTOR, durable: true },
      { name: ACTOR, durable: false },
    ]);
    expect(h.substrate.actors.get(ACTOR)?.worker).toBeUndefined();
  });
});
