/**
 * Pins direct-account self-provisioning (provisioning.ts), the cloud's
 * `provisionDirectAccount` flow (its iam/account/provisioning.ts header,
 * steps 1 to 3) as OSS core, over a fake IdentityAccountStore and an
 * injected UserInfoClient — no network, and no store driver but for the one
 * case whose answer is the store's choice between two accounts:
 *
 *   1. idempotent early return when the subject already has an account
 *      (no create, no userinfo call);
 *   2. the profile comes from the userinfo endpoint of the ISSUER THAT
 *      VOUCHED for the token (caller.issuer), fetched
 *      with the caller's own access token, for every token-bearing caller
 *      — the cloud's posture, one path, given_name/family_name as the IdP
 *      states them (a claims shortcut that split `name` into two would be
 *      guesswork). A caller with no issuer
 *      never dials out: its profile is what the CallerIdentity carries;
 *   3. create through the ONE create path the domain owns (the same path
 *      the create RPC's chain runs, so the tuple lifecycle and the
 *      provisioning slot fire for both); a first-login race resolves the
 *      winner by subject whatever the failure's shape;
 *   4. before that create, the question: a confirmed email another account
 *      a person signs in to already has is refused with EMAIL_HAS_ACCOUNT
 *      and that account's date, unless the person asked for a separate one
 *      or a role already waits for the account being made. Everything the
 *      question must not catch is a case here.
 *
 * The answer says whether THIS call created the row (`created`): the early
 * return and the race loser answer false, so a rule
 * keyed on first provisioning (the membership rules) runs exactly once per
 * account and never on the idempotent path.
 *
 * Step 4 of the cloud's flow (the organization it creates at sign-up) is
 * not core: it fires on `identity-account-provision:post-persist` in the
 * composition.
 */
import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError } from "@connectrpc/connect";
import { describe, expect, it } from "vitest";

import type { IdentityAccount } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/api_pb";
import { IdentityAccountSchema } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/api_pb";
import { IdentityAccountProvisioningMode } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/enum_pb";
import { ErrorInfoSchema } from "@stigmer/apis/google/rpc/error_details_pb";

import type { CallerIdentity } from "../../../extensions/identity.js";
import { tempStore } from "../../../store/sqlite/__tests__/support.js";
import { accountIdFor, localIdpIdFor } from "../constants.js";
import {
  UserInfoFetchError,
  newDirectAccountProvisioner,
} from "../provisioning.js";
import type {
  CreateAccountInput,
  UserInfoClient,
  UserProfile,
} from "../provisioning.js";
import { newResourceIdentityAccountStore } from "../resource-store.js";
import type { IdentityAccountStore } from "../store.js";
import { fakeIdentityAccountStore as fakeAccounts } from "./support.js";

/** The one create path, as the test sees it: derive, save, return. */
function fakeCreatePath(accounts: IdentityAccountStore) {
  const calls: CreateAccountInput[] = [];
  return {
    calls,
    async createAccount(
      input: CreateAccountInput,
      _caller: CallerIdentity,
    ): Promise<IdentityAccount> {
      calls.push(input);
      const account = create(IdentityAccountSchema, {
        apiVersion: "iam.stigmer.ai/v1",
        kind: "IdentityAccount",
        metadata: { id: accountIdFor(input.spec.idpId), name: input.name },
        spec: input.spec,
      });
      await accounts.save(account);
      return account;
    },
  };
}

/** Records every `[issuer, token]` the provisioner asks about. */
function fakeUserInfo(
  profile: UserProfile | Error,
): UserInfoClient & { calls: Array<[string, string]>; tokens: string[] } {
  const calls: Array<[string, string]> = [];
  return {
    calls,
    get tokens() {
      return calls.map(([, token]) => token);
    },
    async fetchUserProfile(issuer, accessToken) {
      calls.push([issuer, accessToken]);
      if (profile instanceof Error) throw profile;
      return profile;
    },
  };
}

const PROFILE: UserProfile = {
  email: "alice@example.com",
  emailVerified: false,
  firstName: "Alice",
  lastName: "Liddell",
  pictureUrl: "https://img.example/alice.png",
};

function oidcCaller(sub: string): CallerIdentity {
  return {
    identityId: sub,
    callerClass: "user",
    issuer: "https://issuer.test",
    rawToken: `token-for-${sub}`,
  };
}

