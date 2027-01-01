/**
 * The IdentityAccountStore PORT-CONTRACT KIT: every behavior an implementation of
 * store.ts must satisfy
 * identically, as cases a driver's test iterates. Open source runs them
 * over its own adapter (resource-store.ts) on sqlite and Postgres in
 * __tests__/resource-store.postgres.test.ts; a composition runs the SAME cases over
 * the store it registers as `drivers.identityAccountStore` (the cloud's
 * `cloud.iam_identity_account` store), so "the port holds" is one
 * statement proven per driver, never restated per repository.
 *
 * Shape. The kit is a list of declarations over the port-contract runner
 * (store/port-contract.ts, lifted from this file when the Grant kit
 * became the second): the runner owns the fresh
 * fixture per case, the cleanup, the rule that a failing assertion wins
 * over a failing cleanup, and the reason the kit returns cases instead of
 * calling vitest's `describe`. `disconnect` is the one escape hatch: the
 * port has no lifecycle by design (a composition owns its store's), yet
 * "an outage never reads as no account" is the line that matters most, so
 * the fixture cuts the store from its database and the kit asserts that
 * the fault propagates instead of reading as `undefined`.
 *
 * What the kit deliberately does not carry: open source's primary-key read
 * (the findByField spy) and its derived-id refusals, the cloud's column
 * layout and SQLSTATE 23505 mapping — driver-physical, each driver's own
 * tests. Every fixture row sits at the address open source derives for it
 * (constants.ts: `accountIdFor` of a direct subject, `federatedAccountIdFor`
 * of a federated provider and subject), so one case list runs over an
 * adapter that refuses any other id and over a driver that keeps whatever
 * id it is given. On open source a federated row's address and its
 * subject's direct address differ, so a direct lookup cannot reach it by
 * id; the cases still hold every driver to the line, and the OSS adapter
 * keeps its mode filter for a lookup handed the federated text itself.
 *
 * The duplicate arm checks `instanceof DuplicateAccountError` on the
 * exported class, because that is how the domain's race arm (steps.ts)
 * catches it: a driver throwing a lookalike fails here for the reason it
 * would fail provisioning.
 *
 * Case names are the contract lines, in the port's words. The OSS test pins
 * the full list, so a case cannot drop out of the kit unnoticed.
 */
import assert from "node:assert/strict";

import { clone, create, equals } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";

import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import type { IdentityAccount } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/api_pb";
import { IdentityAccountSchema } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/api_pb";
import { IdentityAccountProvisioningMode } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/enum_pb";

import { etagOf } from "../../store/etag.js";
import { guardedPortDeclarations } from "../../store/guarded-port.js";
import { portContractCases } from "../../store/port-contract.js";
import type {
  PortContractCase,
  PortContractDeclaration,
  PortContractFixture,
} from "../../store/port-contract.js";
import {
  accountIdFor,
  federatedAccountIdFor,
  localIdpIdFor,
} from "./constants.js";
import { DuplicateAccountError } from "./store.js";
import type { IdentityAccountStore } from "./store.js";

/** The runner's fixture over this port — the name a driver's test and the barrel know it by. */
export type IdentityAccountStoreContractFixture =
  PortContractFixture<IdentityAccountStore>;

export type IdentityAccountStoreContractCase = PortContractCase;

/** A direct account as the domain writes it: id derived from the subject, mode direct. */
function directAccount(overrides: {
  idpId: string;
  email?: string;
  firstName?: string;
  /** The audit stamp's creation time; absent, the row carries none. */
  createdAt?: Date;
}): IdentityAccount {
  return create(IdentityAccountSchema, {
    apiVersion: "iam.stigmer.ai/v1",
    kind: "IdentityAccount",
    metadata: {
      id: accountIdFor(overrides.idpId),
      name: overrides.email ?? overrides.idpId,
    },
    ...(overrides.createdAt === undefined
      ? {}
      : {
          status: {
            audit: {
              specAudit: { createdAt: timestampFromDate(overrides.createdAt) },
            },
          },
        }),
    spec: {
      idpId: overrides.idpId,
      email: overrides.email ?? "",
      firstName: overrides.firstName ?? "",
      provisioningMode: IdentityAccountProvisioningMode.direct,
    },
  });
}

/** A federation issuer as a stored reference names it: its organization's id and its own id. */
interface ProviderRef {
  readonly org: string;
  readonly id: string;
}

