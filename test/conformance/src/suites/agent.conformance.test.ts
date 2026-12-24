// Conformance suite for the Agent domain.
// Domain: agentic / agent — a versioned blueprint resource (its versions:
// agent-versions.conformance.test.ts).
//
// Drives AgentCommandController + AgentQueryController through the raw proto
// stubs and asserts the contract: CRUD round-trips, apply create/update
// branching, immutable identity fields, reference resolution, slug semantics
// (a slug is one agent's in its organization, even when two creates race),
// and spec-first negative paths. An agent is run directly: a conversation
// names it by reference (the session suite), so creating one provisions
// nothing beside it. The last block pins the one reference rule every spec
// reference is judged by at write, on the plugins an agent uses whole and on
// its skills: a same-organization target must exist; another
// organization's target is admitted only when it is the writer's parent's,
// shared with its child organizations, and the refusal is ONE sentence
// whether the target is missing, merely not shared or another parent's, so
// a create is never an existence probe over another organization's rows;
// and the FLOOR — an agent may not be more visible than a plugin it runs
// with, at create and when its level is raised — because what a person can
// run they must also be able to read. An agent lists each plugin once.
//
// Its subagents are saved agents it lists by reference (spec.subagents),
// judged when the agent is saved: each reference is pinned to a version
// hash (a reference without a version takes the subagent's current one, a
// reference carrying a hash keeps it), so an edit to the subagent reaches
// the parent only when the parent is saved again; a subagent that lists
// subagents of its own is refused (one level); an agent lists each agent
// once and never itself; and an agent another agent lists cannot be deleted
// until no agent lists it; listBySubagent answers the agents of one
// organization that list it, a page at a time, never another
// organization's. Who may list which agent is the run gate's
// (run-gate.conformance.test.ts); what a subagent runs with is the
// execution class's (run-subagent.conformance.test.ts).
//
// Its computer (spec.computer) is filled when it is saved: a new agent that
// names none starts without one (COMPUTER_NONE) unless it names something
// that needs one, and then gets one (COMPUTER_REQUIRED): the Claude engine,
// the Bash tool, its own hooks, an MCP server of its own on this machine,
// a plugin with hooks or a local MCP server, a subagent that has a
// computer. COMPUTER_NONE on the Claude engine is refused, and an update or
// apply that leaves the field unset keeps the stored value. An agent
// without one is refused, at save, everything that needs one, the same
// list the default reads. A skill with scripts is not refused: the save
// records a warning on the agent's status, which an agent with a computer
// never carries.
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { ServiceTier, ThinkingMode } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import { Computer, Harness } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import { Code, ConnectError } from "@connectrpc/connect";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { ApiResourceVisibility } from "@stigmer/apis/ai/stigmer/commons/apiresource/enum_pb";
import { ErrorInfoSchema } from "@stigmer/apis/google/rpc/error_details_pb";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { expectGrpcCode } from "../contract/errors";
import { assertResourceParity } from "../contract/parity";
import type { ConformanceClients } from "../harness/clients";
import { FixtureTracker } from "../harness/fixtures";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import {
  AGENT_API_VERSION,
  AGENT_KIND,
  type AgentSpecOptions,
  createSubagents,
  makeAgent,
  makeAgentSpec,
  subagentSlugsOf,
} from "../support/agents";
import { uniqueName, uniqueOrg } from "../support/naming";
import { createChildOrganization, organizationSlug } from "../support/organizations";
import { oneServerPlugin, pushPlugin, thermosLike } from "../support/plugins";
import { zipFiles } from "../support/skills";
import { createTarget, type TargetProfile } from "../targets";

let target: TargetProfile;
// Read at collection time so an edition without a capability reports its cases
// SKIPPED (the conformance guide's rule), never as passes that returned early.
const capabilities = createTarget().capabilities;
let clients: ConformanceClients;
const fixtures = new FixtureTracker();

beforeAll(async () => {
  target = createTarget();
  await target.setup();
  clients = target.clients();
});

afterEach(async () => {
  await fixtures.cleanup();
});

afterAll(async () => {
  await target?.teardown();
});

async function createAgent(org: string, name: string, opts: { description?: string; plugins?: string[] } = {}) {
  const agent = await clients.agentCommand.create(makeAgent({ org, name, ...opts }));
  fixtures.defer(() => clients.agentCommand.delete({ value: agent.metadata!.id }));
  return agent;
}

