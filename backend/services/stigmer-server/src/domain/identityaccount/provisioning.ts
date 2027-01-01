/**
 * Direct-account self-provisioning (the cloud's former
 * iam/account/provisioning.ts steps 1 to 3 as OSS core): the console, the
 * CLI and the React hook call provisionMyAccount when whoAmI answers
 * NOT_FOUND on a first sign-in, and the caller's OWN authenticated request
 * drives provisioning synchronously — no webhook, no external trigger.
 *
 * The flow:
 *   1. Idempotent early return when the subject already has an account
 *      (a primary-key read of the derived id; no userinfo call).
 *   2. The profile. A token-bearing caller's comes from the userinfo
 *      endpoint of the issuer that vouched for the token, fetched with the
 *      caller's own access token — the token goes only where it came
 *      from. One path for every issuer: `given_name` and
 *      `family_name` as the IdP states them, where splitting a `name`
 *      claim would be guesswork. A caller with no issuer (the trusted-local
 *      operator) never dials out: its profile is what the CallerIdentity
 *      carries.
 *   3. The question, before a second account. Someone who signs in a new
 *      way (Google one day, a password the next) has a new subject, so
 *      step 1 finds nothing and a create would hand them an empty account
 *      that reads as a lost organization. When the issuer confirmed their
 *      email and another account a person signs in to already has it, the
 *      call is refused with EMAIL_HAS_ACCOUNT and that account's date, and
 *      nothing is written; the person signs in the first way, or asks for
 *      a separate account (provisionMySeparateAccount, `separate` here),
 *      which skips the question. The accounts are never joined: an email
 *      alone is not proof enough to hand over an organization. What the
 *      question must not catch:
 *        - an unconfirmed email, or none: answering would tell a stranger
 *          that an address has an account;
 *        - an account that is a laptop's own (`local|`), which nobody can
 *          sign in to. The store answers one only when the email has no
 *          other (store.ts), so an account from before sign-in was turned
 *          on never hides the real one;
 *        - an account that already holds a role on an organization before
 *          it exists, as an accepted invitation gives: sending that person
 *          to their other account would strand the role.
 *      Only the new sign-in's email needs proof. The older account's may
 *      be unconfirmed, which is why going on without it is always offered:
 *      otherwise whoever once typed an address could lock its owner out.
 *   4. Create through the ONE create path the domain owns — the same chain
 *      the create RPC runs, so the tuple lifecycle fires for both — AS the
 *      caller: the account is created by the subject it is for, and its
 *      audit stamp says so. A lost first-login race resolves the winner by
 *      subject whatever the failure's shape (the cloud's idempotency arm):
 *      the primary key guarantees one row, so a failed create with a row
 *      underneath it is a win, not an error.
 *
 * The last step of the cloud's flow (the organization it creates at sign-up) is
 * not core: it fires on the `identity-account-provision:post-persist` slot
 * in the composition, wired by the controller.
 *
 * The answer says whether THIS call created the row (`ProvisionedAccount.
 * created`): the idempotent early return and the
 * race loser answer false. The slot above fires on every call by design
 * (the cloud's backfill needs that), so a CORE rule that must run exactly
 * once per person — the open-source membership rules, which hand out
 * organization roles at first sign-in — keys on `created` instead, through
 * the AccountCreatedHook this domain offers and the controller runs. The
 * hook is declared here, in the domain that fires it, so the domain that
 * implements it (grant) depends on this one and never the reverse.
 *
 * This module holds the domain flow over its PORTS — the store, the
 * userinfo client and the organization-role read — and no network code; identity/oidc-userinfo.ts is the
 * OIDC implementation the composition root wires in.
 */
import { create } from "@bufbuild/protobuf";
import { timestampDate } from "@bufbuild/protobuf/wkt";

import type { IdentityAccount } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/api_pb";
import type { IdentityAccountSpec } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/spec_pb";
import { IdentityAccountSpecSchema } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/spec_pb";

import type { CallerIdentity } from "../../extensions/identity.js";
import { failedPreconditionError } from "../../pipeline/errors.js";
import { fittedName } from "../../pipeline/steps/slug.js";
import {
  EMAIL_HAS_ACCOUNT,
  LOCAL_IDP_ID_PREFIX,
  accountIdFor,
  emailHasAccountMessage,
} from "./constants.js";
import { assignDirectBackendFields } from "./steps.js";
import type { IdentityAccountStore } from "./store.js";

/** The profile a federation issuer's userinfo endpoint states. */
export interface UserProfile {
  readonly email: string;
  /** Whether the issuer states it confirmed `email` is the person's; anything short of a plain yes is false. */
  readonly emailVerified: boolean;
  readonly firstName: string;
  readonly lastName: string;
  readonly pictureUrl: string;
}

/** The userinfo port: `issuer` is the one that vouched for `accessToken`. */
export interface UserInfoClient {
  /** Throws on any failure to obtain a profile (the handler maps UNAVAILABLE). */
  fetchUserProfile(issuer: string, accessToken: string): Promise<UserProfile>;
}

