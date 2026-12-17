/**
 * Links evals pushed before `EvalSpec.agent_id` existed to the agent they
 * belong to: the rewrite of a schema step in both store chains
 * (postgres/migrations.ts, sqlite/migrations.ts). Each agent keeps one set
 * of evals, and an eval made before the link was stored names its agent
 * only by habit, so the step finds it:
 *
 * 1. by name: the live agent in the eval's organization whose current name
 *    is the eval's slug without `-evals` (`reviewer-evals` is reviewer's),
 *    the name every client suggested; a name an agent was renamed away
 *    from names nothing;
 * 2. by its runs: otherwise, the one live agent in its organization that
 *    every eval run stamping this eval ran on.
 *
 * An agent keeps one set of evals, so an eval whose agent another eval
 * already holds is left unlinked: evals already linked keep their agent,
 * then every name match goes before any run match, each in creation order
 * (an id is a ULID, so id order is creation order). Nothing is deleted. An
 * eval left unlinked keeps its cases and versions, and one warning names
 * how many with a capped sample (organization, slug, id, digest) so its
 * folder can be pushed to an agent again; the full list is a database read.
 * An eval run row that does not decode cannot be counted by the link by
 * runs, so a second warning names those rows.
 * Evals of an organization whose deletion was accepted are left to the
 * purge and not reported; a pending deletion can still be refused, so its
 * evals are linked like any.
 *
 * Rows are decoded only through the descriptors frozen below, never the
 * live generated types (store README, "Schema migrations", rule 3), so a
 * later contract change cannot change what a shipped step does. Each
 * frozen message declares only the fields the step reads or writes;
 * protobuf-es keeps every other field as an unknown field and writes it
 * back, so a linked row loses nothing. A linked row is written
 * compare-and-set on the bytes read, with its list-index stamp reset so
 * the open re-derives its facts (store README, "The list index"); its etag
 * is left as stored, as a maintenance swap leaves it. A row another server
 * changed between the read and the write keeps that server's bytes, and the
 * warning names it as "changed while linking": the step runs once.
 *
 * The step is safe while the previous release still serves the database:
 * that release reads the linked rows with the field as an unknown one.
 */
import {
  create,
  createFileRegistry,
  fromBinary,
  toBinary,
} from "@bufbuild/protobuf";
import type { DescMessage, Message } from "@bufbuild/protobuf";
import type { GenMessage } from "@bufbuild/protobuf/codegenv2";
import {
  FieldDescriptorProto_Label,
  FieldDescriptorProto_Type,
  FileDescriptorProtoSchema,
} from "@bufbuild/protobuf/wkt";
import type { PoolClient } from "pg";
import type { DatabaseSync } from "node:sqlite";

import type { StoreLogger } from "../logger.js";

// The `resources.kind` names of the kinds read, as the enum's names are
// stored: wire constants, frozen with the step.
const EVAL_KIND = "eval";
const EVAL_RUN_KIND = "eval_run";
const AGENT_KIND = "agent";

/** The suffix every client gave an agent's evals' slug. */
const EVALS_SUFFIX = "-evals";

/** How many unlinked evals the warning names. */
const SAMPLE_LIMIT = 10;

// ---------------------------------------------------------------------------
// Frozen descriptors
// ---------------------------------------------------------------------------

const PACKAGE = "stigmer.store.frozen.evalagents";