describe("Agent conformance — CRUD & identity", () => {
  it("[rpc:AgentCommandController.create] create assigns an agt_ id, echoes the spec, and records a created audit event", async () => {
    const { org } = await target.provisionTenancy();
    const name = uniqueName("agent");

    const created = await createAgent(org, name, { description: "code reviewer" });

    expect(created.metadata?.id, "create should assign a prefixed id").toMatch(/^agt_[0-9a-z]+$/);
    expect(created.metadata?.name).toBe(name);
    expect(created.metadata?.org).toBe(org);
    expect(created.spec?.description).toBe("code reviewer");
    expect(created.status?.audit?.specAudit?.event).toBe("created");
    // Agent is a blueprint kind (defaults_to_org_visibility), so an
    // unspecified visibility defaults to org; private is an explicit opt-in.
    expect(created.metadata?.visibility, "visibility defaults to org (blueprint default)").toBe(ApiResourceVisibility.visibility_org);
  });

  it("[rpc:AgentCommandController.create] creates an agent without a spec (spec is optional at the proto level)", async () => {
    const { org } = await target.provisionTenancy();
    // AgentSpec is not `required`; a spec-less agent is a valid (if minimal)
    // blueprint. This documents that part of the contract.
    const created = await clients.agentCommand.create({
      apiVersion: AGENT_API_VERSION,
      kind: AGENT_KIND,
      metadata: { name: uniqueName("nospec"), org },
    });
    fixtures.defer(() => clients.agentCommand.delete({ value: created.metadata!.id }));

    expect(created.metadata?.id).toMatch(/^agt_[0-9a-z]+$/);
    expect(created.status?.audit?.specAudit?.event).toBe("created");
  });

  it("[rpc:AgentQueryController.get] get round-trips the created resource (ignoring server-set fields)", async () => {
    const { org } = await target.provisionTenancy();
    const created = await createAgent(org, uniqueName("agent"));

    const fetched = await clients.agentQuery.get({ value: created.metadata!.id });

    expect(fetched.metadata?.id).toBe(created.metadata?.id);
    assertResourceParity(AgentSchema, created, fetched, "create vs get");
  });

  it("[rpc:AgentCommandController.apply] apply creates on first call and updates on second (same name + org)", async () => {
    const { org } = await target.provisionTenancy();
    const name = uniqueName("agent");

    const first = await clients.agentCommand.apply(makeAgent({ org, name, description: "v1" }));
    fixtures.defer(() => clients.agentCommand.delete({ value: first.metadata!.id }));
    expect(first.status?.audit?.specAudit?.event).toBe("created");

    const second = await clients.agentCommand.apply(makeAgent({ org, name, description: "v2" }));

    expect(second.metadata?.id, "apply must update the same resource").toBe(first.metadata?.id);
    expect(second.spec?.description).toBe("v2");
    expect(second.status?.audit?.specAudit?.event).toBe("updated");
  });

  it("[rpc:AgentCommandController.update] update replaces spec and name but preserves id, slug, and org", async () => {
    const { org } = await target.provisionTenancy();
    const created = await createAgent(org, uniqueName("agent"), { description: "before" });
    const { id, slug } = created.metadata!;

    const renamed = uniqueName("renamed");
    const updated = await clients.agentCommand.update({ resource: {
      apiVersion: AGENT_API_VERSION,
      kind: AGENT_KIND,
      // Attempts to mutate slug/org must be ignored; only name and spec change.
      metadata: { id, name: renamed, slug: "attempted-different-slug", org: "attempted-different-org" },
      spec: makeAgentSpec({ description: "after" }),
    }, updateMask: { paths: ["*"] } });

    expect(updated.metadata?.id).toBe(id);
    expect(updated.metadata?.slug).toBe(slug);
    expect(updated.metadata?.org).toBe(org);
    expect(updated.metadata?.name).toBe(renamed);
    expect(updated.spec?.description).toBe("after");
    expect(updated.status?.audit?.specAudit?.event).toBe("updated");
  });

  it("[rpc:AgentCommandController.update] an update by id with no slug renames to a name whose derived slug the slug rules refuse, and keeps the stored slug", async () => {
    const { org } = await target.provisionTenancy();
    const created = await createAgent(org, uniqueName("agent"));
    const { id, slug } = created.metadata!;

    // Starts with a digit and is past 63 once slugified: as a create's
    // name with no slug, both would be refused.
    const renamed = `2024 ${uniqueName("Roadmap")} ${"x".repeat(70)}`;
    const updated = await clients.agentCommand.update({ resource: {
      apiVersion: AGENT_API_VERSION,
      kind: AGENT_KIND,
      metadata: { id, name: renamed, org },
      spec: makeAgentSpec({ description: "renamed" }),
    }, updateMask: { paths: ["*"] } });

    expect(updated.metadata?.slug).toBe(slug);
    expect(updated.metadata?.name).toBe(renamed);
  });

  it("[rpc:AgentCommandController.delete] delete returns the resource and a subsequent get reports NotFound", async () => {
    const { org } = await target.provisionTenancy();
    const created = await clients.agentCommand.create(makeAgent({ org, name: uniqueName("agent") }));
    const { id } = created.metadata!;

    const deleted = await clients.agentCommand.delete({ value: id });
    expect(deleted.metadata?.id).toBe(id);

    await expectGrpcCode(() => clients.agentQuery.get({ value: id }), Code.NotFound, "get after delete");
  });

  it("[rpc:AgentQueryController.get] get rejects an empty id with InvalidArgument", () =>
    expectGrpcCode(() => clients.agentQuery.get({ value: "" }), Code.InvalidArgument, "get empty id"));

  it("[rpc:AgentQueryController.get] get of a missing id returns NotFound", () =>
    expectGrpcCode(() => clients.agentQuery.get({ value: "agt_doesnotexist" }), Code.NotFound, "get missing id"));

  it("[rpc:AgentQueryController.getByReference] getByReference resolves by org and slug", async () => {
    const { org } = await target.provisionTenancy();
    const created = await createAgent(org, uniqueName("ref"));

    const fetched = await clients.agentQuery.getByReference({ org, slug: created.metadata!.slug });

    expect(fetched.metadata?.id).toBe(created.metadata?.id);
  });

  it("[rpc:AgentQueryController.getByReference] getByReference of an unknown slug returns NotFound", async () => {
    const { org } = await target.provisionTenancy();
    await expectGrpcCode(
      () => clients.agentQuery.getByReference({ org, slug: "does-not-exist" }),
      Code.NotFound,
      "getByReference unknown slug",
    );
  });

  it("[rpc:AgentQueryController.getByReference] getByReference rejects a kind that does not match the service", () =>
    expectGrpcCode(
      () => clients.agentQuery.getByReference({ org: "acme", slug: "web-search", kind: ApiResourceKind.skill }),
      Code.InvalidArgument,
      "getByReference kind mismatch",
    ));

  it("[rpc:AgentCommandController.create] derives a slug from the name", async () => {
    const { org } = await target.provisionTenancy();
    const created = await createAgent(org, "My Agent #1 (Test)");
    expect(created.metadata?.slug).toBe("my-agent-1-test");
  });

  it("[rpc:AgentCommandController.create] allows the same slug in different orgs", async () => {
    const a = await target.provisionTenancy();
    const b = await target.provisionTenancy();
    const name = uniqueName("shared");

    const inA = await createAgent(a.org, name);
    const inB = await createAgent(b.org, name);

    expect(inA.metadata?.slug).toBe(inB.metadata?.slug);
    expect(inA.metadata?.id).not.toBe(inB.metadata?.id);
  });
});

