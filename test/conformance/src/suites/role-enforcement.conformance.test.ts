// Role enforcement conformance: what each organization role may do, on the
// wire, with real people — the same cells on every ENFORCING LANE
// (targets/target.ts): the cloud's primary behind OpenFGA, and on the
// managed local targets an open-source sibling in the OIDC posture behind
// the built-in Authorizer, directory and list scope of `@stigmer/server`.
// One file, three servers (cloud, sqlite, Postgres): the cross-edition
// contract that the roles mean the same thing wherever Stigmer runs.
//
// The cells are chosen by CLASS, not as a Cartesian product: the model's
// relations are proven line by line by the cloud's own OpenFGA store tests
// (pinned in the server's authorization suite), so what the wire has to
// prove is the RPC→relation binding and the answer a real person hears —
// per RPC, per rung, once. Every cell here is true of the cloud by the
// model; a red on any lane is a divergence between editions, never a cell
// to re-stage.
//
//   - Blueprints (agent, skill, plugin — the visibility-axis kinds): owner and admin edit and delete both a private and an
//     org-visible row (`can_edit`/`can_delete` are the creator OR
//     `admin from organization`); a member reads org-visible and is refused
//     private (`can_view: viewer`, where org-visible derives
//     `organization#viewer` and private derives nobody but the creator); a
//     viewer reads org-visible only; neither edits; a member may not create
//     a skill or a plugin (`can_create_skill/plugin: admin`), and creates an
//     agent exactly while the organization's policy "Members can create
//     agents" is on (`can_create_agent: admin or member from
//     agent_creation_open`, on by default); an outsider — a person
//     with no role on the organization — is PERMISSION_DENIED on an
//     existing row and NOT_FOUND on a missing id (the Authorizer's
//     existence probe: a missing target is never dressed as a denial).
//     A plugin is installed by push at its level, and its `can_edit` guards
//     `updateVisibility` (a plugin has no update), as a skill's does.
//   - An agent's evals follow the agent: whoever edits the agent (its
//     owner, an admin) pushes them, and a member who only views it is
//     refused the push; a member and a viewer of an org-visible agent read
//     and download them at the head and at an older digest, and are
//     refused both, and their versions, once the agent is private; an
//     outsider is refused; and a child organization's viewer of an agent
//     its parent shares is refused them, though they view the agent (a
//     case copies the parent organization's conversations).
//   - Agent creation by policy: a new organization lets its members create
//     agents; a member owns the agent they create (edits and deletes it),
//     may keep it private or share it with the organization, and may not
//     share it with child organizations, on create or through
//     updateVisibility (`can_manage_child_orgs`, an admin's). An admin turns
//     the policy off through updatePolicies, the only door for it, and a
//     member's next create is refused until it is on again; a member may
//     not change the policy. A viewer never creates an agent.
//   - Personal rows (a session, a My vault, an API key): the person's
//     own; another member and the organization's ADMIN are refused on
//     `get`, and every list — theirs, the admin's — omits the row. The
//     admin arm is the oracle the cloud's model gives: an admin manages the
//     organization's blueprints and members and never reads a member's
//     conversations, keys or vaults.
//   - Administrative rows (an OAuth app, which carries its organization's
//     vendor credentials, and a channel app, which carries its Slack or Meta app secrets): the
//     organization's current admins', whoever created the row — `owner` is
//     `admin from organization` and the kind records none
//     (stigmer/stigmer#1321, #1329, #1409) — so an admin who did not create
//     one reads, lists, edits and deletes it, and a creator demoted below
//     admin keeps nothing of it. Never a member's or a viewer's, who are
//     refused on `get` and on every change and whose lists omit it
//     (stigmer/stigmer#1257, #1384: the list once showed every member what
//     `get` refused them).
//   - Leaving the organization: a person removed from it (`revokeOrgAccess`)
//     is refused what they made there on the next call (their session; an
//     admin's private agent), and reads and edits it again once invited
//     back. Their My vault there leaves with them: it is deleted with its
//     sealed values, and a person invited back starts with none. The model
//     admits a direct grant only while its holder has a role in the
//     object's organization (`affiliated`),
//     and a person's authorship is such a grant: derived from the creator
//     stamp in open source, stored in the cloud, the same answer on every
//     lane.
//   - The organization: `find` is UNIMPLEMENTED on every enforcing lane (the
//     cloud leaves it unrouted; the built-in directory refuses enumeration);
//     `listMine` is the caller's organizations — a member of one
//     of two sees one; `checkMyPermission(can_edit, organization)` is false
//     for a member and true for an admin (the console's gates read exactly
//     this).
//   - The platform: `checkMyPermission(can_manage_plans,
//     platform:stigmer)` is false for an owner — no organization role holds
//     a platform capability — and the public level is refused for
//     an owner as an invalid level, gated for nobody.
//   - An unprovisioned caller — admitted idp-shaped, no account — may not
//     create a blueprint (the sign-in flow's first RPC is provisionMyAccount,
//     not a write). Where the lane cannot mint one the cell skips VISIBLY.
//
// Deliberately OUT of this suite: memories (every open-source memory row
// carries an empty subject today and is nobody's under enforcement — the
// runner entry fills it); executions (a Class A target stages no run);
// the run gate (run-gate.conformance.test.ts), list isolation for an
// outsider (list-read-scoping), the direct handlers
// (direct-handler-authorization) and the Grant RPCs (grant) — each
// rides the same lane in its own file; the per-RPC refusal copy, pinned
// where each RPC's contract lives (this suite asserts the CODE, the
// question being who may, not what the sentence says).
import { Code } from "@connectrpc/connect";
import { create } from "@bufbuild/protobuf";
import { ApiResourceVisibility } from "@stigmer/apis/ai/stigmer/commons/apiresource/enum_pb";
import {
  OrganizationPoliciesSchema,
  OrganizationSpecSchema,
} from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/spec_pb";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { expectGrpcCode, expectGrpcCodeWithin } from "../contract/errors";
import type { ConformanceClients } from "../harness/clients";
import { FixtureTracker } from "../harness/fixtures";
import {
  makeAgent,
  makeAgentSpec,
  AGENT_API_VERSION,
  AGENT_KIND,
  agentRefOf,
} from "../support/agents";
import { myVaultTarget, setSecretsInput } from "../support/vaults";
import { organizationRole, ref } from "../support/grants";
import { openPlugin, pluginArchive } from "../support/plugins";
import { uniqueName } from "../support/naming";
import { makeSlackChannel } from "../support/channels";
import { makeSlackChannelApp } from "../support/channelapps";
import { makeOAuthApp } from "../support/oauthapps";
import { makeSession } from "../support/sessions";
import { makeSkillArtifact } from "../support/skills";
import { agentEvalsAt, agentRefOfAgent, digestOf, oneCaseEvalArchive, pushAgentEvals } from "../support/evals";
import { uniqueOrg } from "../support/naming";
import {
  createTarget,
  enforcingLaneOf,
  type EnforcingLane,
  type TargetProfile,
  type TenancyContext,
} from "../targets";

