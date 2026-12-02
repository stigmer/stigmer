// Credential binding conformance: a credential that names an organization
// works in that organization and in its child organizations, as the account
// behind it would.
// Domain: identity and authorization (every edition that signs callers in).
//
// One person holds a role in two organizations, A and B. A credential that
// names A — a user token a service account of A mints, or an API key limited
// to A — is refused in B even though the person holds a role there, works in
// A, and names A alone when asked which organizations it may see. A key
// limited to A cannot found an organization other than a child of A, in
// which it then writes and reads as its account's role allows; a key
// limited to that child reaches neither A nor a sibling child. A key
// limited to A cannot mint a key that speaks for the person everywhere (an
// empty organization becomes A), and mints keys limited to A or a child of
// A, never to B. A key may be limited only to an organization its
// owner can view. A run filed in A cannot use an agent of B that B does not
// share with A, though its person may run it there: the run's own credential
// is bound to A and could not read it, so the create refuses it before
// anything runs. A plugin's tools listing is bound the same way: refused in
// B, and in A answered exactly as the person is answered.
//
// Every arm runs on the target's enforcing lane, where the server signs its
// callers in and keys authenticate: the primary on the cloud, open source's
// OIDC sibling on the local targets. The minted-token arms need a lane
// that mints user tokens (`userTokens`); `checkAuthorization`
// needs a composed query engine (`authorizationQueries`). A target with no
// enforcing lane (the single-organization target, which binds trivially:
// it holds one organization) skips visibly.
//
// Out of scope: a federation issuer's federated tokens, whose binding is
// the hosted edition's verifier and is proven by its own suites over a
// signed test issuer.
import { Code } from "@connectrpc/connect";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { ApiResourceVisibility } from "@stigmer/apis/ai/stigmer/commons/apiresource/enum_pb";
import { IamRole } from "@stigmer/apis/ai/stigmer/iam/v1/enum_pb";

import { expectGrpcCode } from "../contract/errors";
import type { ConformanceClients } from "../harness/clients";
import { FixtureTracker } from "../harness/fixtures";
import {
  API_KEY_API_VERSION,
  API_KEY_KIND,
  plaintextKeyOf,
} from "../support/apikeys";
import { agentRefOf, makeAgent } from "../support/agents";
import { makeAgentExecution } from "../support/runs";
import { makeSharedVault, myVaultTarget, setSecretsInput } from "../support/vaults";
import { oneServerPlugin, pushPlugin } from "../support/plugins";
import { makeSession } from "../support/sessions";
import { organizationRole, grantTriple, ref } from "../support/grants";
import { uniqueName } from "../support/naming";
import {
  createMinter,
  deleteMinter,
  mintUserToken,
  setEmbedding,
} from "../support/user-tokens";
import {
  createTarget,
  enforcingLaneOf,
  type EnforcingLane,
  type TargetProfile,
  type TenancyContext,
} from "../targets";

// The handler seats' refusals, byte-pinned in the server
// (domain/organization/steps.ts, domain/apikey/steps.ts), so an unrelated
// PERMISSION_DENIED cannot stand in for the binding's.
const BOUND_CREDENTIAL_CREATES_NO_ORGANIZATION_MESSAGE =
  "this credential is limited to one organization and cannot create another, except a child of that organization; sign in as yourself to create an organization";
const BOUND_ELSEWHERE_MESSAGE =
  "this credential is bound to another organization";
const API_KEY_BOUND_ELSEWHERE_MESSAGE =
  "this credential is limited to one organization, so it can only create API keys limited to that organization or one of its child organizations";

// The plugins the listing arms install: one server whose header names its key,
// so the install probes nothing and a listing never reaches a network.
const BINDING_SERVER = "tools";
function bindingPlugin(name: string) {
  return oneServerPlugin({
    name,
    serverName: BINDING_SERVER,
    server: {
      url: "https://mcp.vendor.test/mcp",
      headers: { Authorization: "Bearer ${VENDOR_TOKEN}" },
    },
  });
}

let target: TargetProfile;
let lane: EnforcingLane | undefined;
let laneReason = "";
const fixtures = new FixtureTracker();

