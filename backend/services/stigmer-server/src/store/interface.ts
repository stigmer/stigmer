/**
 * Storage contract: the one surface every driver implements and every
 * domain depends on.
 *
 * The interface is async even though the node:sqlite driver is
 * synchronous: the Postgres driver is async by nature, and the contract
 * must be implementable by both.
 * The sqlite driver simply resolves immediately.
 *
 * Methods RETURN values, and message-typed methods take the protobuf-es
 * schema (`DescMessage`) so a driver can decode the stored bytes into the
 * caller's type.
 *
 * Some surfaces are grouped sub-stores rather than flat methods (for
 * example bootstrapState and pendingOAuthStates), each with its own small
 * verb set (upsert, find, save, getAndDelete…). There is no raw database
 * escape hatch: every query a domain needs is a method here.
 *
 * Proven by the driver unit tests (sqlite/__tests__/) and, end-to-end, by
 * every conformance suite on CONFORMANCE_TARGET=local.
 */
import type { DescMessage, MessageShape } from "@bufbuild/protobuf";

import type { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import type { ApiResourceAuditActor } from "@stigmer/apis/ai/stigmer/commons/apiresource/status_pb";

import type { FileBlobStore } from "./file-blobs.js";
import type {
  ListIndexDeclaration,
  ListIndexQuery,
  ListIndexRow,
  ListIndexSweep,
} from "./list-index.js";
import type {
  PermissionChange,
  PermissionHistoryPage,
  PermissionHistoryRecord,
} from "./permission-history.js";
import type {
  ResourceEventWriteResult,
  ResourceEventWriter,
  SessionEventGateDeclaration,
  SessionEventScope,
  SessionEventStore,
  SessionQueueScope,
  SessionQueueWriteResult,
  SessionQueueWriter,
} from "./session-events.js";

// =============================================================================
// Sentinel errors
// =============================================================================

/**
 * A resource does not exist in the store; consumers check with
 * `instanceof`.
 */
export class ResourceNotFoundError extends Error {
  constructor(detail: string) {
    super(`resource not found: ${detail}`);
    this.name = "ResourceNotFoundError";
  }
}

/**
 * An audit record does not exist.
 */
export class AuditNotFoundError extends Error {
  constructor(detail: string) {
    super(`audit record not found: ${detail}`);
    this.name = "AuditNotFoundError";
  }
}

/**
 * The database could not hand this request a connection: every pooled
 * connection stayed busy past the checkout deadline, or a new one could
 * not be opened (the database is down, refusing or unreachable). Neither
 * is the request's fault, and both pass for a server that booted, so the
 * wire answers Unavailable ("try again") rather than Internal: the one
 * mapping is `internalError` (pipeline/errors.ts), which finds this error
 * anywhere in the cause chain it is handed. The message is for the
 * operator's log, never the wire; `cause` is the driver's own error. Thrown
 * by the Postgres driver's pool (postgres/pool.ts).
 */
export class DatabaseUnavailableError extends Error {
  /** The message without its "database unavailable" prefix. */
  readonly detail: string;

  constructor(detail: string, options: { readonly cause: unknown }) {
    super(`database unavailable: ${detail}`, options);
    this.name = "DatabaseUnavailableError";
    this.detail = detail;
  }
}

// =============================================================================
// Record types
// =============================================================================

/**
 * One archived version, pairing the serialized snapshot with the version's
 * authoritative tag — read from the indexed tag column, never the embedded
 * snapshot (the snapshot's tag is only correct as of archival time; the
 * column stays correct after a SetAuditTag move).
 */
export interface AuditRecord {
  /** Marshaled protobuf snapshot of the archived resource. */
  readonly data: Uint8Array;
  /** SHA256 content hash identifying this version. */
  readonly versionHash: string;
  /** The version's current tag from the tag column ("" when untagged). */
  readonly tag: string;
  /**
   * The row's sequence: its id, as decimal text. A resource's history is
   * ordered newest first by archive instant, then by sequence, and a page
   * of it continues after the record a sequence names.
   */
  readonly seq: string;
}

/**
 * One recorded routine fire — a fire-ledger row. Outcome and Origin carry
 * the lowercase names of the ai.stigmer.agentic.routine.v1 enum values
 * ("started", "refused", "schedule", "manual", …); timestamps are RFC-3339
 * UTC strings compared lexicographically (the house convention).
 */
export interface RoutineFireRecord {
  readonly routineId: string;
  /**
   * The fire's id, unique within its routine: its run's name. A schedule
   * fire's is fixed by its nominal time, so a retried tick writes the same
   * row; a manual fire's carries a random suffix, so each call is its own.
   */
  readonly fireId: string;
  readonly org: string;
  /**
   * The fire's instant (schedule: the scheduled time; manual: the time it
   * was fired), whole seconds.
   */
  readonly nominalFireTime: string;
  /** "schedule" or "manual". */
  readonly origin: string;
  /**
   * The fire's current verdict: "started", "refused", "target_missing",
   * "skipped", then terminal "completed", "failed", or "timed_out".
   */
  readonly outcome: string;
  /** The refusing gate's or terminal verdict's copy verbatim; empty for healthy outcomes. */
  readonly reason: string;
  /** The created run, empty when none was created. */
  readonly runId: string;
  /** Who fired it (the caller of fire); absent for a schedule's own fire. */
  readonly firedBy?: ApiResourceAuditActor;
  /** When the fire's row was first written ("" lets the driver stamp now). */
  readonly recordedAt: string;
  /**
   * When the terminal outcome landed; empty while the run is in flight (or
   * forever, for fires that created no run — those are terminal at insert
   * and carry their insert time here).
   */
  readonly completedAt: string;
}

/** A fire's place in the ledger's newest-first order: its nominal time, then its id. */
export interface RoutineFireCursor {
  readonly nominalFireTime: string;
  readonly fireId: string;
}

/**
 * Searchable fields extracted from a resource for the search index.
 * Extraction is per-domain (each domain registers its extractor); the
 * store only persists what it is handed.
 */
export interface SearchIndexEntry {
  /** Display name (metadata.name) — every driver weights it highest for relevance. */
  readonly name: string;
  /** Description; source field varies by resource type. */
  readonly description: string;
  /** Space-separated tags (metadata.tags) — the index carries one tags string. */
  readonly tags: string;
  /** Owning org (metadata.org) — org-scoped filtering. */
  readonly org: string;
  /**
   * Visibility enum NAME (e.g. "visibility_org"), carried for display;
   * scope filtering is by org and by the authorized-id map, never by
   * this column.
   */
  readonly visibility: string;
  /** Unix seconds creation time — sorting in list mode (no query). */
  readonly createdAt: number;
}

/**
 * Parameters for one search-index read, stated engine-neutrally (each
 * driver renders its own engine's query syntax; the SQL lives in the
 * driver, the search service composes criteria). The caller
 * guarantees `kinds` is non-empty — the empty effective-kind set
 * short-circuits ABOVE the store (stigmer/stigmer#440), never as an
 * `IN ()` syntax accident here.
 */
export interface SearchIndexQuery {
  /** Kind NAME strings (the search_index.kind column values). */
  readonly kinds: readonly string[];
  /**
   * The user's whitespace-tokenized query terms (search mode), or
   * undefined for list mode (created_at ordering, score pinned 1.0).
   * Declared semantics every driver implements: each term matches as a
   * token (engine tokenization/stemming is driver-relative); a SINGLE
   * term is a prefix match; multiple terms compose with AND. Rendering
   * the engine's syntax — including sanitizing hostile term content — is
   * the driver's job (sqlite: `sqlite/fts5.ts`).
   */
  readonly terms: readonly string[] | undefined;
  /** Org scope; "" = no org filter. */
  readonly orgFilter: string;
  /**
   * Optional per-kind authorized-id allowlist (kind NAME → ids) — the
   * multi-tenant list-read scoping arm: a listed kind
   * matches only rows whose resource_id is in its set, and an EMPTY set
   * matches nothing for that kind (each driver renders it without ever
   * emitting an `IN ()` accident); kinds absent from the map are
   * unrestricted. Undefined = no scoping — byte-identical to the
   * pre-seam query. The filter must apply to BOTH statements (counts and
   * page), exactly like the org/visibility scope fragments.
   */
  readonly authorizedIdsByKind?:
    | ReadonlyMap<string, ReadonlySet<string>>
    | undefined;
  readonly limit: number;
  readonly offset: number;
}

/** One page row of a search-index read, in result order. */
export interface SearchIndexHit {
  /** Kind NAME string as stored (parsed back to the enum by the caller). */
  readonly kind: string;
  readonly resourceId: string;
  /**
   * Wire-ready relevance: 0–1, higher = better, exactly 1.0 in list
   * mode. Each driver normalizes from its own engine's ranking; absolute
   * values and cross-driver ordering are NOT contract — only
   * deterministic ordering WITHIN a driver is.
   */
  readonly score: number;
}

/** A search-index read: full counts plus the requested page. */
export interface SearchIndexQueryResult {
  /** Total matches per kind NAME (GROUP BY kind — zero-count kinds absent). */
  readonly countsByKind: Record<string, number>;
  /** Sum of countsByKind values. */
  readonly totalCount: number;
  /** The requested page, empty when totalCount is 0 (count short-circuit). */
  readonly hits: readonly SearchIndexHit[];
}

// =============================================================================
// Bootstrap state
// =============================================================================

/**
 * Key-value state for one-shot boot work that must run once per database.
 * Three writers today: the membership rules' server-organization pass
 * (`grant/constants.ts` SERVER_ORGANIZATION_ROLES_KEY), the boot step
 * that makes a
 * one-organization server's organization (`domain/organization/limit.ts`
 * SINGLE_ORG_KEY), and the signing key of the receipts the Temporal worker
 * lane hands sandboxed runners in place of Temporal's task tokens
 * (`transport/temporal-worker-door/receipt-key.ts`), the one writer that
 * claims rather than sets: every replica must sign with the same key, so
 * the first to write it wins and the rest read the winner. A key nothing
 * reads is kept as written.
 */
export interface BootstrapStateStore {
  /** Returns "" (not an error) when the key does not exist. */
  get(key: string): Promise<string>;
  set(key: string, value: string): Promise<void>;
  /**
   * Writes `value` under `key` only when the key does not exist, and returns
   * the value the key holds afterwards: `value` when this call wrote it,
   * the earlier writer's otherwise. First writer wins across concurrent
   * callers and replicas sharing the database. "" only when the key was
   * deleted between the write and the read.
   */
  claim(key: string, value: string): Promise<string>;
  getAll(): Promise<Map<string, string>>;
  /** No error if the key does not exist. */
  delete(key: string): Promise<void>;
  /** Removes all entries (testing / forced re-bootstrap). */
  clear(): Promise<void>;
}

// =============================================================================
// Resource names (the names a resource answers to)
// =============================================================================

/** Whether a name is what its resource is called now, or what it was called before a rename. */
export type ResourceNameState = "current" | "previous";

/** Where a name is unique: a kind, and the organization it is unique in ("" across the server). */
export interface ResourceNameKey {
  /** The kind's enum name, as the `resources` table's `kind` column holds it ("organization"). */
  readonly kind: string;
  /** The owning organization's id, or "" for a name unique across the server (an organization's own). */
  readonly org: string;
  readonly name: string;
}

/** A resource that may hold names: its kind's enum name, its scope, and its id. */
export interface ResourceNameHolder {
  readonly kind: string;
  readonly org: string;
  readonly id: string;
}

/**
 * One name a resource answers to. A resource has one `current` name, its
 * slug, and any `previous` names its renames left, each held until
 * `expiresAt` so the old name keeps resolving to it and nobody else can
 * take it meanwhile.
 */
export interface ResourceNameEntry extends ResourceNameKey {
  /** The resource the name resolves to. */
  readonly id: string;
  readonly state: ResourceNameState;
  /** RFC-3339 time the name was taken, or, for a previous name, the rename that left it. */
  readonly claimedAt: string;
  /** RFC-3339 time a previous name stops resolving and is free; "" for a current name and for one held for good. */
  readonly expiresAt: string;
}

/** A claim's outcome: won with its entry, or lost to the entry that holds the name. */
export type ResourceNameClaim =
  | { readonly claimed: true; readonly entry: ResourceNameEntry }
  | { readonly claimed: false; readonly entry: ResourceNameEntry };

/**
 * What a won rename changed beside taking `to`, each name as it stood
 * before, so `revertRename` can leave the table as if the rename never ran
 * (#2764). A won rename's outcome is one, and its caller passes it back as
 * it stands.
 */
export interface ResourceNameUndo {
  /** `to`, when it was one of the resource's own previous names, as it stood before the rename took it back. */
  readonly takenBack?: ResourceNameEntry;
  /**
   * Every name the rename moved from current to previous, as it stood
   * before (`current`, its own `claimedAt`): `from`, or the name an
   * overlapping rename made current first. Empty when `to` was the only
   * current name; required, so no outcome reverts less than it changed.
   */
  readonly demoted: ReadonlyArray<ResourceNameEntry>;
}

/** A rename's outcome, as a claim's; a won one carries what it changed (`ResourceNameUndo`). */
export type ResourceNameRenamed =
  | ({ readonly claimed: true; readonly entry: ResourceNameEntry } & ResourceNameUndo)
  | { readonly claimed: false; readonly entry: ResourceNameEntry };

/** One rename: `id`'s current name `from` becomes `to`. */
export interface ResourceNameRename {
  readonly kind: string;
  readonly org: string;
  readonly id: string;
  readonly from: string;
  readonly to: string;
  /**
   * When the names this rename demotes stop resolving once it commits
   * (`commitRename`); "" holds them for good.
   */
  readonly fromExpiresAt: string;
  /** RFC-3339 now, the instant expiry is judged against. */
  readonly now: string;
}

/**
 * The names resources answer to, and which resource each resolves to.
 * Every kind a person names writes it (pipeline/steps/names.ts
 * NAMED_KINDS): a resource is filed under its minted id and its slug is a
 * name here, unique per kind and organization, an organization's across
 * the server. A few name spaces that are no kind write it too (a My
 * vault's person, a shared vault's or a child organization's external id,
 * a login app's address).
 *
 * The table, not the resource row, decides "taken". A claim is a create's
 * uniqueness guarantee, which the row cannot give: `saveResource` upserts,
 * so two creates that both read "absent" would otherwise both write, the
 * second over the first.
 *
 * Expiry is lazy: an expired previous name is ignored by `resolve` and
 * removed by the write that takes it, so nothing sweeps. Every time is
 * passed in as an RFC-3339 string, so a caller (and a test) decides "now".
 *
 * A rename is two steps, because the store has no transaction across this
 * table and the rows (pipeline/steps/rename.ts says why): `rename` moves
 * the names, then the caller writes its row. Every won rename then ends in
 * exactly one of `commitRename`, after its row write lands, or
 * `revertRename`, after it fails. Until then the names it demoted are held
 * provisionally (resource-names.ts `provisionalHoldOf`), so none of them,
 * its old name included, can be taken by another resource while the row
 * still names it (#2926); a rename whose process died between the steps
 * lets them go after `UNCOMMITTED_RENAME_HOLD_MS`.
 */
export interface ResourceNameStore {
  /** The name's live entry at `now` (current, or previous and unexpired), or undefined when nothing holds it. */
  resolve(key: ResourceNameKey, now: string): Promise<ResourceNameEntry | undefined>;
  /** The current name `id` holds in the kind and scope, or undefined when it holds none. */
  current(kind: string, org: string, id: string): Promise<ResourceNameEntry | undefined>;
  /**
   * The current names of many holders in one read, for a response that
   * names every resource its references hold (the reference fill,
   * pipeline/interceptors/resource-references.ts). A holder that holds no
   * current name is absent from the answer; the order is unspecified.
   */
  currentMany(holders: ReadonlyArray<ResourceNameHolder>): Promise<ReadonlyArray<ResourceNameEntry>>;
  /**
   * Takes the name as `id`'s current name when nothing holds it at `now`,
   * atomically: of concurrent claims, exactly one wins, and an expired
   * previous name is removed in the same write. A loser receives the entry
   * that holds the name.
   */
  claim(key: ResourceNameKey, id: string, now: string): Promise<ResourceNameClaim>;
  /**
   * Moves `id`'s current name from `from` to `to` in one transaction: `to`
   * becomes current (taken fresh, or taken back when it is one of `id`'s
   * own previous names) and every other current name of `id`, `from`
   * included, becomes previous, so `id` is left with exactly one current
   * name however renames interleave. Each demoted name is stamped with the
   * provisional hold (`provisionalHoldOf`): `fromExpiresAt` itself when that
   * is "" or at least `UNCOMMITTED_RENAME_HOLD_MS` away, otherwise that
   * long, until `commitRename` applies `fromExpiresAt` or `revertRename`
   * restores it. Lost, with nothing changed, when another resource holds
   * `to`. A won outcome lists what it changed (`ResourceNameUndo`),
   * reported by the write that changed it.
   */
  rename(rename: ResourceNameRename): Promise<ResourceNameRenamed>;
  /**
   * Ends a rename whose resource write landed, with the rename's won
   * outcome as `undo`: each `undo.demoted` name whose row is still as this
   * rename left it (`id`'s, previous, stamped `now` and the provisional
   * hold) takes the caller's own `fromExpiresAt`, so an old name the caller
   * frees at once is free from here. A name a later rename took back or
   * restamped is left as it is, as `revertRename` leaves it. One at a time
   * with the resource's renames; idempotent. It changes nothing when the
   * provisional hold is `fromExpiresAt`, nor after `revertRename` restored
   * the names, which are then current again.
   */
  commitRename(rename: ResourceNameRename, undo: ResourceNameUndo): Promise<void>;
  /**
   * Undoes a rename whose resource write failed, with the rename's won
   * outcome as `undo`, so the table is left as if the rename never ran
   * (#2764). In one transaction:
   *
   * 1. `to` is let go, or, when the rename took it back, restored as
   *    `undo.takenBack` stood.
   * 2. When `id` then holds no current name, each `undo.demoted` name whose
   *    row is still as this rename left it (`id`'s, previous, stamped
   *    `now` and the provisional hold) gets its earlier state back. A name
   *    a later rename restamped, or another resource took since, is left as
   *    it is.
   * 3. When `id` still holds no current name, `from` is made current, the
   *    last resort that keeps a live resource named.
   *
   * A name another rename made current since stays current: steps 2 and 3
   * run only when `id` holds none. Idempotent. Between the rename and its
   * undo the names it demoted are provisionally held, so no other resource
   * takes one before it is restored (#2926).
   */
  revertRename(rename: ResourceNameRename, undo: ResourceNameUndo): Promise<void>;
  /**
   * Lets go of every name `id` holds in the kind and scope (its delete, or a
   * create whose row never landed). Idempotent.
   */
  release(kind: string, org: string, id: string): Promise<void>;
  /** Lets go of one name while `id` holds it (a resource that holds several and drops one). Idempotent. */
  releaseName(key: ResourceNameKey, id: string): Promise<void>;
}

// =============================================================================
// Organization deletions (the organizations being deleted)
// =============================================================================

/**
 * Where an organization's delete stands. `pending`: its delete request
 * has marked it and is still running its refusals and its revocations;
 * `accepted`: the request answered, and the purge owns it until the
 * row is gone.
 */
export type OrganizationDeletionPhase = "pending" | "accepted";

/** One organization being deleted, as its row in the deletion table holds it. */
export interface OrganizationDeletion {
  readonly org: string;
  readonly phase: OrganizationDeletionPhase;
  /** RFC-3339 time the delete marked it. */
  readonly markedAt: string;
  /** RFC-3339 time the delete was accepted; "" while pending. */
  readonly acceptedAt: string;
  /** RFC-3339 time a purge last reported progress; "" before one took it. */
  readonly heartbeatAt: string;
  /** The purge stage last reported; "" before one took it. */
  readonly stage: string;
  /** The last fault's fixed copy; "" when the last pass succeeded. */
  readonly lastError: string;
}

/**
 * The organizations being deleted, one row each, kept apart from the
 * organization's own row on purpose: request-path writes to a resource
 * row are upserts of what the chain loaded, so a deleting state written
 * into the organization's row would be erased by any update that loaded
 * it first. Nothing but the delete and the purge writes this table, and
 * every transition is one conditional statement, so of two racing
 * writers exactly one wins.
 *
 * The whole table is the set of organizations that answer "not found".
 * A row goes when the purge has removed everything else, last.
 */
export interface OrganizationDeletionStore {
  /** Marks `org` pending; false, with nothing changed, when a row for it exists. */
  mark(org: string, now: string): Promise<boolean>;
  /** Moves `org` from pending to accepted; false when it is not pending. */
  accept(org: string, now: string): Promise<boolean>;
  /** Removes `org`'s row while it is pending (a refused or failed delete); false when it is not pending. */
  unmark(org: string): Promise<boolean>;
  /** Whether `org` has a row, in either phase: one primary-key read. */
  isDeleting(org: string): Promise<boolean>;
  /** `org`'s row, or undefined. */
  get(org: string): Promise<OrganizationDeletion | undefined>;
  /** Every organization being deleted, in either phase, ordered by org. */
  list(): Promise<OrganizationDeletion[]>;
  /** Records a purge's progress on an accepted row: the stage and the time; clears the last error. No-op on any other row. */
  heartbeat(org: string, stage: string, now: string): Promise<void>;
  /** Records a purge fault's fixed copy on an accepted row, with the time. No-op on any other row. */
  recordError(org: string, stage: string, message: string, now: string): Promise<void>;
  /** Removes `org`'s row whatever its phase: the purge's last write. Idempotent. */
  release(org: string): Promise<void>;
}

// =============================================================================
// MCP OAuth pending sign-in states (sign-ins themselves live in vault
// connections)
// =============================================================================

/**
 * How long a pending OAuth state survives between a sign-in's start and
 * its completion (10 minutes).
 */
export const PENDING_OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

/**
 * Ephemeral state between a sign-in's start and its completion
 * (domain/vault/sign-in/start.ts and complete.ts). codeVerifier and
 * clientSecret rest SEALED (enc:v1:): the sign-in seals and unseals at its
 * seams (oss#394); the store persists whatever bytes it is handed,
 * byte-faithfully.
 */
export interface PendingOAuthState {
  /** Random; lookup key + CSRF protection. */
  readonly state: string;
  /** PKCE verifier, needed for token exchange; sealed at rest. */
  readonly codeVerifier: string;
  readonly clientId: string;
  /** Empty for a public client; sealed at rest when non-empty. */
  readonly clientSecret: string;
  readonly tokenEndpoint: string;
  /** The signer: the caller who started the sign-in; "" for a Connect link's, which has none. */
  readonly identityAccountId: string;
  /** "mcp_oauth" (the address's own login server) or "vendor_oauth" (a login app). */
  readonly authMethod: string;
  /** RFC 8414 string for a login app's secret; empty for a public client. */
  readonly tokenAuthMethod: string;
  readonly redirectUri: string;
  /** The organization the vault the sign-in saves into belongs to. */
  readonly org: string;
  /**
   * The vault the sign-in saves into, by id; "" saves into the signer's My
   * vault in `org`. Recorded at start, re-authorized at completion.
   */
  readonly vaultId: string;
  /** The normalized address the login is saved at (domain/vault/address.ts). */
  readonly address: string;
  /** The login app used ("org:<id>", "stigmer:<key>"), "" for a public client of the address's own login server. */
  readonly loginApp: string;
  /** The `resource` sent to the login server (RFC 8707), sent again at the exchange; "" through a login app. */
  readonly resource: string;
  /** The login server a cached registered client belongs to, so a client it has forgotten is dropped; "" when none was used. */
  readonly clientRegistration: string;
  /** The SHA-256 of the Connect link that started the sign-in; "" for a person's. */
  readonly connectLink: string;
  /** Who the sign-in is with, for the saved login's description. */
  readonly providerName: string;
  /** The login app's account endpoint, read once with the new token; "" for none. */
  readonly userinfoUrl: string;
  /** Unix seconds; 0 lets the driver stamp now. */
  readonly createdAt: number;
}

/**
 * What the login page answered a pending sign-in, as the callback page
 * handed it back (`VaultCommandController.handBackSignIn`): the code, sealed
 * at rest like the row's other secrets, or the refusal in the login page's
 * own words.
 */
export type PendingSignInAnswer =
  | { readonly kind: "code"; readonly code: string }
  | { readonly kind: "refused"; readonly reason: string };

/** A pending sign-in as read back: the row its start saved, and the login page's answer once one was handed back. */
export interface StoredPendingOAuthState extends PendingOAuthState {
  /** Undefined until the callback page hands the answer back. */
  readonly answer: PendingSignInAnswer | undefined;
}

/**
 * One OAuth client Stigmer registered with a login server (RFC 7591), kept
 * so every later sign-in reuses it: keyed by the login server and the
 * redirect URI it was registered with. Only public clients are registered,
 * so nothing secret is kept, and one row serves every organization.
 */
export interface OAuthClientRegistrationStore {
  /** The client registered with `loginServer` for `redirectUri`, or undefined. */
  find(loginServer: string, redirectUri: string): Promise<string | undefined>;
  /**
   * Keeps `clientId` when nothing is kept for the pair yet, and answers the
   * client kept: of two registrations racing, the first kept wins and the
   * other is never used.
   */
  save(loginServer: string, redirectUri: string, clientId: string, now: string): Promise<string>;
  /** Drops the pair's client while it is still `clientId` (one the login server has forgotten). Idempotent. */
  forget(loginServer: string, redirectUri: string, clientId: string): Promise<void>;
  /** The login servers Stigmer keeps `clientId` with; empty when none. */
  loginServersHolding(clientId: string): Promise<readonly string[]>;
}

/** A Connect link as stored: its secret only as a SHA-256. Times are Unix seconds. */
export interface ConnectLinkRecord {
  /** base64url SHA-256 of the link's secret: the key. */
  readonly tokenHash: string;
  readonly org: string;
  readonly vaultId: string;
  /** The normalized address the link signs in to. */
  readonly address: string;
  readonly returnUrl: string;
  /** The identity account that made the link, recorded as the saver of the login. */
  readonly createdBy: string;
  /** The maker's caller class, so the maker's standing is re-checked as the caller that made the link. */
  readonly createdByClass: string;
  /** The organization the maker's credential was bound to; empty when it named none. */
  readonly createdByBoundOrg: string;
  readonly createdAt: number;
  readonly expiresAt: number;
  /** When the link was spent; 0 while unused. */
  readonly usedAt: number;
}

export interface ConnectLinkStore {
  create(link: ConnectLinkRecord): Promise<void>;
  /** The link when it exists, is unused and expires after `now`; undefined otherwise. */
  findUsable(tokenHash: string, now: number): Promise<ConnectLinkRecord | undefined>;
  /** Marks a usable link used at `now`, atomically: true for the one call that spent it. */
  spend(tokenHash: string, now: number): Promise<boolean>;
  /** Makes a link spent at `usedAt` usable again (its sign-in failed after spending it). */
  restore(tokenHash: string, usedAt: number): Promise<void>;
  /** Removes the links that expired before `now`; returns the count. */
  deleteExpired(now: number): Promise<number>;
  /** Removes every link to a vault (its delete); returns the count. */
  deleteByVault(vaultId: string): Promise<number>;
  /** Removes every link of an organization (its purge); returns the count. */
  deleteByOrg(org: string): Promise<number>;
}

/**
 * A tools listing in flight, as stored: the binding of the runner credential
 * the listing mints, never a value. Times are Unix seconds.
 */
/** Whose MCP server a tools listing lists: the saved resource it is part of, by id. */
export type ConnectAttemptHolder =
  | { readonly kind: "plugin"; readonly pluginId: string }
  | { readonly kind: "agent"; readonly agentId: string };

export interface ConnectAttemptRecord {
  /** The listing's execution id: the id its runner credential is bound to. */
  readonly id: string;
  readonly org: string;
  /** The identity account that asked: whom its runner credential acts as. */
  readonly createdBy: string;
  /** The listing person whose My vault it reads; "" for a caller who is no first-party person. */
  readonly person: string;
  /** The resource whose server is listed: a plugin, or an agent that writes the server itself. */
  readonly holder: ConnectAttemptHolder;
  /** The server's name in its holder. */
  readonly server: string;
  readonly createdAt: number;
  readonly expiresAt: number;
}

export interface ConnectAttemptStore {
  create(attempt: ConnectAttemptRecord): Promise<void>;
  /** The attempt when it exists and expires after `now`; undefined otherwise. */
  findLive(id: string, now: number): Promise<ConnectAttemptRecord | undefined>;
  /** Removes an attempt (its connect settled). Idempotent. */
  delete(id: string): Promise<void>;
  /** Removes the attempts that expired before `now`; returns the count. */
  deleteExpired(now: number): Promise<number>;
  /** Removes every attempt of an organization (its purge); returns the count. */
  deleteByOrg(org: string): Promise<number>;
}

export interface PendingOAuthStateStore {
  save(state: PendingOAuthState): Promise<void>;
  /**
   * Reads a state by its state parameter, leaving it in place: undefined
   * when no state exists or it has expired. The read a completion checks
   * its caller against before anything spends the state.
   */
  find(stateParam: string): Promise<StoredPendingOAuthState | undefined>;
  /**
   * Records the login page's answer on a live state that has none yet, in
   * one conditional write: true for the one call that recorded it; false
   * when the state is unknown, expired or already answered.
   */
  recordAnswer(stateParam: string, answer: PendingSignInAnswer): Promise<boolean>;
  /**
   * Atomically retrieves and deletes a state by its state parameter.
   * Returns undefined when no state exists OR it has expired (an expired
   * row is deleted on the way out).
   */
  getAndDelete(stateParam: string): Promise<StoredPendingOAuthState | undefined>;
  /** Removes all expired states; returns the count removed. */
  cleanupExpired(): Promise<number>;
  /** Removes every state begun in an organization (its purge); returns the count. */
  deleteByOrg(org: string): Promise<number>;
  /** Removes every state a Connect link began (a new start replaces them); returns the count. */
  deleteByConnectLink(tokenHash: string): Promise<number>;
}

/**
 * One live row as stored — the id plus the EXACT marshaled bytes, for the
 * maintenance surface: a sweep reads pages of
 * these, transforms, and swaps back with replaceResourceDataIfUnchanged
 * guarding on the same bytes.
 */
export interface RawResourceDocument {
  readonly id: string;
  readonly data: Uint8Array;
}

/**
 * A live row read for a write that will swap on it: the decoded resource
 * and the EXACT stored bytes, which swapResource compares the row with
 * when it writes (the guarded write, pipeline/guarded-write.ts).
 */
export interface ResourceReadForWrite<Desc extends DescMessage> {
  readonly resource: MessageShape<Desc>;
  readonly bytes: Uint8Array;
}

/**
 * What a driver opens with beyond its connection. `listIndexes` is the
 * composition root's one list of list-index declarations
 * (boot/list-indexes.ts); a store opened without it keeps no list index
 * and refuses every `queryResources`. `sessionEventGates` is how each
 * session event's gates are derived (session-events.ts, "Gates"); a store
 * opened without it derives none.
 */
export interface StoreOpenOptions {
  readonly listIndexes?: ReadonlyArray<ListIndexDeclaration>;
  readonly sessionEventGates?: SessionEventGateDeclaration;
}

// =============================================================================
// The store contract
// =============================================================================

/**
 * Contract for resource persistence. Two distinct areas: live resources
 * (saveResource/getResource/…) and immutable audit snapshots
 * (saveAudit/getAuditByHash/…). "Cascade" cleanup of audit records is
 * EXPLICIT via deleteAuditByResourceId: no foreign key exists on
 * resource_audit.
 */
export interface Store {
  // ---------------------------------------------------------------------------
  // Resource operations (live/current state)
  // ---------------------------------------------------------------------------

  /** Upserts a resource (INSERT OR REPLACE on (kind, id)). */
  saveResource<Desc extends DescMessage>(
    kind: ApiResourceKind,
    id: string,
    schema: Desc,
    msg: MessageShape<Desc>,
  ): Promise<void>;

  /**
   * Stores a NEW resource: true when the row was written, false when the id
   * is already held, in which case nothing is written. The store's key
   * decides, so of two concurrent inserts of one id exactly one answers
   * true. With a `change` (grant rows only; permission-history.ts) the
   * written row's permission-history entry commits in the same transaction,
   * and a refused insert records nothing.
   */
  insertResource<Desc extends DescMessage>(
    kind: ApiResourceKind,
    id: string,
    schema: Desc,
    msg: MessageShape<Desc>,
    change?: PermissionChange,
  ): Promise<boolean>;

  /** Retrieves a resource; throws ResourceNotFoundError if absent. */
  getResource<Desc extends DescMessage>(
    kind: ApiResourceKind,
    id: string,
    schema: Desc,
  ): Promise<MessageShape<Desc>>;

  /**
   * A row read for a write that builds on it across awaited steps: the
   * resource and its exact stored bytes, for swapResource to guard on.
   * Throws ResourceNotFoundError if absent.
   */
  readResourceForWrite<Desc extends DescMessage>(
    kind: ApiResourceKind,
    id: string,
    schema: Desc,
  ): Promise<ResourceReadForWrite<Desc>>;

  /**
   * The guarded write: stores `resource` ONLY when the row's bytes still
   * equal `expectedBytes`, the bytes readResourceForWrite answered. One
   * statement over replaceResourceDataIfUnchanged, so the list-index facts
   * ride it. False when the row changed or was deleted since the read: the
   * caller reads again and re-applies its change; it never upserts.
   */
  swapResource<Desc extends DescMessage>(
    kind: ApiResourceKind,
    id: string,
    schema: Desc,
    expectedBytes: Uint8Array,
    resource: MessageShape<Desc>,
  ): Promise<boolean>;

  /**
   * Atomic read-modify-write: reads the resource, applies `modify` (which
   * mutates the message in place), persists the result — all inside a
   * write transaction (BEGIN IMMEDIATE) so concurrent updates never
   * overwrite each other (load-then-save stays banned in status paths
   * carrying append-only event streams).
   *
   * `modify` MUST be synchronous: the sqlite driver holds an open write
   * transaction on the sole connection while it runs, and an `await` in
   * the middle would let interleaved statements from other requests join
   * that transaction. Throwing from `modify` skips the write and
   * propagates the error. Throws ResourceNotFoundError if absent.
   * Returns the persisted message.
   */
  updateResource<Desc extends DescMessage>(
    kind: ApiResourceKind,
    id: string,
    schema: Desc,
    modify: (msg: MessageShape<Desc>) => void,
  ): Promise<MessageShape<Desc>>;

  /**
   * All resources of a kind as marshaled protobuf bytes; empty array (not
   * undefined) when none exist. Live resources only, never audit records.
   */
  listResources(kind: ApiResourceKind): Promise<Uint8Array[]>;

  /**
   * The rows of a list-indexed kind that match the query, newest first on
   * (creation instant, id) compared as bytes, strictly after
   * `query.after`, at most `query.limit` of them (list-index.ts states the
   * order and the predicates). Fewer than `limit` rows means there are no
   * more.
   *
   * EXACT whoever wrote the rows: a row whose index facts are proven
   * current is answered through the index; every other row of the kind —
   * one written by a binary that does not know the index, or under
   * another revision of the declaration — is evaluated from its bytes with
   * the declaration, and repaired by a compare-and-set on those bytes so a
   * newer write is never overwritten. A row whose bytes cannot be decoded
   * is skipped, as the list lanes skip one: the first read that finds it
   * marks it proven factless (list-index.ts) and logs it once, and no list
   * reads it again until it is rewritten, its declaration's revision
   * changes, or the store opens again; a caller that must account for
   * every row of the kind, such as a deletion that must not leave a
   * person's data behind, reads queryResourcesForSweep.
   *
   * Throws when `declaration` is not the one this store was opened with,
   * or on a limit that is not a positive integer.
   */
  queryResources<K extends string>(
    declaration: ListIndexDeclaration<K>,
    query: ListIndexQuery<K>,
  ): Promise<ListIndexRow[]>;

  /**
   * queryResources' read for a sweep: the same rows, plus the ids of every
   * row of the declared kind whose bytes do not decode (stigmer/stigmer#2774).
   * Such a row has no facts, so it cannot be matched against the query:
   * `undecodable` is kind-wide, whatever the query's predicates, cursor or
   * limit, and the caller decides which of those ids it answers for: the
   * rows marked as not decoding and any still unproven that do not.
   * Throws as queryResources does.
   */
  queryResourcesForSweep<K extends string>(
    declaration: ListIndexDeclaration<K>,
    query: ListIndexQuery<K>,
  ): Promise<ListIndexSweep>;

  /**
   * Removes a resource; NO error if it does not exist. Answers whether a row
   * was removed. With a `change` (grant rows only;
   * permission-history.ts) the removal and the removed row's
   * permission-history entry commit in one transaction, and removing
   * nothing records nothing.
   */
  deleteResource(
    kind: ApiResourceKind,
    id: string,
    change?: PermissionChange,
  ): Promise<boolean>;

  /**
   * One organization's permission-history entries (permission-history.ts):
   * newest first below `page.before`, or oldest first above `page.after`,
   * at most `page.limit`. An organization with no entries, or none past
   * the bound, answers an empty array.
   */
  listPermissionHistory(
    org: string,
    page: PermissionHistoryPage,
  ): Promise<PermissionHistoryRecord[]>;

  /**
   * Retention's one removal (permission-history.ts): deletes at most
   * `limit` permission-history entries recorded before `before`, across
   * organizations, oldest first by time, then organization, then number,
   * and answers how many it removed. The heads are never touched, so an
   * organization's next entry continues its numbering. Rejects a limit
   * that is not a positive integer.
   */
  prunePermissionHistory(before: Date, limit: number): Promise<number>;

  /**
   * The last number an organization's permission history handed out, read
   * from its head (permission-history.ts): 0 when it has recorded none.
   * Retention never lowers it, so when every entry has been removed it
   * still says where the numbering stands.
   */
  permissionHistoryHead(org: string): Promise<bigint>;

  /**
   * The one door for a write that must commit with session events
   * (session-events.ts states the contract): under the session's lock, the
   * committed row (undefined when absent) and the count of the session's
   * OTHER rows holding `scope.workingKey` are handed to the synchronous
   * `write`, and the row it returns (or its removal, with the row's own
   * events except the kept types) commits in one transaction with the
   * events it returns, numbered and stamped. Throwing from `write` writes
   * nothing. The kind must be list-indexed with both scope keys; a row in
   * no session may write no events.
   */
  writeResourceAppendingEvents<Desc extends DescMessage>(
    kind: ApiResourceKind,
    id: string,
    schema: Desc,
    write: ResourceEventWriter<Desc>,
    scope: SessionEventScope,
  ): Promise<ResourceEventWriteResult<Desc>>;

  /**
   * The door for a session's queue (session-events.ts, "The queue"): under
   * the session's lock, the session's working, waiting and paused rows of
   * `scope.kind`, its queue and its newest state event are handed to the
   * synchronous `write`, and the message it queues, the messages it drops
   * and the events it appends commit in one transaction. Throwing from
   * `write` writes nothing. The session's organization is `org`.
   */
  writeSessionQueue(
    sessionId: string,
    org: string,
    scope: SessionQueueScope,
    write: SessionQueueWriter,
  ): Promise<SessionQueueWriteResult>;

  /**
   * Finds a single resource whose field at `fieldPath` (dot notation, e.g.
   * "spec.executionId"; camelCase parts fall back to snake_case) equals
   * `value`. Full-scan + proto reflection — indexability is
   * guaranteed at the interface, physical indexing is each driver's
   * concern. Throws ResourceNotFoundError if none match.
   */
  findByField<Desc extends DescMessage>(
    kind: ApiResourceKind,
    fieldPath: string,
    value: string,
    schema: Desc,
  ): Promise<MessageShape<Desc>>;

  /**
   * All resources whose field at `fieldPath` (the `findByField` notation)
   * equals `value`, as their stored bytes; empty when none match. The scan
   * has no ordering, so a caller that needs one row owns what two mean
   * (the `findAllByLabel` rule, stigmer/stigmer#356). `schema` is the
   * concrete type the driver decodes each row with to compare the field.
   */
  findAllByField<Desc extends DescMessage>(
    kind: ApiResourceKind,
    fieldPath: string,
    value: string,
    schema: Desc,
  ): Promise<Uint8Array[]>;

  /**
   * All resources whose metadata.labels[labelKey] === labelValue, as
   * marshaled bytes. There is deliberately no single-result variant: the
   * scan has no ordering, so "first match" is row-insertion-order
   * nondeterminism in disguise (stigmer/stigmer#356). Callers that need
   * one winner own an explicit, documented tie-break over the full set.
   */
  findAllByLabel<Desc extends DescMessage>(
    kind: ApiResourceKind,
    labelKey: string,
    labelValue: string,
    schema: Desc,
  ): Promise<Uint8Array[]>;

  // ---------------------------------------------------------------------------
  // The maintenance surface — the
  // secret-convergence sweep's storage contract, mirroring the cloud
  // repository primitives (AbstractPostgresApiResourceRepository.
  // findRawOrderedAfter / replaceDataIfUnchanged). Blessed exports:
  // maintenance flows visit every row and persist only when nothing
  // interleaved — never through the RPC surfaces (update handlers
  // re-trigger side effects, and the ***REDACTED*** round-trip copies
  // stored ciphertext back, making upgrades impossible through that
  // door) and never through extension SQL against this schema.
  // ---------------------------------------------------------------------------

  /**
   * One keyset page of a kind as raw documents — id plus the exact stored
   * bytes, which is what replaceResourceDataIfUnchanged guards on. Keyset
   * pagination on the id is stable under concurrent writes, where
   * LIMIT/OFFSET paging is not.
   * Pass "" to start from the first row (ids are non-empty text, so every
   * id sorts above it), then the last id of each page. Throws on a
   * non-positive limit.
   */
  findResourcesRawOrderedAfter(
    kind: ApiResourceKind,
    afterIdExclusive: string,
    limit: number,
  ): Promise<RawResourceDocument[]>;

  /**
   * Whole-document compare-and-swap: replaces the stored bytes ONLY when
   * they still equal `expectedData` — the exact bytes the row was read
   * with (BYTEA equality is exact by construction, no canonicalization
   * games).
   *
   * @returns true when the swap applied; false when the row changed OR
   *   was deleted since the read (a lost swap, never an upsert) — the
   *   caller retries from a fresh read or lets the next scheduled pass
   *   pick the row up. Concurrent request-path writers always win.
   */
  replaceResourceDataIfUnchanged(
    kind: ApiResourceKind,
    id: string,
    expectedData: Uint8Array,
    newData: Uint8Array,
  ): Promise<boolean>;

  /** Removes all resources of a kind; returns the count deleted. */
  deleteResourcesByKind(kind: ApiResourceKind): Promise<number>;

  // ---------------------------------------------------------------------------
  // Audit operations (version history)
  // ---------------------------------------------------------------------------

  /** Archives an immutable snapshot; every call creates a new record. */
  saveAudit<Desc extends DescMessage>(
    kind: ApiResourceKind,
    resourceId: string,
    schema: Desc,
    msg: MessageShape<Desc>,
    versionHash: string,
    tag: string,
  ): Promise<void>;

  /** Snapshot by exact hash; throws AuditNotFoundError if absent. */
  getAuditByHash<Desc extends DescMessage>(
    kind: ApiResourceKind,
    resourceId: string,
    versionHash: string,
    schema: Desc,
  ): Promise<MessageShape<Desc>>;

  /** Most recent snapshot holding the tag; throws AuditNotFoundError if absent. */
  getAuditByTag<Desc extends DescMessage>(
    kind: ApiResourceKind,
    resourceId: string,
    tag: string,
    schema: Desc,
  ): Promise<MessageShape<Desc>>;

  /** All snapshots, newest first; empty array when none exist. */
  listAuditHistory(
    kind: ApiResourceKind,
    resourceId: string,
  ): Promise<Uint8Array[]>;

  /** Removes all audit records for a resource; returns the count. */
  deleteAuditByResourceId(
    kind: ApiResourceKind,
    resourceId: string,
  ): Promise<number>;

  /** Count of audit records; 0 (not an error) when none exist. */
  countAuditEntries(kind: ApiResourceKind, resourceId: string): Promise<number>;

  /**
   * Version hash of the most recent audit record (archived_at DESC, id
   * DESC tiebreak); throws AuditNotFoundError if none exist.
   */
  getLatestAuditHash(
    kind: ApiResourceKind,
    resourceId: string,
  ): Promise<string>;

  /**
   * Moves a tag to a specific archived version, atomically — the ONE
   * primitive through which a resource's tag is ever (re)assigned (used by
   * both apply-time tagging and the tagVersion RPC, so the two paths can
   * never diverge into an "append vs. single-holder" split). Clears the
   * tag from its prior holder and assigns it to the target in a single
   * transaction; the tag COLUMN (not the snapshot blob) is the source of
   * truth. Throws AuditNotFoundError when no record has versionHash — the
   * rollback leaves the prior holder untouched, so a missing target never
   * orphans the tag (#341 head-repoint semantics).
   */
  setAuditTag(
    kind: ApiResourceKind,
    resourceId: string,
    versionHash: string,
    tag: string,
  ): Promise<void>;

  /**
   * All archived versions, newest first, each carrying its authoritative
   * tag from the tag column. Prefer this over listAuditHistory when the
   * caller needs the tag.
   */
  listAuditRecords(
    kind: ApiResourceKind,
    resourceId: string,
  ): Promise<AuditRecord[]>;

  /**
   * One page of archived versions, in listAuditRecords' order: at most
   * `limit` records after the record whose `seq` is `after` (from the
   * newest when undefined). An archived row never moves in that order (a
   * tag move rewrites only the tag column), so a version archived between
   * two pages lands before the first page and repeats nothing. An `after`
   * naming no record of this resource reads nothing. `after` is decimal
   * text the caller has validated.
   */
  listAuditRecordsPage(
    kind: ApiResourceKind,
    resourceId: string,
    after: string | undefined,
    limit: number,
  ): Promise<AuditRecord[]>;

  /**
   * How many of the resource's archived versions come at or before the
   * record whose `seq` is `through`, counting from the oldest in
   * listAuditRecords' order: that record's place in its history, the
   * oldest being 1. A record archived later never changes the answer. A
   * `through` naming no record of this resource answers 0. `through` is
   * decimal text the caller has validated.
   */
  countAuditRecordsThrough(
    kind: ApiResourceKind,
    resourceId: string,
    through: string,
  ): Promise<number>;

  /**
   * Single archived version by exact hash, authoritative tag included.
   * Duplicate rows for one (kind, resourceId, versionHash) are LEGAL data
   * (skill re-push archives prior content as a fresh row) — newest wins,
   * matching every other audit read.
   * Throws AuditNotFoundError if absent.
   */
  getAuditRecordByHash(
    kind: ApiResourceKind,
    resourceId: string,
    versionHash: string,
  ): Promise<AuditRecord>;

  /**
   * The archived version currently holding the tag (single-holder
   * invariant; archived_at DESC is a defensive tiebreak should two rows
   * ever hold it). Throws AuditNotFoundError if absent.
   */
  getAuditRecordByTag(
    kind: ApiResourceKind,
    resourceId: string,
    tag: string,
  ): Promise<AuditRecord>;

  // ---------------------------------------------------------------------------
  // Routine fires (fire ledger — every fire leaves a row, incl. fires that
  // created no run: the only durable trace of a refused launch gate below
  // the auto-pause threshold)
  // ---------------------------------------------------------------------------

  /**
   * Inserts or updates the fire's ledger row, keyed on (routineId, fireId).
   * Terminal-immutable: a row whose completedAt is set is never downgraded
   * — a replayed "started" write after the verdict landed is a no-op by
   * construction (the ON CONFLICT guard).
   */
  upsertRoutineFire(record: RoutineFireRecord): Promise<void>;

  /**
   * Stamps the terminal verdict on the routine's NEWEST non-terminal row
   * of the given origin. Keyed on (routine, origin) by design: the
   * verdict-writing activities receive only the routine id (signatures
   * pinned by recorded Temporal histories), and the artifact's SKIP
   * overlap plus the spanning tick guarantee at most one in-flight
   * schedule run per routine. The origin filter is load-bearing: manual
   * fires are untracked, so without it a newer manual row would steal a
   * schedule run's verdict. Silent no-op when no matching non-terminal row
   * exists.
   */
  markLatestRoutineFireTerminal(
    routineId: string,
    origin: string,
    outcome: string,
    reason: string,
    completedAt: string,
  ): Promise<void>;

  /**
   * Recorded fires, newest first: by nominal fire time, then fire id, both
   * compared as bytes (the id is unique within the routine, so the order is
   * total). `after` reads the fires strictly past that one; `limit` caps
   * the count.
   */
  listRoutineFires(
    routineId: string,
    after: RoutineFireCursor | undefined,
    limit: number,
  ): Promise<RoutineFireRecord[]>;

  /**
   * How many of the routine's fires of the given origin were recorded at
   * or after `recordedSince` (RFC-3339, compared lexicographically, the
   * ledger's convention): the hourly limit on hand fires reads it
   * (domain/routine/fire-rate.ts).
   */
  countRoutineFiresSince(
    routineId: string,
    origin: string,
    recordedSince: string,
  ): Promise<number>;

  /** Delete-cascade twin, called after the resource row delete succeeds. */
  deleteRoutineFiresByRoutine(routineId: string): Promise<number>;

  /** Removes every ledger row of an organization's routines (its purge's sweep); returns the count. */
  deleteRoutineFiresByOrg(org: string): Promise<number>;

  /**
   * Removes ledger rows recorded before the cutoff (RFC-3339, compared
   * lexicographically) — the retention policy the table was born with.
   */
  pruneRoutineFires(recordedBefore: string): Promise<number>;

  // ---------------------------------------------------------------------------
  // Search index
  // ---------------------------------------------------------------------------

  /**
   * Inserts or replaces a resource's search-index row (how "replace" is
   * implemented is driver-internal). Maintained explicitly by the write
   * pipelines (IndexSearch step), decoupled from the resources table.
   */
  upsertSearchIndex(
    kind: ApiResourceKind,
    resourceId: string,
    entry: SearchIndexEntry,
  ): Promise<void>;

  /** Removes a resource's search-index row (post-delete). */
  deleteSearchIndex(kind: ApiResourceKind, resourceId: string): Promise<void>;

  /** Removes every search-index row of an organization's resources (its purge's sweep); returns the count. */
  deleteSearchIndexByOrg(org: string): Promise<number>;

  /**
   * One search-index read: full counts per kind, short-circuiting to an
   * empty page at zero matches, then the ranked page — order is
   * deterministic within the driver (relevance in search mode, newest
   * first in list mode). Engine query syntax and score normalization are
   * rendered INSIDE the driver from the structured query (no DB() escape
   * hatch — the driver owns the SQL, the search service owns criteria
   * and conversion).
   */
  querySearchIndex(query: SearchIndexQuery): Promise<SearchIndexQueryResult>;

  /**
   * Empties the search index (RebuildIndex's wipe before re-indexing from
   * the resources table).
   */
  clearSearchIndex(): Promise<void>;

  // ---------------------------------------------------------------------------
  // Consolidated sub-stores (inside the boundary, no DB() hatch)
  // ---------------------------------------------------------------------------

  readonly bootstrapState: BootstrapStateStore;
  readonly resourceNames: ResourceNameStore;
  readonly pendingOAuthStates: PendingOAuthStateStore;
  readonly oauthClientRegistrations: OAuthClientRegistrationStore;
  readonly connectLinks: ConnectLinkStore;
  readonly connectAttempts: ConnectAttemptStore;
  readonly organizationDeletions: OrganizationDeletionStore;
  /** Each session's ordered event log (session-events.ts). */
  readonly sessionEvents: SessionEventStore;
  /** Where each File's bytes live, and the Files that name them (file-blobs.ts). */
  readonly files: FileBlobStore;

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------

  /** Releases all resources; every other method errors afterwards. */
  close(): Promise<void>;
}