let target: TargetProfile;
let enforcing: Awaited<ReturnType<typeof enforcingLaneOf>>;
const fixtures = new FixtureTracker();

beforeAll(async () => {
  target = createTarget();
  await target.setup();
  enforcing = await enforcingLaneOf(target);
});

afterEach(async () => {
  await fixtures.cleanup();
});

afterAll(async () => {
  await target?.teardown();
});

function laneOrSkip(ctx: { skip: (note?: string) => never }): EnforcingLane {
  if (enforcing.lane === undefined) ctx.skip(enforcing.reason);
  return enforcing.lane;
}

// The people of one organization, provisioned once per block: the founder
// (its owner) and one person per other rung, plus an outsider who holds
// nothing on it. A block's arms share them; the rows are per arm.
interface Cast {
  readonly org: string;
  readonly tenancy: TenancyContext;
  readonly owner: ConformanceClients;
  readonly admin: ConformanceClients;
  readonly member: ConformanceClients;
  readonly viewer: ConformanceClients;
  readonly outsider: ConformanceClients;
}

async function castOf(lane: EnforcingLane): Promise<Cast> {
  const tenancy = await lane.provisionTenancy();
  return {
    org: tenancy.org,
    tenancy,
    owner: lane.clients,
    admin: await lane.provisionWithRole(tenancy, "admin"),
    member: await lane.provisionMember(tenancy),
    viewer: await lane.provisionWithRole(tenancy, "viewer"),
    outsider: await lane.provisionIdentity(),
  };
}

const PRIVATE = ApiResourceVisibility.visibility_private;
const ORG_VISIBLE = ApiResourceVisibility.visibility_org;

// One blueprint kind as the wire offers it: how a row is created at a
// visibility, read, edited and deleted. `edit` is whatever mutation the
// kind's `can_edit` guards — `update` where the kind has one,
// `updateVisibility` for skills and plugins, which are pushed, never
// updated.
interface BlueprintKind {
  readonly name: string;
  // Whether a member creates one while the organization's defaults stand:
  // an agent yes (the policy "Members can create agents" is on by
  // default), a skill and an MCP server never.
  readonly membersCreate: boolean;
  create(
    using: ConformanceClients,
    org: string,
    visibility: ApiResourceVisibility,
  ): Promise<string>;
  get(using: ConformanceClients, id: string): Promise<unknown>;
  edit(using: ConformanceClients, id: string): Promise<unknown>;
  delete(using: ConformanceClients, id: string): Promise<unknown>;
}

const BLUEPRINT_KINDS: ReadonlyArray<BlueprintKind> = [
  {
    name: "agent",
    membersCreate: true,
    async create(using, org, visibility) {
      const input = makeAgent({ org, name: uniqueName("role-agent") });
      input.metadata = { ...input.metadata, visibility };
      const created = await using.agentCommand.create(input);
      return created.metadata!.id;
    },
    get: (using, id) => using.agentQuery.get({ value: id }),
    edit: (using, id) =>
      using.agentCommand.update({ resource: {
        apiVersion: AGENT_API_VERSION,
        kind: AGENT_KIND,
        metadata: { id, name: uniqueName("role-agent-renamed") },
        spec: makeAgentSpec({ description: "edited by a role" }),
      }, updateMask: { paths: ["*"] } }),
    delete: (using, id) => using.agentCommand.delete({ value: id }),
  },
  {
    name: "skill",
    membersCreate: false,
    async create(using, org, visibility) {
      const pushed = await using.skillCommand.push({
        org,
        artifact: makeSkillArtifact({ name: uniqueName("role-skill") }),
      });
      const id = pushed.metadata!.id;
      if (pushed.metadata?.visibility !== visibility) {
        await using.skillCommand.updateVisibility({
          resourceId: id,
          visibility,
        });
      }
      return id;
    },
    get: (using, id) => using.skillQuery.get({ value: id }),
    edit: (using, id) =>
      using.skillCommand.updateVisibility({
        resourceId: id,
        visibility: ORG_VISIBLE,
      }),
    delete: (using, id) => using.skillCommand.delete({ value: id }),
  },
  {
    name: "plugin",
    membersCreate: false,
    async create(using, org, visibility) {
      const pushed = await using.pluginCommand.push({
        org,
        artifact: pluginArchive(
          openPlugin({ name: uniqueName("role-plugin"), version: "0.1.0" }),
        ),
        visibility,
      });
      return pushed.metadata!.id;
    },
    get: (using, id) => using.pluginQuery.get({ value: id }),
    edit: (using, id) =>
      using.pluginCommand.updateVisibility({
        resourceId: id,
        visibility: ORG_VISIBLE,
      }),
    delete: (using, id) => using.pluginCommand.delete({ value: id }),
  },
];

