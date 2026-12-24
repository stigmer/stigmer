/**
 * Identity-account domain constants: the derived account id, the one
 * function that turns a caller into
 * an issuer subject, and the byte-pinned wire copy.
 *
 * The derived id. A direct account's id is a pure function of its
 * subject: `ida_` + the top 130 bits of sha256(idp_id) as 26 lowercase
 * Crockford-base32 characters, through `derivedId` in
 * pipeline/steps/defaults.ts (the one encoder every derived kind shares;
 * the Grant id is the other). The shape is
 * indistinguishable from a minted `{prefix}_{ulid}`, so nothing downstream
 * learns a second id grammar, and the PRIMARY KEY becomes the one home of
 * "one account per subject": the generic store has no secondary uniqueness
 * and its save is an upsert (`store/sqlite/store.ts`), so a
 * lookup-then-insert on a scan could never close the first-login race. Two
 * replicas deriving the same id converge by primary key with no migration
 * and no second copy of any field. The hash is one-way, so an issuer
 * subject never leaks into the `created_by.id` stamps that ride on every
 * resource. The golden vectors in __tests__/constants.test.ts are
 * wire-adjacent contract: a change here re-addresses every direct account
 * open source ever created. A federated account's id is derived the same
 * way from its own natural key, the provider and the subject, under the
 * reserved `stgm_fed|` text (`federatedAccountIdFor`, below).
 *
 * `idpIdOf` is the ONE place a CallerIdentity becomes a subject. An
 * issuer-vouched token is read for its `sub` (already verified at
 * position 1, so this is a read of trusted state, never a verification);
 * a caller with no issuer and no token is the trusted-local operator,
 * whose subject is `local|<identityId>`. It deliberately knows nothing
 * about API keys: every verifier resolves its stamp to the account when
 * one exists, so a credential's shape is the verifier's business.
 *
 * The copy moved from the cloud's iam/account/handlers.ts as-is: the CLI,
 * console and SDK show these sentences verbatim, so they are contract.
 */
import { randomBytes } from "node:crypto";

import type { CallerIdentity } from "../../extensions/identity.js";
import { derivedId } from "../../pipeline/steps/defaults.js";

/** The kind's id prefix (kind_meta `identity_account.id_prefix`). */
export const ACCOUNT_ID_PREFIX = "ida";

/**
 * The derived account id of a direct account with subject `idpId`. Pure,
 * total over non-empty input; an empty subject has no principal and so
 * no address — refused, never hashed.
 */
export function accountIdFor(idpId: string): string {
  if (idpId === "") {
    throw new Error("idp_id must not be empty");
  }
  return derivedId(ACCOUNT_ID_PREFIX, idpId);
}

/**
 * Whether `id` has an account id's shape, `ida_<...>`: a derived id and a
 * minted one share it (see the header). A shape test, not an existence
 * check. Two uses: skipping a read that could only miss, since no
 * account carries an account id as its subject (resolve.ts); and telling
 * a key whose owner account was deleted from one whose owner was never
 * provisioned, when its creator stamp names no account
 * (domain/apikey/verifier.ts).
 */
export function isAccountIdShaped(id: string): boolean {
  return id.startsWith(`${ACCOUNT_ID_PREFIX}_`);
}

/**
 * The subject namespace of the trusted-local posture. An OIDC subject is
 * `<connection>|<id>` by Auth0 convention; `local|` claims the same shape
 * for the one principal no issuer vouches for, so the derived ids of a
 * local operator and an OIDC user can never collide by construction.
 */
export const LOCAL_IDP_ID_PREFIX = "local|";

/** `local|<identityId>` — the trusted-local operator's subject. */
export function localIdpIdFor(identityId: string): string {
  return `${LOCAL_IDP_ID_PREFIX}${identityId}`;
}

