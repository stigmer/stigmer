/**
 * The credential binding (../credential-binding.ts): the rule's table and
 * the three decorators the composition root wraps its drivers with.
 *
 * What it pins:
 *   - an unbound caller is never read for and gets the inner answer byte
 *     for byte, on every decorator; the list scope hands the inner scope
 *     the caller's own array and runs no binding rule per candidate;
 *   - every scope class: the organization itself (by id), an
 *     organization-scoped row and a parent-scoped execution (by the row's
 *     organization), an owner-only kind and an unscoped one (inside);
 *   - a missing row reaches the inner driver, so not-found stays not-found;
 *   - the one admitted path and its limits: a blueprint the bound
 *     organization's own parent shares at visibility_child_orgs, for a read
 *     or run permission, and refusals for an org-visible blueprint, another parent's
 *     shared blueprint, a bound organization with no parent, a shared
 *     blueprint that names no organization, and an edit permission;
 *   - an unlimited API key costs a bound caller its own row and no
 *     organization read;
 *   - a parent's children: a credential bound to the parent reaches a
 *     child and its rows, keys and service accounts for any permission
 *     (the inner driver decides as the account's role allows), never
 *     another parent's child; a credential bound to a child reaches
 *     neither its parent nor a sibling; a run's credential bound to the
 *     parent reaches no child; `admitsOrganization` reads nothing for the
 *     bound organization and one row for a child;
 *   - a kind the model gives no schema is outside;
 *   - a target's row is read once per caller object, and a failed read is
 *     retried; a read fault answers `unavailable`, never a denial;
 *   - the rows of the two substitutable ports and a unit's reader are read
 *     there, never from the store;
 *   - the list scope drops candidates by their facts (and, for a shared
 *     blueprint, the bound organization's parent), the enumeration
 *     narrows by each id's row, at most one read batch (16) in flight at
 *     a time, and the directory answers the bound organization alone;
 *   - the deleting rule's decision seat, for every caller: an
 *     organization being deleted, and any row whose organization is, is
 *     not found before the inner driver is asked (a per-resource owner
 *     row the delete's revocation leaves cannot reach it); the list scope
 *     drops such candidates and the directory such organizations; and the
 *     cost: while nothing is being deleted, an unbound by-id check reads
 *     the deletion table once per request and no row; while something is,
 *     it reads the target's row too, once per request; a check with
 *     nothing to read reads nothing, an owner-only kind and an undeclared
 *     one included; a deletion table that cannot be read answers
 *     unavailable; an enumeration of organizations drops a deleting one by
 *     its id alone, and a list of organizations by each entry's own id;
 *     while nothing is being deleted the enumeration asks nothing per id;
 *     while something is, it reads at most one batch (16) of rows at a
 *     time; a caller bound to a deleting organization gets no organization
 *     from a directory that answers every organization.
 */
import type { Message } from "@bufbuild/protobuf";
import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";

import type { IdentityAccount } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/api_pb";
import { IdentityAccountSchema } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/api_pb";
import { IdentityAccountProvisioningMode } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/enum_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { ApiResourceVisibility } from "@stigmer/apis/ai/stigmer/commons/apiresource/enum_pb";
import { GrantSchema } from "@stigmer/apis/ai/stigmer/iam/grant/v1/api_pb";
import type { Grant } from "@stigmer/apis/ai/stigmer/iam/grant/v1/api_pb";
import { IamPermission } from "@stigmer/apis/ai/stigmer/iam/v1/enum_pb";

import type { Authorizer, AuthzCheck } from "../../extensions/authorizer.js";
import type { BindingTarget } from "../../extensions/credential-binding.js";
import type { CallerIdentity } from "../../extensions/identity.js";
import { SERVICE_ACCOUNT_CALLER_CLASS } from "../../extensions/identity.js";
import type {
  ListEntryMeta,
  ListReadScope,
} from "../../extensions/list-read-scope.js";
import type { OrganizationDirectory } from "../../extensions/organization-directory.js";
import { ALL_ORGANIZATIONS } from "../../extensions/organization-directory.js";
import type { RowAuthorizationFacts } from "../../extensions/resource-authorization.js";
import type { ResourceRowReader } from "../../extensions/resource-row-reader.js";
import { ResourceNotFoundError } from "../../store/interface.js";
import type { Store } from "../../store/interface.js";
import {
  BOUND_ELSEWHERE_DENY_REASON,
  bindAuthorizer,
  bindListReadScope,
  bindOrganizationDirectory,
  newCredentialBinding,
} from "../credential-binding.js";
import type {
  ComposedCredentialBinding,
  CredentialBindingDeps,
} from "../credential-binding.js";
import { newOrganizationLifecycle } from "../../domain/organization/lifecycle.js";
import { fixtureRow, storedDeclaration } from "./support.js";

/** ALPHA is a child of BETA; GAMMA is another parent, with its own child. */
const ALPHA = "org_alpha";
const BETA = "org_beta";
const GAMMA = "org_gamma";

/** The organization rows the parent rules read. */
const ORGANIZATIONS = [
  row("organization", ALPHA, "", { spec: { parentOrg: BETA } }),
  row("organization", BETA, ""),
  row("organization", GAMMA, ""),
  row("organization", "org_gamma_child", "", { spec: { parentOrg: GAMMA } }),
];

const unbound: CallerIdentity = {
  identityId: "ida_alice",
  callerClass: "user",
  issuer: "",
  rawToken: "stk_x",
};

function boundTo(org: string): CallerIdentity {
  return { ...unbound, boundOrg: org };
}

function row(
  type: string,
  id: string,
  org: string,
  extra: {
    visibility?: ApiResourceVisibility;
    spec?: Record<string, unknown>;
    status?: Record<string, unknown>;
  } = {},
): { kind: ApiResourceKind; id: string; row: Message } {
  const declaration = storedDeclaration(type);
  return {
    kind: declaration.kind,
    id,
    row: fixtureRow(declaration, {
      id,
      org,
      visibility: extra.visibility ?? ApiResourceVisibility.visibility_org,
      createdBy: "ida_bob",
      ...(extra.spec === undefined ? {} : { spec: extra.spec }),
      ...(extra.status === undefined ? {} : { status: extra.status }),
    }),
  };
}