// A row the founder creates and the arm's end deletes as the founder.
async function seed(
  kind: BlueprintKind,
  cast: Cast,
  visibility: ApiResourceVisibility,
): Promise<string> {
  const id = await kind.create(cast.owner, cast.org, visibility);
  fixtures.defer(() => kind.delete(cast.owner, id).catch(() => undefined));
  return id;
}

describe("role enforcement — blueprints: who may read, edit, delete and create", () => {
  let cast: Cast | undefined;

  beforeAll(async () => {
    if (enforcing.lane === undefined) return;
    cast = await castOf(enforcing.lane);
  });

  function castOrSkip(ctx: { skip: (note?: string) => never }): Cast {
    laneOrSkip(ctx);
    if (cast === undefined) ctx.skip("the block's people were not provisioned");
    return cast;
  }

  describe.each(BLUEPRINT_KINDS)("$name", (kind) => {
    it("a member reads an org-visible row and is refused a private one", async (ctx) => {
      const c = castOrSkip(ctx);
      const shared = await seed(kind, c, ORG_VISIBLE);
      const hidden = await seed(kind, c, PRIVATE);

      await kind.get(c.member, shared);
      await expectGrpcCode(
        () => kind.get(c.member, hidden),
        Code.PermissionDenied,
        `member get on a private ${kind.name}`,
      );
    });

    it("a viewer reads an org-visible row, is refused a private one, and edits neither", async (ctx) => {
      const c = castOrSkip(ctx);
      const shared = await seed(kind, c, ORG_VISIBLE);
      const hidden = await seed(kind, c, PRIVATE);

      await kind.get(c.viewer, shared);
      await expectGrpcCode(
        () => kind.get(c.viewer, hidden),
        Code.PermissionDenied,
        `viewer get on a private ${kind.name}`,
      );
      await expectGrpcCode(
        () => kind.edit(c.viewer, shared),
        Code.PermissionDenied,
        `viewer edit on an org-visible ${kind.name}`,
      );
    });

    it("a member may not edit or delete an org-visible row someone else created", async (ctx) => {
      const c = castOrSkip(ctx);
      const shared = await seed(kind, c, ORG_VISIBLE);

      await expectGrpcCode(
        () => kind.edit(c.member, shared),
        Code.PermissionDenied,
        `member edit on an org-visible ${kind.name}`,
      );
      await expectGrpcCode(
        () => kind.delete(c.member, shared),
        Code.PermissionDenied,
        `member delete on an org-visible ${kind.name}`,
      );
      // Still there for its creator: a denied write is side-effect free.
      await kind.get(c.owner, shared);
    });

    it("an admin edits and deletes rows the founder created, private ones included", async (ctx) => {
      const c = castOrSkip(ctx);
      const hidden = await seed(kind, c, PRIVATE);

      await kind.get(c.admin, hidden);
      await kind.edit(c.admin, hidden);
      await kind.delete(c.admin, hidden);
      await expectGrpcCode(
        () => kind.get(c.owner, hidden),
        Code.NotFound,
        `the founder's get after the admin's delete of a ${kind.name}`,
      );
    });

    it("an outsider is refused an existing row and told a missing id does not exist", async (ctx) => {
      const c = castOrSkip(ctx);
      const shared = await seed(kind, c, ORG_VISIBLE);

      await expectGrpcCode(
        () => kind.get(c.outsider, shared),
        Code.PermissionDenied,
        `outsider get on an existing ${kind.name}`,
      );
      await expectGrpcCode(
        () => kind.get(c.outsider, `${kind.name}_role_enforcement_missing`),
        Code.NotFound,
        `outsider get on a missing ${kind.name}`,
      );
    });

    it("a member creates only what the organization lets them; a viewer creates nothing", async (ctx) => {
      const c = castOrSkip(ctx);
      if (kind.membersCreate) {
        const id = await kind.create(c.member, c.org, PRIVATE);
        fixtures.defer(() => kind.delete(c.owner, id).catch(() => undefined));
      } else {
        await expectGrpcCode(
          () => kind.create(c.member, c.org, PRIVATE),
          Code.PermissionDenied,
          `member create of a ${kind.name}`,
        );
      }
      await expectGrpcCode(
        () => kind.create(c.viewer, c.org, PRIVATE),
        Code.PermissionDenied,
        `viewer create of a ${kind.name}`,
      );
    });
  });
});

