/**
 * Pins the shared steps: slug generation (byte-pinned, no truncation), a
 * derived slug held to metadata.slug's bound and pattern (stigmer#1283),
 * duplicate checking with the byte-pinned AlreadyExists copy, create/update
 * state building (status clearing, ULID minting that replaces any id the
 * request carried unless an earlier step claimed it #1266, audit slots #540,
 * visibility default + oss#573 immutability), the loaders' error copy, the
 * best-effort search indexing, visibility validation with cloud-identical
 * copy, reference normalization/validation, operator identity (#400), and
 * the minting service account the audit actor records for a caller on a
 * minted user token: stamped from the verified identity only, never from the
 * request, and kept through an update by anyone else.
 *
 * Uses the organization resource (the vertical slice) and agent (whose
 * spec carries ApiResourceReference fields) as vehicles.
 */
import { testCallerIdentity } from "./support.js";
import { trustedLocalIdentity } from "../interceptors/auth.js";
import { create, clone } from "@bufbuild/protobuf";
import { TimestampSchema } from "@bufbuild/protobuf/wkt";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RuntimeError } from "@bufbuild/protovalidate";
import { Code, ConnectError } from "@connectrpc/connect";

import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { ApiResourceVisibility } from "@stigmer/apis/ai/stigmer/commons/apiresource/enum_pb";
import { ApiResourceIdSchema } from "@stigmer/apis/ai/stigmer/commons/apiresource/io_pb";
import { OrganizationSchema } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/api_pb";

import type { Logger } from "../../boot/logger.js";
import type { SearchIndexEntry } from "../../store/interface.js";
import { SqliteStore } from "../../store/sqlite/store.js";
import { RequestContext } from "../request-context.js";
import {
  assignServerId,
  newBuildNewStateStep,
  generateId,
  SERVER_ASSIGNED_ID_KEY,
  setOperatorIdentity,
  resetOperatorIdentityForTests,
  auditActorFor,
} from "../steps/defaults.js";
import { newBuildUpdateStateStep } from "../steps/build-update-state.js";
import { newCheckDuplicateStep } from "../steps/duplicate.js";
import { nameTakenError } from "../steps/names.js";
import {
  newDeleteResourceStep,
  newExtractResourceIdStep,
  newLoadExistingForDeleteStep,
  RESOURCE_ID_KEY,
} from "../steps/delete.js";
import { compareCreatedAtDesc, matchesAllLabels } from "../steps/helpers.js";
import { newIndexSearchStep } from "../steps/index-search.js";
import {
  EXISTING_RESOURCE_BYTES_KEY,
  EXISTING_RESOURCE_KEY,
  newLoadExistingStep,
} from "../steps/load-existing.js";
import {
  EXISTS_IN_DATABASE_KEY,
  SHOULD_CREATE_KEY,
  newLoadForApplyStep,
} from "../steps/load-for-apply.js";
import {
  newLoadTargetStep,
  TARGET_RESOURCE_KEY,
} from "../steps/load-target.js";
import { newPersistStep } from "../steps/persist.js";
import {
  newNormalizeReferencesStep,
  newValidateReferencesStep,
} from "../steps/references.js";
import { generateSlug, newResolveSlugStep } from "../steps/slug.js";
import { newValidateProtoStep, validator } from "../steps/validation.js";
import { newValidateVisibilityStep } from "../steps/validate-visibility.js";
import { newPermissiveSingleTeamAuthorizer } from "../steps/authorize.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { namingSaves } from "../../store/__tests__/named-saves.js";
import { UNBOUND_CREDENTIAL_BINDING } from "../../authorization/__tests__/unbound-credential-binding.js";

const silentLogger: Logger = { debug() {}, info() {}, warn() {}, error() {} };

/** Awaits a step execution (sync or async) and returns its thrown error. */
async function captureError(run: () => void | Promise<void>): Promise<unknown> {
  try {
    await run();
    return undefined;
  } catch (error) {
    return error;
  }
}

const ORG = ApiResourceKind.organization;

let dir: string;
let store: SqliteStore;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "stigmer-steps-test-"));
  store = namingSaves(SqliteStore.open(path.join(dir, "stigmer.db")));
});

afterEach(async () => {
  await store.close();
  rmSync(dir, { recursive: true, force: true });
  resetOperatorIdentityForTests();
});

function org(overrides?: {
  id?: string;
  name?: string;
  slug?: string;
  org?: string;
}) {
  return create(OrganizationSchema, {
    apiVersion: "tenancy.stigmer.ai/v1",
    kind: "Organization",
    metadata: {
      id: overrides?.id ?? "",
      name: overrides?.name ?? "Acme",
      slug: overrides?.slug ?? "",
      org: overrides?.org ?? "",
    },
    spec: { description: "a test organization" },
  });
}

/**
 * An agent: the generic chains' steps read a named kind's slug through the
 * name table, scoped to its organization, which a real kind shows (an
 * organization's own names have their own protocol).
 */
