# Provisioning Modes

How IdentityAccounts are created and what distinguishes each mode.

## Overview

Every IdentityAccount is created in one of four provisioning modes. The mode is determined automatically at creation time based on the `idp_id` value and the provisioning context. Users cannot set `provisioning_mode` directly.

| Mode | `provisioning_mode` value | Who creates it | `idp_id` format |
|---|---|---|---|
| Direct | `direct` | First sign-in through the server's configured OIDC provider (JIT) | The provider's `sub` claim (e.g., `auth0\|{subject}` on Stigmer Cloud, which signs in with Auth0) |
| Federated | `federated` | The platform via API, or Stigmer on the first sign-in when the FederationIssuer provisions accounts | Raw OIDC sub (e.g., `google-oauth2\|109876543210`) |
| App user | `app_user` | `TokenService.mintUserToken`, called with a service account's key | `stgm_pc\|{org}\|{external_user_id}` |
| Service account | `service_account` | An organization admin, through `createServiceAccount` | `stgm_sa\|{org id}\|{random}` |

## Direct Mode

A direct account is created when a user first signs in through the OIDC provider the server is configured with (`STIGMER_OIDC_ISSUER` - Keycloak, Okta, Dex, Google, or Auth0). Stigmer Cloud signs in with Auth0, so its direct accounts have `auth0|...` ids; a self-hosted server's ids are whatever its own provider issues.

### Flow

```
1. User signs in to Stigmer through the server's configured OIDC provider
2. On first sign-in, the authentication pipeline resolves the provider's `sub` claim
3. If no IdentityAccount exists, the account is provisioned through the standard auth flow
4. A self-ownership FGA tuple is written
5. The user can now authenticate to Stigmer using their provider credentials
```

### Characteristics

- `provisioning_mode`: `direct`
- `idp_id`: the provider's `sub` claim as it arrives (e.g., `auth0|abc123def456` on Stigmer Cloud, which signs in with Auth0)
- `email`: from the provider's profile at first sign-in
- `picture_url`: from the provider's profile
- The account can log in to Stigmer directly

## Federated Mode

A federated account belongs to one FederationIssuer. Who creates it depends on how that provider provisions accounts:

- **Manual** (`create_accounts_on_sign_in` false): the platform creates each account with the `createFederatedAccount` RPC, giving the user's external subject, email, and name, before the user calls Stigmer.
- **Just-in-time** (`create_accounts_on_sign_in`): Stigmer creates the account on the user's first sign-in, from the token's `email`, `given_name` and `family_name` (or `name`) and `picture` claims, or from the provider's `userinfo_endpoint` when the token carries no email. The profile is not refreshed on later sign-ins; the platform updates it with `updateFederatedAccount`.

Whoever creates the account, the provider's `sign_in_role`, when set, is granted the first time the account signs in to an organization through the provider: the organization its token is bound to (the child organization `external_id_claim` names, or the provider's own). It is granted once per account and organization; a role an admin later removes stays removed. Every token the provider vouches for works in its bound organization only.

The [sign-in flow](../../federationissuer/docs/sign-in-flow.md) shows how each request is verified and its account resolved.

### Manual Flow

```
1. Platform backend creates a federated IdentityAccount via createFederatedAccount:
   a. Provides the FederationIssuer reference (org + slug)
   b. Provides the user's external sub claim (raw OIDC sub)
   c. Provides email, first_name, last_name, picture_url
   d. Stigmer creates the account and returns the identity_account_id
   e. Stigmer writes a self-ownership FGA tuple
2. Platform grants roles to the new account (e.g., member on the organization)
3. When the user authenticates via the platform's JWT:
   a. Stigmer validates the JWT against the FederationIssuer's JWKS
   b. Stigmer resolves the account by (federation_issuer_ref, idp_id)
   c. If found: proceeds with FGA authorization checks, in the organization
      the token is bound to
   d. If NOT found: returns 401 Unauthorized (manual mode only; see above)
```

### Characteristics

- `provisioning_mode`: `federated`
- `idp_id`: raw OIDC sub claim from the external provider (e.g., `google-oauth2|109876543210`)
- `federation_issuer_ref`: points to the owning FederationIssuer resource
- Uniqueness: the pair `(federation_issuer_ref, idp_id)` is unique
- `email`, `first_name`, `last_name`, `picture_url`: provided by the platform at account creation, or read from the first sign-in's token (or userinfo) when Stigmer creates the account
- The account **cannot** log in to Stigmer directly — it has no credentials with the server's own sign-in provider

### `idp_id` for Federated Accounts

The `idp_id` stores the raw OIDC `sub` claim from the external identity provider, exactly as it appears in the JWT. Uniqueness is scoped by the `federation_issuer_ref` — two federation issuers can have users with the same `sub` without conflict.

Example: `google-oauth2|109876543210`

## Machine Accounts

A machine account is a direct account whose subject is an Auth0 M2M client credential, not a provisioning mode of its own. It is used for inter-service communication — one service calling another service's API on behalf of itself, not on behalf of a user.

### Flow

```
1. A machine account is registered in Auth0 as an M2M application
2. Stigmer creates a direct IdentityAccount with
   idp_id = "{auth0_client_id}@clients"
3. FGA policies are created granting the machine account the required permissions
4. The service authenticates by presenting a client credentials JWT to Stigmer
```

### Characteristics

- `provisioning_mode`: `direct`
- `idp_id`: ends with `@clients` (e.g., `HqKdZn9xyz@clients`)
- `is_machine_account`: `true` (computed)
- `email`, `first_name`, `last_name`: typically empty — machine accounts have no human profile
- The account authenticates via client credentials, not user login

## Service Account Mode

A service account is an organization's own non-person account: the principal its automation (a CI job, a script, an integration) acts as, so the automation keeps working when the person who set it up leaves.

### Flow

```
1. An organization admin calls createServiceAccount with a name and a role
   (admin, member or viewer; never owner)
2. Stigmer creates the account with idp_id = "stgm_sa|{org id}|{random}",
   metadata.org = the organization, and grants it the role
3. The admin creates its keys with ApiKeyCommandController.createForServiceAccount
4. The automation presents a key; it acts as the service account, in its
   organization only
```

### Characteristics

- `provisioning_mode`: `service_account`
- `idp_id`: the reserved `stgm_sa|` composite, assigned by the server; no sign-in ever resolves to it
- `metadata.name`: its one name, unique among the organization's service accounts; `email`, `first_name`, `last_name` and `picture_url` stay empty
- Managed by the organization's admins: they rename it, change its role, list, create and revoke its keys, and delete it, which ends every key at once
- It is never a person: whatever credential speaks for it, it is refused creating or changing keys and service accounts, creating or deleting organizations, changing any identity account, granting or revoking a role on the organization, creating invitations, federation issuers or federated accounts; it is never a team member
- The one exception is minting: an administrator's service account may mint user tokens for its organization and its child organizations (`TokenService.mintUserToken`), which creates a person's App user account on first sign-in and grants the organization's embedding sign-in role when one is set. An App user who already exists signs in with the roles they hold now, an admin's promotion included, as a federated sign-in does: the key vouches for the person, as an issuer's signing key does, so a minting key is guarded as an admin's credential
- Deleted and created again under the same name, it is a new principal: the random part of its subject is never reissued

## Related Documentation

- [README.md](README.md) — Overview and key concepts
- [identityaccount-resource-guide.md](identityaccount-resource-guide.md) — YAML schema and CLI reference
- [examples.md](examples.md) — Complete examples
- [../../federationissuer/docs/README.md](../../federationissuer/docs/README.md) — FederationIssuer resource (required for federated mode)
