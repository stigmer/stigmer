/**
 * Pins the open-source membership rules (membership.ts) over a seeded
 * generic store, a fake account port and the real grant path:
 *
 *   onAccountCreated(account, caller), per organization the account holds
 *   no row on:
 *   - `owner` when the account's subject (its idp_id) or its id is the
 *     organization's own creator;
 *   - `admin` when it created any BLUEPRINT in that organization (and only
 *     a blueprint: a session's creator stays a member — personal things
 *     stay with their creator by created_by, with no role);
 *   - `admin` when the organization has ZERO role rows and no PERSON other
 *     than this account created the organization or any blueprint in it
 *     (the founder's stamp counts) — the
 *     fresh-install and the trusted-local-turned-OIDC first caller. "Zero
 *     rows", never "no admin now": revoking every admin of a bootstrapped
 *     organization must not hand it to the next stranger;
 *   - `admin` when the account's email is STIGMER_OPERATOR_EMAIL (and that
 *     email is configured — an empty one matches nobody);
 *   - `member` otherwise, in the open-source edition; above it nothing,
 *     at first sign-in and in the server-organization pass alike, while
 *     arms 1 to 4 still answer;
 *   - nothing on an organization being deleted (its delete revoked every
 *     row, which is the state arms 4 and 5 grant on);
 *   - nothing for a non-`user` caller class; nothing on an organization
 *     the account already holds a row on (idempotent by construction), so
 *     a run that faulted midway converges on the next. Only a row on the
 *     ORGANIZATION counts: a row on another kind that shares the
 *     organization's id is no row on it;
 *   - with no organization yet, the hook reads no grant row, so a grant
 *     store fault cannot fail a first sign-in on an empty server;
 *   - an account handed in with no id is refused before the rules read
 *     anything, whatever the store holds, and no row is written;
 *   - nothing, in the server-organization pass, for a federated account,
 *     whose subject and email its federation issuer chose: one asserting
 *     the operator's email earns no role there;
 *   - `isPersonAccount` is an allow-list: a `direct` row that is not a
 *     machine account, and nothing else (machine, app user, federated,
 *     service account, a row that records no mode), so a mode added later
 *     is not a person until the rule says so.
 *
 *   On the server's organization, the service account the server made for
 *   its shared runner (recorded under SERVER_RUNNER_ACCOUNT_KEY) is nobody
 *   to the zero-rows arm, so the first person still owns it; a service
 *   account a person made still counts.
 *
 *   ensureOperatorOwnership(operator): `owner` on every organization that
 *   has NO owner row (a boot-time write never overrides a recorded
 *   human grant); a second boot writes nothing; the row's audit actor is
 *   the operator's account — id, email and display name — like every
 *   other trusted-local write. An operator with no id is refused, in the
 *   membership rules' own words, before any owner row is written.
 *
 *   ensureRolesOnServerOrganization(): the pass over the organization a
 *   one-organization server made on a store that already held people. It
 *   waits while the server holds none; owed, the SAME arms run once per
 *   person account on that organization only, in creation order — the
 *   order their sign-ins ran in — then a marker in the store's bootstrap
 *   state so it never runs again; a second call writes nothing; a
 *   federated or machine account gets nothing; a fault propagates with the
 *   pass still owed so the next boot converges; a store that already held
 *   its organization owes nothing. `roleFor` is the arms as one pure
 *   function, pinned as a table.
 *
 * The creator stamps the rules read are `status.audit.spec_audit.created_by
 * .id`, which for a write made before the caller's account existed is the
 * raw issuer subject and for a provisioned caller is the account id, so
 * both spellings are seeded and both must match. A stamp is a PERSON when
 * it is non-empty and not the unconfigured laptop's "system" placeholder;
 * the rules classify stamps by shape and consult no account store.
 *
 * The rules read grant rows through the GrantStore PORT (`grants`,
 * the same instance the grant path writes through), never around it.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { create } from "@bufbuild/protobuf";
import { TimestampSchema } from "@bufbuild/protobuf/wkt";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { SessionSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/api_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { ApiResourceReferenceSchema } from "@stigmer/apis/ai/stigmer/commons/apiresource/io_pb";
import type { IdentityAccount } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/api_pb";
import { IdentityAccountSchema } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/api_pb";
import { IdentityAccountProvisioningMode } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/enum_pb";
import { IamRole } from "@stigmer/apis/ai/stigmer/iam/v1/enum_pb";
import { ServerEdition } from "@stigmer/apis/ai/stigmer/platform/v1/server_info_pb";
import { OrganizationSchema } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/api_pb";

import type { CallerIdentity } from "../../../extensions/identity.js";
import { tempStore } from "../../../store/sqlite/__tests__/support.js";
import type { Store } from "../../../store/interface.js";
import { SERVER_RUNNER_ACCOUNT_KEY, accountIdFor } from "../../identityaccount/constants.js";
import { SINGLE_ORG_KEY } from "../../organization/limit.js";
import {
  BLUEPRINT_KINDS,
  SERVER_ORGANIZATION_ROLES_KEY,
  SERVER_ORGANIZATION_ROLES_OWED,
} from "../constants.js";
import { newGrantPath } from "../grant-path.js";
import { organizationRole } from "../specs.js";
import type { GrantPath } from "../grant-path.js";
import {
  CREATOR_SCAN_SCHEMAS,
  isPersonAccount,
  newMembershipRules,
  roleFor,
} from "../membership.js";
import type { MembershipRules, ScannedResource } from "../membership.js";
import type { GrantStore } from "../store.js";
import { NO_STORED_RESOURCES, fakeGrantStore, triple } from "./support.js";
import type { FakeGrantStore } from "./support.js";

const OPERATOR_EMAIL = "operator@example.com";
/** No trusted-local operator account in the store. */
const NO_LAPTOP_OPERATOR: ReadonlySet<string> = new Set();
const silentLogger = { debug() {}, info() {}, warn() {}, error() {} };

function userCaller(identityId: string, email?: string): CallerIdentity {
  return {
    identityId,
    callerClass: "user",
    issuer: "https://issuer.example.com",
    rawToken: "",
    email,
  };
}

function account(sub: string, email: string): IdentityAccount {
  return create(IdentityAccountSchema, {
    apiVersion: "iam.stigmer.ai/v1",
    kind: "IdentityAccount",
    metadata: { id: accountIdFor(sub), name: email },
    spec: {
      idpId: sub,
      email,
      provisioningMode: IdentityAccountProvisioningMode.direct,
    },
  });
}

