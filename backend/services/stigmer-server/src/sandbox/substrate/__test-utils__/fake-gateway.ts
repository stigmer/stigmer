/**
 * An in-memory Substrate behind the SubstrateGateway seam, for the driver's
 * and the sweep's suites: actors and templates with Substrate's state rules,
 * in the driver's words (a created actor is suspended; resume wakes
 * suspended; suspend takes running; a move needs suspended; revert takes
 * crashed and clears why it crashed, as Substrate does), every call
 * recorded in order, and a queue of
 * scripted failures per method so a test can make one call answer
 * ABORTED, crash, or run out of workers. An egress policy is created when
 * missing and replaced when its rules differ, as the real gateway does.
 * Workers are names with a state; an actor may name the worker hosting it,
 * and a suspend unassigns it, as Substrate does. Each suspend's durability
 * is recorded in `suspensions`. A suspend, resume or revert given a
 * precondition checks it first, as Substrate does under the actor's lease
 * before any shortcut (uid, then version; ABORTED, in Substrate's words),
 * and a move acts at the version read, as the real gateway does; every
 * state change and move bumps the version.
 */
import { equals } from "@bufbuild/protobuf";

import {
  EgressRuleSchema,
  type ActorTemplate,
  type EgressRule,
} from "../gen/api/ateapi/v1/ateapi_pb.js";
import type { RunnerEnvironment } from "../../environment.js";
import {
  SubstrateAbortedError,
  type AtespaceGrant,
  type AtespaceOutcome,
  type AtespacePolicyOutcome,
  type SubstrateActorPrecondition,
  type SubstrateActorView,
  type SubstrateCrashView,
  type SubstrateGateway,
  type SubstrateSandboxState,
  type SubstrateSuspendCall,
  type SubstrateTemplateView,
  type SubstrateWorkerState,
  type SubstrateWorkerView,
} from "../gateway.js";

type Method = keyof SubstrateGateway;

export interface FakeActor {
  name: string;
  uid: string;
  version: bigint;
  state: SubstrateSandboxState;
  template: string;
  createTime: Date;
  updateTime: Date;
  policy: readonly EgressRule[] | undefined;
  /** The worker hosting it, while it has one. */
  worker?: string;
  /** Why it crashed, in the gateway's words, while it is crashed. */
  crash?: SubstrateCrashView;
}

export interface FakeTemplate {
  name: string;
  uid: string;
  version: bigint;
  createTime: Date;
  /** Polls of getTemplate left before the golden snapshot reads published. */
  pollsUntilReady: number;
  goldenError: string;
  spec: ActorTemplate;
}

export class FakeSubstrate implements SubstrateGateway {
  readonly actors = new Map<string, FakeActor>();
  readonly templates = new Map<string, FakeTemplate>();
  readonly calls: string[] = [];
  /** Every worker, by name, with its state. */
  readonly workers = new Map<string, SubstrateWorkerState>();
  /** Every suspend that reached an actor, in order, with its durability. */
  readonly suspensions: Array<{ name: string; durable: boolean }> = [];
  /** Every suspend, resume and revert that reached an actor, with the precondition it carried. */
  readonly preconditions: Array<{
    call: "suspendActor" | "resumeActor" | "revertActor";
    name: string;
    precondition: SubstrateActorPrecondition | undefined;
  }> = [];
  /** Failures to throw, per method, oldest first. */
  readonly failures = new Map<
    Method,
    Array<Error | ((name: string) => Error)>
  >();
  /** Polls a newly created template takes before it is ready. */
  goldenPolls = 0;
  /** Templates whose golden snapshot fails, by name, with the error. */
  readonly goldenErrors = new Map<string, string>();
  /** Answer "refused" to moves. */
  refuseMoves = false;
  /** What ensuring the atespace's access policy answers. */
  atespacePolicy: AtespacePolicyOutcome = "complete";
  atespaceGrants: AtespaceGrant[] = [];
  private uid = 0;

  constructor(private readonly clock: () => number = Date.now) {}

  fail(method: Method, error: Error | ((name: string) => Error)): void {
    const queue = this.failures.get(method) ?? [];
    queue.push(error);
    this.failures.set(method, queue);
  }

  /** Adds an actor directly, as if another process or an earlier run had made it. */
  put(
    actor: Partial<FakeActor> & {
      name: string;
      state: SubstrateSandboxState;
      template: string;
    },
  ): FakeActor {
    const now = new Date(this.clock());
    const full: FakeActor = {
      uid: `uid-${(this.uid += 1)}`,
      version: 1n,
      createTime: now,
      updateTime: now,
      policy: [],
      ...actor,
    };
    this.actors.set(actor.name, full);
    return full;
  }