/** Thrown when the profile cannot be fetched; the handler answers UNAVAILABLE. */
export class UserInfoFetchError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = "UserInfoFetchError";
  }
}

/**
 * How the account being created was provisioned — the one input that
 * decides its backend-assigned fields (steps.ts AssignBackendFields):
 *   - `direct`: the platform's own subject (a first sign-in, the boot
 *     operator, a machine account created over the RPC). Its subject may
 *     not use the `stgm_pc|` prefix app-user accounts reserve.
 *   - `app_user`: a person an organization's product signed in by minting
 *     their token (domain/token/mint.ts). Its subject is the reserved
 *     composite, and it belongs to the organization the token is for.
 *   - `federated`: a person an organization's federation issuer vouches
 *     for, provisioned by the edition that serves federation issuers. Its
 *     subject is the provider's to choose, so none of the direct arm's
 *     subject rules apply; its id is derived from the provider and the
 *     subject (constants.ts `federatedAccountIdFor`), and it belongs to the
 *     provider's organization. `provider` is the stored reference's
 *     form: the organization id and the provider's id.
 *   - `service_account`: an organization's own non-person account,
 *     created by its admins (domain/identityaccount/service-accounts.ts).
 *     Its subject is the reserved `stgm_sa|` composite, and it belongs to
 *     its organization for its whole life.
 */
export type AccountProvisioning =
  | { readonly mode: "direct" }
  | { readonly mode: "app_user"; readonly org: string }
  | {
      readonly mode: "federated";
      readonly provider: FederatedIssuer;
    }
  | { readonly mode: "service_account"; readonly org: string };

/** The federation issuer a federated account belongs to, as its stored reference names it. */
export interface FederatedIssuer {
  /** The provider's organization id. */
  readonly org: string;
  /** The provider's id: what the account's address is derived from and its reference holds. */
  readonly id: string;
}

/**
 * Each provisioning arm's owning organization, keyed by mode so the
 * compiler holds the table exhaustive: a new arm does not compile until it
 * says which organization its accounts belong to.
 */
const OWNING_ORGANIZATION: {
  readonly [Mode in AccountProvisioning["mode"]]: (
    provisioning: Extract<AccountProvisioning, { readonly mode: Mode }>,
  ) => string;
} = {
  direct: () => "",
  app_user: (provisioning) => provisioning.org,
  federated: (provisioning) => provisioning.provider.org,
  service_account: (provisioning) => provisioning.org,
};

/** The organization an account being created belongs to; "" for a direct account, which belongs to none. */
export function owningOrganizationOf(
  provisioning: AccountProvisioning,
): string {
  // TypeScript cannot correlate the arm with its entry's parameter, so the
  // entry is read at the union; the table's type is what keeps each pair
  // matched.
  const owningOrganization = OWNING_ORGANIZATION[provisioning.mode] as (
    provisioning: AccountProvisioning,
  ) => string;
  return owningOrganization(provisioning);
}

/** What a caller of the create path supplies: the rest is the chain's. */
export interface CreateAccountInput {
  /** `metadata.name`; the chain defaults an empty one. */
  readonly name: string;
  /** `metadata.slug`; the chain derives an absent one from the name. */
  readonly slug?: string;
  readonly spec: IdentityAccountSpec;
  readonly provisioning: AccountProvisioning;
}

/**
 * The domain's one create path, as its callers see it: runs the create
 * chain AS `caller` and answers the persisted account. Built by the
 * controller (newCreateAccountPath); the provisioner, the operator ensure
 * and the user-token mint call it, and a unit reaches it through
 * `ComposedServices.identityAccounts`; nothing else builds an account.
 */
export type CreateAccount = (
  input: CreateAccountInput,
  caller: CallerIdentity,
) => Promise<IdentityAccount>;

export interface DirectAccountProvisionerDeps {
  readonly accounts: IdentityAccountStore;
  readonly createAccount: CreateAccount;
  readonly userInfo: UserInfoClient;
  /**
   * Whether the account under `accountId` holds a role on any organization,
   * asked before that account exists: an accepted invitation names the
   * account its person will have.
   */
  readonly holdsOrganizationRole: (accountId: string) => Promise<boolean>;
}

/** How a first sign-in asks to be provisioned. */
export interface ProvisionDirectAccountOptions {
  /** The person chose an account of its own although their email has one: step 3 is not asked. */
  readonly separate?: boolean;
}

/** The provisioner's answer: the account, and whether this call created its row. */
export interface ProvisionedAccount {
  readonly account: IdentityAccount;
  /** False on the idempotent early return and for a first-login race's loser. */
  readonly created: boolean;
}

/**
 * What the identity-account domain offers a core rule keyed on a person's
 * FIRST provisioning (the open-source membership rules,
 * domain/grant/membership.ts). Runs once per account, on the call
 * whose `created` is true, with the caller RE-STAMPED as the account, so
 * whatever the hook writes attributes to the account and never to the
 * idp-shaped principal the verifier admitted before the row existed. Its
 * failure semantics are the controller's: a throw fails the request with
 * the account in place, and the hook does not run again for that account.
 */
