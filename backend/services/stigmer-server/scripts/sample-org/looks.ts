// The answers that need a look and can be opened: real conversations,
// started through the API by the person who asked, on the version the
// record says, so the cloud writes their permission records and the walk
// can open them. Each replaces one run of the record (the run with the
// same version, checks, judge letters and thumbs), and the counted-only
// history leaves that run out.
//
// On a stack with the scripted model, every round is queued first: tool
// calls that work in the agent's own computer, the record's failed step
// where it has one, and the judge's verdict. The judge samples one run in
// N, which no seeder can steer, so the judge is switched to every run
// before a judged answer and off before an unjudged one, then put back.
// Each run denies the agent's MCP servers whole: their addresses are the
// record's and answer nowhere, and a server that cannot be reached fails
// the run.
// Domain: development tool (the sample organization).
import { Code, ConnectError } from "@connectrpc/connect";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { RunCommandController } from "@stigmer/apis/ai/stigmer/agentic/run/v1/command_pb";
import { RunPhase } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import { RunQueryController } from "@stigmer/apis/ai/stigmer/agentic/run/v1/query_pb";
import { ScoreCommandController } from "@stigmer/apis/ai/stigmer/agentic/score/v1/command_pb";
import {
  ScoreSource,
  ScoreState,
} from "@stigmer/apis/ai/stigmer/agentic/score/v1/enum_pb";
import { ScoreQueryController } from "@stigmer/apis/ai/stigmer/agentic/score/v1/query_pb";
import { ScoringRuleCommandController } from "@stigmer/apis/ai/stigmer/agentic/scoringrule/v1/command_pb";
import { ScoringRuleQueryController } from "@stigmer/apis/ai/stigmer/agentic/scoringrule/v1/query_pb";
import { SessionCommandController } from "@stigmer/apis/ai/stigmer/agentic/session/v1/command_pb";
import { SessionQueryController } from "@stigmer/apis/ai/stigmer/agentic/session/v1/query_pb";

import { FINANCE_VAULT, type Say } from "./api.js";
import {
  anthropicAnswer,
  STRUCTURED_TOOL,
  type AnthropicBlock,
  type ScriptedModel,
} from "./fixtures.js";
import { waitsOf } from "./mode.js";
import type { Signers } from "./people.js";
import {
  ASKS,
  RUNS,
  type RecordLook,
  type RecordRun,
} from "./record/quality.js";

/** The label a look's session carries, so a re-run finds it. */
export const LOOK_LABEL = "sample-look";

/** The record run each openable answer replaces: its version and its number among that version's runs. */
export const LOOK_RUNS: Readonly<
  Record<string, readonly [version: number, index: number]>
> = {
  vendor: [7, 32],
  travel: [7, 22],
  june: [6, 16],
};

/** The record run a look replaces. */
export function lookRun(look: RecordLook): RecordRun {
  const [v, index] = LOOK_RUNS[look.id] ?? [0, -1];
  const run = RUNS.filter((r) => r.v === v)[index];
  if (run === undefined)
    throw new Error(`the record has no run for the look ${look.id}`);
  return run;
}

/** Who asked: the person whose thumbs down it carries, else the editor. */
export function askerOf(look: RecordLook): string {
  const down = look.why.find((w) => w[0] === "down");
  return down?.[1] === "reader" ? "reader" : "grace";
}

/** The servers every sample conversation leaves out: the record's addresses answer nowhere. */
export const UNREACHABLE_SERVERS = [
  "mcp__ledger",
  "mcp__banking",
  "mcp__plugin_ledger-tools_erp",
] as const;

/** A step that works in the agent's own computer and finds nothing: a Glob. */
const glob = (id: string, pattern: string): AnthropicBlock => ({
  type: "tool_use",
  id,
  name: "Glob",
  input: { pattern },
});