interface Fixture {
  readonly deps: CredentialBindingDeps;
  /** Every store read, as `kind:id`. */
  readonly reads: string[];
  failNext(): void;
}

function fixture(
  rows: ReadonlyArray<{ kind: ApiResourceKind; id: string; row: Message }>,
  ports: {
    grants?: ReadonlyArray<Grant>;
    readers?: ReadonlyMap<
      ApiResourceKind,
      { findById(id: string): Promise<Message | undefined> }
    >;
    accounts?: ReadonlyArray<IdentityAccount>;
  } = {},
): Fixture {
  const byKey = new Map(rows.map((r) => [`${r.kind}:${r.id}`, r.row]));
  const reads: string[] = [];
  let fail = false;
  const getResource = (kind: ApiResourceKind, id: string): Promise<Message> => {
    reads.push(`${kind}:${id}`);
    if (fail) {
      fail = false;
      return Promise.reject(new Error("store unavailable"));
    }
    const found = byKey.get(`${kind}:${id}`);
    return found === undefined
      ? Promise.reject(new ResourceNotFoundError(`${kind}:${id}`))
      : Promise.resolve(found);
  };
  // The fixture rows were built with each kind's own schema, so the
  // generic signature's decode is already done; the cast only drops it.
  const store = { getResource } as unknown as Pick<Store, "getResource">;
  return {
    reads,
    failNext: () => {
      fail = true;
    },
    deps: {
      store,
      grants: {
        findById: (id) =>
          Promise.resolve(ports.grants?.find((p) => p.metadata?.id === id)),
      },
      ...(ports.readers === undefined ? {} : { rowReaders: ports.readers }),
      ...(ports.accounts === undefined
        ? {}
        : {
            identityAccounts: {
              findById: (id: string) =>
                Promise.resolve(ports.accounts?.find((a) => a.metadata?.id === id)),
            },
          }),
    },
  };
}

const VIEW = IamPermission[IamPermission.can_view];
const EDIT = IamPermission[IamPermission.can_edit];
const EXECUTE = IamPermission[IamPermission.can_execute];

describe("an identity account, for a caller bound to one organization", () => {
  const serviceAccountOf = (id: string, org: string) =>
    create(IdentityAccountSchema, {
      metadata: { id, org },
      spec: { idpId: `stgm_sa|${org}|0f`, provisioningMode: IdentityAccountProvisioningMode.service_account },
    });
  const person = create(IdentityAccountSchema, {
    metadata: { id: "ida_ana" },
    spec: { idpId: "auth0|ana", provisioningMode: IdentityAccountProvisioningMode.direct },
  });
  const accounts = [serviceAccountOf("ida_ci_alpha", ALPHA), serviceAccountOf("ida_ci_beta", BETA), person];
  const target = (id: string) => ({ kind: ApiResourceKind.identity_account, id, permission: EDIT });

  it("reaches a service account of its own organization, never another's", async () => {
    const binding = newCredentialBinding(fixture([], { accounts }).deps);
    expect(await binding.verdict(boundTo(ALPHA), target("ida_ci_alpha"))).toBe("inside");
    expect(await binding.verdict(boundTo(ALPHA), target("ida_ci_beta"))).toBe("outside");
  });

  it("reaches a person's account, which belongs to no organization, and leaves a missing one to the driver", async () => {
    const binding = newCredentialBinding(fixture([], { accounts }).deps);
    expect(await binding.verdict(boundTo(ALPHA), target("ida_ana"))).toBe("inside");
    expect(await binding.verdict(boundTo(ALPHA), target("ida_gone"))).toBe("missing");
  });

  it("reads every account as a person's when the composition binds no account port", async () => {
    const binding = newCredentialBinding(fixture([]).deps);
    expect(await binding.verdict(boundTo(ALPHA), target("ida_ci_beta"))).toBe("inside");
  });
});