const operatorCaller: CallerIdentity = {
  identityId: "operator@example.com",
  callerClass: "user",
  issuer: "",
  rawToken: "",
  email: "operator@example.com",
  displayName: "The Operator",
};

describe("provisionDirectAccount", () => {
  it("returns the existing account for a held subject without creating or dialling out", async () => {
    const accounts = fakeAccounts();
    const path = fakeCreatePath(accounts);
    const userInfo = fakeUserInfo(PROFILE);
    const provisioner = newDirectAccountProvisioner({
      accounts,
      createAccount: path.createAccount,
      userInfo,
      holdsOrganizationRole: async () => false,
    });
    const first = await provisioner.provisionDirectAccount(
      "auth0|alice",
      oidcCaller("auth0|alice"),
    );
    const second = await provisioner.provisionDirectAccount(
      "auth0|alice",
      oidcCaller("auth0|alice"),
    );

    expect(second.account).toEqual(first.account);
    expect(first.created, "the first call created the row").toBe(true);
    expect(second.created, "the second call found it").toBe(false);
    expect(path.calls).toHaveLength(1);
    expect(userInfo.tokens).toEqual(["token-for-auth0|alice"]);
  });

  it("a token-bearing caller's profile comes from the vouching issuer's userinfo with the caller's own token", async () => {
    const accounts = fakeAccounts();
    const path = fakeCreatePath(accounts);
    const userInfo = fakeUserInfo(PROFILE);
    const provisioner = newDirectAccountProvisioner({
      accounts,
      createAccount: path.createAccount,
      userInfo,
      holdsOrganizationRole: async () => false,
    });
    const { account } = await provisioner.provisionDirectAccount(
      "auth0|alice",
      oidcCaller("auth0|alice"),
    );

    expect(userInfo.calls).toEqual([
      ["https://issuer.test", "token-for-auth0|alice"],
    ]);
    expect(account.metadata?.id).toBe(accountIdFor("auth0|alice"));
    expect(account.metadata?.name).toBe("alice@example.com");
    expect(account.spec).toMatchObject({
      idpId: "auth0|alice",
      email: "alice@example.com",
      firstName: "Alice",
      lastName: "Liddell",
      pictureUrl: "https://img.example/alice.png",
      provisioningMode: IdentityAccountProvisioningMode.direct,
      isMachineAccount: false,
    });
  });

  it("a userinfo failure is UserInfoFetchError (the handler's UNAVAILABLE arm) and nothing is created", async () => {
    const accounts = fakeAccounts();
    const path = fakeCreatePath(accounts);
    const provisioner = newDirectAccountProvisioner({
      accounts,
      createAccount: path.createAccount,
      userInfo: fakeUserInfo(new Error("userinfo answered 503")),
      holdsOrganizationRole: async () => false,
    });

    await expect(
      provisioner.provisionDirectAccount("auth0|bob", oidcCaller("auth0|bob")),
    ).rejects.toBeInstanceOf(UserInfoFetchError);
    expect(path.calls).toHaveLength(0);
    expect(accounts.rows.size).toBe(0);
  });

  it("a caller with no issuer never dials out — its profile is what the identity carries", async () => {
    const accounts = fakeAccounts();
    const path = fakeCreatePath(accounts);
    const userInfo = fakeUserInfo(new Error("must not be called"));
    const provisioner = newDirectAccountProvisioner({
      accounts,
      createAccount: path.createAccount,
      userInfo,
      holdsOrganizationRole: async () => false,
    });
    const { account } = await provisioner.provisionDirectAccount(
      "local|operator@example.com",
      operatorCaller,
    );

    expect(userInfo.tokens).toEqual([]);
    expect(account.metadata?.name).toBe("The Operator");
    expect(account.spec?.email).toBe("operator@example.com");
    expect(account.spec?.idpId).toBe("local|operator@example.com");
  });

  it("a machine subject (…@clients) is flagged is_machine_account by the backend", async () => {
    const accounts = fakeAccounts();
    const path = fakeCreatePath(accounts);
    const provisioner = newDirectAccountProvisioner({
      accounts,
      createAccount: path.createAccount,
      userInfo: fakeUserInfo({ ...PROFILE, email: "" }),
      holdsOrganizationRole: async () => false,
    });
    const { account } = await provisioner.provisionDirectAccount(
      "abc123@clients",
      oidcCaller("abc123@clients"),
    );
    expect(account.spec?.isMachineAccount).toBe(true);
  });

  it("the first-login race resolves to the winner by subject whatever the failure's shape", async () => {
    const accounts = fakeAccounts();
    const path = fakeCreatePath(accounts);
    // The create path loses the race to a row that appears underneath it.
    const winner = create(IdentityAccountSchema, {
      metadata: { id: accountIdFor("auth0|carol"), name: "carol@example.com" },
      spec: { idpId: "auth0|carol", email: "carol@example.com" },
    });
    const provisioner = newDirectAccountProvisioner({
      accounts,
      async createAccount(input, caller) {
        await accounts.save(winner);
        return path.createAccount(input, caller);
      },
      userInfo: fakeUserInfo(PROFILE),
      holdsOrganizationRole: async () => false,
    });

    const resolved = await provisioner.provisionDirectAccount(
      "auth0|carol",
      oidcCaller("auth0|carol"),
    );
    expect(resolved.account).toEqual(winner);
    expect(resolved.created, "the loser did not create the row").toBe(false);
    expect(accounts.rows.size).toBe(1);
  });

  it("a create failure with no winner behind it propagates as the infrastructure fault it is", async () => {
    const accounts = fakeAccounts();
    const provisioner = newDirectAccountProvisioner({
      accounts,
      async createAccount() {
        throw new Error("store is on fire");
      },
      userInfo: fakeUserInfo(PROFILE),
      holdsOrganizationRole: async () => false,
    });
    await expect(
      provisioner.provisionDirectAccount(
        "auth0|dave",
        oidcCaller("auth0|dave"),
      ),
    ).rejects.toThrow("store is on fire");
  });

  it("two concurrent first logins for one subject end in one row and one answer", async () => {
    const accounts = fakeAccounts();
    const path = fakeCreatePath(accounts);
    const provisioner = newDirectAccountProvisioner({
      accounts,
      createAccount: path.createAccount,
      userInfo: fakeUserInfo(PROFILE),
      holdsOrganizationRole: async () => false,
    });

    const [a, b] = await Promise.all([
      provisioner.provisionDirectAccount(
        "auth0|erin",
        oidcCaller("auth0|erin"),
      ),
      provisioner.provisionDirectAccount(
        "auth0|erin",
        oidcCaller("auth0|erin"),
      ),
    ]);

    expect(a.account.metadata?.id).toBe(accountIdFor("auth0|erin"));
    expect(b.account.metadata?.id).toBe(a.account.metadata?.id);
    expect(accounts.rows.size).toBe(1);
    expect(
      [a.created, b.created].filter(Boolean),
      "exactly one of the two created the row",
    ).toHaveLength(1);
  });
});