type FrozenMetadata = Message<`${typeof PACKAGE}.Metadata`> & {
  slug: string;
  id: string;
  org: string;
};
type FrozenEvalSpec = Message<`${typeof PACKAGE}.EvalSpec`> & {
  agentId: string;
};
type FrozenEvalStatus = Message<`${typeof PACKAGE}.EvalStatus`> & {
  digest: string;
};
type FrozenEval = Message<`${typeof PACKAGE}.Eval`> & {
  metadata?: FrozenMetadata;
  spec?: FrozenEvalSpec;
  status?: FrozenEvalStatus;
};
type FrozenEvalRunSpec = Message<`${typeof PACKAGE}.EvalRunSpec`> & {
  agentId: string;
};
type FrozenEvalRunEval = Message<`${typeof PACKAGE}.EvalRunEval`> & {
  evalId: string;
};
type FrozenEvalRunStatus = Message<`${typeof PACKAGE}.EvalRunStatus`> & {
  evals: FrozenEvalRunEval[];
};
type FrozenEvalRun = Message<`${typeof PACKAGE}.EvalRun`> & {
  metadata?: FrozenMetadata;
  spec?: FrozenEvalRunSpec;
  status?: FrozenEvalRunStatus;
};

const { STRING, MESSAGE } = FieldDescriptorProto_Type;
const { OPTIONAL, REPEATED } = FieldDescriptorProto_Label;

/** A string field, or a message field when `message` names one. */
function field(
  name: string,
  number: number,
  message?: string,
  label: FieldDescriptorProto_Label = OPTIONAL,
) {
  return {
    name,
    number,
    label,
    type: message === undefined ? STRING : MESSAGE,
    ...(message === undefined ? {} : { typeName: `.${PACKAGE}.${message}` }),
  };
}

// The numbers are those of the contract when this step shipped:
// ApiResourceMetadata {slug 2, id 3, org 4}; Eval and EvalRun {metadata 3,
// spec 4, status 5}; EvalSpec {agent_id 2}; EvalStatus {digest 1};
// EvalRunSpec {agent_id 1, in its oneof subject}; EvalRunStatus {evals 13};
// EvalRunEval {eval_id 1}.
const FROZEN = createFileRegistry(
  create(FileDescriptorProtoSchema, {
    name: "stigmer/store/frozen/eval_agents.proto",
    package: PACKAGE,
    syntax: "proto3",
    messageType: [
      {
        name: "Metadata",
        field: [field("slug", 2), field("id", 3), field("org", 4)],
      },
      { name: "EvalSpec", field: [field("agent_id", 2)] },
      { name: "EvalStatus", field: [field("digest", 1)] },
      {
        name: "Eval",
        field: [
          field("metadata", 3, "Metadata"),
          field("spec", 4, "EvalSpec"),
          field("status", 5, "EvalStatus"),
        ],
      },
      { name: "EvalRunSpec", field: [field("agent_id", 1)] },
      { name: "EvalRunEval", field: [field("eval_id", 1)] },
      {
        name: "EvalRunStatus",
        field: [field("evals", 13, "EvalRunEval", REPEATED)],
      },
      {
        name: "EvalRun",
        field: [
          field("metadata", 3, "Metadata"),
          field("spec", 4, "EvalRunSpec"),
          field("status", 5, "EvalRunStatus"),
        ],
      },
    ],
  }),
  /* v8 ignore next -- @preserve: the frozen file imports no other file, so the registry never resolves one */
  () => undefined,
);

function frozenMessage<T extends Message>(name: string): GenMessage<T> {
  const desc: DescMessage | undefined = FROZEN.getMessage(`${PACKAGE}.${name}`);
  /* v8 ignore next 3 -- @preserve: called only with the names the frozen file above declares */
  if (desc === undefined) {
    throw new Error(`frozen descriptor ${name} is missing`);
  }
  return desc as GenMessage<T>;
}

const EvalDesc = frozenMessage<FrozenEval>("Eval");
const EvalSpecDesc = frozenMessage<FrozenEvalSpec>("EvalSpec");
const EvalRunDesc = frozenMessage<FrozenEvalRun>("EvalRun");

// ---------------------------------------------------------------------------
// The match, over rows already read
// ---------------------------------------------------------------------------

/** A stored row: its id and its bytes. */
export interface StoredRow {
  readonly id: string;
  readonly data: Uint8Array;
}

/** A name a live agent answers to, in its organization. */
export interface AgentName {
  readonly org: string;
  readonly name: string;
  readonly id: string;
}