describe("the rule, for a caller bound to one organization", () => {
  it("answers unbound for a caller that names no organization, and reads nothing", async () => {
    const f = fixture([row("agent", "agt_b", BETA)]);
    const binding = newCredentialBinding(f.deps);
    expect(
      await binding.verdict(unbound, {
        kind: ApiResourceKind.agent,
        id: "agt_b",
        permission: EDIT,
      }),
    ).toBe("unbound");
    expect(
      await binding.verdict(
        { ...unbound, boundOrg: "" },
        { kind: ApiResourceKind.agent, id: "agt_b", permission: EDIT },
      ),
    ).toBe("unbound");
    expect(f.reads).toEqual([]);
  });

  it("decides its own organization by its id with no read, and another by one read of that organization's parent", async () => {
    const f = fixture([...ORGANIZATIONS]);
    const binding = newCredentialBinding(f.deps);
    const caller = boundTo(ALPHA);
    expect(
      await binding.verdict(caller, {
        kind: ApiResourceKind.organization,
        id: ALPHA,
        permission: EDIT,
      }),
    ).toBe("inside");
    expect(f.reads).toEqual([]);
    // BETA is ALPHA's parent, not its child.
    expect(
      await binding.verdict(caller, {
        kind: ApiResourceKind.organization,
        id: BETA,
        permission: VIEW,
      }),
    ).toBe("outside");
    expect(f.reads).toEqual([`${ApiResourceKind.organization}:${BETA}`]);
  });

  it("decides an organization-scoped row and a parent-scoped execution by the row's organization", async () => {
    const f = fixture([
      row("session", "ses_a", ALPHA),
      row("session", "ses_b", BETA),
      row("run", "run_a", ALPHA),
      row("run", "run_b", BETA),
    ]);
    const binding = newCredentialBinding(f.deps);
    const caller = boundTo(ALPHA);
    const verdictOf = (kind: ApiResourceKind, id: string) =>
      binding.verdict(caller, { kind, id, permission: VIEW });
    expect(await verdictOf(ApiResourceKind.session, "ses_a")).toBe("inside");
    expect(await verdictOf(ApiResourceKind.session, "ses_b")).toBe("outside");
    expect(await verdictOf(ApiResourceKind.run, "run_a")).toBe(
      "inside",
    );
    expect(await verdictOf(ApiResourceKind.run, "run_b")).toBe(
      "outside",
    );
  });

  it("passes owner-only and unscoped kinds, which belong to no organization, with no read", async () => {
    const f = fixture([]);
    const binding = newCredentialBinding(f.deps);
    const caller = boundTo(ALPHA);
    for (const kind of [
      ApiResourceKind.identity_account,
      ApiResourceKind.platform,
      ApiResourceKind.plan,
    ]) {
      expect(
        await binding.verdict(caller, { kind, id: "x", permission: EDIT }),
      ).toBe("inside");
    }
    expect(f.reads).toEqual([]);
  });

  it("decides an API key by the organization it is limited to: a bound credential manages only the keys limited where it is", async () => {
    const f = fixture([
      row("api_key", "key_a", "", { spec: { boundOrg: ALPHA } }),
      row("api_key", "key_b", "", { spec: { boundOrg: BETA } }),
      row("api_key", "key_everywhere", ""),
    ]);
    const binding = newCredentialBinding(f.deps);
    const caller = boundTo(ALPHA);
    const verdictOf = (id: string) =>
      binding.verdict(caller, {
        kind: ApiResourceKind.api_key,
        id,
        permission: EDIT,
      });
    expect(await verdictOf("key_a")).toBe("inside");
    expect(await verdictOf("key_b")).toBe("outside");
    const before = f.reads.length;
    expect(await verdictOf("key_everywhere")).toBe("outside");
    expect(
      f.reads.slice(before),
      "an unlimited key costs its own row and no organization read",
    ).toEqual([`${ApiResourceKind.api_key}:key_everywhere`]);
    expect(await verdictOf("key_missing")).toBe("missing");
  });

  it("refuses a kind the contract never declared, never failing the check", async () => {
    const f = fixture([]);
    const binding = newCredentialBinding(f.deps);
    expect(
      await binding.verdict(boundTo(ALPHA), {
        kind: ApiResourceKind.api_resource_kind_unknown,
        id: "x",
        permission: VIEW,
      }),
    ).toBe("outside");
    expect(f.reads).toEqual([]);
  });

  it("answers missing for an id no row has, so the inner driver keeps its not-found", async () => {
    const binding = newCredentialBinding(fixture([]).deps);
    expect(
      await binding.verdict(boundTo(ALPHA), {
        kind: ApiResourceKind.agent,
        id: "agt_gone",
        permission: VIEW,
      }),
    ).toBe("missing");
  });

  it("refuses a kind the model gives no schema, which no check can allow", async () => {
    const binding = newCredentialBinding(fixture([]).deps);
    expect(
      await binding.verdict(boundTo(ALPHA), {
        kind: ApiResourceKind.subscription,
        id: "sub_1",
        permission: VIEW,
      }),
    ).toBe("outside");
  });

  it("admits a blueprint the bound organization's parent shares with its children, for reading and running only", async () => {
    const f = fixture([
      ...ORGANIZATIONS,
      row("agent", "agt_shared", BETA, {
        visibility: ApiResourceVisibility.visibility_child_orgs,
      }),
      row("skill", "skl_org", BETA),
    ]);
    const binding = newCredentialBinding(f.deps);
    const caller = boundTo(ALPHA);
    expect(
      await binding.verdict(caller, {
        kind: ApiResourceKind.agent,
        id: "agt_shared",
        permission: VIEW,
      }),
    ).toBe("admitted");
    expect(
      await binding.verdict(caller, {
        kind: ApiResourceKind.agent,
        id: "agt_shared",
        permission: EXECUTE,
      }),
    ).toBe("admitted");
    expect(
      await binding.verdict(caller, {
        kind: ApiResourceKind.agent,
        id: "agt_shared",
        permission: EDIT,
      }),
    ).toBe("outside");
    expect(
      await binding.verdict(caller, {
        kind: ApiResourceKind.skill,
        id: "skl_org",
        permission: VIEW,
      }),
    ).toBe("outside");
  });

  it("refuses what another parent shares with its children, and everything shared to a credential whose organization has no parent", async () => {
    const f = fixture([
      ...ORGANIZATIONS,
      row("agent", "agt_gamma_shared", GAMMA, {
        visibility: ApiResourceVisibility.visibility_child_orgs,
      }),
      row("agent", "agt_beta_shared", BETA, {
        visibility: ApiResourceVisibility.visibility_child_orgs,
      }),
      row("agent", "agt_orgless_shared", "", {
        visibility: ApiResourceVisibility.visibility_child_orgs,
      }),
    ]);
    const binding = newCredentialBinding(f.deps);
    expect(
      await binding.verdict(boundTo(ALPHA), {
        kind: ApiResourceKind.agent,
        id: "agt_gamma_shared",
        permission: VIEW,
      }),
    ).toBe("outside");
    // GAMMA's parent is "", and a row that names no organization is no
    // parent's share: "no parent" never matches "no organization".
    expect(
      await binding.verdict(boundTo(GAMMA), {
        kind: ApiResourceKind.agent,
        id: "agt_orgless_shared",
        permission: VIEW,
      }),
    ).toBe("outside");
    expect(
      await binding.keepsEntry(
        boundTo(GAMMA),
        ApiResourceKind.agent,
        entry("agt_orgless_shared", "", ApiResourceVisibility.visibility_child_orgs),
      ),
    ).toBe(false);
    // GAMMA has no parent, so BETA's shared agent is not GAMMA's to reach.
    expect(
      await binding.verdict(boundTo(GAMMA), {
        kind: ApiResourceKind.agent,
        id: "agt_beta_shared",
        permission: EXECUTE,
      }),
    ).toBe("outside");
  });

  it("lets a credential bound to a parent reach its children and their rows as its account's role allows, never a sibling's, a parent's or another parent's child's", async () => {
    const f = fixture(
      [
        ...ORGANIZATIONS,
        row("organization", "org_delta", "", { spec: { parentOrg: BETA } }),
        row("session", "ses_child", ALPHA),
        row("agent", "agt_child", ALPHA),
        row("agent", "agt_sibling", "org_delta"),
        row("agent", "agt_gamma_child", "org_gamma_child"),
      ],
      {
        accounts: [
          create(IdentityAccountSchema, {
            metadata: { id: "ida_ci_child", org: ALPHA },
            spec: {
              idpId: `stgm_sa|${ALPHA}|0f`,
              provisioningMode: IdentityAccountProvisioningMode.service_account,
            },
          }),
        ],
      },
    );
    const binding = newCredentialBinding(f.deps);
    const parentBound = boundTo(BETA);
    const on = (caller: CallerIdentity, kind: ApiResourceKind, id: string, permission: IamPermission) =>
      binding.verdict(caller, { kind, id, permission: IamPermission[permission] });
    // The child itself, for any permission: the inner driver decides.
    for (const permission of [
      IamPermission.can_view,
      IamPermission.can_edit,
      IamPermission.can_manage_billing,
      IamPermission.can_create_agent,
      IamPermission.can_create_session,
      IamPermission.can_mint_user_tokens,
    ]) {
      expect(
        await on(parentBound, ApiResourceKind.organization, ALPHA, permission),
        IamPermission[permission],
      ).toBe("inside");
    }
    // The child's rows and service account.
    expect(await on(parentBound, ApiResourceKind.session, "ses_child", IamPermission.can_view)).toBe("inside");
    expect(await on(parentBound, ApiResourceKind.agent, "agt_child", IamPermission.can_edit)).toBe("inside");
    expect(await on(parentBound, ApiResourceKind.identity_account, "ida_ci_child", IamPermission.can_edit)).toBe("inside");
    // Another parent's child and its rows, and an organization that does not exist.
    expect(await on(parentBound, ApiResourceKind.organization, "org_gamma_child", IamPermission.can_view)).toBe("outside");
    expect(await on(parentBound, ApiResourceKind.agent, "agt_gamma_child", IamPermission.can_view)).toBe("outside");
    expect(await on(parentBound, ApiResourceKind.organization, "org_gone", IamPermission.can_edit)).toBe("missing");
    // A credential bound to a child reaches neither its parent nor a sibling.
    const childBound = boundTo(ALPHA);
    expect(await on(childBound, ApiResourceKind.organization, BETA, IamPermission.can_view)).toBe("outside");
    expect(await on(childBound, ApiResourceKind.organization, "org_delta", IamPermission.can_view)).toBe("outside");
    expect(await on(childBound, ApiResourceKind.agent, "agt_sibling", IamPermission.can_view)).toBe("outside");
  });

  it("lets a service account's key reach its organization's children, and holds every class but an account's own to its organization", async () => {
    const f = fixture([...ORGANIZATIONS]);
    const binding = newCredentialBinding(f.deps);
    const asClass = (callerClass: string): CallerIdentity => ({
      ...boundTo(BETA),
      callerClass,
    });
    expect(await binding.admitsOrganization(asClass(SERVICE_ACCOUNT_CALLER_CLASS), ALPHA)).toBe(true);
    // A composition's own lane credentials (a sandbox's, a schedule's) and
    // classes nobody stamps stay their bound organization.
    for (const callerClass of ["sandbox", "connect_sandbox", "schedule", "machine"]) {
      expect(await binding.admitsOrganization(asClass(callerClass), ALPHA), callerClass).toBe(false);
      expect(await binding.admitsOrganization(asClass(callerClass), BETA), callerClass).toBe(true);
    }
  });

  it("holds a run's credential to its run's organization: bound to a parent, it reaches no child", async () => {
    const f = fixture([...ORGANIZATIONS, row("agent", "agt_child", ALPHA)]);
    const binding = newCredentialBinding(f.deps);
    const runInParent: CallerIdentity = { ...boundTo(BETA), callerClass: "runner" };
    expect(
      await binding.verdict(runInParent, {
        kind: ApiResourceKind.agent,
        id: "agt_child",
        permission: EXECUTE,
      }),
    ).toBe("outside");
    expect(
      await binding.verdict(runInParent, {
        kind: ApiResourceKind.organization,
        id: ALPHA,
        permission: VIEW,
      }),
    ).toBe("outside");
    expect(await binding.admitsOrganization(runInParent, ALPHA)).toBe(false);
    expect(await binding.admitsOrganization(runInParent, BETA)).toBe(true);
  });

  it("admits the bound organization with no read and a child with one, never a parent or another parent's child", async () => {
    const f = fixture([...ORGANIZATIONS]);
    const binding = newCredentialBinding(f.deps);
    const caller = boundTo(BETA);
    expect(await binding.admitsOrganization(caller, BETA)).toBe(true);
    expect(f.reads).toEqual([]);
    expect(await binding.admitsOrganization(caller, ALPHA)).toBe(true);
    expect(await binding.admitsOrganization(caller, ALPHA)).toBe(true);
    expect(f.reads).toEqual([`${ApiResourceKind.organization}:${ALPHA}`]);
    expect(await binding.admitsOrganization(caller, "org_gamma_child")).toBe(false);
    expect(await binding.admitsOrganization(caller, "")).toBe(false);
    expect(await binding.admitsOrganization(boundTo(ALPHA), BETA)).toBe(false);
    expect(await binding.admitsOrganization(unbound, "org_gamma_child")).toBe(true);
  });

  it("keeps a child's organization and rows in a parent-bound caller's lists", async () => {
    const binding = newCredentialBinding(fixture([...ORGANIZATIONS]).deps);
    const caller = boundTo(BETA);
    const entry = (id: string, org: string) => ({
      id,
      org,
      createdBy: "ida_bob",
      visibility: ApiResourceVisibility.visibility_org,
      parentLinks: [],
    });
    expect(await binding.keepsEntry(caller, ApiResourceKind.organization, entry(ALPHA, ""))).toBe(true);
    expect(await binding.keepsEntry(caller, ApiResourceKind.organization, entry("org_gamma_child", ""))).toBe(false);
    expect(await binding.keepsEntry(caller, ApiResourceKind.agent, entry("agt_child", ALPHA))).toBe(true);
    expect(await binding.keepsEntry(caller, ApiResourceKind.agent, entry("agt_gamma", "org_gamma_child"))).toBe(false);
  });

  it("admits viewing a plugin the parent shares with its children, which is how its servers' tools are listed, never editing it", async () => {
    const f = fixture([
      ...ORGANIZATIONS,
      row("plugin", "plg_shared", BETA, {
        visibility: ApiResourceVisibility.visibility_child_orgs,
      }),
    ]);
    const binding = newCredentialBinding(f.deps);
    const verdictOf = (permission: string) =>
      binding.verdict(boundTo(ALPHA), {
        kind: ApiResourceKind.plugin,
        id: "plg_shared",
        permission,
      });
    expect(await verdictOf(VIEW)).toBe("admitted");
    expect(await verdictOf(EDIT)).toBe("outside");
    // No permission is admitted outside beyond reading and running:
    // can_connect is no exception.
    expect(await verdictOf("can_connect")).toBe("outside");
  });

  it("keeps list candidates by their facts: every one for an unbound caller, the organization by id, and kinds no organization owns", async () => {
    const binding = newCredentialBinding(fixture([]).deps);
    const candidate = entry("x", BETA);
    expect(
      await binding.keepsEntry(unbound, ApiResourceKind.agent, candidate),
    ).toBe(true);
    expect(
      await binding.keepsEntry(
        boundTo(ALPHA),
        ApiResourceKind.organization,
        entry(ALPHA, ""),
      ),
    ).toBe(true);
    expect(
      await binding.keepsEntry(
        boundTo(ALPHA),
        ApiResourceKind.organization,
        entry(BETA, ""),
      ),
    ).toBe(false);
    expect(
      await binding.keepsEntry(
        boundTo(ALPHA),
        ApiResourceKind.api_key,
        candidate,
      ),
    ).toBe(true);
    expect(
      await binding.keepsEntry(boundTo(ALPHA), ApiResourceKind.agent, candidate),
    ).toBe(false);
  });

  it("reads a target once per caller object, and asks again after a failed read", async () => {
    const f = fixture([row("session", "ses_a", ALPHA)]);
    const binding = newCredentialBinding(f.deps);
    const caller = boundTo(ALPHA);
    const target = {
      kind: ApiResourceKind.session,
      id: "ses_a",
      permission: VIEW,
    };
    f.failNext();
    await expect(binding.verdict(caller, target)).rejects.toThrow(
      "store unavailable",
    );
    expect(await binding.verdict(caller, target)).toBe("inside");
    expect(await binding.verdict(caller, target)).toBe("inside");
    expect(f.reads).toHaveLength(2);
    await binding.verdict(boundTo(ALPHA), target);
    expect(f.reads).toHaveLength(3);
  });

  it("reads the substitutable grant port and a unit's reader, never the store, for their kinds", async () => {
    const team = row("team", "tm_b", BETA);
    const f = fixture([], {
      grants: [
        create(GrantSchema, { metadata: { id: "pol_a", org: ALPHA } }),
      ],
      readers: new Map([
        [
          ApiResourceKind.team,
          {
            findById: (id: string) =>
              Promise.resolve(id === "tm_b" ? team.row : undefined),
          },
        ],
      ]),
    });
    const binding = newCredentialBinding(f.deps);
    const caller = boundTo(ALPHA);
    expect(
      await binding.verdict(caller, {
        kind: ApiResourceKind.grant,
        id: "pol_a",
        permission: EDIT,
      }),
    ).toBe("inside");
    expect(
      await binding.verdict(caller, {
        kind: ApiResourceKind.team,
        id: "tm_b",
        permission: VIEW,
      }),
    ).toBe("outside");
    // The store is read for the team's organization (is it a child of the
    // bound one?), never for the grant or the team.
    expect(f.reads).toEqual([`${ApiResourceKind.organization}:${BETA}`]);
  });
});