describe("Agent conformance — negative paths", () => {
  it("[rpc:AgentCommandController.create] rejects instructions shorter than the minimum length (InvalidArgument)", async () => {
    const { org } = await target.provisionTenancy();
    // AgentSpec.instructions has min_len=10; a present-but-too-short value is a
    // Layer-1 protovalidate violation caught by ValidateProtoStep.
    await expectGrpcCode(
      () =>
        clients.agentCommand.create({
          apiVersion: AGENT_API_VERSION,
          kind: AGENT_KIND,
          metadata: { name: uniqueName("short"), org },
          spec: makeAgentSpec({ instructions: "too short" }),
        }),
      Code.InvalidArgument,
      "create with short instructions",
    );
  });

  it("[rpc:AgentCommandController.create] rejects a duplicate create (contract: AlreadyExists)", async () => {
    const { org } = await target.provisionTenancy();
    const name = uniqueName("dup");
    await createAgent(org, name);

    await expectGrpcCode(
      () => clients.agentCommand.create(makeAgent({ org, name })),
      Code.AlreadyExists,
      "duplicate create",
    );
  });

  it("[rpc:AgentCommandController.create] of two creates of one slug racing in one Organization, exactly one lands and the other is refused AlreadyExists (stigmer#2153)", async () => {
    const { org } = await target.provisionTenancy();
    const name = uniqueName("race");
    const outcomes = await Promise.allSettled([
      clients.agentCommand.create(makeAgent({ org, name })),
      clients.agentCommand.create(makeAgent({ org, name })),
    ]);
    const landed: Agent[] = [];
    const refused: ConnectError[] = [];
    for (const outcome of outcomes) {
      if (outcome.status === "fulfilled") {
        landed.push(outcome.value);
        fixtures.defer(() => clients.agentCommand.delete({ value: outcome.value.metadata!.id }));
      } else {
        refused.push(ConnectError.from(outcome.reason));
      }
    }

    expect(landed, "exactly one create lands").toHaveLength(1);
    expect(refused.map((error) => error.code)).toEqual([Code.AlreadyExists]);
    const fetched = await clients.agentQuery.getByReference({ org, slug: landed[0]!.metadata!.slug });
    expect(fetched.metadata?.id, "the slug names the agent that landed").toBe(landed[0]!.metadata?.id);
  });

  it("[rpc:AgentCommandController.create] rejects a create with no name (contract: InvalidArgument)", async () => {
    const { org } = await target.provisionTenancy();
    // Spec is valid so Layer 1 passes; the empty name is what must be rejected
    // (slug resolution has nothing to derive from).
    await expectGrpcCode(
      () =>
        clients.agentCommand.create({
          apiVersion: AGENT_API_VERSION,
          kind: AGENT_KIND,
          metadata: { org },
          spec: makeAgentSpec(),
        }),
      Code.InvalidArgument,
      "create without name",
    );
  });

  it("[rpc:AgentCommandController.create] accepts a slug of 63 characters, the most a reference holds, and rejects one of 64 (InvalidArgument)", async () => {
    const { org } = await target.provisionTenancy();
    const base = uniqueName("bound");
    const atBound = base + "a".repeat(63 - base.length);
    const created = await clients.agentCommand.create({
      ...makeAgent({ org, name: uniqueName("at-bound") }),
      metadata: { name: uniqueName("at-bound"), slug: atBound, org },
    });
    fixtures.defer(() => clients.agentCommand.delete({ value: created.metadata!.id }));
    expect(created.metadata?.slug).toBe(atBound);

    await expectGrpcCode(
      () =>
        clients.agentCommand.create({
          ...makeAgent({ org, name: uniqueName("past-bound") }),
          metadata: { name: uniqueName("past-bound"), slug: `${atBound}b`, org },
        }),
      Code.InvalidArgument,
      "create with a 64-character slug",
    );
  });

  it("[rpc:AgentCommandController.create] rejects a name whose derived slug no reference could hold, naming the name and the fix (InvalidArgument)", async () => {
    const { org } = await target.provisionTenancy();
    // Agent validates before it derives, so the derived slug meets the
    // bound only through the derivation's own check.
    const base = uniqueName("Long Name");
    const name = base + "x".repeat(70 - base.length);
    const error = await expectGrpcCode(
      () => clients.agentCommand.create(makeAgent({ org, name })),
      Code.InvalidArgument,
      "create with a long name and no slug",
    );
    expect(error.rawMessage).toContain(`the name '${name}' derives the slug`);
    expect(error.rawMessage).toContain("(70 characters)");
    expect(error.rawMessage).toContain("set metadata.slug");
  });

  it("[rpc:AgentCommandController.create] [rpc:AgentCommandController.apply] rejects a create and an apply into an Organization that does not exist (contract: NotFound, the load-first copy)", async () => {
    // A slug no Organization holds. Every edition answers this before any
    // permission question and with the same sentence, whether the server
    // signs its callers in or not (stigmer#1163): nothing is stored under
    // a slug nothing lists.
    const missing = uniqueOrg();
    for (const [lane, call] of [
      ["create", () => clients.agentCommand.create(makeAgent({ org: missing, name: uniqueName("phantom") }))],
      ["apply", () => clients.agentCommand.apply(makeAgent({ org: missing, name: uniqueName("phantom") }))],
    ] as const) {
      const error = await expectGrpcCode(call, Code.NotFound, `${lane} into a missing organization`);
      expect(error.rawMessage, lane).toBe(`Organization not found: ${missing}`);
    }
  });
});

describe("Agent conformance — run defaults", () => {
  // An agent's run defaults (spec.run_config) are judged at save on the
  // engine they name (spec.harness): each engine lists its own models.
  // Existence is checked only here, never when a turn starts.
  it("[rpc:AgentCommandController.create] [rpc:AgentQueryController.getVersion] stores run defaults and their engine, versioned with the agent", async () => {
    const { org } = await target.provisionTenancy();
    const agent = await clients.agentCommand.create(
      makeAgent({
        org,
        name: uniqueName("defaults"),
        harness: Harness.STIGMER,
        runConfig: { modelName: "claude-sonnet-5", thinkingMode: ThinkingMode.ENABLED, maxCostUsd: 2 },
      }),
    );
    fixtures.defer(() => clients.agentCommand.delete({ value: agent.metadata!.id }));

    expect(agent.spec?.harness).toBe(Harness.STIGMER);
    expect(agent.spec?.runConfig?.modelName).toBe("claude-sonnet-5");
    const version = await clients.agentQuery.getVersion({
      agentId: agent.metadata!.id,
      versionHash: agent.status!.versionHash,
    });
    expect(version.specSnapshot?.runConfig?.maxCostUsd).toBe(2);
    expect(version.specSnapshot?.harness).toBe(Harness.STIGMER);
  });

  it("[rpc:AgentCommandController.create] accepts an engine with no model, and bounds with no engine", async () => {
    const { org } = await target.provisionTenancy();
    const engineOnly = await clients.agentCommand.create(
      makeAgent({ org, name: uniqueName("defaults-ok"), harness: Harness.CLAUDE }),
    );
    fixtures.defer(() => clients.agentCommand.delete({ value: engineOnly.metadata!.id }));
    const boundsOnly = await clients.agentCommand.create(
      makeAgent({ org, name: uniqueName("defaults-ok"), runConfig: { maxCostUsd: 1, maxToolRounds: 30 } }),
    );
    fixtures.defer(() => clients.agentCommand.delete({ value: boundsOnly.metadata!.id }));

    // Stored as written, read back.
    const engine = await clients.agentQuery.get({ value: engineOnly.metadata!.id });
    expect(engine.spec?.harness).toBe(Harness.CLAUDE);
    expect(engine.spec?.runConfig?.modelName ?? "").toBe("");
    const bounds = await clients.agentQuery.get({ value: boundsOnly.metadata!.id });
    expect(bounds.spec?.harness).toBe(Harness.UNSPECIFIED);
    expect(bounds.spec?.runConfig?.maxCostUsd).toBe(1);
    expect(bounds.spec?.runConfig?.maxToolRounds).toBe(30);
  });

  it.each<[string, Parameters<typeof makeAgent>[0]["runConfig"], Harness | undefined, string]>([
    ["a model with no engine", { modelName: "claude-sonnet-5" }, undefined, "requires spec.harness"],
    ["a model the engine does not list", { modelName: "gpt-5.5" }, Harness.CLAUDE, "claude harness"],
    ["fast with no model", { serviceTier: ServiceTier.FAST }, Harness.CLAUDE, "requires spec.run_config.model_name"],
    [
      "fast on a model the engine prices no fast variant for",
      { modelName: "claude-sonnet-5", serviceTier: ServiceTier.FAST },
      Harness.CLAUDE,
      "service_tier 'fast' is not available",
    ],
  ])("[rpc:AgentCommandController.create] refuses %s (InvalidArgument)", async (what, runConfig, harness, says) => {
    const { org } = await target.provisionTenancy();
    const err = await expectGrpcCode(
      () =>
        clients.agentCommand.create(
          makeAgent({
            org,
            name: uniqueName("defaults-bad"),
            runConfig,
            ...(harness !== undefined ? { harness } : {}),
          }),
        ),
      Code.InvalidArgument,
      what,
    );
    expect(err.rawMessage).toContain(says);
  });
});