describe("role enforcement — an agent's evals follow the agent", () => {
  // An agent the founder creates at `visibility`, deleted (with its evals) at the arm's end.
  async function foundersAgent(c: Cast, visibility: ApiResourceVisibility, org = c.org) {
    const input = makeAgent({ org, name: uniqueName("role-evals-agent") });
    input.metadata = { ...input.metadata, visibility };
    const agent = await c.owner.agentCommand.create(input);
    fixtures.defer(() => c.owner.agentCommand.delete({ value: agent.metadata!.id }).catch(() => undefined));
    return agent;
  }

  it("[rpc:EvalCommandController.push] [rpc:EvalQueryController.getByAgent] [rpc:EvalQueryController.download] [rpc:EvalQueryController.getDownloadUrl] [rpc:EvalQueryController.listVersions] the agent's editors push its evals; a member and a viewer read and download them at any version while they see the agent, and none once it is private; an outsider never", async (ctx) => {
    const lane = laneOrSkip(ctx);
    const c = await castOf(lane);
    const agent = await foundersAgent(c, ORG_VISIBLE);
    const v1 = oneCaseEvalArchive("First version.");
    await pushAgentEvals(c.owner, agent, v1);
    const v2 = oneCaseEvalArchive("Second version.");
    await pushAgentEvals(c.admin, agent, v2, { replaces: digestOf(v1) });
    await expectGrpcCode(
      () => pushAgentEvals(c.member, agent, oneCaseEvalArchive("A member's version."), { replaces: digestOf(v2) }),
      Code.PermissionDenied,
      "a member who only views the agent pushing its evals",
    );
    const head = agentEvalsAt(agent);
    const old = agentEvalsAt(agent, digestOf(v1));

    const read = await c.member.evalQuery.download(old);
    expect(Buffer.from(read.artifact).equals(Buffer.from(v1)), "the member's copy of the older version").toBe(true);
    expect((await c.member.evalQuery.getByAgent(head)).status?.digest).toBe(digestOf(v2));
    await c.viewer.evalQuery.download(head);
    await expectGrpcCode(() => c.outsider.evalQuery.download(head), Code.PermissionDenied, "outsider download of an agent's evals");

    await c.owner.agentCommand.updateVisibility({ resourceId: agent.metadata!.id, visibility: PRIVATE });
    await expectGrpcCodeWithin(
      () => c.member.evalQuery.download(head),
      Code.PermissionDenied,
      "member download of a private agent's evals",
    );
    await expectGrpcCode(
      () => c.member.evalQuery.download(old),
      Code.PermissionDenied,
      "member download of a private agent's evals at a digest he once read",
    );
    if (target.capabilities.skillArtifactTransferLane) {
      await expectGrpcCode(
        () => c.member.evalQuery.getDownloadUrl(old),
        Code.PermissionDenied,
        "member download URL of a private agent's evals",
      );
    }
    await expectGrpcCode(
      () => c.member.evalQuery.listVersions({ agent: agentRefOfAgent(agent) }),
      Code.PermissionDenied,
      "member version history of a private agent's evals",
    );
    const owners = await c.owner.evalQuery.download(old);
    expect(Buffer.from(owners.artifact).equals(Buffer.from(v1)), "the owner still downloads them").toBe(true);
  });

  it("[rpc:EvalQueryController.getByAgent] [rpc:EvalQueryController.download] a child organization's viewer of an agent its parent shares views the agent and is refused its evals", async (ctx) => {
    const lane = laneOrSkip(ctx);
    const c = await castOf(lane);
    const child = await c.owner.organizationCommand.create({
      apiVersion: "tenancy.stigmer.ai/v1",
      kind: "Organization",
      metadata: { name: uniqueOrg() },
      spec: { parentOrg: c.org, externalId: uniqueName("cust") },
    });
    const childOrg = child.metadata!.id;
    fixtures.defer(() => c.owner.organizationCommand.delete({ value: childOrg }).then(() => undefined));
    const agent = await foundersAgent(c, ApiResourceVisibility.visibility_child_orgs);
    await pushAgentEvals(c.owner, agent, oneCaseEvalArchive("A parent's case."));
    const childViewer = await lane.provisionIdentity();
    await c.owner.grantCommand.create(organizationRole(await lane.accountIdOf(childViewer), "viewer", childOrg));

    expect(
      (await childViewer.agentQuery.get({ value: agent.metadata!.id })).metadata?.id,
      "the child's viewer views the agent its parent shares",
    ).toBe(agent.metadata!.id);
    await expectGrpcCode(
      () => childViewer.evalQuery.getByAgent(agentEvalsAt(agent)),
      Code.PermissionDenied,
      "a child organization's viewer reading the parent agent's evals",
    );
    await expectGrpcCode(
      () => childViewer.evalQuery.download(agentEvalsAt(agent)),
      Code.PermissionDenied,
      "a child organization's viewer downloading the parent agent's evals",
    );
  });
});

// The organization's policy, read back as an admin sees it.
async function membersCanCreateAgents(using: ConformanceClients, org: string): Promise<boolean | undefined> {
  const organization = await using.organizationQuery.get({ value: org });
  return organization.spec?.policies?.membersCanCreateAgents;
}

function agentInput(org: string, visibility: ApiResourceVisibility) {
  const input = makeAgent({ org, name: uniqueName("role-member-agent") });
  input.metadata = { ...input.metadata, visibility };
  return input;
}