/**
 * The issuer subject a caller stands for:
 *   - a caller with no issuer and no token is the trusted-local operator
 *     (`local|<identityId>`; identityId is the operator's email or
 *     "system" — pipeline/interceptors/auth.ts trustedLocalIdentity);
 *   - a token-bearing caller is its JWT `sub`, read from the raw token
 *     the verifier already proved; `""` when the token carries no
 *     readable subject (an opaque credential under an issuer), which
 *     the provisionMyAccount handler maps to the UNAUTHENTICATED arm.
 */
export function idpIdOf(caller: CallerIdentity): string {
  if (caller.issuer === "" && caller.rawToken === "") {
    return localIdpIdFor(caller.identityId);
  }
  return jwtSubjectOf(caller.rawToken);
}

/**
 * The cloud's jwtSubjectOf verbatim: the payload segment decoded, `sub`
 * when it is a string. Not a verification — the chain's position 1 did
 * that; this only reads a claim from trusted state.
 */
function jwtSubjectOf(rawToken: string): string {
  const segments = rawToken.split(".");
  if (segments.length !== 3) {
    return "";
  }
  try {
    const payload = JSON.parse(
      Buffer.from(segments[1] ?? "", "base64url").toString("utf8"),
    ) as { sub?: unknown };
    return typeof payload.sub === "string" ? payload.sub : "";
  } catch {
    return "";
  }
}

/**
 * Auth0's client-credentials subject shape (`<client_id>@clients`) — the
 * cloud's IsMachineAccountVerifier rule, the one input to
 * `is_machine_account`.
 */
export const MACHINE_ACCOUNT_SUFFIX = "@clients";

export function isMachineSubject(idpId: string): boolean {
  return idpId.endsWith(MACHINE_ACCOUNT_SUFFIX);
}

/**
 * The subject namespace of app users, the people an organization's product
 * signs in by minting their tokens: `stgm_pc|<org>|<external_user_id>`
 * (the composite every mint for one organization resolves a person to;
 * domain/token/mint.ts builds it). The prefix is a stored id, kept from
 * when a platform client minted these tokens. Reserved in both directions,
 * because derived account ids make every subject one namespace: a direct
 * account may not take a `stgm_pc|` subject (an issuer emitting one would
 * otherwise provision an account the mint then resolves), and the mint
 * refuses a `stgm_pc|` account in any other mode.
 */
export const APP_USER_SUBJECT_PREFIX = "stgm_pc|";

export function isAppUserSubject(idpId: string): boolean {
  return idpId.startsWith(APP_USER_SUBJECT_PREFIX);
}

/**
 * The address namespace of federated accounts: a federated account's id is
 * `derivedId("ida", "stgm_fed|<provider id>|<subject>")`
 * (`federatedAccountIdFor`). Its natural key is the pair the port's
 * federated read takes, the federation issuer that vouches for the subject
 * and the subject, because two providers may assert the same subject for
 * two people. The prefix is the text that address hashes, never a subject:
 * the account's `spec.idp_id` stays the subject its provider asserted.
 * Reserved for the same reason as `stgm_pc|`: derived ids make every
 * hashed text one namespace, so a direct subject spelled
 * `stgm_fed|acme|okta|dana` would otherwise derive a federated person's
 * address. The direct arm refuses it.
 *
 * Unambiguous by construction: the provider's id cannot hold `|`, so the
 * subject, which may, is the whole remainder. The provider is named by its
 * id, the stored reference's, so renaming the provider or its organization
 * never re-addresses an account.
 */
export const FEDERATED_SUBJECT_PREFIX = "stgm_fed|";

export function isFederatedSubject(idpId: string): boolean {
  return idpId.startsWith(FEDERATED_SUBJECT_PREFIX);
}

/** The separator `federatedAccountIdFor` joins its two parts with; the provider id may not hold it. */
const FEDERATED_KEY_SEPARATOR = "|";

