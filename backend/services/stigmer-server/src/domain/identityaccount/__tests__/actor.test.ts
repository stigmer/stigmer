/**
 * Pins the identity-account domain's one rule for naming a person
 * (actor.ts), which every audit stamp built from a row, getActorInfo and
 * the access listings share (stigmer/stigmer#1226):
 *
 *   - `accountDisplayName`: first + last, then either alone, then the
 *     account's own name, then its email, so the trusted-local operator
 *     reads as the name it configured and a provisioned person as their
 *     provider's name, or their address when the provider gave none;
 *   - `auditActorOfAccount`: the contract-shaped actor a row answers
 *     for, carrying that same display name beside the id, avatar and
 *     email, and empty strings (never a stand-in) where the row is empty;
 *   - `principalOf`: the account id with the row's email and person name
 *     (first and last), which a credential's claims never override; a
 *     claimed name comes before the account's own name and email, which
 *     are labels (a provisioned account is named by its email); an empty
 *     result left out, and a row with no id a loud fault rather than a
 *     `""` principal;
 *   - both constructions built on it (`accountAsCaller`,
 *     `accountAsRunnerCaller`) carry the same principal;
 *   - an organization's service account is never a `user`:
 *     `accountAsCaller` of its row is class `service_account`, bound to
 *     its organization (`metadata.org`) and named by its one name
 *     (`metadata.name`), so a lane acting as a row's creator keeps it in
 *     its organization; `serviceAccountCallerOf` answers nothing for any
 *     other row and refuses a service-account row with no organization or
 *     no id, which no organization could bind.
 */
import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";

import { IdentityAccountSchema } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/api_pb";
import type { IdentityAccount } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/api_pb";
import { IdentityAccountProvisioningMode } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/enum_pb";

import {
  accountAsCaller,
  accountAsRunnerCaller,
  accountDisplayName,
  auditActorOfAccount,
  isServiceAccount,
  principalOf,
  serviceAccountCallerOf,
} from "../actor.js";

function account(fields: {
  id?: string;
  name?: string;
  email?: string;
  firstName?: string;
  lastName?: string;
}): IdentityAccount {
  return create(IdentityAccountSchema, {
    metadata: { id: fields.id ?? "ida_ada", name: fields.name ?? "" },
    spec: {
      idpId: "auth0|ada",
      email: fields.email ?? "",
      firstName: fields.firstName ?? "",
      lastName: fields.lastName ?? "",
    },
  });
}

describe("accountDisplayName", () => {
  it.each([
    [
      "first and last",
      { firstName: "Ada", lastName: "Lovelace", name: "ada@example.com" },
      "Ada Lovelace",
    ],
    ["first alone", { firstName: "Ada", name: "ada@example.com" }, "Ada"],
    [
      "last alone",
      { lastName: "Lovelace", name: "ada@example.com" },
      "Lovelace",
    ],
    [
      "the account's own name (the laptop operator's configured name)",
      { name: "The Operator", email: "op@example.com" },
      "The Operator",
    ],
    [
      "the email, when nothing else names the account",
      { email: "ada@example.com" },
      "ada@example.com",
    ],
    ["nothing, when the row names no one", {}, ""],
  ])("%s", (_case, fields, expected) => {
    expect(accountDisplayName(account(fields))).toBe(expected);
  });
});

describe("auditActorOfAccount", () => {
  it("is the row's id, avatar and email with the one display-name rule", () => {
    const row = account({
      id: "ida_ada",
      firstName: "Ada",
      lastName: "Lovelace",
      name: "ada@example.com",
      email: "ada@example.com",
    });
    row.spec!.pictureUrl = "https://example.com/ada.png";
    const actor = auditActorOfAccount(row);
    expect(actor.id).toBe("ida_ada");
    expect(actor.displayName).toBe("Ada Lovelace");
    expect(actor.email).toBe("ada@example.com");
    expect(actor.avatar).toBe("https://example.com/ada.png");
  });

  it("names a person with no name by their email", () => {
    const actor = auditActorOfAccount(account({ email: "ada@example.com" }));
    expect(actor.displayName).toBe("ada@example.com");
  });

  it("leaves what the row lacks empty, never a stand-in such as the id", () => {
    const actor = auditActorOfAccount(account({ id: "ida_nobody" }));
    expect(actor.id).toBe("ida_nobody");
    expect(actor.displayName).toBe("");
    expect(actor.email).toBe("");
    expect(actor.avatar).toBe("");
  });
});