beforeAll(async () => {
  target = createTarget();
  await target.setup();
  const enforcing = await enforcingLaneOf(target);
  if (enforcing.lane === undefined) {
    laneReason = enforcing.reason;
  } else {
    lane = enforcing.lane;
  }
});

afterEach(async () => {
  await fixtures.cleanup();
});

afterAll(async () => {
  await target?.teardown();
});

async function tenancy(on: EnforcingLane): Promise<TenancyContext> {
  const context = await on.provisionTenancy();
  fixtures.defer(() => on.cleanupTenancy(context));
  return context;
}

// A child organization of `parent`, which the founder creates and manages;
// deleted before its parent by the fixtures' reverse order.
async function childTenancy(
  on: EnforcingLane,
  parent: TenancyContext,
): Promise<TenancyContext> {
  const created = await on.clients.organizationCommand.create({
    apiVersion: "tenancy.stigmer.ai/v1",
    kind: "Organization",
    metadata: { name: uniqueName("binding-child") },
    spec: { parentOrg: parent.org },
  });
  const org = created.metadata?.id ?? "";
  fixtures.defer(() => on.clients.organizationCommand.delete({ value: org }));
  return { org };
}

// A fresh person holding exactly `role` in `tenancy`, granted by the
// founder: the membership rules give nobody a role in a child.
async function personIn(
  on: EnforcingLane,
  tenancy: TenancyContext,
  role: string,
): Promise<ConformanceClients> {
  const person = await on.provisionIdentity();
  await on.clients.grantCommand.create(
    organizationRole(await on.accountIdOf(person), role, tenancy.org),
  );
  return person;
}

// A shared vault the founder creates in `org`, shared with the whole
// organization: a row of B every member reads, so only the binding can be
// what refuses a bound credential.
async function founderVault(
  on: EnforcingLane,
  org: string,
): Promise<string> {
  const vault = makeSharedVault({ org, name: uniqueName("binding-vault") });
  const created = await on.clients.vaultCommand.create({
    ...vault,
    metadata: {
      ...vault.metadata,
      visibility: ApiResourceVisibility.visibility_org,
    },
  });
  const id = created.metadata?.id ?? "";
  fixtures.defer(() => on.clients.vaultCommand.delete({ resourceId: id }));
  return id;
}

// A key `owner` creates, limited to `org` ("" = everywhere), and the
// clients presenting it on the lane's server.
async function keyOf(
  on: EnforcingLane,
  owner: ConformanceClients,
  org: string,
): Promise<{
  readonly id: string;
  readonly org: string;
  readonly clients: ConformanceClients;
}> {
  const created = await owner.apiKeyCommand.create({
    apiVersion: API_KEY_API_VERSION,
    kind: API_KEY_KIND,
    metadata: { name: uniqueName("binding-key") },
    spec: { boundOrg: org },
  });
  const id = created.metadata?.id ?? "";
  fixtures.defer(() => owner.apiKeyCommand.delete({ value: id }));
  return {
    id,
    org: created.spec?.boundOrg ?? "",
    clients: on.clientsPresenting(plaintextKeyOf(created)),
  };
}

// What every bound credential must show in B, and must still be able to do
// in A: create there, and see A alone among its organizations.
async function expectBoundTo(
  on: EnforcingLane,
  asBound: ConformanceClients,
  a: TenancyContext,
  b: TenancyContext,
): Promise<void> {
  const elsewhere = await founderVault(on, b.org);
  await expectGrpcCode(
    () => asBound.vaultQuery.get({ value: elsewhere }),
    Code.PermissionDenied,
    "read a row of the other organization through a credential bound to A",
  );
  await expectGrpcCode(
    async () => {
      const leaked = await asBound.vaultCommand.setSecrets(
        setSecretsInput(myVaultTarget(b.org), { BINDING_KEY: "leak" }),
      );
      fixtures.defer(() =>
        asBound.vaultCommand.delete({
          resourceId: leaked.metadata?.id ?? "",
        }),
      );
      return leaked;
    },
    Code.PermissionDenied,
    "save in the other organization through a credential bound to A",
  );

  // A person's own My vault in A: the bound credential still works there.
  const inA = await asBound.vaultCommand.setSecrets(
    setSecretsInput(myVaultTarget(a.org), { BINDING_KEY: "a" }),
  );
  fixtures.defer(() =>
    asBound.vaultCommand.delete({
      resourceId: inA.metadata?.id ?? "",
    }),
  );
  expect(inA.metadata?.org, "the bound credential still works in A").toBe(
    a.org,
  );

  const mine = await asBound.organizationQuery.listMine({});
  expect(
    mine.entries.map((organization) => organization.metadata?.id),
    "a bound credential sees its own organization alone",
  ).toEqual([a.org]);

  const permission = await asBound.grantQuery.checkMyPermission({
    resource: ref("vault", elsewhere),
    relation: "can_view",
  });
  expect(permission.isAuthorized, "checkMyPermission on B's row is false").toBe(
    false,
  );
}