describe("role enforcement — agent creation: a member's by the organization's policy", () => {
  it("[rpc:OrganizationQueryController.get] a new organization lets its members create agents", async (ctx) => {
    const lane = laneOrSkip(ctx);
    const c = await castOf(lane);

    expect(await membersCanCreateAgents(c.owner, c.org)).toBe(true);
  });

  it("[rpc:AgentCommandController.create] a member owns the agent they create: private or organization-wide, edited and deleted by them", async (ctx) => {
    const lane = laneOrSkip(ctx);
    const c = await castOf(lane);
    const agentKind = BLUEPRINT_KINDS.find((kind) => kind.name === "agent");
    if (agentKind === undefined) throw new Error("the blueprint roster has no agent kind");

    for (const visibility of [PRIVATE, ORG_VISIBLE]) {
      const created = await c.member.agentCommand.create(agentInput(c.org, visibility));
      const id = created.metadata!.id;
      fixtures.defer(() => c.owner.agentCommand.delete({ value: id }).catch(() => undefined));
      expect(created.metadata?.visibility).toBe(visibility);
      await agentKind.edit(c.member, id);
      await agentKind.delete(c.member, id);
    }
  });

  it("[rpc:AgentCommandController.create] [rpc:AgentCommandController.updateVisibility] a member may not share their agent with child organizations", async (ctx) => {
    const lane = laneOrSkip(ctx);
    const c = await castOf(lane);
    const CHILD_ORGS = ApiResourceVisibility.visibility_child_orgs;

    await expectGrpcCode(
      () => c.member.agentCommand.create(agentInput(c.org, CHILD_ORGS)),
      Code.PermissionDenied,
      "a member creating an agent shared with child organizations",
    );

    const created = await c.member.agentCommand.create(agentInput(c.org, PRIVATE));
    const id = created.metadata!.id;
    fixtures.defer(() => c.owner.agentCommand.delete({ value: id }).catch(() => undefined));
    await expectGrpcCode(
      () => c.member.agentCommand.updateVisibility({ resourceId: id, visibility: CHILD_ORGS }),
      Code.PermissionDenied,
      "a member sharing their agent with child organizations",
    );

    // The admin may: child organizations stay an admin's choice.
    await c.admin.agentCommand.updateVisibility({ resourceId: id, visibility: CHILD_ORGS });
  });

  it("[rpc:ChannelCommandController.create] a member may not connect their own agent to a channel; an admin may", async (ctx) => {
    const lane = laneOrSkip(ctx);
    const c = await castOf(lane);

    const created = await c.member.agentCommand.create(agentInput(c.org, PRIVATE));
    const id = created.metadata!.id;
    const slug = created.metadata!.slug;
    fixtures.defer(() => c.owner.agentCommand.delete({ value: id }).catch(() => undefined));

    // Owning the agent is not enough: a channel lets outside traffic run on
    // the organization's own provider keys, an admin-level bar.
    await expectGrpcCode(
      () => c.member.channelCommand.create(makeSlackChannel(c.org, uniqueName("member-channel"), slug)),
      Code.PermissionDenied,
      "a member connecting the agent they own to a channel",
    );

    // An admin, who manages every agent of the organization, may.
    const channel = await c.admin.channelCommand.create(
      makeSlackChannel(c.org, uniqueName("admin-channel"), slug),
    );
    fixtures.defer(() =>
      c.owner.channelCommand.delete({ value: channel.metadata!.id }).catch(() => undefined),
    );
  });

  it("[rpc:OrganizationCommandController.updatePolicies] an admin turns member creation off and on; a member may not change it", async (ctx) => {
    const lane = laneOrSkip(ctx);
    const c = await castOf(lane);

    await expectGrpcCode(
      () =>
        c.member.organizationCommand.updatePolicies({
          orgId: c.org,
          policies: { membersCanCreateAgents: false },
        }),
      Code.PermissionDenied,
      "a member changing the organization's policies",
    );
    expect(await membersCanCreateAgents(c.owner, c.org)).toBe(true);

    const closed = await c.admin.organizationCommand.updatePolicies({
      orgId: c.org,
      policies: { membersCanCreateAgents: false },
    });
    expect(closed.spec?.policies?.membersCanCreateAgents).toBe(false);
    await expectGrpcCode(
      () => c.member.agentCommand.create(agentInput(c.org, PRIVATE)),
      Code.PermissionDenied,
      "a member creating an agent with the policy off",
    );
    // An admin still creates agents with the policy off.
    const adminAgent = await c.admin.agentCommand.create(agentInput(c.org, PRIVATE));
    fixtures.defer(() => c.owner.agentCommand.delete({ value: adminAgent.metadata!.id }).catch(() => undefined));

    // A plain update carrying other policies changes nothing: updatePolicies
    // is the only door.
    const carried = await c.owner.organizationQuery.get({ value: c.org });
    carried.spec ??= create(OrganizationSpecSchema);
    carried.spec.policies = create(OrganizationPoliciesSchema, { membersCanCreateAgents: true });
    await c.owner.organizationCommand.update({ resource: carried, updateMask: { paths: ["*"] } });
    expect(await membersCanCreateAgents(c.owner, c.org)).toBe(false);

    await c.admin.organizationCommand.updatePolicies({
      orgId: c.org,
      policies: { membersCanCreateAgents: true },
    });
    const reopened = await c.member.agentCommand.create(agentInput(c.org, PRIVATE));
    fixtures.defer(() => c.owner.agentCommand.delete({ value: reopened.metadata!.id }).catch(() => undefined));
  });
});

// A personal kind as the wire offers it: created BY a member, read by id,
// listed. The organization's admin and another member are strangers to it.
interface PersonalKind {
  readonly name: string;
  create(using: ConformanceClients, cast: Cast): Promise<string>;
  get(using: ConformanceClients, id: string): Promise<unknown>;
  listIds(
    using: ConformanceClients,
    org: string,
  ): Promise<ReadonlyArray<string>>;
  delete(using: ConformanceClients, id: string): Promise<unknown>;
}

const PERSONAL_KINDS: ReadonlyArray<PersonalKind> = [
  {
    name: "session",
    // On an ORG-visible agent the founder created, so the member's session
    // create passes the run gate (`agent.can_execute` reaches
    // `organization#viewer`); the session itself is the member's.
    async create(using, cast) {
      const agent = await cast.owner.agentCommand.create(
        (() => {
          const input = makeAgent({
            org: cast.org,
            name: uniqueName("role-session-agent"),
          });
          input.metadata = { ...input.metadata, visibility: ORG_VISIBLE };
          return input;
        })(),
      );
      fixtures.defer(() =>
        cast.owner.agentCommand
          .delete({ value: agent.metadata!.id })
          .catch(() => undefined),
      );
      const session = await using.sessionCommand.create(
        makeSession({
          org: cast.org,
          name: uniqueName("role-session"),
          agentRef: agentRefOf(agent),
          subject: "a member's conversation",
        }),
      );
      return session.metadata!.id;
    },
    get: (using, id) => using.sessionQuery.get({ value: id }),
    listIds: async (using) =>
      (await using.sessionQuery.list({})).entries.map(
        (s) => s.metadata?.id ?? "",
      ),
    delete: (using, id) => using.sessionCommand.delete({ value: id }),
  },
  {
    name: "my_vault",
    async create(using, cast) {
      const created = await using.vaultCommand.setSecrets(
        setSecretsInput(myVaultTarget(cast.org), { ROLE_KEY: "role" }),
      );
      return created.metadata!.id;
    },
    get: (using, id) => using.vaultQuery.get({ value: id }),
    listIds: async (using, org) =>
      (await using.vaultQuery.list({ org })).entries.map(
        (v) => v.metadata?.id ?? "",
      ),
    delete: (using, id) => using.vaultCommand.delete({ resourceId: id }),
  },
  {
    name: "api_key",
    async create(using, cast) {
      const created = await using.apiKeyCommand.create({
        apiVersion: "iam.stigmer.ai/v1",
        kind: "ApiKey",
        metadata: { name: uniqueName("role-key"), org: cast.org },
        spec: {},
      });
      return created.metadata!.id;
    },
    get: (using, id) => using.apiKeyQuery.get({ value: id }),
    listIds: async (using) =>
      (await using.apiKeyQuery.list({})).entries.map(
        (k) => k.metadata?.id ?? "",
      ),
    delete: (using, id) => using.apiKeyCommand.delete({ value: id }),
  },
];

