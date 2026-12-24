A Grant gives a specific permission to a principal on a resource. It
binds three elements: WHO (principal), WHAT (resource), and HOW (relation).
Grants are the source of truth for authorization in Stigmer.

```typescript
await stigmer.grant.create({
  principal: { kind: "identity_account", id: "ida_01hqalice" },
  resource: { kind: "organization", id: "org_01hqacme" },
  relation: "admin",
});
```

The open source server gives roles on the Organization only; a role on one
resource needs [Enterprise or Cloud](https://stigmer.ai/docs/sharing-and-access#editions).