describe("Agent conformance — reserved labels", () => {
  // The canonical example of a reserved stigmer.ai/* key an ordinary caller
  // may not introduce; nothing resolves it.
  const DEFAULT_AGENT_LABEL = "stigmer.ai/default-agent";

  // The write guard is cloud-only; the local OSS targets are deliberately
  // unguarded (single-tenant, the operator owns the store), so this pin is the
  // false-branch twin of the capability — where ordinary reserved writes
  // are allowed there is nothing to reject.
  it.skipIf(capabilities.clientReservedLabelWrites)("an ordinary caller introducing a reserved stigmer.ai/* label is rejected where the guard holds", async () => {
    const { org } = await target.provisionTenancy();
    await expectGrpcCode(
      () =>
        clients.agentCommand.create(
          makeAgent({ org, name: uniqueName("forged-default"), labels: { [DEFAULT_AGENT_LABEL]: "true" } }),
        ),
      Code.InvalidArgument,
      "reserved-label introduction by an ordinary caller",
    );
  });
});

describe("Agent conformance — delete frees the slug (stigmer#611)", () => {
  it("[rpc:AgentCommandController.delete] delete frees the agent slug: a recreate under the same name converges on a new agent", async () => {
    // The cascade pin (stigmer#592): nothing an agent owned outlives it to
    // hold its slug, so a same-name recreate is a new agent rather than a
    // collision. Sessions that named the deleted
    // agent survive as historical record (the #582 ruling) and keep naming
    // the agent they pinned (the agentexecution suite's re-created-slug arm).
    const { org } = await target.provisionTenancy();
    const name = uniqueName("cascade");

    const created = await clients.agentCommand.create(makeAgent({ org, name }));
    const agentId = created.metadata!.id;

    await clients.agentCommand.delete({ value: agentId });
    await expectGrpcCode(() => clients.agentQuery.get({ value: agentId }), Code.NotFound, "agent after delete");

    const recreated = await createAgent(org, name);
    expect(recreated.metadata?.slug).toBe(created.metadata?.slug);
    expect(recreated.metadata?.id).not.toBe(agentId);
  });
});

describe("Agent conformance — plain-update visibility door (stigmer#573)", () => {
  // The updateVisibility RPC is the ONLY door for visibility changes on both
  // editions: every guard (per-kind level support stigmer#489) lives on the
  // updateVisibility pipelines, so plain updates preserve the stored level UNCONDITIONALLY —
  // a request-carried level is ignored, never applied and never an error
  // (stale manifests re-applied after a console visibility change must not
  // fail the whole update). OSS: preserveImmutableFields; cloud:
  // UpdateOperationPreserveResourceIdentifiersStepV2.

  it("[rpc:AgentCommandController.update] update carrying a different level succeeds but leaves the stored level untouched", async () => {
    const { org } = await target.provisionTenancy();
    const created = await createAgent(org, uniqueName("agent"));
    expect(created.metadata?.visibility, "precondition: blueprint default").toBe(ApiResourceVisibility.visibility_org);

    const updated = await clients.agentCommand.update({ resource: {
      apiVersion: AGENT_API_VERSION,
      kind: AGENT_KIND,
      metadata: {
        id: created.metadata!.id,
        name: created.metadata!.name,
        org,
        // The stigmer#573 bypass shape: an explicitly carried level on a
        // plain update. Must be ignored like the slug/org mutations above.
        visibility: ApiResourceVisibility.visibility_child_orgs,
      },
      spec: makeAgentSpec({ description: "updated alongside a carried level" }),
    }, updateMask: { paths: ["*"] } });

    expect(updated.spec?.description, "the spec update itself lands").toBe("updated alongside a carried level");
    expect(updated.metadata?.visibility, "the carried level is ignored").toBe(ApiResourceVisibility.visibility_org);

    const stored = await clients.agentQuery.get({ value: created.metadata!.id });
    expect(stored.metadata?.visibility, "the stored level is untouched").toBe(ApiResourceVisibility.visibility_org);
  });

});