describe("role enforcement — personal rows: a member's own, and nobody else's, the admin included", () => {
  let cast: Cast | undefined;

  beforeAll(async () => {
    if (enforcing.lane === undefined) return;
    cast = await castOf(enforcing.lane);
  });

  function castOrSkip(ctx: { skip: (note?: string) => never }): Cast {
    laneOrSkip(ctx);
    if (cast === undefined) ctx.skip("the block's people were not provisioned");
    return cast;
  }

  describe.each(PERSONAL_KINDS)("$name", (kind) => {
    it("the member reads and lists their own row; another member and the admin are refused and do not list it", async (ctx) => {
      const c = castOrSkip(ctx);
      const id = await kind.create(c.member, c);
      fixtures.defer(() => kind.delete(c.member, id).catch(() => undefined));

      await kind.get(c.member, id);
      expect(
        await kind.listIds(c.member, c.org),
        `the member's own ${kind.name} list`,
      ).toContain(id);

      await expectGrpcCode(
        () => kind.get(c.viewer, id),
        Code.PermissionDenied,
        `another person's get on a member's ${kind.name}`,
      );
      expect(
        await kind.listIds(c.viewer, c.org),
        `another person's ${kind.name} list`,
      ).not.toContain(id);

      await expectGrpcCode(
        () => kind.get(c.admin, id),
        Code.PermissionDenied,
        `the admin's get on a member's ${kind.name}`,
      );
      expect(
        await kind.listIds(c.admin, c.org),
        `the admin's ${kind.name} list`,
      ).not.toContain(id);
    });
  });
});

// One administrative kind as the wire offers it: created by the owner (the
// create bar is the organization's admins), read, listed for the
// organization, edited and deleted. `edit` is the mutation the kind's
// `can_edit` guards that matters most: an OAuth app's `update` and a
// channel app's `update`, which rotates its credentials.
interface AdministrativeRow {
  readonly id: string;
  readonly name: string;
}

interface AdministrativeKind {
  readonly name: string;
  create(using: ConformanceClients, org: string): Promise<AdministrativeRow>;
  get(using: ConformanceClients, id: string): Promise<unknown>;
  listIds(
    using: ConformanceClients,
    org: string,
  ): Promise<ReadonlyArray<string>>;
  edit(
    using: ConformanceClients,
    org: string,
    row: AdministrativeRow,
  ): Promise<unknown>;
  delete(using: ConformanceClients, id: string): Promise<unknown>;
}

const ADMINISTRATIVE_KINDS: ReadonlyArray<AdministrativeKind> = [
  {
    name: "oauth_app",
    async create(using, org) {
      const name = uniqueName("role-oauth-app");
      const created = await using.oauthAppCommand.create(
        makeOAuthApp(org, name),
      );
      return { id: created.metadata!.id, name };
    },
    get: (using, id) => using.oauthAppQuery.get({ value: id }),
    listIds: async (using, org) =>
      (await using.oauthAppQuery.list({ org })).entries.map(
        (a) => a.metadata?.id ?? "",
      ),
    edit: (using, org, row) =>
      using.oauthAppCommand.update({ resource: {
        ...makeOAuthApp(org, row.name, { clientId: "edited-by-a-role" }),
        metadata: { id: row.id, name: row.name, org },
      }, updateMask: { paths: ["*"] } }),
    delete: (using, id) => using.oauthAppCommand.delete({ resourceId: id }),
  },
  {
    name: "channel_app",
    async create(using, org) {
      const name = uniqueName("role-channel-app");
      const created = await using.channelAppCommand.create(
        makeSlackChannelApp(org, name),
      );
      return { id: created.metadata!.id, name };
    },
    get: (using, id) => using.channelAppQuery.get({ value: id }),
    listIds: async (using, org) =>
      (await using.channelAppQuery.list({ org })).entries.map(
        (a) => a.metadata?.id ?? "",
      ),
    edit: (using, org, row) =>
      using.channelAppCommand.update({ resource: {
        ...makeSlackChannelApp(org, row.name, { clientId: "edited-by-a-role" }),
        metadata: { id: row.id, name: row.name, org },
      }, updateMask: { paths: ["*"] } }),
    delete: (using, id) => using.channelAppCommand.delete({ resourceId: id }),
  },
];

