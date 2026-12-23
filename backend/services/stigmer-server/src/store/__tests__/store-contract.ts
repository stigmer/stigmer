/**
 * The driver-agnostic Store contract suite — every behavior a driver must
 * satisfy identically, extracted from the sqlite driver tests when the
 * Postgres driver arrived. Each driver invokes
 * describeStoreContract with its own fixture; the assertions here may only
 * speak the Store interface (plus the two named escape hatches below for
 * arms the interface deliberately cannot express).
 *
 * Covered contracts and their provenance: resource CRUD round-trips,
 * updateResource atomic RMW incl. the no-lost-update guarantee
 * (per-resource atomicity — the parallel-updates assertion is
 * deliberately order-agnostic: sqlite serializes globally, Postgres
 * per-row), the guarded write (a read that keeps the stored bytes, and a
 * swap on them that lands once and loses to any write in between or to a
 * delete, inserting nothing), findAllByField's filter (the rows whose field equals the
 * value, as stored bytes), audit ordering + the #341 single-holder tag move,
 * the terminal-immutable schedule-run ledger, the engine-neutral search
 * read semantics (token match / single-term prefix / AND; wire-ready 0–1
 * scores; list-mode newest-first at exactly 1.0 — search-mode ranking
 * ORDER is deliberately NOT asserted here, it is driver-relative), the
 * resource-name table (one winner of
 * concurrent claims, lazy expiry, renames that move, take back, revert and
 * overlap to one current name, the names a rename sets aside held until it
 * commits or is undone, a release that frees only its own names), OAuth grants, once-only pending-state
 * redemption with its 10-minute TTL, the organization deletion table (one
 * winner of concurrent marks, transitions that apply only from the phase
 * they name), removal of one organization's side-store records, the
 * closed-store failure mode, and
 * the list index (../list-index.ts): one organization's or one parent's
 * rows newest first, a cursor walk with no gap and no duplicate, rows
 * left out by the keys they hold, keys
 * that follow an update and vanish with a delete, and exactness whoever
 * wrote the row — a row written the way a binary that does not know the
 * index writes it is read from its bytes and repaired, the reconciliation
 * at open leaves nothing unproven, a row written under another revision
 * of a declaration is re-derived, and an undecodable one is marked once,
 * read by no list and named to every sweep until a rewrite, a new
 * revision or the next open re-judges it; and
 * the create-only insert and the reporting delete with the permission
 * history they can append (../permission-history.ts): one winner of
 * concurrent inserts, one entry per row change read from the row itself,
 * none for a refused insert or an empty delete, per-organization numbers
 * in order with times that never go back, and an entry the table refuses
 * rolling its row back; and the history's read, one organization's
 * entries newest first below a number or oldest first above one, a page
 * at a time.
 *
 * Driver-physical behavior (column layouts, FTS5/tsvector internals,
 * migration chains, the repair's lock ordering) stays in each driver's own
 * tests.
 */