function recordingAuthorizer(): Authorizer & { checks: AuthzCheck[] } {
  const checks: AuthzCheck[] = [];
  return {
    checks,
    authorize(_caller, check) {
      checks.push(check);
      return Promise.resolve({ kind: "allow" });
    },
  };
}

/**
 * The binding, counting how often the list scope asks it per candidate
 * (`keepsEntry`) and per id (`deleting`): the decorators' fast paths change
 * no answer and no read, only how much of this work runs.
 */
function countingBinding(binding: ComposedCredentialBinding): ComposedCredentialBinding & {
  calls: { keepsEntry: number; deleting: number };
} {
  const calls = { keepsEntry: 0, deleting: 0 };
  return {
    ...binding,
    calls,
    keepsEntry(caller: CallerIdentity, kind: ApiResourceKind, candidate: RowAuthorizationFacts) {
      calls.keepsEntry += 1;
      return binding.keepsEntry(caller, kind, candidate);
    },
    deleting(caller: CallerIdentity, target: BindingTarget) {
      calls.deleting += 1;
      return binding.deleting(caller, target);
    },
  };
}

/**
 * A unit's row reader that records the most reads in flight at once. Each
 * read answers on a later timer turn, so every read a batch starts is in
 * flight before the first one ends.
 */
function peakReader(
  rows: ReadonlyArray<{ id: string; row: Message }>,
): ResourceRowReader & { peak(): number } {
  const byId = new Map(rows.map((r) => [r.id, r.row]));
  let inFlight = 0;
  let peak = 0;
  return {
    peak: () => peak,
    findById(id) {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      return new Promise((resolve) => {
        setTimeout(() => {
          inFlight -= 1;
          resolve(byId.get(id));
        }, 0);
      });
    },
  };
}