describe("role enforcement — administrative rows: the organization's current admins', never a member's or a viewer's, and nobody's for having created one", () => {
  let cast: Cast | undefined;

  beforeAll(async () => {
    if (enforcing.lane === undefined) return;
    cast = await castOf(enforcing.lane);
  });

  function castOrSkip(ctx: { skip: (note?: string) => never }): Cast {
    laneOrSkip(ctx);
    if (cast === undefined) ctx.skip("the block's people were not provisioned");
    return cast;
  }

  describe.each(ADMINISTRATIVE_KINDS)("$name", (kind) => {
    it("the creator and an admin who did not create the row read and list it; a member and a viewer are refused and do not list it", async (ctx) => {
      const c = castOrSkip(ctx);
      const { id } = await kind.create(c.owner, c.org);
      fixtures.defer(() => kind.delete(c.owner, id).catch(() => undefined));

      await kind.get(c.owner, id);
      expect(
        await kind.listIds(c.owner, c.org),
        `the creator's ${kind.name} list`,
      ).toContain(id);

      await kind.get(c.admin, id);
      expect(
        await kind.listIds(c.admin, c.org),
        `an admin's ${kind.name} list`,
      ).toContain(id);

      await expectGrpcCode(
        () => kind.get(c.member, id),
        Code.PermissionDenied,
        `a member's get on the organization's ${kind.name}`,
      );
      expect(
        await kind.listIds(c.member, c.org),
        `a member's ${kind.name} list`,
      ).not.toContain(id);

      await expectGrpcCode(
        () => kind.get(c.viewer, id),
        Code.PermissionDenied,
        `a viewer's get on the organization's ${kind.name}`,
      );
      expect(
        await kind.listIds(c.viewer, c.org),
        `a viewer's ${kind.name} list`,
      ).not.toContain(id);
    });

    it("an admin who did not create the row edits and deletes it; a member and a viewer are refused both", async (ctx) => {
      const c = castOrSkip(ctx);
      const row = await kind.create(c.owner, c.org);
      fixtures.defer(() => kind.delete(c.owner, row.id).catch(() => undefined));

      for (const [who, clients] of [
        ["a member", c.member],
        ["a viewer", c.viewer],
      ] as const) {
        await expectGrpcCode(
          () => kind.edit(clients, c.org, row),
          Code.PermissionDenied,
          `${who}'s edit of the organization's ${kind.name}`,
        );
        await expectGrpcCode(
          () => kind.delete(clients, row.id),
          Code.PermissionDenied,
          `${who}'s delete of the organization's ${kind.name}`,
        );
      }

      await kind.edit(c.admin, c.org, row);
      await kind.delete(c.admin, row.id);
    });

    it("a creator demoted below admin keeps nothing of the row they created; the organization's admins still manage it", async (ctx) => {
      const c = castOrSkip(ctx);
      const lane = laneOrSkip(ctx);
      // A person of this cell's own, so the block's cast keeps its roles.
      const creator = await lane.provisionWithRole(c.tenancy, "admin");
      const creatorId = await lane.accountIdOf(creator);
      const row = await kind.create(creator, c.org);
      fixtures.defer(() => kind.delete(c.owner, row.id).catch(() => undefined));

      // The new role before the old one is revoked, as the console changes
      // a role, so the creator is never left with none.
      await c.owner.grantCommand.create(
        organizationRole(creatorId, "member", c.org),
      );
      await c.owner.grantCommand.delete(
        organizationRole(creatorId, "admin", c.org),
      );

      await expectGrpcCodeWithin(
        () => kind.edit(creator, c.org, row),
        Code.PermissionDenied,
        `the demoted creator's edit of their ${kind.name}`,
      );
      await expectGrpcCodeWithin(
        () => kind.get(creator, row.id),
        Code.PermissionDenied,
        `the demoted creator's get of their ${kind.name}`,
      );
      expect(
        await kind.listIds(creator, c.org),
        `the demoted creator's ${kind.name} list`,
      ).not.toContain(row.id);

      await kind.edit(c.admin, c.org, row);
    });
  });
});

