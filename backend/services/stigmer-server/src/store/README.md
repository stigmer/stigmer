# store/ — the persistence layer

`interface.ts` is the driver-agnostic contract (resources, audit, and the
grouped sub-stores such as bootstrap state and MCP OAuth pending states). Two
drivers implement it:

- `sqlite/` — the laptop-tier default (`node:sqlite`, zero-config, one file)
  with its schema chain (`sqlite/migrations.ts`).
- `postgres/` — the self-host/team tier (`pg` pool, row-level `FOR UPDATE`
  atomicity, its own schema chain with real indexes, `tsvector`/`tsquery`
  search).

Selection is boot config (`boot/config.ts`): `DATABASE_URL` set → Postgres (it
wins when both are set — `DB_PATH` always has a default value); else sqlite on
`DB_PATH`. The Postgres pool is bounded (`postgres/pool.ts`, the one constructor
a composition's pools build on too): `DATABASE_POOL_MAX` connections (default
20), and a checkout that waits past `DATABASE_POOL_CHECKOUT_TIMEOUT_MS` (default
10000) or cannot open a connection fails with `DatabaseUnavailableError`, which
every RPC answers as Unavailable (`pipeline/errors.ts`, `internalError`). The
store's first connection, at boot, is the exception: it retries for up to 60
seconds while the database does not answer yet or says it is starting up, so a
new pod that its NetworkPolicy admits late boots instead of restarting
(`firstConnection`); an answer from Postgres such as a wrong password or a
missing database fails at once, while a TLS fault, which pg cannot tell from a
network failure by its type, waits out the 60 seconds first. The
two settings bound the store's pool; a composition's own pools take the default
size and deadline unless it passes its own (the licensed Enterprise server
passes these two). Domain code depends on `interface.ts` only — never on a driver
directory. Driver-neutral helpers shared by both drivers live here
(`proto-fields.ts` reflection + scan semantics, `list-index.ts`, `logger.ts`).

## Schema migrations

Each schema chain is a list of steps, `{ version, statements, rewrite? }`,
applied in order at every open: the store's Postgres chain
(`postgres/migrations.ts`, the `public` schema) and SQLite chain
(`sqlite/migrations.ts`), Enterprise's `ee` chain, and any composition's own.
Every Postgres chain runs through the one runner the package exports,
`runSchemaChain` (`postgres/schema-chain.ts`): its own advisory lock, its
ledger `<schema>.schema_version` with each applied step's digest, one
transaction per step. SQLite's runner is its synchronous twin
(`sqlite/schema-chain.ts`). v1 of each chain is the schema 0.1.0 starts from.

Beside each chain sit two committed files. `schema.snapshot.sql` is the
schema a fresh replay leaves, printed from the catalogue
(`postgres/schema-snapshot.ts`, `sqlite/schema-snapshot.ts`) and compared by
the chain's test, so a schema change reaches review as a diff of the schema.
It prints tables, their constraints and their indexes, and on Postgres each
table's storage parameters, which is all the chains hold; a step that adds
another kind of object (a view, a trigger, a function, a type) extends the
printers in the same change.
`migrations.sum` holds each step's SHA-256 (`schema-checksum.ts`).
`npm run schema:snapshot` rewrites both after a new step.

The practice, for every step after 0.1.0:

1. A schema change is a new step. A merged step never changes or goes: a
   merge may deploy at once, and a team's own server upgrades from any
   release. `npm run schema:check-sums` refuses a changed or removed
   `migrations.sum` line against the base branch (the Enterprise lane runs
   it), and every runner refuses to boot when a step it recorded differs
   from the build's.
2. Each step is safe while the previous release's server still runs against
   the same database during a roll: expand now (a new nullable column, a new
   table, a new index), contract in a later release once no running server
   reads the old shape. The list index's repair at open is the example: rows
   an older binary writes are re-derived, never refused. `reviewSchemaChain`
   (`schema-review.ts`), run by each chain's sum test, refuses a step that
   drops, renames, retypes or tightens what exists unless the step's
   `contract` says why the previous release no longer reads or writes it.
3. A step that rewrites stored rows decodes them only through descriptors
   frozen in the step, never through live generated types; otherwise a
   later contract change would change what a shipped step does. `rewrite`
   code is not hashed, so this rule is what keeps it fixed. The same review
   refuses a chain module that reaches generated code (`@stigmer/apis`, a
   `*_pb` path) through itself or any module it imports relatively.
4. Every earlier release upgrades. A new baseline is cut only together with
   a release every install must pass through, announced as such; the next
   release then refuses any database below it.
5. No downgrades. A database ahead of the build is refused before anything
   is read: "schema version N is newer than this server supports". A
   database from before the 0.1.0 baseline meets the same refusal.