/**
 * The derived id of the federated account the federation issuer
 * `providerId` vouches for under `idpId`. Pure; refuses an empty part (no
 * provider or no subject is no address) and a provider id holding the
 * separator (the text would be ambiguous), the way `grantIdFor` refuses
 * an ambiguous triple. The golden vector in __tests__/constants.test.ts is
 * wire-adjacent: a change here re-addresses every federated account. It
 * last changed when references came to hold ids, when no database held a
 * federated account (open source answers federation UNIMPLEMENTED without
 * an edition, and no edition had shipped one).
 */
export function federatedAccountIdFor(
  providerId: string,
  idpId: string,
): string {
  if (providerId === "" || idpId === "") {
    throw new Error(
      "a federated account's provider id and idp_id must not be empty",
    );
  }
  if (providerId.includes(FEDERATED_KEY_SEPARATOR)) {
    throw new Error(
      `a federated account's provider id must not hold '${FEDERATED_KEY_SEPARATOR}'`,
    );
  }
  return derivedId(
    ACCOUNT_ID_PREFIX,
    `${FEDERATED_SUBJECT_PREFIX}${providerId}${FEDERATED_KEY_SEPARATOR}${idpId}`,
  );
}

/**
 * The subject namespace of an organization's service accounts:
 * `stgm_sa|<org id>|<random>` (serviceAccountSubjectFor). Reserved in both
 * directions, as `stgm_pc|` is: no sign-in arm may provision or resolve a
 * `stgm_sa|` subject (an issuer emitting one would otherwise reach a
 * service account's id, which is derived from the subject), and a service
 * account always carries it. The random part is drawn at creation, so a
 * service account deleted and created again under the same name is a new
 * principal: no grant, key or derived owner tuple of the old one reaches
 * it (stigmer/stigmer#1771's class of defect, closed by construction).
 */
export const SERVICE_ACCOUNT_SUBJECT_PREFIX = "stgm_sa|";

export function isServiceAccountSubject(idpId: string): boolean {
  return idpId.startsWith(SERVICE_ACCOUNT_SUBJECT_PREFIX);
}

/** A fresh service-account subject for organization id `org`: 128 random bits, hex. */
export function serviceAccountSubjectFor(org: string): string {
  if (org === "") {
    throw new Error("a service account's organization must not be empty");
  }
  const random = randomBytes(16).toString("hex");
  return `${SERVICE_ACCOUNT_SUBJECT_PREFIX}${org}|${random}`;
}

/**
 * The refusal of a subject inside a namespace a provisioning arm reserves
 * (INVALID_ARGUMENT), or undefined when `idpId` is in none. Every arm that
 * takes a caller-chosen subject asks it, so the namespaces stay disjoint.
 */