describe("role enforcement — leaving the organization: what a person made is theirs only while they belong", () => {
  let tenancy: TenancyContext | undefined;

  beforeAll(async () => {
    if (enforcing.lane === undefined) return;
    tenancy = await enforcing.lane.provisionTenancy();
  });

  // Each arm removes its own person, so none shares the block's cast.
  async function personOrSkip(
    ctx: { skip: (note?: string) => never },
    role: "member" | "admin",
  ): Promise<{
    lane: EnforcingLane;
    cast: Cast;
    person: ConformanceClients;
    id: string;
  }> {
    const lane = laneOrSkip(ctx);
    if (tenancy === undefined)
      ctx.skip("the block's organization was not provisioned");
    const person =
      role === "member"
        ? await lane.provisionMember(tenancy)
        : await lane.provisionWithRole(tenancy, role);
    const cast: Cast = {
      org: tenancy.org,
      tenancy,
      owner: lane.clients,
      admin: person,
      member: person,
      viewer: person,
      outsider: person,
    };
    return { lane, cast, person, id: await lane.accountIdOf(person) };
  }

  async function remove(
    lane: EnforcingLane,
    id: string,
    org: string,
  ): Promise<void> {
    await lane.clients.grantCommand.revokeOrgAccess({
      identityAccountId: id,
      org,
    });
  }

  async function invite(
    lane: EnforcingLane,
    id: string,
    org: string,
  ): Promise<void> {
    await lane.clients.grantCommand.create(
      organizationRole(id, "member", org),
    );
  }

  // A My vault is not read again after a return: it leaves with its person
  // (the arm after this block).
  describe.each(
    PERSONAL_KINDS.filter(
      (kind) => kind.name !== "api_key" && kind.name !== "my_vault",
    ),
  )(
    "$name",
    (kind) => {
      it("a removed member is refused their own row, and reads it again once invited back", async (ctx) => {
        const { lane, cast, person, id } = await personOrSkip(ctx, "member");
        const row = await kind.create(person, cast);
        fixtures.defer(() => kind.delete(person, row).catch(() => undefined));
        await kind.get(person, row);

        await remove(lane, id, cast.org);
        await expectGrpcCode(
          () => kind.get(person, row),
          Code.PermissionDenied,
          `a removed member's get on their own ${kind.name}`,
        );
        expect(
          await kind.listIds(person, cast.org),
          `a removed member's ${kind.name} list`,
        ).not.toContain(row);

        await invite(lane, id, cast.org);
        await kind.get(person, row);
      });
    },
  );

  it("[rpc:VaultQueryController.getMine] a removed member's My vault is deleted with their departure, and they start with none when invited back", async (ctx) => {
    const { lane, cast, person, id } = await personOrSkip(ctx, "member");
    const mine = await person.vaultCommand.setSecrets(
      setSecretsInput(myVaultTarget(cast.org), { DEPARTING_KEY: "gone" }),
    );
    fixtures.defer(() =>
      person.vaultCommand
        .delete({ resourceId: mine.metadata!.id })
        .catch(() => undefined),
    );
    expect((await person.vaultQuery.getMine({ org: cast.org })).metadata?.id).toBe(
      mine.metadata?.id,
    );

    await remove(lane, id, cast.org);
    await invite(lane, id, cast.org);

    await expectGrpcCode(
      () => person.vaultQuery.getMine({ org: cast.org }),
      Code.NotFound,
      "a returning member's My vault",
    );
    await expectGrpcCode(
      () => person.vaultQuery.get({ value: mine.metadata!.id }),
      Code.NotFound,
      "the departed member's old My vault, by id",
    );
  });

  it("[rpc:AgentQueryController.get] a removed admin is refused the private agent they created, and edits it again once invited back", async (ctx) => {
    const agent = BLUEPRINT_KINDS.find((kind) => kind.name === "agent");
    if (agent === undefined)
      throw new Error("the blueprint roster has no agent kind");
    const { lane, cast, person, id } = await personOrSkip(ctx, "admin");
    const row = await agent.create(person, cast.org, PRIVATE);
    fixtures.defer(() => agent.delete(cast.owner, row).catch(() => undefined));

    await remove(lane, id, cast.org);
    await expectGrpcCode(
      () => agent.get(person, row),
      Code.PermissionDenied,
      "a removed admin's get on the private agent they created",
    );
    // The organization keeps it: its owner manages it as before.
    await agent.get(cast.owner, row);

    await invite(lane, id, cast.org);
    await agent.edit(person, row);
  });
});

describe("role enforcement — the organization: membership, the console's gate", () => {
  it("[rpc:OrganizationQueryController.listMine] listMine is the caller's organizations: a member of one of two sees one", async (ctx) => {
    const lane = laneOrSkip(ctx);
    const first = await lane.provisionTenancy();
    fixtures.defer(() => lane.cleanupTenancy(first).catch(() => undefined));
    const member = await lane.provisionMember(first);
    // Founded AFTER the member arrived, so no arrival rule can have made
    // them part of it.
    const second = await lane.provisionTenancy();
    fixtures.defer(() => lane.cleanupTenancy(second).catch(() => undefined));

    const theirs = (
      await member.organizationQuery.listMine({})
    ).entries.map((o) => o.metadata?.id ?? "");
    expect(theirs, "the member's organizations").toContain(first.org);
    expect(theirs, "the member's organizations").not.toContain(second.org);

    const founders = (
      await lane.clients.organizationQuery.listMine({})
    ).entries.map((o) => o.metadata?.id ?? "");
    expect(founders, "the founder's organizations").toEqual(
      expect.arrayContaining([first.org, second.org]),
    );
  });

  it("[rpc:GrantQueryController.checkMyPermission] checkMyPermission(can_edit, organization) is false for a member and true for an admin", async (ctx) => {
    const lane = laneOrSkip(ctx);
    const tenancy = await lane.provisionTenancy();
    fixtures.defer(() => lane.cleanupTenancy(tenancy).catch(() => undefined));
    const member = await lane.provisionMember(tenancy);
    const admin = await lane.provisionWithRole(tenancy, "admin");

    const asMember = await member.grantQuery.checkMyPermission({
      resource: ref("organization", tenancy.org),
      relation: "can_edit",
    });
    expect(asMember.isAuthorized, "a member editing the organization").toBe(
      false,
    );

    const asAdmin = await admin.grantQuery.checkMyPermission({
      resource: ref("organization", tenancy.org),
      relation: "can_edit",
    });
    expect(asAdmin.isAuthorized, "an admin editing the organization").toBe(
      true,
    );
  });
});

describe("role enforcement — the platform: no organization role holds a platform capability", () => {
  it("[rpc:GrantQueryController.checkMyPermission] checkMyPermission(can_manage_plans, platform:stigmer) is false for an owner", async (ctx) => {
    const lane = laneOrSkip(ctx);
    const result = await lane.clients.grantQuery.checkMyPermission({
      resource: ref("platform", "stigmer"),
      relation: "can_manage_plans",
    });
    expect(result.isAuthorized).toBe(false);
  });
});

describe("role enforcement — an unprovisioned caller writes nothing", () => {
  it("[rpc:AgentCommandController.create] an admitted subject with no account may not create a blueprint", async (ctx) => {
    const lane = laneOrSkip(ctx);
    const mintStranger = lane.unprovisionedCaller;
    if (mintStranger === undefined) {
      return ctx.skip(
        "the lane cannot mint an admitted subject with no account",
      );
    }
    const tenancy = await lane.provisionTenancy();
    fixtures.defer(() => lane.cleanupTenancy(tenancy).catch(() => undefined));
    const stranger = await mintStranger();

    const input = makeAgent({
      org: tenancy.org,
      name: uniqueName("role-stranger-agent"),
    });
    input.metadata = { ...input.metadata, visibility: ORG_VISIBLE };
    await expectGrpcCode(
      () => stranger.agentCommand.create(input),
      Code.PermissionDenied,
      "an unprovisioned caller creating an agent",
    );
  });
});