describe("Agent conformance — the reference rule at write", () => {
  async function installPlugin(org: string, visibility?: ApiResourceVisibility) {
    const name = uniqueName("tools");
    return pushPlugin(clients, fixtures, org, thermosLike(name), visibility !== undefined ? { visibility } : {});
  }

  /** An agent whose one plugin reference names `slug` in `refOrg` explicitly. */
  function agentListing(org: string, refOrg: string, slug: string) {
    const input = makeAgent({ org, name: uniqueName("agent") });
    input.spec = {
      ...makeAgentSpec(),
      plugins: [{ kind: ApiResourceKind.plugin, org: refOrg, slug }],
    };
    return input;
  }

  it("[rpc:AgentCommandController.create] accepts an agent listing an existing plugin and normalizes the reference org", async () => {
    const { org } = await target.provisionTenancy();
    const plugin = await installPlugin(org);
    const slug = plugin.metadata!.slug;

    const agent = await createAgent(org, uniqueName("agent"), { plugins: [slug] });

    const plugins = agent.spec?.plugins ?? [];
    expect(plugins.map((ref) => [ref.kind, ref.slug]), "the listed plugin is preserved on the agent").toEqual([
      [ApiResourceKind.plugin, slug],
    ]);
    // The request left org empty; NormalizeReferences resolves it to the agent's org.
    expect(plugins[0]?.org, "the empty reference org is normalized to the agent's org").toBe(org);
  });

  it("[rpc:AgentCommandController.create] a same-organization plugin reference must name an installed plugin (FailedPrecondition, the slug named)", async () => {
    const { org } = await target.provisionTenancy();
    const err = await expectGrpcCode(
      () => clients.agentCommand.create(makeAgent({ org, name: uniqueName("agent"), plugins: ["ghost-plugin"] })),
      Code.FailedPrecondition,
      "create agent listing a missing plugin",
    );
    expect(err.rawMessage).toContain(
      `referenced plugin(s) not found: 'ghost-plugin' (org: ${await organizationSlug(clients.organizationQuery, org)}).`,
    );
  });

  it("[rpc:AgentCommandController.create] lists each plugin once: a second entry naming the same plugin is refused (InvalidArgument)", async () => {
    const { org } = await target.provisionTenancy();
    const plugin = await installPlugin(org);
    const slug = plugin.metadata!.slug;
    const err = await expectGrpcCode(
      () => clients.agentCommand.create(makeAgent({ org, name: uniqueName("agent"), plugins: [slug, slug] })),
      Code.InvalidArgument,
      "create agent listing one plugin twice",
    );
    expect(err.rawMessage).toContain(
      `plugins lists '${slug}' more than once; list each plugin once, and never two plugins that share a slug`,
    );
  });

  it("[rpc:AgentCommandController.create] a same-organization skill reference must name an existing skill (FailedPrecondition, the slug named)", async () => {
    const { org } = await target.provisionTenancy();
    const input = makeAgent({ org, name: uniqueName("agent") });
    input.spec = {
      ...makeAgentSpec(),
      skillRefs: [{ kind: ApiResourceKind.skill, slug: "ghost-skill" }],
    };
    const err = await expectGrpcCode(
      () => clients.agentCommand.create(input),
      Code.FailedPrecondition,
      "create agent with a missing skill reference",
    );
    expect(err.message).toContain(
      `referenced skill(s) not found: 'ghost-skill' (org: ${await organizationSlug(clients.organizationQuery, org)}).`,
    );
  });

  it("[rpc:AgentCommandController.create] refuses a skill reference whose id is longer than 64 characters before it is resolved (InvalidArgument)", async () => {
    const { org } = await target.provisionTenancy();
    const id = `skl_${"0".repeat(61)}`;
    const input = makeAgent({ org, name: uniqueName("agent") });
    input.spec = {
      ...makeAgentSpec(),
      skillRefs: [{ kind: ApiResourceKind.skill, id }],
    };
    const err = await expectGrpcCode(
      () => clients.agentCommand.create(input),
      Code.InvalidArgument,
      "create agent with a 65-character skill reference id",
    );
    expect(err.rawMessage).toContain("at most 64");
    expect(err.rawMessage).not.toContain(id);
  });

  it("[rpc:AgentCommandController.create] the parent organization's plugin is admitted when it shares it with its children, and every other organization's is refused with one sentence, whether it exists or not", async () => {
    // The writer's organization is a child of otherOrg; strangerOrg is another parent.
    const { org: otherOrg } = await target.provisionTenancy();
    const { org: strangerOrg } = await target.provisionTenancy();
    const { id: org } = await createChildOrganization(clients.organizationCommand, otherOrg, "the writer's organization");
    fixtures.defer(() => clients.organizationCommand.delete({ value: org }));
    const shared = await installPlugin(otherOrg, ApiResourceVisibility.visibility_child_orgs);
    const internal = await installPlugin(otherOrg);
    const stranger = await installPlugin(strangerOrg, ApiResourceVisibility.visibility_child_orgs);

    const admitted = await clients.agentCommand.create(agentListing(org, otherOrg, shared.metadata!.slug));
    fixtures.defer(() => clients.agentCommand.delete({ value: admitted.metadata!.id }));
    expect(admitted.spec?.plugins[0]?.org).toBe(otherOrg);

    const sentenceFor = (slug: string) =>
      `referenced plugin '${slug}' of another organization is not available to this organization; ` +
      "another organization's resource can be referenced only when it is this organization's parent and shares it with its child organizations.";

    const notShared = await expectGrpcCode(
      () => clients.agentCommand.create(agentListing(org, otherOrg, internal.metadata!.slug)),
      Code.FailedPrecondition,
      "create agent listing another organization's org-visible plugin",
    );
    expect(notShared.rawMessage).toBe(sentenceFor(internal.metadata!.slug));

    const missing = await expectGrpcCode(
      () => clients.agentCommand.create(agentListing(org, otherOrg, "no-such-plugin")),
      Code.FailedPrecondition,
      "create agent listing another organization's missing plugin",
    );
    expect(missing.rawMessage).toBe(sentenceFor("no-such-plugin"));

    const anotherParents = await expectGrpcCode(
      () => clients.agentCommand.create(agentListing(org, strangerOrg, stranger.metadata!.slug)),
      Code.FailedPrecondition,
      "create agent listing a plugin another parent shares with its children",
    );
    expect(anotherParents.rawMessage).toBe(sentenceFor(stranger.metadata!.slug));

    // A name no organization holds reads exactly as a held one: the refusal
    // never tells the writer which names exist.
    const unheld = await expectGrpcCode(
      () => clients.agentCommand.create(agentListing(org, uniqueName("nobody-org"), "no-such-plugin")),
      Code.FailedPrecondition,
      "create agent listing a plugin of an organization nobody holds",
    );
    expect(unheld.rawMessage).toBe(sentenceFor("no-such-plugin"));
  });

  it("[rpc:AgentCommandController.create] [rpc:AgentCommandController.updateVisibility] the floor at both doors: an org-visible agent may not run a private plugin, at create and when raised", async () => {
    const { org } = await target.provisionTenancy();
    const mine = await installPlugin(org, ApiResourceVisibility.visibility_private);
    const slug = mine.metadata!.slug;
    const floorSentence =
      `referenced plugin '${await organizationSlug(clients.organizationQuery, org)}/${slug}' is visibility_private while this resource is visibility_org; ` +
      "a resource may not be more visible than the plugins it runs with. " +
      "Widen the referenced resource's visibility or narrow this one.";

    // The spec door: an agent defaults to org visibility, so the create is refused.
    const atCreate = await expectGrpcCode(
      () => clients.agentCommand.create(agentListing(org, org, slug)),
      Code.FailedPrecondition,
      "create an org-visible agent over a private plugin",
    );
    expect(atCreate.rawMessage).toBe(floorSentence);

    // A private agent clears the floor; raising it does not.
    const privateInput = agentListing(org, org, slug);
    privateInput.metadata = {
      ...privateInput.metadata,
      visibility: ApiResourceVisibility.visibility_private,
    };
    const created = await clients.agentCommand.create(privateInput);
    fixtures.defer(() => clients.agentCommand.delete({ value: created.metadata!.id }));

    const atEscalation = await expectGrpcCode(
      () =>
        clients.agentCommand.updateVisibility({
          resourceId: created.metadata!.id,
          visibility: ApiResourceVisibility.visibility_org,
        }),
      Code.FailedPrecondition,
      "raise an agent above the plugin it runs with",
    );
    expect(atEscalation.rawMessage).toBe(floorSentence);
    const stored = await clients.agentQuery.get({ value: created.metadata!.id });
    expect(stored.metadata?.visibility, "the refused escalation leaves the level").toBe(
      ApiResourceVisibility.visibility_private,
    );

    // Widen the dependency and the same escalation passes.
    await clients.pluginCommand.updateVisibility({
      resourceId: mine.metadata!.id,
      visibility: ApiResourceVisibility.visibility_org,
    });
    const raised = await clients.agentCommand.updateVisibility({
      resourceId: created.metadata!.id,
      visibility: ApiResourceVisibility.visibility_org,
    });
    expect(raised.metadata?.visibility).toBe(ApiResourceVisibility.visibility_org);
  });
});