const ACME_ORG = "org_01hzacme000000000000000000";
const ACME_OKTA: ProviderRef = { org: ACME_ORG, id: "fis_01hzacmeokta00000000000000" };
const ACME_AZURE: ProviderRef = { org: ACME_ORG, id: "fis_01hzacmeazure0000000000000" };

/**
 * A federated account: a customer IdP's subject, marked by its
 * federation_issuer_ref and mode, at the address of its provider and
 * subject, in the provider's organization.
 */
function federatedAccount(overrides: {
  idpId: string;
  email?: string;
  provider?: ProviderRef;
}): IdentityAccount {
  const provider = overrides.provider ?? ACME_OKTA;
  return create(IdentityAccountSchema, {
    apiVersion: "iam.stigmer.ai/v1",
    kind: "IdentityAccount",
    metadata: {
      id: federatedAccountIdFor(provider.id, overrides.idpId),
      name: overrides.email ?? overrides.idpId,
      org: provider.org,
    },
    spec: {
      idpId: overrides.idpId,
      email: overrides.email ?? "",
      provisioningMode: IdentityAccountProvisioningMode.federated,
      federationIssuerRef: {
        org: provider.org,
        kind: ApiResourceKind.federation_issuer,
        id: provider.id,
      },
    },
  });
}

/**
 * An app user as the mint provisions it: the reserved composite
 * subject, mode `app_user`, the owning organization, and
 * the derived id of its subject (the id every subject lookup reads).
 */
function appUserAccount(overrides: {
  idpId: string;
  email: string;
  org?: string;
}): IdentityAccount {
  return create(IdentityAccountSchema, {
    apiVersion: "iam.stigmer.ai/v1",
    kind: "IdentityAccount",
    metadata: {
      id: accountIdFor(overrides.idpId),
      name: overrides.email,
      org: overrides.org ?? "acme",
    },
    spec: {
      idpId: overrides.idpId,
      email: overrides.email,
      provisioningMode: IdentityAccountProvisioningMode.app_user,
    },
  });
}

/**
 * An organization's service account as createServiceAccount writes it:
 * the reserved `stgm_sa|` composite subject, mode `service_account`, its
 * organization, and the derived id of its subject. The email is set here
 * though the domain writes none, so the direct-email arm proves its mode
 * filter rather than an empty column.
 */
function serviceAccount(overrides: {
  idpId: string;
  email: string;
  org?: string;
}): IdentityAccount {
  return create(IdentityAccountSchema, {
    apiVersion: "iam.stigmer.ai/v1",
    kind: "IdentityAccount",
    metadata: {
      id: accountIdFor(overrides.idpId),
      name: "ci-deploy",
      org: overrides.org ?? "acme",
    },
    spec: {
      idpId: overrides.idpId,
      email: overrides.email,
      provisioningMode: IdentityAccountProvisioningMode.service_account,
    },
  });
}

/** A direct account with no subject — the row no lookup could ever reach. */
function subjectlessDirectAccount(): IdentityAccount {
  return create(IdentityAccountSchema, {
    apiVersion: "iam.stigmer.ai/v1",
    kind: "IdentityAccount",
    metadata: { id: "ida_00000000000000000000000000", name: "subjectless" },
    spec: {
      idpId: "",
      provisioningMode: IdentityAccountProvisioningMode.direct,
    },
  });
}

/**
 * The two shapes the port refuses, under one subject's derived id: a
 * provider ref with no mode (the row that split a person's sign-in), and
 * mode `federated` with no provider ref. Each is labelled for the
 * assertion that names it.
 */
function mixedShapeAccounts(idpId: string): ReadonlyArray<{
  readonly shape: string;
  readonly account: IdentityAccount;
}> {
  const id = accountIdFor(idpId);
  return [
    {
      shape: "a provider ref with no mode",
      account: create(IdentityAccountSchema, {
        apiVersion: "iam.stigmer.ai/v1",
        kind: "IdentityAccount",
        metadata: { id, name: idpId },
        spec: {
          idpId,
          federationIssuerRef: {
            org: ACME_ORG,
            kind: ApiResourceKind.federation_issuer,
            id: ACME_OKTA.id,
          },
        },
      }),
    },
    {
      shape: "mode federated with no provider ref",
      account: create(IdentityAccountSchema, {
        apiVersion: "iam.stigmer.ai/v1",
        kind: "IdentityAccount",
        metadata: { id, name: idpId },
        spec: {
          idpId,
          provisioningMode: IdentityAccountProvisioningMode.federated,
        },
      }),
    },
  ];
}