function agent(overrides?: {
  id?: string;
  name?: string;
  slug?: string;
  org?: string;
}) {
  return create(AgentSchema, {
    apiVersion: "agentic.stigmer.ai/v1",
    kind: "Agent",
    metadata: {
      id: overrides?.id ?? "",
      name: overrides?.name ?? "Support",
      slug: overrides?.slug ?? "",
      org: overrides?.org ?? "",
    },
    spec: { instructions: "Answer the customer's questions." },
  });
}

function agentCtx(input = agent()): RequestContext<typeof AgentSchema> {
  return new RequestContext(
    AgentSchema,
    input,
    testCallerIdentity(),
    ApiResourceKind.agent,
  );
}

function orgCtx(input = org()): RequestContext<typeof OrganizationSchema> {
  return new RequestContext(
    OrganizationSchema,
    input,
    testCallerIdentity(),
    ORG,
  );
}

describe("generateSlug (byte-pinned derivation)", () => {
  it.each([
    ["My Cool Agent", "my-cool-agent"],
    ["platform.sara", "platform-sara"],
    ["Hello, World!", "hello-world"],
    ["--already--hyphened--", "already-hyphened"],
    ["A  B", "a-b"],
    ["ünïcode stripped", "ncode-stripped"],
  ])("derives %j → %j", (name, expected) => {
    expect(generateSlug(name)).toBe(expected);
  });
});

describe("ResolveSlug", () => {
  it("derives the slug from the name and is idempotent when set", async () => {
    const ctx = orgCtx(org({ name: "My Org" }));
    await newResolveSlugStep<typeof OrganizationSchema>().execute(ctx);
    expect(ctx.newState.metadata?.slug).toBe("my-org");

    const preset = orgCtx(org({ name: "Other", slug: "kept" }));
    await newResolveSlugStep<typeof OrganizationSchema>().execute(preset);
    expect(preset.newState.metadata?.slug).toBe("kept");
  });

  it("rejects a nameless, slugless resource with InvalidArgument", async () => {
    const ctx = orgCtx(org({ name: "" }));
    const error = await Promise.resolve()
      .then(() => newResolveSlugStep<typeof OrganizationSchema>().execute(ctx))
      .catch((e: unknown) => e);
    expect((error as ConnectError).code).toBe(Code.InvalidArgument);
    expect((error as ConnectError).rawMessage).toBe(
      "resource name is required",
    );
  });

  // The bound and the pattern are metadata.slug's own (stigmer#1283): a
  // derived slug is held to them because most chains validate before
  // they derive, and it is refused, never shortened.
  async function resolveError(name: string): Promise<ConnectError> {
    const ctx = orgCtx(org({ name }));
    const error = await Promise.resolve()
      .then(() => newResolveSlugStep<typeof OrganizationSchema>().execute(ctx))
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConnectError);
    expect((error as ConnectError).code).toBe(Code.InvalidArgument);
    expect(ctx.newState.metadata?.slug).toBe("");
    return error as ConnectError;
  }

  it("accepts a name that derives a slug of exactly the bound", async () => {
    const ctx = orgCtx(org({ name: `A${"b".repeat(62)}` }));
    await newResolveSlugStep<typeof OrganizationSchema>().execute(ctx);
    expect(ctx.newState.metadata?.slug).toHaveLength(63);
  });

  it("refuses a name that derives a slug one past the bound, naming the name, the slug and the fix", async () => {
    const name = `A${"b".repeat(63)}`;
    const slug = name.toLowerCase();
    expect((await resolveError(name)).rawMessage).toBe(
      `the name '${name}' derives the slug '${slug}' (64 characters), which is not a valid slug: it must be at most 63 characters; set metadata.slug`,
    );
  });

  it("refuses a name that derives a slug the pattern refuses", async () => {
    expect((await resolveError("1st Team")).rawMessage).toBe(
      "the name '1st Team' derives the slug '1st-team' (8 characters), which is not a valid slug: it does not match regex pattern `^[a-z][a-z0-9-]*[a-z0-9]$`; set metadata.slug",
    );
  });

  it("refuses a name with no letters or digits, which derives no slug", async () => {
    expect((await resolveError("!!!")).rawMessage).toBe(
      "the name '!!!' derives no slug: it has no ASCII letters or digits; set metadata.slug",
    );
  });

  // An update by id keeps its stored slug (BuildUpdateState), so the slug
  // derived from a new name is never used and never refused there.
  it("derives nothing in an update chain: the update keeps its stored slug", async () => {
    const step = newResolveSlugStep<typeof OrganizationSchema>({ update: true });
    const byId = orgCtx(org({ id: "org_1", name: "1st Team" }));
    await step.execute(byId);
    expect(byId.newState.metadata?.slug).toBe("");
  });
});