describe("Agent conformance — subagents, judged at save", () => {
  /** Saves `agent` again with `spec`, keeping its identity. */
  function saveAgain(agent: Agent, spec: AgentSpecOptions) {
    const { id, name, slug, org } = agent.metadata!;
    return clients.agentCommand.update({ resource: {
      apiVersion: AGENT_API_VERSION,
      kind: AGENT_KIND,
      metadata: { id, name, slug, org },
      spec: makeAgentSpec(spec),
    }, updateMask: { paths: ["*"] } });
  }

  it("[rpc:AgentCommandController.create] the save pins each subagent: a reference without a version takes its current version, and one carrying a version keeps it", async () => {
    const { org } = await target.provisionTenancy();
    const [sub] = await createSubagents(clients, fixtures, org, [{ name: uniqueName("helper") }]);
    const first = sub!.status!.versionHash;
    const edited = await saveAgain(sub!, { instructions: "Answer every question with one short checked fact." });
    const current = edited.status!.versionHash;
    expect(current, "the edit is a new version").not.toBe(first);

    const latest = await clients.agentCommand.create(
      makeAgent({ org, name: uniqueName("parent"), subagents: subagentSlugsOf([sub!]) }),
    );
    fixtures.defer(() => clients.agentCommand.delete({ value: latest.metadata!.id }));
    expect(
      latest.spec?.subagents.map((ref) => [ref.kind, ref.org, ref.slug, ref.version]),
      "a reference without a version is pinned to the subagent's current version, its organization normalized",
    ).toEqual([[ApiResourceKind.agent, org, sub!.metadata!.slug, current]]);

    const pinnedInput = makeAgent({ org, name: uniqueName("parent-pinned") });
    pinnedInput.spec = {
      ...makeAgentSpec(),
      subagents: [{ kind: ApiResourceKind.agent, slug: sub!.metadata!.slug, version: first }],
    };
    const pinned = await clients.agentCommand.create(pinnedInput);
    fixtures.defer(() => clients.agentCommand.delete({ value: pinned.metadata!.id }));
    expect(pinned.spec?.subagents.map((ref) => ref.version), "a reference carrying a version keeps it").toEqual([first]);
  });

  it("[rpc:AgentCommandController.create] a subagent that lists subagents of its own is refused: a subagent cannot hand work on (FailedPrecondition)", async () => {
    const { org } = await target.provisionTenancy();
    const [leaf] = await createSubagents(clients, fixtures, org, [{ name: uniqueName("leaf") }]);
    const middle = await clients.agentCommand.create(
      makeAgent({ org, name: uniqueName("middle"), subagents: subagentSlugsOf([leaf!]) }),
    );
    fixtures.defer(() => clients.agentCommand.delete({ value: middle.metadata!.id }));
    const slug = middle.metadata!.slug;

    const err = await expectGrpcCode(
      () => clients.agentCommand.create(makeAgent({ org, name: uniqueName("top"), subagents: [slug] })),
      Code.FailedPrecondition,
      "create an agent listing an agent that lists subagents",
    );
    expect(err.rawMessage).toBe(
      `subagent '${slug}' lists subagents of its own; a subagent cannot hand work on to another agent. ` +
        "List an agent without subagents, or remove its subagents and save it first",
    );
  });

  it("[rpc:AgentCommandController.create] [rpc:AgentCommandController.update] an agent lists each agent once and never itself (InvalidArgument)", async () => {
    const { org } = await target.provisionTenancy();
    const [sub] = await createSubagents(clients, fixtures, org, [{ name: uniqueName("helper") }]);
    const slug = sub!.metadata!.slug;

    const twice = await expectGrpcCode(
      () => clients.agentCommand.create(makeAgent({ org, name: uniqueName("parent"), subagents: [slug, slug] })),
      Code.InvalidArgument,
      "create an agent listing one agent twice",
    );
    expect(twice.rawMessage).toContain(`subagents lists two agents named '${slug}'; a turn names a subagent by its slug, so list each slug once`);

    const parent = await createAgent(org, uniqueName("parent"));
    const self = await expectGrpcCode(
      () => saveAgain(parent, { subagents: [parent.metadata!.slug] }),
      Code.InvalidArgument,
      "update an agent to list itself",
    );
    expect(self.rawMessage).toContain(
      `subagents lists this agent itself ('${parent.metadata!.slug}'); an agent cannot hand work to itself`,
    );
  });

  it("[rpc:AgentCommandController.delete] an agent another agent lists is refused deletion, naming that agent in words and as data, and is deleted once none does", async () => {
    const { org } = await target.provisionTenancy();
    const [sub] = await createSubagents(clients, fixtures, org, [{ name: uniqueName("helper") }]);
    const parent = await createAgent(org, uniqueName("parent"));
    const listing = await saveAgain(parent, { subagents: subagentSlugsOf([sub!]) });

    const err = await expectGrpcCode(
      () => clients.agentCommand.delete({ value: sub!.metadata!.id }),
      Code.FailedPrecondition,
      "delete a listed agent",
    );
    expect(err.rawMessage).toContain(
      `agent '${sub!.metadata!.slug}' is still used by agent '${listing.metadata!.slug}'; remove it from their subagents first`,
    );
    const [info] = err.findDetails(ErrorInfoSchema);
    expect(info?.reason).toBe("STILL_LISTED");
    expect(info?.metadata).toEqual({ listed_by: `${listing.metadata!.org}/${listing.metadata!.slug}` });
    await clients.agentQuery.get({ value: sub!.metadata!.id });

    await saveAgain(parent, {});
    await clients.agentCommand.delete({ value: sub!.metadata!.id });
    await expectGrpcCode(() => clients.agentQuery.get({ value: sub!.metadata!.id }), Code.NotFound, "the subagent is gone");
  });
});

