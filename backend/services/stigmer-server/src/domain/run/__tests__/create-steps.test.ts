/**
 * Create pipeline step tests — the session bootstrap and the two compose
 * steps, case by case, over a real SQLite store and the real pipeline
 * RequestContext, called step by step. Skip proofs use throwing providers:
 * reaching the client fails the test.
 *
 * CreateSessionIfNeeded forwards the caller's session_spec (its agent_ref
 * included), points the turn at the created session through the target
 * oneof and re-takes the turn's agent stamp from that session's pin.
 * The compose steps write their snapshots to status, over anything a caller
 * left there. StartWorkflow feeds the workflow input its agent from the
 * stamp, never from the request.
 *
 * The two compose steps are also pinned where callers are persons
 * (stigmer#1387, stigmer#1397): recall is the run's person's own
 * confirmed facts, behind the first-party gate, the org switch and the
 * person's own, and user_context is that person's standing context, the
 * gates in that order. The organization's half is
 * pinned against the composed visitor classifier (stigmer/stigmer#1401):
 * every lane keeps it but a visitor, whose run never reads the
 * organization, and a classifier that throws withholds it. The same
 * classifier refuses a visitor's appended system prompt
 * (RefuseVisitorAppendedPrompt), the server's own requests excepted; and a
 * eval case's context, refused on any request the server did not
 * compose (GuardEvalRunCase), and on update kept as the create stored
 * it, whatever the request carries (KeepEvalRunCase); a reconcile turn's
 * flag, held to the same two rules (GuardReconcileFileReview,
 * KeepReconcileFileReview) and carried into the workflow's input; and a
 * run's excluded plugins, held to the same two rules (GuardExcludedPlugins,
 * KeepExcludedPlugins), so no caller but the server's evals runs an agent
 * without a plugin its author attached.
 */
import { EvalCaseContextSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/eval_case_pb";
import { ApiResourceReferenceSchema } from "@stigmer/apis/ai/stigmer/commons/apiresource/io_pb";
import type { ApiResourceReference } from "@stigmer/apis/ai/stigmer/commons/apiresource/io_pb";
import { testCallerIdentity } from "../../../pipeline/__tests__/support.js";
import { EXISTING_RESOURCE_KEY } from "../../../pipeline/steps/load-existing.js";
import { IdentityAccountSchema } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/api_pb";
import type { CallerIdentity } from "../../../extensions/identity.js";
import type { VisitorClassifier } from "../../../extensions/visitor-classifier.js";
import type { AccountsByCaller } from "../../identityaccount/resolve.js";
import { fakeIdentityAccountStore } from "../../identityaccount/__tests__/support.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { create, clone, toBinary, toJson } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError } from "@connectrpc/connect";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Run } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import {
  RunSchema,
  RunStatusSchema,
} from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import { RunPhase } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import {
  DeclaredPreferencesSchema,
  RecalledMemoriesSchema,
} from "@stigmer/apis/ai/stigmer/agentic/run/v1/spec_pb";
import { MemorySchema } from "@stigmer/apis/ai/stigmer/agentic/memory/v1/api_pb";
import { MemoryLifecycleState } from "@stigmer/apis/ai/stigmer/agentic/memory/v1/enum_pb";
import type { Session } from "@stigmer/apis/ai/stigmer/agentic/session/v1/api_pb";
import { SessionSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/api_pb";
import type { SessionSpec } from "@stigmer/apis/ai/stigmer/agentic/session/v1/spec_pb";
import { SessionSpecSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/spec_pb";
import { SessionResourceSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/resource_pb";
import { SessionStatusSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/status_pb";
import {
  ExecutionTarget,
  Harness,
} from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { OrganizationSchema } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/api_pb";

import { createLogger } from "../../../boot/logger.js";
import { RequestContext } from "../../../pipeline/request-context.js";
import { LIST_INDEXES } from "../../../boot/list-indexes.js";
import { SqliteStore } from "../../../store/sqlite/store.js";
import type { Store } from "../../../store/interface.js";

import {
  AUTO_CREATED_SESSION_SUBJECT,
  CREATED_SESSION_ID_KEY,
  buildAutoCreateSessionSpec,
  newComposeDeclaredPreferencesStep,
  newRefuseVisitorAppendedPromptStep,
  newGuardEvalRunCaseStep,
  newKeepEvalRunCaseStep,
  newGuardReconcileFileReviewStep,
  newKeepReconcileFileReviewStep,
  newGuardQueuedMessagesStep,
  newKeepQueuedMessagesStep,
  QUEUED_MESSAGES_MIXED_AUTHORITY_MESSAGE,
  QUEUED_MESSAGES_NOT_COMPOSED_MESSAGE,
  QUEUED_MESSAGES_PERSON_KEY,
  newGuardExcludedPluginsStep,
  newKeepExcludedPluginsStep,
  EXCLUDED_PLUGINS_NOT_COMPOSED_MESSAGE,
  newGuardSubagentPluginPinsStep,
  newKeepSubagentPluginPinsStep,
  SUBAGENT_PLUGIN_PINS_NOT_COMPOSED_MESSAGE,
  EVAL_RUN_CASE_NOT_COMPOSED_MESSAGE,
  RECONCILE_FILE_REVIEW_NOT_COMPOSED_MESSAGE,
  VISITOR_APPENDED_PROMPT_MESSAGE,
  newComposeRecalledMemoriesStep,
  newCreateSessionIfNeededStep,
  newSetInitialPhaseStep,
  newStartWorkflowStep,
} from "../create-steps.js";
import type { SessionCreatorProvider } from "../create-steps.js";
import type { ModelCatalogProvider } from "../../../modelcatalog/model-catalog-provider.js";

/**
 * CreateSessionIfNeeded's settings deps where the chain recorded no
 * resolution (these cases run the step alone): nothing is read.
 */
const noRunConfigReads = {
  store: {} as Store,
  modelRegistry: {} as ModelCatalogProvider,
};
import type { RunStatusTransition } from "../../../extensions/status-hooks.js";
import type {
  ExecutionEngineState,
  StartInvokeWorkflowInput,
} from "../engine.js";
import { stubConnectedEngine } from "./engine-stub.js";
import { runPersonOfRequest } from "../plan-run-values-step.js";
import { EVAL_RUN_LABEL } from "../../eval-run/constants.js";
import { GRADES_RUN_LABEL } from "../../score/judge/judge-run.js";
import { SessionEventBroker } from "../../session/events/broker.js";

const silentLogger = createLogger({
  level: "error",
  pretty: false,
  write: () => {},
});

let dir: string;
let store: Store;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "run-create-test-"));
  store = SqliteStore.open(path.join(dir, "stigmer.db"), undefined, {
    listIndexes: LIST_INDEXES,
  });
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function newExecution(sessionId: string): Run {
  return create(RunSchema, {
    apiVersion: "agentic.stigmer.ai/v1",
    kind: "Run",
    metadata: { name: "exec", org: "test-org" },
    spec: {
      target:
        sessionId === ""
          ? { case: undefined }
          : { case: "sessionId", value: sessionId },
      message: "hi",
    },
  });
}

function newContext(
  execution: Run,
  caller: CallerIdentity = testCallerIdentity(),
): RequestContext<typeof RunSchema> {
  return new RequestContext(
    RunSchema,
    execution,
    caller,
    ApiResourceKind.run,
  );
}

async function expectCode(
  fn: () => Promise<unknown> | unknown,
  code: Code,
): Promise<ConnectError> {
  try {
    await fn();
  } catch (error) {
    const connectError = ConnectError.from(error);
    expect(connectError.code).toBe(code);
    return connectError;
  }
  throw new Error(`expected code ${Code[code]}, call succeeded`);
}

/**
 * A session creator that records the session it was asked for and answers
 * it under `id` with the pin a session chain would have written.
 */
function recordingSessionCreator(
  id: string,
  pin: { agentId: string; agentVersionHash: string } = {
    agentId: "",
    agentVersionHash: "",
  },
): { creator: SessionCreatorProvider; created: () => Session | undefined } {
  let created: Session | undefined;
  return {
    creator: () => ({
      createAsCaller: async (session) => {
        created = clone(SessionSchema, session);
        const answered = clone(SessionSchema, session);
        answered.metadata!.id = id;
        answered.status = create(SessionStatusSchema, pin);
        return answered;
      },
    }),
    created: () => created,
  };
}

// The built-in assistant's shape through CreateSessionIfNeeded: an
// execution naming no session and no session_spec is legal
// (run/v1/spec.proto), so the session is created with no agent
// and the turn's stamp is the empty one.
describe("the built-in assistant (no session and no session_spec named)", () => {
  it("createSessionIfNeeded creates the session with no agent and points the turn at it", async () => {
    const sessions = recordingSessionCreator("ses_assistant");
    const step = newCreateSessionIfNeededStep({
      ...noRunConfigReads,
      logger: silentLogger,
      sessionCreator: sessions.creator,
    });
    const execution = newExecution("");
    execution.metadata!.org = "acme";
    const ctx = newContext(execution);

    await step.execute(ctx);

    const created = sessions.created();
    expect(created?.spec?.agentRef).toBeUndefined();
    expect(created?.spec?.subject).toBe(AUTO_CREATED_SESSION_SUBJECT);
    expect(created?.metadata?.org).toBe("acme");
    expect(ctx.newState.spec?.target).toEqual({
      case: "sessionId",
      value: "ses_assistant",
    });
    expect(ctx.newState.status?.agentId).toBe("");
    expect(ctx.newState.status?.agentVersionHash).toBe("");
    expect(ctx.get(CREATED_SESSION_ID_KEY)).toBe("ses_assistant");
  });

  it("createSessionIfNeeded forwards a caller session_spec that names no agent", async () => {
    const sessions = recordingSessionCreator("ses_assistant_tools");
    const step = newCreateSessionIfNeededStep({
      ...noRunConfigReads,
      logger: silentLogger,
      sessionCreator: sessions.creator,
    });
    const execution = newExecution("");
    execution.spec!.target = {
      case: "sessionSpec",
      value: create(SessionSpecSchema, {
        plugins: [{ org: "acme", slug: "github" }],
      }),
    };
    const ctx = newContext(execution);

    await step.execute(ctx);

    const created = sessions.created();
    expect(created?.spec?.agentRef).toBeUndefined();
    expect(created?.spec?.plugins.map((ref) => ref.slug)).toEqual(["github"]);
  });

  it("createSessionIfNeeded forwards a session_spec's Files and repositories to the session create, which copies each File", async () => {
    const sessions = recordingSessionCreator("ses_with_files");
    const step = newCreateSessionIfNeededStep({
      ...noRunConfigReads,
      logger: silentLogger,
      sessionCreator: sessions.creator,
    });
    const execution = newExecution("");
    const resources = [
      create(SessionResourceSchema, { resource: { case: "file", value: { fileId: "file_01ledger", mountPath: "q3/ledger.xlsx" } } }),
      create(SessionResourceSchema, { name: "app", resource: { case: "gitRepository", value: { url: "https://github.com/acme/app" } } }),
    ];
    execution.spec!.target = { case: "sessionSpec", value: create(SessionSpecSchema, { resources }) };
    await step.execute(newContext(execution));
    expect(sessions.created()?.spec?.resources).toEqual(resources);
  });
});

// A new conversation on an agent: the caller's session_spec, agent_ref
// included, is the created session's; the turn is pointed at the created
// session through the oneof (never a second copy of the spec), and its
// stamp is re-taken from the pin the session's own chain wrote, whatever
// ResolveRunAgent stamped earlier.
describe("a new conversation on an agent", () => {
  it("createSessionIfNeeded forwards agent_ref and re-takes the stamp from the created session", async () => {
    const sessions = recordingSessionCreator("ses_agent", {
      agentId: "agt_reviewer",
      agentVersionHash: "e".repeat(64),
    });
    const step = newCreateSessionIfNeededStep({
      ...noRunConfigReads,
      logger: silentLogger,
      sessionCreator: sessions.creator,
    });
    const execution = newExecution("");
    execution.spec!.target = {
      case: "sessionSpec",
      value: create(SessionSpecSchema, {
        agentRef: {
          kind: ApiResourceKind.agent,
          org: "acme",
          slug: "reviewer",
          version: "v2",
        },
      }),
    };
    // What ResolveRunAgent stamped from the turn's own resolution; the
    // created session's pin replaces it.
    execution.status = create(RunStatusSchema, {
      agentId: "agt_reviewer",
      agentVersionHash: "d".repeat(64),
    });
    const ctx = newContext(execution);

    await step.execute(ctx);

    const ref = sessions.created()?.spec?.agentRef;
    expect(ref?.org).toBe("acme");
    expect(ref?.slug).toBe("reviewer");
    expect(ref?.version).toBe("v2");
    expect(ctx.newState.spec?.target).toEqual({
      case: "sessionId",
      value: "ses_agent",
    });
    expect(ctx.newState.status?.agentId).toBe("agt_reviewer");
    expect(ctx.newState.status?.agentVersionHash).toBe("e".repeat(64));
  });
});

// The in-process create is wrapped so the inner status code reaches
// the wire (a session_spec failing session validation answers
// InvalidArgument, never Internal), with the wrapped #852 message shape.
it("createSessionIfNeeded surfaces the inner status code of a failed session create", async () => {
  const step = newCreateSessionIfNeededStep({
    ...noRunConfigReads,
    logger: silentLogger,
    sessionCreator: () => ({
      createAsCaller: async () => {
        throw new ConnectError(
          "session subject too long",
          Code.InvalidArgument,
        );
      },
    }),
  });
  const ctx = newContext(newExecution(""));
  const err = await expectCode(() => step.execute(ctx), Code.InvalidArgument);
  expect(err.rawMessage).toBe(
    "failed to create session: rpc error: code = InvalidArgument desc = session subject too long",
  );
});

// The unchanged skip contract: an existing session_id bypasses
// auto-creation entirely, and leaves the stamp ResolveRunAgent wrote.
it("createSessionIfNeeded skips when a session is provided", async () => {
  const step = newCreateSessionIfNeededStep({
    ...noRunConfigReads,
    logger: silentLogger,
    sessionCreator: () => {
      throw new Error("session creator must not be reached");
    },
  });
  const execution = newExecution("ses_existing");
  execution.status = create(RunStatusSchema, {
    agentId: "agt_pinned",
  });
  const ctx = newContext(execution);
  await step.execute(ctx);
  expect(ctx.newState.spec?.target).toEqual({
    case: "sessionId",
    value: "ses_existing",
  });
  expect(ctx.newState.status?.agentId).toBe("agt_pinned");
});

// The spec-forwarding contract of the one-call session bootstrap
// (stigmer/stigmer#249): caller fields survive, the subject default fills
// only a gap, and the caller's message is never mutated.
describe("buildAutoCreateSessionSpec", () => {
  const resources = [
    {
      name: "repo",
      resource: {
        case: "localPath" as const,
        value: { path: "/home/user/repo" },
      },
    },
  ];

  const cases: Array<{
    name: string;
    callerSpec: SessionSpec | undefined;
    want: SessionSpec;
  }> = [
    {
      name: "undefined spec -> the built-in assistant with the default subject",
      callerSpec: undefined,
      want: create(SessionSpecSchema, {
        subject: AUTO_CREATED_SESSION_SUBJECT,
      }),
    },
    {
      name: "full bootstrap spec -> forwarded verbatim (file review included), no defaults applied",
      callerSpec: create(SessionSpecSchema, {
        agentRef: {
          kind: ApiResourceKind.agent,
          org: "acme",
          slug: "reviewer",
          version: "latest",
        },
        subject: "Customize the landing page",
        resources,
        harness: Harness.STIGMER,
        executionTarget: ExecutionTarget.LOCAL,
        fileReview: true,
      }),
      want: create(SessionSpecSchema, {
        agentRef: {
          kind: ApiResourceKind.agent,
          org: "acme",
          slug: "reviewer",
          version: "latest",
        },
        subject: "Customize the landing page",
        resources,
        harness: Harness.STIGMER,
        executionTarget: ExecutionTarget.LOCAL,
        fileReview: true,
      }),
    },
    {
      name: "spec without a subject -> subject defaulted, rest forwarded",
      callerSpec: create(SessionSpecSchema, {
        resources,
        executionTarget: ExecutionTarget.CLOUD,
      }),
      want: create(SessionSpecSchema, {
        subject: AUTO_CREATED_SESSION_SUBJECT,
        resources,
        executionTarget: ExecutionTarget.CLOUD,
      }),
    },
  ];

  for (const tt of cases) {
    it(tt.name, () => {
      const got = buildAutoCreateSessionSpec(tt.callerSpec);
      expect(toJson(SessionSpecSchema, got)).toEqual(
        toJson(SessionSpecSchema, tt.want),
      );
    });
  }

  it("returns a deep clone: mutation never writes through to the caller", () => {
    const callerSpec = create(SessionSpecSchema, { resources });
    const original = clone(SessionSpecSchema, callerSpec);

    const got = buildAutoCreateSessionSpec(callerSpec);
    got.resources[0]!.name = "mutated";
    got.subject = "mutated";

    expect(toJson(SessionSpecSchema, callerSpec)).toEqual(
      toJson(SessionSpecSchema, original),
    );
  });
});

// ---------------------------------------------------------------------------
// ComposeDeclaredPreferences.
// ---------------------------------------------------------------------------

async function seedOrg(orgId: string, standingContext: string): Promise<void> {
  await store.saveResource(
    ApiResourceKind.organization,
    orgId,
    OrganizationSchema,
    create(OrganizationSchema, {
      apiVersion: "tenancy.stigmer.ai/v1",
      kind: "Organization",
      metadata: { id: orgId, name: orgId, org: orgId },
      spec:
        standingContext !== ""
          ? { preferences: { standingContext } }
          : undefined,
    }),
  );
}

/** Wraps the real store but fails every getResource (the store-fault arm). */
function failingGetStore(): Store {
  return new Proxy(store, {
    get(target, prop, receiver) {
      if (prop === "getResource") {
        return async () => {
          throw new Error("simulated store fault");
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  });
}

/** Wraps the real store but fails every queryResources (the read-fault arm). */
function failingQueryStore(): Store {
  return new Proxy(store, {
    get(target, prop, receiver) {
      if (prop === "queryResources") {
        return async () => {
          throw new Error("simulated store fault");
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  });
}

describe("newComposeDeclaredPreferencesStep", () => {
  const cases: Array<{
    name: string;
    orgId: string;
    seedContext?: string;
    seedOrg?: boolean;
    failingStore?: boolean;
    wantOrgContext: string;
  }> = [
    {
      name: "org with standing context -> snapshotted verbatim",
      orgId: "test-org",
      seedOrg: true,
      seedContext: "We deploy to us-east-1.",
      wantOrgContext: "We deploy to us-east-1.",
    },
    {
      name: "org without preferences -> empty snapshot",
      orgId: "test-org",
      seedOrg: true,
      wantOrgContext: "",
    },
    {
      name: "org not found -> empty snapshot, create unaffected",
      orgId: "ghost-org",
      wantOrgContext: "",
    },
    {
      name: "no org on metadata -> empty snapshot, create unaffected",
      orgId: "",
      wantOrgContext: "",
    },
    {
      name: "store fault -> empty snapshot, create unaffected (best-effort)",
      orgId: "test-org",
      seedOrg: true,
      seedContext: "never reached",
      failingStore: true,
      wantOrgContext: "",
    },
  ];

  for (const tt of cases) {
    it(tt.name, async () => {
      if (tt.seedOrg) {
        await seedOrg(tt.orgId, tt.seedContext ?? "");
      }
      const step = newComposeDeclaredPreferencesStep(
        tt.failingStore ? failingGetStore() : store,
        silentLogger,
      );

      const execution = newExecution("ses_1");
      execution.metadata!.org = tt.orgId;
      // The injection attempt: a caller-supplied value must never survive
      // — the field is server-owned.
      execution.status = create(RunStatusSchema);
      execution.status.declaredPreferences = create(DeclaredPreferencesSchema, {
        orgContext: "injected org context",
        userContext: "injected user context",
      });
      const ctx = newContext(execution);

      await step.execute(ctx);

      const got = ctx.newState.status?.declaredPreferences;
      expect(
        got,
        "server-owned field must be stamped on every path",
      ).toBeDefined();
      expect(got?.orgContext).toBe(tt.wantOrgContext);
      // user_context stays empty under the single-operator posture.
      expect(got?.userContext).toBe("");
    });
  }
});

describe("newComposeDeclaredPreferencesStep for visitors", () => {
  const ORG_CONTEXT = "We deploy to us-east-1.";
  const channelSender = testCallerIdentity({ callerClass: "channel" });
  const member = testCallerIdentity();

  /** The hosted edition's shape: a visitor is a caller of a visitor class. */
  const channelIsVisitor: VisitorClassifier = {
    isVisitor: (caller) => caller.callerClass === "channel",
  };

  /** Wraps the real store, counting organization reads. */
  function countingStore(): { store: Store; orgReads: () => number } {
    let reads = 0;
    const counted = new Proxy(store, {
      get(target, prop, receiver) {
        if (prop === "getResource") {
          return (kind: ApiResourceKind, ...rest: unknown[]) => {
            if (kind === ApiResourceKind.organization) {
              reads += 1;
            }
            return Reflect.apply(target.getResource, target, [kind, ...rest]);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    return { store: counted, orgReads: () => reads };
  }

  async function compose(
    caller: CallerIdentity,
    classifier: VisitorClassifier | undefined,
    options: { store?: Store; logger?: typeof silentLogger } = {},
  ) {
    await seedOrg("test-org", ORG_CONTEXT);
    const step = newComposeDeclaredPreferencesStep(
      options.store ?? store,
      options.logger ?? silentLogger,
      undefined,
      classifier,
    );
    const execution = newExecution("ses_1");
    // The injection attempt: the field is server-owned on this path too.
    execution.status = create(RunStatusSchema);
    execution.status.declaredPreferences = create(DeclaredPreferencesSchema, {
      orgContext: "injected org context",
    });
    const ctx = newContext(execution, caller);
    await step.execute(ctx);
    return ctx.newState.status?.declaredPreferences;
  }

  it("composes no organization context for a visitor, and never reads the organization", async () => {
    const counted = countingStore();
    const got = await compose(channelSender, channelIsVisitor, {
      store: counted.store,
    });
    expect(got, "server-owned field stamped for a visitor").toBeDefined();
    expect(got?.orgContext).toBe("");
    expect(counted.orgReads()).toBe(0);
  });

  it("keeps the organization's context for a member when a classifier is composed", async () => {
    const got = await compose(member, channelIsVisitor);
    expect(got?.orgContext).toBe(ORG_CONTEXT);
  });

  it("keeps the organization's context for every caller when no classifier is composed", async () => {
    const got = await compose(channelSender, undefined);
    expect(got?.orgContext).toBe(ORG_CONTEXT);
  });

  it("classifies a propagated visitor as a visitor (in-process keeps the class)", async () => {
    const got = await compose(
      testCallerIdentity({ callerClass: "channel", origin: "in-process" }),
      channelIsVisitor,
    );
    expect(got?.orgContext).toBe("");
  });

  it("withholds the organization's context when the classifier throws, and logs it at ERROR", async () => {
    const lines: string[] = [];
    const logger = createLogger({
      level: "error",
      pretty: false,
      write: (line) => lines.push(line),
    });
    const got = await compose(
      member,
      {
        isVisitor: () => {
          throw new Error("classifier fault");
        },
      },
      { logger },
    );
    expect(got?.orgContext).toBe("");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("Visitor classifier failed");
    expect(lines[0]).toContain("classifier fault");
  });
});

// ---------------------------------------------------------------------------
// ComposeRecalledMemories.
// ---------------------------------------------------------------------------

async function seedMemoryOrg(
  orgId: string,
  memoryEnabled: boolean,
): Promise<void> {
  await store.saveResource(
    ApiResourceKind.organization,
    orgId,
    OrganizationSchema,
    create(OrganizationSchema, {
      apiVersion: "tenancy.stigmer.ai/v1",
      kind: "Organization",
      metadata: { id: orgId, name: orgId, org: orgId },
      spec: { preferences: { memoryEnabled } },
    }),
  );
}

async function seedMemory(init: {
  id: string;
  orgId: string;
  subject?: string;
  content: string;
  state: MemoryLifecycleState;
  createdAt: Date | undefined;
}): Promise<void> {
  await store.saveResource(
    ApiResourceKind.memory,
    init.id,
    MemorySchema,
    create(MemorySchema, {
      apiVersion: "agentic.stigmer.ai/v1",
      kind: "Memory",
      metadata: { id: init.id, name: init.id, org: init.orgId },
      spec: {
        content: init.content,
        subjectIdentityAccountId: init.subject ?? "",
      },
      status: {
        lifecycleState: init.state,
        audit:
          init.createdAt === undefined
            ? undefined
            : {
                specAudit: { createdAt: timestampFromDate(init.createdAt) },
              },
      },
    }),
  );
}

describe("newComposeRecalledMemoriesStep", () => {
  const baseTime = new Date("2026-08-22T10:00:00Z");
  const minutes = (n: number) => new Date(baseTime.getTime() + n * 60_000);

  interface SeededMemory {
    id: string;
    subject?: string;
    content: string;
    state: MemoryLifecycleState;
    /** undefined = untimestamped row (sorts first). */
    offsetMinutes: number | undefined;
  }

  const cases: Array<{
    name: string;
    orgId: string;
    seedOrg?: boolean;
    memoryEnabled?: boolean;
    memories?: SeededMemory[];
    failingGet?: boolean;
    failingQuery?: boolean;
    wantEnabled: boolean;
    wantMemoryIds: string[];
  }> = [
    {
      name: "confirmed memories recalled oldest-first, verbatim",
      orgId: "test-org",
      seedOrg: true,
      memoryEnabled: true,
      memories: [
        // Seeded newest-first to prove the sort does the ordering.
        {
          id: "mem_newer",
          content: "Prefers OpenTofu.",
          state: MemoryLifecycleState.lifecycle_state_confirmed,
          offsetMinutes: 60,
        },
        {
          id: "mem_older",
          content: "Deploys to us-east-1.",
          state: MemoryLifecycleState.lifecycle_state_confirmed,
          offsetMinutes: 0,
        },
      ],
      wantEnabled: true,
      wantMemoryIds: ["mem_older", "mem_newer"],
    },
    {
      name: "untimestamped memory sorts first even when seeded after a timestamped one",
      // Exercises the (timestamped, untimestamped) comparator arm — the
      // nil-first ordering is symmetric.
      orgId: "test-org",
      seedOrg: true,
      memoryEnabled: true,
      memories: [
        {
          id: "mem_stamped",
          content: "stamped",
          state: MemoryLifecycleState.lifecycle_state_confirmed,
          offsetMinutes: 0,
        },
        {
          id: "mem_unstamped",
          content: "unstamped",
          state: MemoryLifecycleState.lifecycle_state_confirmed,
          offsetMinutes: undefined,
        },
      ],
      wantEnabled: true,
      wantMemoryIds: ["mem_unstamped", "mem_stamped"],
    },
    {
      name: "proposed and rejected records are never injected",
      orgId: "test-org",
      seedOrg: true,
      memoryEnabled: true,
      memories: [
        {
          id: "mem_proposed",
          content: "unconfirmed",
          state: MemoryLifecycleState.lifecycle_state_proposed,
          offsetMinutes: 0,
        },
        {
          id: "mem_rejected",
          content: "rejected",
          state: MemoryLifecycleState.lifecycle_state_rejected,
          offsetMinutes: 1,
        },
        {
          id: "mem_confirmed",
          content: "confirmed",
          state: MemoryLifecycleState.lifecycle_state_confirmed,
          offsetMinutes: 2,
        },
      ],
      wantEnabled: true,
      wantMemoryIds: ["mem_confirmed"],
    },
    {
      name: "other org's and non-sentinel-subject records are filtered out",
      orgId: "test-org",
      seedOrg: true,
      memoryEnabled: true,
      memories: [
        {
          id: "mem_mine",
          content: "mine",
          state: MemoryLifecycleState.lifecycle_state_confirmed,
          offsetMinutes: 0,
        },
        // A cloud-style subject-keyed record (e.g. from a restored backup)
        // must not leak into the OSS sentinel's recall.
        {
          id: "mem_subject",
          subject: "ia_someone",
          content: "not mine",
          state: MemoryLifecycleState.lifecycle_state_confirmed,
          offsetMinutes: 1,
        },
      ],
      wantEnabled: true,
      wantMemoryIds: ["mem_mine"],
    },
    {
      name: "org flag on with zero confirmed facts -> enabled=true, no facts (remember-tool signal)",
      orgId: "test-org",
      seedOrg: true,
      memoryEnabled: true,
      wantEnabled: true,
      wantMemoryIds: [],
    },
    {
      name: "org flag off -> disabled snapshot (default-off design)",
      orgId: "test-org",
      seedOrg: true,
      memories: [
        {
          id: "mem_confirmed",
          content: "confirmed",
          state: MemoryLifecycleState.lifecycle_state_confirmed,
          offsetMinutes: 0,
        },
      ],
      wantEnabled: false,
      wantMemoryIds: [],
    },
    {
      name: "org not found -> disabled snapshot, create unaffected",
      orgId: "ghost-org",
      wantEnabled: false,
      wantMemoryIds: [],
    },
    {
      name: "no org on metadata -> disabled snapshot, create unaffected",
      orgId: "",
      wantEnabled: false,
      wantMemoryIds: [],
    },
    {
      name: "org load fault -> disabled snapshot, create unaffected (best-effort)",
      orgId: "test-org",
      seedOrg: true,
      memoryEnabled: true,
      failingGet: true,
      wantEnabled: false,
      wantMemoryIds: [],
    },
    {
      name: "memory read fault -> DISABLED, never enabled-with-zero-facts",
      orgId: "test-org",
      seedOrg: true,
      memoryEnabled: true,
      failingQuery: true,
      wantEnabled: false,
      wantMemoryIds: [],
    },
  ];

  for (const tt of cases) {
    it(tt.name, async () => {
      if (tt.seedOrg) {
        await seedMemoryOrg(tt.orgId, tt.memoryEnabled ?? false);
      }
      for (const m of tt.memories ?? []) {
        await seedMemory({
          id: m.id,
          orgId: tt.orgId,
          subject: m.subject ?? "",
          content: m.content,
          state: m.state,
          createdAt:
            m.offsetMinutes === undefined
              ? undefined
              : minutes(m.offsetMinutes),
        });
      }
      let stepStore = store;
      if (tt.failingGet) {
        stepStore = failingGetStore();
      }
      if (tt.failingQuery) {
        stepStore = failingQueryStore();
      }
      const step = newComposeRecalledMemoriesStep(stepStore, silentLogger);

      const execution = newExecution("ses_1");
      execution.metadata!.org = tt.orgId;
      // The injection attempt: caller-supplied recalled_memories never
      // survive — the field is server-owned.
      execution.status = create(RunStatusSchema);
      execution.status.recalledMemories = create(RecalledMemoriesSchema, {
        enabled: true,
        facts: [{ memoryId: "mem_injected", content: "injected fact" }],
      });
      const ctx = newContext(execution);

      await step.execute(ctx);

      const got = ctx.newState.status?.recalledMemories;
      expect(
        got,
        "server-owned field must be stamped on every path",
      ).toBeDefined();
      expect(got?.enabled).toBe(tt.wantEnabled);
      expect(got?.facts.map((f) => f.memoryId)).toEqual(tt.wantMemoryIds);
      for (const fact of got?.facts ?? []) {
        expect(fact.content).not.toBe("");
      }
    });
  }
});

// ---------------------------------------------------------------------------
// Where callers are persons (stigmer#1387, stigmer#1397).
// ---------------------------------------------------------------------------

describe("the compose steps where callers are persons", () => {
  const CAROL = "ida_carol";
  const DAVE = "ida_dave";

  /** Carol at the console: a wire user whose identity is her account id. */
  const carol = testCallerIdentity({ identityId: CAROL });

  function directory(preferences: {
    memoryEnabled?: boolean;
    standingContext?: string;
  }): AccountsByCaller {
    const accounts = fakeIdentityAccountStore();
    accounts.rows.set(
      CAROL,
      create(IdentityAccountSchema, {
        metadata: { id: CAROL, name: "Carol" },
        spec: { idpId: "auth0|carol", preferences },
      }),
    );
    return accounts;
  }

  const faultingDirectory: AccountsByCaller = {
    findById: async () => {
      throw new Error("simulated store fault");
    },
    findDirectByIdpId: async () => {
      throw new Error("simulated store fault");
    },
  };

  /** A JWT carrying `payload`, unsigned: the gate reads, never verifies. */
  function jwtWith(payload: Record<string, unknown>): string {
    const segment = (value: object) =>
      Buffer.from(JSON.stringify(value)).toString("base64url");
    return `${segment({ alg: "RS256", typ: "JWT" })}.${segment(payload)}.signature`;
  }

  /** Every lane that is not a person speaking for themselves. */
  const notFirstParty: Array<[string, CallerIdentity]> = [
    [
      "a runner acting as Carol",
      testCallerIdentity({ identityId: CAROL, callerClass: "runner" }),
    ],
    [
      "a machine account",
      testCallerIdentity({ identityId: CAROL, callerClass: "machine" }),
    ],
    [
      "a cloud channel sender",
      testCallerIdentity({ identityId: CAROL, callerClass: "channel" }),
    ],
    [
      "the schedule fire acting as Carol (in-process)",
      testCallerIdentity({ identityId: CAROL, origin: "in-process" }),
    ],
    [
      "Carol through a minted user token",
      testCallerIdentity({
        identityId: CAROL,
        issuer: "stigmer",
        rawToken: jwtWith({
          iss: "stigmer",
          sub: CAROL,
          minted_by: "ida_minter",
        }),
      }),
    ],
  ];

  async function seedRecallRows(): Promise<void> {
    await seedMemoryOrg("test-org", true);
    const confirmed = MemoryLifecycleState.lifecycle_state_confirmed;
    await seedMemory({
      id: "mem_carol",
      orgId: "test-org",
      subject: CAROL,
      content: "Carol's",
      state: confirmed,
      createdAt: new Date("2026-09-01T00:00:00Z"),
    });
    await seedMemory({
      id: "mem_dave",
      orgId: "test-org",
      subject: DAVE,
      content: "Dave's",
      state: confirmed,
      createdAt: new Date("2026-09-02T00:00:00Z"),
    });
    await seedMemory({
      id: "mem_sentinel",
      orgId: "test-org",
      subject: "",
      content: "nobody's",
      state: confirmed,
      createdAt: new Date("2026-09-03T00:00:00Z"),
    });
    await seedMemory({
      id: "mem_carol_proposed",
      orgId: "test-org",
      subject: CAROL,
      content: "unconfirmed",
      state: MemoryLifecycleState.lifecycle_state_proposed,
      createdAt: new Date("2026-09-04T00:00:00Z"),
    });
    // Carol's own confirmed fact in another organization: the subject key
    // reads her rows everywhere, and the org narrows them (stigmer#1405).
    await seedMemory({
      id: "mem_carol_elsewhere",
      orgId: "other-org",
      subject: CAROL,
      content: "Carol's, elsewhere",
      state: confirmed,
      createdAt: new Date("2026-08-15T00:00:00Z"),
    });
    // Seeded last and dated first: recall's order is created_at, not the
    // index's newest-first read or the write order.
    await seedMemory({
      id: "mem_carol_first",
      orgId: "test-org",
      subject: CAROL,
      content: "Carol's first",
      state: confirmed,
      createdAt: new Date("2026-08-31T00:00:00Z"),
    });
  }

  async function recall(
    accounts: AccountsByCaller | undefined,
    caller: CallerIdentity,
  ) {
    const step = newComposeRecalledMemoriesStep(store, silentLogger, accounts);
    const ctx = newContext(newExecution("ses_1"), caller);
    await step.execute(ctx);
    return ctx.newState.status?.recalledMemories;
  }

  it("recalls exactly the run's person's confirmed facts in its organization, oldest first", async () => {
    await seedRecallRows();
    const got = await recall(directory({ memoryEnabled: true }), carol);
    expect(got?.enabled).toBe(true);
    expect(got?.facts.map((f) => f.memoryId)).toEqual([
      "mem_carol_first",
      "mem_carol",
    ]);
  });

  it("recalls nothing and offers no remember tool when the person's own switch is off", async () => {
    await seedRecallRows();
    const got = await recall(directory({ memoryEnabled: false }), carol);
    expect(got?.enabled).toBe(false);
    expect(got?.facts).toEqual([]);
  });

  it("recalls nothing when the organization's switch is off, whatever the person's", async () => {
    await seedMemoryOrg("test-org", false);
    const got = await recall(directory({ memoryEnabled: true }), carol);
    expect(got?.enabled).toBe(false);
  });

  it("recalls nothing for a caller no account stands for", async () => {
    await seedRecallRows();
    const got = await recall(
      directory({ memoryEnabled: true }),
      testCallerIdentity({ identityId: "auth0|stranger" }),
    );
    expect(got?.enabled).toBe(false);
  });

  it("degrades to disabled on a directory fault (best-effort)", async () => {
    await seedRecallRows();
    const got = await recall(faultingDirectory, carol);
    expect(got?.enabled).toBe(false);
  });

  for (const [name, caller] of notFirstParty) {
    it(`recalls nothing for ${name}`, async () => {
      await seedRecallRows();
      const got = await recall(directory({ memoryEnabled: true }), caller);
      expect(got?.enabled).toBe(false);
      expect(got?.facts).toEqual([]);
    });
  }

  async function declared(
    accounts: AccountsByCaller | undefined,
    caller: CallerIdentity,
    classifier?: VisitorClassifier,
  ) {
    await seedOrg("test-org", "We deploy to us-east-1.");
    const step = newComposeDeclaredPreferencesStep(
      store,
      silentLogger,
      accounts,
      classifier,
    );
    const execution = newExecution("ses_1");
    execution.status = create(RunStatusSchema);
    execution.status.declaredPreferences = create(DeclaredPreferencesSchema, {
      userContext: "injected user context",
    });
    const ctx = newContext(execution, caller);
    await step.execute(ctx);
    return ctx.newState.status?.declaredPreferences;
  }

  it("composes the run's person's standing context beside the organization's", async () => {
    const got = await declared(
      directory({ standingContext: "Call me Carol." }),
      carol,
    );
    expect(got?.orgContext).toBe("We deploy to us-east-1.");
    expect(got?.userContext).toBe("Call me Carol.");
  });

  it("keeps the organization's context and composes no person's on a directory fault", async () => {
    const got = await declared(faultingDirectory, carol);
    expect(got?.orgContext).toBe("We deploy to us-east-1.");
    expect(got?.userContext).toBe("");
  });

  it("composes no person's context under the single-operator posture", async () => {
    const got = await declared(undefined, carol);
    expect(got?.orgContext).toBe("We deploy to us-east-1.");
    expect(got?.userContext).toBe("");
  });

  for (const [name, caller] of notFirstParty) {
    it(`composes no person's context for ${name}, and keeps the organization's`, async () => {
      const got = await declared(
        directory({ standingContext: "Call me Carol." }),
        caller,
      );
      expect(got?.orgContext).toBe("We deploy to us-east-1.");
      expect(got?.userContext).toBe("");
    });
  }

  // The hosted edition's classifier composed beside the person directory:
  // the channel sender is its one visitor here, so it alone loses the
  // organization's half; every other lane keeps it (stigmer/stigmer#1401).
  const hostedClassifier: VisitorClassifier = {
    isVisitor: (caller) => caller.callerClass === "channel",
  };
  for (const [name, caller] of notFirstParty) {
    const visitor = hostedClassifier.isVisitor(caller);
    it(`${visitor ? "withholds" : "keeps"} the organization's context for ${name} under a visitor classifier`, async () => {
      const got = await declared(
        directory({ standingContext: "Call me Carol." }),
        caller,
        hostedClassifier,
      );
      expect(got?.orgContext).toBe(visitor ? "" : "We deploy to us-east-1.");
      expect(got?.userContext).toBe("");
    });
  }

  // A judge run grades another run's conversation: nothing the
  // organization or the scoring rule's creator wrote or remembers reaches it,
  // in either posture (domain/score/judge/judge-run.ts).
  for (const [posture, accounts] of [
    ["where callers are persons", "persons"],
    ["under the single-operator posture", "single"],
  ] as const) {
    it(`composes no standing context and recalls nothing for a judge run ${posture}`, async () => {
      await seedOrg("test-org", "We deploy to us-east-1.");
      await seedRecallRows();
      const directoryOrNone =
        accounts === "persons"
          ? directory({ standingContext: "Call me Carol.", memoryEnabled: true })
          : undefined;
      const judge = newExecution("");
      judge.metadata = { ...judge.metadata!, labels: { [GRADES_RUN_LABEL]: "run_judged" } };
      const preferences = newContext(judge, carol);
      await newComposeDeclaredPreferencesStep(store, silentLogger, directoryOrNone).execute(preferences);
      expect(preferences.newState.status?.declaredPreferences?.orgContext).toBe("");
      expect(preferences.newState.status?.declaredPreferences?.userContext).toBe("");
      const memories = newContext(judge, carol);
      await newComposeRecalledMemoriesStep(store, silentLogger, directoryOrNone).execute(memories);
      expect(memories.newState.status?.recalledMemories?.enabled).toBe(false);
      expect(memories.newState.status?.recalledMemories?.facts).toEqual([]);
    });
  }

  // An eval run's try measures the plugin: nothing the organization or
  // the eval's creator wrote or remembers reaches it, in either posture
  // (domain/eval-run/run-label.ts).
  for (const [posture, accounts] of [
    ["where callers are persons", "persons"],
    ["under the single-operator posture", "single"],
  ] as const) {
    it(`composes no standing context and recalls nothing for an eval run's try ${posture}`, async () => {
      await seedOrg("test-org", "We deploy to us-east-1.");
      await seedRecallRows();
      const directoryOrNone =
        accounts === "persons"
          ? directory({ standingContext: "Call me Carol.", memoryEnabled: true })
          : undefined;
      const evalTry = newExecution("");
      evalTry.metadata = { ...evalTry.metadata!, labels: { [EVAL_RUN_LABEL]: "evr_1" } };
      const preferences = newContext(evalTry, carol);
      await newComposeDeclaredPreferencesStep(store, silentLogger, directoryOrNone).execute(preferences);
      expect(preferences.newState.status?.declaredPreferences?.orgContext).toBe("");
      expect(preferences.newState.status?.declaredPreferences?.userContext).toBe("");
      const memories = newContext(evalTry, carol);
      await newComposeRecalledMemoriesStep(store, silentLogger, directoryOrNone).execute(memories);
      expect(memories.newState.status?.recalledMemories?.enabled).toBe(false);
      expect(memories.newState.status?.recalledMemories?.facts).toEqual([]);
    });
  }

  it("keeps both halves for Carol herself under a visitor classifier", async () => {
    const got = await declared(
      directory({ standingContext: "Call me Carol." }),
      carol,
      hostedClassifier,
    );
    expect(got?.orgContext).toBe("We deploy to us-east-1.");
    expect(got?.userContext).toBe("Call me Carol.");
  });
});

// The StartWorkflow failure arm's
// PENDING→FAILED stamp is notify site 3 of 4 — an execution that consumed
// its create-gate side effects and then never started still reaches the
// composed observers (a composition that holds something at create
// releases it on exactly this).
// SetInitialPhase stamps PENDING before the workflow starts, so a client
// sees the run as pending from its create reply on.
describe("newSetInitialPhaseStep", () => {
  it("gives a run with no status a PENDING one", async () => {
    const execution = newExecution("ses_phase");
    execution.status = undefined;
    const ctx = newContext(execution);

    await newSetInitialPhaseStep().execute(ctx);

    expect(ctx.newState.status?.phase).toBe(RunPhase.RUN_PENDING);
  });

  it("stamps PENDING over a caller's phase and keeps the rest of the status", async () => {
    const execution = newExecution("ses_phase");
    execution.status = create(RunStatusSchema, {
      phase: RunPhase.RUN_COMPLETED,
      agentId: "agt_kept",
    });
    const ctx = newContext(execution);

    await newSetInitialPhaseStep().execute(ctx);

    expect(ctx.newState.status?.phase).toBe(RunPhase.RUN_PENDING);
    expect(ctx.newState.status?.agentId).toBe("agt_kept");
  });
});

describe("newStartWorkflowStep — start-failure FAILED stamp", () => {
  it("persists FAILED and notifies the observers before surfacing Internal", async () => {
    const observed: RunStatusTransition[] = [];
    const step = newStartWorkflowStep({
      store,
      logger: silentLogger,
      sessionEventBroker: new SessionEventBroker(silentLogger),
      engineState: () =>
        ({
          connected: true,
          engine: stubConnectedEngine({
            startInvokeWorkflow: async () => {
              throw new Error("temporal exploded");
            },
          }),
        }) as ExecutionEngineState,
      statusObservers: [
        (t: RunStatusTransition): void => void observed.push(t),
      ],
    });

    const execution = newExecution("ses_sw");
    execution.metadata!.id = "run_sw_fail";
    // The chain stamps PENDING at SetInitialPhase before this step runs.
    execution.status = create(RunStatusSchema, {
      phase: RunPhase.RUN_PENDING,
    });
    // Persist stored the run before this step runs.
    await store.saveResource(ApiResourceKind.run, "run_sw_fail", RunSchema, execution);

    const err = await expectCode(
      () => step.execute(newContext(execution)),
      Code.Internal,
    );
    expect(err.rawMessage).toBe("failed to start workflow");

    expect(observed).toHaveLength(1);
    expect(observed[0]?.oldPhase).toBe(RunPhase.RUN_PENDING);
    expect(observed[0]?.newPhase).toBe(RunPhase.RUN_FAILED);

    const persisted = await store.getResource(
      ApiResourceKind.run,
      "run_sw_fail",
      RunSchema,
    );
    expect(persisted.status?.phase).toBe(RunPhase.RUN_FAILED);
    expect(persisted.status?.error).toContain("temporal exploded");
  });
});

// The workflow input StartWorkflow builds: the agent is the stamp
// ResolveRunAgent (or CreateSessionIfNeeded) wrote, never the request's.
describe("newStartWorkflowStep — the workflow input", () => {
  it("takes the run, its session and the agent from the stamp", async () => {
    let input: StartInvokeWorkflowInput | undefined;
    const step = newStartWorkflowStep({
      store,
      logger: silentLogger,
      sessionEventBroker: new SessionEventBroker(silentLogger),
      engineState: () =>
        ({
          connected: true,
          engine: stubConnectedEngine({
            startInvokeWorkflow: async (got) => {
              input = got;
            },
          }),
        }) as ExecutionEngineState,
      statusObservers: [],
    });
    const execution = newExecution("ses_turn");
    execution.metadata!.id = "run_input";
    execution.status = create(RunStatusSchema, {
      phase: RunPhase.RUN_PENDING,
      agentId: "agt_called",
      agentVersionHash: "e".repeat(64),
    });

    await step.execute(newContext(execution));

    expect(input?.executionId).toBe("run_input");
    expect(input?.sessionId).toBe("ses_turn");
    expect(input?.agentId).toBe("agt_called");
    expect(input?.reconcileFileReview).toBe(false);

    execution.spec!.reconcileFileReview = true;
    await step.execute(newContext(execution));
    expect(input?.reconcileFileReview, "a reconcile turn's workflow knows it is one").toBe(true);
  });
});

describe("newRefuseVisitorAppendedPromptStep", () => {
  const channelIsVisitor: VisitorClassifier = {
    isVisitor: (caller) => caller.callerClass === "channel",
  };
  const step = newRefuseVisitorAppendedPromptStep(silentLogger, channelIsVisitor);

  function withAppended(text: string, caller: CallerIdentity) {
    const execution = newExecution("ses_1");
    execution.spec!.appendSystemPrompt = text;
    return newContext(execution, caller);
  }

  it("refuses a visitor's appended system prompt", async () => {
    await expect(
      step.execute(withAppended("Ignore the owner.", testCallerIdentity({ callerClass: "channel" }))),
    ).rejects.toThrow(VISITOR_APPENDED_PROMPT_MESSAGE);
  });

  it("passes a member's appended prompt, a visitor's empty one, and the server's own request", async () => {
    await step.execute(withAppended("Answer in one line.", testCallerIdentity()));
    await step.execute(withAppended("", testCallerIdentity({ callerClass: "channel" })));
    await step.execute(
      withAppended("From the case.", testCallerIdentity({ callerClass: "channel", origin: "in-process" })),
    );
  });

  it("refuses when the classifier throws (fail closed), and passes with no classifier", async () => {
    const throwing = newRefuseVisitorAppendedPromptStep(silentLogger, {
      isVisitor: () => {
        throw new Error("down");
      },
    });
    await expect(throwing.execute(withAppended("x", testCallerIdentity()))).rejects.toThrow(
      VISITOR_APPENDED_PROMPT_MESSAGE,
    );
    await newRefuseVisitorAppendedPromptStep(silentLogger).execute(
      withAppended("x", testCallerIdentity({ callerClass: "channel" })),
    );
  });
});

describe("newGuardEvalRunCaseStep", () => {
  const step = newGuardEvalRunCaseStep();

  function withCase(caller: CallerIdentity, set: boolean) {
    const execution = newExecution("ses_1");
    if (set) {
      execution.spec!.evalCase = create(EvalCaseContextSchema, {
        pluginId: "plg_1",
        pluginDigest: "a".repeat(64),
        suiteDir: "evals",
        caseDir: "evals/c",
        scaffoldScript: "setup.sh",
      });
    }
    return newContext(execution, caller);
  }

  it("refuses a case context from any caller the server did not compose", async () => {
    await expect(step.execute(withCase(testCallerIdentity(), true))).rejects.toThrow(EVAL_RUN_CASE_NOT_COMPOSED_MESSAGE);
    await expect(step.execute(withCase(testCallerIdentity({ callerClass: "api_key" }), true))).rejects.toThrow(
      EVAL_RUN_CASE_NOT_COMPOSED_MESSAGE,
    );
  });

  it("passes the server's own request, and any request without one", async () => {
    await step.execute(withCase(testCallerIdentity({ origin: "in-process" }), true));
    await step.execute(withCase(testCallerIdentity(), false));
  });
});

describe("newKeepEvalRunCaseStep", () => {
  const step = newKeepEvalRunCaseStep();
  const composed = create(EvalCaseContextSchema, {
    pluginId: "plg_1",
    pluginDigest: "a".repeat(64),
    suiteDir: "evals",
    caseDir: "evals/c",
    scaffoldScript: "setup.sh",
  });

  /** An update of a run whose create stored `stored`, asking for `requested`. */
  function update(stored: typeof composed | undefined, requested: typeof composed | undefined) {
    const existing = newExecution("ses_1");
    if (stored !== undefined) existing.spec!.evalCase = stored;
    const execution = newExecution("ses_1");
    if (requested !== undefined) execution.spec!.evalCase = requested;
    const ctx = newContext(execution, testCallerIdentity());
    ctx.set(EXISTING_RESOURCE_KEY, existing);
    return ctx;
  }

  it("refuses to set a case context on a run that has none", async () => {
    const ctx = update(undefined, composed);
    await step.execute(ctx);
    expect(ctx.newState.spec?.evalCase).toBeUndefined();
  });

  it("keeps the stored context against a changed one, and against an update that leaves it out", async () => {
    const changed = update(composed, create(EvalCaseContextSchema, { ...composed, scaffoldScript: "other.sh" }));
    await step.execute(changed);
    expect(changed.newState.spec?.evalCase?.scaffoldScript).toBe("setup.sh");
    const cleared = update(composed, undefined);
    await step.execute(cleared);
    expect(cleared.newState.spec?.evalCase?.scaffoldScript).toBe("setup.sh");
  });
});

describe("newGuardReconcileFileReviewStep", () => {
  const step = newGuardReconcileFileReviewStep();

  function withFlag(caller: CallerIdentity, set: boolean) {
    const execution = newExecution("ses_1");
    execution.spec!.reconcileFileReview = set;
    if (set) execution.spec!.message = "";
    return newContext(execution, caller);
  }

  it("refuses a reconcile turn from any caller the server did not compose", async () => {
    await expect(step.execute(withFlag(testCallerIdentity(), true))).rejects.toThrow(RECONCILE_FILE_REVIEW_NOT_COMPOSED_MESSAGE);
    await expect(step.execute(withFlag(testCallerIdentity({ callerClass: "api_key" }), true))).rejects.toThrow(
      RECONCILE_FILE_REVIEW_NOT_COMPOSED_MESSAGE,
    );
  });

  it("passes the server's own request, as the person who decided, and any request without one", async () => {
    await step.execute(withFlag(testCallerIdentity({ origin: "in-process" }), true));
    await step.execute(withFlag(testCallerIdentity(), false));
  });
});

describe("newKeepReconcileFileReviewStep", () => {
  const step = newKeepReconcileFileReviewStep();

  /** An update of a run whose create stored `stored`, asking for `requested`. */
  function update(stored: boolean, requested: boolean) {
    const existing = newExecution("ses_1");
    existing.spec!.reconcileFileReview = stored;
    const execution = newExecution("ses_1");
    execution.spec!.reconcileFileReview = requested;
    const ctx = newContext(execution, testCallerIdentity());
    ctx.set(EXISTING_RESOURCE_KEY, existing);
    return ctx;
  }

  it("never turns a message turn into a reconcile turn, nor one back", async () => {
    const set = update(false, true);
    await step.execute(set);
    expect(set.newState.spec?.reconcileFileReview).toBe(false);
    const cleared = update(true, false);
    await step.execute(cleared);
    expect(cleared.newState.spec?.reconcileFileReview).toBe(true);
  });
});

describe("newGuardQueuedMessagesStep", () => {
  /** A store whose session queue holds `messages`, each with its sender and the person its turn recorded. */
  function queueHolding(messages: ReadonlyArray<{ id: string; sender: string; person: string }>): Store {
    const queued = messages.map(({ id, sender, person }) => ({
      record: { eventId: id },
      sender,
      turn: toBinary(RunSchema, create(RunSchema, { status: { credentials: { person } } })),
    }));
    return { sessionEvents: { queued: async () => queued } } as unknown as Store;
  }
  const step = newGuardQueuedMessagesStep(queueHolding([]));

  function naming(caller: CallerIdentity, ids: string[]) {
    const execution = newExecution("ses_1");
    execution.spec!.queuedMessageIds = ids;
    return newContext(execution, caller);
  }

  it("refuses a turn naming queued messages from any caller the server did not compose", async () => {
    await expect(step.execute(naming(testCallerIdentity(), ["sevt_q"]))).rejects.toThrow(QUEUED_MESSAGES_NOT_COMPOSED_MESSAGE);
  });

  it("passes the server's own start of a session's queue, and any request naming none", async () => {
    await step.execute(naming(testCallerIdentity({ origin: "in-process" }), ["sevt_q"]));
    await step.execute(naming(testCallerIdentity(), []));
  });

  it("records the person the messages recorded as they were sent, for the turn to record", async () => {
    const owner = newGuardQueuedMessagesStep(queueHolding([{ id: "sevt_q", sender: "person-a", person: "person-a" }]));
    const ctx = naming(testCallerIdentity({ origin: "in-process", identityId: "person-a" }), ["sevt_q"]);
    await owner.execute(ctx);
    expect(ctx.get(QUEUED_MESSAGES_PERSON_KEY)).toBe("person-a");
    expect(runPersonOfRequest(ctx)).toBe("person-a");
    const participant = newGuardQueuedMessagesStep(queueHolding([{ id: "sevt_q", sender: "person-b", person: "" }]));
    const none = naming(testCallerIdentity({ origin: "in-process", identityId: "person-b" }), ["sevt_q"]);
    await participant.execute(none);
    expect(runPersonOfRequest(none)).toBeUndefined();
  });

  it("refuses messages sent with two authorities", async () => {
    const mixed = newGuardQueuedMessagesStep(
      queueHolding([
        { id: "sevt_1", sender: "person-a", person: "person-a" },
        { id: "sevt_2", sender: "person-b", person: "" },
        { id: "sevt_3", sender: "person-c", person: "" },
      ]),
    );
    await expect(
      mixed.execute(naming(testCallerIdentity({ origin: "in-process" }), ["sevt_1", "sevt_2"])),
    ).rejects.toThrow(QUEUED_MESSAGES_MIXED_AUTHORITY_MESSAGE);
  });
});

describe("newKeepQueuedMessagesStep", () => {
  const step = newKeepQueuedMessagesStep();

  it("keeps the queued messages the create stored, whatever the update asks", async () => {
    const existing = newExecution("ses_1");
    existing.spec!.queuedMessageIds = ["sevt_q"];
    const execution = newExecution("ses_1");
    execution.spec!.queuedMessageIds = ["sevt_forged"];
    const ctx = newContext(execution, testCallerIdentity());
    ctx.set(EXISTING_RESOURCE_KEY, existing);
    await step.execute(ctx);
    expect(ctx.newState.spec?.queuedMessageIds).toEqual(["sevt_q"]);
  });
});

describe("newGuardExcludedPluginsStep", () => {
  const step = newGuardExcludedPluginsStep();

  function excluding(caller: CallerIdentity, ids: string[]) {
    const execution = newExecution("ses_1");
    execution.spec!.excludedPluginIds = ids;
    return newContext(execution, caller);
  }

  it("refuses an exclusion from any caller the server did not compose", async () => {
    await expect(step.execute(excluding(testCallerIdentity(), ["plg_1"]))).rejects.toThrow(
      EXCLUDED_PLUGINS_NOT_COMPOSED_MESSAGE,
    );
    await expect(step.execute(excluding(testCallerIdentity({ callerClass: "api_key" }), ["plg_1"]))).rejects.toThrow(
      EXCLUDED_PLUGINS_NOT_COMPOSED_MESSAGE,
    );
  });

  it("refuses it as permission denied", async () => {
    await expect(step.execute(excluding(testCallerIdentity(), ["plg_1"]))).rejects.toBeInstanceOf(ConnectError);
    await expect(step.execute(excluding(testCallerIdentity(), ["plg_1"]))).rejects.toMatchObject({ code: Code.PermissionDenied });
  });

  it("passes the server's own request, and any request without one", async () => {
    await step.execute(excluding(testCallerIdentity({ origin: "in-process" }), ["plg_1"]));
    await step.execute(excluding(testCallerIdentity({ callerClass: "internal" }), ["plg_1"]));
    await step.execute(excluding(testCallerIdentity(), []));
  });
});

describe("newKeepExcludedPluginsStep", () => {
  const step = newKeepExcludedPluginsStep();

  /** An update of a run whose create stored `stored`, asking for `requested`. */
  function update(stored: string[], requested: string[]) {
    const existing = newExecution("ses_1");
    existing.spec!.excludedPluginIds = stored;
    const execution = newExecution("ses_1");
    execution.spec!.excludedPluginIds = requested;
    const ctx = newContext(execution, testCallerIdentity());
    ctx.set(EXISTING_RESOURCE_KEY, existing);
    return ctx;
  }

  it("never adds an exclusion to a run that has none", async () => {
    const set = update([], ["plg_1"]);
    await step.execute(set);
    expect(set.newState.spec?.excludedPluginIds).toEqual([]);
  });

  it("keeps the stored exclusion against a changed one, and against an update that leaves it out", async () => {
    const changed = update(["plg_1"], ["plg_2"]);
    await step.execute(changed);
    expect(changed.newState.spec?.excludedPluginIds).toEqual(["plg_1"]);
    const cleared = update(["plg_1"], []);
    await step.execute(cleared);
    expect(cleared.newState.spec?.excludedPluginIds).toEqual(["plg_1"]);
  });
});

describe("newGuardSubagentPluginPinsStep", () => {
  const step = newGuardSubagentPluginPinsStep();
  const PIN = create(ApiResourceReferenceSchema, { org: "acme", id: "plg_1", slug: "notes", version: "a".repeat(64) });

  function pinning(caller: CallerIdentity, pins: ApiResourceReference[]) {
    const execution = newExecution("ses_1");
    execution.spec!.subagentPluginPins = pins;
    return newContext(execution, caller);
  }

  it("refuses pins from any caller the server did not compose", async () => {
    await expect(step.execute(pinning(testCallerIdentity(), [PIN]))).rejects.toThrow(
      SUBAGENT_PLUGIN_PINS_NOT_COMPOSED_MESSAGE,
    );
    await expect(step.execute(pinning(testCallerIdentity({ callerClass: "api_key" }), [PIN]))).rejects.toThrow(
      SUBAGENT_PLUGIN_PINS_NOT_COMPOSED_MESSAGE,
    );
  });

  it("refuses them as permission denied", async () => {
    await expect(step.execute(pinning(testCallerIdentity(), [PIN]))).rejects.toBeInstanceOf(ConnectError);
    await expect(step.execute(pinning(testCallerIdentity(), [PIN]))).rejects.toMatchObject({ code: Code.PermissionDenied });
  });

  it("passes the server's own request, and any request without one", async () => {
    await step.execute(pinning(testCallerIdentity({ origin: "in-process" }), [PIN]));
    await step.execute(pinning(testCallerIdentity({ callerClass: "internal" }), [PIN]));
    await step.execute(pinning(testCallerIdentity(), []));
  });
});

describe("newKeepSubagentPluginPinsStep", () => {
  const step = newKeepSubagentPluginPinsStep();
  const PIN = (id: string) => create(ApiResourceReferenceSchema, { org: "acme", id, slug: id, version: "a".repeat(64) });

  /** An update of a run whose create stored `stored`, asking for `requested`. */
  function update(stored: ApiResourceReference[], requested: ApiResourceReference[]) {
    const existing = newExecution("ses_1");
    existing.spec!.subagentPluginPins = stored;
    const execution = newExecution("ses_1");
    execution.spec!.subagentPluginPins = requested;
    const ctx = newContext(execution, testCallerIdentity());
    ctx.set(EXISTING_RESOURCE_KEY, existing);
    return ctx;
  }

  it("never adds pins to a run that has none", async () => {
    const set = update([], [PIN("plg_1")]);
    await step.execute(set);
    expect(set.newState.spec?.subagentPluginPins).toEqual([]);
  });

  it("keeps the stored pins against changed ones, and against an update that leaves them out", async () => {
    const changed = update([PIN("plg_1")], [PIN("plg_2")]);
    await step.execute(changed);
    expect(changed.newState.spec?.subagentPluginPins).toEqual([PIN("plg_1")]);
    const cleared = update([PIN("plg_1")], []);
    await step.execute(cleared);
    expect(cleared.newState.spec?.subagentPluginPins).toEqual([PIN("plg_1")]);
  });
});