describe("CheckDuplicate (org-scoped)", () => {
  it("rejects a same-org duplicate with the pinned copy and allows other orgs", async () => {
    const existing = agent({ id: "agt_1", slug: "support", org: "tenant-a" });
    await store.saveResource(ApiResourceKind.agent, "agt_1", AgentSchema, existing);

    const dup = agentCtx(agent({ slug: "support", org: "tenant-a" }));
    const error = await captureError(() =>
      newCheckDuplicateStep<typeof AgentSchema>(store).execute(dup),
    );
    expect((error as ConnectError).code).toBe(Code.AlreadyExists);
    expect((error as ConnectError).rawMessage).toBe(
      "Agent already exists: slug 'support' in org 'tenant-a' (id: agt_1)",
    );

    const otherOrg = agentCtx(agent({ slug: "support", org: "tenant-b" }));
    await expect(
      newCheckDuplicateStep<typeof AgentSchema>(store).execute(otherOrg),
    ).resolves.toBeUndefined();
  });

  it("refuses the create when the name cannot be looked up, rather than skip the check", async () => {
    const failing = Object.create(store, {
      resourceNames: {
        value: { resolve: () => Promise.reject(new Error("database down")) },
      },
    }) as SqliteStore;
    const error = await captureError(() =>
      newCheckDuplicateStep<typeof AgentSchema>(failing).execute(
        agentCtx(agent({ slug: "support", org: "tenant-a" })),
      ),
    );
    expect((error as ConnectError | undefined)?.code).toBe(Code.Internal);
  });

  it("names the organization by its slug, not its id", async () => {
    await store.resourceNames.claim(
      { kind: ApiResourceKind[ApiResourceKind.organization], org: "", name: "acme" },
      "org_acme",
      new Date().toISOString(),
    );
    await store.saveResource(
      ApiResourceKind.agent,
      "agt_2",
      AgentSchema,
      agent({ id: "agt_2", slug: "support", org: "org_acme" }),
    );
    const inAcme = await captureError(() =>
      newCheckDuplicateStep<typeof AgentSchema>(store).execute(
        agentCtx(agent({ slug: "support", org: "org_acme" })),
      ),
    );
    expect((inAcme as ConnectError).rawMessage).toBe(
      "Agent already exists: slug 'support' in org 'acme' (id: agt_2)",
    );
  });

  it("leaves out the organization when the name has none, and the holder when the caller cannot name it", async () => {
    const held = { state: "current", name: "orphan", org: "", id: "agt_3" } as const;
    expect(
      (await nameTakenError(store, ApiResourceKind.agent, held)).message,
    ).toBe("[already_exists] Agent already exists: slug 'orphan' (id: agt_3)");
    expect(
      (await nameTakenError(store, ApiResourceKind.agent, { ...held, org: "tenant-a", id: "" })).message,
    ).toBe("[already_exists] Agent already exists: slug 'orphan' in org 'tenant-a'");
  });
});

describe("BuildNewState", () => {
  it("clears client status, mints a prefixed ULID, stamps created audit, defaults visibility", async () => {
    // Client-provided status must be discarded (system-managed) — the
    // forged "attacker" audit event must never survive BuildNewState.
    const input = create(OrganizationSchema, {
      apiVersion: "tenancy.stigmer.ai/v1",
      kind: "Organization",
      metadata: { name: "Acme" },
      spec: { description: "a test organization" },
      status: { audit: { specAudit: { event: "attacker" } } },
    });
    const ctx = orgCtx(input);
    await newBuildNewStateStep<typeof OrganizationSchema>().execute(ctx);

    const state = ctx.newState;
    expect(state.metadata?.id).toMatch(/^org_[0-9a-hjkmnp-tv-z]{26}$/);
    expect(state.status?.audit?.specAudit?.event).toBe("created");
    expect(state.status?.audit?.statusAudit?.event).toBe("created");
    // The audit actor derives from the REQUEST's caller
    // identity — here the explicit test identity.
    expect(state.status?.audit?.specAudit?.createdBy?.id).toBe("test-caller");
    // Organization is not a blueprint kind → private default.
    expect(state.metadata?.visibility).toBe(
      ApiResourceVisibility.visibility_private,
    );
  });

  it("replaces a client-provided id and keeps an explicit visibility", async () => {
    const ctx = orgCtx(org({ id: "org_chosen" }));
    ctx.newState.metadata!.visibility = ApiResourceVisibility.visibility_org;
    await newBuildNewStateStep<typeof OrganizationSchema>().execute(ctx);
    expect(ctx.newState.metadata?.id).toMatch(/^org_[0-9a-hjkmnp-tv-z]{26}$/);
    expect(ctx.newState.metadata?.id).not.toBe("org_chosen");
    expect(ctx.newState.metadata?.visibility).toBe(
      ApiResourceVisibility.visibility_org,
    );
  });

  it("keeps an id an earlier step claimed through assignServerId", async () => {
    const ctx = orgCtx(org({ id: "org_chosen" }));
    assignServerId(ctx, "org_derived");
    await newBuildNewStateStep<typeof OrganizationSchema>().execute(ctx);
    expect(ctx.newState.metadata?.id).toBe("org_derived");
    expect(ctx.get(SERVER_ASSIGNED_ID_KEY)).toBe("org_derived");
  });

  it("re-mints a claimed id a later step rewrote: a claim names one value", async () => {
    const ctx = orgCtx(org());
    assignServerId(ctx, "org_derived");
    ctx.newState.metadata!.id = "org_rewritten";
    await newBuildNewStateStep<typeof OrganizationSchema>().execute(ctx);
    expect(ctx.newState.metadata?.id).toMatch(/^org_[0-9a-hjkmnp-tv-z]{26}$/);
  });

  it("mints for an empty id even when the claim recorded an empty one", async () => {
    const ctx = orgCtx(org());
    assignServerId(ctx, "");
    await newBuildNewStateStep<typeof OrganizationSchema>().execute(ctx);
    expect(ctx.newState.metadata?.id).toMatch(/^org_[0-9a-hjkmnp-tv-z]{26}$/);
  });
});