/** What the match reads. */
export interface EvalAgentRows {
  /** Every eval row. */
  readonly evals: ReadonlyArray<StoredRow>;
  /** Every name of every agent that still has a row. */
  readonly agentNames: ReadonlyArray<AgentName>;
  /** Every eval run row. */
  readonly evalRuns: ReadonlyArray<StoredRow>;
  /** Organizations whose deletion was accepted: the purge owns their rows. */
  readonly purging: ReadonlySet<string>;
}

/** One eval to link: the eval as the warning would name it, its agent, the bytes read, and the bytes to write. */
export interface EvalAgentLink {
  readonly eval: EvalNamed;
  readonly agentId: string;
  readonly read: Uint8Array;
  readonly write: Uint8Array;
}

/** Why an eval stays unlinked. */
export type EvalUnlinkedReason =
  | "no agent found"
  | "its agent has evals"
  | "changed while linking"
  | "unreadable";

/** An eval as the warning names it. */
export interface EvalNamed {
  readonly org: string;
  readonly slug: string;
  readonly id: string;
  readonly digest: string;
}

/** An eval left unlinked, and why. */
export interface EvalUnlinked extends EvalNamed {
  readonly reason: EvalUnlinkedReason;
}

/** The match's outcome. */
export interface EvalAgentMatch {
  readonly links: ReadonlyArray<EvalAgentLink>;
  readonly unlinked: ReadonlyArray<EvalUnlinked>;
  /** Ids of the eval run rows that did not decode, so no link by runs could count them. */
  readonly unreadableEvalRuns: ReadonlyArray<string>;
}

interface Candidate {
  readonly row: StoredRow;
  readonly eval: FrozenEval;
  readonly org: string;
}

/** Which agent each unlinked eval belongs to, by the rules in the header. */
export function matchEvalAgents(rows: EvalAgentRows): EvalAgentMatch {
  const agentOrg = new Map<string, string>();
  const agentByName = new Map<string, string>();
  for (const name of rows.agentNames) {
    agentOrg.set(name.id, name.org);
    agentByName.set(nameKey(name.org, name.name), name.id);
  }

  const held = new Set<string>();
  const pending: Candidate[] = [];
  const unlinked: EvalUnlinked[] = [];
  for (const row of [...rows.evals].sort((a, b) => compareIds(a.id, b.id))) {
    let decoded: FrozenEval;
    try {
      decoded = fromBinary(EvalDesc, row.data);
    } catch {
      unlinked.push({
        org: "",
        slug: "",
        id: row.id,
        digest: "",
        reason: "unreadable",
      });
      continue;
    }
    const org = decoded.metadata?.org ?? "";
    const agentId = decoded.spec?.agentId ?? "";
    if (agentId !== "") {
      held.add(agentId);
    } else if (!rows.purging.has(org)) {
      pending.push({ row, eval: decoded, org });
    }
  }

  const { agents: runAgents, unreadable: unreadableEvalRuns } = runAgentsByEval(
    rows.evalRuns,
  );
  const byName = new Map<Candidate, string>();
  const byRuns = new Map<Candidate, string>();
  for (const candidate of pending) {
    const slug = candidate.eval.metadata?.slug ?? "";
    const named = slug.endsWith(EVALS_SUFFIX)
      ? agentByName.get(
          nameKey(candidate.org, slug.slice(0, -EVALS_SUFFIX.length)),
        )
      : undefined;
    if (named !== undefined) {
      byName.set(candidate, named);
      continue;
    }
    const ran = runAgents.get(evalKey(candidate.org, candidate.row.id));
    if (ran !== undefined && ran.size === 1) {
      const [agentId] = ran;
      if (agentId !== undefined && agentOrg.get(agentId) === candidate.org) {
        byRuns.set(candidate, agentId);
      }
    }
  }

  const links: EvalAgentLink[] = [];
  const decided = new Set<Candidate>();
  for (const arm of [byName, byRuns]) {
    for (const [candidate, agentId] of arm) {
      decided.add(candidate);
      if (held.has(agentId)) {
        unlinked.push(unlinkedOf(candidate, "its agent has evals"));
        continue;
      }
      held.add(agentId);
      links.push(linkOf(candidate, agentId));
    }
  }
  for (const candidate of pending) {
    if (!decided.has(candidate)) {
      unlinked.push(unlinkedOf(candidate, "no agent found"));
    }
  }
  return { links, unlinked, unreadableEvalRuns };
}