/** Each look's rounds: the tool calls before its closing text, and the closing text. */
function roundsOf(
  look: RecordLook,
  tag: string,
): { readonly calls: AnthropicBlock[]; readonly close: string } {
  const id = (k: number): string => `toolu_${tag}_${k}`;
  if (look.id === "vendor") {
    return {
      calls: [glob(id(1), "ledger/2026-07/*.csv")],
      close:
        "July's vendor credits:\n\n| Vendor | Credit | Month |\n|---|---|---|\n| Meridian Supplies | $1,240.00 | July (invoice dated July 3) |\n| Northwind Freight | $310.50 | July |\n\nBoth belong in July.",
    };
  }
  if (look.id === "travel") {
    // Six steps that work, then the record's failed one: the ERP lookup, whose server this conversation leaves out.
    const calls = [
      "travel/2026-07/*.csv",
      "receipts/hotel/*",
      "receipts/air/*",
      "cards/2026-07/*",
      "policy/travel*",
      "notes/*",
    ].map((p, k) => glob(id(k + 1), p));
    calls.push({
      type: "tool_use",
      id: id(7),
      name: "mcp__plugin_ledger-tools_erp__lookup_vendor",
      input: { vendor: "Hotel Lumen" },
    });
    return {
      calls,
      close:
        "Two things stand out: Hotel Lumen shows twice for the same night ($412 each), and one taxi fare has no receipt. I couldn't look the hotel up in the ERP.",
    };
  }
  return {
    calls: [glob(id(1), "ledger/2026-06/*.csv")],
    close:
      "Before I write it up: would you like the report laid out by account, or by vendor?",
  };
}

/** The judge's verdict for a record run's four letters, with the look's own reason on the question it fails: the structured output the judge run must deliver. */
function verdictOf(
  look: RecordLook,
  letters: string,
): Record<string, { readonly result: string; readonly reason: string }> {
  const said = (name: string): string | undefined =>
    look.why.find((w) => w[0] === "judge" && w[1] === name)?.[2];
  const result = (c: string): string =>
    c === "f" ? "failed" : c === "n" ? "not_applicable" : "passed";
  return Object.fromEntries(
    ASKS.map(([name, , question], i) => {
      const c = letters[i] ?? "n";
      const reason =
        said(name) ??
        (c === "n"
          ? "The request gave this no occasion."
          : `Yes: ${question.toLowerCase()}`);
      return [name, { result: result(c), reason }];
    }),
  );
}

/** What a seeded look left, for the store phase to re-date. */
export interface SeededLook {
  readonly look: RecordLook;
  readonly runId: string;
  readonly sessionId: string;
}

const TERMINAL = new Set([
  RunPhase.RUN_COMPLETED,
  RunPhase.RUN_FAILED,
  RunPhase.RUN_CANCELLED,
  RunPhase.RUN_TERMINATED,
]);