describe("credential binding — a credential that names an organization works there only", () => {
  it("[rpc:TokenService.mintUserToken] a minted user token works in its organization alone, though the user holds a role in another", async (ctx) => {
    if (lane === undefined) return ctx.skip(laneReason);
    const on = lane;
    if (!target.capabilities.userTokens) {
      return ctx.skip(
        "this target's enforcing lane mints no user tokens",
      );
    }
    const a = await tenancy(on);
    const b = await tenancy(on);
    const minter = await createMinter(on.clients, {
      org: a.org,
      name: uniqueName("binding-minter"),
    });
    fixtures.defer(() => deleteMinter(on.clients, minter.accountId));
    await setEmbedding(on.clients, a.org, { signInRole: IamRole.member });
    const asUser = on.clientsPresenting(
      await mintUserToken(
        on.clientsPresenting(minter.key),
        a.org,
        uniqueName("binding-user"),
      ),
    );
    const accountId = await on.accountIdOf(asUser);
    await on.clients.grantCommand.create(
      organizationRole(accountId, "member", b.org),
    );
    // The control: the user does hold a role in B, so every refusal below is
    // the binding's and not a missing grant.
    const accessToB =
      await on.clients.grantQuery.listResourceAccessByPrincipal({
        resource: { kind: "organization", id: b.org },
      });
    expect(
      accessToB.entries.some((entry) => entry.principal?.id === accountId),
      "the user is on B's access list",
    ).toBe(true);

    await expectBoundTo(on, asUser, a, b);
  });

  it("[rpc:ApiKeyCommandController.create] a key limited to A is refused in B, works in A, and sees A alone", async (ctx) => {
    if (lane === undefined) return ctx.skip(laneReason);
    const on = lane;
    const a = await tenancy(on);
    const b = await tenancy(on);
    const person = await on.provisionMember(a);
    await on.clients.grantCommand.create(
      organizationRole(await on.accountIdOf(person), "member", b.org),
    );
    const key = await keyOf(on, person, a.org);
    expect(key.org, "the key records the organization it is limited to").toBe(
      a.org,
    );

    await expectBoundTo(on, key.clients, a, b);

    // The same person through a key limited to nothing reaches B: the
    // binding is the key's, not the person's.
    const everywhere = await keyOf(on, person, "");
    const elsewhere = await founderVault(on, b.org);
    const read = await everywhere.clients.vaultQuery.get({
      value: elsewhere,
    });
    expect(read.metadata?.id).toBe(elsewhere);
  });

  it("[rpc:GrantQueryController.checkAuthorization] a key limited to A gets false when it asks about a resource of B", async (ctx) => {
    if (lane === undefined) return ctx.skip(laneReason);
    const on = lane;
    if (!target.capabilities.authorizationQueries) {
      return ctx.skip("this target composes no authorization query engine");
    }
    const a = await tenancy(on);
    const b = await tenancy(on);
    const person = await on.provisionMember(a);
    const personId = await on.accountIdOf(person);
    await on.clients.grantCommand.create(
      organizationRole(personId, "member", b.org),
    );
    const elsewhere = await founderVault(on, b.org);
    const question = {
      grant: grantTriple(
        { kind: "identity_account", id: personId },
        "can_view",
        {
          kind: "vault",
          id: elsewhere,
        },
      ),
    };

    const unbound = await person.grantQuery.checkAuthorization(question);
    expect(unbound.isAuthorized, "the person may view B's row").toBe(true);
    const key = await keyOf(on, person, a.org);
    const bound = await key.clients.grantQuery.checkAuthorization(question);
    expect(bound.isAuthorized, "the key limited to A may not").toBe(false);
  });

  it("[rpc:GrantQueryController.checkMyPermission] a key limited to A gets no answer when it asks, with contextual grants, about a resource of B", async (ctx) => {
    if (lane === undefined) return ctx.skip(laneReason);
    const on = lane;
    if (!target.capabilities.authorizationQueries) {
      return ctx.skip("this target composes no authorization query engine");
    }
    const a = await tenancy(on);
    const b = await tenancy(on);
    const person = await on.provisionMember(a);
    const personId = await on.accountIdOf(person);
    await on.clients.grantCommand.create(
      organizationRole(personId, "member", b.org),
    );
    const elsewhere = await founderVault(on, b.org);
    // Any contextual grant routes the question to the query engine, and a
    // person's are refused before it is asked (stigmer#2944), so neither
    // the person nor the key limited to A reaches B through that lane.
    const question = {
      resource: ref("vault", elsewhere),
      relation: "can_view",
      contextualGrants: [
        grantTriple({ kind: "identity_account", id: personId }, "member", {
          kind: "organization",
          id: a.org,
        }),
      ],
    };

    await expectGrpcCode(
      () => person.grantQuery.checkMyPermission(question),
      Code.PermissionDenied,
      "the person's contextual grants",
    );
    const key = await keyOf(on, person, a.org);
    await expectGrpcCode(
      () => key.clients.grantQuery.checkMyPermission(question),
      Code.PermissionDenied,
      "the key limited to A, with contextual grants",
    );
  });

  it("[rpc:OrganizationCommandController.create] a key limited to A cannot found an organization", async (ctx) => {
    if (lane === undefined) return ctx.skip(laneReason);
    const on = lane;
    const a = await tenancy(on);
    const person = await on.provisionMember(a);
    const key = await keyOf(on, person, a.org);
    const refused = await expectGrpcCode(
      async () => {
        const leaked = await key.clients.organizationCommand.create({
          apiVersion: "tenancy.stigmer.ai/v1",
          kind: "Organization",
          metadata: {
            name: uniqueName("bound-founded"),
            slug: uniqueName("bound-founded"),
          },
          spec: {},
        });
        fixtures.defer(() =>
          person.organizationCommand.delete({
            value: leaked.metadata?.id ?? "",
          }),
        );
        return leaked;
      },
      Code.PermissionDenied,
      "found an organization through a key limited to A",
    );
    expect(refused.rawMessage).toBe(
      BOUND_CREDENTIAL_CREATES_NO_ORGANIZATION_MESSAGE,
    );
  });

  it("[rpc:AgentCommandController.create] a key limited to A writes and reads in a child of A, never in a sibling", async (ctx) => {
    if (lane === undefined) return ctx.skip(laneReason);
    const on = lane;
    const a = await tenancy(on);
    const key = await keyOf(on, on.clients, a.org);
    const childOf = async (externalId: string): Promise<string> => {
      const child = await key.clients.organizationCommand.create({
        apiVersion: "tenancy.stigmer.ai/v1",
        kind: "Organization",
        metadata: { name: uniqueName("bound-child") },
        spec: { parentOrg: a.org, externalId },
      });
      const org = child.metadata?.id ?? "";
      fixtures.defer(() => on.clients.organizationCommand.delete({ value: org }));
      return org;
    };
    const childOrg = await childOf(uniqueName("cust"));
    const siblingOrg = await childOf(uniqueName("cust"));
    const listed = await key.clients.organizationQuery.listChildOrgs({
      org: a.org,
    });
    expect(listed.entries.map((org) => org.metadata?.id).sort()).toEqual(
      [childOrg, siblingOrg].sort(),
    );

    // Writes into the child: every write's persist step asks the binding.
    const agent = await key.clients.agentCommand.create(
      makeAgent({ org: childOrg, name: uniqueName("bound-child-agent") }),
    );
    const agentId = agent.metadata?.id ?? "";
    fixtures.defer(() => on.clients.agentCommand.delete({ value: agentId }));
    expect(agent.metadata?.org).toBe(childOrg);

    // Reads in the child, a row its own admin made included.
    const customer = await on.provisionIdentity();
    const customerId = await on.accountIdOf(customer);
    await key.clients.grantCommand.create(
      organizationRole(customerId, "admin", childOrg),
    );
    const vault = makeSharedVault({
      org: childOrg,
      name: uniqueName("binding-vault"),
    });
    const created = await customer.vaultCommand.create({
      ...vault,
      metadata: {
        ...vault.metadata,
        visibility: ApiResourceVisibility.visibility_org,
      },
    });
    const inChild = created.metadata?.id ?? "";
    fixtures.defer(() =>
      customer.vaultCommand.delete({ resourceId: inChild }),
    );
    expect(
      (await key.clients.vaultQuery.get({ value: inChild })).metadata?.id,
    ).toBe(inChild);

    // A key limited to the child reaches neither A nor the sibling.
    const childKey = await keyOf(on, key.clients, childOrg);
    expect(childKey.org).toBe(childOrg);
    await expectGrpcCode(
      () =>
        childKey.clients.agentCommand.create(
          makeAgent({ org: siblingOrg, name: uniqueName("into-sibling") }),
        ),
      Code.PermissionDenied,
      "write into a sibling child through a key limited to a child",
    );
    await expectGrpcCode(
      () =>
        childKey.clients.agentCommand.create(
          makeAgent({ org: a.org, name: uniqueName("into-parent") }),
        ),
      Code.PermissionDenied,
      "write into the parent through a key limited to a child",
    );
    expect(
      (await childKey.clients.agentQuery.get({ value: agentId })).metadata?.id,
    ).toBe(agentId);
  });

  it("[rpc:ApiKeyCommandController.create] a key limited to A mints keys limited to A or a child of A, never to B", async (ctx) => {
    if (lane === undefined) return ctx.skip(laneReason);
    const on = lane;
    const a = await tenancy(on);
    const b = await tenancy(on);
    const person = await on.provisionMember(a);
    await on.clients.grantCommand.create(
      organizationRole(await on.accountIdOf(person), "member", b.org),
    );
    const key = await keyOf(on, person, a.org);

    const unlimited = await keyOf(on, key.clients, "");
    expect(
      unlimited.org,
      "a key asked for everywhere through a key limited to A is limited to A",
    ).toBe(a.org);

    const elsewhere = await expectGrpcCode(
      () => keyOf(on, key.clients, b.org),
      Code.PermissionDenied,
      "mint a key limited to B through a key limited to A",
    );
    expect(elsewhere.rawMessage).toBe(API_KEY_BOUND_ELSEWHERE_MESSAGE);

    const child = await on.clients.organizationCommand.create({
      apiVersion: "tenancy.stigmer.ai/v1",
      kind: "Organization",
      metadata: { name: uniqueName("bound-child") },
      spec: { parentOrg: a.org, externalId: uniqueName("cust") },
    });
    const childOrg = child.metadata?.id ?? "";
    fixtures.defer(() => on.clients.organizationCommand.delete({ value: childOrg }));
    await on.clients.grantCommand.create(
      organizationRole(await on.accountIdOf(person), "member", childOrg),
    );
    const inChild = await keyOf(on, key.clients, childOrg);
    expect(inChild.org, "a key limited to a child of A, minted through a key limited to A").toBe(childOrg);
  });

  it("[rpc:ApiKeyCommandController.delete] a key limited to A manages only keys limited to A: never its owner's unlimited key", async (ctx) => {
    if (lane === undefined) return ctx.skip(laneReason);
    const on = lane;
    const a = await tenancy(on);
    const person = await on.provisionMember(a);
    const key = await keyOf(on, person, a.org);
    const everywhere = await keyOf(on, person, "");
    const sibling = await keyOf(on, person, a.org);

    await expectGrpcCode(
      () => key.clients.apiKeyCommand.delete({ value: everywhere.id }),
      Code.PermissionDenied,
      "delete the owner's unlimited key through a key limited to A",
    );
    await key.clients.apiKeyCommand.delete({ value: sibling.id });
    await expectGrpcCode(
      () => person.apiKeyQuery.get({ value: sibling.id }),
      Code.NotFound,
      "the key limited to A that the limited key deleted",
    );
  });

  it("[rpc:RunCommandController.create] [rpc:PluginCommandController.listTools] a key limited to A files no run and lists no plugin's tools in B, even with A's own agent or plugin", async (ctx) => {
    if (lane === undefined) return ctx.skip(laneReason);
    const on = lane;
    const a = await tenancy(on);
    const b = await tenancy(on);
    const person = await on.provisionMember(a);
    await on.clients.grantCommand.create(
      organizationRole(await on.accountIdOf(person), "member", b.org),
    );
    const key = await keyOf(on, person, a.org);
    const orgVisible = { visibility: ApiResourceVisibility.visibility_org };

    const agentInput = makeAgent({
      org: a.org,
      name: uniqueName("binding-agent"),
    });
    const agent = await on.clients.agentCommand.create({
      ...agentInput,
      metadata: { ...agentInput.metadata, ...orgVisible },
    });
    fixtures.defer(() =>
      on.clients.agentCommand.delete({ value: agent.metadata?.id ?? "" }),
    );
    const plugin = await pushPlugin(
      on.clients,
      fixtures,
      a.org,
      bindingPlugin(uniqueName("binding-plugin")),
      orgVisible,
    );

    const run = await expectGrpcCode(
      () =>
        key.clients.agentExecutionCommand.create(
          makeAgentExecution({
            org: b.org,
            name: uniqueName("binding-aex"),
            agentRef: agentRefOf(agent),
            message: "Say hello.",
          }),
        ),
      Code.PermissionDenied,
      "file a run in B through a key limited to A",
    );
    expect(run.rawMessage).toBe(BOUND_ELSEWHERE_MESSAGE);

    const listing = await expectGrpcCode(
      () =>
        key.clients.pluginCommand.listTools({
          pluginId: plugin.metadata?.id ?? "",
          server: BINDING_SERVER,
          org: b.org,
        }),
      Code.PermissionDenied,
      "list a plugin's tools in B through a key limited to A",
    );
    expect(listing.rawMessage).toBe(BOUND_ELSEWHERE_MESSAGE);
  });

  it("[rpc:PluginCommandController.listTools] a key limited to A lists, in A, the tools of a plugin A's parent B shares with its children exactly as its person does", async (ctx) => {
    if (lane === undefined) return ctx.skip(laneReason);
    const on = lane;
    const b = await tenancy(on);
    const a = await childTenancy(on, b);
    const person = await personIn(on, a, "member");
    const key = await keyOf(on, person, a.org);
    const shared = await pushPlugin(
      on.clients,
      fixtures,
      b.org,
      bindingPlugin(uniqueName("binding-shared-plugin")),
      { visibility: ApiResourceVisibility.visibility_child_orgs },
    );

    // Listing a server's tools is how a person checks a plugin's server, the
    // one path the model opens across organizations: the binding adds
    // nothing to it, so the limited key gets exactly its person's answer,
    // whatever the model, the engine and the caller's vault make of that
    // answer on this target.
    const outcomeOf = (as: ConformanceClients) =>
      as.pluginCommand
        .listTools({
          pluginId: shared.metadata?.id ?? "",
          server: BINDING_SERVER,
          org: a.org,
        })
        .then(
          () => "listed",
          (error: unknown) =>
            `${String((error as { code?: unknown }).code)} ${(error as { rawMessage?: string }).rawMessage ?? ""}`,
        );
    expect(
      await outcomeOf(key.clients),
      "the limited key's answer is its person's",
    ).toBe(await outcomeOf(person));
  });

  it("[rpc:RunCommandController.create] a run filed in A cannot use B's agent once B stops sharing it: its run credential, bound to A, could not read it", async (ctx) => {
    if (lane === undefined) return ctx.skip(laneReason);
    const on = lane;
    const b = await tenancy(on);
    const a = await childTenancy(on, b);
    const person = await personIn(on, a, "member");
    await on.clients.grantCommand.create(
      organizationRole(await on.accountIdOf(person), "member", b.org),
    );
    const agentInput = makeAgent({
      org: b.org,
      name: uniqueName("binding-agent-b"),
    });
    const agent = await on.clients.agentCommand.create({
      ...agentInput,
      metadata: {
        ...agentInput.metadata,
        visibility: ApiResourceVisibility.visibility_child_orgs,
      },
    });
    const agentId = agent.metadata?.id ?? "";
    fixtures.defer(() => on.clients.agentCommand.delete({ value: agentId }));

    // While B shares the agent with its children, A's conversation may
    // name it. Then B keeps it to itself: the person still may run it (a
    // member of B), so only the run's organization can refuse the turn.
    const session = await person.sessionCommand.create(
      makeSession({
        org: a.org,
        name: uniqueName("binding-session"),
        agentRef: agentRefOf(agent),
      }),
    );
    const sessionId = session.metadata?.id ?? "";
    fixtures.defer(() => person.sessionCommand.delete({ value: sessionId }));
    await on.clients.agentCommand.updateVisibility({
      resourceId: agentId,
      visibility: ApiResourceVisibility.visibility_org,
    });

    const refused = await expectGrpcCode(
      () =>
        person.agentExecutionCommand.create(
          makeAgentExecution({
            org: a.org,
            name: uniqueName("binding-run-cross"),
            sessionId,
            message: "Say hello.",
          }),
        ),
      Code.FailedPrecondition,
      "file a run in A on B's agent that B no longer shares",
    );
    expect(refused.rawMessage).toBe(
      `a run uses only what its own organization can read: Agent ${agentId} belongs to another organization and is not one its parent shares with child organizations`,
    );
  });

  it("[rpc:SessionCommandController.create] a conversation filed in a parent cannot name a child's agent, so no run there executes one", async (ctx) => {
    if (lane === undefined) return ctx.skip(laneReason);
    const on = lane;
    const parent = await tenancy(on);
    const child = await childTenancy(on, parent);
    // A person in both, who may read and run the child's agent and file
    // conversations in the parent.
    const person = await personIn(on, parent, "member");
    await on.clients.grantCommand.create(
      organizationRole(await on.accountIdOf(person), "member", child.org),
    );
    const agent = await person.agentCommand.create(
      makeAgent({ org: child.org, name: uniqueName("child-agent") }),
    );
    const agentId = agent.metadata?.id ?? "";
    fixtures.defer(() => person.agentCommand.delete({ value: agentId }));

    await expectGrpcCode(
      () =>
        person.sessionCommand.create(
          makeSession({
            org: parent.org,
            name: uniqueName("parent-session"),
            agentRef: agentRefOf(agent),
          }),
        ),
      Code.FailedPrecondition,
      "file a conversation in a parent on a child's agent",
    );
  });

  it("[rpc:ApiKeyCommandController.create] a key can be limited only to an organization its owner can view", async (ctx) => {
    if (lane === undefined) return ctx.skip(laneReason);
    const on = lane;
    const a = await tenancy(on);
    const notMine = await tenancy(on);
    const person = await on.provisionMember(a);
    await expectGrpcCode(
      () => keyOf(on, person, notMine.org),
      Code.PermissionDenied,
      "limit a key to an organization its owner holds no role in",
    );
  });

  it("[rpc:AgentCommandController.listServerTools] a key limited to A lists no tools of A's own agent's server in B", async (ctx) => {
    if (lane === undefined) return ctx.skip(laneReason);
    const on = lane;
    const a = await tenancy(on);
    const b = await tenancy(on);
    const person = await on.provisionMember(a);
    await on.clients.grantCommand.create(
      organizationRole(await on.accountIdOf(person), "member", b.org),
    );
    const key = await keyOf(on, person, a.org);

    // A server whose header names its key is never probed at the save.
    const agentInput = makeAgent({
      org: a.org,
      name: uniqueName("binding-tools-agent"),
      mcpServers: [
        {
          name: BINDING_SERVER,
          url: "https://mcp.vendor.test/mcp",
          headers: { Authorization: "Bearer ${VENDOR_TOKEN}" },
        },
      ],
    });
    const agent = await on.clients.agentCommand.create({
      ...agentInput,
      metadata: { ...agentInput.metadata, visibility: ApiResourceVisibility.visibility_org },
    });
    fixtures.defer(() =>
      on.clients.agentCommand.delete({ value: agent.metadata?.id ?? "" }),
    );

    const listing = await expectGrpcCode(
      () =>
        key.clients.agentCommand.listServerTools({
          agentId: agent.metadata?.id ?? "",
          server: BINDING_SERVER,
          org: b.org,
        }),
      Code.PermissionDenied,
      "list an agent's server tools in B through a key limited to A",
    );
    expect(listing.rawMessage).toBe(BOUND_ELSEWHERE_MESSAGE);
  });
});