A step runs as the server's database role, which must own the chain's tables:
a step that alters a table, or adds an index or a statistics object to it,
needs its owner. A database restored under another owner opens until such a
step arrives, then refuses it until its tables' owner is fixed; the release
notes of a release whose step needs it say so.

A known limit: each step runs in one transaction, so a step cannot build an
index concurrently (`CREATE INDEX CONCURRENTLY` refuses a transaction block),
and a step that indexes or backfills a large existing table holds its lock
for the whole step. Until the runner learns otherwise, such a step is kept
small, or its release notes name the lock.

## The list index

A list lane reads one organization's or one parent's rows in creation order
through `Store.queryResources`, never by decoding the whole kind.
`list-index.ts` is the one derivation: a kind's declaration (beside its lanes,
`domain/<kind>/list-index.ts`) names its keys as data, the composition root
opens the store with the one list of declarations (`boot/list-indexes.ts`), and
every driver keeps a declared row's facts (organization, creation instant, keys)
in the same statement as the row.

Reads are exact whoever wrote the rows. A row whose facts are not proven current
— written by a binary that does not know the index, as the old pod does while a
roll overlaps it with the new one, or under another revision of the declaration
— is evaluated from its bytes and repaired by a compare-and-set on those bytes.
The migrations that add the index are schema only; the reconciliation each
driver runs at open derives every unproven row, so the unproven set is empty in
steady state and reads stay one index range.

Every read is one range of its index, and a page after the first starts at its
cursor (a row comparison, so the index search starts there). A read bounded by
a creation window is two ranges, the window and the rows with no creation
stamp, so its walk stops at the window's start. On SQLite each
read names its index or needs no statistics, and the driver gathers none, so
its plans do not move with the data. Postgres has no index hints: it plans
from statistics, and the store keeps the ones these reads need. Schema v2 adds
a statistic for the stamp check (a comparison of two columns, which Postgres
otherwise guesses matches almost nothing), and the read states the check in
the form that statistic answers. At open the store analyzes the list tables
when they or that statistic hold none (a restored database, the first open
after v2) or when the reconciliation just wrote facts; for a table its role
does not own it logs a warning instead. Each driver's plan test
(`postgres/__tests__/list-index-plans.postgres.test.ts`,
`sqlite/__tests__/list-index-plans.test.ts`) asks the planner how every read
plans and is where this is proven, on Postgres at four production-like table
shapes. One case no store can force: a table that grew large with autovacuum
switched off and was never analyzed after the store last opened.