describe("bindAuthorizer", () => {
  const f = fixture([
    row("session", "ses_a", ALPHA),
    row("session", "ses_b", BETA),
  ]);
  const check = (id: string): AuthzCheck => ({
    permission: IamPermission.can_view,
    resourceKind: ApiResourceKind.session,
    resourceId: id,
  });

  it("hands an unbound caller to the inner driver with no read", async () => {
    const inner = recordingAuthorizer();
    const bound = bindAuthorizer(inner, newCredentialBinding(f.deps));
    const before = f.reads.length;
    expect(await bound.authorize(unbound, check("ses_b"))).toEqual({
      kind: "allow",
    });
    expect(inner.checks).toHaveLength(1);
    expect(f.reads).toHaveLength(before);
  });

  it("denies a bound caller outside its organization before the inner driver is asked", async () => {
    const inner = recordingAuthorizer();
    const bound = bindAuthorizer(inner, newCredentialBinding(f.deps));
    expect(await bound.authorize(boundTo(ALPHA), check("ses_b"))).toEqual({
      kind: "deny",
      reason: BOUND_ELSEWHERE_DENY_REASON,
    });
    expect(inner.checks).toEqual([]);
    expect(await bound.authorize(boundTo(ALPHA), check("ses_a"))).toEqual({
      kind: "allow",
    });
    expect(inner.checks).toHaveLength(1);
  });

  it("hands a missing target to the inner driver", async () => {
    const inner: Authorizer = {
      authorize: () => Promise.resolve({ kind: "not-found" }),
    };
    const bound = bindAuthorizer(inner, newCredentialBinding(f.deps));
    expect(await bound.authorize(boundTo(ALPHA), check("ses_gone"))).toEqual({
      kind: "not-found",
    });
  });

  it("answers unavailable when the target's row cannot be read", async () => {
    const failing = fixture([row("session", "ses_a", ALPHA)]);
    const bound = bindAuthorizer(
      recordingAuthorizer(),
      newCredentialBinding(failing.deps),
    );
    failing.failNext();
    const decision = await bound.authorize(boundTo(ALPHA), check("ses_a"));
    expect(decision.kind).toBe("unavailable");
  });
});