export function reservedSubjectMessage(idpId: string): string | undefined {
  if (isFederatedSubject(idpId)) {
    return `subject '${idpId}' uses the '${FEDERATED_SUBJECT_PREFIX}' prefix reserved for the addresses of accounts a federation issuer vouches for`;
  }
  if (isAppUserSubject(idpId)) {
    return `subject '${idpId}' uses the '${APP_USER_SUBJECT_PREFIX}' prefix reserved for the accounts of people an organization's product signs in`;
  }
  if (isServiceAccountSubject(idpId)) {
    return `subject '${idpId}' uses the '${SERVICE_ACCOUNT_SUBJECT_PREFIX}' prefix reserved for an organization's service accounts`;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Byte-pinned copy (the cloud handlers' sentences, moved as-is).
// ---------------------------------------------------------------------------

/**
 * createServiceAccount on a server running without sign-in
 * (FAILED_PRECONDITION): no API-key verifier is composed there, so no key
 * could ever authenticate as the account.
 */
export const SERVICE_ACCOUNTS_NEED_SIGN_IN_MESSAGE =
  "service accounts need sign-in: this server trusts every caller, so no API key can authenticate as a service account; turn sign-in on first";

/** createServiceAccount or a rename onto a name another service account of the organization holds (ALREADY_EXISTS). */
export function serviceAccountNameTakenMessage(name: string): string {
  return `a service account named '${name}' already exists in this organization`;
}

/** whoAmI for a caller with no account (NOT_FOUND). */
export const ACCOUNT_NOT_FOUND_FOR_CALLER_MESSAGE =
  "Identity account not found for the authenticated user";

/** provisionMyAccount for a caller whose credential names no subject (UNAUTHENTICATED). */
export const NO_IDP_ID_MESSAGE =
  "Cannot provision account: no IDP ID in authentication context";

/**
 * provisionMyAccount for a caller the platform's own sign-in did not vouch
 * for (PERMISSION_DENIED): a person of an organization's federation issuer,
 * an app user, a system lane's token, or any caller that is
 * not a person. Names no account: the refusal answers before the store is
 * asked about the credential's subject.
 */
export const NOT_A_DIRECT_SIGN_IN_MESSAGE =
  "Cannot provision account: this RPC provisions a person signing in through this platform's own sign-in, and another lane vouched for this credential";

/** The ErrorInfo reason of the refusal below; metadata `created_at`, the older account's creation in RFC 3339. */
export const EMAIL_HAS_ACCOUNT = "EMAIL_HAS_ACCOUNT";

/**
 * provisionMyAccount for a person whose confirmed email already has another
 * account (FAILED_PRECONDITION). A client that knows the reason draws the
 * choice itself; one that does not shows this sentence, so it says what to
 * do on its own. The older sign-in is not named: the server knows only its
 * subject, whose shape is one provider's habit. `createdAt` is RFC 3339, and
 * the sentence gives its UTC day.
 */
export function emailHasAccountMessage(createdAt: string | undefined): string {
  const made =
    createdAt === undefined ? "" : `, made on ${createdAt.slice(0, 10)}`;
  return `This email already has a Stigmer account${made}. Sign in the way you did then, for example with Google or a password. To start a separate account instead, open the console.`;
}

/** provisionMyAccount when the issuer's userinfo cannot be read (UNAVAILABLE); the cause follows. */
export const USERINFO_UNAVAILABLE_PREFIX =
  "Failed to fetch user profile from identity provider: ";

/** get / getByEmail / getByIdpId / getActorInfo / update / delete on a missing account (NOT_FOUND). */
export function accountNotFoundMessage(handle: string): string {
  return `Identity account not found: ${handle}`;
}

/**
 * The create gate's refusal (PERMISSION_DENIED): the create RPC admits
 * the platform's own pipelines only — machine-class callers and
 * server-composed (in-process) requests.
 */
export const CREATE_IS_INTERNAL_MESSAGE =
  "this RPC is internal to the platform";

/**
 * The reason a composition with no IdentityFederation unit refuses the four
 * federation RPCs (UNIMPLEMENTED). The sentence a person can act on; the
 * method-naming prefix is the organization directory's absent-method shape
 * so clients matching on "is not implemented" keep working.
 */
export const FEDERATION_UNIMPLEMENTED_REASON =
  "federated identity accounts are served by the Enterprise and Cloud editions";

export function federationUnimplementedMessage(method: string): string {
  return `${method} is not implemented: ${FEDERATION_UNIMPLEMENTED_REASON}`;
}

/**
 * update with a changed spec.idp_id (FAILED_PRECONDITION; the schedule
 * domain's immutability shape). The subject IS the
 * identity; a client that sends a different one has a bug it should hear
 * about, never a silent preserve.
 */
export function idpIdImmutableMessage(existingIdpId: string): string {
  return `spec.idp_id is immutable (account subject is '${existingIdpId}') — create a new account for a different subject`;
}

/**
 * The bootstrap-state key holding the id of the service account the server
 * made at boot for the shared runner (boot/runner-key.ts). The membership
 * rules read it so that account's role is nobody's (domain/grant/
 * membership.ts): an account the server made for itself never takes the
 * organization from the first person to sign in.
 */
export const SERVER_RUNNER_ACCOUNT_KEY = "server_runner_account";