describe("generateId", () => {
  it("mints {prefix}_{lowercase 26-char Crockford ULID}", () => {
    const id = generateId("agt");
    expect(id).toMatch(/^agt_[0-9a-hjkmnp-tv-z]{26}$/);
    expect(generateId("agt")).not.toBe(id);
  });
});

describe("operator identity (#400) → audit-actor derivation", () => {
  it("derives the system placeholder when unconfigured and the operator when configured — the audit bytes from before the chassis", () => {
    expect(auditActorFor(trustedLocalIdentity()).id).toBe("system");

    setOperatorIdentity("op@example.test", "Op");
    const actor = auditActorFor(trustedLocalIdentity());
    expect(actor.id).toBe("op@example.test");
    expect(actor.email).toBe("op@example.test");
    expect(actor.displayName).toBe("Op");
  });

  it("a second install is a loud boot failure, not a silent overwrite", () => {
    setOperatorIdentity("op@example.test", "Op");
    expect(() => setOperatorIdentity("two@example.test", "Two")).toThrow(
      "operator identity already installed",
    );
  });
});

describe("the minting service account on the audit actor", () => {
  const minted = testCallerIdentity({
    identityId: "ida_pat",
    issuer: "stigmer",
    mintedBy: "ida_dashboard_minter",
  });

  it("a minted caller's actor names the minting account; every other identity stamps it empty", () => {
    expect(auditActorFor(minted).mintedBy).toBe("ida_dashboard_minter");
    expect(auditActorFor(minted).id).toBe("ida_pat");
    expect(auditActorFor(trustedLocalIdentity()).mintedBy).toBe("");
    expect(auditActorFor(testCallerIdentity()).mintedBy).toBe("");
  });

  it("BuildNewState stamps the caller's minter and discards a minter the request claimed", async () => {
    const forged = create(OrganizationSchema, {
      apiVersion: "tenancy.stigmer.ai/v1",
      kind: "Organization",
      metadata: { name: "Acme" },
      spec: { description: "a test organization" },
      status: {
        audit: {
          specAudit: {
            createdBy: { id: "ida_pat", mintedBy: "ida_forged" },
          },
        },
      },
    });
    const byMinted = new RequestContext(
      OrganizationSchema,
      clone(OrganizationSchema, forged),
      minted,
      ORG,
    );
    await newBuildNewStateStep<typeof OrganizationSchema>().execute(byMinted);
    expect(
      byMinted.newState.status?.audit?.specAudit?.createdBy?.mintedBy,
    ).toBe("ida_dashboard_minter");

    const byOther = orgCtx(clone(OrganizationSchema, forged));
    await newBuildNewStateStep<typeof OrganizationSchema>().execute(byOther);
    expect(
      byOther.newState.status?.audit?.specAudit?.createdBy?.mintedBy,
    ).toBe("");
  });

  it("an update by another caller keeps the creator's minter and stamps its own actor", async () => {
    const createCtx = new RequestContext(
      OrganizationSchema,
      org({ name: "Acme" }),
      minted,
      ORG,
    );
    await newResolveSlugStep<typeof OrganizationSchema>().execute(createCtx);
    await newBuildNewStateStep<typeof OrganizationSchema>().execute(createCtx);
    const existing = createCtx.newState;

    const ctx = orgCtx(org({ id: existing.metadata!.id, name: "Acme Renamed" }));
    ctx.set(EXISTING_RESOURCE_KEY, clone(OrganizationSchema, existing));
    await newBuildUpdateStateStep<typeof OrganizationSchema>().execute(ctx);

    const audit = ctx.newState.status?.audit?.specAudit;
    expect(audit?.createdBy?.mintedBy).toBe("ida_dashboard_minter");
    expect(audit?.updatedBy?.id).toBe("test-caller");
    expect(audit?.updatedBy?.mintedBy).toBe("");
  });
});

describe("BuildUpdateState", () => {
  it("preserves id/slug/org/visibility (oss#573), replaces spec, keeps creation audit", async () => {
    // The stored resource, created through the real create steps.
    const createCtx = orgCtx(org({ name: "Acme" }));
    await newResolveSlugStep<typeof OrganizationSchema>().execute(createCtx);
    await newBuildNewStateStep<typeof OrganizationSchema>().execute(createCtx);
    const existing = createCtx.newState;
    existing.metadata!.visibility = ApiResourceVisibility.visibility_org;
    const createdBy = existing.status!.audit!.specAudit!.createdBy;

    // The update request tries to change everything, including immutables.
    const request = org({ id: existing.metadata!.id, name: "Acme Renamed" });
    request.metadata!.slug = "attempted-new-slug";
    request.metadata!.org = "attempted-new-org";
    request.spec!.description = "updated description";

    const ctx = orgCtx(request);
    ctx.set(EXISTING_RESOURCE_KEY, clone(OrganizationSchema, existing));
    await newBuildUpdateStateStep<typeof OrganizationSchema>().execute(ctx);

    const updated = ctx.newState;
    expect(updated.metadata?.id).toBe(existing.metadata?.id);
    expect(updated.metadata?.slug).toBe(existing.metadata?.slug);
    expect(updated.metadata?.org).toBe(existing.metadata?.org);
    expect(updated.metadata?.visibility).toBe(
      ApiResourceVisibility.visibility_org,
    );
    expect(updated.metadata?.name).toBe("Acme Renamed");
    expect(updated.spec?.description).toBe("updated description");
    expect(updated.status?.audit?.specAudit?.event).toBe("updated");
    expect(updated.status?.audit?.specAudit?.createdBy?.id).toBe(createdBy?.id);
    expect(updated.status?.audit?.statusAudit?.event).toBe("updated");
  });
});