describe("Agent conformance — the agents that list one", () => {
  /** Saves `agent` again with `spec`, keeping its identity and labels. */
  function saveAgain(agent: Agent, spec: AgentSpecOptions) {
    const { id, name, slug, org, labels } = agent.metadata!;
    return clients.agentCommand.update({ resource: {
      apiVersion: AGENT_API_VERSION,
      kind: AGENT_KIND,
      metadata: { id, name, slug, org, labels },
      spec: makeAgentSpec(spec),
    }, updateMask: { paths: ["*"] } });
  }

  /** An agent of `org` listing `subagents`, deleted before them. */
  async function lister(org: string, subagents: readonly Agent[], labels: Record<string, string> = {}) {
    const agent = await clients.agentCommand.create(
      makeAgent({ org, name: uniqueName("lister"), labels, subagents: subagentSlugsOf(subagents) }),
    );
    fixtures.defer(() => clients.agentCommand.delete({ value: agent.metadata!.id }));
    return agent;
  }

  /** Every id `listBySubagent` answers, one entry a page, following tokens to the end. */
  async function walkListers(request: { agentId: string; org: string; labels?: Record<string, string> }) {
    const ids: string[] = [];
    let pageToken = "";
    let pages = 0;
    do {
      const page = await clients.agentQuery.listBySubagent({ ...request, pageSize: 1, pageToken });
      expect(page.entries.length, "a page never exceeds page_size").toBeLessThanOrEqual(1);
      ids.push(...page.entries.map((entry) => entry.metadata!.id));
      pageToken = page.nextPageToken;
      pages += 1;
      expect(pages, "the walk ends").toBeLessThanOrEqual(50);
    } while (pageToken !== "");
    return ids;
  }

  it("[rpc:AgentQueryController.listBySubagent] lists the organization's agents that list it, newest first, a page at a time: never the agent itself, an agent that lists another, or one that stopped listing it", async () => {
    const { org } = await target.provisionTenancy();
    const [sub, otherSub] = await createSubagents(clients, fixtures, org, [
      { name: uniqueName("helper") },
      { name: uniqueName("other-helper") },
    ]);
    const first = await lister(org, [sub!]);
    await lister(org, [otherSub!]);
    const both = await lister(org, [otherSub!, sub!]);
    const dropped = await lister(org, [sub!]);
    await saveAgain(dropped, {});
    await createAgent(org, uniqueName("bystander"));

    expect(await walkListers({ agentId: sub!.metadata!.id, org }), "the listers, newest first").toEqual([
      both.metadata!.id,
      first.metadata!.id,
    ]);
  });

  it("[rpc:AgentQueryController.listBySubagent] narrows by every label named, and an agent id nobody holds lists nothing", async () => {
    const { org } = await target.provisionTenancy();
    const [sub] = await createSubagents(clients, fixtures, org, [{ name: uniqueName("helper") }]);
    const labels = { "lister-walk": uniqueName("walk") };
    await lister(org, [sub!]);
    const kept = [await lister(org, [sub!], labels), await lister(org, [sub!], labels)];

    expect(await walkListers({ agentId: sub!.metadata!.id, org, labels }), "only the labelled listers").toEqual(
      kept.map((agent) => agent.metadata!.id).reverse(),
    );
    expect(await walkListers({ agentId: "agt_nobody", org }), "an unknown agent lists nothing").toEqual([]);
  });

  it("[rpc:AgentQueryController.listBySubagent] names no agent of another organization, and a token is bound to the request it was issued for", async () => {
    const { org } = await target.provisionTenancy();
    const { org: otherOrg } = await target.provisionTenancy();
    const [sub] = await createSubagents(clients, fixtures, org, [{ name: uniqueName("helper") }]);
    await lister(org, [sub!]);
    await lister(org, [sub!]);

    expect(await walkListers({ agentId: sub!.metadata!.id, org: otherOrg }), "another organization's scan").toEqual([]);

    const firstPage = await clients.agentQuery.listBySubagent({ agentId: sub!.metadata!.id, org, pageSize: 1 });
    expect(firstPage.nextPageToken).not.toBe("");
    await expectGrpcCode(
      () => clients.agentQuery.listBySubagent({ agentId: "agt_other", org, pageSize: 1, pageToken: firstPage.nextPageToken }),
      Code.InvalidArgument,
      "a token reused for another agent's listers",
    );
    await expectGrpcCode(
      () => clients.agentQuery.listBySubagent({ agentId: sub!.metadata!.id, org: otherOrg, pageSize: 1, pageToken: firstPage.nextPageToken }),
      Code.InvalidArgument,
      "a token reused on another organization's scan",
    );
  });
});