describe("principalOf", () => {
  it("is the account id with the row's email and display name", () => {
    expect(
      principalOf(
        account({
          email: "ada@example.com",
          firstName: "Ada",
          lastName: "Lovelace",
        }),
      ),
    ).toEqual({
      identityId: "ida_ada",
      email: "ada@example.com",
      displayName: "Ada Lovelace",
    });
  });

  it("the row's email and person name win over a claim", () => {
    expect(
      principalOf(
        account({
          email: "ada@example.com",
          firstName: "Ada",
          lastName: "Lovelace",
        }),
        { email: "stale@example.com", displayName: "Stale Name" },
      ),
    ).toEqual({
      identityId: "ida_ada",
      email: "ada@example.com",
      displayName: "Ada Lovelace",
    });
  });

  it("a claimed name comes before the account's own name and email, which are labels rather than a name", () => {
    expect(
      principalOf(
        account({ email: "ada@example.com", name: "ada@example.com" }),
        { displayName: "Ada Lovelace" },
      ),
    ).toEqual({
      identityId: "ida_ada",
      email: "ada@example.com",
      displayName: "Ada Lovelace",
    });
    expect(
      principalOf(
        account({ email: "ada@example.com", name: "ada@example.com" }),
      ),
    ).toEqual({
      identityId: "ida_ada",
      email: "ada@example.com",
      displayName: "ada@example.com",
    });
  });

  it("a claim fills only what the row leaves empty", () => {
    expect(
      principalOf(account({ firstName: "Ada" }), {
        email: "ada@example.com",
        displayName: "Countess",
      }),
    ).toEqual({
      identityId: "ida_ada",
      email: "ada@example.com",
      displayName: "Ada",
    });
    expect(principalOf(account({}), { displayName: "Countess" })).toEqual({
      identityId: "ida_ada",
      displayName: "Countess",
    });
  });

  it("leaves out a field nothing fills", () => {
    expect(principalOf(account({}), { email: "", displayName: "" })).toEqual({
      identityId: "ida_ada",
    });
  });

  it("a row with no id is a loud fault, never a '' principal", () => {
    expect(() =>
      principalOf(account({ id: "", email: "ada@example.com" })),
    ).toThrow(/no id/);
  });
});

describe("the constructions built on principalOf", () => {
  const ada = account({
    email: "ada@example.com",
    firstName: "Ada",
    lastName: "Lovelace",
  });

  it("accountAsCaller is the in-process user with the same principal", () => {
    expect(accountAsCaller(ada)).toEqual({
      identityId: "ida_ada",
      email: "ada@example.com",
      displayName: "Ada Lovelace",
      callerClass: "user",
      issuer: "",
      rawToken: "",
    });
  });

  it("accountAsRunnerCaller is the runner with the same principal and its credential", () => {
    expect(accountAsRunnerCaller(ada, "run-token")).toEqual({
      identityId: "ida_ada",
      email: "ada@example.com",
      displayName: "Ada Lovelace",
      callerClass: "runner",
      issuer: "",
      rawToken: "run-token",
    });
  });
});

describe("an organization's service account as a caller", () => {
  function serviceAccountRow(fields: {
    id?: string;
    name?: string;
    org?: string;
  }) {
    return create(IdentityAccountSchema, {
      metadata: {
        id: fields.id ?? "ida_ci",
        name: fields.name ?? "ci-deploy",
        org: fields.org ?? "org_acme",
      },
      spec: {
        idpId: "stgm_sa|org_acme|0123",
        provisioningMode: IdentityAccountProvisioningMode.service_account,
      },
    });
  }

  it("accountAsCaller of a service-account row is class service_account, bound to its organization, named by its one name", () => {
    expect(accountAsCaller(serviceAccountRow({}))).toEqual({
      identityId: "ida_ci",
      displayName: "ci-deploy",
      callerClass: "service_account",
      boundOrg: "org_acme",
      issuer: "",
      rawToken: "",
    });
  });

  it("accountAsCaller of a person is unchanged: a user with no bound organization", () => {
    const person = account({ email: "ada@example.com", firstName: "Ada" });
    const caller = accountAsCaller(person);
    expect(caller.callerClass).toBe("user");
    expect(caller.boundOrg).toBeUndefined();
  });

  it("serviceAccountCallerOf answers nothing for a row in any other mode", () => {
    for (const mode of [
      IdentityAccountProvisioningMode.direct,
      IdentityAccountProvisioningMode.app_user,
      IdentityAccountProvisioningMode.federated,
      IdentityAccountProvisioningMode.identity_account_provisioning_mode_unspecified,
    ]) {
      const row = serviceAccountRow({});
      row.spec!.provisioningMode = mode;
      expect(isServiceAccount(row)).toBe(false);
      expect(serviceAccountCallerOf(row)).toBeUndefined();
    }
  });

  it("serviceAccountCallerOf leaves the display name out when the row carries no name", () => {
    expect(serviceAccountCallerOf(serviceAccountRow({ name: "" }))).toEqual({
      identityId: "ida_ci",
      callerClass: "service_account",
      boundOrg: "org_acme",
    });
  });

  it("a service-account row with no organization is a loud fault, never an unbound caller", () => {
    expect(() =>
      serviceAccountCallerOf(serviceAccountRow({ org: "" })),
    ).toThrow(/carries no organization/);
    expect(() => accountAsCaller(serviceAccountRow({ org: "" }))).toThrow(
      /carries no organization/,
    );
  });

  it("a service-account row with no id is a loud fault too", () => {
    expect(() => serviceAccountCallerOf(serviceAccountRow({ id: "" }))).toThrow(
      /carries no organization/,
    );
  });
});