describe("loaders", () => {
  it("LoadExisting loads by id with its stored bytes, refuses an update with no id, and pins the NotFound copy", async () => {
    const existing = agent({ id: "agt_1", slug: "support", org: "acme" });
    await store.saveResource(ApiResourceKind.agent, "agt_1", AgentSchema, existing);

    const byId = agentCtx(agent({ id: "agt_1", org: "acme" }));
    await newLoadExistingStep<typeof AgentSchema>(store).execute(byId);
    expect(byId.get(EXISTING_RESOURCE_KEY)).toBeDefined();
    expect(byId.get(EXISTING_RESOURCE_BYTES_KEY)).toBeInstanceOf(Uint8Array);

    const bySlug = agentCtx(agent({ slug: "support", org: "acme" }));
    const slugError = await captureError(() =>
      newLoadExistingStep<typeof AgentSchema>(store).execute(bySlug),
    );
    expect((slugError as ConnectError).code).toBe(Code.InvalidArgument);
    expect((slugError as ConnectError).rawMessage).toBe(
      "resource.metadata.id is required: an update names the agent by its id",
    );

    const missing = agentCtx(agent({ id: "ghost" }));
    const error = await captureError(() =>
      newLoadExistingStep<typeof AgentSchema>(store).execute(missing),
    );
    expect((error as ConnectError).code).toBe(Code.NotFound);
    expect((error as ConnectError).rawMessage).toBe("Agent not found: ghost");
  });

  it("LoadForApply sets the create/update flags and never fails on not-found", async () => {
    const fresh = agentCtx(agent({ slug: "new-agent", org: "acme" }));
    await newLoadForApplyStep<typeof AgentSchema>(store).execute(fresh);
    expect(fresh.get(SHOULD_CREATE_KEY)).toBe(true);
    expect(fresh.get(EXISTS_IN_DATABASE_KEY)).toBe(false);

    await store.saveResource(
      ApiResourceKind.agent,
      "agt_1",
      AgentSchema,
      agent({ id: "agt_1", slug: "support", org: "acme" }),
    );
    const found = agentCtx(agent({ slug: "support", org: "acme" }));
    await newLoadForApplyStep<typeof AgentSchema>(store).execute(found);
    expect(found.get(SHOULD_CREATE_KEY)).toBe(false);
    expect(found.newState.metadata?.id).toBe("agt_1");
  });

  it("LoadTarget loads by id-wrapper and rejects empty/unknown ids", async () => {
    await store.saveResource(
      ORG,
      "acme",
      OrganizationSchema,
      org({ id: "acme", slug: "acme" }),
    );

    const ctx = new RequestContext(
      ApiResourceIdSchema,
      create(ApiResourceIdSchema, { value: "acme" }),
      testCallerIdentity(),
      ORG,
    );
    await newLoadTargetStep(store, OrganizationSchema).execute(ctx);
    expect(ctx.get(TARGET_RESOURCE_KEY)).toBeDefined();

    const empty = new RequestContext(
      ApiResourceIdSchema,
      create(ApiResourceIdSchema, { value: "" }),
      testCallerIdentity(),
      ORG,
    );
    const error = await captureError(() =>
      newLoadTargetStep(store, OrganizationSchema).execute(empty),
    );
    expect((error as ConnectError).rawMessage).toBe("resource id is required");
  });
});