export interface AccountCreatedHook {
  onAccountCreated(
    account: IdentityAccount,
    caller: CallerIdentity,
  ): Promise<void>;
}

export interface DirectAccountProvisioner {
  /**
   * provisionMyAccount's and provisionMySeparateAccount's domain flow;
   * `idpId` is the caller's verified subject. Throws the EMAIL_HAS_ACCOUNT
   * refusal unless `separate`.
   */
  provisionDirectAccount(
    idpId: string,
    caller: CallerIdentity,
    options?: ProvisionDirectAccountOptions,
  ): Promise<ProvisionedAccount>;
}

export function newDirectAccountProvisioner(
  deps: DirectAccountProvisionerDeps,
): DirectAccountProvisioner {
  return {
    async provisionDirectAccount(
      idpId,
      caller,
      options,
    ): Promise<ProvisionedAccount> {
      const existing = await deps.accounts.findDirectByIdpId(idpId);
      if (existing !== undefined) {
        return { account: existing, created: false };
      }

      const profile = await profileOf(deps.userInfo, caller);
      if (options?.separate !== true) {
        await refuseSecondAccount(deps, idpId, profile);
      }
      const input: CreateAccountInput = {
        name: displayNameOf(caller, profile),
        spec: assignDirectBackendFields(
          create(IdentityAccountSpecSchema, {
            idpId,
            email: profile.email,
            firstName: profile.firstName,
            lastName: profile.lastName,
            pictureUrl: profile.pictureUrl,
          }),
        ),
        provisioning: { mode: "direct" },
      };

      try {
        return {
          account: await deps.createAccount(input, caller),
          created: true,
        };
      } catch (error) {
        const winner = await resolveCreateRace(error, () =>
          deps.accounts.findDirectByIdpId(idpId),
        );
        return { account: winner, created: false };
      }
    },
  };
}

/** Step 3 of the flow: throws EMAIL_HAS_ACCOUNT when `profile`'s person already has another account. */
async function refuseSecondAccount(
  deps: DirectAccountProvisionerDeps,
  idpId: string,
  profile: UserProfile,
): Promise<void> {
  if (profile.email === "" || !profile.emailVerified) {
    return;
  }
  const older = await deps.accounts.findDirectByEmail(profile.email);
  const olderSubject = older?.spec?.idpId ?? "";
  if (
    older === undefined ||
    // This very sign-in's row, landed since step 1: the create below loses
    // the race and answers it.
    olderSubject === idpId ||
    olderSubject.startsWith(LOCAL_IDP_ID_PREFIX)
  ) {
    return;
  }
  if (await deps.holdsOrganizationRole(accountIdFor(idpId))) {
    return;
  }
  const stamp = older.status?.audit?.specAudit?.createdAt;
  const createdAt =
    stamp === undefined ? undefined : timestampDate(stamp).toISOString();
  throw failedPreconditionError(emailHasAccountMessage(createdAt), {
    reason: EMAIL_HAS_ACCOUNT,
    metadata: createdAt === undefined ? {} : { created_at: createdAt },
  });
}

/** Userinfo for a token-bearing caller; the identity's own claims otherwise. */
async function profileOf(
  userInfo: UserInfoClient,
  caller: CallerIdentity,
): Promise<UserProfile> {
  if (caller.issuer === "") {
    return {
      email: caller.email ?? "",
      emailVerified: false,
      firstName: "",
      lastName: "",
      pictureUrl: "",
    };
  }
  try {
    return await userInfo.fetchUserProfile(caller.issuer, caller.rawToken);
  } catch (error) {
    throw new UserInfoFetchError(error);
  }
}

/**
 * The cloud names a provisioned account by its email; the trusted-local
 * operator, who has no userinfo, by the display name the identity
 * carries. An empty result is the chain's to default (DefaultAccountName).
 */
function displayNameOf(caller: CallerIdentity, profile: UserProfile): string {
  // The name is the server's choice, made before the create chain's
  // ValidateProto: cut to metadata.name's bound, so a long email signs in.
  if (caller.issuer === "") {
    return fittedName(caller.displayName ?? profile.email);
  }
  return fittedName(profile.email);
}

/**
 * The concurrent-create resolution every lane uses: on a failed create,
 * read the winner back by the lane's natural key; a winner is the answer,
 * whatever the failure's shape (the chain's ALREADY_EXISTS, a driver's
 * DuplicateAccountError, a transport fault after the row landed). No
 * winner means the failure was real — it propagates untouched.
 */
export async function resolveCreateRace(
  error: unknown,
  findWinner: () => Promise<IdentityAccount | undefined>,
): Promise<IdentityAccount> {
  const winner = await findWinner();
  if (winner === undefined) {
    throw error;
  }
  return winner;
}
