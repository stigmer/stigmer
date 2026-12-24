/**
 * Pins `ensureMyIdentityAccount` (`ensure-identity-account.ts`): the ONE
 * first-sign-in flow every surface runs — the console's
 * `useIdentityAccountGate` delegates to it, the CLI's `auth whoami` and
 * `auth login` call it — so a platform builder embedding Stigmer gets the
 * same flow as a first-class import.
 *
 *   1. whoAmI answers → the account, `created: false`; nothing else is
 *      called;
 *   2. whoAmI is NOT_FOUND → `onProvisioning` fires once (the hook's
 *      "provisioning" state), provisionMyAccount runs, the created account
 *      comes back with `created: true`;
 *   3. any other whoAmI error propagates untouched (UNAUTHENTICATED,
 *      UNAVAILABLE, a network fault) — the caller's error UX owns it;
 *   4. a provisionMyAccount failure propagates untouched (UNAVAILABLE when
 *      the issuer's userinfo is down is the documented arm).
 *
 * And `getExistingAccount`, the one reader of the refusal a person whose email
 * already has an account gets: the account's date when the server gave one,
 * and null for every other error.
 *
 * The doubles reject with `StigmerError`, the vocabulary the real
 * `IdentityAccountClient` speaks (every RPC failure passes through
 * `wrapError`), so `isNotFound` — the SDK's one classifier — is what the
 * helper is proven against.
 */
import { Code, ConnectError } from "@connectrpc/connect";
import { ErrorInfoSchema } from "@stigmer/apis/google/rpc/error_details_pb";
import { create } from "@bufbuild/protobuf";
import {
  IdentityAccountSchema,
  type IdentityAccount,
} from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/api_pb";
import { describe, expect, it } from "vitest";

import {
  ensureMyIdentityAccount,
  getExistingAccount,
  type IdentityAccountLane,
} from "../ensure-identity-account";
import { StigmerError, wrapError } from "../gen/errors";

interface Calls {
  whoAmI: number;
  provisionMyAccount: number;
}

function clientWith(behaviour: {
  whoAmI: () => Promise<IdentityAccount>;
  provisionMyAccount?: () => Promise<IdentityAccount>;
}): { client: { identityAccount: IdentityAccountLane }; calls: Calls } {
  const calls: Calls = { whoAmI: 0, provisionMyAccount: 0 };
  const client = {
    identityAccount: {
      whoAmI: () => {
        calls.whoAmI += 1;
        return behaviour.whoAmI();
      },
      provisionMyAccount: () => {
        calls.provisionMyAccount += 1;
        return (
          behaviour.provisionMyAccount ??
          (() => Promise.reject(new Error("must not be called")))
        )();
      },
    },
  };
  return { client, calls };
}

const EXISTING = create(IdentityAccountSchema, {
  metadata: { id: "ida_existing" },
  spec: { idpId: "auth0|existing" },
});
const CREATED = create(IdentityAccountSchema, {
  metadata: { id: "ida_created" },
  spec: { idpId: "auth0|created" },
});

const NOT_FOUND = () =>
  new StigmerError(
    "not-found",
    "Identity account not found for the authenticated user",
    Code.NotFound,
  );

describe("ensureMyIdentityAccount", () => {
  it("answers the existing account without provisioning", async () => {
    const { client, calls } = clientWith({
      whoAmI: () => Promise.resolve(EXISTING),
    });
    const result = await ensureMyIdentityAccount(client);
    expect(result).toEqual({ account: EXISTING, created: false });
    expect(calls).toEqual({ whoAmI: 1, provisionMyAccount: 0 });
  });

  it("provisions on NOT_FOUND, telling the caller once that it is provisioning", async () => {
    const { client, calls } = clientWith({
      whoAmI: () => Promise.reject(NOT_FOUND()),
      provisionMyAccount: () => Promise.resolve(CREATED),
    });
    let provisioning = 0;
    const result = await ensureMyIdentityAccount(client, {
      onProvisioning: () => (provisioning += 1),
    });
    expect(result).toEqual({ account: CREATED, created: true });
    expect(provisioning).toBe(1);
    expect(calls).toEqual({ whoAmI: 1, provisionMyAccount: 1 });
  });

  it("does not fire onProvisioning when the account already exists", async () => {
    const { client } = clientWith({ whoAmI: () => Promise.resolve(EXISTING) });
    let provisioning = 0;
    await ensureMyIdentityAccount(client, {
      onProvisioning: () => (provisioning += 1),
    });
    expect(provisioning).toBe(0);
  });

  it("propagates any other whoAmI error untouched — only NOT_FOUND means 'provision me'", async () => {
    const unauthenticated = new StigmerError(
      "unauthenticated",
      "authentication token missing",
      Code.Unauthenticated,
    );
    const { client, calls } = clientWith({
      whoAmI: () => Promise.reject(unauthenticated),
    });
    await expect(ensureMyIdentityAccount(client)).rejects.toBe(unauthenticated);
    expect(calls.provisionMyAccount).toBe(0);

    // A value that is not a StigmerError at all (a lane double that does
    // not wrap, a transport fault) is also "any other error": propagated
    // as the same object, never classified as "provision me".
    const network = new TypeError("Load failed");
    const offline = clientWith({ whoAmI: () => Promise.reject(network) });
    await expect(ensureMyIdentityAccount(offline.client)).rejects.toBe(network);
  });

  it("propagates a provisioning failure untouched (the issuer's userinfo down is UNAVAILABLE)", async () => {
    const unavailable = new StigmerError(
      "unavailable",
      "Failed to fetch user profile from identity provider: userinfo answered 503",
      Code.Unavailable,
    );
    const { client } = clientWith({
      whoAmI: () => Promise.reject(NOT_FOUND()),
      provisionMyAccount: () => Promise.reject(unavailable),
    });
    await expect(ensureMyIdentityAccount(client)).rejects.toBe(unavailable);
  });
});

describe("getExistingAccount", () => {
  /** The refusal as the SDK's client throws it: the server's error, wrapped. */
  const refusal = (reason: string, metadata: Record<string, string>) =>
    wrapError(
      new ConnectError(
        "This email already has a Stigmer account",
        Code.FailedPrecondition,
        undefined,
        [
          {
            desc: ErrorInfoSchema,
            value: { reason, domain: "stigmer.ai", metadata },
          },
        ],
      ),
    );

  it("answers when the older account was made", () => {
    expect(
      getExistingAccount(
        refusal("EMAIL_HAS_ACCOUNT", {
          created_at: "2026-11-24T10:11:12.000Z",
        }),
      ),
    ).toEqual({ createdAt: new Date("2026-11-24T10:11:12.000Z") });
  });

  it.each([[{}], [{ created_at: "" }], [{ created_at: "last month" }]])(
    "still recognizes the refusal when the server gave no date it can read: %j",
    (metadata: Record<string, string>) => {
      expect(
        getExistingAccount(refusal("EMAIL_HAS_ACCOUNT", metadata)),
      ).toEqual({});
    },
  );

  it.each([
    ["another reason", refusal("ORGANIZATION_LIMIT_REACHED", {})],
    [
      "a refusal with no reason",
      new StigmerError("failed-precondition", "no", Code.FailedPrecondition),
    ],
    ["a transport fault", new TypeError("Load failed")],
    ["nothing", undefined],
  ])("answers null for %s", (_case, error) => {
    expect(getExistingAccount(error)).toBeNull();
  });
});