function entry(
  id: string,
  org: string,
  visibility = ApiResourceVisibility.visibility_org,
): ListEntryMeta {
  return { id, org, visibility, createdBy: "", parentLinks: [], labels: {} };
}

describe("bindListReadScope", () => {
  function recordingScope(): ListReadScope & {
    offered: string[][];
    received: ReadonlyArray<ListEntryMeta>[];
  } {
    const offered: string[][] = [];
    const received: ReadonlyArray<ListEntryMeta>[] = [];
    return {
      offered,
      received,
      authorizedResourceIds: () =>
        Promise.resolve(
          new Set(["agt_a", "agt_b", "agt_shared", "agt_gamma_shared"]),
        ),
      restrictListEntries(_caller, _kind, entries) {
        offered.push(entries.map((e) => e.id));
        received.push(entries);
        return Promise.resolve(new Set(entries.map((e) => e.id)));
      },
    };
  }
  const f = fixture([
    ...ORGANIZATIONS,
    row("agent", "agt_a", ALPHA),
    row("agent", "agt_b", BETA),
    row("agent", "agt_shared", BETA, {
      visibility: ApiResourceVisibility.visibility_child_orgs,
    }),
    row("agent", "agt_gamma_shared", GAMMA, {
      visibility: ApiResourceVisibility.visibility_child_orgs,
    }),
  ]);

  it("offers an unbound caller's candidates whole", async () => {
    const inner = recordingScope();
    const scope = bindListReadScope(inner, newCredentialBinding(f.deps));
    await scope.restrictListEntries(unbound, ApiResourceKind.agent, [
      entry("agt_a", ALPHA),
      entry("agt_b", BETA),
    ]);
    expect(inner.offered).toEqual([["agt_a", "agt_b"]]);
  });

  it("asks an unbound caller's binding nothing per candidate while nothing is being deleted, and hands the inner scope the caller's own list", async () => {
    const inner = recordingScope();
    const binding = countingBinding(newCredentialBinding(f.deps));
    const scope = bindListReadScope(inner, binding);
    const candidates = [entry("agt_a", ALPHA), entry("agt_b", BETA)];
    await scope.restrictListEntries(unbound, ApiResourceKind.agent, candidates);
    expect(inner.received[0], "no filtered copy when nothing is deleting").toBe(candidates);
    expect(
      (await scope.authorizedResourceIds(unbound, ApiResourceKind.agent)).size,
    ).toBe(4);
    expect(binding.calls).toEqual({ keepsEntry: 0, deleting: 0 });
  });

  it("drops a bound caller's candidates outside its organizations, keeping its parent's shared blueprints for the inner scope, with one read of each organization the candidates name", async () => {
    const inner = recordingScope();
    const scope = bindListReadScope(inner, newCredentialBinding(f.deps));
    const before = f.reads.length;
    const kept = await scope.restrictListEntries(
      boundTo(ALPHA),
      ApiResourceKind.agent,
      [
        entry("agt_a", ALPHA),
        entry("agt_b", BETA),
        entry("agt_shared", BETA, ApiResourceVisibility.visibility_child_orgs),
        entry(
          "agt_gamma_shared",
          GAMMA,
          ApiResourceVisibility.visibility_child_orgs,
        ),
      ],
    );
    expect([...kept]).toEqual(["agt_a", "agt_shared"]);
    expect(f.reads.slice(before).sort()).toEqual(
      [ALPHA, BETA, GAMMA].map((org) => `${ApiResourceKind.organization}:${org}`).sort(),
    );
  });

  it("narrows an enumeration larger than one read batch, keeping every id inside", async () => {
    const rows = Array.from({ length: 40 }, (_, i) =>
      row("session", `ses_${i}`, i % 2 === 0 ? ALPHA : BETA),
    );
    const binding = newCredentialBinding(fixture(rows).deps);
    const kept = await binding.narrowIds(
      boundTo(ALPHA),
      ApiResourceKind.session,
      new Set(rows.map((r) => r.id)),
      VIEW,
    );
    expect([...kept].sort()).toEqual(
      rows
        .filter((_, i) => i % 2 === 0)
        .map((r) => r.id)
        .sort(),
    );
  });

  it("reads an enumeration's rows one batch of 16 at a time, never all at once", async () => {
    const rows = Array.from({ length: 40 }, (_, i) =>
      row("session", `ses_${i}`, i % 2 === 0 ? ALPHA : BETA),
    );
    const reader = peakReader(rows);
    const binding = newCredentialBinding(
      fixture([...ORGANIZATIONS], {
        readers: new Map([[ApiResourceKind.session, reader]]),
      }).deps,
    );
    const kept = await binding.narrowIds(
      boundTo(ALPHA),
      ApiResourceKind.session,
      new Set(rows.map((r) => r.id)),
      VIEW,
    );
    expect(kept.size).toBe(20);
    expect(reader.peak()).toBeLessThanOrEqual(16);
  });

  it("narrows the enumeration by each id's row", async () => {
    const scope = bindListReadScope(
      recordingScope(),
      newCredentialBinding(f.deps),
    );
    expect([
      ...(await scope.authorizedResourceIds(
        boundTo(ALPHA),
        ApiResourceKind.agent,
      )),
    ]).toEqual(["agt_a", "agt_shared"]);
    expect(
      (await scope.authorizedResourceIds(unbound, ApiResourceKind.agent)).size,
    ).toBe(4);
  });
});