describe("membership rules", () => {
  let temp: ReturnType<typeof tempStore>;
  let store: Store;
  let grants: FakeGrantStore;
  let grantPath: GrantPath;
  let rules: MembershipRules;

  /** Rules over the shared store and a grant port of the test's choosing (the grant path is built over the same port). */
  function rulesOver(
    port: GrantStore,
    operatorEmail: string = OPERATOR_EMAIL,
    edition: ServerEdition = ServerEdition.oss,
  ): MembershipRules {
    return newMembershipRules({
      grantPath: newGrantPath({
        resources: NO_STORED_RESOURCES,
        grants: port,
        lifecycle: undefined,
        logger: silentLogger,
      }),
      grants: port,
      store,
      operatorEmail,
      edition,
    });
  }

  beforeEach(() => {
    temp = tempStore();
    store = temp.store;
    grants = fakeGrantStore();
    grantPath = newGrantPath({
      resources: NO_STORED_RESOURCES,
      grants,
      lifecycle: undefined,
      logger: silentLogger,
    });
    rules = newMembershipRules({
      grantPath,
      grants,
      store,
      operatorEmail: OPERATOR_EMAIL,
      edition: ServerEdition.oss,
    });
  });

  afterEach(async () => {
    await temp.cleanup();
  });

  /**
   * Seeds an organization row whose creator stamp is `createdBy` (a subject
   * or an account id), a child of `parentOrg` when one is named.
   */
  async function seedOrg(
    slug: string,
    createdBy: string,
    parentOrg = "",
  ): Promise<void> {
    const org = create(OrganizationSchema, {
      apiVersion: "tenancy.stigmer.ai/v1",
      kind: "Organization",
      metadata: { id: slug, slug, name: slug },
      spec: { description: slug, parentOrg },
      status: {
        audit: {
          specAudit: {
            createdBy: { id: createdBy },
            createdAt: create(TimestampSchema),
          },
        },
      },
    });
    await store.saveResource(
      ApiResourceKind.organization,
      slug,
      OrganizationSchema,
      org,
    );
  }

  async function seedAgent(
    id: string,
    org: string,
    createdBy: string,
  ): Promise<void> {
    const agent = create(AgentSchema, {
      apiVersion: "agentic.stigmer.ai/v1",
      kind: "Agent",
      metadata: { id, org, name: id, slug: id },
      status: {
        audit: {
          specAudit: {
            createdBy: { id: createdBy },
            createdAt: create(TimestampSchema),
          },
        },
      },
    });
    await store.saveResource(ApiResourceKind.agent, id, AgentSchema, agent);
  }

  async function seedSession(
    id: string,
    org: string,
    createdBy: string,
  ): Promise<void> {
    const session = create(SessionSchema, {
      apiVersion: "agentic.stigmer.ai/v1",
      kind: "Session",
      metadata: { id, org, name: id },
      status: {
        audit: {
          specAudit: {
            createdBy: { id: createdBy },
            createdAt: create(TimestampSchema),
          },
        },
      },
    });
    await store.saveResource(
      ApiResourceKind.session,
      id,
      SessionSchema,
      session,
    );
  }

  function rolesOf(accountId: string): ReadonlyArray<string> {
    return [...grants.rows.values()]
      .filter((p) => p.spec?.principal?.id === accountId)
      .map((p) => `${p.spec?.relation}@${p.spec?.resource?.id}`)
      .sort();
  }

  /**
   * Seeds an account row with no role row anywhere: the derived id, the
   * subject, the email and a creation stamp (the order the arms read).
   */
  async function seedAccount(
    sub: string,
    email: string,
    createdAtSeconds: number,
    overrides: { isMachineAccount?: boolean; federated?: boolean } = {},
  ): Promise<IdentityAccount> {
    const row = account(sub, email);
    row.spec!.isMachineAccount = overrides.isMachineAccount ?? false;
    if (overrides.federated === true) {
      row.spec!.provisioningMode = IdentityAccountProvisioningMode.federated;
      row.spec!.federationIssuerRef = create(ApiResourceReferenceSchema, {
        org: "acme",
        kind: ApiResourceKind.federation_issuer,
        slug: "acme-okta",
      });
    }
    row.status = create(IdentityAccountSchema, {
      status: {
        audit: {
          specAudit: {
            createdBy: { id: row.metadata!.id },
            createdAt: create(TimestampSchema, {
              seconds: BigInt(createdAtSeconds),
            }),
          },
        },
      },
    }).status;
    await store.saveResource(
      ApiResourceKind.identity_account,
      row.metadata!.id,
      IdentityAccountSchema,
      row,
    );
    return row;
  }

  /** The audit actor ids of every row, in insertion order — who each grant was written AS. */
  function actorsOf(): ReadonlyArray<string> {
    return [...grants.rows.values()].map(
      (p) => p.status?.audit?.specAudit?.createdBy?.id ?? "",
    );
  }

  describe("onAccountCreated", () => {
    it("the organization's creator, stamped by raw subject before provisioning, becomes its owner", async () => {
      await seedOrg("acme", "auth0|alice");
      const alice = account("auth0|alice", "alice@example.com");
      await rules.onAccountCreated(alice, userCaller(alice.metadata!.id));
      expect(rolesOf(alice.metadata!.id)).toEqual(["owner@acme"]);
    });

    it("the organization's creator, stamped by account id, becomes its owner too", async () => {
      const alice = account("auth0|alice", "alice@example.com");
      await seedOrg("acme", alice.metadata!.id);
      await rules.onAccountCreated(alice, userCaller(alice.metadata!.id));
      expect(rolesOf(alice.metadata!.id)).toEqual(["owner@acme"]);
    });

    it("a blueprint's creator in someone else's organization becomes admin there; a session's creator does not", async () => {
      await seedOrg("acme", "auth0|alice");
      await seedAgent("agt_bob", "acme", "auth0|bob");
      await seedOrg("globex", "auth0|alice");
      await seedSession("ses_bob", "globex", "auth0|bob");
      const alice = account("auth0|alice", "alice@example.com");
      await rules.onAccountCreated(alice, userCaller(alice.metadata!.id));
      const bob = account("auth0|bob", "bob@example.com");

      await rules.onAccountCreated(bob, userCaller(bob.metadata!.id));

      expect(rolesOf(bob.metadata!.id)).toEqual([
        "admin@acme",
        "member@globex",
      ]);
    });

    it("an organization with zero role rows and no other user-class blueprint creator makes the first caller admin (the trusted-local-turned-OIDC install)", async () => {
      await seedOrg("acme", "system");
      await seedAgent("agt_1", "acme", "system");
      const carol = account("auth0|carol", "carol@example.com");

      await rules.onAccountCreated(carol, userCaller(carol.metadata!.id));

      expect(rolesOf(carol.metadata!.id)).toEqual(["admin@acme"]);
    });

    it("an organization whose rows were all revoked is NOT handed to the next stranger — zero rows, never no-admin-now", async () => {
      await seedOrg("acme", "auth0|alice");
      const alice = account("auth0|alice", "alice@example.com");
      await rules.onAccountCreated(alice, userCaller(alice.metadata!.id));
      // The organization was bootstrapped; its owner is then revoked.
      await grantPath.revokeOrgAccess(
        alice.metadata!.id,
        "acme",
        userCaller(alice.metadata!.id),
      );
      expect(grants.rows.size).toBe(0);
      // A second creator stamp keeps the "no other person created anything here" arm from firing on its own.
      await seedAgent("agt_alice", "acme", alice.metadata!.id);
      const mallory = account("auth0|mallory", "mallory@example.com");

      await rules.onAccountCreated(mallory, userCaller(mallory.metadata!.id));

      expect(rolesOf(mallory.metadata!.id)).toEqual(["member@acme"]);
    });

    it("the founder's own stamp counts as another person — a revoked founder's empty organization is NOT handed to the next stranger", async () => {
      await seedOrg("acme", "auth0|alice");
      const alice = account("auth0|alice", "alice@example.com");
      await rules.onAccountCreated(alice, userCaller(alice.metadata!.id));
      await grantPath.revokeOrgAccess(
        alice.metadata!.id,
        "acme",
        userCaller(alice.metadata!.id),
      );
      expect(grants.rows.size).toBe(0);
      // No blueprint at all: only the organization's own creator stamp stands between mallory and admin.
      const mallory = account("auth0|mallory", "mallory@example.com");

      await rules.onAccountCreated(mallory, userCaller(mallory.metadata!.id));

      expect(rolesOf(mallory.metadata!.id)).toEqual(["member@acme"]);
    });

    it("an unconfigured operator email matches nobody — an account with an empty email is a member, never admin", async () => {
      await seedOrg("acme", "auth0|alice");
      const alice = account("auth0|alice", "alice@example.com");
      await rules.onAccountCreated(alice, userCaller(alice.metadata!.id));
      const unconfigured = rulesOver(grants, "");
      const nobody = account("auth0|nobody", "");

      await unconfigured.onAccountCreated(
        nobody,
        userCaller(nobody.metadata!.id, ""),
      );

      expect(rolesOf(nobody.metadata!.id)).toEqual(["member@acme"]);
    });

    it("a store fault mid-scan propagates, and the next run converges with no duplicate row", async () => {
      await seedOrg("acme", "auth0|alice");
      await seedOrg("globex", "auth0|alice");
      let faultsLeft = 1;
      const healthy = fakeGrantStore();
      const flaky: GrantStore = {
        ...healthy,
        async save(grant) {
          // The first organization's row lands; the second save fails once.
          if (healthy.rows.size === 1 && faultsLeft > 0) {
            faultsLeft -= 1;
            throw new Error("disk full");
          }
          await healthy.save(grant);
        },
      };
      const flakyRules = rulesOver(flaky);
      const dave = account("auth0|dave", "dave@example.com");

      await expect(
        flakyRules.onAccountCreated(dave, userCaller(dave.metadata!.id)),
      ).rejects.toThrow("disk full");
      expect(healthy.rows.size).toBe(1);

      await flakyRules.onAccountCreated(dave, userCaller(dave.metadata!.id));

      expect(
        [...healthy.rows.values()]
          .map((p) => `${p.spec?.relation}@${p.spec?.resource?.id}`)
          .sort(),
      ).toEqual(["member@acme", "member@globex"]);
    });

    it("the operator email becomes admin of every organization it does not own", async () => {
      await seedOrg("acme", "auth0|alice");
      await seedOrg("globex", "auth0|alice");
      const alice = account("auth0|alice", "alice@example.com");
      await rules.onAccountCreated(alice, userCaller(alice.metadata!.id));
      const operator = account("auth0|operator", OPERATOR_EMAIL);

      await rules.onAccountCreated(
        operator,
        userCaller(operator.metadata!.id, OPERATOR_EMAIL),
      );

      expect(rolesOf(operator.metadata!.id)).toEqual([
        "admin@acme",
        "admin@globex",
      ]);
    });

    it("everyone else is a member of every existing organization", async () => {
      await seedOrg("acme", "auth0|alice");
      await seedOrg("globex", "auth0|alice");
      const alice = account("auth0|alice", "alice@example.com");
      await rules.onAccountCreated(alice, userCaller(alice.metadata!.id));
      const dave = account("auth0|dave", "dave@example.com");

      await rules.onAccountCreated(dave, userCaller(dave.metadata!.id));

      expect(rolesOf(dave.metadata!.id)).toEqual([
        "member@acme",
        "member@globex",
      ]);
    });

    it("skips every child organization: its creator, an operator and everyone else get no role there", async () => {
      await seedOrg("acme", "auth0|alice");
      // The integrator identity that created the child is no owner of it.
      await seedOrg("acme-cust", "auth0|alice", "acme");
      const alice = account("auth0|alice", "alice@example.com");
      await rules.onAccountCreated(alice, userCaller(alice.metadata!.id));
      const operator = account("auth0|op", OPERATOR_EMAIL);
      await rules.onAccountCreated(operator, userCaller(operator.metadata!.id));
      const dave = account("auth0|dave", "dave@example.com");
      await rules.onAccountCreated(dave, userCaller(dave.metadata!.id));

      expect(rolesOf(alice.metadata!.id)).toEqual(["owner@acme"]);
      expect(rolesOf(operator.metadata!.id)).toEqual(["admin@acme"]);
      expect(rolesOf(dave.metadata!.id)).toEqual(["member@acme"]);
    });

    it("skips an organization being deleted: its delete revoked every row, and nobody provisioned during the purge gets one there", async () => {
      await seedOrg("acme", "auth0|founder");
      await seedOrg("globex", "auth0|alice");
      await store.organizationDeletions.mark("globex", new Date().toISOString());
      const alice = account("auth0|alice", "alice@example.com");
      await rules.onAccountCreated(alice, userCaller(alice.metadata!.id));
      const operator = account("auth0|op", OPERATOR_EMAIL);
      await rules.onAccountCreated(operator, userCaller(operator.metadata!.id));
      const dave = account("auth0|dave", "dave@example.com");
      await rules.onAccountCreated(dave, userCaller(dave.metadata!.id));

      expect(rolesOf(alice.metadata!.id)).toEqual(["member@acme"]);
      expect(rolesOf(operator.metadata!.id)).toEqual(["admin@acme"]);
      expect(rolesOf(dave.metadata!.id)).toEqual(["member@acme"]);
    });

    it("an unclaimed child with zero rows is never handed to its first caller (arm 4 skips children)", async () => {
      await seedOrg("acme", "auth0|founder");
      await seedOrg("acme-cust", "system", "acme");
      const dave = account("auth0|dave", "dave@example.com");
      await rules.onAccountCreated(dave, userCaller(dave.metadata!.id));
      expect(rolesOf(dave.metadata!.id)).toEqual(["member@acme"]);
    });

    it("with no organization yet, writes nothing — the creator rule runs when the organization is created", async () => {
      const alice = account("auth0|alice", "alice@example.com");
      await rules.onAccountCreated(alice, userCaller(alice.metadata!.id));
      expect(grants.rows.size).toBe(0);
    });

    it("with no organization yet, the hook reads no grant row, so a grant store fault cannot fail the sign-in", async () => {
      const faulty = rulesOver({
        ...fakeGrantStore(),
        async findByPrincipal() {
          throw new Error("grant store down");
        },
      });
      const alice = account("auth0|alice", "alice@example.com");

      await expect(
        faulty.onAccountCreated(alice, userCaller(alice.metadata!.id)),
      ).resolves.toBeUndefined();
    });

    it("an account handed in with no id is refused before the rules read anything, whatever the store holds", async () => {
      const nobody = create(IdentityAccountSchema, {
        spec: {
          idpId: "auth0|nobody",
          email: "nobody@example.com",
          provisioningMode: IdentityAccountProvisioningMode.direct,
        },
      });
      const caller = userCaller("auth0|nobody");

      await expect(rules.onAccountCreated(nobody, caller)).rejects.toThrow(
        "membership rules: the provisioned account carries no id",
      );

      await seedOrg("acme", "auth0|nobody");
      await expect(rules.onAccountCreated(nobody, caller)).rejects.toThrow(
        "membership rules: the provisioned account carries no id",
      );
      expect(grants.rows.size).toBe(0);
    });

    it("never grants a runner, machine or internal caller a role", async () => {
      await seedOrg("acme", "system");
      const bot = account("@clients|bot", "");
      for (const callerClass of ["runner", "machine", "internal"] as const) {
        await rules.onAccountCreated(bot, {
          ...userCaller(bot.metadata!.id),
          callerClass,
        });
      }
      expect(grants.rows.size).toBe(0);
    });

    it("skips an organization the account already holds a row on — a second run writes nothing new", async () => {
      await seedOrg("acme", "auth0|alice");
      const alice = account("auth0|alice", "alice@example.com");
      await rules.onAccountCreated(alice, userCaller(alice.metadata!.id));
      const before = [...grants.rows.keys()];

      await rules.onAccountCreated(alice, userCaller(alice.metadata!.id));

      expect([...grants.rows.keys()]).toEqual(before);
    });

    it("a row on another kind with the organization's id is not a row on the organization: the account still gets its role", async () => {
      // Ids carry a kind prefix in production; the rule's contract is still
      // (kind, id), so a bare id shared across kinds pins it.
      await seedOrg("acme", "auth0|alice");
      const alice = account("auth0|alice", "alice@example.com");
      const aliceId = alice.metadata!.id;
      await grantPath.grant(
        triple({ kind: "identity_account", id: aliceId }, "viewer", {
          kind: "agent",
          id: "acme",
        }),
        userCaller(aliceId),
        "grant",
      );

      await rules.onAccountCreated(alice, userCaller(aliceId));

      expect(rolesOf(aliceId)).toEqual(["owner@acme", "viewer@acme"]);
    });
  });

  describe("ensureOperatorOwnership", () => {
    it("makes the operator owner of every organization, and a second boot writes nothing", async () => {
      await seedOrg("acme", "system");
      await seedOrg("globex", OPERATOR_EMAIL);
      const operator = account(`local|${OPERATOR_EMAIL}`, OPERATOR_EMAIL);
      const operatorId = operator.metadata!.id;

      await rules.ensureOperatorOwnership(operator);
      const after = [...grants.rows.keys()].sort();
      await rules.ensureOperatorOwnership(operator);

      expect(rolesOf(operatorId)).toEqual(["owner@acme", "owner@globex"]);
      expect([...grants.rows.keys()].sort()).toEqual(after);
    });

    it("makes the operator owner of no child organization", async () => {
      await seedOrg("acme", "system");
      await seedOrg("acme-cust", "system", "acme");
      const operator = account(`local|${OPERATOR_EMAIL}`, OPERATOR_EMAIL);
      await rules.ensureOperatorOwnership(operator);
      expect(rolesOf(operator.metadata!.id)).toEqual(["owner@acme"]);
    });

    it("leaves an organization that already has an owner alone", async () => {
      await seedOrg("acme", "auth0|alice");
      const alice = account("auth0|alice", "alice@example.com");
      await rules.onAccountCreated(alice, userCaller(alice.metadata!.id));
      const operator = account("local|system", "");

      await rules.ensureOperatorOwnership(operator);

      expect(rolesOf(operator.metadata!.id)).toEqual([]);
    });

    it("stamps the owner row's audit actor as the operator's account — id, email and display name, like every other trusted-local write", async () => {
      await seedOrg("acme", "system");
      const operator = account(`local|${OPERATOR_EMAIL}`, OPERATOR_EMAIL);
      operator.metadata!.name = "The Operator";

      await rules.ensureOperatorOwnership(operator);

      const [row] = [...grants.rows.values()];
      const actor = row?.status?.audit?.specAudit?.createdBy;
      expect(actor?.id).toBe(operator.metadata!.id);
      expect(actor?.email).toBe(OPERATOR_EMAIL);
      expect(actor?.displayName).toBe("The Operator");
    });

    it("an operator with no id is refused before any owner row is written", async () => {
      await seedOrg("acme", "system");
      const operator = create(IdentityAccountSchema, {
        spec: {
          idpId: `local|${OPERATOR_EMAIL}`,
          email: OPERATOR_EMAIL,
          provisioningMode: IdentityAccountProvisioningMode.direct,
        },
      });

      await expect(rules.ensureOperatorOwnership(operator)).rejects.toThrow(
        "membership rules: the operator account carries no id",
      );
      expect(grants.rows.size).toBe(0);
    });
  });

  describe("the server's organization (SINGLE_ORG_KEY)", () => {
    // A one-organization server under sign-in makes its organization as
    // nobody: stamped "system", its id recorded under SINGLE_ORG_KEY.
    beforeEach(async () => {
      await seedOrg("stigmer", "system");
      await store.bootstrapState.set(SINGLE_ORG_KEY, "stigmer");
    });

    it("with an operator email configured, a stranger who signs in first is admin, and the operator is owner", async () => {
      const stranger = account("auth0|stranger", "stranger@example.com");
      await rules.onAccountCreated(stranger, userCaller(stranger.metadata!.id));
      const operator = account("auth0|operator", OPERATOR_EMAIL);
      await rules.onAccountCreated(operator, userCaller(operator.metadata!.id));

      expect(rolesOf(stranger.metadata!.id)).toEqual(["admin@stigmer"]);
      expect(rolesOf(operator.metadata!.id)).toEqual(["owner@stigmer"]);
    });

    it("with no operator email configured, the first person to sign in owns it", async () => {
      const unconfigured = rulesOver(grants, "");
      const first = account("auth0|first", "first@example.com");
      await unconfigured.onAccountCreated(
        first,
        userCaller(first.metadata!.id),
      );
      const second = account("auth0|second", "second@example.com");
      await unconfigured.onAccountCreated(
        second,
        userCaller(second.metadata!.id),
      );

      expect(rolesOf(first.metadata!.id)).toEqual(["owner@stigmer"]);
      expect(rolesOf(second.metadata!.id)).toEqual(["member@stigmer"]);
    });

    it("the service account the server made for its runner does not stop the first person owning it", async () => {
      await grantPath.grant(
        organizationRole("ida_server_runner", IamRole.admin, "stigmer"),
        userCaller("ida_server_runner"),
        "service_account_created",
      );
      await store.bootstrapState.set(SERVER_RUNNER_ACCOUNT_KEY, "ida_server_runner");
      const unconfigured = rulesOver(grants, "");
      const first = account("auth0|first", "first@example.com");
      await unconfigured.onAccountCreated(first, userCaller(first.metadata!.id));

      expect(rolesOf(first.metadata!.id)).toEqual(["owner@stigmer"]);
    });

    it("a service account a person made still counts: its organization is not handed to the next stranger", async () => {
      await grantPath.grant(
        organizationRole("ida_ci_robot", IamRole.admin, "stigmer"),
        userCaller("ida_ci_robot"),
        "service_account_created",
      );
      await store.bootstrapState.set(SERVER_RUNNER_ACCOUNT_KEY, "ida_server_runner");
      const unconfigured = rulesOver(grants, "");
      const stranger = account("auth0|stranger", "stranger@example.com");
      await unconfigured.onAccountCreated(stranger, userCaller(stranger.metadata!.id));

      expect(rolesOf(stranger.metadata!.id)).toEqual(["member@stigmer"]);
    });

    it("an organization the server did not make keeps today's answers", async () => {
      await seedOrg("acme", "system");
      const operator = account("auth0|operator", OPERATOR_EMAIL);
      await rules.onAccountCreated(operator, userCaller(operator.metadata!.id));

      expect(rolesOf(operator.metadata!.id)).toEqual([
        "admin@acme",
        "owner@stigmer",
      ]);
    });
  });

  describe("roleFor — the five arms as one pure function", () => {
    const acme: ScannedResource = {
      id: "acme",
      org: "",
      createdBy: "auth0|alice",
    };
    const alice = {
      accountId: accountIdFor("auth0|alice"),
      subject: "auth0|alice",
      email: "alice@example.com",
    };
    const bob = {
      accountId: accountIdFor("auth0|bob"),
      subject: "auth0|bob",
      email: "bob@example.com",
    };
    const agentBy = (createdBy: string): ScannedResource => ({
      id: `agt_${createdBy}`,
      org: "acme",
      createdBy,
    });

    it.each([
      [
        "arm 1: the organization's creator (by subject) is owner",
        {
          ...alice,
          organization: acme,
          blueprintsInOrganization: [],
          organizationHasRows: false,
          operatorEmail: "",
        },
        IamRole.owner,
      ],
      [
        "arm 1: the organization's creator (by account id) is owner",
        {
          ...alice,
          organization: { ...acme, createdBy: alice.accountId },
          blueprintsInOrganization: [],
          organizationHasRows: true,
          operatorEmail: "",
        },
        IamRole.owner,
      ],
      [
        "arm 2: a blueprint author in someone else's organization is admin",
        {
          ...bob,
          organization: acme,
          blueprintsInOrganization: [agentBy("auth0|bob")],
          organizationHasRows: true,
          operatorEmail: "",
        },
        IamRole.admin,
      ],
      [
        "arm 3: the operator email is admin",
        {
          ...bob,
          organization: acme,
          blueprintsInOrganization: [],
          organizationHasRows: true,
          operatorEmail: bob.email,
        },
        IamRole.admin,
      ],
      [
        "arm 3: an unconfigured operator email matches nobody, an empty account email included",
        {
          ...bob,
          email: "",
          organization: acme,
          blueprintsInOrganization: [],
          organizationHasRows: true,
          operatorEmail: "",
        },
        IamRole.member,
      ],
      [
        "arm 4: zero rows and only system stamps hands the organization to the first caller",
        {
          ...bob,
          organization: { ...acme, createdBy: "system" },
          blueprintsInOrganization: [agentBy("system")],
          organizationHasRows: false,
          operatorEmail: "",
        },
        IamRole.admin,
      ],
      [
        "arm 4: zero rows but another person's stamp — member, never admin",
        {
          ...bob,
          organization: acme,
          blueprintsInOrganization: [],
          organizationHasRows: false,
          operatorEmail: "",
        },
        IamRole.member,
      ],
      [
        "arm 4: rows exist (revoked-to-zero is not this case; 'has rows' is the caller's read) — member",
        {
          ...bob,
          organization: { ...acme, createdBy: "system" },
          blueprintsInOrganization: [],
          organizationHasRows: true,
          operatorEmail: "",
        },
        IamRole.member,
      ],
      [
        "arm 5: everyone else is a member",
        {
          ...bob,
          organization: acme,
          blueprintsInOrganization: [agentBy("auth0|alice")],
          organizationHasRows: true,
          operatorEmail: "",
        },
        IamRole.member,
      ],
    ])("%s", (_name, input, expected) => {
      expect(
        roleFor({
          serverOrganization: false,
          laptopOperatorStamps: NO_LAPTOP_OPERATOR,
          everyPersonJoins: true,
          ...input,
        }),
      ).toBe(expected);
    });

    // The server's organization as a one-organization server makes it under sign-in:
    // stamped "system" (no person made it) and recorded under SINGLE_ORG_KEY.
    // The person who set the server up owns it.
    const madeByServer: ScannedResource = {
      id: "stigmer",
      org: "",
      createdBy: "system",
    };
    it.each([
      [
        "arm 3 on the server's organization: the configured operator owns it",
        {
          ...bob,
          email: OPERATOR_EMAIL,
          organization: madeByServer,
          blueprintsInOrganization: [],
          organizationHasRows: true,
          operatorEmail: OPERATOR_EMAIL,
        },
        IamRole.owner,
      ],
      [
        "arm 4 on the server's organization with no operator email: the first person owns it",
        {
          ...bob,
          organization: madeByServer,
          blueprintsInOrganization: [],
          organizationHasRows: false,
          operatorEmail: "",
        },
        IamRole.owner,
      ],
      [
        "arm 4 on the server's organization with an operator email configured: a stranger first is admin, never owner",
        {
          ...bob,
          organization: madeByServer,
          blueprintsInOrganization: [],
          organizationHasRows: false,
          operatorEmail: OPERATOR_EMAIL,
        },
        IamRole.admin,
      ],
      [
        "the server's organization whose owner was revoked: rows remain, so the next stranger is a member",
        {
          ...bob,
          organization: madeByServer,
          blueprintsInOrganization: [],
          organizationHasRows: true,
          operatorEmail: "",
        },
        IamRole.member,
      ],
    ])("%s", (_name, input, expected) => {
      expect(
        roleFor({
          laptopOperatorStamps: NO_LAPTOP_OPERATOR,
          everyPersonJoins: true,
          ...input,
          serverOrganization: true,
        }),
      ).toBe(expected);
    });

    // A laptop that made the organization under trusted-local and then
    // turned sign-in on: the organization is stamped by the laptop operator's
    // account, its blueprints by the operator's email, and that account
    // holds the owner row (which the caller leaves out of "has rows").
    const laptopStamps: ReadonlySet<string> = new Set([
      "ida_laptop",
      "laptop@example.com",
    ]);
    const madeOnTheLaptop: ScannedResource = {
      id: "stigmer",
      org: "",
      createdBy: "ida_laptop",
    };
    it.each([
      [
        "with no operator email, the first person to sign in owns it",
        { operatorEmail: "", serverOrganization: true },
        IamRole.owner,
      ],
      [
        "with an operator email configured, a stranger first is admin",
        { operatorEmail: OPERATOR_EMAIL, serverOrganization: true },
        IamRole.admin,
      ],
      [
        "on an organization the server did not make, the laptop's stamps are a person's: member",
        { operatorEmail: "", serverOrganization: false },
        IamRole.member,
      ],
    ])(
      "the laptop operator's stamps on the server's organization are nobody's: %s",
      (_name, input, expected) => {
        expect(
          roleFor({
            ...bob,
            everyPersonJoins: true,
            organization: madeOnTheLaptop,
            blueprintsInOrganization: [
              {
                id: "agt_laptop",
                org: "stigmer",
                createdBy: "laptop@example.com",
              },
            ],
            organizationHasRows: false,
            laptopOperatorStamps: laptopStamps,
            ...input,
          }),
        ).toBe(expected);
      },
    );

    it("the same answers on an organization the server did not make stay admin", () => {
      const question = {
        ...bob,
        organization: madeByServer,
        blueprintsInOrganization: [],
        organizationHasRows: false,
        operatorEmail: "",
        serverOrganization: false,
        laptopOperatorStamps: NO_LAPTOP_OPERATOR,
        everyPersonJoins: true,
      };
      expect(roleFor(question)).toBe(IamRole.admin);
      expect(
        roleFor({
          ...question,
          email: OPERATOR_EMAIL,
          operatorEmail: OPERATOR_EMAIL,
          organizationHasRows: true,
        }),
      ).toBe(IamRole.admin);
    });

    it("above the open-source edition arm 5 answers no role, and arms 1 to 4 answer as before", () => {
      const stranger = {
        ...bob,
        organization: acme,
        blueprintsInOrganization: [agentBy("auth0|alice")],
        organizationHasRows: true,
        operatorEmail: "",
        serverOrganization: false,
        laptopOperatorStamps: NO_LAPTOP_OPERATOR,
      };
      expect(roleFor({ ...stranger, everyPersonJoins: true })).toBe(
        IamRole.member,
      );
      expect(roleFor({ ...stranger, everyPersonJoins: false })).toBeUndefined();
      expect(
        roleFor({ ...stranger, ...alice, everyPersonJoins: false }),
      ).toBe(IamRole.owner);
      expect(
        roleFor({
          ...stranger,
          email: OPERATOR_EMAIL,
          operatorEmail: OPERATOR_EMAIL,
          everyPersonJoins: false,
        }),
      ).toBe(IamRole.admin);
      expect(
        roleFor({
          ...stranger,
          organization: { ...acme, createdBy: "" },
          blueprintsInOrganization: [],
          organizationHasRows: false,
          everyPersonJoins: false,
        }),
      ).toBe(IamRole.admin);
    });
  });

  describe("isPersonAccount — the row-level twin of the user-class gate", () => {
    it("a provisioned person is; a machine account is not", () => {
      expect(isPersonAccount(account("auth0|alice", "alice@example.com"))).toBe(
        true,
      );
      const flagged = account("bot@clients", "");
      flagged.spec!.isMachineAccount = true;
      expect(isPersonAccount(flagged)).toBe(false);
    });

    it("an app user is not: the mint grants it the embedding sign-in role and nothing else", () => {
      const endUser = account("stgm_pc|acme|user-7", OPERATOR_EMAIL);
      endUser.spec!.provisioningMode =
        IdentityAccountProvisioningMode.app_user;
      expect(isPersonAccount(endUser)).toBe(false);
    });

    it("a federated account is not: its subject and its email are the ones its federation issuer asserted", () => {
      const federated = account("okta|00u1", OPERATOR_EMAIL);
      federated.spec!.provisioningMode =
        IdentityAccountProvisioningMode.federated;
      expect(isPersonAccount(federated)).toBe(false);
    });

    it("an organization's service account is not: it holds the one role its admins gave it, never a member's role everywhere", () => {
      const serviceAccount = account("stgm_sa|acme|0123", OPERATOR_EMAIL);
      serviceAccount.spec!.provisioningMode =
        IdentityAccountProvisioningMode.service_account;
      expect(isPersonAccount(serviceAccount)).toBe(false);
    });

    it("a row that records no mode is not: every create records one, so it names nobody who signed in", () => {
      const unrecorded = account("auth0|unrecorded", "unrecorded@example.com");
      unrecorded.spec!.provisioningMode =
        IdentityAccountProvisioningMode.identity_account_provisioning_mode_unspecified;
      expect(isPersonAccount(unrecorded)).toBe(false);
    });

    it("is an allow-list: every mode but direct is not a person, a mode added later included", () => {
      const persons = Object.values(IdentityAccountProvisioningMode)
        .filter((mode): mode is IdentityAccountProvisioningMode =>
          typeof mode === "number",
        )
        .filter((mode) => {
          const row = account(`auth0|mode-${mode}`, "mode@example.com");
          row.spec!.provisioningMode = mode;
          return isPersonAccount(row);
        });
      expect(persons).toEqual([IdentityAccountProvisioningMode.direct]);
      const unknown = account("auth0|future", "future@example.com");
      unknown.spec!.provisioningMode = 99 as IdentityAccountProvisioningMode;
      expect(isPersonAccount(unknown)).toBe(false);
    });

    it("an account with no spec is not a person", () => {
      const bare = create(IdentityAccountSchema, {
        metadata: { id: "ida_bare", name: "bare" },
      });
      expect(isPersonAccount(bare)).toBe(false);
    });
  });

  describe("above the open-source edition", () => {
    it("a stranger who signs in joins no organization, while the founder, the operator and the fresh install's first caller still get their roles", async () => {
      const enterprise = rulesOver(grants, OPERATOR_EMAIL, ServerEdition.enterprise);
      await seedOrg("acme", "auth0|alice");
      await seedAgent("agt_alice", "acme", "auth0|alice");
      await seedOrg("globex", "auth0|alice");
      await seedAgent("agt_globex", "globex", "auth0|alice");
      await seedOrg("fresh", "system");

      const alice = account("auth0|alice", "alice@example.com");
      await enterprise.onAccountCreated(alice, userCaller(alice.metadata!.id));
      expect(rolesOf(alice.metadata!.id)).toEqual([
        "admin@fresh",
        "owner@acme",
        "owner@globex",
      ]);

      const mallory = account("auth0|mallory", "mallory@example.com");
      await enterprise.onAccountCreated(
        mallory,
        userCaller(mallory.metadata!.id),
      );
      expect(rolesOf(mallory.metadata!.id)).toEqual([]);

      const operator = account("auth0|operator", OPERATOR_EMAIL);
      await enterprise.onAccountCreated(
        operator,
        userCaller(operator.metadata!.id),
      );
      expect(rolesOf(operator.metadata!.id)).toEqual([
        "admin@acme",
        "admin@fresh",
        "admin@globex",
      ]);
    });

    it("the server-organization pass grants no membership either", async () => {
      const enterprise = rulesOver(grants, OPERATOR_EMAIL, ServerEdition.enterprise);
      await store.bootstrapState.set(
        SERVER_ORGANIZATION_ROLES_KEY,
        SERVER_ORGANIZATION_ROLES_OWED,
      );
      await seedOrg("stigmer", "system");
      await store.bootstrapState.set(SINGLE_ORG_KEY, "stigmer");
      const alice = await seedAccount("auth0|alice", "alice@example.com", 1);
      const dave = await seedAccount("auth0|dave", "dave@example.com", 2);
      await enterprise.ensureRolesOnServerOrganization();
      expect(rolesOf(alice.metadata!.id)).toEqual(["admin@stigmer"]);
      expect(rolesOf(dave.metadata!.id)).toEqual([]);
    });

    it("the same database under the open-source edition makes the stranger a member", async () => {
      await seedOrg("acme", "auth0|alice");
      await seedAgent("agt_alice", "acme", "auth0|alice");
      const mallory = account("auth0|mallory", "mallory@example.com");
      await rules.onAccountCreated(mallory, userCaller(mallory.metadata!.id));
      expect(rolesOf(mallory.metadata!.id)).toEqual(["member@acme"]);
    });
  });

  describe("ensureRolesOnServerOrganization", () => {
    /** The server made `id` as nobody on this store, owing its people their roles. */
    async function owe(id: string): Promise<void> {
      await store.bootstrapState.set(
        SERVER_ORGANIZATION_ROLES_KEY,
        SERVER_ORGANIZATION_ROLES_OWED,
      );
      await seedOrg(id, "system");
      await store.bootstrapState.set(SINGLE_ORG_KEY, id);
    }

    it("waits while the server has made none: no rows and no marker", async () => {
      await seedOrg("acme", "system");
      await seedAccount("auth0|operator", OPERATOR_EMAIL, 100);

      await rules.ensureRolesOnServerOrganization();

      expect(grants.rows.size).toBe(0);
      expect(
        await store.bootstrapState.get(SERVER_ORGANIZATION_ROLES_KEY),
      ).toBe("");
    });

    it("owed (the server made it on this store), gives the people the store held their roles on that organization only, in sign-in order, and the marker", async () => {
      await store.bootstrapState.set(
        SERVER_ORGANIZATION_ROLES_KEY,
        SERVER_ORGANIZATION_ROLES_OWED,
      );
      await seedOrg("stigmer", "system");
      await seedOrg("acme", "system");
      await store.bootstrapState.set(SINGLE_ORG_KEY, "stigmer");
      const stranger = await seedAccount(
        "auth0|stranger",
        "stranger@example.com",
        100,
      );
      const operator = await seedAccount("auth0|operator", OPERATOR_EMAIL, 200);

      await rules.ensureRolesOnServerOrganization();

      // An operator email is configured: the stranger, first, is admin
      // (arm 4), and the operator owns it (arm 3).
      expect(rolesOf(stranger.metadata!.id)).toEqual(["admin@stigmer"]);
      expect(rolesOf(operator.metadata!.id)).toEqual(["owner@stigmer"]);
      expect(actorsOf()).toEqual([
        stranger.metadata!.id,
        operator.metadata!.id,
      ]);
      expect(
        await store.bootstrapState.get(SERVER_ORGANIZATION_ROLES_KEY),
      ).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    });

    it("a second call is a no-op: a role revoked after the marker is not handed back", async () => {
      await store.bootstrapState.set(
        SERVER_ORGANIZATION_ROLES_KEY,
        SERVER_ORGANIZATION_ROLES_OWED,
      );
      await seedOrg("stigmer", "system");
      await store.bootstrapState.set(SINGLE_ORG_KEY, "stigmer");
      await seedAccount("auth0|operator", OPERATOR_EMAIL, 100);
      await rules.ensureRolesOnServerOrganization();
      grants.rows.clear();

      await rules.ensureRolesOnServerOrganization();

      expect(grants.rows.size).toBe(0);
    });

    it("a store that already held its organization owes nothing: no role granted, and the marker written", async () => {
      await seedOrg("acme", "auth0|founder");
      await store.bootstrapState.set(SINGLE_ORG_KEY, "acme");
      await seedAccount("auth0|operator", OPERATOR_EMAIL, 100);
      await seedAccount("auth0|removed", "removed@example.com", 200);

      await rules.ensureRolesOnServerOrganization();

      expect(grants.rows.size).toBe(0);
      expect(
        await store.bootstrapState.get(SERVER_ORGANIZATION_ROLES_KEY),
      ).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    });

    it("a federated or machine account earns no role on it, though its provider asserted the operator's email", async () => {
      await owe("stigmer");
      const federated = await seedAccount("okta|00u1", OPERATOR_EMAIL, 100, {
        federated: true,
      });
      const bot = await seedAccount("bot@clients", "", 200, {
        isMachineAccount: true,
      });

      await rules.ensureRolesOnServerOrganization();

      expect(rolesOf(federated.metadata!.id)).toEqual([]);
      expect(rolesOf(bot.metadata!.id)).toEqual([]);
      expect(grants.rows.size).toBe(0);
    });

    it("people get their roles in creation order: arm 4 hands it to the first sign-in, not to whoever sorts first by id", async () => {
      await owe("stigmer");
      const [firstById, secondById] = [
        accountIdFor("auth0|p"),
        accountIdFor("auth0|q"),
      ].sort();
      const subOf = (id: string): string =>
        id === accountIdFor("auth0|p") ? "auth0|p" : "auth0|q";
      // The account that sorts FIRST by id signed in LATER.
      const later = await seedAccount(
        subOf(firstById!),
        "later@example.com",
        900,
      );
      const earlier = await seedAccount(
        subOf(secondById!),
        "earlier@example.com",
        100,
      );

      await rules.ensureRolesOnServerOrganization();

      expect(rolesOf(earlier.metadata!.id)).toEqual(["admin@stigmer"]);
      expect(rolesOf(later.metadata!.id)).toEqual(["member@stigmer"]);
    });

    it("a store fault mid-pass propagates with the pass still owed; the next call converges with no duplicate row", async () => {
      await owe("stigmer");
      await seedAccount("auth0|alice", "alice@example.com", 100);
      await seedAccount("auth0|bob", "bob@example.com", 200);
      let faultsLeft = 1;
      const healthy = fakeGrantStore();
      const flaky: GrantStore = {
        ...healthy,
        async save(grant) {
          if (healthy.rows.size === 1 && faultsLeft > 0) {
            faultsLeft -= 1;
            throw new Error("disk full");
          }
          await healthy.save(grant);
        },
      };
      const flakyRules = rulesOver(flaky);

      await expect(flakyRules.ensureRolesOnServerOrganization()).rejects.toThrow(
        "disk full",
      );
      expect(healthy.rows.size).toBe(1);
      expect(
        await store.bootstrapState.get(SERVER_ORGANIZATION_ROLES_KEY),
      ).toBe(SERVER_ORGANIZATION_ROLES_OWED);

      await flakyRules.ensureRolesOnServerOrganization();

      expect(
        [...healthy.rows.values()]
          .map((p) => `${p.spec?.relation}@${p.spec?.resource?.id}`)
          .sort(),
      ).toEqual(["admin@stigmer", "member@stigmer"]);
      expect(
        await store.bootstrapState.get(SERVER_ORGANIZATION_ROLES_KEY),
      ).not.toBe(SERVER_ORGANIZATION_ROLES_OWED);
    });

    it("with nobody in the store, writes nothing and still sets the marker: later people get their roles at sign-in", async () => {
      await seedOrg("stigmer", "system");
      await store.bootstrapState.set(SINGLE_ORG_KEY, "stigmer");

      await rules.ensureRolesOnServerOrganization();

      expect(grants.rows.size).toBe(0);
      expect(
        await store.bootstrapState.get(SERVER_ORGANIZATION_ROLES_KEY),
      ).not.toBe("");
    });
  });

  describe("the creator scan", () => {
    it("decodes exactly the organization and BLUEPRINT_KINDS — a kind added to the constant without a schema fails here", () => {
      expect([...CREATOR_SCAN_SCHEMAS.keys()].sort()).toEqual(
        [ApiResourceKind.organization, ...BLUEPRINT_KINDS].sort(),
      );
    });
  });
});