describe("provisionDirectAccount, when the email already has an account", () => {
  const CONFIRMED: UserProfile = { ...PROFILE, emailVerified: true };
  const NEW_SUB = "google-oauth2|alice";

  /** An account already held under `idpId` with Alice's email, made on `madeOn`. */
  function held(idpId: string, madeOn?: string): IdentityAccount {
    return create(IdentityAccountSchema, {
      metadata: { id: accountIdFor(idpId) },
      spec: {
        idpId,
        email: PROFILE.email,
        provisioningMode: IdentityAccountProvisioningMode.direct,
      },
      ...(madeOn === undefined
        ? {}
        : {
            status: {
              audit: {
                specAudit: { createdAt: timestampFromDate(new Date(madeOn)) },
              },
            },
          }),
    });
  }

  function provisionerOver(options: {
    readonly profile?: UserProfile;
    readonly held?: IdentityAccount;
    readonly roleWaitsFor?: string;
  }) {
    const accounts = fakeAccounts();
    if (options.held !== undefined) {
      accounts.rows.set(options.held.metadata?.id ?? "", options.held);
    }
    const path = fakeCreatePath(accounts);
    const provisioner = newDirectAccountProvisioner({
      accounts,
      createAccount: path.createAccount,
      userInfo: fakeUserInfo(options.profile ?? CONFIRMED),
      holdsOrganizationRole: async (accountId) =>
        accountId === options.roleWaitsFor,
    });
    return { provisioner, path };
  }

  it("refuses with the reason and the older account's date, and creates nothing", async () => {
    const { provisioner, path } = provisionerOver({
      held: held("auth0|alice", "2026-11-24T10:11:12.000Z"),
    });
    const refusal = ConnectError.from(
      await provisioner
        .provisionDirectAccount(NEW_SUB, oidcCaller(NEW_SUB))
        .catch((e: unknown) => e),
    );
    expect(refusal.code).toBe(Code.FailedPrecondition);
    expect(refusal.rawMessage).toContain("made on 2026-11-24.");
    expect(refusal.findDetails(ErrorInfoSchema)[0]).toMatchObject({
      reason: "EMAIL_HAS_ACCOUNT",
      metadata: { created_at: "2026-11-24T10:11:12.000Z" },
    });
    expect(path.calls).toEqual([]);
  });

  it("asks about the account the person signs in to when a local one from before sign-in is older", async () => {
    // Over the real store: which of the two accounts answers is its choice.
    const { store, cleanup } = tempStore();
    try {
      const accounts = newResourceIdentityAccountStore(store);
      await accounts.save(
        held(localIdpIdFor(PROFILE.email), "2026-10-01T09:00:00.000Z"),
      );
      await accounts.save(held("auth0|alice", "2026-11-24T10:11:12.000Z"));
      const path = fakeCreatePath(accounts);
      const provisioner = newDirectAccountProvisioner({
        accounts,
        createAccount: path.createAccount,
        userInfo: fakeUserInfo(CONFIRMED),
        holdsOrganizationRole: async () => false,
      });
      const refusal = ConnectError.from(
        await provisioner
          .provisionDirectAccount(NEW_SUB, oidcCaller(NEW_SUB))
          .catch((e: unknown) => e),
      );
      expect(refusal.findDetails(ErrorInfoSchema)[0]).toMatchObject({
        reason: "EMAIL_HAS_ACCOUNT",
        metadata: { created_at: "2026-11-24T10:11:12.000Z" },
      });
      expect(path.calls).toEqual([]);
    } finally {
      await cleanup();
    }
  });

  it("still refuses when the older account carries no creation stamp, naming no date", async () => {
    const { provisioner } = provisionerOver({ held: held("auth0|alice") });
    const refusal = ConnectError.from(
      await provisioner
        .provisionDirectAccount(NEW_SUB, oidcCaller(NEW_SUB))
        .catch((e: unknown) => e),
    );
    expect(refusal.rawMessage).toMatch(
      /^This email already has a Stigmer account\. /,
    );
    expect(refusal.findDetails(ErrorInfoSchema)[0]?.metadata).toEqual({});
  });

  it.each([
    [
      "the email is not confirmed",
      { profile: PROFILE, held: held("auth0|alice") },
    ],
    [
      "the profile has no email",
      {
        profile: { ...CONFIRMED, email: "" },
        held: create(IdentityAccountSchema, {
          metadata: { id: "ida_no_email" },
          spec: { idpId: "auth0|no-email" },
        }),
      },
    ],
    ["no account has the email", {}],
    [
      "the older account is a laptop's own, which nobody signs in as",
      { held: held("local|alice@example.com") },
    ],
    [
      "the account about to be made already holds a role on an organization",
      { held: held("auth0|alice"), roleWaitsFor: accountIdFor(NEW_SUB) },
    ],
  ])("creates when %s", async (_case, options) => {
    const { provisioner } = provisionerOver(options);
    const { created } = await provisioner.provisionDirectAccount(
      NEW_SUB,
      oidcCaller(NEW_SUB),
    );
    expect(created).toBe(true);
  });

  it("creates when the person asked for a separate account", async () => {
    const { provisioner } = provisionerOver({ held: held("auth0|alice") });
    const { account, created } = await provisioner.provisionDirectAccount(
      NEW_SUB,
      oidcCaller(NEW_SUB),
      { separate: true },
    );
    expect(created).toBe(true);
    expect(account.metadata?.id).toBe(accountIdFor(NEW_SUB));
  });

  it("a first sign-in that lost its own race is answered its account, never asked about it", async () => {
    // The row lands after the subject lookup and before the email lookup.
    const accounts = fakeAccounts();
    const path = fakeCreatePath(accounts);
    const provisioner = newDirectAccountProvisioner({
      accounts,
      createAccount: path.createAccount,
      userInfo: {
        async fetchUserProfile() {
          accounts.rows.set(accountIdFor(NEW_SUB), held(NEW_SUB));
          return CONFIRMED;
        },
      },
      holdsOrganizationRole: async () => false,
    });
    const { account, created } = await provisioner.provisionDirectAccount(
      NEW_SUB,
      oidcCaller(NEW_SUB),
    );
    expect(account.metadata?.id).toBe(accountIdFor(NEW_SUB));
    expect(created).toBe(false);
  });
});