/**
 * Each eval's agents, keyed by organization and eval id, from the eval runs
 * that stamped it, and the ids of the eval run rows that did not decode.
 */
function runAgentsByEval(evalRuns: ReadonlyArray<StoredRow>): {
  agents: Map<string, Set<string>>;
  unreadable: string[];
} {
  const agents = new Map<string, Set<string>>();
  const unreadable: string[] = [];
  for (const row of evalRuns) {
    let run: FrozenEvalRun;
    try {
      run = fromBinary(EvalRunDesc, row.data);
    } catch {
      unreadable.push(row.id);
      continue;
    }
    const org = run.metadata?.org ?? "";
    const agentId = run.spec?.agentId ?? "";
    for (const stamped of run.status?.evals ?? []) {
      if (stamped.evalId === "") {
        continue;
      }
      const key = evalKey(org, stamped.evalId);
      const set = agents.get(key) ?? new Set<string>();
      // A run with no agent (a plugin's) still counts, as "", so the eval
      // is no longer one agent's alone.
      set.add(agentId);
      agents.set(key, set);
    }
  }
  return { agents, unreadable };
}

function linkOf(candidate: Candidate, agentId: string): EvalAgentLink {
  const spec = candidate.eval.spec ?? create(EvalSpecDesc);
  spec.agentId = agentId;
  candidate.eval.spec = spec;
  return {
    eval: namedOf(candidate),
    agentId,
    read: candidate.row.data,
    write: toBinary(EvalDesc, candidate.eval),
  };
}

function namedOf(candidate: Candidate): EvalNamed {
  return {
    org: candidate.org,
    slug: candidate.eval.metadata?.slug ?? "",
    id: candidate.row.id,
    digest: candidate.eval.status?.digest ?? "",
  };
}

function unlinkedOf(
  candidate: Candidate,
  reason: EvalUnlinkedReason,
): EvalUnlinked {
  return { ...namedOf(candidate), reason };
}

function nameKey(org: string, name: string): string {
  return `${org}\u0000${name}`;
}

function evalKey(org: string, evalId: string): string {
  return `${org}\u0000${evalId}`;
}

/** Byte order, as the stores order ids (`COLLATE "C"`). */
function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The step's log lines: how many it linked, the unlinked (capped), and the
 * eval run rows it could not read (capped), which a link by runs did not
 * count.
 */
export function reportEvalAgents(
  logger: StoreLogger,
  linked: number,
  unlinked: ReadonlyArray<EvalUnlinked>,
  unreadableEvalRuns: ReadonlyArray<string> = [],
): void {
  if (linked > 0) {
    logger.info("evals linked to their agent", { count: linked });
  }
  if (unlinked.length > 0) {
    logger.warn(
      "evals not linked to an agent: kept with their cases and versions; push the folder to its agent to keep using it",
      {
        count: unlinked.length,
        sample: unlinked.slice(0, SAMPLE_LIMIT),
      },
    );
  }
  if (unreadableEvalRuns.length > 0) {
    logger.warn(
      "eval runs that could not be read were left out of linking evals by their runs",
      {
        count: unreadableEvalRuns.length,
        sample: unreadableEvalRuns.slice(0, SAMPLE_LIMIT),
      },
    );
  }
}

/**
 * The report after the writes: a link whose compare-and-set matched no row
 * (another server wrote the eval after the step read it) joins the unlinked
 * as "changed while linking". `written[i]` is whether `match.links[i]` was
 * written.
 */