import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { SessionSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/api_pb";
import type { Session } from "@stigmer/apis/ai/stigmer/agentic/session/v1/api_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { GrantSchema } from "@stigmer/apis/ai/stigmer/iam/grant/v1/api_pb";
import type { Grant } from "@stigmer/apis/ai/stigmer/iam/grant/v1/api_pb";
import {
  OrganizationSchema,
  OrganizationStatusSchema,
} from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/api_pb";
import { ApiResourceAuditActorSchema, ApiResourceAuditSchema } from "@stigmer/apis/ai/stigmer/commons/apiresource/status_pb";

import { AuditNotFoundError, ResourceNotFoundError } from "../interface.js";
import type {
  ConnectAttemptRecord,
  PendingOAuthState,
  PendingOAuthStateStore,
  ResourceNameRename,
  ResourceNameUndo,
  SearchIndexEntry,
  Store,
  StoreOpenOptions,
} from "../interface.js";
import { declareListIndex, field, label } from "../list-index.js";
import type { ListIndexRow } from "../list-index.js";
import type { PermissionChange } from "../permission-history.js";
import { makeOrganization } from "./support.js";
import { UNCOMMITTED_RENAME_HOLD_MS } from "../resource-names.js";
import { etagOf } from "../etag.js";

/** The kit's own declaration, so the arms do not depend on the server's list. */
export const CONTRACT_SESSION_INDEX = declareListIndex({
  kind: ApiResourceKind.session,
  schema: SessionSchema,
  revision: 1,
  keys: {
    agent: field("status.agent_id"),
    channel: label("stigmer.ai/channel-id"),
  },
});

/** The kit's access-row declaration, so the history arms prove the list keys ride the door. */
export const CONTRACT_GRANT_INDEX = declareListIndex({
  kind: ApiResourceKind.grant,
  schema: GrantSchema,
  revision: 1,
  keys: {
    principal: field("spec.principal.id"),
  },
});

/** What every contract store opens with. */
export const CONTRACT_STORE_OPTIONS: StoreOpenOptions = {
  listIndexes: [CONTRACT_SESSION_INDEX, CONTRACT_GRANT_INDEX],
};

/** One permission-history entry as the driver stored it, read raw by the fixture. */
export interface PermissionHistoryRow {
  readonly org: string;
  readonly sequence: number;
  readonly occurredAt: string;
  readonly change: string;
  readonly cause: string;
  readonly actorId: string;
  readonly actorClass: string;
  readonly grantId: string;
  readonly principalKind: string;
  readonly principalId: string;
  readonly principalRelation: string;
  readonly relation: string;
  readonly resourceKind: string;
  readonly resourceId: string;
  readonly data: Uint8Array;
}

/** One fresh, isolated store per test, plus the driver escape hatches. */
export interface StoreContractFixture {
  store: Store;
  /**
   * Writes a resource exactly as a binary that does not know the list
   * index writes it — the row and `updated_at`, nothing else — the way
   * the old pod writes while a roll overlaps it with the new one.
   */
  writeAsOlderBinary(
    kind: ApiResourceKind,
    id: string,
    data: Uint8Array,
  ): Promise<void>;
  /**
   * Replaces a stored row's bytes and nothing else, its `updated_at` and
   * list stamp kept: a repair made outside the store that does not reset
   * the stamp, which the store does not support and sees only at its next
   * open (README.md, "The list index").
   */
  writeBytesKeepingStamp(
    kind: ApiResourceKind,
    id: string,
    data: Uint8Array,
  ): Promise<void>;
  /**
   * Counts a kind's rows whose list facts are not proven current under
   * `revision`, as the driver judges it; without a revision (an undeclared
   * kind carries none), its unstamped rows.
   */
  countUnproven(kind: ApiResourceKind, revision?: number): Promise<number>;
  /**
   * Opens a second store over the same database (running its
   * reconciliation at open); the fixture closes it at cleanup.
   */
  openAnother(options: StoreOpenOptions): Promise<Store>;
  /**
   * Counts pending_oauth_state rows directly (the expired-state arm must
   * prove the row is DELETED, not merely unredeemable).
   */
  countPendingOAuthStates(): Promise<number>;
  /**
   * Every grant_history row, by organization then number, read raw,
   * so the write arms prove what was written without the Store's own read.
   */
  permissionHistory(): Promise<PermissionHistoryRow[]>;
  /**
   * Re-stamps one grant_history entry's time, written raw: the only
   * way a test holds entries older than now, and entries that share a
   * millisecond, without waiting on the clock.
   */
  stampPermissionHistory(org: string, sequence: number, occurredAt: string): Promise<void>;
  cleanup(): Promise<void>;
}

const KIND = ApiResourceKind.organization;

/** A raw grant_history row, as either driver's client returns it, in the kit's shape. */
export function permissionHistoryRowOf(
  row: Record<string, string | number | Uint8Array>,
): PermissionHistoryRow {
  const text = (column: string): string => String(row[column]);
  return {
    org: text("org"),
    sequence: Number(row.sequence),
    occurredAt: text("occurred_at"),
    change: text("change"),
    cause: text("cause"),
    actorId: text("actor_id"),
    actorClass: text("actor_class"),
    grantId: text("grant_id"),
    principalKind: text("principal_kind"),
    principalId: text("principal_id"),
    principalRelation: text("principal_relation"),
    relation: text("relation"),
    resourceKind: text("resource_kind"),
    resourceId: text("resource_id"),
    data: new Uint8Array(row.data as Uint8Array),
  };
}

/**
 * Every driver passes its fixture factory; the factory opens its store
 * with `CONTRACT_STORE_OPTIONS`.
 */
export function describeStoreContract(
  makeFixture: () => Promise<StoreContractFixture>,
): void {
  let fx: StoreContractFixture;

  beforeEach(async () => {
    fx = await makeFixture();
  });

  afterEach(async () => {
    await fx.cleanup();
  });

  describe("resource CRUD", () => {
    it("round-trips a resource through save and get", async () => {
      const org = makeOrganization({ id: "acme" });
      await fx.store.saveResource(KIND, "acme", OrganizationSchema, org);

      const loaded = await fx.store.getResource(
        KIND,
        "acme",
        OrganizationSchema,
      );
      expect(loaded.metadata?.name).toBe("Acme");
    });

    it("saveResource upserts on kind+id", async () => {
      await fx.store.saveResource(
        KIND,
        "acme",
        OrganizationSchema,
        makeOrganization(),
      );
      await fx.store.saveResource(
        KIND,
        "acme",
        OrganizationSchema,
        makeOrganization({ description: "second write" }),
      );
      const loaded = await fx.store.getResource(
        KIND,
        "acme",
        OrganizationSchema,
      );
      expect(loaded.spec?.description).toBe("second write");
      expect(await fx.store.listResources(KIND)).toHaveLength(1);
    });

    it("getResource throws ResourceNotFoundError with the kind/id detail", async () => {
      await expect(
        fx.store.getResource(KIND, "ghost", OrganizationSchema),
      ).rejects.toThrow(ResourceNotFoundError);
      await expect(
        fx.store.getResource(KIND, "ghost", OrganizationSchema),
      ).rejects.toThrow("resource not found: organization/ghost");
    });

    it("deleteResource is a silent no-op for a missing resource", async () => {
      await expect(fx.store.deleteResource(KIND, "ghost")).resolves.toBe(false);
    });

    it("listResources returns an empty array (never undefined) for an empty kind", async () => {
      expect(await fx.store.listResources(KIND)).toEqual([]);
    });

    it("deleteResourcesByKind returns the deleted count", async () => {
      await fx.store.saveResource(
        KIND,
        "acme",
        OrganizationSchema,
        makeOrganization({ id: "acme" }),
      );
      await fx.store.saveResource(
        KIND,
        "beta",
        OrganizationSchema,
        makeOrganization({ id: "beta" }),
      );
      await fx.store.saveResource(
        KIND,
        "acme-2",
        OrganizationSchema,
        makeOrganization({ id: "acme-2" }),
      );

      expect(await fx.store.deleteResourcesByKind(KIND)).toBe(3);
    });
  });

  describe("updateResource (atomic RMW)", () => {
    it("applies the mutation and returns the persisted message", async () => {
      await fx.store.saveResource(
        KIND,
        "acme",
        OrganizationSchema,
        makeOrganization(),
      );

      const updated = await fx.store.updateResource(
        KIND,
        "acme",
        OrganizationSchema,
        (org) => {
          org.spec!.description = "mutated";
        },
      );
      expect(updated.spec?.description).toBe("mutated");

      const reloaded = await fx.store.getResource(
        KIND,
        "acme",
        OrganizationSchema,
      );
      expect(reloaded.spec?.description).toBe("mutated");
    });

    it("a throwing modify skips the write and propagates (transaction rolled back)", async () => {
      await fx.store.saveResource(
        KIND,
        "acme",
        OrganizationSchema,
        makeOrganization({ description: "original" }),
      );

      await expect(
        fx.store.updateResource(KIND, "acme", OrganizationSchema, () => {
          throw new Error("modify failed");
        }),
      ).rejects.toThrow("modify failed");

      const reloaded = await fx.store.getResource(
        KIND,
        "acme",
        OrganizationSchema,
      );
      expect(reloaded.spec?.description).toBe("original");
      // The rolled-back transaction must not leave the connection wedged.
      await expect(
        fx.store.updateResource(KIND, "acme", OrganizationSchema, (org) => {
          org.spec!.description = "after rollback";
        }),
      ).resolves.toBeDefined();
    });

    it("throws ResourceNotFoundError for a missing resource", async () => {
      await expect(
        fx.store.updateResource(KIND, "ghost", OrganizationSchema, () => {}),
      ).rejects.toThrow(ResourceNotFoundError);
    });

    it("parallel updates to ONE resource both land — no lost update (per-resource atomicity)", async () => {
      await fx.store.saveResource(
        KIND,
        "acme",
        OrganizationSchema,
        makeOrganization({ description: "" }),
      );
      await Promise.all([
        fx.store.updateResource(KIND, "acme", OrganizationSchema, (org) => {
          org.spec!.description += "|first";
        }),
        fx.store.updateResource(KIND, "acme", OrganizationSchema, (org) => {
          org.spec!.description += "|second";
        }),
      ]);
      const reloaded = await fx.store.getResource(
        KIND,
        "acme",
        OrganizationSchema,
      );
      // Order is driver-relative (sqlite serializes globally, Postgres
      // per-row); the CONTRACT is that neither write is lost.
      expect(["|first|second", "|second|first"]).toContain(
        reloaded.spec?.description,
      );
    });

    it("parallel updates to DIFFERENT resources both land", async () => {
      await fx.store.saveResource(
        KIND,
        "acme",
        OrganizationSchema,
        makeOrganization({ id: "acme" }),
      );
      await fx.store.saveResource(
        KIND,
        "beta",
        OrganizationSchema,
        makeOrganization({ id: "beta" }),
      );

      await Promise.all([
        fx.store.updateResource(KIND, "acme", OrganizationSchema, (org) => {
          org.spec!.description = "acme-updated";
        }),
        fx.store.updateResource(KIND, "beta", OrganizationSchema, (org) => {
          org.spec!.description = "beta-updated";
        }),
      ]);

      const acme = await fx.store.getResource(KIND, "acme", OrganizationSchema);
      const beta = await fx.store.getResource(KIND, "beta", OrganizationSchema);
      expect(acme.spec?.description).toBe("acme-updated");
      expect(beta.spec?.description).toBe("beta-updated");
    });
  });

  describe("field and label queries", () => {
    it("findByField matches camelCase paths with snake_case fallback (two-probe lookup)", async () => {
      await fx.store.saveResource(
        KIND,
        "acme",
        OrganizationSchema,
        makeOrganization({ id: "acme" }),
      );
      await fx.store.saveResource(
        KIND,
        "beta",
        OrganizationSchema,
        makeOrganization({ id: "beta", name: "Beta", description: "target" }),
      );

      const bySpec = await fx.store.findByField(
        KIND,
        "spec.description",
        "target",
        OrganizationSchema,
      );
      expect(bySpec.metadata?.id).toBe("beta");

      // "apiVersion" resolves via camelCase→snake_case ("api_version").
      const byTop = await fx.store.findByField(
        KIND,
        "apiVersion",
        "tenancy.stigmer.ai/v1",
        OrganizationSchema,
      );
      expect(byTop.metadata).toBeDefined();
    });

    it("findByField throws ResourceNotFoundError naming the predicate", async () => {
      await expect(
        fx.store.findByField(
          KIND,
          "spec.description",
          "none",
          OrganizationSchema,
        ),
      ).rejects.toThrow(
        "resource not found: organization where spec.description=none",
      );
    });

    it("findAllByField returns exactly the rows whose field equals the value, as their stored bytes", async () => {
      await fx.store.saveResource(
        KIND,
        "acme",
        OrganizationSchema,
        makeOrganization({ id: "acme" }),
      );
      await fx.store.saveResource(
        KIND,
        "beta",
        OrganizationSchema,
        makeOrganization({ id: "beta", description: "only-this-one" }),
      );

      const rows = await fx.store.findAllByField(
        KIND,
        "spec.description",
        "only-this-one",
        OrganizationSchema,
      );
      expect(
        rows.map((row) => fromBinary(OrganizationSchema, row).metadata?.id),
      ).toEqual(["beta"]);
      expect(
        await fx.store.findAllByField(
          KIND,
          "spec.description",
          "nobody-carries-this",
          OrganizationSchema,
        ),
        "a value no row carries matches nothing",
      ).toEqual([]);
    });

    it("findAllByLabel matches metadata.labels entries", async () => {
      await fx.store.saveResource(
        KIND,
        "acme",
        OrganizationSchema,
        makeOrganization({
          id: "acme",
          labels: { "stigmer.ai/system": "true" },
        }),
      );
      await fx.store.saveResource(
        KIND,
        "beta",
        OrganizationSchema,
        makeOrganization({
          id: "beta",
          labels: { "stigmer.ai/system": "false" },
        }),
      );

      const matches = await fx.store.findAllByLabel(
        KIND,
        "stigmer.ai/system",
        "true",
        OrganizationSchema,
      );
      expect(matches).toHaveLength(1);
    });
  });

  // The maintenance surface: keyset paging from "", stale-expectation
  // loses, deleted-row loses.
  describe("maintenance surface: raw ordered scan + bytes-level CAS", () => {
    it('findResourcesRawOrderedAfter pages the whole kind in id order from ""', async () => {
      for (const id of ["raw-b", "raw-a", "raw-c"]) {
        await fx.store.saveResource(
          KIND,
          id,
          OrganizationSchema,
          makeOrganization({ id }),
        );
      }

      const firstPage = await fx.store.findResourcesRawOrderedAfter(
        KIND,
        "",
        2,
      );
      expect(firstPage.map((row) => row.id)).toEqual(["raw-a", "raw-b"]);
      // The bytes are the EXACT stored marshaling — they parse back to the
      // row (the CAS guards on these same bytes).
      const parsed = fromBinary(OrganizationSchema, firstPage[0]!.data);
      expect(parsed.metadata?.id).toBe("raw-a");

      const lastId = firstPage[firstPage.length - 1]!.id;
      const secondPage = await fx.store.findResourcesRawOrderedAfter(
        KIND,
        lastId,
        2,
      );
      expect(secondPage.map((row) => row.id)).toEqual(["raw-c"]);

      await expect(
        fx.store.findResourcesRawOrderedAfter(KIND, "", 0),
      ).rejects.toThrow("limit must be positive");
    });

    it("replaceResourceDataIfUnchanged applies against the read bytes and loses to any interleaved write", async () => {
      await fx.store.saveResource(
        KIND,
        "cas",
        OrganizationSchema,
        makeOrganization({ id: "cas" }),
      );
      const read = (
        await fx.store.findResourcesRawOrderedAfter(KIND, "", 1)
      )[0]!;
      const transformed = makeOrganization({
        id: "cas",
        description: "transformed",
      });

      expect(
        await fx.store.replaceResourceDataIfUnchanged(
          KIND,
          "cas",
          read.data,
          toBinary(OrganizationSchema, transformed),
        ),
      ).toBe(true);
      const loaded = await fx.store.getResource(
        KIND,
        "cas",
        OrganizationSchema,
      );
      expect(loaded.spec?.description).toBe("transformed");

      // The same expectation is now stale — the document changed under it,
      // so a second swap against the old bytes must lose, row untouched.
      const clobber = makeOrganization({
        id: "cas",
        description: "would-clobber",
      });
      expect(
        await fx.store.replaceResourceDataIfUnchanged(
          KIND,
          "cas",
          read.data,
          toBinary(OrganizationSchema, clobber),
        ),
      ).toBe(false);
      const untouched = await fx.store.getResource(
        KIND,
        "cas",
        OrganizationSchema,
      );
      expect(untouched.spec?.description).toBe("transformed");

      // A deleted row is a lost swap, never an upsert.
      await fx.store.deleteResource(KIND, "cas");
      expect(
        await fx.store.replaceResourceDataIfUnchanged(
          KIND,
          "cas",
          read.data,
          toBinary(OrganizationSchema, clobber),
        ),
      ).toBe(false);
      expect(await fx.store.listResources(KIND)).toHaveLength(0);
    });

    it("concurrent request-path writers win: a save between read and swap defeats the CAS", async () => {
      await fx.store.saveResource(
        KIND,
        "race",
        OrganizationSchema,
        makeOrganization({ id: "race" }),
      );
      const read = (
        await fx.store.findResourcesRawOrderedAfter(KIND, "", 1)
      )[0]!;

      // The interleaved writer (a normal request-path upsert).
      await fx.store.saveResource(
        KIND,
        "race",
        OrganizationSchema,
        makeOrganization({ id: "race", description: "writer wins" }),
      );

      expect(
        await fx.store.replaceResourceDataIfUnchanged(
          KIND,
          "race",
          read.data,
          toBinary(
            OrganizationSchema,
            makeOrganization({ id: "race", description: "sweep loses" }),
          ),
        ),
      ).toBe(false);
      const kept = await fx.store.getResource(KIND, "race", OrganizationSchema);
      expect(kept.spec?.description).toBe("writer wins");
    });
  });

  // The guarded write an update chain persists by (pipeline/guarded-write.ts):
  // a read that keeps the stored bytes, and a swap on them.
  describe("the etag every write stores (etag.ts)", () => {
    it("save, updateResource and swapResource each store the etag the content gives; a status write leaves it as it was", async () => {
      const org = makeOrganization({ id: "etag-org", description: "first" });
      org.metadata!.etag = "sent-by-a-client";
      await fx.store.saveResource(KIND, "etag-org", OrganizationSchema, org);
      const saved = await fx.store.getResource(KIND, "etag-org", OrganizationSchema);
      expect(saved.metadata?.etag, "a client-sent etag is never stored").not.toBe("sent-by-a-client");
      expect(saved.metadata?.etag).toBe(etagOf(OrganizationSchema, saved));

      const edited = await fx.store.updateResource(KIND, "etag-org", OrganizationSchema, (row) => {
        row.spec!.description = "second";
      });
      expect(edited.metadata?.etag).toBe(etagOf(OrganizationSchema, edited));
      expect(edited.metadata?.etag).not.toBe(saved.metadata?.etag);

      const statusOnly = await fx.store.updateResource(KIND, "etag-org", OrganizationSchema, (row) => {
        const status = (row.status ??= create(OrganizationStatusSchema));
        status.audit = create(ApiResourceAuditSchema, { statusAudit: { event: "touched" } });
      });
      expect(statusOnly.metadata?.etag, "a status write leaves the etag as it was").toBe(edited.metadata?.etag);

      const read = await fx.store.readResourceForWrite(KIND, "etag-org", OrganizationSchema);
      read.resource.spec!.description = "third";
      expect(await fx.store.swapResource(KIND, "etag-org", OrganizationSchema, read.bytes, read.resource)).toBe(true);
      const swapped = await fx.store.getResource(KIND, "etag-org", OrganizationSchema);
      expect(swapped.metadata?.etag).toBe(etagOf(OrganizationSchema, swapped));
      expect(swapped.metadata?.etag).not.toBe(edited.metadata?.etag);
    });

    it("insertResource stores the etag the content gives, never one a client sent", async () => {
      const org = makeOrganization({ id: "etag-insert", description: "first" });
      org.metadata!.etag = "sent-by-a-client";
      expect(await fx.store.insertResource(KIND, "etag-insert", OrganizationSchema, org)).toBe(true);
      const inserted = await fx.store.getResource(KIND, "etag-insert", OrganizationSchema);
      expect(inserted.metadata?.etag).toBe(etagOf(OrganizationSchema, inserted));
    });
  });

  describe("guarded write: readResourceForWrite + swapResource", () => {
    it("readResourceForWrite answers the row with its exact stored bytes, and NotFound for none", async () => {
      await fx.store.saveResource(
        KIND,
        "guarded-read",
        OrganizationSchema,
        makeOrganization({ id: "guarded-read", description: "stored" }),
      );
      const read = await fx.store.readResourceForWrite(
        KIND,
        "guarded-read",
        OrganizationSchema,
      );
      expect(read.resource.spec?.description).toBe("stored");
      const raw = (
        await fx.store.findResourcesRawOrderedAfter(KIND, "guarded-reac", 1)
      )[0]!;
      expect(raw.id).toBe("guarded-read");
      expect(Buffer.from(read.bytes).equals(Buffer.from(raw.data))).toBe(true);

      await expect(
        fx.store.readResourceForWrite(KIND, "no-such-row", OrganizationSchema),
      ).rejects.toBeInstanceOf(ResourceNotFoundError);
    });

    it("a swap on the bytes read lands, and a second swap on the same bytes loses", async () => {
      await fx.store.saveResource(
        KIND,
        "guarded-swap",
        OrganizationSchema,
        makeOrganization({ id: "guarded-swap" }),
      );
      const read = await fx.store.readResourceForWrite(
        KIND,
        "guarded-swap",
        OrganizationSchema,
      );
      expect(
        await fx.store.swapResource(
          KIND,
          "guarded-swap",
          OrganizationSchema,
          read.bytes,
          makeOrganization({ id: "guarded-swap", description: "first" }),
        ),
      ).toBe(true);
      expect(
        await fx.store.swapResource(
          KIND,
          "guarded-swap",
          OrganizationSchema,
          read.bytes,
          makeOrganization({ id: "guarded-swap", description: "second" }),
        ),
      ).toBe(false);
      const stored = await fx.store.getResource(
        KIND,
        "guarded-swap",
        OrganizationSchema,
      );
      expect(stored.spec?.description).toBe("first");
    });

    it("an updateResource between the read and the swap defeats the swap, and its write survives", async () => {
      await fx.store.saveResource(
        KIND,
        "guarded-race",
        OrganizationSchema,
        makeOrganization({ id: "guarded-race" }),
      );
      const read = await fx.store.readResourceForWrite(
        KIND,
        "guarded-race",
        OrganizationSchema,
      );
      await fx.store.updateResource(
        KIND,
        "guarded-race",
        OrganizationSchema,
        (row) => {
          row.spec ??= makeOrganization({ id: "guarded-race" }).spec;
          if (row.spec !== undefined) {
            row.spec.description = "status writer";
          }
        },
      );
      expect(
        await fx.store.swapResource(
          KIND,
          "guarded-race",
          OrganizationSchema,
          read.bytes,
          makeOrganization({ id: "guarded-race", description: "stale update" }),
        ),
      ).toBe(false);
      const kept = await fx.store.getResource(
        KIND,
        "guarded-race",
        OrganizationSchema,
      );
      expect(kept.spec?.description).toBe("status writer");
    });

    it("a swap on a row deleted since the read loses and inserts nothing", async () => {
      await fx.store.saveResource(
        KIND,
        "guarded-gone",
        OrganizationSchema,
        makeOrganization({ id: "guarded-gone" }),
      );
      const read = await fx.store.readResourceForWrite(
        KIND,
        "guarded-gone",
        OrganizationSchema,
      );
      await fx.store.deleteResource(KIND, "guarded-gone");
      expect(
        await fx.store.swapResource(
          KIND,
          "guarded-gone",
          OrganizationSchema,
          read.bytes,
          makeOrganization({ id: "guarded-gone", description: "resurrected" }),
        ),
      ).toBe(false);
      await expect(
        fx.store.getResource(KIND, "guarded-gone", OrganizationSchema),
      ).rejects.toBeInstanceOf(ResourceNotFoundError);
    });
  });

  describe("audit operations", () => {
    it("archives snapshots and lists them newest first with authoritative tags", async () => {
      const org = makeOrganization();
      await fx.store.saveAudit(
        KIND,
        "acme",
        OrganizationSchema,
        org,
        "hash-1",
        "",
      );
      await fx.store.saveAudit(
        KIND,
        "acme",
        OrganizationSchema,
        org,
        "hash-2",
        "latest",
      );

      const records = await fx.store.listAuditRecords(KIND, "acme");
      expect(records.map((record) => record.versionHash)).toEqual([
        "hash-2",
        "hash-1",
      ]);
      expect(records[0]!.tag).toBe("latest");

      expect(await fx.store.countAuditEntries(KIND, "acme")).toBe(2);
      // Same-timestamp inserts: the recency tiebreak keeps "latest" stable.
      expect(await fx.store.getLatestAuditHash(KIND, "acme")).toBe("hash-2");
    });

    it("getAuditByHash / getAuditByTag round-trip the snapshot", async () => {
      const org = makeOrganization({ description: "snapshotted" });
      await fx.store.saveAudit(
        KIND,
        "acme",
        OrganizationSchema,
        org,
        "hash-1",
        "stable",
      );

      const byHash = await fx.store.getAuditByHash(
        KIND,
        "acme",
        "hash-1",
        OrganizationSchema,
      );
      expect(byHash.spec?.description).toBe("snapshotted");

      const byTag = await fx.store.getAuditByTag(
        KIND,
        "acme",
        "stable",
        OrganizationSchema,
      );
      expect(byTag.spec?.description).toBe("snapshotted");
    });

    it("audit lookups throw AuditNotFoundError when absent", async () => {
      await expect(
        fx.store.getAuditRecordByHash(KIND, "acme", "nope"),
      ).rejects.toThrow(AuditNotFoundError);
      await expect(
        fx.store.getAuditRecordByTag(KIND, "acme", "nope"),
      ).rejects.toThrow(AuditNotFoundError);
      await expect(fx.store.getLatestAuditHash(KIND, "acme")).rejects.toThrow(
        AuditNotFoundError,
      );
      expect(await fx.store.countAuditEntries(KIND, "acme")).toBe(0);
      expect(await fx.store.listAuditRecords(KIND, "acme")).toEqual([]);
    });

    it("setAuditTag moves the tag atomically — single holder (#341)", async () => {
      const org = makeOrganization();
      await fx.store.saveAudit(
        KIND,
        "acme",
        OrganizationSchema,
        org,
        "hash-1",
        "stable",
      );
      await fx.store.saveAudit(
        KIND,
        "acme",
        OrganizationSchema,
        org,
        "hash-2",
        "",
      );

      await fx.store.setAuditTag(KIND, "acme", "hash-2", "stable");

      const records = await fx.store.listAuditRecords(KIND, "acme");
      const byHash = new Map(
        records.map((record) => [record.versionHash, record.tag]),
      );
      expect(byHash.get("hash-2")).toBe("stable");
      expect(byHash.get("hash-1"), "the prior holder is cleared").toBe("");
    });

    it("setAuditTag with a missing target rolls back — the prior holder keeps the tag", async () => {
      const org = makeOrganization();
      await fx.store.saveAudit(
        KIND,
        "acme",
        OrganizationSchema,
        org,
        "hash-1",
        "stable",
      );

      await expect(
        fx.store.setAuditTag(KIND, "acme", "missing-hash", "stable"),
      ).rejects.toThrow(AuditNotFoundError);

      const record = await fx.store.getAuditRecordByTag(KIND, "acme", "stable");
      expect(record.versionHash, "a missing target never orphans the tag").toBe(
        "hash-1",
      );
    });

    it("duplicate rows for one hash are legal — newest wins", async () => {
      await fx.store.saveAudit(
        KIND,
        "acme",
        OrganizationSchema,
        makeOrganization({ description: "older" }),
        "hash-x",
        "",
      );
      await fx.store.saveAudit(
        KIND,
        "acme",
        OrganizationSchema,
        makeOrganization({ description: "newer" }),
        "hash-x",
        "",
      );

      const record = await fx.store.getAuditByHash(
        KIND,
        "acme",
        "hash-x",
        OrganizationSchema,
      );
      expect(record.spec?.description).toBe("newer");
    });

    it("listAuditRecordsPage pages the history in its order, and a version archived between pages repeats nothing", async () => {
      const org = makeOrganization();
      for (const hash of ["hash-1", "hash-2", "hash-3", "hash-4", "hash-5"]) {
        await fx.store.saveAudit(
          KIND,
          "acme",
          OrganizationSchema,
          org,
          hash,
          "",
        );
      }

      const first = await fx.store.listAuditRecordsPage(
        KIND,
        "acme",
        undefined,
        2,
      );
      expect(first.map((record) => record.versionHash)).toEqual([
        "hash-5",
        "hash-4",
      ]);

      // A push between two pages lands before the first page.
      await fx.store.saveAudit(
        KIND,
        "acme",
        OrganizationSchema,
        org,
        "hash-6",
        "",
      );

      const second = await fx.store.listAuditRecordsPage(
        KIND,
        "acme",
        first[1]!.seq,
        2,
      );
      expect(second.map((record) => record.versionHash)).toEqual([
        "hash-3",
        "hash-2",
      ]);
      const third = await fx.store.listAuditRecordsPage(
        KIND,
        "acme",
        second[1]!.seq,
        2,
      );
      expect(third.map((record) => record.versionHash)).toEqual(["hash-1"]);

      // Every audit read names the same row by the same sequence.
      const byHash = await fx.store.getAuditRecordByHash(
        KIND,
        "acme",
        "hash-3",
      );
      expect(byHash.seq).toBe(second[0]!.seq);
      const all = await fx.store.listAuditRecords(KIND, "acme");
      expect(all.map((record) => record.seq)).toContain(byHash.seq);
    });

    it("listAuditRecordsPage after a sequence of another resource reads nothing", async () => {
      const org = makeOrganization();
      await fx.store.saveAudit(
        KIND,
        "acme",
        OrganizationSchema,
        org,
        "hash-1",
        "",
      );
      await fx.store.saveAudit(
        KIND,
        "other",
        OrganizationSchema,
        org,
        "hash-1",
        "",
      );
      const [foreign] = await fx.store.listAuditRecords(KIND, "other");

      expect(
        await fx.store.listAuditRecordsPage(KIND, "acme", foreign!.seq, 10),
      ).toEqual([]);
    });
    it("countAuditRecordsThrough is a record's place in its history, the oldest 1, unmoved by later versions", async () => {
      const org = makeOrganization();
      for (const hash of ["hash-1", "hash-2", "hash-3"]) {
        await fx.store.saveAudit(KIND, "acme", OrganizationSchema, org, hash, "");
      }
      // Another resource's versions count for it alone.
      await fx.store.saveAudit(KIND, "other", OrganizationSchema, org, "hash-1", "");

      const places = async (): Promise<number[]> => {
        const records = await fx.store.listAuditRecords(KIND, "acme");
        return Promise.all(
          records.map((record) =>
            fx.store.countAuditRecordsThrough(KIND, "acme", record.seq),
          ),
        );
      };
      expect(await places()).toEqual([3, 2, 1]);

      await fx.store.saveAudit(KIND, "acme", OrganizationSchema, org, "hash-4", "");
      expect(await places()).toEqual([4, 3, 2, 1]);

      // A tag move rewrites the tag column only: no place moves.
      await fx.store.setAuditTag(KIND, "acme", "hash-2", "stable");
      expect(await places()).toEqual([4, 3, 2, 1]);
    });

    it("countAuditRecordsThrough a sequence of another resource, or none, counts nothing", async () => {
      const org = makeOrganization();
      await fx.store.saveAudit(KIND, "acme", OrganizationSchema, org, "hash-1", "");
      await fx.store.saveAudit(KIND, "other", OrganizationSchema, org, "hash-1", "");
      const [foreign] = await fx.store.listAuditRecords(KIND, "other");

      expect(
        await fx.store.countAuditRecordsThrough(KIND, "acme", foreign!.seq),
      ).toBe(0);
      expect(
        await fx.store.countAuditRecordsThrough(KIND, "acme", "999999999"),
      ).toBe(0);
    });

    it("deleteAuditByResourceId removes the resource's records and reports the count", async () => {
      const org = makeOrganization();
      await fx.store.saveAudit(
        KIND,
        "acme",
        OrganizationSchema,
        org,
        "hash-1",
        "",
      );
      await fx.store.saveAudit(
        KIND,
        "acme",
        OrganizationSchema,
        org,
        "hash-2",
        "",
      );
      expect(await fx.store.deleteAuditByResourceId(KIND, "acme")).toBe(2);
      expect(await fx.store.countAuditEntries(KIND, "acme")).toBe(0);
    });
  });

  describe("routine fire ledger", () => {
    const baseRun = {
      routineId: "rtn_1",
      fireId: "rtn-1-20260820t000000z",
      org: "acme",
      nominalFireTime: "2026-08-20T00:00:00Z",
      origin: "schedule",
      outcome: "started",
      reason: "",
      runId: "",
      recordedAt: "2026-08-20T00:00:01Z",
      completedAt: "",
    };

    it("upsert converges retried writes onto the fire's row", async () => {
      await fx.store.upsertRoutineFire(baseRun);
      await fx.store.upsertRoutineFire({
        ...baseRun,
        outcome: "completed",
        completedAt: "2026-08-20T00:00:05Z",
      });

      const runs = await fx.store.listRoutineFires("rtn_1", undefined, 10);
      expect(runs).toHaveLength(1);
      expect(runs[0]!.outcome).toBe("completed");
    });

    it("terminal rows are never downgraded by a replayed 'started' write", async () => {
      await fx.store.upsertRoutineFire({
        ...baseRun,
        outcome: "completed",
        completedAt: "2026-08-20T00:00:05Z",
      });
      await fx.store.upsertRoutineFire(baseRun); // the replay

      const runs = await fx.store.listRoutineFires("rtn_1", undefined, 10);
      expect(runs[0]!.outcome, "the verdict survives the replay").toBe(
        "completed",
      );
      expect(runs[0]!.completedAt).toBe("2026-08-20T00:00:05Z");
    });

    it("two fires in one second are two rows, each with its own fire id, and who fired one reads back", async () => {
      const firedBy = create(ApiResourceAuditActorSchema, {
        id: "ida_alerts",
        displayName: "Alerts bot",
        mintedBy: "ida_minter",
      });
      await fx.store.upsertRoutineFire({
        ...baseRun,
        fireId: "rtn-1-20260820t000000z-aaaaaa",
        origin: "manual",
        firedBy,
      });
      await fx.store.upsertRoutineFire({
        ...baseRun,
        fireId: "rtn-1-20260820t000000z-bbbbbb",
        origin: "manual",
      });

      const runs = await fx.store.listRoutineFires("rtn_1", undefined, 10);
      expect(runs.map((run) => run.fireId)).toEqual([
        "rtn-1-20260820t000000z-bbbbbb",
        "rtn-1-20260820t000000z-aaaaaa",
      ]);
      expect(runs[1]!.firedBy).toEqual(firedBy);
      expect(runs[0]!.firedBy, "a fire nobody named reads back with none").toBeUndefined();
    });

    it("markLatestRoutineFireTerminal stamps the newest non-terminal row of that origin only", async () => {
      await fx.store.upsertRoutineFire(baseRun);
      // A newer MANUAL fire must not steal the schedule run's verdict — the
      // origin filter is load-bearing (see the interface doc).
      await fx.store.upsertRoutineFire({
        ...baseRun,
        fireId: "rtn-1-20260820t000500z-cccccc",
        nominalFireTime: "2026-08-20T00:05:00Z",
        origin: "manual",
      });

      await fx.store.markLatestRoutineFireTerminal(
        "rtn_1",
        "schedule",
        "failed",
        "boom",
        "2026-08-20T00:01:00Z",
      );

      const runs = await fx.store.listRoutineFires("rtn_1", undefined, 10);
      const scheduled = runs.find((run) => run.origin === "schedule")!;
      const manual = runs.find((run) => run.origin === "manual")!;
      expect(scheduled.outcome).toBe("failed");
      expect(scheduled.reason).toBe("boom");
      expect(manual.outcome, "the manual row is untouched").toBe("started");
    });

    it("marking with no non-terminal row is a silent no-op", async () => {
      await expect(
        fx.store.markLatestRoutineFireTerminal(
          "rtn_ghost",
          "schedule",
          "failed",
          "",
          "t",
        ),
      ).resolves.toBeUndefined();
    });

    it("lists newest first by nominal time then fire id and continues after a cursor; prune and delete report counts", async () => {
      for (const minute of ["00", "01", "02"]) {
        await fx.store.upsertRoutineFire({
          ...baseRun,
          fireId: `rtn-1-20260820t00${minute}00z`,
          nominalFireTime: `2026-08-20T00:${minute}:00Z`,
          recordedAt: `2026-08-20T00:${minute}:01Z`,
        });
      }
      // Two fires at one instant: the fire id breaks the tie, as bytes.
      await fx.store.upsertRoutineFire({
        ...baseRun,
        fireId: "rtn-1-20260820t000100z-dddddd",
        nominalFireTime: "2026-08-20T00:01:00Z",
        origin: "manual",
      });

      const first = await fx.store.listRoutineFires("rtn_1", undefined, 2);
      expect(first.map((run) => [run.nominalFireTime, run.fireId])).toEqual([
        ["2026-08-20T00:02:00Z", "rtn-1-20260820t000200z"],
        ["2026-08-20T00:01:00Z", "rtn-1-20260820t000100z-dddddd"],
      ]);
      const last = first[first.length - 1]!;
      const rest = await fx.store.listRoutineFires(
        "rtn_1",
        { nominalFireTime: last.nominalFireTime, fireId: last.fireId },
        10,
      );
      expect(rest.map((run) => [run.nominalFireTime, run.fireId])).toEqual([
        ["2026-08-20T00:01:00Z", "rtn-1-20260820t000100z"],
        ["2026-08-20T00:00:00Z", "rtn-1-20260820t000000z"],
      ]);

      await fx.store.deleteRoutineFiresByRoutine("rtn_1");
      for (const minute of ["00", "01", "02"]) {
        await fx.store.upsertRoutineFire({
          ...baseRun,
          fireId: `rtn-1-20260820t00${minute}00z`,
          nominalFireTime: `2026-08-20T00:${minute}:00Z`,
          recordedAt: `2026-08-20T00:${minute}:01Z`,
        });
      }

      expect(await fx.store.pruneRoutineFires("2026-08-20T00:01:00Z")).toBe(1);
      expect(await fx.store.deleteRoutineFiresByRoutine("rtn_1")).toBe(2);
    });

    it("counts one routine's fires of one origin recorded since an instant, inclusive", async () => {
      const fires: ReadonlyArray<[string, string, string, string]> = [
        ["rtn_1", "m-early", "manual", "2026-08-20T00:59:59Z"],
        ["rtn_1", "m-edge", "manual", "2026-08-20T01:00:00Z"],
        ["rtn_1", "m-late", "manual", "2026-08-20T01:30:00Z"],
        ["rtn_1", "tick", "schedule", "2026-08-20T01:10:00Z"],
        ["rtn_2", "m-other", "manual", "2026-08-20T01:20:00Z"],
      ];
      for (const [routineId, fireId, origin, recordedAt] of fires) {
        await fx.store.upsertRoutineFire({ ...baseRun, routineId, fireId, origin, recordedAt });
      }

      expect(await fx.store.countRoutineFiresSince("rtn_1", "manual", "2026-08-20T01:00:00Z")).toBe(2);
      expect(await fx.store.countRoutineFiresSince("rtn_1", "schedule", "2026-08-20T01:00:00Z")).toBe(1);
      expect(await fx.store.countRoutineFiresSince("rtn_1", "manual", "2026-08-20T02:00:00Z")).toBe(0);
      expect(await fx.store.countRoutineFiresSince("rtn_missing", "manual", "")).toBe(0);
    });
  });

  describe("search index (engine-neutral read semantics)", () => {
    function entry(overrides: Partial<SearchIndexEntry>): SearchIndexEntry {
      return {
        name: "unnamed",
        description: "",
        tags: "",
        org: "acme",
        visibility: "visibility_private",
        createdAt: 1_700_000_000,
        ...overrides,
      };
    }

    it("search mode returns matching hits with wire-ready scores (0–1, higher = better)", async () => {
      await fx.store.upsertSearchIndex(
        ApiResourceKind.agent,
        "agt_1",
        entry({ name: "kubernetes helper", createdAt: 1_700_000_001 }),
      );
      await fx.store.upsertSearchIndex(
        ApiResourceKind.agent,
        "agt_2",
        entry({ name: "unrelated thing", createdAt: 1_700_000_002 }),
      );

      const result = await fx.store.querySearchIndex({
        kinds: ["agent"],
        terms: ["kubernetes"],
        orgFilter: "",
        limit: 20,
        offset: 0,
      });

      expect(result.totalCount).toBe(1);
      expect(result.countsByKind).toEqual({ agent: 1 });
      expect(result.hits).toHaveLength(1);
      expect(result.hits[0]?.resourceId).toBe("agt_1");
      expect(result.hits[0]?.score).toBeGreaterThan(0);
      expect(result.hits[0]?.score).toBeLessThanOrEqual(1);
    });

    it("a single term is a prefix match; multiple terms compose with AND", async () => {
      await fx.store.upsertSearchIndex(
        ApiResourceKind.agent,
        "agt_1",
        entry({ name: "kubernetes deployment helper" }),
      );

      const prefix = await fx.store.querySearchIndex({
        kinds: ["agent"],
        terms: ["kuber"],
        orgFilter: "",
        limit: 20,
        offset: 0,
      });
      expect(prefix.totalCount).toBe(1);

      const bothMatch = await fx.store.querySearchIndex({
        kinds: ["agent"],
        terms: ["kubernetes", "deployment"],
        orgFilter: "",
        limit: 20,
        offset: 0,
      });
      expect(bothMatch.totalCount).toBe(1);

      const oneMisses = await fx.store.querySearchIndex({
        kinds: ["agent"],
        terms: ["kubernetes", "absent"],
        orgFilter: "",
        limit: 20,
        offset: 0,
      });
      expect(oneMisses.totalCount).toBe(0);
      expect(oneMisses.hits).toEqual([]);
    });

    it("hostile query-operator content matches as literal text, never as engine syntax", async () => {
      await fx.store.upsertSearchIndex(
        ApiResourceKind.agent,
        "agt_1",
        entry({ name: "plain agent" }),
      );

      // Engine operator vocabulary as a term must not blow up the query or
      // match everything — both engines quote terms into literal tokens.
      // "NEAR" (an FTS5 operator, not an English stopword) keeps this arm
      // engine-safe: Postgres's 'english' config DROPS stopwords like
      // "not"/"and" from queries where FTS5 keeps them — a declared
      // tokenization divergence, so no stopword may carry a
      // cross-driver membership assertion.
      const result = await fx.store.querySearchIndex({
        kinds: ["agent"],
        terms: ["NEAR", "plain"],
        orgFilter: "",
        limit: 20,
        offset: 0,
      });
      // "NEAR" is a literal token absent from the document → AND misses.
      expect(result.totalCount).toBe(0);
    });

    it("authorizedIdsByKind narrows per kind; an empty set matches nothing; absent kinds stay unrestricted", async () => {
      await fx.store.upsertSearchIndex(
        ApiResourceKind.agent,
        "agt_mine",
        entry({ name: "scoped alpha" }),
      );
      await fx.store.upsertSearchIndex(
        ApiResourceKind.agent,
        "agt_foreign",
        entry({ name: "scoped beta" }),
      );
      await fx.store.upsertSearchIndex(
        ApiResourceKind.skill,
        "skl_any",
        entry({ name: "scoped gamma" }),
      );

      // agent narrowed to one id; skill ABSENT from the map = unrestricted.
      const narrowed = await fx.store.querySearchIndex({
        kinds: ["agent", "skill"],
        terms: ["scoped"],
        orgFilter: "",
        authorizedIdsByKind: new Map([["agent", new Set(["agt_mine"])]]),
        limit: 20,
        offset: 0,
      });
      expect(narrowed.countsByKind).toEqual({ agent: 1, skill: 1 });
      expect(narrowed.hits.map((hit) => hit.resourceId).sort()).toEqual([
        "agt_mine",
        "skl_any",
      ]);

      // An EMPTY set for a kind matches nothing for that kind.
      const emptyKind = await fx.store.querySearchIndex({
        kinds: ["agent", "skill"],
        terms: ["scoped"],
        orgFilter: "",
        authorizedIdsByKind: new Map([
          ["agent", new Set<string>()],
          ["skill", new Set(["skl_any"])],
        ]),
        limit: 20,
        offset: 0,
      });
      expect(emptyKind.countsByKind).toEqual({ skill: 1 });

      // ALL kinds empty = nothing, and the driver must not emit IN ().
      const allEmpty = await fx.store.querySearchIndex({
        kinds: ["agent", "skill"],
        terms: ["scoped"],
        orgFilter: "",
        authorizedIdsByKind: new Map([
          ["agent", new Set<string>()],
          ["skill", new Set<string>()],
        ]),
        limit: 20,
        offset: 0,
      });
      expect(allEmpty.totalCount).toBe(0);
      expect(allEmpty.hits).toEqual([]);

      // Undefined = the unscoped read, byte-identical.
      const unscoped = await fx.store.querySearchIndex({
        kinds: ["agent", "skill"],
        terms: ["scoped"],
        orgFilter: "",
        limit: 20,
        offset: 0,
      });
      expect(unscoped.totalCount).toBe(3);
    });

    it("org scoping is strict: the visibility column never widens or narrows the org filter", async () => {
      await fx.store.upsertSearchIndex(
        ApiResourceKind.agent,
        "agt_mine",
        entry({ name: "searchable alpha", org: "acme" }),
      );
      await fx.store.upsertSearchIndex(
        ApiResourceKind.agent,
        "agt_shared",
        entry({
          name: "searchable beta",
          org: "globex",
          visibility: "visibility_child_orgs",
        }),
      );
      await fx.store.upsertSearchIndex(
        ApiResourceKind.agent,
        "agt_foreign",
        entry({ name: "searchable gamma", org: "globex" }),
      );

      const strict = await fx.store.querySearchIndex({
        kinds: ["agent"],
        terms: ["searchable"],
        orgFilter: "acme",
        limit: 20,
        offset: 0,
      });
      expect(strict.hits.map((hit) => hit.resourceId)).toEqual(["agt_mine"]);

      const unscoped = await fx.store.querySearchIndex({
        kinds: ["agent"],
        terms: ["searchable"],
        orgFilter: "",
        limit: 20,
        offset: 0,
      });
      expect(new Set(unscoped.hits.map((hit) => hit.resourceId))).toEqual(
        new Set(["agt_mine", "agt_shared", "agt_foreign"]),
      );
    });

    it("list mode (terms undefined) orders newest first with score exactly 1.0", async () => {
      await fx.store.upsertSearchIndex(
        ApiResourceKind.agent,
        "agt_old",
        entry({ name: "older", createdAt: 1_700_000_001 }),
      );
      await fx.store.upsertSearchIndex(
        ApiResourceKind.agent,
        "agt_new",
        entry({ name: "newer", createdAt: 1_700_000_002 }),
      );

      const result = await fx.store.querySearchIndex({
        kinds: ["agent"],
        terms: undefined,
        orgFilter: "",
        limit: 20,
        offset: 0,
      });

      expect(result.hits.map((hit) => hit.resourceId)).toEqual([
        "agt_new",
        "agt_old",
      ]);
      for (const hit of result.hits) {
        expect(hit.score).toBe(1.0);
      }
    });

    it("upsert replaces the indexed document; deleteSearchIndex and clearSearchIndex remove", async () => {
      await fx.store.upsertSearchIndex(
        KIND,
        "acme",
        entry({ name: "original name" }),
      );
      await fx.store.upsertSearchIndex(
        KIND,
        "acme",
        entry({ name: "renamed thing" }),
      );

      const stale = await fx.store.querySearchIndex({
        kinds: ["organization"],
        terms: ["original"],
        orgFilter: "",
        limit: 20,
        offset: 0,
      });
      expect(stale.totalCount, "the old document is fully replaced").toBe(0);

      const fresh = await fx.store.querySearchIndex({
        kinds: ["organization"],
        terms: ["renamed"],
        orgFilter: "",
        limit: 20,
        offset: 0,
      });
      expect(fresh.totalCount).toBe(1);

      await fx.store.deleteSearchIndex(KIND, "acme");
      const afterDelete = await fx.store.querySearchIndex({
        kinds: ["organization"],
        terms: undefined,
        orgFilter: "",
        limit: 20,
        offset: 0,
      });
      expect(afterDelete.totalCount).toBe(0);

      await fx.store.upsertSearchIndex(
        KIND,
        "acme",
        entry({ name: "back again" }),
      );
      await fx.store.clearSearchIndex();
      const afterClear = await fx.store.querySearchIndex({
        kinds: ["organization"],
        terms: undefined,
        orgFilter: "",
        limit: 20,
        offset: 0,
      });
      expect(afterClear.totalCount).toBe(0);
    });
  });

  describe("bootstrap state", () => {
    it("get returns '' (not an error) for a missing key; set upserts; getAll/delete/clear", async () => {
      expect(await fx.store.bootstrapState.get("missing")).toBe("");

      await fx.store.bootstrapState.set("seedpack_version", "1.0.0");
      await fx.store.bootstrapState.set("seedpack_version", "1.1.0");
      await fx.store.bootstrapState.set("bootstrap_status", "completed");

      expect(await fx.store.bootstrapState.get("seedpack_version")).toBe(
        "1.1.0",
      );
      expect(await fx.store.bootstrapState.getAll()).toEqual(
        new Map([
          ["seedpack_version", "1.1.0"],
          ["bootstrap_status", "completed"],
        ]),
      );

      await fx.store.bootstrapState.delete("bootstrap_status");
      await fx.store.bootstrapState.delete("bootstrap_status"); // absent → no error
      expect(await fx.store.bootstrapState.get("bootstrap_status")).toBe("");

      await fx.store.bootstrapState.clear();
      expect(await fx.store.bootstrapState.getAll()).toEqual(new Map());
    });

    it("claim: the first writer wins and every caller reads the winner", async () => {
      expect(await fx.store.bootstrapState.claim("door_key", "first")).toBe("first");
      expect(await fx.store.bootstrapState.claim("door_key", "second")).toBe("first");
      const racing = await Promise.all(
        ["a", "b", "c", "d"].map((value) => fx.store.bootstrapState.claim("raced_key", value)),
      );
      expect(new Set(racing).size).toBe(1);
      expect(await fx.store.bootstrapState.get("raced_key")).toBe(racing[0]);
    });
  });

  describe("resource names", () => {
    const ORG = { kind: "organization", org: "" } as const;
    const key = (name: string) => ({ ...ORG, name });
    const T0 = "2026-01-01T00:00:00.000Z";
    const T1 = "2026-01-02T00:00:00.000Z";
    const T2 = "2026-01-03T00:00:00.000Z";
    const T3 = "2026-01-04T00:00:00.000Z";
    const names = () => fx.store.resourceNames;

    it("claims a free name once; a second claim loses to the entry that holds it", async () => {
      expect(await names().resolve(key("acme"), T0)).toBeUndefined();

      const first = await names().claim(key("acme"), "org_a", T0);
      expect(first.claimed).toBe(true);
      expect(first.entry).toEqual({
        ...key("acme"),
        id: "org_a",
        state: "current",
        claimedAt: T0,
        expiresAt: "",
      });

      const second = await names().claim(key("acme"), "org_b", T1);
      expect(second.claimed).toBe(false);
      expect(second.entry).toEqual(first.entry);
      expect(await names().resolve(key("acme"), T1)).toEqual(first.entry);
    });

    it("of concurrent claims of one name, exactly one wins", async () => {
      const claims = await Promise.all(
        Array.from({ length: 8 }, (_, i) =>
          names().claim(key("contended"), `org_${i}`, T0),
        ),
      );
      expect(claims.filter((claim) => claim.claimed)).toHaveLength(1);
      const winner = claims.find((claim) => claim.claimed)!;
      for (const loser of claims.filter((claim) => !claim.claimed)) {
        expect(loser.entry).toEqual(winner.entry);
      }
    });

    it("currentMany answers every holder's current name in one read, and skips a holder with none", async () => {
      const agent = (name: string) => ({ kind: "agent", org: "org_a", name });
      await names().claim(agent("support"), "agt_1", T0);
      await names().claim(agent("billing"), "agt_2", T0);
      await names().claim({ kind: "skill", org: "org_a", name: "support" }, "skl_1", T0);
      await names().rename({
        kind: "agent", org: "org_a", id: "agt_2", from: "billing", to: "invoices", fromExpiresAt: T3, now: T1,
      });

      const found = await names().currentMany([
        { kind: "agent", org: "org_a", id: "agt_1" },
        { kind: "agent", org: "org_a", id: "agt_2" },
        { kind: "skill", org: "org_a", id: "skl_1" },
        // Same id, wrong scope or kind: no name.
        { kind: "agent", org: "org_b", id: "agt_1" },
        { kind: "plugin", org: "org_a", id: "skl_1" },
        { kind: "agent", org: "org_a", id: "agt_gone" },
      ]);
      expect(
        found.map((e) => `${e.kind}/${e.org}/${e.id}=${e.name}`).sort(),
      ).toEqual(["agent/org_a/agt_1=support", "agent/org_a/agt_2=invoices", "skill/org_a/skl_1=support"]);
      expect(await names().currentMany([])).toEqual([]);
    });

    it("a name is unique within its kind and scope only", async () => {
      expect((await names().claim(key("acme"), "org_a", T0)).claimed).toBe(true);
      expect(
        (await names().claim({ kind: "organization", org: "org_a", name: "acme" }, "x_1", T0)).claimed,
      ).toBe(true);
      expect(
        (await names().claim({ kind: "agent", org: "", name: "acme" }, "agt_1", T0)).claimed,
      ).toBe(true);
    });

    it("a rename makes the new name current and leaves the old one resolving until it expires, then free", async () => {
      await names().claim(key("acme"), "org_a", T0);
      const moved = await names().rename({
        ...ORG, id: "org_a", from: "acme", to: "acme-corp", fromExpiresAt: T2, now: T1,
      });
      expect(moved.claimed).toBe(true);
      expect(moved.entry).toMatchObject({ name: "acme-corp", id: "org_a", state: "current", expiresAt: "" });

      expect(await names().resolve(key("acme"), T1)).toMatchObject({
        id: "org_a", state: "previous", expiresAt: T2,
      });
      const held = await names().claim(key("acme"), "org_b", T1);
      expect(held.claimed, "nobody else takes a previous name before it expires").toBe(false);
      expect(held.entry.id).toBe("org_a");

      expect(await names().resolve(key("acme"), T2), "expired at its time").toBeUndefined();
      const taken = await names().claim(key("acme"), "org_b", T3);
      expect(taken.claimed, "an expired name is taken by the next claim").toBe(true);
      expect(await names().resolve(key("acme"), T3)).toMatchObject({ id: "org_b", state: "current" });
      expect(await names().resolve(key("acme-corp"), T3)).toMatchObject({ id: "org_a" });
    });

    it("a rename onto another's name loses and changes nothing; onto its own previous name takes it back", async () => {
      await names().claim(key("acme"), "org_a", T0);
      await names().claim(key("globex"), "org_b", T0);
      const lost = await names().rename({
        ...ORG, id: "org_a", from: "acme", to: "globex", fromExpiresAt: T3, now: T1,
      });
      expect(lost.claimed).toBe(false);
      expect(lost.entry).toMatchObject({ name: "globex", id: "org_b" });
      expect(await names().resolve(key("acme"), T1)).toMatchObject({ id: "org_a", state: "current" });

      await names().rename({ ...ORG, id: "org_a", from: "acme", to: "acme-corp", fromExpiresAt: T3, now: T1 });
      const back = await names().rename({
        ...ORG, id: "org_a", from: "acme-corp", to: "acme", fromExpiresAt: T3, now: T2,
      });
      expect(back.claimed).toBe(true);
      expect(await names().resolve(key("acme"), T2)).toMatchObject({ id: "org_a", state: "current", expiresAt: "" });
      expect(await names().resolve(key("acme-corp"), T2)).toMatchObject({ id: "org_a", state: "previous" });
    });

    it("an old name with no expiry is held for good", async () => {
      await names().claim(key("older"), "org_a", T0);
      await names().rename({ ...ORG, id: "org_a", from: "older", to: "newer", fromExpiresAt: "", now: T1 });
      expect(await names().resolve(key("older"), "2999-01-01T00:00:00.000Z")).toMatchObject({
        id: "org_a", state: "previous", expiresAt: "",
      });
      expect((await names().claim(key("older"), "org_b", "2999-01-01T00:00:00.000Z")).claimed).toBe(false);
    });

    it("two renames from one name leave exactly one current name, the later one's", async () => {
      await names().claim(key("acme"), "org_a", T0);
      // Both renames read `acme` as the current name; the second runs after
      // the first has moved it.
      await names().rename({ ...ORG, id: "org_a", from: "acme", to: "acme-b", fromExpiresAt: T2, now: T1 });
      await names().rename({ ...ORG, id: "org_a", from: "acme", to: "acme-c", fromExpiresAt: T2, now: T1 });

      const states = await Promise.all(
        ["acme", "acme-b", "acme-c"].map(async (name) => (await names().resolve(key(name), T1))?.state),
      );
      expect(states).toEqual(["previous", "previous", "current"]);
      expect(await names().resolve(key("acme-b"), T2), "the overtaken name expires").toBeUndefined();
    });

    it("overlapping renames of one resource leave exactly one current name", async () => {
      await names().claim(key("acme"), "org_a", T0);
      await Promise.all(
        ["acme-b", "acme-c", "acme-d", "acme-e"].map((to) =>
          names().rename({ ...ORG, id: "org_a", from: "acme", to, fromExpiresAt: T2, now: T1 }),
        ),
      );
      const states = await Promise.all(
        ["acme", "acme-b", "acme-c", "acme-d", "acme-e"].map(async (name) => (await names().resolve(key(name), T1))?.state),
      );
      expect(states.filter((state) => state === "current")).toHaveLength(1);
    });

    it("a rename onto its own current name is refused", async () => {
      await names().claim(key("acme"), "org_a", T0);
      await expect(
        names().rename({ ...ORG, id: "org_a", from: "acme", to: "acme", fromExpiresAt: T2, now: T1 }),
      ).rejects.toThrow(/both its old and new name/);
      expect(await names().resolve(key("acme"), T1)).toMatchObject({ state: "current" });
    });

    /** A rename that must win, and what it changed, for its undo. */
    const won = async (move: ResourceNameRename): Promise<ResourceNameUndo> => {
      const moved = await names().rename(move);
      if (!moved.claimed) {
        throw new Error(`rename to '${move.to}' lost to ${moved.entry.id}`);
      }
      return moved;
    };

    it("revertRename puts the names back, and is idempotent", async () => {
      await names().claim(key("acme"), "org_a", T0);
      const move = { ...ORG, id: "org_a", from: "acme", to: "acme-corp", fromExpiresAt: T3, now: T1 };
      const undo = await won(move);
      await names().revertRename(move, undo);
      await names().revertRename(move, undo);
      expect(await names().resolve(key("acme"), T2)).toEqual({
        ...key("acme"), id: "org_a", state: "current", claimedAt: T0, expiresAt: "",
      });
      expect(await names().resolve(key("acme-corp"), T2)).toBeUndefined();
    });

    it("a won rename lists each name it pushed aside as it stood, and nothing when `to` was the only current name", async () => {
      await names().claim(key("acme"), "org_a", T0);
      const first = await won({ ...ORG, id: "org_a", from: "acme", to: "acme-corp", fromExpiresAt: T3, now: T1 });
      expect(first.demoted).toEqual([
        { ...key("acme"), id: "org_a", state: "current", claimedAt: T0, expiresAt: "" },
      ]);
      // The same rename again (two identical edits that overlapped): `to` is
      // already the one current name, so nothing is pushed aside.
      const again = await won({ ...ORG, id: "org_a", from: "acme", to: "acme-corp", fromExpiresAt: T3, now: T2 });
      expect(again.demoted).toEqual([]);
    });

    it("an undone rename that lost the race restores the winner's name, which nobody else can take (#2764)", async () => {
      // A service account's move: its old name is free once the move
      // commits. A's row write lands and A commits.
      await names().claim(key("deploy-bot"), "org_a", T0);
      const a = { ...ORG, id: "org_a", from: "deploy-bot", to: "ci-bot", fromExpiresAt: T1, now: T1 };
      const b = { ...ORG, id: "org_a", from: "deploy-bot", to: "build-bot", fromExpiresAt: T1, now: T1 };
      await names().commitRename(a, await won(a));
      // B read `deploy-bot` too; its table move lands after A's, then its
      // row write loses to A's and B is undone.
      const undoB = await won(b);
      await names().revertRename(b, undoB);

      expect(await names().current("organization", "", "org_a")).toEqual({
        ...key("ci-bot"), id: "org_a", state: "current", claimedAt: T1, expiresAt: "",
      });
      expect(await names().resolve(key("deploy-bot"), T1), "the old name stays free, as A's commit left it").toBeUndefined();
      expect(await names().resolve(key("build-bot"), T1)).toBeUndefined();
      const stolen = await names().claim(key("ci-bot"), "org_b", T2);
      expect(stolen.claimed, "the winner's name stays its own").toBe(false);
      expect(stolen.entry.id).toBe("org_a");
    });

    it("a name an undone rename pushed aside stays its resource's until the undo restores it (#2926)", async () => {
      // A service account's move: its old name is free once the move
      // commits, and not before.
      await names().claim(key("deploy-bot"), "org_a", T0);
      const a = { ...ORG, id: "org_a", from: "deploy-bot", to: "ci-bot", fromExpiresAt: T1, now: T1 };
      const b = { ...ORG, id: "org_a", from: "deploy-bot", to: "build-bot", fromExpiresAt: T1, now: T1 };
      await won(a);
      // B's move lands after A's and pushes `ci-bot` aside; before B's
      // row write loses and its undo runs, another resource tries the name.
      const undoB = await won(b);
      const raced = await names().claim(key("ci-bot"), "org_b", T1);
      expect(raced.claimed, "a pushed-aside name is not free before its rename commits or is undone").toBe(false);
      expect(raced.entry.id).toBe("org_a");

      await names().revertRename(b, undoB);
      expect(await names().current("organization", "", "org_a")).toEqual({
        ...key("ci-bot"), id: "org_a", state: "current", claimedAt: T1, expiresAt: "",
      });
    });

    it("a rename's old name is not free before the rename commits or is undone, however short its hold (#2926)", async () => {
      await names().claim(key("deploy-bot"), "org_a", T0);
      await won({ ...ORG, id: "org_a", from: "deploy-bot", to: "ci-bot", fromExpiresAt: T1, now: T1 });

      const raced = await names().claim(key("deploy-bot"), "org_b", T1);
      expect(raced.claimed, "the row write has not landed yet").toBe(false);
      expect(raced.entry).toMatchObject({ id: "org_a", state: "previous" });
      expect(await names().resolve(key("deploy-bot"), T1)).toMatchObject({ id: "org_a", state: "previous" });
    });

    it("a commit frees a short-held name at once, and is idempotent (#2926)", async () => {
      await names().claim(key("deploy-bot"), "org_a", T0);
      const move = { ...ORG, id: "org_a", from: "deploy-bot", to: "ci-bot", fromExpiresAt: T1, now: T1 };
      const undo = await won(move);
      await names().commitRename(move, undo);
      await names().commitRename(move, undo);

      expect(await names().resolve(key("deploy-bot"), T1)).toBeUndefined();
      expect((await names().claim(key("deploy-bot"), "org_b", T1)).claimed).toBe(true);
      expect(await names().current("organization", "", "org_a")).toMatchObject({ name: "ci-bot" });
    });

    it("a commit leaves a pushed-aside name a later rename restamped as that rename left it", async () => {
      await names().claim(key("acme"), "org_a", T0);
      const a = { ...ORG, id: "org_a", from: "acme", to: "acme-y", fromExpiresAt: T1, now: T1 };
      const undoA = await won(a);
      // A later rename takes `acme` back and pushes it aside again before
      // A's commit runs: its row now carries the later stamp, not A's.
      await won({ ...ORG, id: "org_a", from: "acme-y", to: "acme", fromExpiresAt: T1, now: T2 });
      await won({ ...ORG, id: "org_a", from: "acme", to: "acme-z", fromExpiresAt: T1, now: T2 });
      await names().commitRename(a, undoA);

      expect(await names().resolve(key("acme"), T2), "still the later rename's to commit").toMatchObject({
        id: "org_a", state: "previous", claimedAt: T2,
      });
      expect((await names().claim(key("acme"), "org_b", T2)).claimed).toBe(false);
    });

    it("an uncommitted rename's names free themselves once the provisional hold lapses", async () => {
      await names().claim(key("deploy-bot"), "org_a", T0);
      await won({ ...ORG, id: "org_a", from: "deploy-bot", to: "ci-bot", fromExpiresAt: T1, now: T1 });
      const justBefore = new Date(Date.parse(T1) + UNCOMMITTED_RENAME_HOLD_MS - 1).toISOString();
      const lapsed = new Date(Date.parse(T1) + UNCOMMITTED_RENAME_HOLD_MS).toISOString();

      expect(await names().resolve(key("deploy-bot"), justBefore)).toMatchObject({ id: "org_a", state: "previous" });
      expect(await names().resolve(key("deploy-bot"), lapsed)).toBeUndefined();
      expect((await names().claim(key("deploy-bot"), "org_b", lapsed)).claimed).toBe(true);
    });

    it("a long hold is stamped at once, and its commit changes nothing", async () => {
      await names().claim(key("acme"), "org_a", T0);
      const move = { ...ORG, id: "org_a", from: "acme", to: "acme-corp", fromExpiresAt: T3, now: T1 };
      const undo = await won(move);
      const held = { ...key("acme"), id: "org_a", state: "previous", claimedAt: T1, expiresAt: T3 };
      expect(await names().resolve(key("acme"), T1)).toEqual(held);
      await names().commitRename(move, undo);
      expect(await names().resolve(key("acme"), T1)).toEqual(held);
    });

    it("a commit after the undo changes nothing", async () => {
      await names().claim(key("deploy-bot"), "org_a", T0);
      const move = { ...ORG, id: "org_a", from: "deploy-bot", to: "ci-bot", fromExpiresAt: T1, now: T1 };
      const undo = await won(move);
      await names().revertRename(move, undo);
      await names().commitRename(move, undo);

      expect(await names().current("organization", "", "org_a")).toEqual({
        ...key("deploy-bot"), id: "org_a", state: "current", claimedAt: T0, expiresAt: "",
      });
      expect(await names().resolve(key("ci-bot"), T1)).toBeUndefined();
    });

    it("an undo run twice leaves the restored name as the first run left it", async () => {
      await names().claim(key("acme"), "org_a", T0);
      await won({ ...ORG, id: "org_a", from: "acme", to: "acme-y", fromExpiresAt: T3, now: T1 });
      const b = { ...ORG, id: "org_a", from: "acme", to: "acme-z", fromExpiresAt: T3, now: T1 };
      const undoB = await won(b);
      await names().revertRename(b, undoB);
      await names().revertRename(b, undoB);

      expect(await names().current("organization", "", "org_a")).toMatchObject({ name: "acme-y", claimedAt: T1 });
      expect(await names().resolve(key("acme"), T1)).toMatchObject({ state: "previous" });
      expect(await names().resolve(key("acme-z"), T1)).toBeUndefined();
    });

    it("an undo leaves a pushed-aside name a later rename restamped as that rename left it", async () => {
      await names().claim(key("acme"), "org_a", T0);
      await won({ ...ORG, id: "org_a", from: "acme", to: "acme-y", fromExpiresAt: T3, now: T1 });
      const b = { ...ORG, id: "org_a", from: "acme", to: "acme-z", fromExpiresAt: T3, now: T1 };
      const undoB = await won(b);
      // Later renames take `acme-y` back and push it aside again: its row
      // now carries their stamp, not B's.
      await won({ ...ORG, id: "org_a", from: "acme-z", to: "acme-y", fromExpiresAt: T3, now: T2 });
      await won({ ...ORG, id: "org_a", from: "acme-y", to: "acme-z", fromExpiresAt: T3, now: T2 });
      await names().revertRename(b, undoB);

      expect(await names().resolve(key("acme-y"), T2)).toMatchObject({
        id: "org_a", state: "previous", claimedAt: T2, expiresAt: T3,
      });
      expect(await names().current("organization", "", "org_a")).toMatchObject({ name: "acme" });
    });

    it("an undo leaves a pushed-aside name another resource took since alone, and makes `from` current", async () => {
      await names().claim(key("first"), "org_a", T0);
      await won({ ...ORG, id: "org_a", from: "first", to: "second", fromExpiresAt: T1, now: T1 });
      const b = { ...ORG, id: "org_a", from: "first", to: "third", fromExpiresAt: T1, now: T1 };
      const undoB = await won(b);
      // `second` was pushed aside with an immediate expiry; B's undo runs
      // only after the provisional hold lapsed, and another resource took
      // the name meanwhile (a rename whose process stalled, #2926).
      expect((await names().claim(key("second"), "org_b", T2)).claimed).toBe(true);
      await names().revertRename(b, undoB);

      expect(await names().resolve(key("second"), T2), "the other resource's entry, untouched").toEqual({
        ...key("second"), id: "org_b", state: "current", claimedAt: T2, expiresAt: "",
      });
      expect(await names().current("organization", "", "org_a")).toMatchObject({ name: "first" });
      expect(await names().resolve(key("third"), T2)).toBeUndefined();
    });

    it("a move back after an overlapping rename leaves the later rename's name the one current name", async () => {
      await names().claim(key("acme"), "org_a", T0);
      const first = { ...ORG, id: "org_a", from: "acme", to: "acme-y", fromExpiresAt: T2, now: T1 };
      const undoFirst = await won(first);
      await names().rename({ ...ORG, id: "org_a", from: "acme", to: "acme-z", fromExpiresAt: T2, now: T1 });
      // The first rename's row write fails: its names move back.
      await names().revertRename(first, undoFirst);

      expect(await names().resolve(key("acme-y"), T1)).toBeUndefined();
      expect(await names().current("organization", "", "org_a")).toMatchObject({ name: "acme-z" });
      expect(await names().resolve(key("acme"), T1)).toMatchObject({ state: "previous" });
    });

    it("revertRename restores a name the rename took back, as it stood, instead of letting it go", async () => {
      await names().claim(key("acme"), "org_a", T0);
      await names().rename({ ...ORG, id: "org_a", from: "acme", to: "acme-corp", fromExpiresAt: T3, now: T1 });
      const back = { ...ORG, id: "org_a", from: "acme-corp", to: "acme", fromExpiresAt: T3, now: T2 };
      const undo = await won(back);
      expect(undo.takenBack).toMatchObject({ name: "acme", id: "org_a", state: "previous", expiresAt: T3 });

      await names().revertRename(back, undo);
      await names().revertRename(back, undo);
      expect(await names().resolve(key("acme-corp"), T2)).toMatchObject({ state: "current", expiresAt: "" });
      expect(await names().resolve(key("acme"), T2)).toMatchObject({ id: "org_a", state: "previous", expiresAt: T3 });
    });

    it("a rename onto a name taken fresh carries nothing taken back", async () => {
      await names().claim(key("acme"), "org_a", T0);
      const moved = await names().rename({ ...ORG, id: "org_a", from: "acme", to: "acme-corp", fromExpiresAt: T3, now: T1 });
      expect(moved.claimed && moved.takenBack).toBeUndefined();
    });

    it("current answers the one current name a resource holds, and nothing once it holds none", async () => {
      expect(await names().current("organization", "", "org_a")).toBeUndefined();
      await names().claim(key("acme"), "org_a", T0);
      await names().rename({ ...ORG, id: "org_a", from: "acme", to: "acme-corp", fromExpiresAt: T3, now: T1 });
      expect(await names().current("organization", "", "org_a")).toMatchObject({ name: "acme-corp", state: "current" });
      await names().release("organization", "", "org_a");
      expect(await names().current("organization", "", "org_a")).toBeUndefined();
    });

    it("release lets go of every name one resource holds, and only its", async () => {
      await names().claim(key("acme"), "org_a", T0);
      await names().rename({ ...ORG, id: "org_a", from: "acme", to: "acme-corp", fromExpiresAt: T3, now: T1 });
      await names().claim(key("globex"), "org_b", T0);
      await names().release("organization", "", "org_a");
      await names().release("organization", "", "org_a");
      expect(await names().resolve(key("acme"), T1)).toBeUndefined();
      expect(await names().resolve(key("acme-corp"), T1)).toBeUndefined();
      expect(await names().resolve(key("globex"), T1)).toMatchObject({ id: "org_b" });
      expect((await names().claim(key("acme"), "org_c", T1)).claimed).toBe(true);
    });

    it("releaseName lets go of one name while its resource holds it, and leaves its other names", async () => {
      const address = (name: string) => ({ kind: "oauth_app_address", org: "org_a", name });
      await names().claim(address("https://a.test/mcp"), "oap_1", T0);
      await names().claim(address("github.com"), "oap_1", T0);
      await names().releaseName(address("https://a.test/mcp"), "oap_2");
      expect(await names().resolve(address("https://a.test/mcp"), T1), "another resource cannot release it").toMatchObject({ id: "oap_1" });
      await names().releaseName(address("https://a.test/mcp"), "oap_1");
      await names().releaseName(address("https://a.test/mcp"), "oap_1");
      expect(await names().resolve(address("https://a.test/mcp"), T1)).toBeUndefined();
      expect(await names().resolve(address("github.com"), T1)).toMatchObject({ id: "oap_1" });
    });

    // The two cases below make the engine refuse a write by binding NULL to
    // a NOT NULL column (the types forbid it, so the value is cast): the one
    // refusal both engines raise on demand. Each proves the write's earlier
    // statements are rolled back with it.

    it("a claim the engine refuses fails, claims nothing, and keeps the expired name it would have cleared", async () => {
      await names().claim(key("acme"), "org_a", T0);
      await names().rename({ ...ORG, id: "org_a", from: "acme", to: "acme-corp", fromExpiresAt: T2, now: T1 });

      // At T3 the claim first clears acme's expired previous name, then its
      // insert is refused.
      await expect(names().claim(key("acme"), null as unknown as string, T3)).rejects.toThrow();

      expect(await names().resolve(key("acme"), T3)).toBeUndefined();
      expect(
        await names().resolve(key("acme"), T1),
        "the clearing rolled back with the refused insert",
      ).toMatchObject({ id: "org_a", state: "previous", expiresAt: T2 });
      expect((await names().claim(key("acme"), "org_b", T3)).claimed).toBe(true);
    });

    it("a rename whose second write the engine refuses moves nothing", async () => {
      await names().claim(key("acme"), "org_a", T0);
      await expect(
        names().rename({
          ...ORG, id: "org_a", from: "acme", to: "acme-corp",
          fromExpiresAt: null as unknown as string, now: T1,
        }),
      ).rejects.toThrow();

      expect(await names().resolve(key("acme-corp"), T1), "the new name stays free").toBeUndefined();
      expect(await names().resolve(key("acme"), T1)).toMatchObject({
        id: "org_a", state: "current", expiresAt: "",
      });
    });
  });

  describe("pending oauth state", () => {
    const state: PendingOAuthState = {
      state: "state-1",
      codeVerifier: "enc:v1:sealed-verifier",
      clientId: "client-1",
      clientSecret: "",
      tokenEndpoint: "https://example.test/token",
      identityAccountId: "ida_1",
      authMethod: "mcp_oauth",
      tokenAuthMethod: "",
      redirectUri: "http://127.0.0.1/cb",
      org: "acme",
      vaultId: "",
      address: "https://mcp.example.test/mcp",
      loginApp: "",
      resource: "",
      clientRegistration: "",
      connectLink: "",
      providerName: "",
      userinfoUrl: "",
      createdAt: 0,
    };

    it("getAndDelete redeems a state exactly once", async () => {
      await fx.store.pendingOAuthStates.save(state);

      const redeemed =
        await fx.store.pendingOAuthStates.getAndDelete("state-1");
      expect(redeemed?.codeVerifier).toBe("enc:v1:sealed-verifier");
      expect(redeemed?.org).toBe("acme");

      const second = await fx.store.pendingOAuthStates.getAndDelete("state-1");
      expect(second, "a state can never be redeemed twice").toBeUndefined();
    });

    it("keeps the vault a sign-in saves into, and \"\" for the signer's My vault", async () => {
      await fx.store.pendingOAuthStates.save({ ...state, vaultId: "vlt_shared" });
      await fx.store.pendingOAuthStates.save({ ...state, state: "state-2" });

      expect(
        (await fx.store.pendingOAuthStates.getAndDelete("state-1"))?.vaultId,
      ).toBe("vlt_shared");
      expect(
        (await fx.store.pendingOAuthStates.getAndDelete("state-2"))?.vaultId,
      ).toBe("");
    });

    it("keeps every field a sign-in records, byte for byte", async () => {
      const recorded: PendingOAuthState = {
        ...state,
        identityAccountId: "",
        address: "https://mcp.example.test/mcp",
        loginApp: "org:oap_1",
        resource: "https://mcp.example.test/mcp",
        clientRegistration: "https://login.example.test",
        connectLink: "link-hash",
        providerName: "Example",
        userinfoUrl: "https://login.example.test/userinfo",
        createdAt: Math.floor(Date.now() / 1000),
      };
      await fx.store.pendingOAuthStates.save(recorded);

      expect(await fx.store.pendingOAuthStates.getAndDelete("state-1")).toEqual(recorded);
    });

    it("an expired state is deleted on redemption and returns undefined", async () => {
      await fx.store.pendingOAuthStates.save({
        ...state,
        // Aged past the 10-minute TTL.
        createdAt: Math.floor(Date.now() / 1000) - 11 * 60,
      });

      expect(
        await fx.store.pendingOAuthStates.getAndDelete("state-1"),
      ).toBeUndefined();
      expect(
        await fx.countPendingOAuthStates(),
        "the expired row is gone",
      ).toBe(0);
    });

    it("removes the states a Connect link began, and no other", async () => {
      await fx.store.pendingOAuthStates.save({ ...state, state: "link-1", connectLink: "hash-a" });
      await fx.store.pendingOAuthStates.save({ ...state, state: "link-2", connectLink: "hash-a" });
      await fx.store.pendingOAuthStates.save({ ...state, state: "other-link", connectLink: "hash-b" });
      await fx.store.pendingOAuthStates.save({ ...state, state: "person", connectLink: "" });
      expect(await fx.store.pendingOAuthStates.deleteByConnectLink("hash-a")).toBe(2);
      expect(await fx.store.pendingOAuthStates.getAndDelete("other-link")).toBeDefined();
      expect(await fx.store.pendingOAuthStates.getAndDelete("person")).toBeDefined();
    });

    it("unknown states return undefined; cleanupExpired reports the count removed", async () => {
      expect(
        await fx.store.pendingOAuthStates.getAndDelete("ghost"),
      ).toBeUndefined();

      await fx.store.pendingOAuthStates.save(state); // fresh
      await fx.store.pendingOAuthStates.save({
        ...state,
        state: "state-old",
        createdAt: Math.floor(Date.now() / 1000) - 11 * 60,
      });

      expect(await fx.store.pendingOAuthStates.cleanupExpired()).toBe(1);
      expect(
        await fx.store.pendingOAuthStates.getAndDelete("state-1"),
      ).toBeDefined();
    });
  });

  describe("a pending sign-in's answer (find, recordAnswer)", () => {
    const state: PendingOAuthState = {
      state: "state-1",
      codeVerifier: "enc:v1:sealed-verifier",
      clientId: "client-1",
      clientSecret: "",
      tokenEndpoint: "https://example.test/token",
      identityAccountId: "ida_1",
      authMethod: "mcp_oauth",
      tokenAuthMethod: "",
      redirectUri: "http://127.0.0.1/cb",
      org: "acme",
      vaultId: "",
      address: "https://mcp.example.test/mcp",
      loginApp: "",
      resource: "",
      clientRegistration: "",
      connectLink: "",
      providerName: "mcp.example.test",
      userinfoUrl: "",
      createdAt: 0,
    };
    const states = (): PendingOAuthStateStore => fx.store.pendingOAuthStates;

    it("find reads a live state and leaves it in place, unanswered", async () => {
      await states().save(state);

      const found = await states().find("state-1");
      expect(found?.codeVerifier).toBe("enc:v1:sealed-verifier");
      expect(found?.answer, "nothing was handed back yet").toBeUndefined();
      expect(await states().find("state-1"), "a read spends nothing").toBeDefined();
      expect(await fx.countPendingOAuthStates(), "the row stays").toBe(1);
    });

    it("find answers undefined for an unknown or expired state, and leaves the expired row to the sweep", async () => {
      await states().save({ ...state, createdAt: Math.floor(Date.now() / 1000) - 11 * 60 });

      expect(await states().find("ghost")).toBeUndefined();
      expect(await states().find("state-1")).toBeUndefined();
      expect(await states().cleanupExpired()).toBe(1);
    });

    it("records a code once: a second answer of either kind is refused and the first kept", async () => {
      await states().save(state);

      expect(await states().recordAnswer("state-1", { kind: "code", code: "enc:v1:sealed-code" })).toBe(true);
      expect(await states().recordAnswer("state-1", { kind: "code", code: "enc:v1:another" })).toBe(false);
      expect(await states().recordAnswer("state-1", { kind: "refused", reason: "access_denied" })).toBe(false);

      expect((await states().find("state-1"))?.answer).toEqual({ kind: "code", code: "enc:v1:sealed-code" });
      expect(
        (await states().getAndDelete("state-1"))?.answer,
        "the take carries the answer with the row",
      ).toEqual({ kind: "code", code: "enc:v1:sealed-code" });
    });

    it("records a refusal in the login page's words", async () => {
      await states().save(state);

      expect(
        await states().recordAnswer("state-1", { kind: "refused", reason: "The user denied the request" }),
      ).toBe(true);
      expect((await states().find("state-1"))?.answer).toEqual({
        kind: "refused",
        reason: "The user denied the request",
      });
    });

    it("refuses an answer for an unknown or expired state", async () => {
      await states().save({ ...state, createdAt: Math.floor(Date.now() / 1000) - 11 * 60 });

      expect(await states().recordAnswer("ghost", { kind: "code", code: "c" })).toBe(false);
      expect(await states().recordAnswer("state-1", { kind: "code", code: "c" })).toBe(false);
    });

    it("of answers racing for one state, exactly one records", async () => {
      await states().save(state);

      const recorded = await Promise.all(
        Array.from({ length: 8 }, (_, i) => states().recordAnswer("state-1", { kind: "code", code: `code-${i}` })),
      );
      expect(recorded.filter(Boolean)).toHaveLength(1);
    });
  });

  describe("oauth client registrations", () => {
    const NOW = "2026-10-09T10:00:00.000Z";

    it("keeps one client per login server and redirect, the first saved winning", async () => {
      const registrations = fx.store.oauthClientRegistrations;
      expect(await registrations.find("https://login.test", "https://app.test/cb")).toBeUndefined();
      expect(await registrations.save("https://login.test", "https://app.test/cb", "client-1", NOW)).toBe("client-1");
      expect(
        await registrations.save("https://login.test", "https://app.test/cb", "client-2", NOW),
        "a racing registration reads the kept client",
      ).toBe("client-1");
      expect(await registrations.save("https://login.test", "http://127.0.0.1:17237/cb", "client-3", NOW)).toBe("client-3");
      expect(await registrations.find("https://login.test", "https://app.test/cb")).toBe("client-1");
    });

    it("forgets a client only while it is still the one kept", async () => {
      const registrations = fx.store.oauthClientRegistrations;
      await registrations.save("https://login.test", "https://app.test/cb", "client-1", NOW);
      await registrations.forget("https://login.test", "https://app.test/cb", "client-stale");
      expect(await registrations.find("https://login.test", "https://app.test/cb")).toBe("client-1");
      await registrations.forget("https://login.test", "https://app.test/cb", "client-1");
      await registrations.forget("https://login.test", "https://app.test/cb", "client-1");
      expect(await registrations.find("https://login.test", "https://app.test/cb")).toBeUndefined();
    });

    it("answers the login servers it keeps a client id with", async () => {
      const registrations = fx.store.oauthClientRegistrations;
      await registrations.save("https://login.test", "https://app.test/cb", "client-kept", NOW);
      await registrations.save("https://login.test", "http://127.0.0.1:17237/cb", "client-kept", NOW);
      await registrations.save("https://other.test", "https://app.test/cb", "client-kept", NOW);
      expect([...(await registrations.loginServersHolding("client-kept"))].sort()).toEqual(["https://login.test", "https://other.test"]);
      expect(await registrations.loginServersHolding("client-never")).toEqual([]);
    });
  });

  describe("connect links", () => {
    const NOW = 1_800_000_000;
    const link = {
      tokenHash: "hash-1",
      org: "org_a",
      vaultId: "vlt_1",
      address: "https://mcp.example.test/mcp",
      returnUrl: "https://app.example.test/back",
      createdBy: "ida_1",
      createdByClass: "machine",
      createdByBoundOrg: "org_a",
      createdAt: NOW,
      expiresAt: NOW + 1800,
      usedAt: 0,
    };

    it("finds a link only while it is unused and unexpired", async () => {
      const links = fx.store.connectLinks;
      await links.create(link);
      expect(await links.findUsable("hash-1", NOW)).toEqual(link);
      expect(await links.findUsable("hash-1", NOW + 1800), "expired at its expiry").toBeUndefined();
      expect(await links.findUsable("ghost", NOW)).toBeUndefined();
    });

    it("spends a link once, and restores it for a failed sign-in", async () => {
      const links = fx.store.connectLinks;
      await links.create(link);
      expect(await links.spend("hash-1", NOW + 5)).toBe(true);
      expect(await links.spend("hash-1", NOW + 6), "a link is spent once").toBe(false);
      expect(await links.findUsable("hash-1", NOW + 6)).toBeUndefined();
      await links.restore("hash-1", NOW + 99);
      expect(await links.findUsable("hash-1", NOW + 6), "restore needs the spend's own time").toBeUndefined();
      await links.restore("hash-1", NOW + 5);
      expect(await links.findUsable("hash-1", NOW + 6)).toMatchObject({ usedAt: 0 });
      expect(await links.spend("hash-1", NOW + 1800), "an expired link cannot be spent").toBe(false);
    });

    it("removes expired links, a vault's links and an organization's links", async () => {
      const links = fx.store.connectLinks;
      await links.create(link);
      await links.create({ ...link, tokenHash: "hash-2", vaultId: "vlt_2", expiresAt: NOW + 10 });
      await links.create({ ...link, tokenHash: "hash-3", org: "org_b", vaultId: "vlt_3" });
      expect(await links.deleteExpired(NOW + 10)).toBe(1);
      expect(await links.deleteByVault("vlt_1")).toBe(1);
      expect(await links.deleteByOrg("org_a")).toBe(0);
      expect(await links.deleteByOrg("org_b")).toBe(1);
    });
  });

  describe("connect attempts", () => {
    const NOW = 1_800_000_000;
    const attempt: ConnectAttemptRecord = {
      id: "connect-plg_1-a",
      org: "org_a",
      createdBy: "ida_1",
      person: "ida_1",
      holder: { kind: "plugin", pluginId: "plg_1" },
      server: "tickets",
      createdAt: NOW,
      expiresAt: NOW + 600,
    };

    it("finds an attempt only while it is unexpired, and never after it ends", async () => {
      const attempts = fx.store.connectAttempts;
      await attempts.create(attempt);
      expect(await attempts.findLive(attempt.id, NOW)).toEqual(attempt);
      expect(await attempts.findLive(attempt.id, NOW + 600), "expired at its expiry").toBeUndefined();
      expect(await attempts.findLive("ghost", NOW)).toBeUndefined();
      await attempts.delete(attempt.id);
      expect(await attempts.findLive(attempt.id, NOW)).toBeUndefined();
      await expect(attempts.delete(attempt.id), "ending twice is a no-op").resolves.toBeUndefined();
    });

    it("keeps the plugin, the server and a caller who is no person as written", async () => {
      const attempts = fx.store.connectAttempts;
      const machine: ConnectAttemptRecord = {
        ...attempt,
        id: "connect-plg_1-b",
        person: "",
        holder: { kind: "plugin", pluginId: "plg_2" },
        server: "docs-search",
      };
      await attempts.create(machine);
      expect(await attempts.findLive(machine.id, NOW)).toEqual(machine);
    });

    it("keeps an agent as the holder of the server it writes itself", async () => {
      const attempts = fx.store.connectAttempts;
      const agents: ConnectAttemptRecord = {
        ...attempt,
        id: "connect-agt_1-a",
        holder: { kind: "agent", agentId: "agt_1" },
        server: "acme-tools",
      };
      await attempts.create(agents);
      expect(await attempts.findLive(agents.id, NOW)).toEqual(agents);
    });

    it("removes expired attempts and an organization's attempts", async () => {
      const attempts = fx.store.connectAttempts;
      await attempts.create(attempt);
      await attempts.create({ ...attempt, id: "connect-plg_1-c", expiresAt: NOW + 10 });
      await attempts.create({ ...attempt, id: "connect-plg_1-d", org: "org_b" });
      expect(await attempts.deleteExpired(NOW + 10)).toBe(1);
      expect(await attempts.deleteByOrg("org_a")).toBe(1);
      expect(await attempts.deleteByOrg("org_a")).toBe(0);
      expect(await attempts.findLive("connect-plg_1-d", NOW)).toBeDefined();
    });
  });

  describe("organization deletions", () => {
    const T0 = "2026-10-05T10:00:00.000Z";
    const T1 = "2026-10-05T10:01:00.000Z";

    it("mark has one winner; a marked organization is deleting until it is released", async () => {
      const deletions = fx.store.organizationDeletions;
      expect(await deletions.isDeleting("org_a")).toBe(false);
      const marks = await Promise.all([
        deletions.mark("org_a", T0),
        deletions.mark("org_a", T0),
      ]);
      expect(marks.filter(Boolean)).toHaveLength(1);
      expect(await deletions.isDeleting("org_a")).toBe(true);
      expect(await deletions.isDeleting("org_b")).toBe(false);
      expect(await deletions.get("org_a")).toEqual({
        org: "org_a",
        phase: "pending",
        markedAt: T0,
        acceptedAt: "",
        heartbeatAt: "",
        stage: "",
        lastError: "",
      });
    });

    it("accept moves pending to accepted once; unmark removes only a pending row", async () => {
      const deletions = fx.store.organizationDeletions;
      await deletions.mark("org_a", T0);
      await deletions.mark("org_b", T0);
      expect(await deletions.accept("org_a", T1)).toBe(true);
      expect(await deletions.accept("org_a", T1), "already accepted").toBe(
        false,
      );
      expect(await deletions.accept("org_c", T1), "never marked").toBe(false);
      expect(await deletions.unmark("org_a"), "accepted is the purge's").toBe(
        false,
      );
      expect(await deletions.isDeleting("org_a")).toBe(true);
      expect(await deletions.unmark("org_b")).toBe(true);
      expect(await deletions.isDeleting("org_b")).toBe(false);
      expect(await deletions.accept("org_b", T1), "unmarked").toBe(false);
      expect((await deletions.get("org_a"))?.acceptedAt).toBe(T1);
    });

    it("heartbeat and recordError touch accepted rows only; release removes any row", async () => {
      const deletions = fx.store.organizationDeletions;
      await deletions.mark("org_a", T0);
      await deletions.mark("org_b", T0);
      await deletions.accept("org_a", T0);
      await deletions.recordError("org_a", "content", "failed to purge", T1);
      expect(await deletions.get("org_a")).toMatchObject({
        heartbeatAt: T1,
        stage: "content",
        lastError: "failed to purge",
      });
      await deletions.heartbeat("org_a", "final", T1);
      expect(await deletions.get("org_a")).toMatchObject({
        stage: "final",
        lastError: "",
      });
      await deletions.heartbeat("org_b", "final", T1);
      expect((await deletions.get("org_b"))?.heartbeatAt, "pending").toBe("");
      expect((await deletions.list()).map((row) => row.org)).toEqual([
        "org_a",
        "org_b",
      ]);
      await deletions.release("org_a");
      await deletions.release("org_b");
      await deletions.release("org_b");
      expect(await deletions.list()).toEqual([]);
    });
  });

  describe("removal by organization (a purge's side-store writes)", () => {
    it("the search index and the fire ledger remove one organization's rows only", async () => {
      for (const org of ["org_a", "org_b"]) {
        await fx.store.upsertSearchIndex(ApiResourceKind.agent, `agt_${org}`, {
          name: "kubernetes helper",
          description: "",
          tags: "",
          org,
          visibility: "visibility_private",
          createdAt: 1_700_000_000,
        });
        await fx.store.upsertRoutineFire({
          routineId: `rtn_${org}`,
          fireId: `rtn-${org}-20260820t000000z`,
          org,
          nominalFireTime: "2026-08-20T00:00:00Z",
          origin: "schedule",
          outcome: "started",
          reason: "",
          runId: "",
          recordedAt: "2026-08-20T00:00:01Z",
          completedAt: "",
        });
      }
      expect(await fx.store.deleteSearchIndexByOrg("org_a")).toBe(1);
      expect(await fx.store.deleteSearchIndexByOrg("")).toBe(0);
      expect(await fx.store.deleteRoutineFiresByOrg("org_a")).toBe(1);
      expect(await fx.store.listRoutineFires("rtn_org_a", undefined, 10)).toHaveLength(0);
      expect(await fx.store.listRoutineFires("rtn_org_b", undefined, 10)).toHaveLength(1);
      const left = await fx.store.querySearchIndex({
        kinds: ["agent"],
        terms: ["kubernetes"],
        orgFilter: "",
        limit: 20,
        offset: 0,
      });
      expect(left.totalCount).toBe(1);
      expect(JSON.stringify(left)).toContain("agt_org_b");
    });

    it("pending OAuth states remove one organization's records only", async () => {
      for (const org of ["org_a", "org_b"]) {
        await fx.store.pendingOAuthStates.save({
          state: `state-${org}`,
          codeVerifier: "enc:v1:sealed",
          clientId: "client-1",
          clientSecret: "",
          tokenEndpoint: "https://example.test/token",
          identityAccountId: "ida_1",
          authMethod: "mcp_oauth",
          tokenAuthMethod: "",
          redirectUri: "http://127.0.0.1/cb",
          org,
          vaultId: "",
          address: "",
          loginApp: "",
          resource: "",
          clientRegistration: "",
          connectLink: "",
          providerName: "",
          userinfoUrl: "",
          createdAt: 0,
        });
      }
      expect(await fx.store.pendingOAuthStates.deleteByOrg("org_a")).toBe(1);
      expect(await fx.store.pendingOAuthStates.deleteByOrg("org_a")).toBe(0);
      expect(
        await fx.store.pendingOAuthStates.getAndDelete("state-org_b"),
      ).toBeDefined();
    });
  });

  describe("list index", () => {
    const SESSION = ApiResourceKind.session;

    function session(
      id: string,
      org: string,
      createdSeconds: number | undefined,
      extras: { agentId?: string; channel?: string } = {},
    ): Session {
      return create(SessionSchema, {
        metadata: {
          id,
          org,
          labels:
            extras.channel === undefined
              ? {}
              : { "stigmer.ai/channel-id": extras.channel },
        },
        status: {
          agentId: extras.agentId ?? "",
          ...(createdSeconds === undefined
            ? {}
            : {
                audit: {
                  specAudit: {
                    createdAt: { seconds: BigInt(createdSeconds), nanos: 0 },
                  },
                },
              }),
        },
      });
    }

    async function save(s: Session): Promise<void> {
      await fx.store.saveResource(SESSION, s.metadata!.id, SessionSchema, s);
    }

    function ids(rows: ReadonlyArray<ListIndexRow>): string[] {
      return rows.map((r) => r.id);
    }

    it("reads one organization's rows newest first, ids breaking ties, unstamped last", async () => {
      await save(session("ses_a", "acme", 100));
      await save(session("ses_b", "acme", 300));
      await save(session("ses_c", "acme", 300));
      await save(session("ses_d", "acme", undefined));
      await save(session("ses_e", "other", 500));

      const rows = await fx.store.queryResources(CONTRACT_SESSION_INDEX, {
        org: "acme",
      });
      expect(ids(rows)).toEqual(["ses_c", "ses_b", "ses_a", "ses_d"]);
      expect(
        fromBinary(SessionSchema, rows[0]!.data).metadata?.id,
        "the row's bytes ride the result",
      ).toBe("ses_c");
      expect(
        ids(await fx.store.queryResources(CONTRACT_SESSION_INDEX, {})),
        "no organization reads every organization",
      ).toEqual(["ses_e", "ses_c", "ses_b", "ses_a", "ses_d"]);
    });

    it("walks every row by cursor with no gap and no duplicate", async () => {
      for (let i = 0; i < 7; i++) {
        await save(session(`ses_${i}`, "acme", i % 3 === 0 ? 10 : 100 + i));
      }
      const all = ids(
        await fx.store.queryResources(CONTRACT_SESSION_INDEX, { org: "acme" }),
      );

      const walked: string[] = [];
      let after: ListIndexRow["cursor"] | undefined;
      for (;;) {
        const page = await fx.store.queryResources(CONTRACT_SESSION_INDEX, {
          org: "acme",
          limit: 3,
          ...(after === undefined ? {} : { after }),
        });
        walked.push(...ids(page));
        if (page.length < 3) {
          break;
        }
        after = page[page.length - 1]!.cursor;
      }
      expect(walked).toEqual(all);
      expect(new Set(walked).size).toBe(7);
    });

    it("reads a parent's rows through a key, or through any of several", async () => {
      await save(session("ses_1", "acme", 1, { agentId: "agt_1" }));
      await save(session("ses_2", "acme", 2, { channel: "chn_1" }));
      await save(session("ses_3", "acme", 3, { agentId: "agt_2" }));

      expect(
        ids(
          await fx.store.queryResources(CONTRACT_SESSION_INDEX, {
            anyKey: [{ name: "agent", value: "agt_1" }],
          }),
        ),
      ).toEqual(["ses_1"]);
      expect(
        ids(
          await fx.store.queryResources(CONTRACT_SESSION_INDEX, {
            anyKey: [
              { name: "agent", value: "agt_1" },
              { name: "channel", value: "chn_1" },
            ],
          }),
        ),
      ).toEqual(["ses_2", "ses_1"]);
      expect(
        await fx.store.queryResources(CONTRACT_SESSION_INDEX, { anyKey: [] }),
        "an empty key list matches nothing",
      ).toEqual([]);
    });

    it("leaves out rows holding a value for any key it is told to, the unproven included", async () => {
      await save(session("ses_1", "acme", 1, { agentId: "agt_1" }));
      await save(session("ses_2", "acme", 2, { channel: "chn_1" }));
      await save(
        session("ses_3", "acme", 3, { agentId: "agt_1", channel: "chn_2" }),
      );
      await save(session("ses_4", "acme", 4));
      await save(session("ses_5", "other", 5, { channel: "chn_3" }));

      expect(
        ids(
          await fx.store.queryResources(CONTRACT_SESSION_INDEX, {
            org: "acme",
            withoutKeys: ["channel"],
          }),
        ),
      ).toEqual(["ses_4", "ses_1"]);
      expect(
        ids(
          await fx.store.queryResources(CONTRACT_SESSION_INDEX, {
            anyKey: [{ name: "agent", value: "agt_1" }],
            withoutKeys: ["channel"],
          }),
        ),
        "a key read leaves them out too",
      ).toEqual(["ses_1"]);
      expect(
        ids(
          await fx.store.queryResources(CONTRACT_SESSION_INDEX, {
            withoutKeys: ["channel", "agent"],
          }),
        ),
        "any listed key excludes",
      ).toEqual(["ses_4"]);
      expect(
        ids(
          await fx.store.queryResources(CONTRACT_SESSION_INDEX, {
            org: "acme",
            withoutKeys: [],
          }),
        ),
        "an empty list excludes nothing",
      ).toEqual(["ses_4", "ses_3", "ses_2", "ses_1"]);
      expect(
        ids(
          await fx.store.queryResources(CONTRACT_SESSION_INDEX, {
            org: "acme",
            withoutKeys: ["channel"],
            limit: 1,
            after: { createdAt: "1970-01-01T00:00:04.000000000Z", id: "ses_4" },
          }),
        ),
        "the limit counts only the rows kept",
      ).toEqual(["ses_1"]);

      await fx.writeAsOlderBinary(
        SESSION,
        "ses_old_channel",
        toBinary(
          SessionSchema,
          session("ses_old_channel", "acme", 10, { channel: "chn_9" }),
        ),
      );
      await fx.writeAsOlderBinary(
        SESSION,
        "ses_old_plain",
        toBinary(SessionSchema, session("ses_old_plain", "acme", 9)),
      );
      expect(
        ids(
          await fx.store.queryResources(CONTRACT_SESSION_INDEX, {
            org: "acme",
            withoutKeys: ["channel"],
          }),
        ),
        "a row read from its bytes is judged by the same rule",
      ).toEqual(["ses_old_plain", "ses_4", "ses_1"]);
    });

    it("keeps rows created at or after a bound, and rows with no stamp", async () => {
      await save(session("ses_old", "acme", 100));
      await save(session("ses_new", "acme", 200));
      await save(session("ses_unstamped", "acme", undefined));
      expect(
        ids(
          await fx.store.queryResources(CONTRACT_SESSION_INDEX, {
            createdAtOrAfter: "1970-01-01T00:02:30.000000000Z",
          }),
        ),
      ).toEqual(["ses_new", "ses_unstamped"]);
    });

    /**
     * A window read's rows for each read shape: the unscoped read, one
     * organization's and one key's. A driver may read the window and the
     * rows with no stamp as separate ranges (stigmer/stigmer#3179); a
     * cursor walk crosses from one to the other mid-page.
     */
    async function saveWindowRows(): Promise<void> {
      await save(session("ses_o1", "acme", 10, { agentId: "agt_1" }));
      await save(session("ses_o2", "acme", 100, { agentId: "agt_1" }));
      await save(session("ses_w0", "acme", 150, { agentId: "agt_1" }));
      await save(session("ses_w1", "acme", 200, { agentId: "agt_1" }));
      await save(session("ses_w2", "acme", 200, { agentId: "agt_1" }));
      await save(session("ses_w3", "acme", 300, { agentId: "agt_1" }));
      await save(session("ses_w4", "acme", 400, { agentId: "agt_1" }));
      await save(session("ses_u1", "acme", undefined, { agentId: "agt_1" }));
      await save(session("ses_u2", "acme", undefined, { agentId: "agt_1" }));
      await save(session("ses_x", "other", 500, { agentId: "agt_2" }));
    }

    const WINDOW_SHAPES = [
      { name: "unscoped", query: {} },
      { name: "one organization", query: { org: "acme" } },
      {
        name: "one key",
        query: { anyKey: [{ name: "agent" as const, value: "agt_1" }] },
      },
    ];

    it("walks a window by cursor into its unstamped rows, each row once and none older than the bound", async () => {
      await saveWindowRows();
      const bound = "1970-01-01T00:02:30.000000000Z";
      const inWindow = ["ses_w4", "ses_w3", "ses_w2", "ses_w1", "ses_w0"];
      const unstamped = ["ses_u2", "ses_u1"];
      const expected: Record<string, string[]> = {
        unscoped: ["ses_x", ...inWindow, ...unstamped],
        "one organization": [...inWindow, ...unstamped],
        "one key": [...inWindow, ...unstamped],
      };
      for (const shape of WINDOW_SHAPES) {
        const query = { ...shape.query, createdAtOrAfter: bound };
        expect(
          ids(await fx.store.queryResources(CONTRACT_SESSION_INDEX, query)),
          shape.name,
        ).toEqual(expected[shape.name]);
        for (const limit of [1, 2, 3]) {
          const walked: string[] = [];
          let after: ListIndexRow["cursor"] | undefined;
          for (;;) {
            const page = await fx.store.queryResources(CONTRACT_SESSION_INDEX, {
              ...query,
              limit,
              ...(after === undefined ? {} : { after }),
            });
            walked.push(...ids(page));
            if (page.length < limit) {
              break;
            }
            after = page[page.length - 1]!.cursor;
          }
          expect(walked, `${shape.name}, pages of ${limit}`).toEqual(
            expected[shape.name],
          );
        }
      }
    });

    it('reads with a bound of "" exactly what it reads with no bound', async () => {
      await saveWindowRows();
      for (const shape of WINDOW_SHAPES) {
        for (const limit of [undefined, 2]) {
          const paged = limit === undefined ? {} : { limit };
          const unbounded = ids(
            await fx.store.queryResources(CONTRACT_SESSION_INDEX, {
              ...shape.query,
              ...paged,
            }),
          );
          if (limit === undefined) {
            expect(unbounded, shape.name).toEqual(
              expect.arrayContaining(["ses_o1", "ses_u1"]),
            );
          }
          expect(
            ids(
              await fx.store.queryResources(CONTRACT_SESSION_INDEX, {
                ...shape.query,
                ...paged,
                createdAtOrAfter: "",
              }),
            ),
            `${shape.name}, limit ${String(limit)}`,
          ).toEqual(unbounded);
        }
      }
    });

    it("follows a key an update changes, and forgets a deleted row", async () => {
      await save(session("ses_1", "acme", 1, { agentId: "agt_1" }));
      await fx.store.updateResource(SESSION, "ses_1", SessionSchema, (s) => {
        s.status!.agentId = "agt_2";
      });
      const byAgent = (value: string) =>
        fx.store.queryResources(CONTRACT_SESSION_INDEX, {
          anyKey: [{ name: "agent", value }],
        });
      expect(ids(await byAgent("agt_1"))).toEqual([]);
      expect(ids(await byAgent("agt_2"))).toEqual(["ses_1"]);

      await fx.store.deleteResource(SESSION, "ses_1");
      expect(ids(await byAgent("agt_2"))).toEqual([]);
      expect(await fx.store.queryResources(CONTRACT_SESSION_INDEX, {})).toEqual(
        [],
      );
    });

    it("reads a row written by a binary that does not know the index from its bytes, and repairs it", async () => {
      await save(
        session("ses_moved", "acme", 100, { agentId: "agt_1" }),
      );
      // The older binary rewrites one row into another organization and
      // agent, and creates another row outright.
      await fx.writeAsOlderBinary(
        SESSION,
        "ses_moved",
        toBinary(
          SessionSchema,
          session("ses_moved", "other", 100, { agentId: "agt_2" }),
        ),
      );
      await fx.writeAsOlderBinary(
        SESSION,
        "ses_created",
        toBinary(SessionSchema, session("ses_created", "acme", 50)),
      );
      await save(session("ses_proven", "acme", 75));
      expect(await fx.countUnproven(SESSION, 1)).toBe(2);

      expect(
        ids(
          await fx.store.queryResources(CONTRACT_SESSION_INDEX, {
            org: "acme",
          }),
        ),
      ).toEqual(["ses_proven", "ses_created"]);
      expect(
        ids(
          await fx.store.queryResources(CONTRACT_SESSION_INDEX, {
            anyKey: [{ name: "agent", value: "agt_2" }],
          }),
        ),
      ).toEqual(["ses_moved"]);
      expect(
        await fx.countUnproven(SESSION, 1),
        "both rows repaired by the read",
      ).toBe(0);
      expect(
        ids(
          await fx.store.queryResources(CONTRACT_SESSION_INDEX, {
            org: "other",
          }),
        ),
        "and read through the index once repaired",
      ).toEqual(["ses_moved"]);
    });

    it("merges an unproven row into the right page of a cursor walk", async () => {
      for (let i = 0; i < 4; i++) {
        await save(session(`ses_${i}`, "acme", 100 + i));
      }
      await fx.writeAsOlderBinary(
        SESSION,
        "ses_mid",
        toBinary(SessionSchema, session("ses_mid", "acme", 102)),
      );
      const first = await fx.store.queryResources(CONTRACT_SESSION_INDEX, {
        org: "acme",
        limit: 2,
      });
      const second = await fx.store.queryResources(CONTRACT_SESSION_INDEX, {
        org: "acme",
        limit: 2,
        after: first[1]!.cursor,
      });
      expect([...ids(first), ...ids(second)]).toEqual([
        "ses_3",
        "ses_mid",
        "ses_2",
        "ses_1",
      ]);
    });

    it("skips an unproven row that does not decode", async () => {
      await save(session("ses_good", "acme", 1));
      await fx.writeAsOlderBinary(
        SESSION,
        "ses_garbage",
        new Uint8Array([0xff, 0xff, 0xff]),
      );
      expect(
        ids(await fx.store.queryResources(CONTRACT_SESSION_INDEX, {})),
      ).toEqual(["ses_good"]);
    });

    it("judges a row that does not decode once: marked, it leaves the unproven set and no read shape returns it", async () => {
      await save(session("ses_good", "acme", 1, { agentId: "agt_1" }));
      await fx.writeAsOlderBinary(
        SESSION,
        "ses_garbage",
        new Uint8Array([0xff, 0xff, 0xff]),
      );
      expect(await fx.countUnproven(SESSION, 1)).toBe(1);

      expect(
        ids(await fx.store.queryResources(CONTRACT_SESSION_INDEX, {})),
      ).toEqual(["ses_good"]);
      expect(
        await fx.countUnproven(SESSION, 1),
        "proven to have no facts under this revision, so no list re-reads it",
      ).toBe(0);

      for (const query of [
        {},
        { org: "acme" },
        { withoutKeys: ["agent" as const] },
        { withoutKeys: ["channel" as const] },
        { createdAtOrAfter: "" },
        { anyKey: [{ name: "agent" as const, value: "agt_1" }] },
        { limit: 1 },
      ]) {
        const sweep = await fx.store.queryResourcesForSweep(
          CONTRACT_SESSION_INDEX,
          query,
        );
        expect(ids(sweep.rows), JSON.stringify(query)).not.toContain(
          "ses_garbage",
        );
        expect(
          sweep.undecodable,
          `a sweep still names it: ${JSON.stringify(query)}`,
        ).toEqual(["ses_garbage"]);
      }
      expect(await fx.countUnproven(SESSION, 1)).toBe(0);
    });

    it("lists a marked row again once it is rewritten with good bytes, by the store or by an older binary", async () => {
      const garbage = new Uint8Array([0xff, 0xff, 0xff]);
      await fx.writeAsOlderBinary(SESSION, "ses_store", garbage);
      await fx.writeAsOlderBinary(SESSION, "ses_older", garbage);
      expect(
        ids(await fx.store.queryResources(CONTRACT_SESSION_INDEX, {})),
      ).toEqual([]);
      expect(await fx.countUnproven(SESSION, 1)).toBe(0);

      await save(session("ses_store", "acme", 2, { agentId: "agt_1" }));
      await fx.writeAsOlderBinary(
        SESSION,
        "ses_older",
        toBinary(
          SessionSchema,
          session("ses_older", "acme", 1, { agentId: "agt_1" }),
        ),
      );

      const sweep = await fx.store.queryResourcesForSweep(
        CONTRACT_SESSION_INDEX,
        { org: "acme" },
      );
      expect(ids(sweep.rows)).toEqual(["ses_store", "ses_older"]);
      expect(sweep.undecodable).toEqual([]);
      expect(
        ids(
          await fx.store.queryResources(CONTRACT_SESSION_INDEX, {
            anyKey: [{ name: "agent", value: "agt_1" }],
          }),
        ),
        "its keys are written with its facts",
      ).toEqual(["ses_store", "ses_older"]);
    });

    it("re-judges a marked row under another revision of the declaration", async () => {
      await fx.writeAsOlderBinary(
        SESSION,
        "ses_garbage",
        new Uint8Array([0xff, 0xff, 0xff]),
      );
      await fx.store.queryResources(CONTRACT_SESSION_INDEX, {});
      expect(await fx.countUnproven(SESSION, 1)).toBe(0);

      const revised = declareListIndex({
        ...CONTRACT_SESSION_INDEX,
        revision: 2,
      });
      expect(
        await fx.countUnproven(SESSION, 2),
        "marked under revision 1 only",
      ).toBe(1);
      const other = await fx.openAnother({ listIndexes: [revised] });
      expect(
        await fx.countUnproven(SESSION, 2),
        "the reconciliation at open judged it under revision 2",
      ).toBe(0);
      const sweep = await other.queryResourcesForSweep(revised, {});
      expect(sweep.rows).toEqual([]);
      expect(sweep.undecodable).toEqual(["ses_garbage"]);
    });

    it("re-judges every marked row at open, so a repair that kept the stamp is seen at the next start", async () => {
      await save(session("ses_good", "acme", 1));
      await fx.writeAsOlderBinary(
        SESSION,
        "ses_damaged",
        new Uint8Array([0xff, 0xff, 0xff]),
      );
      await fx.store.queryResources(CONTRACT_SESSION_INDEX, {});
      await fx.writeBytesKeepingStamp(
        SESSION,
        "ses_damaged",
        toBinary(
          SessionSchema,
          session("ses_damaged", "acme", 2, { agentId: "agt_1" }),
        ),
      );
      expect(
        ids(await fx.store.queryResources(CONTRACT_SESSION_INDEX, {})),
        "the mark holds until the stamp moves or the store opens",
      ).toEqual(["ses_good"]);

      const other = await fx.openAnother(CONTRACT_STORE_OPTIONS);
      const sweep = await other.queryResourcesForSweep(
        CONTRACT_SESSION_INDEX,
        { org: "acme" },
      );
      expect(ids(sweep.rows)).toEqual(["ses_damaged", "ses_good"]);
      expect(sweep.undecodable).toEqual([]);
      expect(
        ids(
          await other.queryResources(CONTRACT_SESSION_INDEX, {
            anyKey: [{ name: "agent", value: "agt_1" }],
          }),
        ),
      ).toEqual(["ses_damaged"]);
    });

    it("keeps a marked row marked at open while its bytes still do not decode", async () => {
      await fx.writeAsOlderBinary(
        SESSION,
        "ses_garbage",
        new Uint8Array([0xff, 0xff, 0xff]),
      );
      await fx.store.queryResources(CONTRACT_SESSION_INDEX, {});
      await fx.openAnother(CONTRACT_STORE_OPTIONS);
      expect(await fx.countUnproven(SESSION, 1)).toBe(0);
      expect(
        (
          await fx.store.queryResourcesForSweep(CONTRACT_SESSION_INDEX, {})
        ).undecodable,
      ).toEqual(["ses_garbage"]);
    });

    it("names to a sweep every row of the kind it could not read, whatever the query", async () => {
      const garbage = new Uint8Array([0xff, 0xff, 0xff]);
      await save(session("ses_proven", "acme", 1, { agentId: "agt_1" }));
      await fx.writeAsOlderBinary(
        SESSION,
        "ses_older",
        toBinary(
          SessionSchema,
          session("ses_older", "acme", 2, { agentId: "agt_1" }),
        ),
      );
      await fx.writeAsOlderBinary(SESSION, "ses_garbage_b", garbage);
      await fx.writeAsOlderBinary(SESSION, "ses_garbage_a", garbage);

      const sweep = await fx.store.queryResourcesForSweep(
        CONTRACT_SESSION_INDEX,
        { org: "acme" },
      );
      expect(ids(sweep.rows)).toEqual(["ses_older", "ses_proven"]);
      expect(sweep.undecodable, "sorted by id").toEqual([
        "ses_garbage_a",
        "ses_garbage_b",
      ]);
      expect(
        ids(
          await fx.store.queryResources(CONTRACT_SESSION_INDEX, {
            org: "acme",
          }),
        ),
        "a list reads the same rows and is told nothing",
      ).toEqual(["ses_older", "ses_proven"]);

      for (const query of [
        { org: "other" },
        { anyKey: [{ name: "agent" as const, value: "agt_none" }] },
        { anyKey: [] },
        { org: "acme", limit: 1, after: sweep.rows[1]!.cursor },
      ]) {
        const narrow = await fx.store.queryResourcesForSweep(
          CONTRACT_SESSION_INDEX,
          query,
        );
        expect(narrow.rows, JSON.stringify(query)).toEqual([]);
        expect(
          narrow.undecodable,
          "a row with no facts cannot be matched, so it is named to every query",
        ).toEqual(["ses_garbage_a", "ses_garbage_b"]);
      }
      expect(
        await fx.countUnproven(SESSION, 1),
        "the decodable row was repaired and the damaged ones marked",
      ).toBe(0);
    });

    it("leaves nothing unproven once a store has opened", async () => {
      await fx.writeAsOlderBinary(
        SESSION,
        "ses_1",
        toBinary(SessionSchema, session("ses_1", "acme", 1)),
      );
      await fx.writeAsOlderBinary(
        KIND,
        "acme",
        toBinary(OrganizationSchema, makeOrganization({ id: "acme" })),
      );
      expect(await fx.countUnproven(SESSION, 1)).toBe(1);

      await fx.openAnother(CONTRACT_STORE_OPTIONS);
      expect(
        await fx.countUnproven(SESSION, 1),
        "a declared kind is derived",
      ).toBe(0);
      expect(
        await fx.countUnproven(KIND),
        "an undeclared kind is stamped, so it never widens the unproven set",
      ).toBe(0);
    });

    it("re-derives rows written under another revision of a declaration", async () => {
      await save(session("ses_1", "acme", 1));
      const revised = declareListIndex({
        ...CONTRACT_SESSION_INDEX,
        revision: 2,
        keys: { org_copy: field("metadata.org") },
      });
      expect(await fx.countUnproven(SESSION, 2)).toBe(1);
      const other = await fx.openAnother({ listIndexes: [revised] });
      expect(await fx.countUnproven(SESSION, 2)).toBe(0);
      expect(
        ids(
          await other.queryResources(revised, {
            anyKey: [{ name: "org_copy", value: "acme" }],
          }),
        ),
      ).toEqual(["ses_1"]);
    });

    it("refuses a declaration it was not opened with, and a limit no caller means", async () => {
      const stranger = declareListIndex({ ...CONTRACT_SESSION_INDEX });
      await expect(fx.store.queryResources(stranger, {})).rejects.toThrow(
        "list index for session is not registered with this store",
      );
      await expect(
        fx.store.queryResources(CONTRACT_SESSION_INDEX, { limit: 0 }),
      ).rejects.toThrow("list index limit must be a positive integer, got 0");
    });
  });

  describe("create-only insert, reporting delete and the permission history", () => {
    const POLICY = ApiResourceKind.grant;
    const FIXED_WIDTH_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

    function grant(
      id: string,
      principalId: string,
      org: string,
      relation = "member",
      principalRelation = "",
    ): Grant {
      return create(GrantSchema, {
        metadata: { id },
        spec: {
          principal: {
            kind: "identity_account",
            id: principalId,
            relation: principalRelation,
          },
          relation,
          resource: { kind: "organization", id: org },
        },
      });
    }

    function change(org: string, cause = "grant"): PermissionChange {
      return { cause, actorId: "ida_actor", actorClass: "user", org };
    }

    async function principalRows(principalId: string): Promise<string[]> {
      const rows = await fx.store.queryResources(CONTRACT_GRANT_INDEX, {
        anyKey: [{ name: "principal", value: principalId }],
      });
      return rows.map((row) => row.id);
    }

    it("insertResource stores a new row; a held id answers false, writes nothing and leaves the first row", async () => {
      await expect(
        fx.store.insertResource(KIND, "acme", OrganizationSchema, makeOrganization({ id: "acme" })),
      ).resolves.toBe(true);
      await expect(
        fx.store.insertResource(
          KIND,
          "acme",
          OrganizationSchema,
          makeOrganization({ id: "acme", description: "second write" }),
        ),
      ).resolves.toBe(false);
      const loaded = await fx.store.getResource(KIND, "acme", OrganizationSchema);
      expect(loaded.spec?.description).not.toBe("second write");
      expect(await fx.store.listResources(KIND)).toHaveLength(1);

      await expect(
        fx.store.insertResource(POLICY, "grt_1", GrantSchema, grant("grt_1", "ida_ana", "acme")),
      ).resolves.toBe(true);
      await expect(
        fx.store.insertResource(
          POLICY,
          "grt_1",
          GrantSchema,
          grant("grt_1", "ida_raj", "acme"),
          change("acme"),
        ),
      ).resolves.toBe(false);
      const kept = await fx.store.getResource(POLICY, "grt_1", GrantSchema);
      expect(kept.spec?.principal?.id).toBe("ida_ana");
      expect(await principalRows("ida_raj")).toEqual([]);
      expect(await fx.permissionHistory()).toEqual([]);
    });

    it("of concurrent inserts of one id exactly one answers true, with one row and one entry", async () => {
      // Every connection a driver pools is open first, so the inserts race.
      await Promise.all(Array.from({ length: 8 }, () => fx.store.listResources(KIND)));
      const unrecorded = await Promise.all(
        Array.from({ length: 8 }, (_, n) =>
          fx.store.insertResource(
            KIND,
            "acme",
            OrganizationSchema,
            makeOrganization({ id: "acme", description: `writer ${n}` }),
          ),
        ),
      );
      expect(unrecorded.filter(Boolean)).toHaveLength(1);
      expect(await fx.store.listResources(KIND)).toHaveLength(1);

      const recorded = await Promise.all(
        Array.from({ length: 8 }, () =>
          fx.store.insertResource(
            POLICY,
            "grt_1",
            GrantSchema,
            grant("grt_1", "ida_ana", "acme"),
            change("acme"),
          ),
        ),
      );
      expect(recorded.filter(Boolean)).toHaveLength(1);
      expect(await fx.store.listResources(POLICY)).toHaveLength(1);
      expect(await fx.permissionHistory()).toHaveLength(1);
    });

    it("deleteResource answers whether it removed a row, with a change or without", async () => {
      await fx.store.insertResource(KIND, "acme", OrganizationSchema, makeOrganization({ id: "acme" }));
      await expect(fx.store.deleteResource(KIND, "acme")).resolves.toBe(true);
      await expect(fx.store.deleteResource(KIND, "acme")).resolves.toBe(false);

      await fx.store.insertResource(POLICY, "grt_1", GrantSchema, grant("grt_1", "ida_ana", "acme"));
      await expect(fx.store.deleteResource(POLICY, "grt_1", change("acme", "revoke"))).resolves.toBe(true);
      await expect(fx.store.deleteResource(POLICY, "grt_1", change("acme", "revoke"))).resolves.toBe(false);
      await expect(fx.store.getResource(POLICY, "grt_1", GrantSchema)).rejects.toThrow(
        ResourceNotFoundError,
      );
    });

    it("writes a row's list keys with the insert and removes them with the delete", async () => {
      await fx.store.insertResource(
        POLICY,
        "grt_1",
        GrantSchema,
        grant("grt_1", "ida_ana", "acme"),
        change("acme"),
      );
      await fx.store.insertResource(POLICY, "grt_2", GrantSchema, grant("grt_2", "ida_ana", "beta"));
      expect((await principalRows("ida_ana")).sort()).toEqual(["grt_1", "grt_2"]);

      await fx.store.deleteResource(POLICY, "grt_1", change("acme", "revoke"));
      await fx.store.deleteResource(POLICY, "grt_2");
      expect(await principalRows("ida_ana")).toEqual([]);
    });

    it("appends one entry per row change, its triple and bytes read from the row", async () => {
      const granted = grant("grt_1", "tm_core", "acme", "viewer", "member");
      await fx.store.insertResource(POLICY, "grt_1", GrantSchema, granted, {
        cause: "grant",
        actorId: "ida_ana",
        actorClass: "user",
        org: "acme",
      });
      await fx.store.deleteResource(POLICY, "grt_1", {
        cause: "left_organization",
        actorId: "ida_ana",
        actorClass: "internal",
        org: "acme",
      });

      const entries = await fx.permissionHistory();
      const row = {
        org: "acme",
        grantId: "grt_1",
        principalKind: "identity_account",
        principalId: "tm_core",
        principalRelation: "member",
        relation: "viewer",
        resourceKind: "organization",
        resourceId: "acme",
        actorId: "ida_ana",
      };
      expect(entries).toMatchObject([
        { ...row, sequence: 1, change: "granted", cause: "grant", actorClass: "user" },
        { ...row, sequence: 2, change: "revoked", cause: "left_organization", actorClass: "internal" },
      ]);
      for (const entry of entries) {
        expect(fromBinary(GrantSchema, entry.data)).toEqual(granted);
        expect(entry.occurredAt).toMatch(FIXED_WIDTH_UTC);
      }
    });

    it("records nothing for a refused insert or an empty delete, and refuses a change on another kind", async () => {
      await fx.store.insertResource(
        POLICY,
        "grt_1",
        GrantSchema,
        grant("grt_1", "ida_ana", "acme"),
        change("acme"),
      );
      await fx.store.insertResource(
        POLICY,
        "grt_1",
        GrantSchema,
        grant("grt_1", "ida_ana", "acme"),
        change("acme"),
      );
      await fx.store.deleteResource(POLICY, "grt_ghost", change("acme", "revoke"));
      expect((await fx.permissionHistory()).map((entry) => entry.change)).toEqual(["granted"]);

      await expect(
        fx.store.insertResource(
          KIND,
          "acme",
          OrganizationSchema,
          makeOrganization({ id: "acme" }),
          change("acme"),
        ),
      ).rejects.toThrow("a permission change is recorded only with a grant row, not organization");
      expect(await fx.store.listResources(KIND)).toEqual([]);
      await fx.store.insertResource(KIND, "acme", OrganizationSchema, makeOrganization({ id: "acme" }));
      await expect(fx.store.deleteResource(KIND, "acme", change("acme"))).rejects.toThrow(
        "a permission change is recorded only with a grant row, not organization",
      );
      expect(await fx.store.listResources(KIND)).toHaveLength(1);
      expect(await fx.permissionHistory()).toHaveLength(1);
    });

    it("numbers each organization's entries from one in commit order, with times that never go back", async () => {
      const writes: Array<readonly [string, string]> = [
        ["grt_a1", "acme"],
        ["grt_b1", "beta"],
        ["grt_a2", "acme"],
        ["grt_n1", ""],
        ["grt_a3", "acme"],
      ];
      for (const [id, org] of writes) {
        await fx.store.insertResource(POLICY, id, GrantSchema, grant(id, "ida_ana", org || "acme"), change(org));
      }
      await fx.store.deleteResource(POLICY, "grt_a1", change("acme", "revoke"));

      const entries = await fx.permissionHistory();
      expect(entries.map((entry) => [entry.org, entry.sequence, entry.grantId])).toEqual([
        ["", 1, "grt_n1"],
        ["acme", 1, "grt_a1"],
        ["acme", 2, "grt_a2"],
        ["acme", 3, "grt_a3"],
        ["acme", 4, "grt_a1"],
        ["beta", 1, "grt_b1"],
      ]);
      const acme = entries.filter((entry) => entry.org === "acme").map((entry) => entry.occurredAt);
      expect([...acme].sort()).toEqual(acme);
    });

    it("reads one organization's entries newest first, or oldest first after a number, a page at a time", async () => {
      for (const n of [1, 2, 3, 4, 5]) {
        await fx.store.insertResource(
          POLICY,
          `grt_a${n}`,
          GrantSchema,
          grant(`grt_a${n}`, `ida_${n}`, "acme"),
          change("acme"),
        );
      }
      await fx.store.insertResource(POLICY, "grt_b1", GrantSchema, grant("grt_b1", "ida_1", "beta"), change("beta"));
      await fx.store.deleteResource(POLICY, "grt_a2", change("acme", "revoke"));

      const sequences = (records: ReadonlyArray<{ sequence: bigint }>) =>
        records.map((record) => Number(record.sequence));
      expect(sequences(await fx.store.listPermissionHistory("acme", { limit: 2 }))).toEqual([6, 5]);
      expect(sequences(await fx.store.listPermissionHistory("acme", { limit: 2, before: 5n }))).toEqual([4, 3]);
      expect(sequences(await fx.store.listPermissionHistory("acme", { limit: 10, before: 3n }))).toEqual([2, 1]);
      expect(await fx.store.listPermissionHistory("acme", { limit: 10, before: 1n })).toEqual([]);
      expect(sequences(await fx.store.listPermissionHistory("acme", { limit: 2, after: 0n }))).toEqual([1, 2]);
      expect(sequences(await fx.store.listPermissionHistory("acme", { limit: 2, after: 2n }))).toEqual([3, 4]);
      expect(sequences(await fx.store.listPermissionHistory("acme", { limit: 10, after: 4n }))).toEqual([5, 6]);
      expect(await fx.store.listPermissionHistory("acme", { limit: 10, after: 6n })).toEqual([]);
      expect(sequences(await fx.store.listPermissionHistory("beta", { limit: 10 }))).toEqual([1]);
      expect(await fx.store.listPermissionHistory("gamma", { limit: 10 })).toEqual([]);

      const [revoked] = await fx.store.listPermissionHistory("acme", { limit: 1 });
      expect(revoked).toMatchObject({
        org: "acme",
        sequence: 6n,
        change: "revoked",
        cause: "revoke",
        actorId: "ida_actor",
        actorClass: "user",
        grantId: "grt_a2",
        principalKind: "identity_account",
        principalId: "ida_2",
        principalRelation: "",
        relation: "member",
        resourceKind: "organization",
        resourceId: "acme",
      });
      expect(revoked?.occurredAt).toMatch(FIXED_WIDTH_UTC);
      // The row as it stood: its id and triple (the store stamped its etag).
      const stood = fromBinary(GrantSchema, revoked?.data ?? new Uint8Array());
      expect(stood.metadata?.id).toBe("grt_a2");
      expect(stood.spec).toEqual(grant("grt_a2", "ida_2", "acme").spec);
      const raw = (await fx.permissionHistory()).filter((entry) => entry.org === "acme");
      const read = await fx.store.listPermissionHistory("acme", { limit: 100, after: 0n });
      expect(read.map((record) => [record.occurredAt, record.grantId, record.change])).toEqual(
        raw.map((entry) => [entry.occurredAt, entry.grantId, entry.change]),
      );
    });

    it("refuses a history read whose limit is not a positive integer", async () => {
      for (const limit of [0, -1, 1.5]) {
        await expect(fx.store.listPermissionHistory("acme", { limit })).rejects.toThrow(
          `permission history limit must be a positive integer, got ${limit}`,
        );
      }
    });

    describe("retention's removal", () => {
      async function grantAll(writes: ReadonlyArray<readonly [string, string]>): Promise<void> {
        for (const [id, org] of writes) {
          await fx.store.insertResource(POLICY, id, GrantSchema, grant(id, "ida_ana", org), change(org));
        }
      }

      const kept = async (): Promise<Array<[string, number]>> =>
        (await fx.permissionHistory()).map((entry) => [entry.org, entry.sequence]);

      it("removes only the entries recorded before the cutoff, in every organization, and keeps the heads", async () => {
        await grantAll([
          ["grt_a1", "acme"],
          ["grt_b1", "beta"],
          ["grt_a2", "acme"],
          ["grt_b2", "beta"],
          ["grt_a3", "acme"],
        ]);
        await fx.stampPermissionHistory("acme", 1, "2026-01-01T00:00:00.000Z");
        await fx.stampPermissionHistory("beta", 1, "2026-01-01T00:00:00.500Z");
        await fx.stampPermissionHistory("acme", 2, "2026-01-02T00:00:00.000Z");
        await fx.stampPermissionHistory("beta", 2, "2026-01-03T00:00:00.000Z");

        await expect(
          fx.store.prunePermissionHistory(new Date("2026-01-03T00:00:00.000Z"), 100),
        ).resolves.toBe(3);

        expect(await kept()).toEqual([
          ["acme", 3],
          ["beta", 2],
        ]);
        const [oldest] = await fx.store.listPermissionHistory("acme", { limit: 1, after: 0n });
        expect(oldest?.sequence).toBe(3n);
        await grantAll([
          ["grt_a4", "acme"],
          ["grt_b3", "beta"],
        ]);
        expect(await kept()).toEqual([
          ["acme", 3],
          ["acme", 4],
          ["beta", 2],
          ["beta", 3],
        ]);
      });

      it("removes oldest first a batch at a time, entries sharing a millisecond in number order, each organization a prefix", async () => {
        await grantAll([
          ["grt_a1", "acme"],
          ["grt_a2", "acme"],
          ["grt_b1", "beta"],
          ["grt_a3", "acme"],
          ["grt_a4", "acme"],
        ]);
        const instant = "2026-01-01T00:00:00.000Z";
        for (const [org, sequence] of [
          ["acme", 1],
          ["acme", 2],
          ["beta", 1],
          ["acme", 3],
        ] as const) {
          await fx.stampPermissionHistory(org, sequence, instant);
        }
        await fx.stampPermissionHistory("acme", 4, "2026-01-01T00:00:00.001Z");
        const cutoff = new Date("2026-01-01T00:00:00.002Z");

        await expect(fx.store.prunePermissionHistory(cutoff, 2)).resolves.toBe(2);
        expect(await kept()).toEqual([
          ["acme", 3],
          ["acme", 4],
          ["beta", 1],
        ]);
        await expect(fx.store.prunePermissionHistory(cutoff, 2)).resolves.toBe(2);
        expect(await kept()).toEqual([["acme", 4]]);
        await expect(fx.store.prunePermissionHistory(cutoff, 2)).resolves.toBe(1);
        await expect(fx.store.prunePermissionHistory(cutoff, 2)).resolves.toBe(0);
        expect(await kept()).toEqual([]);
        // Every entry removed, the heads still say where each numbering stands.
        await expect(fx.store.permissionHistoryHead("acme")).resolves.toBe(4n);
        await expect(fx.store.permissionHistoryHead("beta")).resolves.toBe(1n);
        await expect(fx.store.permissionHistoryHead("gamma")).resolves.toBe(0n);

        await grantAll([["grt_a5", "acme"]]);
        expect(await kept()).toEqual([["acme", 5]]);
      });

      it("removes nothing from a history with nothing older, and refuses a limit that is not a positive integer", async () => {
        await expect(fx.store.prunePermissionHistory(new Date(), 10)).resolves.toBe(0);
        await grantAll([["grt_a1", "acme"]]);
        await expect(
          fx.store.prunePermissionHistory(new Date("2000-01-01T00:00:00.000Z"), 10),
        ).resolves.toBe(0);
        expect(await kept()).toEqual([["acme", 1]]);
        for (const limit of [0, -1, 1.5]) {
          await expect(fx.store.prunePermissionHistory(new Date(), limit)).rejects.toThrow(
            `permission history limit must be a positive integer, got ${limit}`,
          );
        }
        expect(await kept()).toEqual([["acme", 1]]);
      });
    });

    it("rolls the row back when the table refuses its entry", async () => {
      await expect(
        fx.store.insertResource(
          POLICY,
          "grt_1",
          GrantSchema,
          grant("grt_1", "ida_ana", "acme"),
          change("acme", ""),
        ),
      ).rejects.toThrow();
      expect(await fx.store.listResources(POLICY)).toEqual([]);
      expect(await principalRows("ida_ana")).toEqual([]);

      await fx.store.insertResource(
        POLICY,
        "grt_1",
        GrantSchema,
        grant("grt_1", "ida_ana", "acme"),
        change("acme"),
      );
      await expect(fx.store.deleteResource(POLICY, "grt_1", change("acme", ""))).rejects.toThrow();
      expect(await fx.store.listResources(POLICY)).toHaveLength(1);
      expect(await principalRows("ida_ana")).toEqual(["grt_1"]);
      expect((await fx.permissionHistory()).map((entry) => entry.change)).toEqual(["granted"]);
    });
  });

  describe("lifecycle", () => {
    it("every method fails with 'store is closed' after close; close is idempotent", async () => {
      await fx.store.close();
      await fx.store.close(); // second close is a no-op

      await expect(fx.store.listResources(KIND)).rejects.toThrow(
        "store is closed",
      );
      await expect(fx.store.bootstrapState.get("k")).rejects.toThrow(
        "store is closed",
      );
      await expect(fx.store.pendingOAuthStates.deleteByOrg("o")).rejects.toThrow(
        "store is closed",
      );
      await expect(
        fx.store.resourceNames.claim(
          { kind: "organization", org: "", name: "o" },
          "org_o",
          new Date().toISOString(),
        ),
      ).rejects.toThrow("store is closed");
    });
  });
}
