/**
 * One stored server, as the step meets it, shared by the matcher's unit
 * test and both chains' tests: evals, agents (their rows and names), eval
 * runs and organization deletions, built with the live generated types the
 * way a release before the step wrote them, and the outcome the step owes
 * each eval. Tests may use live types; only the step itself may not.
 *
 * In organization `acme`:
 * - `reviewer-evals` belongs to reviewer by name;
 * - `nightly` belongs to writer, the one agent its eval runs ran on;
 * - `split` was run on two agents, so it belongs to neither;
 * - `reviewer-more` was run only on reviewer, whose evals the name match
 *   already holds, so it is left: one set of evals per agent;
 * - `gone-evals` names an agent that was deleted (its name is still held);
 * - `formerly-evals` names a name writer was renamed away from, which
 *   names nothing.
 * In `dying`, whose deletion was accepted, `x-evals` is left to the purge
 * and not reported. In `paused`, whose deletion is only pending, `y-evals`
 * is linked like any.
 */
import { create, toBinary } from "@bufbuild/protobuf";

import { EvalSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import { EvalRunSchema } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";

import type { AgentName, StoredRow } from "../eval-agents.js";

export const REVIEWER = "agt_01jfrevieweraaaaaaaaaaaaaa";
export const WRITER = "agt_01jfwriteraaaaaaaaaaaaaaaa";
export const ALPHA = "agt_01jfalphaaaaaaaaaaaaaaaaaa";
export const BETA = "agt_01jfbetaaaaaaaaaaaaaaaaaaa";
export const GONE = "agt_01jfgoneaaaaaaaaaaaaaaaaaa";
export const X_AGENT = "agt_01jfxaaaaaaaaaaaaaaaaaaaaa";
export const Y_AGENT = "agt_01jfyaaaaaaaaaaaaaaaaaaaaa";

/** A stored eval as a release before the link wrote it. */
export function evalRow(
  id: string,
  org: string,
  slug: string,
  options: { digest?: string; agentId?: string } = {},
): StoredRow {
  return {
    id,
    data: toBinary(
      EvalSchema,
      create(EvalSchema, {
        apiVersion: "agentic.stigmer.ai/v1",
        kind: "Eval",
        metadata: { id, org, slug, name: slug, labels: { team: "core" } },
        spec: { tag: "stable", agentId: options.agentId ?? "" },
        status: {
          digest: options.digest ?? digestOf(id),
          caseCount: 2,
          caseTags: ["smoke"],
        },
      }),
    ),
  };
}

/** A stored eval run of a plugin on the built-in assistant that stamped each of `evalIds`. */
export function pluginEvalRunRow(
  id: string,
  org: string,
  pluginId: string,
  evalIds: ReadonlyArray<string>,
): StoredRow {
  return {
    id,
    data: toBinary(
      EvalRunSchema,
      create(EvalRunSchema, {
        metadata: { id, org, slug: id, name: id },
        spec: { subject: { case: "pluginId", value: pluginId } },
        status: { evals: evalIds.map((evalId) => ({ evalId })) },
      }),
    ),
  };
}

/** A stored eval run on `agentId` that stamped each of `evalIds`. */
export function evalRunRow(
  id: string,
  org: string,
  agentId: string,
  evalIds: ReadonlyArray<string>,
): StoredRow {
  return {
    id,
    data: toBinary(
      EvalRunSchema,
      create(EvalRunSchema, {
        metadata: { id, org, slug: id, name: id },
        spec: { subject: { case: "agentId", value: agentId } },
        status: {
          evals: evalIds.map((evalId) => ({ evalId, evalSlug: "whatever" })),
        },
      }),
    ),
  };
}

/** A 64-hex digest unique to `id`. */
export function digestOf(id: string): string {
  return Buffer.from(id).toString("hex").padEnd(64, "0").slice(0, 64);
}

export const SCENARIO = {
  evals: [
    evalRow("evs_01aa", "acme", "reviewer-evals"),
    evalRow("evs_01bb", "acme", "nightly"),
    evalRow("evs_01cc", "acme", "split"),
    evalRow("evs_01dd", "acme", "reviewer-more"),
    evalRow("evs_01ee", "acme", "gone-evals"),
    evalRow("evs_01ff", "dying", "x-evals"),
    evalRow("evs_01gg", "paused", "y-evals"),
    evalRow("evs_01hh", "acme", "formerly-evals"),
  ],
  /** Agents that still have a row, with their organization. */
  agents: [
    { id: REVIEWER, org: "acme" },
    { id: WRITER, org: "acme" },
    { id: ALPHA, org: "acme" },
    { id: BETA, org: "acme" },
    { id: X_AGENT, org: "dying" },
    { id: Y_AGENT, org: "paused" },
  ],
  /** Every name held, the deleted agent's included. */
  names: [
    { org: "acme", name: "reviewer", id: REVIEWER },
    { org: "acme", name: "writer", id: WRITER },
    { org: "acme", name: "alpha", id: ALPHA },
    { org: "acme", name: "beta", id: BETA },
    { org: "acme", name: "gone", id: GONE },
    { org: "dying", name: "x", id: X_AGENT },
    { org: "paused", name: "y", id: Y_AGENT },
  ] satisfies AgentName[],
  /** Names agents were renamed away from: held for a while, naming nothing. */
  previousNames: [
    { org: "acme", name: "formerly", id: WRITER },
  ] satisfies AgentName[],
  evalRuns: [
    evalRunRow("evr_01aa", "acme", WRITER, ["evs_01bb"]),
    evalRunRow("evr_01bb", "acme", WRITER, ["evs_01bb"]),
    evalRunRow("evr_01cc", "acme", ALPHA, ["evs_01cc"]),
    evalRunRow("evr_01dd", "acme", BETA, ["evs_01cc"]),
    evalRunRow("evr_01ee", "acme", REVIEWER, ["evs_01dd"]),
  ],
  deletions: [
    { org: "dying", phase: "accepted" },
    { org: "paused", phase: "pending" },
  ],
} as const;

/** The agent each eval belongs to once the step ran; "" where none. */
export const LINKED: Readonly<Record<string, string>> = {
  evs_01aa: REVIEWER,
  evs_01bb: WRITER,
  evs_01cc: "",
  evs_01dd: "",
  evs_01ee: "",
  evs_01ff: "",
  evs_01gg: Y_AGENT,
  evs_01hh: "",
};

/** The evals the warning names, in the order it names them. */
export const UNLINKED = [
  {
    org: "acme",
    slug: "reviewer-more",
    id: "evs_01dd",
    digest: digestOf("evs_01dd"),
    reason: "its agent has evals",
  },
  {
    org: "acme",
    slug: "split",
    id: "evs_01cc",
    digest: digestOf("evs_01cc"),
    reason: "no agent found",
  },
  {
    org: "acme",
    slug: "gone-evals",
    id: "evs_01ee",
    digest: digestOf("evs_01ee"),
    reason: "no agent found",
  },
  {
    org: "acme",
    slug: "formerly-evals",
    id: "evs_01hh",
    digest: digestOf("evs_01hh"),
    reason: "no agent found",
  },
] as const;

/** The live agents' names, as the step's join over resource rows reads them. */
export function liveAgentNames(): AgentName[] {
  const live = new Set<string>(SCENARIO.agents.map((agent) => agent.id));
  return SCENARIO.names.filter((name) => live.has(name.id));
}