/** The id of the account, asserted present so a message names the row, not `undefined`. */
function idOf(account: IdentityAccount): string {
  const id = account.metadata?.id ?? "";
  assert.notEqual(id, "", "a fixture account must carry an id");
  return id;
}

function subjectsOf(accounts: ReadonlyArray<IdentityAccount>): string[] {
  return accounts.map((account) => account.spec?.idpId ?? "");
}

const CASES: ReadonlyArray<PortContractDeclaration<IdentityAccountStore>> = [
  [
    "every write stores the etag its content gives: a save and a swap",
    async ({ store }) => {
      const account = directAccount({ idpId: "auth0|etag", email: "etag@example.com", firstName: "First" });
      await store.save(clone(IdentityAccountSchema, account));
      const saved = await store.findById(idOf(account));
      assert.ok(saved !== undefined, "the save is read back");
      assert.notEqual(saved.metadata?.etag ?? "", "", "a save stamps the etag");
      assert.equal(saved.metadata?.etag, etagOf(IdentityAccountSchema, saved));
      const read = await store.readForWrite(idOf(account));
      assert.ok(read !== undefined && read.row.spec !== undefined);
      read.row.spec.firstName = "Second";
      assert.equal(await store.swap(idOf(account), read.bytes, read.row), true);
      const swapped = await store.findById(idOf(account));
      assert.ok(swapped !== undefined);
      assert.equal(swapped.metadata?.etag, etagOf(IdentityAccountSchema, swapped), "a swap restamps it");
      assert.notEqual(swapped.metadata?.etag, saved.metadata?.etag);
    },
  ],
  [
    "save then findById round-trips the account",
    async ({ store }) => {
      const account = directAccount({
        idpId: "auth0|alice",
        email: "alice@example.com",
      });
      await store.save(account);
      const found = await store.findById(idOf(account));
      assert.ok(found !== undefined, "a saved account must be readable by id");
      assert.ok(
        equals(IdentityAccountSchema, found, account),
        "findById must return the account exactly as it was saved",
      );
    },
  ],
  [
    "a second save under a held id is DuplicateAccountError, and the first row stands",
    async ({ store }) => {
      const first = directAccount({ idpId: "auth0|bob", firstName: "First" });
      const second = directAccount({
        idpId: "auth0|bob",
        firstName: "Second",
      });
      await store.save(first);
      await assert.rejects(
        store.save(second),
        DuplicateAccountError,
        "save under a held id must raise the exported DuplicateAccountError, never overwrite",
      );
      const standing = await store.findDirectByIdpId("auth0|bob");
      assert.equal(
        standing?.spec?.firstName,
        "First",
        "the first writer's row must stand after a refused duplicate",
      );
    },
  ],
  [
    "findDirectByIdpId answers a direct account by its subject and undefined for an unknown one",
    async ({ store }) => {
      await store.save(directAccount({ idpId: "auth0|carol" }));
      const hit = await store.findDirectByIdpId("auth0|carol");
      assert.equal(
        hit?.metadata?.id,
        accountIdFor("auth0|carol"),
        "the direct account for a subject must be found by that subject",
      );
      assert.equal(
        await store.findDirectByIdpId("auth0|nobody"),
        undefined,
        "an unknown subject must read as undefined, not as an error",
      );
    },
  ],
  [
    "findByIdpId (any mode) answers the same direct account",
    async ({ store }) => {
      await store.save(directAccount({ idpId: "auth0|dave" }));
      assert.equal(
        (await store.findByIdpId("auth0|dave"))?.spec?.idpId,
        "auth0|dave",
        "findByIdpId must answer a direct account by its subject",
      );
      assert.equal(
        await store.findByIdpId("auth0|nobody"),
        undefined,
        "an unknown subject must read as undefined on the any-mode lookup too",
      );
    },
  ],
  [
    "findDirectByEmail is an exact, case-sensitive match on direct accounts",
    async ({ store }) => {
      await store.save(
        directAccount({ idpId: "auth0|erin", email: "erin@example.com" }),
      );
      assert.equal(
        (await store.findDirectByEmail("erin@example.com"))?.spec?.idpId,
        "auth0|erin",
        "the direct account with an email must be found by that exact email",
      );
      assert.equal(
        await store.findDirectByEmail("ERIN@example.com"),
        undefined,
        "the email match is exact: a different case is a different string",
      );
      assert.equal(
        await store.findDirectByEmail("nobody@example.com"),
        undefined,
        "an unknown email must read as undefined",
      );
    },
  ],
  [
    "deleteById removes the row; the subject is free to be provisioned again",
    async ({ store }) => {
      const account = directAccount({ idpId: "auth0|grace" });
      await store.save(account);
      await store.deleteById(idOf(account));
      assert.equal(
        await store.findById(idOf(account)),
        undefined,
        "a deleted account must not be readable by id",
      );
      assert.equal(
        await store.findDirectByIdpId("auth0|grace"),
        undefined,
        "a deleted account must not be readable by subject",
      );
      await assert.doesNotReject(
        store.save(account),
        "the subject of a deleted account must be savable again",
      );
    },
  ],
  [
    "findByIds answers the present ones in request order and skips the unknown",
    async ({ store }) => {
      const heidi = directAccount({ idpId: "auth0|heidi" });
      const ivan = directAccount({ idpId: "auth0|ivan" });
      await store.save(heidi);
      await store.save(ivan);
      const found = await store.findByIds([
        idOf(ivan),
        "ida_00000000000000000000000000",
        idOf(heidi),
      ]);
      assert.deepEqual(
        subjectsOf(found),
        ["auth0|ivan", "auth0|heidi"],
        "findByIds must keep the request's order and skip ids that are not held",
      );
    },
  ],
  [
    "a disconnected store is an infrastructure fault, never 'not found'",
    async (fixture) => {
      await fixture.disconnect();
      await assert.rejects(
        fixture.store.findDirectByIdpId("auth0|anyone"),
        "a subject read on a disconnected store must reject, never read as undefined",
      );
      await assert.rejects(
        fixture.store.findById(accountIdFor("auth0|anyone")),
        "an id read on a disconnected store must reject, never read as undefined",
      );
    },
  ],
  [
    "two concurrent saves of one subject end in fulfilments and DuplicateAccountErrors only, and the winner is readable by subject",
    async ({ store }) => {
      const results = await Promise.allSettled([
        store.save(directAccount({ idpId: "auth0|race", firstName: "A" })),
        store.save(directAccount({ idpId: "auth0|race", firstName: "B" })),
      ]);
      for (const result of results) {
        if (result.status === "rejected") {
          assert.ok(
            result.reason instanceof DuplicateAccountError,
            `a losing concurrent save must fail as DuplicateAccountError, got ${String(result.reason)}`,
          );
        }
      }
      assert.ok(
        results.some((result) => result.status === "fulfilled"),
        "at least one of two concurrent saves must win",
      );
      const winner = await store.findDirectByIdpId("auth0|race");
      assert.equal(
        winner?.metadata?.id,
        accountIdFor("auth0|race"),
        "the winner must be readable by its subject",
      );
    },
  ],
  [
    "no subject lookup answers a federated account: its subject is its federation issuer's",
    async ({ store }) => {
      await store.save(
        federatedAccount({ idpId: "auth0|fed", email: "fed@example.com" }),
      );
      assert.equal(
        await store.findDirectByIdpId("auth0|fed"),
        undefined,
        "the direct-subject lookup must not resolve to a federated account",
      );
      assert.equal(
        await store.findDirectByEmail("fed@example.com"),
        undefined,
        "the direct-email lookup must not resolve to a federated account",
      );
      assert.equal(
        await store.findByIdpId("auth0|fed"),
        undefined,
        "the subject lookup must not resolve to a federated account: a provider chooses its subjects, so one equal to a platform person's or an app user's would otherwise answer for them",
      );
    },
  ],
  [
    "findByIssuerAndIdpId finds a federated row by its provider and subject, and nothing under another provider or subject",
    async ({ store }) => {
      const dana = federatedAccount({ idpId: "okta|dana" });
      await store.save(dana);
      assert.equal(
        (await store.findByIssuerAndIdpId(ACME_OKTA.id, "okta|dana"))
          ?.metadata?.id,
        idOf(dana),
        "the natural key must find the row it names",
      );
      assert.equal(
        await store.findByIssuerAndIdpId(ACME_AZURE.id, "okta|dana"),
        undefined,
        "another provider's subject is another person",
      );
      assert.equal(
        await store.findByIssuerAndIdpId(ACME_OKTA.id, "okta|erin"),
        undefined,
        "an unknown subject answers undefined",
      );
    },
  ],
  [
    "findByIssuerAndIdpId keeps two providers' same subject apart, and never answers a direct row sharing the subject",
    async ({ store }) => {
      await store.save(directAccount({ idpId: "shared|sam" }));
      assert.equal(
        await store.findByIssuerAndIdpId(ACME_OKTA.id, "shared|sam"),
        undefined,
        "a provider's lookup never answers a direct row that shares the subject",
      );
      const viaOkta = federatedAccount({ idpId: "shared|sam", provider: ACME_OKTA });
      const viaAzure = federatedAccount({ idpId: "shared|sam", provider: ACME_AZURE });
      await store.save(viaOkta);
      await store.save(viaAzure);
      assert.equal(
        (await store.findByIssuerAndIdpId(ACME_OKTA.id, "shared|sam"))
          ?.metadata?.id,
        idOf(viaOkta),
      );
      assert.equal(
        (await store.findByIssuerAndIdpId(ACME_AZURE.id, "shared|sam"))
          ?.metadata?.id,
        idOf(viaAzure),
      );
      assert.equal(
        (await store.findDirectByIdpId("shared|sam"))?.metadata?.id,
        accountIdFor("shared|sam"),
        "the direct row keeps answering its own subject beside two federated rows that share it",
      );
    },
  ],
  [
    "findByIssuer answers every row the provider vouches for, in id order, and none of another provider's or a direct row",
    async ({ store }) => {
      const okta = [
        federatedAccount({ idpId: "okta|b" }),
        federatedAccount({ idpId: "okta|a" }),
        federatedAccount({ idpId: "okta|c" }),
      ];
      for (const account of okta) {
        await store.save(account);
      }
      await store.save(federatedAccount({ idpId: "azure|c", provider: ACME_AZURE }));
      await store.save(directAccount({ idpId: "okta|d" }));
      assert.deepEqual(
        (await store.findByIssuer(ACME_OKTA.id)).map(
          (row) => row.metadata?.id,
        ),
        okta.map(idOf).sort(),
        "every row the provider vouches for, ordered by id",
      );
      assert.deepEqual(
        await store.findByIssuer("fis_01hzunknown000000000000000"),
        [],
        "a provider that vouches for nobody answers no row",
      );
    },
  ],
  [
    "an outage is a fault on both federated reads, never 'no account'",
    async ({ store, disconnect }) => {
      await disconnect();
      await assert.rejects(
        store.findByIssuerAndIdpId(ACME_OKTA.id, "okta|dana"),
        "a federated sign-in that read undefined from a broken store would provision a second account",
      );
      await assert.rejects(
        store.findByIssuer(ACME_OKTA.id),
        "a provider's removal that read nothing from a broken store would leave its accounts behind",
      );
    },
  ],
  [
    "findDirectByEmail answers the direct account when federated and app-user rows share its email",
    async ({ store }) => {
      await store.save(
        federatedAccount({ idpId: "okta|shared", email: "shared@example.com" }),
      );
      await store.save(
        appUserAccount({
          idpId: "stgm_pc|acme|shared",
          email: "shared@example.com",
        }),
      );
      await store.save(
        directAccount({ idpId: "auth0|shared", email: "shared@example.com" }),
      );
      assert.equal(
        (await store.findDirectByEmail("shared@example.com"))?.spec?.idpId,
        "auth0|shared",
        "a row of another mode carrying the same email must never hide the direct account",
      );
    },
  ],
  [
    "findDirectByEmail answers the oldest of several direct accounts, by creation then id",
    async ({ store }) => {
      const email = "twice@example.com";
      const newer = new Date("2026-12-22T09:00:00.000Z");
      const older = new Date("2026-11-24T09:00:00.000Z");
      await store.save(
        directAccount({ idpId: "auth0|twice", email, createdAt: newer }),
      );
      // Two rows of one instant, so the id is what decides between them.
      const tied = ["google-oauth2|twice-a", "google-oauth2|twice-b"].map(
        (idpId) => directAccount({ idpId, email, createdAt: older }),
      );
      for (const account of tied) {
        await store.save(account);
      }
      assert.equal(
        (await store.findDirectByEmail(email))?.metadata?.id,
        tied.map(idOf).sort()[0],
        "the oldest account must be answered, never whichever row is read first",
      );
    },
  ],
  [
    "findDirectByEmail answers an account a person can sign in to ahead of an older local one, and the local one alone",
    async ({ store }) => {
      const email = "ada@example.com";
      const local = directAccount({
        idpId: localIdpIdFor(email),
        email,
        createdAt: new Date("2026-10-01T09:00:00.000Z"),
      });
      await store.save(local);
      assert.equal(
        (await store.findDirectByEmail(email))?.metadata?.id,
        idOf(local),
        "a server with no sign-in has only its operator's account, and that is the email's account",
      );
      const first = directAccount({
        idpId: "auth0|ada",
        email,
        createdAt: new Date("2026-11-24T09:00:00.000Z"),
      });
      const second = directAccount({
        idpId: "google-oauth2|ada",
        email,
        createdAt: new Date("2026-12-22T09:00:00.000Z"),
      });
      // The newer one first, so the order of the writes cannot pass for the rule.
      await store.save(second);
      await store.save(first);
      assert.equal(
        (await store.findDirectByEmail(email))?.metadata?.id,
        idOf(first),
        "an account from before sign-in must never hide the one its person signs in to",
      );
    },
  ],
  [
    "findDirectByIdpId and findDirectByEmail never answer an app-user account, while findByIdpId (any mode) does",
    async ({ store }) => {
      await store.save(
        appUserAccount({
          idpId: "stgm_pc|acme|user-7",
          email: "pat@example.com",
        }),
      );
      assert.equal(
        await store.findDirectByIdpId("stgm_pc|acme|user-7"),
        undefined,
        "the direct-subject lookup must not resolve to an account a mint provisioned",
      );
      assert.equal(
        await store.findDirectByEmail("pat@example.com"),
        undefined,
        "the direct-email lookup must not answer an email a platform asserted",
      );
      assert.equal(
        (await store.findByIdpId("stgm_pc|acme|user-7"))?.spec?.provisioningMode,
        IdentityAccountProvisioningMode.app_user,
        "the any-mode subject lookup — the mint's — must answer the app-user account",
      );
    },
  ],
  [
    "findDirectByIdpId and findDirectByEmail never answer a service account, while findByIdpId (any mode) and findByOrg do",
    async ({ store }) => {
      const account = serviceAccount({
        idpId: "stgm_sa|acme|0123456789abcdef",
        email: "ci@example.com",
      });
      await store.save(account);
      assert.equal(
        await store.findDirectByIdpId("stgm_sa|acme|0123456789abcdef"),
        undefined,
        "the direct-subject lookup must not resolve to a service account: it signs in through nothing, so no sign-in's subject may reach it",
      );
      assert.equal(
        await store.findDirectByEmail("ci@example.com"),
        undefined,
        "the direct-email lookup must not answer a service account",
      );
      assert.equal(
        (await store.findByIdpId("stgm_sa|acme|0123456789abcdef"))?.spec
          ?.provisioningMode,
        IdentityAccountProvisioningMode.service_account,
        "the any-mode subject lookup must answer the service account",
      );
      assert.deepEqual(
        (await store.findByOrg("acme")).map(idOf),
        [idOf(account)],
        "the organization's accounts must include its service account: the organization purge reads them there",
      );
    },
  ],
  [
    "findByOrg answers the accounts whose row names the organization, and never a person's own",
    async ({ store }) => {
      await store.save(
        appUserAccount({ idpId: "stgm_pc|acme|user-1", email: "a@example.com" }),
      );
      await store.save(
        appUserAccount({ idpId: "stgm_pc|acme|user-2", email: "b@example.com" }),
      );
      await store.save(
        appUserAccount({
          idpId: "stgm_pc|globex|user-1",
          email: "c@example.com",
          org: "globex",
        }),
      );
      await store.save(directAccount({ idpId: "auth0|person" }));
      assert.deepEqual(
        subjectsOf(await store.findByOrg("acme")).sort(),
        ["stgm_pc|acme|user-1", "stgm_pc|acme|user-2"],
        "the organization's own accounts, and no other organization's or person's",
      );
      assert.deepEqual(await store.findByOrg(""), [], "an empty organization names nothing");
    },
  ],
  [
    "findByIds answers one row per distinct id, in first-occurrence order; an empty request answers an empty list",
    async ({ store }) => {
      const judy = directAccount({ idpId: "auth0|judy" });
      const kim = directAccount({ idpId: "auth0|kim" });
      await store.save(judy);
      await store.save(kim);
      assert.deepEqual(
        subjectsOf(
          await store.findByIds([idOf(kim), idOf(judy), idOf(kim), idOf(judy)]),
        ),
        ["auth0|kim", "auth0|judy"],
        "a repeated id must answer once, at its first position",
      );
      assert.deepEqual(
        await store.findByIds([]),
        [],
        "an empty request must answer an empty list, not a scan",
      );
    },
  ],
  [
    "deleteById of an unknown id resolves",
    async ({ store }) => {
      await assert.doesNotReject(
        store.deleteById(accountIdFor("auth0|nobody")),
        "deleting an id that is not held must resolve, not reject",
      );
    },
  ],
  [
    "save refuses a direct account with an empty idp_id",
    async ({ store }) => {
      await assert.rejects(
        store.save(subjectlessDirectAccount()),
        "a direct account with no subject has no principal and must be refused, never stored",
      );
    },
  ],
  [
    "save and swap refuse an account whose provider ref and federated mode disagree; a row with neither saves",
    async ({ store }) => {
      for (const { shape, account } of mixedShapeAccounts("auth0|mixed")) {
        await assert.rejects(
          store.save(account),
          `save must refuse ${shape}: every lookup reads "federated" from these two fields`,
        );
        assert.equal(
          await store.findById(idOf(account)),
          undefined,
          `a refused save of ${shape} must leave no row`,
        );
      }

      const standing = directAccount({ idpId: "auth0|mixed" });
      await store.save(standing);
      for (const { shape, account } of mixedShapeAccounts("auth0|mixed")) {
        const read = await store.readForWrite(idOf(standing));
        assert.ok(read !== undefined, "the standing account reads for a write");
        await assert.rejects(
          store.swap(idOf(standing), read.bytes, account),
          `swap must refuse turning a stored account into ${shape}`,
        );
      }
      const after = await store.findById(idOf(standing));
      assert.equal(
        after?.spec?.provisioningMode,
        IdentityAccountProvisioningMode.direct,
        "a refused swap must leave the stored row's mode as it was",
      );
      assert.equal(
        after?.spec?.federationIssuerRef,
        undefined,
        "a refused swap must leave the stored row with no provider ref",
      );

      const unmarked = create(IdentityAccountSchema, {
        apiVersion: "iam.stigmer.ai/v1",
        kind: "IdentityAccount",
        metadata: { id: accountIdFor("stgm_guest|acme"), name: "system-guest" },
        spec: { idpId: "stgm_guest|acme" },
      });
      await store.save(unmarked);
      assert.equal(
        (await store.findDirectByIdpId("stgm_guest|acme"))?.metadata?.id,
        idOf(unmarked),
        "a row with neither a provider ref nor a mode (a composition's system account) must save and read as direct",
      );
    },
  ],
  ...guardedPortDeclarations<IdentityAccountStore, IdentityAccount>({
    async seed(store) {
      const account = directAccount({ idpId: "auth0|guarded", firstName: "Gia" });
      await store.save(account);
      return account;
    },
    idOf,
    change(account, value) {
      assert.ok(account.spec, "the saved account carries a spec");
      account.spec.firstName = value;
    },
    changedValueOf: (account) => account.spec?.firstName ?? "",
    async interleave(store, id, value) {
      const read = await store.readForWrite(id);
      assert.ok(read?.row.spec !== undefined, "the interleaving write reads the account");
      read.row.spec.firstName = value;
      assert.equal(await store.swap(id, read.bytes, read.row), true);
    },
    read: (store, id) => store.findById(id),
    remove: (store, id) => store.deleteById(id),
  }),
];

/** The port's cases over `makeFixture`, one fresh fixture per case. */
export function identityAccountStoreContract(
  makeFixture: () => Promise<IdentityAccountStoreContractFixture>,
): ReadonlyArray<IdentityAccountStoreContractCase> {
  return portContractCases(CASES, makeFixture);
}