  putTemplate(name: string, options: Partial<FakeTemplate> = {}): FakeTemplate {
    const template: FakeTemplate = {
      name,
      uid: `tpl-${(this.uid += 1)}`,
      version: 1n,
      createTime: new Date(this.clock()),
      pollsUntilReady: 0,
      goldenError: "",
      spec: {} as ActorTemplate,
      ...options,
    };
    this.templates.set(name, template);
    return template;
  }

  private enter(method: Method, name: string): void {
    this.calls.push(`${method} ${name}`);
    const queue = this.failures.get(method);
    const next = queue?.shift();
    if (next !== undefined)
      throw typeof next === "function" ? next(name) : next;
  }

  private mutate(actor: FakeActor, state: SubstrateSandboxState): void {
    actor.state = state;
    actor.version += 1n;
    actor.updateTime = new Date(this.clock());
  }

  private need(name: string): FakeActor {
    const actor = this.actors.get(name);
    if (actor === undefined) throw new Error(`actor ${name} not found`);
    return actor;
  }

  private precondition(name: string, ok: boolean, what: string): void {
    if (!ok) throw new Error(`FailedPrecondition: ${what} for ${name}`);
  }

  /** Substrate's check of a call's precondition (store.Precondition), in its words. */
  private stillTheActorRead(
    call: "suspendActor" | "resumeActor" | "revertActor",
    actor: FakeActor,
    expected: SubstrateActorPrecondition | undefined,
  ): void {
    this.preconditions.push({ call, name: actor.name, precondition: expected });
    if (expected === undefined) return;
    if (expected.uid !== "" && expected.uid !== actor.uid)
      throw new SubstrateAbortedError(
        `Actor ${actor.name} does not have uid ${expected.uid}`,
      );
    if (
      expected.version !== undefined &&
      expected.version !== 0n &&
      expected.version !== actor.version
    )
      throw new SubstrateAbortedError(
        `Actor ${actor.name} is not at version ${expected.version}, please retry`,
      );
  }

  async ensureAtespace(): Promise<AtespaceOutcome> {
    this.enter("ensureAtespace", "");
    return { policy: this.atespacePolicy, grants: this.atespaceGrants };
  }

  async getActor(name: string): Promise<SubstrateActorView | undefined> {
    this.enter("getActor", name);
    const actor = this.actors.get(name);
    return actor === undefined ? undefined : view(actor);
  }

  async listActors(): Promise<SubstrateActorView[]> {
    this.enter("listActors", "");
    return [...this.actors.values()].map(view);
  }

  async createActor(
    name: string,
    template: string,
  ): Promise<"created" | "exists"> {
    this.enter("createActor", name);
    if (this.actors.has(name)) return "exists";
    if (!this.templates.has(template))
      throw new Error("FailedPrecondition: actor template not found");
    this.put({
      name,
      state: "suspended",
      template,
      policy: undefined,
    });
    return "created";
  }

  async moveActor(
    actor: SubstrateActorView,
    template: string,
  ): Promise<SubstrateActorView | "refused"> {
    this.enter("moveActor", actor.name);
    const stored = this.need(actor.name);
    if (stored.uid !== actor.uid || stored.version !== actor.version)
      throw new SubstrateAbortedError(
        `actor ${actor.name} changed since it was read`,
      );
    // Substrate answers FAILED_PRECONDITION for a missing target template
    // and an actor not asleep, as for volumes that differ.
    if (this.refuseMoves || stored.state !== "suspended" || !this.templates.has(template))
      return "refused";
    stored.template = template;
    stored.version += 1n;
    return view(stored);
  }

  async resumeActor(
    name: string,
    precondition?: SubstrateActorPrecondition,
  ): Promise<void> {
    this.enter("resumeActor", name);
    const actor = this.need(name);
    this.stillTheActorRead("resumeActor", actor, precondition);
    if (actor.state === "running") return;
    this.precondition(
      name,
      actor.state === "suspended",
      `resume from ${actor.state}`,
    );
    this.mutate(actor, "running");
  }

  async suspendActor(
    name: string,
    options?: SubstrateSuspendCall,
  ): Promise<void> {
    this.enter("suspendActor", name);
    const actor = this.need(name);
    this.stillTheActorRead("suspendActor", actor, options?.precondition);
    this.suspensions.push({ name, durable: options?.durable === true });
    if (actor.state === "suspended") return;
    this.precondition(
      name,
      actor.state === "running",
      `suspend from ${actor.state}`,
    );
    this.mutate(actor, "suspended");
    delete actor.worker;
  }