export function reportWrites(
  logger: StoreLogger,
  match: EvalAgentMatch,
  written: ReadonlyArray<boolean>,
): void {
  const lost = match.links
    .filter((_, index) => written[index] !== true)
    .map(
      (link): EvalUnlinked => ({
        ...link.eval,
        reason: "changed while linking",
      }),
    );
  reportEvalAgents(
    logger,
    match.links.length - lost.length,
    [...match.unlinked, ...lost],
    match.unreadableEvalRuns,
  );
}

// ---------------------------------------------------------------------------
// The two drivers' faces
// ---------------------------------------------------------------------------

/** The Postgres chain's rewrite: reads, matches, writes each link compare-and-set. */
export async function linkEvalsToAgentsPostgres(
  client: PoolClient,
  logger: StoreLogger,
): Promise<void> {
  const evals = await client.query<{ id: string; data: Buffer }>(
    `SELECT id, data FROM resources WHERE kind = $1`,
    [EVAL_KIND],
  );
  if (evals.rows.length === 0) {
    return;
  }
  const names = await client.query<AgentName>(
    `SELECT n.org, n.name, n.id FROM resource_names n
       JOIN resources r ON r.kind = n.kind AND r.id = n.id
      WHERE n.kind = $1 AND n.state = 'current'`,
    [AGENT_KIND],
  );
  const runs = await client.query<{ id: string; data: Buffer }>(
    `SELECT id, data FROM resources WHERE kind = $1`,
    [EVAL_RUN_KIND],
  );
  const purging = await client.query<{ org: string }>(
    `SELECT org FROM organization_deletions WHERE phase = 'accepted'`,
  );
  const match = matchEvalAgents({
    evals: evals.rows,
    agentNames: names.rows,
    evalRuns: runs.rows,
    purging: new Set(purging.rows.map((row) => row.org)),
  });
  const written: boolean[] = [];
  for (const link of match.links) {
    const result = await client.query(
      `UPDATE resources SET data = $3, list_indexed_at = NULL
        WHERE kind = $1 AND id = $2 AND data = $4`,
      [EVAL_KIND, link.eval.id, link.write, link.read],
    );
    written.push((result.rowCount ?? 0) > 0);
  }
  reportWrites(logger, match, written);
}

/** The SQLite chain's rewrite: the same match, synchronously. */
export function linkEvalsToAgentsSqlite(
  db: DatabaseSync,
  logger: StoreLogger,
): void {
  const evals = db
    .prepare(`SELECT id, data FROM resources WHERE kind = ?`)
    .all(EVAL_KIND) as unknown as StoredRow[];
  if (evals.length === 0) {
    return;
  }
  const names = db
    .prepare(
      `SELECT n.org AS org, n.name AS name, n.id AS id FROM resource_names n
         JOIN resources r ON r.kind = n.kind AND r.id = n.id
        WHERE n.kind = ? AND n.state = 'current'`,
    )
    .all(AGENT_KIND) as unknown as AgentName[];
  const runs = db
    .prepare(`SELECT id, data FROM resources WHERE kind = ?`)
    .all(EVAL_RUN_KIND) as unknown as StoredRow[];
  const purging = db
    .prepare(`SELECT org FROM organization_deletions WHERE phase = 'accepted'`)
    .all() as unknown as Array<{ org: string }>;
  const match = matchEvalAgents({
    evals,
    agentNames: names,
    evalRuns: runs,
    purging: new Set(purging.map((row) => row.org)),
  });
  const update = db.prepare(
    `UPDATE resources SET data = ?, list_indexed_at = NULL
      WHERE kind = ? AND id = ? AND data = ?`,
  );
  const written = match.links.map(
    (link) =>
      Number(
        update.run(link.write, EVAL_KIND, link.eval.id, link.read).changes,
      ) > 0,
  );
  reportWrites(logger, match, written);
}