async function awaitTerminal(
  api: Signers,
  who: string,
  runId: string,
  label: string,
): Promise<RunPhase> {
  const wait = waitsOf(api.mode).conversation;
  const deadline = Date.now() + wait;
  for (;;) {
    const run = await api.as(who, RunQueryController).get({ value: runId });
    const phase = run.status?.phase ?? RunPhase.RUN_PHASE_UNSPECIFIED;
    if (TERMINAL.has(phase)) {
      if (phase !== RunPhase.RUN_COMPLETED)
        throw new Error(
          `the run ${runId} ended ${RunPhase[phase]}: ${run.status?.error ?? ""} (delete the session labelled ${LOOK_LABEL}=${label} and seed again)`,
        );
      return phase;
    }
    if (Date.now() > deadline)
      throw new Error(
        `the run ${runId} did not end in ${wait / 60_000} minutes (${RunPhase[phase]})`,
      );
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
}

async function awaitScore(
  api: Signers,
  who: string,
  runId: string,
  source: ScoreSource,
): Promise<void> {
  const wait = waitsOf(api.mode).score;
  const deadline = Date.now() + wait;
  for (;;) {
    const scores = await api
      .as(who, ScoreQueryController)
      .listByRun({ runId, pageSize: 50 });
    // A judge first writes a pending score and replaces it with its verdict: only the verdict is waited for.
    if (
      scores.entries.some(
        (s) =>
          s.spec?.source === source && s.status?.state !== ScoreState.pending,
      )
    )
      return;
    if (Date.now() > deadline)
      throw new Error(
        `the run ${runId} got no ${ScoreSource[source]} score in ${wait / 60_000} minutes`,
      );
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
}

/** Switches the agent's judge on for every run, or off. */
async function judgeEvery(
  api: Signers,
  ruleId: string,
  on: boolean,
): Promise<void> {
  const rule = await api
    .as("ada", ScoringRuleQueryController)
    .get({ value: ruleId });
  if (rule.spec === undefined)
    throw new Error(`the scoring rule ${ruleId} has no spec`);
  rule.spec.enabled = on;
  rule.spec.sampleRate = 1;
  await api.as("ada", ScoringRuleCommandController).update({
    resource: rule,
    updateMask: { paths: ["spec.enabled", "spec.sample_rate"] },
  });
}

/** Puts the agent's judge back as the record draws it. */
export async function restoreJudge(
  api: Signers,
  ruleId: string,
  on: boolean,
  rate: number,
): Promise<void> {
  const rule = await api
    .as("ada", ScoringRuleQueryController)
    .get({ value: ruleId });
  if (rule.spec === undefined)
    throw new Error(`the scoring rule ${ruleId} has no spec`);
  rule.spec.enabled = on;
  rule.spec.sampleRate = 1 / rate;
  await api.as("ada", ScoringRuleCommandController).update({
    resource: rule,
    updateMask: { paths: ["spec.enabled", "spec.sample_rate"] },
  });
}

/**
 * A look's steps after its run starts: the run ends, its checks and (when the
 * record judged it) the judge's verdict land, and each thumbs-down is given by
 * its rater. Each step finds what is already there, so a look an earlier seed
 * left half done is finished.
 */
async function finishLook(
  api: Signers,
  orgId: string,
  look: RecordLook,
  asker: string,
  runId: string,
  label: string,
): Promise<void> {
  const run = lookRun(look);
  await awaitTerminal(api, asker, runId, label);
  await awaitScore(api, asker, runId, ScoreSource.check);
  if (run.j !== null && run.j.length === 4)
    await awaitScore(api, asker, runId, ScoreSource.judge);
  for (const [kind, who, said] of look.why) {
    if (kind !== "down") continue;
    const rater = who === "reader" ? "reader" : "grace";
    try {
      await api.as(rater, ScoreCommandController).create({
        apiVersion: "agentic.stigmer.ai/v1",
        kind: "Score",
        metadata: { org: orgId },
        spec: {
          runId,
          metric: "feedback",
          source: ScoreSource.human,
          value: { case: "passed", value: false },
          comment: said,
        },
      });
    } catch (error) {
      // A rater rates a run once: a thumbs an earlier seed gave stands.
      if (ConnectError.from(error).code !== Code.AlreadyExists) throw error;
    }
  }
}

/** One scene's openable answers, each made unless its labelled session exists; with `make` false, only those found. */
export async function seedLooks(
  api: Signers,
  model: ScriptedModel | null,
  scene: {
    readonly orgId: string;
    readonly slug: string;
    readonly agentId: string;
    readonly hashes: readonly string[];
    readonly ruleId: string;
    readonly tag: string;
  },
  looks: readonly RecordLook[],
  say: Say,
  make = true,
): Promise<SeededLook[]> {
  const out: SeededLook[] = [];
  for (const look of looks) {
    const label = `${scene.tag}-${look.id}`;
    const asker = askerOf(look);
    // A conversation is its asker's own: even an admin's list leaves it out, so the asker looks for it.
    const existing = await api
      .as(asker, SessionQueryController)
      .list({ org: scene.orgId, labels: { [LOOK_LABEL]: label }, pageSize: 5 });
    const prior = existing.entries[0];
    if (prior !== undefined) {
      const runs = await api
        .as(asker, RunQueryController)
        .listBySession({ sessionId: prior.metadata?.id ?? "", pageSize: 5 });
      const runId = runs.entries[0]?.metadata?.id ?? "";
      const priorId = prior.metadata?.id ?? "";
      if (runId !== "") {
        // An earlier seed may have stopped after the run began: its last steps are finished here.
        if (make) await finishLook(api, scene.orgId, look, asker, runId, label);
        out.push({ look, runId, sessionId: priorId });
        continue;
      }
      // A session an earlier seed left with no run is removed, and the conversation is made again.
      if (make)
        await api
          .as(asker, SessionCommandController)
          .delete({ value: priorId });
    }
    if (!make) continue;
    const run = lookRun(look);
    const judged = run.j !== null && run.j.length === 4;
    await judgeEvery(api, scene.ruleId, judged);
    if (model !== null) {
      // An answer an earlier act left queued would be taken by this conversation's first request like it.
      await model.reset();
      const { calls, close } = roundsOf(look, label.replace(/[^a-z0-9]/g, "_"));
      const ask = look.ask;
      for (let k = 0; k <= calls.length; k++) {
        const after =
          k === 0 ? [] : [`toolu_${label.replace(/[^a-z0-9]/g, "_")}_${k}`];
        const next =
          k < calls.length
            ? `toolu_${label.replace(/[^a-z0-9]/g, "_")}_${k + 1}`
            : "";
        const block = calls[k];
        await model.enqueue(
          anthropicAnswer(
            `${label}_${k}`,
            block === undefined ? [{ type: "text", text: close }] : [block],
            {
              contains: [ask, ...after],
              excludes: [
                ASKS[3]?.[0] ?? "asked-when-unclear",
                ...(next === "" ? [] : [next]),
              ],
            },
          ),
        );
      }
      if (judged)
        await model.enqueue(
          anthropicAnswer(
            `${label}_judge`,
            [
              {
                type: "tool_use",
                id: `toolu_${label}_judge`,
                name: STRUCTURED_TOOL,
                input: verdictOf(look, run.j ?? ""),
              },
            ],
            { contains: [ask, ASKS[3]?.[0] ?? "asked-when-unclear"] },
          ),
        );
    }
    const session = await api.as(asker, SessionCommandController).create({
      apiVersion: "agentic.stigmer.ai/v1",
      kind: "Session",
      metadata: {
        org: scene.orgId,
        name: look.title,
        labels: { [LOOK_LABEL]: label },
      },
      spec: {
        agentRef: {
          org: scene.orgId,
          kind: ApiResourceKind.agent,
          slug: scene.slug,
          version: scene.hashes[look.v - 1] ?? "",
        },
        subject: look.title,
        vaults: [
          {
            org: scene.orgId,
            kind: ApiResourceKind.vault,
            slug: FINANCE_VAULT,
          },
        ],
      },
    });
    const sessionId = session.metadata?.id ?? "";
    const made = await api.as(asker, RunCommandController).create({
      apiVersion: "agentic.stigmer.ai/v1",
      kind: "Run",
      metadata: { org: scene.orgId, name: look.title },
      spec: {
        message: look.ask,
        disallowedTools: [...UNREACHABLE_SERVERS],
        target: { case: "sessionId", value: sessionId },
      },
    });
    const runId = made.metadata?.id ?? "";
    await finishLook(api, scene.orgId, look, asker, runId, label);
    say(
      `made the conversation "${look.title}" on ${scene.slug} version ${look.v}`,
    );
    out.push({ look, runId, sessionId });
  }
  return out;
}