describe("Agent conformance — the computer", () => {
  async function created(org: string, opts: AgentSpecOptions = {}): Promise<Agent> {
    const agent = await clients.agentCommand.create(makeAgent({ org, name: uniqueName("computer"), ...opts }));
    fixtures.defer(() => clients.agentCommand.delete({ value: agent.metadata!.id }));
    return agent;
  }

  it("[rpc:AgentCommandController.create] a new agent that names no computer and nothing needing one starts without one; the Claude engine gets one and is refused none (InvalidArgument)", async () => {
    const { org } = await target.provisionTenancy();
    const unset = { computer: Computer.UNSPECIFIED };
    expect((await created(org, unset)).spec?.computer).toBe(Computer.NONE);
    expect((await created(org, { ...unset, tools: ["Read", "WebFetch"], disallowedTools: ["Bash"] })).spec?.computer).toBe(Computer.NONE);
    expect((await created(org, { ...unset, harness: Harness.CLAUDE })).spec?.computer).toBe(Computer.REQUIRED);
    expect((await created(org, { computer: Computer.REQUIRED })).spec?.computer, "a named computer is kept").toBe(Computer.REQUIRED);
    expect((await created(org, { computer: Computer.NONE })).spec?.computer).toBe(Computer.NONE);
    await expectGrpcCode(
      () => created(org, { harness: Harness.CLAUDE, computer: Computer.NONE }),
      Code.InvalidArgument,
      "the Claude engine always has a computer",
    );
  });

  it("[rpc:AgentCommandController.create] an agent without a computer is refused the Bash tool and its own hooks (InvalidArgument), and keeps other tools", async () => {
    const { org } = await target.provisionTenancy();
    const bash = await expectGrpcCode(
      () => created(org, { computer: Computer.NONE, tools: ["Read", "Bash(git status)"] }),
      Code.InvalidArgument,
      "a Bash tool runs commands",
    );
    expect(bash.rawMessage).toContain("'Bash(git status)'");
    await expectGrpcCode(
      () =>
        created(org, {
          computer: Computer.NONE,
          hooks: [{ source: { case: "inline", value: { groups: [{ event: "PreToolUse", matcher: "*", handlers: [{ command: "true" }] }] } } }],
        }),
      Code.InvalidArgument,
      "its own hooks run on a computer",
    );
    const kept = await created(org, { computer: Computer.NONE, tools: ["Read", "WebFetch"], disallowedTools: ["Bash"] });
    expect(kept.spec?.tools).toEqual(["Read", "WebFetch"]);
  });

  it("[rpc:AgentCommandController.create] an agent without a computer is refused a plugin with hooks or a local MCP server (FailedPrecondition), naming it", async () => {
    const { org } = await target.provisionTenancy();
    const hooked = await pushPlugin(
      clients,
      fixtures,
      org,
      oneServerPlugin({
        name: uniqueName("hooked"),
        server: { url: "https://hooked.example/mcp" },
        hooks: { PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command: "true" }] }] },
      }),
    );
    const local = await pushPlugin(clients, fixtures, org, oneServerPlugin({ name: uniqueName("local"), server: { command: "npx", args: ["-y", "tickets-mcp"] } }));
    const remote = await pushPlugin(clients, fixtures, org, oneServerPlugin({ name: uniqueName("remote"), server: { url: "https://remote.example/mcp" } }));

    const byHooks = await expectGrpcCode(
      () => created(org, { computer: Computer.NONE, plugins: [hooked.metadata!.slug] }),
      Code.FailedPrecondition,
      "a plugin's hooks run on a computer",
    );
    expect(byHooks.rawMessage).toContain(`plugin '${hooked.metadata!.name}', which runs hooks`);
    const byProgram = await expectGrpcCode(
      () => created(org, { computer: Computer.NONE, plugins: [local.metadata!.slug] }),
      Code.FailedPrecondition,
      "a plugin's local program runs on a computer",
    );
    expect(byProgram.rawMessage).toContain("as a local program");

    expect((await created(org, { computer: Computer.NONE, plugins: [remote.metadata!.slug] })).spec?.computer).toBe(Computer.NONE);
  });

  it("[rpc:AgentCommandController.create] an agent without a computer is warned, not refused, of a skill with scripts; an agent with one is not", async () => {
    const { org } = await target.provisionTenancy();
    const push = async (name: string, files: Record<string, string>) => {
      const skill = await clients.skillCommand.push({
        org,
        artifact: zipFiles({ "SKILL.md": `---\nname: ${name}\ndescription: d\n---\nbody of ${name}`, ...files }),
      });
      fixtures.defer(() => clients.skillCommand.delete({ value: skill.metadata!.id }));
      return skill.metadata!.slug;
    };
    const scripted = await push(uniqueName("scripted"), { "scripts/run.sh": "echo hi" });
    const plain = await push(uniqueName("plain"), { "refs/guide.md": "the guide" });

    const without = await created(org, { computer: Computer.NONE, skillRefs: [scripted, plain] });
    expect(without.status?.warnings.map((warning) => [warning.kind, warning.skill, warning.message])).toEqual([
      ["skill-scripts", scripted, `skill '${scripted}' has scripts this agent can't run without a computer; it can still read them`],
    ]);
    const withOne = await created(org, { computer: Computer.REQUIRED, skillRefs: [scripted, plain] });
    expect(withOne.status?.warnings).toEqual([]);
    const read = await clients.agentQuery.get({ value: without.metadata!.id });
    expect(read.status?.warnings.map((warning) => warning.skill), "the warning is stored on the agent").toEqual([scripted]);
  });

  it("[rpc:AgentCommandController.create] an agent without a computer is refused a subagent that has one (FailedPrecondition), and lists one without", async () => {
    const { org } = await target.provisionTenancy();
    const [fixer, triage] = await createSubagents(clients, fixtures, org, [
      { name: uniqueName("fixer") },
      { name: uniqueName("triage"), computer: Computer.NONE },
    ]);
    const refused = await expectGrpcCode(
      () => created(org, { computer: Computer.NONE, subagents: subagentSlugsOf([fixer!]) }),
      Code.FailedPrecondition,
      "a subagent with a computer",
    );
    expect(refused.rawMessage).toContain(`subagent '${fixer!.metadata!.slug}', which has one`);
    expect((await created(org, { computer: Computer.NONE, subagents: subagentSlugsOf([triage!]) })).spec?.computer).toBe(Computer.NONE);
  });

  it("[rpc:AgentCommandController.create] a new agent that names no computer gets one for each thing it names that needs one, which its save refuses it without", async () => {
    const { org } = await target.provisionTenancy();
    const hooked = await pushPlugin(
      clients,
      fixtures,
      org,
      oneServerPlugin({
        name: uniqueName("hooked"),
        server: { url: "https://hooked.example/mcp" },
        hooks: { PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command: "true" }] }] },
      }),
    );
    const local = await pushPlugin(clients, fixtures, org, oneServerPlugin({ name: uniqueName("local"), server: { command: "npx", args: ["-y", "tickets-mcp"] } }));
    const [fixer] = await createSubagents(clients, fixtures, org, [{ name: uniqueName("fixer"), computer: Computer.REQUIRED }]);
    const reasons: readonly [string, AgentSpecOptions, Code][] = [
      ["the Bash tool", { tools: ["Read", "Bash(git status)"] }, Code.InvalidArgument],
      ["its own hooks", { hooks: [{ source: { case: "inline", value: { groups: [{ event: "PreToolUse", matcher: "*", handlers: [{ command: "true" }] }] } } }] }, Code.InvalidArgument],
      ["a plugin with hooks", { plugins: [hooked.metadata!.slug] }, Code.FailedPrecondition],
      ["a plugin with a local MCP server", { plugins: [local.metadata!.slug] }, Code.FailedPrecondition],
      ["a subagent with a computer", { subagents: subagentSlugsOf([fixer!]) }, Code.FailedPrecondition],
    ];
    for (const [reason, opts, code] of reasons) {
      expect((await created(org, { ...opts, computer: Computer.UNSPECIFIED })).spec?.computer, `${reason} gets a computer`).toBe(Computer.REQUIRED);
      await expectGrpcCode(() => created(org, { ...opts, computer: Computer.NONE }), code, `${reason} is refused without one`);
    }
  });

  it("[rpc:AgentCommandController.apply] an apply and an update that leave the computer unset keep the stored one", async () => {
    const { org } = await target.provisionTenancy();
    const agent = await created(org, { computer: Computer.NONE });
    const applied = await clients.agentCommand.apply(
      makeAgent({ org, name: agent.metadata!.name, instructions: "Answer billing questions briefly.", computer: Computer.UNSPECIFIED }),
    );
    expect(applied.metadata?.id).toBe(agent.metadata?.id);
    expect(applied.spec?.computer, "an apply without the field keeps it").toBe(Computer.NONE);
    const { id, name, slug } = agent.metadata!;
    const updated = await clients.agentCommand.update({
      resource: { apiVersion: AGENT_API_VERSION, kind: AGENT_KIND, metadata: { id, name, slug, org }, spec: makeAgentSpec({ computer: Computer.REQUIRED }) },
      updateMask: { paths: ["*"] },
    });
    expect(updated.spec?.computer, "an update naming it changes it").toBe(Computer.REQUIRED);
  });
});