describe("delete steps + persist", () => {
  it("Extract → LoadForDelete → Delete round-trips through the store", async () => {
    await store.saveResource(
      ORG,
      "acme",
      OrganizationSchema,
      org({ id: "acme", slug: "acme" }),
    );

    const ctx = new RequestContext(
      ApiResourceIdSchema,
      create(ApiResourceIdSchema, { value: "acme" }),
      testCallerIdentity(),
      ORG,
    );
    await newExtractResourceIdStep<typeof ApiResourceIdSchema>().execute(ctx);
    expect(ctx.get(RESOURCE_ID_KEY)).toBe("acme");

    await newLoadExistingForDeleteStep(store, OrganizationSchema).execute(ctx);
    expect(ctx.get(EXISTING_RESOURCE_KEY)).toBeDefined();

    await newDeleteResourceStep<typeof ApiResourceIdSchema>(store).execute(ctx);
    await expect(
      store.getResource(ORG, "acme", OrganizationSchema),
    ).rejects.toThrow("resource not found");
  });

  it("Persist saves newState and requires an id", async () => {
    const ctx = orgCtx(org({ id: "acme", slug: "acme" }));
    await newPersistStep<typeof OrganizationSchema>(store, UNBOUND_CREDENTIAL_BINDING).execute(ctx);
    const stored = await store.getResource(ORG, "acme", OrganizationSchema);
    expect(stored.metadata?.name).toBe("Acme");

    const noId = orgCtx(org());
    const error = await captureError(() =>
      newPersistStep<typeof OrganizationSchema>(store, UNBOUND_CREDENTIAL_BINDING).execute(noId),
    );
    expect((error as ConnectError).code).toBe(Code.Internal);
  });

  it("Persist answers a custom save's own refusal as it is, and any other save failure as Internal", async () => {
    const refused = await captureError(() =>
      newPersistStep<typeof OrganizationSchema>(store, UNBOUND_CREDENTIAL_BINDING, () =>
        Promise.reject(new ConnectError("held", Code.FailedPrecondition)),
      ).execute(orgCtx(org({ id: "acme", slug: "acme" }))),
    );
    expect((refused as ConnectError).code).toBe(Code.FailedPrecondition);
    const faulted = await captureError(() =>
      newPersistStep<typeof OrganizationSchema>(store, UNBOUND_CREDENTIAL_BINDING, () =>
        Promise.reject(new Error("disk full")),
      ).execute(orgCtx(org({ id: "acme", slug: "acme" }))),
    );
    expect((faulted as ConnectError).code).toBe(Code.Internal);
  });
});