The exception is a row whose bytes do not decode (damaged, or written by a
binary whose message this one cannot read): it has no facts. The first read
that finds it marks it proven factless (NULL facts, no key rows, stamped current
under the declaration's revision) by the same compare-and-set as a repair, and
logs it once by kind and id; at each open the reconciliation re-judges every
marked row, repairs those that now decode, and logs the rest once per kind, with
a count and up to 10 ids. No list reads a marked row; a rewrite through the
store or a new revision of the declaration brings it back to be judged. A
caller that must account for every row of a kind, such as a deletion that must
not leave a person's data behind, reads `Store.queryResourcesForSweep`, which
answers the same rows plus the ids of every such row of the kind.

A repair made outside the store (a hand-written SQL update of `data`) must also
reset the row's stamp (`list_indexed_at = NULL`); one that keeps it leaves the
row's old facts, or its mark, in place until the next open.

## Writes that build on a read

No write stores a copy of a row it read earlier, because anything written in
between (a status write, a rename, another person's edit) would be undone. A
writer that names its fields writes them inside `updateResource`, whose
`modify` is synchronous. A chain that rebuilds the row across awaited steps (an
update: authorization, reference checks, a version hash) reads it with
`readResourceForWrite`, which keeps the exact stored bytes, and stores it with
`swapResource`, one compare-and-swap on those bytes over
`replaceResourceDataIfUnchanged`. A lost swap reruns the chain from a fresh read
(`pipeline/guarded-write.ts`). A kind kept outside this store offers the same
pair on its port (`guarded-port.ts`, with the contract lines every driver
runs). `saveResource`, the upsert, is for a row that is new;
`__tests__/write-discipline.test.ts` holds every caller to that. A row that must
be created exactly once uses `insertResource`, which writes only when the id is
not held and answers whether it did, so the store's key decides a race.

## The session event log

Each session's ordered event log (`session-events.ts`) is its own table, `session_events`, numbered per session (`seq`) and stamped with the fixed-width UTC time the store accepted each event. Writers reach it two ways: `Store.sessionEvents.append`, a runner's events guarded by its run's row, and `Store.writeResourceAppendingEvents`, the one door for a resource write that must commit with events (a run's phase change and its session's status). The second reads the committed row and counts the session's other working rows from one list key (`working_session` on runs) without decoding a row, hands both to a synchronous writer, and commits the row and its events in one transaction. A writer that must know which run holds the session's newest event of a type (the run of the newest `user.message`, the conversation's newest turn) names that type in its scope, and only that writer pays the read. Each event's gates (the ask it opens or closes: a tool use that waits for a person, its answer or its result) are kept in columns beside its bytes, derived by the declaration the domain hands the store at open (`StoreOpenOptions.sessionEventGates`, `domain/session/events/gates.ts`) on every write and, for a row stamped with another revision, at open, as list keys are. A writer whose scope names the waiting key (`waiting_session` on runs) is also handed the session's other waiting rows and the open gates of those rows and of the written row, read from the columns without decoding an event.

One lock order everywhere: the session first, then rows. Postgres takes a transaction-scoped advisory lock on the session (`hashtextextended('session_events/' || id)`), then the row `FOR UPDATE`; an append takes the session's lock, then reads its guard row `FOR SHARE`. SQLite serializes every writer under `BEGIN IMMEDIATE`. So a session's numbers, times and working count are assigned by one writer at a time. The contract both drivers pass, and a composition runs over its own database, is the kit `session-events-contract.ts`.

## File blobs

A File's bytes live in a blob store under a key the server mints, and that key is kept off every File row (`file-blobs.ts`). Two tables hold it: `file_blobs`, one row per blob (its key, organization, state, size and the instant a sweep may delete it), and `file_blob_refs`, one row per File naming its blob; several Files may share a blob, and a blob goes only with the last File that names it. A blob is `staged` while an upload URL is out, `stored` while a File names it, and `orphaned` while no File does: leased while a new File's bytes are written, or expiring at once when its last File was deleted. A sweep deletes the bytes of every staged or orphaned blob past its expiry, then forgets the row only while it is still past its expiry, and `insert` refuses such a blob, so nothing can name bytes a sweep is deleting.

`Store.files.insert` and `Store.files.remove` change who names a blob, and each commits the File's resource row (with its etag and list keys, as `insertResource` writes one), its ref and the blob's state in one transaction, as `writeResourceAppendingEvents` commits a row with its events. One lock order: the blob's row first, then the resource rows. Postgres takes `SELECT … FROM file_blobs … FOR UPDATE` before it touches a resource row; SQLite serializes every writer under `BEGIN IMMEDIATE`. So two removes of a blob's last two Files orphan it exactly once, and an insert racing the remove of a blob's last File lands first or is refused. The contract both drivers pass is the kit `__tests__/file-blobs-contract.ts`.

## The permission history

Every change to an access row can be recorded in `grant_history`
(`permission-history.ts`), in the same transaction as the row. A writer hands
`Store.insertResource` or `Store.deleteResource` a `PermissionChange` (the
cause, the actor, the organization) and the store appends one entry: `granted`
for a row it inserted, `revoked` for a row it removed, nothing for an insert
that found the id held or a delete that found nothing. The entry's triple and
bytes are read from the row the store wrote or removed, never handed in, so an
entry cannot describe another row. Entries are numbered per organization from
`grant_history_heads`, in commit order with no gaps, with times that never
go back. Lock order: Postgres takes a transaction-scoped advisory lock on the
organization (`hashtextextended('grant_history/' || org)`) before the row;
SQLite runs under `BEGIN IMMEDIATE`. A write with no change takes no lock. Only
the Grant adapter hands a change, and only in a composition that keeps a
history (`domain/grant/resource-store.ts`). An organization's purge leaves
the history in place. `Store.listPermissionHistory` reads one organization's
entries on the primary key: newest first below a number, or oldest first above
one, a bounded page at a time. The numbering is what makes "everything after
N", asked again later, skip nothing above the oldest kept entry.

Retention is the one removal: `Store.prunePermissionHistory` deletes a batch of
the entries recorded before a cutoff, ordered by time, then organization, then
number, over the index `grant_history_by_time` in that order. An
organization's times never go back as its numbers rise, so what goes is always
a prefix of its numbers and its kept entries stay one unbroken run; the
`(org, sequence)` tie-break keeps entries sharing a millisecond in number order
across a batch boundary. It takes no lock: an entry still being written is
stamped after the cutoff. The heads are never removed, so a number is never
handed out twice, and `Store.permissionHistoryHead` reads an organization's last
number even when every entry has gone. The runner that calls it, and how long a history is kept, are
the domain's (`domain/grant/history-retention.ts`).

## Contract

The behavioral contract both drivers must satisfy identically is
`__tests__/store-contract.ts`, invoked by each driver's store-contract test (`sqlite/__tests__/store-contract.test.ts`, `postgres/__tests__/store-contract.postgres.test.ts`)
(sqlite always; Postgres under `TEST_DATABASE_URL` — visible skips locally, a
real service container in CI). Driver-physical behavior stays in each driver's
own tests. One deliberate semantic difference: sqlite
serializes ALL writes globally as a side effect of its single synchronous
connection; Postgres guarantees per-resource atomicity only — the interface
contract is the narrower one.