describe("bindOrganizationDirectory", () => {
  function directory(
    ids: ReadonlyArray<string> | typeof ALL_ORGANIZATIONS,
  ): OrganizationDirectory {
    return {
      listMyOrganizationIds: () => Promise.resolve(ids),
    };
  }

  it("answers an unbound caller with the inner list", async () => {
    const bound = bindOrganizationDirectory(directory([ALPHA, BETA]));
    expect(await bound.listMyOrganizationIds(unbound)).toEqual([ALPHA, BETA]);
  });

  it("answers a bound caller with its own organization alone, when the inner directory holds it", async () => {
    expect(
      await bindOrganizationDirectory(
        directory([ALPHA, BETA]),
      ).listMyOrganizationIds(boundTo(ALPHA)),
    ).toEqual([ALPHA]);
    expect(
      await bindOrganizationDirectory(directory([BETA])).listMyOrganizationIds(
        boundTo(ALPHA),
      ),
    ).toEqual([]);
    expect(
      await bindOrganizationDirectory(
        directory(ALL_ORGANIZATIONS),
      ).listMyOrganizationIds(boundTo(ALPHA)),
    ).toEqual([ALPHA]);
  });
});

describe("the deleting rule's decision seat", () => {
  const DELETING = BETA;
  function lifecycle(reads: string[], deleting: ReadonlyArray<string> = [DELETING]) {
    return newOrganizationLifecycle({
      async isDeleting(org) {
        reads.push(`deleting:${org}`);
        return deleting.includes(org);
      },
      async list() {
        reads.push("deleting:*");
        return deleting.map((org) => (
          {
            org,
            phase: "accepted" as const,
            markedAt: "",
            acceptedAt: "",
            heartbeatAt: "",
            stage: "",
            lastError: "",
          }));
      },
    });
  }
  const sessionCheck = (id: string): AuthzCheck => ({
    permission: IamPermission.can_view,
    resourceKind: ApiResourceKind.session,
    resourceId: id,
  });

  it("answers not-found for a deleting organization's row, to an unbound caller the inner driver would allow", async () => {
    const f = fixture([row("session", "ses_b", BETA), row("session", "ses_a", ALPHA)]);
    const deletionReads: string[] = [];
    const inner = recordingAuthorizer();
    const bound = bindAuthorizer(
      inner,
      newCredentialBinding({ ...f.deps, lifecycle: lifecycle(deletionReads) }),
    );
    expect(await bound.authorize(unbound, sessionCheck("ses_b"))).toEqual({
      kind: "not-found",
    });
    expect(
      await bound.authorize(unbound, {
        permission: IamPermission.can_view,
        resourceKind: ApiResourceKind.organization,
        resourceId: DELETING,
      }),
    ).toEqual({ kind: "not-found" });
    expect(inner.checks, "the inner driver is never asked").toEqual([]);
    expect(await bound.authorize(unbound, sessionCheck("ses_a"))).toEqual({
      kind: "allow",
    });
  });

  it("costs an unbound by-id check one deletion read and no row per request while nothing is being deleted", async () => {
    const f = fixture([row("session", "ses_a", ALPHA)]);
    const deletionReads: string[] = [];
    const bound = bindAuthorizer(
      recordingAuthorizer(),
      newCredentialBinding({ ...f.deps, lifecycle: lifecycle(deletionReads, []) }),
    );
    const caller = { ...unbound };
    expect((await bound.authorize(caller, sessionCheck("ses_a"))).kind).toBe("allow");
    await bound.authorize(caller, sessionCheck("ses_a"));
    expect(f.reads).toEqual([]);
    expect(deletionReads).toEqual(["deleting:*"]);
  });

  it("costs an unbound by-id check one row read and one deletion read per request while something is, and nothing without a target", async () => {
    const f = fixture([row("session", "ses_a", ALPHA)]);
    const deletionReads: string[] = [];
    const bound = bindAuthorizer(
      recordingAuthorizer(),
      newCredentialBinding({ ...f.deps, lifecycle: lifecycle(deletionReads) }),
    );
    const caller = { ...unbound };
    await bound.authorize(caller, sessionCheck("ses_a"));
    await bound.authorize(caller, sessionCheck("ses_a"));
    expect(f.reads).toEqual([`${ApiResourceKind.session}:ses_a`]);
    expect(deletionReads).toEqual(["deleting:*"]);
    await bound.authorize(caller, {
      permission: IamPermission.can_view,
      resourceKind: ApiResourceKind.session,
      resourceId: "",
    });
    expect(f.reads).toHaveLength(1);
    expect(deletionReads).toHaveLength(1);
  });

  it("passes, while something is being deleted, a kind no organization owns with no read, and a missing row to the inner driver", async () => {
    const f = fixture([]);
    const deletionReads: string[] = [];
    const inner = recordingAuthorizer();
    const bound = bindAuthorizer(
      inner,
      newCredentialBinding({ ...f.deps, lifecycle: lifecycle(deletionReads) }),
    );
    expect(
      (
        await bound.authorize(unbound, {
          permission: IamPermission.can_view,
          resourceKind: ApiResourceKind.platform,
          resourceId: "x",
        })
      ).kind,
    ).toBe("allow");
    // An owner-only kind has a schema, so a read of it would reach the
    // store; an undeclared kind has no scope to ask about at all.
    for (const resourceKind of [
      ApiResourceKind.identity_account,
      ApiResourceKind.api_resource_kind_unknown,
    ]) {
      expect(
        (
          await bound.authorize(unbound, {
            permission: IamPermission.can_view,
            resourceKind,
            resourceId: "x",
          })
        ).kind,
        ApiResourceKind[resourceKind],
      ).toBe("allow");
    }
    expect(f.reads, "no row read for a kind no organization owns").toEqual([]);
    expect((await bound.authorize(unbound, sessionCheck("ses_gone"))).kind).toBe("allow");
    expect(f.reads).toEqual([`${ApiResourceKind.session}:ses_gone`]);
    expect(inner.checks, "the inner driver answers every one").toHaveLength(4);
  });

  it("drops a deleting organization's candidates from lists and the organization from the directory", async () => {
    const f = fixture([
      row("agent", "agt_a", ALPHA),
      row("agent", "agt_b", BETA),
    ]);
    const reads: string[] = [];
    const binding = newCredentialBinding({ ...f.deps, lifecycle: lifecycle(reads) });
    const offered: string[][] = [];
    const scope = bindListReadScope(
      {
        authorizedResourceIds: () => Promise.resolve(new Set(["agt_a", "agt_b"])),
        restrictListEntries(_caller, _kind, entries) {
          offered.push(entries.map((e) => e.id));
          return Promise.resolve(new Set(entries.map((e) => e.id)));
        },
      },
      binding,
      lifecycle(reads),
    );
    await scope.restrictListEntries(unbound, ApiResourceKind.agent, [
      entry("agt_a", ALPHA),
      entry("agt_b", BETA),
    ]);
    expect(offered).toEqual([["agt_a"]]);
    // An organization's entry names no organization: it is dropped by its own id.
    await scope.restrictListEntries(unbound, ApiResourceKind.organization, [
      entry(ALPHA, ""),
      entry(BETA, ""),
    ]);
    expect(offered[1]).toEqual([ALPHA]);
    expect([
      ...(await scope.authorizedResourceIds(unbound, ApiResourceKind.agent)),
    ]).toEqual(["agt_a"]);
    const directory = bindOrganizationDirectory(
      {
        listMyOrganizationIds: () => Promise.resolve([ALPHA, BETA]),
      },
      lifecycle(reads),
    );
    expect(await directory.listMyOrganizationIds(unbound)).toEqual([ALPHA]);
    expect(await directory.listMyOrganizationIds(boundTo(BETA))).toEqual([]);
    const everyOrganization = bindOrganizationDirectory(
      { listMyOrganizationIds: () => Promise.resolve(ALL_ORGANIZATIONS) },
      lifecycle(reads),
    );
    expect(await everyOrganization.listMyOrganizationIds(boundTo(BETA))).toEqual([]);
    expect(await everyOrganization.listMyOrganizationIds(boundTo(ALPHA))).toEqual([ALPHA]);
  });

  it("reads the rows of a deleting enumeration one batch of 16 at a time, never all at once", async () => {
    const rows = Array.from({ length: 40 }, (_, i) =>
      row("session", `ses_${i}`, i % 2 === 0 ? ALPHA : BETA),
    );
    const reader = peakReader(rows);
    const f = fixture([], { readers: new Map([[ApiResourceKind.session, reader]]) });
    const reads: string[] = [];
    // The composition hands the binding and the scope one lifecycle.
    const shared = lifecycle(reads);
    const scope = bindListReadScope(
      {
        authorizedResourceIds: () => Promise.resolve(new Set(rows.map((r) => r.id))),
        restrictListEntries: () => Promise.resolve(new Set<string>()),
      },
      newCredentialBinding({ ...f.deps, lifecycle: shared }),
      shared,
    );
    const live = await scope.authorizedResourceIds(unbound, ApiResourceKind.session);
    expect(live.size).toBe(20);
    expect(reader.peak()).toBeLessThanOrEqual(16);
  });

  it("answers unavailable when the deletion table cannot be read, never a pass", async () => {
    const f = fixture([row("session", "ses_a", ALPHA)]);
    const failing = newOrganizationLifecycle({
      isDeleting: () => Promise.reject(new Error("store down")),
      list: () => Promise.reject(new Error("store down")),
    });
    const inner = recordingAuthorizer();
    const bound = bindAuthorizer(
      inner,
      newCredentialBinding({ ...f.deps, lifecycle: failing }),
    );
    expect((await bound.authorize(unbound, sessionCheck("ses_a"))).kind).toBe(
      "unavailable",
    );
    expect(inner.checks).toEqual([]);
  });

  it("drops a deleting organization from an enumeration of organizations without reading its row", async () => {
    const f = fixture([]);
    const reads: string[] = [];
    const binding = countingBinding(
      newCredentialBinding({ ...f.deps, lifecycle: lifecycle(reads) }),
    );
    const scope = bindListReadScope(
      {
        authorizedResourceIds: () => Promise.resolve(new Set([ALPHA, BETA])),
        restrictListEntries: () => Promise.resolve(new Set<string>()),
      },
      binding,
      lifecycle(reads),
    );
    expect([
      ...(await scope.authorizedResourceIds(unbound, ApiResourceKind.organization)),
    ]).toEqual([ALPHA]);
    expect(f.reads).toEqual([]);
    expect(binding.calls.deleting, "an organization is dropped by its id, never asked per id").toBe(0);
  });
});