  async revertActor(
    name: string,
    precondition?: SubstrateActorPrecondition,
  ): Promise<void> {
    this.enter("revertActor", name);
    const actor = this.need(name);
    this.stillTheActorRead("revertActor", actor, precondition);
    this.precondition(
      name,
      actor.state === "crashed",
      `revert from ${actor.state}`,
    );
    delete actor.crash;
    this.mutate(actor, "suspended");
  }

  async deleteActor(name: string): Promise<void> {
    this.enter("deleteActor", name);
    this.actors.delete(name);
  }

  async ensureEgressPolicy(
    name: string,
    rules: readonly EgressRule[],
  ): Promise<"created" | "unchanged" | "replaced"> {
    this.enter("ensureEgressPolicy", name);
    const actor = this.need(name);
    if (actor.policy === undefined) {
      actor.policy = rules;
      return "created";
    }
    const same =
      actor.policy.length === rules.length &&
      rules.every((rule, i) => {
        const current = actor.policy?.[i];
        return current !== undefined && equals(EgressRuleSchema, current, rule);
      });
    if (same) return "unchanged";
    actor.policy = rules;
    return "replaced";
  }

  async getTemplate(name: string): Promise<SubstrateTemplateView | undefined> {
    this.enter("getTemplate", name);
    const template = this.templates.get(name);
    if (template === undefined) return undefined;
    if (template.pollsUntilReady > 0) template.pollsUntilReady -= 1;
    return templateView(template);
  }

  async listTemplates(): Promise<SubstrateTemplateView[]> {
    this.enter("listTemplates", "");
    return [...this.templates.values()].map(templateView);
  }

  async createTemplate(template: ActorTemplate): Promise<"created" | "exists"> {
    const name = template.metadata?.name ?? "";
    this.enter("createTemplate", name);
    if (this.templates.has(name)) return "exists";
    this.putTemplate(name, {
      pollsUntilReady: this.goldenPolls,
      goldenError: this.goldenErrors.get(name) ?? "",
      spec: template,
    });
    return "created";
  }

  async deleteTemplate(template: SubstrateTemplateView): Promise<void> {
    this.enter("deleteTemplate", template.name);
    this.goldenErrors.delete(template.name);
    this.templates.delete(template.name);
  }

  async listWorkers(): Promise<SubstrateWorkerView[]> {
    this.enter("listWorkers", "");
    return [...this.workers].map(([name, state]) => ({ name, state }));
  }
}

function view(actor: FakeActor): SubstrateActorView {
  return {
    name: actor.name,
    uid: actor.uid,
    version: actor.version,
    state: actor.state,
    template: actor.template,
    createTime: actor.createTime,
    updateTime: actor.updateTime,
    ...(actor.worker !== undefined ? { worker: actor.worker } : {}),
    ...(actor.crash !== undefined ? { crash: actor.crash } : {}),
  };
}

function templateView(template: FakeTemplate): SubstrateTemplateView {
  return {
    name: template.name,
    uid: template.uid,
    version: template.version,
    createTime: template.createTime,
    goldenReady: template.goldenError === "" && template.pollsUntilReady === 0,
    goldenError: template.pollsUntilReady === 0 ? template.goldenError : "",
  };
}

/** One push as the router stand-in recorded it; `environment` only when the push carried one. */
export interface FakePush {
  actor: string;
  taskQueue: string;
  secrets: Record<string, string>;
  environment?: RunnerEnvironment;
}

/** A router stand-in: answers each push with what `answer` returns and records the bodies. */
export function fakeRouter(
  answer: (
    actor: string,
    body: { taskQueue: string; secrets: Record<string, string> },
  ) => {
    status: number;
    body?: Record<string, unknown>;
  } = () => ({ status: 200, body: { started: true } }),
): {
  fetch: typeof fetch;
  pushes: FakePush[];
} {
  const pushes: FakePush[] = [];
  const fetchImpl = (async (
    _url: string | URL | Request,
    init?: RequestInit,
  ) => {
    const headers = new Headers(init?.headers);
    const target = headers.get("ate-target-actor") ?? "";
    const actor = target.slice(target.indexOf("/") + 1);
    const body = JSON.parse(String(init?.body)) as Omit<FakePush, "actor">;
    pushes.push({ actor, ...body });
    const reply = answer(actor, body);
    return new Response(JSON.stringify(reply.body ?? {}), {
      status: reply.status,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return { fetch: fetchImpl, pushes };
}
