# Grant Examples

Complete examples for granting access, revoking access, and querying authorization.

Each example is a TypeScript call on a `stigmer` client set up as the [SDK overview](https://stigmer.ai/docs/sdk/overview) shows. [Grant access to federated users](https://stigmer.ai/docs/guides/authentication/federation/grant-access) has the same calls in Go, Python and Java.

To grant or revoke access, the caller needs `can_grant_access` on the resource. The open source server gives roles on the Organization only; a role on one resource needs [Enterprise or Cloud](https://stigmer.ai/docs/sharing-and-access#editions).

## Grant a User Viewer Access to an Organization

```typescript
const grant = await stigmer.grant.create({
  principal: { kind: "identity_account", id: "ida_01hqalice" },
  resource: { kind: "organization", id: "org_01hqdemo" },
  relation: "viewer",
});

console.log(`Granted viewer role: ${grant.metadata?.id}`);
```

## Grant a User Editor Access to an Agent

The `editor` relation lets Alice change and run this one Agent, and neither delete it nor decide who has access. Needs Enterprise or Cloud.

```typescript
await stigmer.grant.create({
  principal: { kind: "identity_account", id: "ida_01hqalice" },
  resource: { kind: "agent", id: "agt_01hqdeploy" },
  relation: "editor",
});
```

## Let a Team Use a Shared Vault

Using the `principal.relation` qualifier to target all members of a team. The `user` relation is the console's **Can use** role: the team's runs may read the vault's secrets and logins, but nobody on the team can see a value or change the vault. Needs Enterprise or Cloud.

```typescript
await stigmer.grant.create({
  principal: {
    kind: "team",
    id: "tm_01hqfinance",
    relation: "member", // all members of this team
  },
  resource: { kind: "vault", id: "vlt_01hqledgerkeys" },
  relation: "user",
});
```

## Revoke Access

Revoking access uses the same three fields as granting. The grant is identified by the combination of principal, resource, and relation. Revoking a grant that doesn't exist is not an error.

```typescript
await stigmer.grant.delete({
  principal: { kind: "identity_account", id: "ida_01hqalice" },
  resource: { kind: "organization", id: "org_01hqdemo" },
  relation: "viewer",
});
```

## Check What the Caller May Do

`checkMyPermission` is the one check meant for clients. It answers for whoever the client is signed in as, so it takes no principal. Its `relation` is a permission, such as `can_edit` or `can_grant_access`, not a role.

```typescript
// May I edit this Agent?
const canEdit = await stigmer.grant.checkMyPermission({
  resource: { kind: "agent", id: "agt_01hqdeploy" },
  relation: "can_edit",
});

console.log(canEdit.isAuthorized);
```

```typescript
// May I give others access to this Organization?
const canGrant = await stigmer.grant.checkMyPermission({
  resource: { kind: "organization", id: "org_01hqdemo" },
  relation: "can_grant_access",
});

console.log(canGrant.isAuthorized);
```

`checkAuthorization` (may this principal do this?) and `listAuthorizedResourceIds` (which resources can this principal reach?) are the platform's own checks. A client may call them only for its own identity account; asking about anyone else is refused.

## List Principals With Access to a Resource

The caller needs `can_view_access` on the resource; on a shared vault, the Organization's owners and admins have it. The open source server doesn't answer this call.

```typescript
// Which accounts were given Can use on the Ledger keys vault?
const { principalIds } = await stigmer.grant.listAuthorizedPrincipalIds({
  resource: { kind: "vault", id: "vlt_01hqledgerkeys" },
  principalKind: "identity_account",
  relation: "user",
});

console.log(principalIds);
```

The answer names the accounts that hold the role directly. It doesn't list the members of a team that holds it.

## Grant a Machine Account Operator Access (Platform Operations)

The platform makes this grant itself, and no client can: there is nothing to call.