describe("IndexSearch (best-effort)", () => {
  const extractor = {
    getSearchIndexEntry(): SearchIndexEntry {
      return {
        name: "Acme",
        description: "a test organization",
        tags: "",
        org: "",
        visibility: "visibility_private",
        createdAt: 1,
      };
    },
  };

  it("indexes the persisted resource", async () => {
    const ctx = orgCtx(org({ id: "acme", slug: "acme" }));
    await newIndexSearchStep<typeof OrganizationSchema>(
      store,
      extractor,
      silentLogger,
    ).execute(ctx);

    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(store.path());
    const row = db
      .prepare(`SELECT name FROM search_index WHERE resource_id = 'acme'`)
      .get() as { name: string } | undefined;
    db.close();
    expect(row?.name).toBe("Acme");
  });

  it("writes nothing and warns nothing for a resource search leaves out", async () => {
    const upsert = vi.spyOn(store, "upsertSearchIndex");
    const warn = vi.fn();
    await newIndexSearchStep<typeof OrganizationSchema>(
      store,
      { getSearchIndexEntry: () => undefined },
      { ...silentLogger, warn },
    ).execute(orgCtx(org({ id: "acme", slug: "acme" })));
    expect(upsert).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it("a store failure logs a warning and never fails the pipeline", async () => {
    await store.close(); // force the failure
    const warnings: string[] = [];
    const logger: Logger = {
      ...silentLogger,
      warn(message) {
        warnings.push(message);
      },
    };
    const ctx = orgCtx(org({ id: "acme" }));
    await expect(
      newIndexSearchStep<typeof OrganizationSchema>(
        store,
        extractor,
        logger,
      ).execute(ctx),
    ).resolves.toBeUndefined();
    expect(warnings.some((w) => w.includes("best-effort"))).toBe(true);
  });
});

describe("ValidateProto", () => {
  it("passes a valid resource and maps violations to InvalidArgument", async () => {
    await expect(
      Promise.resolve(
        newValidateProtoStep<typeof OrganizationSchema>().execute(orgCtx()),
      ),
    ).resolves.toBeUndefined();

    const bad = orgCtx(org({ slug: "BadSlug" }));
    const error = await Promise.resolve()
      .then(() =>
        newValidateProtoStep<typeof OrganizationSchema>().execute(bad),
      )
      .catch((e: unknown) => e);
    expect((error as ConnectError).code).toBe(Code.InvalidArgument);
  });

  it("fails the request when the check itself could not run: it is never let through unchecked", async () => {
    const check = vi.spyOn(validator(), "validate").mockReturnValueOnce({
      kind: "error",
      error: new RuntimeError("no such overload"),
      violations: undefined,
    } as ReturnType<ReturnType<typeof validator>["validate"]>);
    try {
      const error = (await captureError(() =>
        newValidateProtoStep<typeof OrganizationSchema>().execute(orgCtx()),
      )) as ConnectError;
      expect(error.code).toBe(Code.Internal);
      expect(error.rawMessage).toBe("validation could not run: no such overload");
    } finally {
      check.mockRestore();
    }
  });

  // One case per bound on the metadata every kind shares (stigmer#1283):
  // a slug as long as a reference holds, a name as long as a label.
  it.each([
    ["slug", { slug: `a${"b".repeat(62)}` }, { slug: `a${"b".repeat(63)}` }],
    ["name", { name: "n".repeat(200) }, { name: "n".repeat(201) }],
  ])(
    "accepts metadata.%s at its bound and refuses it one past",
    async (_field, atBound, pastBound) => {
      await newValidateProtoStep<typeof OrganizationSchema>().execute(
        orgCtx(org(atBound)),
      );
      const error = await Promise.resolve()
        .then(() =>
          newValidateProtoStep<typeof OrganizationSchema>().execute(
            orgCtx(org(pastBound)),
          ),
        )
        .catch((e: unknown) => e);
      expect((error as ConnectError).code).toBe(Code.InvalidArgument);
    },
  );
});

describe("ValidateProto of the state a write builds", () => {
  // A row stored before the label and tag rules may hold values they
  // refuse. A write that leaves them as stored keeps them; a write that
  // changes them is held to the rules, and every other rule still binds.
  const BREAKING = { labels: { "team name": "x" }, tags: ["Prod"] };

  function stateCtx(
    state: ReturnType<typeof org>,
    stored: ReturnType<typeof org> | undefined,
  ): RequestContext<typeof OrganizationSchema> {
    const ctx = orgCtx(state);
    if (stored !== undefined) {
      ctx.set(EXISTING_RESOURCE_KEY, stored);
    }
    return ctx;
  }

  function withMetadata(
    base: ReturnType<typeof org>,
    metadata: { labels?: Record<string, string>; tags?: string[] },
  ): ReturnType<typeof org> {
    const out = clone(OrganizationSchema, base);
    if (metadata.labels !== undefined) out.metadata!.labels = { ...metadata.labels };
    if (metadata.tags !== undefined) out.metadata!.tags = [...metadata.tags];
    return out;
  }

  async function refusal(ctx: RequestContext<typeof OrganizationSchema>): Promise<unknown> {
    return Promise.resolve()
      .then(() => newValidateProtoStep<typeof OrganizationSchema>({ of: "state" }).execute(ctx))
      .then(
        () => undefined,
        (e: unknown) => e,
      );
  }

  it("keeps stored labels and tags the rules refuse when the write leaves them as stored", async () => {
    const stored = withMetadata(org({ slug: "acme" }), BREAKING);
    const state = withMetadata(org({ slug: "acme", name: "Acme Renamed" }), BREAKING);
    expect(await refusal(stateCtx(state, stored))).toBeUndefined();
  });

  it("refuses labels or tags the write changes to values the rules refuse", async () => {
    const stored = withMetadata(org({ slug: "acme" }), { labels: { team: "x" }, tags: ["prod"] });
    for (const changed of [{ labels: { "team name": "x" } }, { tags: ["Prod"] }]) {
      const error = await refusal(stateCtx(withMetadata(org({ slug: "acme" }), changed), stored));
      expect((error as ConnectError).code).toBe(Code.InvalidArgument);
    }
  });

  it("excuses labels only when every one is as stored: one added, dropped, renamed or revalued is a change", async () => {
    const stored = withMetadata(org({ slug: "acme" }), { labels: { "team name": "x", tier: "gold" } });
    const changes: Record<string, string>[] = [
      { "team name": "x", tier: "gold", region: "eu" },
      { "team name": "x" },
      { "team name": "x", level: "gold" },
      { "team name": "x", tier: "silver" },
    ];
    for (const labels of changes) {
      const error = await refusal(stateCtx(withMetadata(org({ slug: "acme" }), { labels }), stored));
      expect((error as ConnectError | undefined)?.code, JSON.stringify(labels)).toBe(Code.InvalidArgument);
    }
  });

  it("excuses tags only when every one is as stored and in its place", async () => {
    const stored = withMetadata(org({ slug: "acme" }), { tags: ["Prod", "eu"] });
    for (const tags of [["Prod", "eu", "gold"], ["Prod"], ["Prod", "us"], ["eu", "Prod"]]) {
      const error = await refusal(stateCtx(withMetadata(org({ slug: "acme" }), { tags }), stored));
      expect((error as ConnectError | undefined)?.code, JSON.stringify(tags)).toBe(Code.InvalidArgument);
    }
  });

  it("excuses the one left as stored and still refuses the other", async () => {
    const stored = withMetadata(org({ slug: "acme" }), BREAKING);
    const error = await refusal(
      stateCtx(withMetadata(org({ slug: "acme" }), { ...BREAKING, tags: ["Staging"] }), stored),
    );
    expect((error as ConnectError).rawMessage).toContain("metadata.tags");
    expect((error as ConnectError).rawMessage).not.toContain("metadata.labels");
  });

  it("still refuses any other rule a stored row with unchanged labels breaks", async () => {
    const stored = withMetadata(org({ slug: "acme" }), BREAKING);
    const error = await refusal(stateCtx(withMetadata(org({ slug: "BadSlug" }), BREAKING), stored));
    expect((error as ConnectError).code).toBe(Code.InvalidArgument);
    expect((error as ConnectError).rawMessage).toContain("metadata.slug");
    // The labels and tags the write left as stored are not among them.
    expect((error as ConnectError).rawMessage).not.toMatch(/more violation/);
  });

  it("holds a create, which has no stored row, to every rule", async () => {
    const error = await refusal(stateCtx(withMetadata(org({ slug: "acme" }), BREAKING), undefined));
    expect((error as ConnectError).code).toBe(Code.InvalidArgument);
  });
});

describe("ValidateVisibility", () => {
  it("rejects an unsupported level with the cloud-identical copy", async () => {
    const input = org();
    input.metadata!.visibility = ApiResourceVisibility.visibility_child_orgs;
    const ctx = orgCtx(input);
    const error = await Promise.resolve()
      .then(() =>
        newValidateVisibilityStep<typeof OrganizationSchema>().execute(ctx),
      )
      .catch((e: unknown) => e);
    expect((error as ConnectError).code).toBe(Code.InvalidArgument);
    expect((error as ConnectError).rawMessage).toContain(
      "organization resources cannot be set to visibility_child_orgs",
    );
    expect((error as ConnectError).rawMessage).toContain(
      "Supported visibility levels:",
    );
  });

  it("always accepts private and unspecified (no visibility grant)", async () => {
    await expect(
      Promise.resolve(
        newValidateVisibilityStep<typeof OrganizationSchema>().execute(
          orgCtx(),
        ),
      ),
    ).resolves.toBeUndefined();
  });
});

describe("references (agent spec as the vehicle)", () => {
  function agent(skillOrg: string) {
    return create(AgentSchema, {
      apiVersion: "agentic.stigmer.ai/v1",
      kind: "Agent",
      metadata: { name: "Helper", org: "acme" },
      spec: {
        instructions: "help the user with their tasks",
        skillRefs: [
          { kind: ApiResourceKind.skill, slug: "writing", org: skillOrg },
        ],
      },
    });
  }

  it("NormalizeReferences fills EMPTY ref orgs from metadata.org and preserves explicit ones", async () => {
    const ctx = new RequestContext(
      AgentSchema,
      agent(""),
      testCallerIdentity(),
      ApiResourceKind.agent,
    );
    await newNormalizeReferencesStep<typeof AgentSchema>(store).execute(ctx);
    expect(ctx.newState.spec?.skillRefs[0]?.org).toBe("acme");

    const explicit = new RequestContext(
      AgentSchema,
      agent("other-org"),
      testCallerIdentity(),
      ApiResourceKind.agent,
    );
    await newNormalizeReferencesStep<typeof AgentSchema>(store).execute(explicit);
    expect(explicit.newState.spec?.skillRefs[0]?.org).toBe("other-org");
  });

  it("ValidateReferences rejects a missing plugin with FailedPrecondition and the pinned copy", async () => {
    const withPlugin = create(AgentSchema, {
      apiVersion: "agentic.stigmer.ai/v1",
      kind: "Agent",
      metadata: { name: "Helper", org: "acme" },
      spec: {
        instructions: "help the user with their tasks",
        plugins: [{ kind: ApiResourceKind.plugin, slug: "ghost", org: "acme" }],
      },
    });
    const ctx = new RequestContext(
      AgentSchema,
      withPlugin,
      testCallerIdentity(),
      ApiResourceKind.agent,
    );
    const error = await captureError(() =>
      newValidateReferencesStep<typeof AgentSchema>(
        store,
        newPermissiveSingleTeamAuthorizer(),
      ).execute(ctx),
    );
    expect((error as ConnectError).code).toBe(Code.FailedPrecondition);
    expect((error as ConnectError).rawMessage).toContain(
      "referenced plugin(s) not found: 'ghost' (org: acme)",
    );
  });
});

describe("list helpers (shared by every domain)", () => {
  function ts(seconds: number, nanos = 0) {
    return create(TimestampSchema, { seconds: BigInt(seconds), nanos });
  }

  describe("compareCreatedAtDesc", () => {
    it("answers 0 when both timestamps are missing", () => {
      expect(compareCreatedAtDesc(undefined, undefined)).toBe(0);
    });

    it("orders a timestamped entry before an untimestamped one", () => {
      expect(compareCreatedAtDesc(ts(1), undefined)).toBe(-1);
      expect(compareCreatedAtDesc(undefined, ts(1))).toBe(1);
    });

    it("orders by seconds descending (newest first)", () => {
      expect(compareCreatedAtDesc(ts(20), ts(10))).toBe(-1);
      expect(compareCreatedAtDesc(ts(10), ts(20))).toBe(1);
    });

    it("breaks a seconds tie by nanos descending", () => {
      expect(compareCreatedAtDesc(ts(10, 500), ts(10, 100))).toBe(-1);
      expect(compareCreatedAtDesc(ts(10, 100), ts(10, 500))).toBe(1);
    });

    it("answers 0 on a full tie", () => {
      expect(compareCreatedAtDesc(ts(10, 100), ts(10, 100))).toBe(0);
    });
  });

  describe("matchesAllLabels", () => {
    it("matches everything when the filter is empty", () => {
      expect(matchesAllLabels({}, {})).toBe(true);
      expect(matchesAllLabels({ a: "1" }, {})).toBe(true);
    });

    it("requires EVERY filter entry to match (AND semantics)", () => {
      const labels = { a: "1", b: "2" };
      expect(matchesAllLabels(labels, { a: "1", b: "2" })).toBe(true);
      expect(matchesAllLabels(labels, { a: "1", c: "3" })).toBe(false);
    });

    it("rejects a value mismatch on a present key", () => {
      expect(matchesAllLabels({ a: "1" }, { a: "2" })).toBe(false);
    });
  });
});
