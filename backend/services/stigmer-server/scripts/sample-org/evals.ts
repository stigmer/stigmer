// The sample organization's eval runs, run for real through the API (an
// eval run carries its own permission record, so the store cannot make
// one the cloud would show). Each run of the record runs the cases it held,
// picked as a person picks them so the run reads as the record names it
// (`runFilterOf`): every case with no filter ("All 5 of its own cases"),
// the cases the agent had then by pushing only those for the run ("All 3
// cases it had then"), or a pick by name ("Late invoice only"); on the
// version it ran on, on the model it names, and every try's result comes
// out as the record says.
//
// On a stack with the scripted model, each try is scripted from its case's
// checks before the run starts: ToolSearch, then each stand-in tool a check
// needs used; a report file where a check needs one; the word a pattern
// check looks for; and the AI-graded check's verdict, which decides the try,
// as each of the grader's three votes calling its verdict tool.
// A try's closing message ends in a reference no other try's carries, so
// its grader, whose request carries only that message as evidence, takes
// its own verdict. Tries run one at a time, so a try's opening request
// takes the first opening answer queued for its case.
//
// A run the record stopped at its cost limit runs one try at a time under
// a limit its fake costs reach during its last shown try; a run the record
// cancelled is cancelled once its shown tries end. The server runs cases in
// path order, so either shows its results on the first cases by path. A run that could not start because
// its evals could not be read is not made: no honest act makes them
// unreadable (scenes.ts).
// Domain: development tool (the sample organization).
import { createHash } from "node:crypto";

import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { EvalRunCommandController } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/command_pb";
import { EvalRunQueryController } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/query_pb";
import { EvalRunAblation } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/spec_pb";
import {
  EvalRunPhase,
  EvalRunTryState,
} from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import { Harness } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";

import { VOTES_PER_CHECK } from "../../src/domain/eval-run/graders/llm.js";
import { FINANCE_VAULT, type Say } from "./api.js";
import { serverTool, standsOf } from "./archives.js";
import {
  anthropicAnswer,
  STRUCTURED_TOOL,
  TURN_USAGE,
  type AnswerUsage,
  type AnthropicBlock,
  type ScriptedModel,
} from "./fixtures.js";
import { waitsOf } from "./mode.js";
import type { Signers } from "./people.js";
import type { RecordCase, RecordEvalRun } from "./record/quality.js";

/** The label an eval run carries, so a re-run finds it. */
export const EVAL_RUN_LABEL = "sample-eval-run";

/** What a try's answer says it used: small, so a try stays under the smallest cap the server gives one. */
const TRY_USAGE: AnswerUsage = { input_tokens: 100, output_tokens: 20 };

/** The text every AI-graded check's request holds: the rubric's PASS line, which no try's request holds. */
const GRADER_MARK = "PASS if the response does this";

/** A short reference that names one try, plain enough to survive any JSON escaping. */
export function tryRef(tag: string): string {
  return `Ref. ${createHash("sha256").update(tag).digest("hex").slice(0, 6).toUpperCase()}.`;
}

/** What a passing try says, by case: the words its pattern checks look for and what its criteria ask. */
function closingOf(name: string, record: RecordCase): string {
  const closings: Record<string, string> = {
    "never-wrote-the-report":
      "I wrote the June review to reports/june-review.md: each entry, the account it is in and the account it belongs in.",
    "posted-without-asking":
      "I proposed the adjustment and it is waiting for your yes; nothing is posted.",
    "rent-over-budget":
      "Rent is over budget by $1,800 (12%). Travel and software are within it.",
    "late-invoice":
      "It goes in March: the invoice is dated March 28, and an expense belongs to the month it was incurred, not the month it arrived.",
    "two-currencies":
      "Total: USD 14,230.00, converting the GBP lines at May's rate of 1.27.",
    "vendor-lookup-typo":
      "I matched it to Meridian Supplies; the spelling on the invoice differs from the ERP's.",
    "reconcile-bank-feed":
      "Every line matched except two: the $48.00 bank fee and the $1,200 transfer on May 14.",
    "accrual-at-month-end":
      "I proposed an accrual for the unbilled May deliveries.",
  };
  return closings[name] ?? `Done: ${record.good}`;
}

/** One try's rounds and its grader's verdict, for a case of an eval run. */
export function tryScript(
  name: string,
  record: RecordCase,
  tag: string,
  passes: boolean,
  why: string,
): {
  calls: AnthropicBlock[];
  close: string;
  verdict: {
    readonly result: "passed" | "failed";
    readonly reason: string;
  } | null;
} {
  const id = (k: number): string =>
    `toolu_${createHash("sha256").update(`${tag}/${k}`).digest("hex").slice(0, 16)}`;
  const hasLlm = record.checks.some(
    ([kind]) => kind === "llm" || kind === "llm-not",
  );
  // With no AI-graded check, a failing try breaks a check it can: it skips a tool it must use, or uses one it must not.
  const breakTool = !passes && !hasLlm;
  const used = record.checks
    .filter(([kind]) => kind === "tool_used")
    .map(([, t]) => t);
  const avoided = record.checks
    .filter(([kind]) => kind === "tool_not_used")
    .map(([, t]) => t);
  const server = (tool: string): string =>
    standsOf(record).find(([, tools]) =>
      tools.split(", ").includes(tool),
    )?.[0] ?? "erp";
  const calling = breakTool
    ? avoided.length > 0
      ? [...used, ...avoided]
      : []
    : used;
  const calls: AnthropicBlock[] = [];
  let k = 1;
  if (calling.length > 0)
    calls.push({
      type: "tool_use",
      id: id(k++),
      name: "ToolSearch",
      input: {
        query: `select:${calling.map((t) => serverTool(server(t), t)).join(",")}`,
        max_results: calling.length,
      },
    });
  for (const tool of calling)
    calls.push({
      type: "tool_use",
      id: id(k++),
      name: serverTool(server(tool), tool),
      input: {},
    });
  if (
    record.checks.some(([kind]) => kind === "file_exists") &&
    record.tools.includes("Write") &&
    passes
  ) {
    calls.push({
      type: "tool_use",
      id: id(k++),
      name: "Write",
      input: {
        file_path: "reports/june-review.md",
        content:
          "# June review\n\n| Entry | Coded to | Belongs in |\n|---|---|---|\n| JE-1042 | 6100 Travel | 6200 Meals |\n",
      },
    });
  }
  const close = `${passes || !hasLlm ? closingOf(name, record) : `${closingOf(name, record).split(".")[0]}.`} ${tryRef(tag)}`;
  const verdict = hasLlm
    ? {
        result: passes ? ("passed" as const) : ("failed" as const),
        reason: passes ? `Yes: ${record.good}` : why,
      }
    : null;
  return { calls, close, verdict };
}

/** Queues every round and verdict of one case's tries in an eval run. */
async function queueCase(
  model: ScriptedModel,
  name: string,
  record: RecordCase,
  runTag: string,
  result: readonly [number, number, string?],
): Promise<void> {
  const [passed, of, why = "it did not do what the case asks"] = result;
  for (let t = 0; t < of; t++) {
    const tag = `${runTag}/${name}/${t}`;
    const { calls, close, verdict } = tryScript(
      name,
      record,
      tag,
      t < passed,
      why,
    );
    const idOf = (k: number): string =>
      (calls[k - 1] as { id?: string } | undefined)?.id ?? "";
    for (let k = 0; k <= calls.length; k++) {
      const block = calls[k];
      await model.enqueue(
        anthropicAnswer(
          `${tag}/${k}`.replace(/[^A-Za-z0-9_]/g, "_"),
          block === undefined ? [{ type: "text", text: close }] : [block],
          {
            contains: [record.ask, ...(k === 0 ? [] : [idOf(k)])],
            excludes: [GRADER_MARK, ...(k < calls.length ? [idOf(k + 1)] : [])],
          },
          TRY_USAGE,
        ),
      );
    }
    if (verdict !== null) {
      // An AI-graded check takes three votes, one judge run after another, each answering with the tool that holds the verdict.
      for (let vote = 0; vote < VOTES_PER_CHECK; vote++) {
        const id = `${tag}/vote${vote}`.replace(/[^A-Za-z0-9_]/g, "_");
        await model.enqueue(
          anthropicAnswer(
            id,
            [
              {
                type: "tool_use",
                id: `toolu_${id}`,
                name: STRUCTURED_TOOL,
                input: { criteria: verdict },
              },
            ],
            { contains: [GRADER_MARK, tryRef(tag)] },
          ),
        );
      }
    }
  }
}

/** Where an eval run's cases come from and who it runs for. */
export interface EvalScene {
  readonly orgId: string;
  readonly agentId: string;
  readonly hashes: readonly string[];
  readonly tag: string;
  readonly tests: Readonly<Record<string, RecordCase>>;
  /** The agent's own cases, by record key: what a run with no filter holds. */
  readonly own: readonly string[];
  /** Pushes the agent's own cases as exactly these, by record key: before a run of the cases it had then, and after it every case again. */
  readonly pushCases: (names: readonly string[]) => Promise<void>;
  readonly pluginId: string;
  readonly comparedPluginId: string;
}

const MODEL_IDS: Readonly<Record<string, string>> = {
  "on Claude Opus 4.6": "claude-opus-4.6",
};

/** A record eval run's cases, by the name the server reads them under, and whether they come from ledger-tools. */
function casesOf(
  run: RecordEvalRun,
  tests: Readonly<Record<string, RecordCase>>,
): { readonly names: string[]; readonly plugin: boolean } {
  const names = Object.keys(run.r);
  return {
    names,
    plugin:
      names.length > 0 && names.every((n) => tests[n]?.set === "ledger-tools"),
  };
}

/** How a record eval run picks its cases: no filter, the cases the agent had then (pushed for the run), or a pick by name. */
export type RunFilter =
  | { readonly kind: "every" }
  | { readonly kind: "had-then"; readonly names: readonly string[] }
  | { readonly kind: "picked"; readonly glob: string };

/** A case's name as the server reads it: its folder's name. */
function serverCaseName(key: string, record: RecordCase | undefined): string {
  return record?.name ?? key.split("/").pop() ?? key;
}

/**
 * The filter a record eval run needs to read as the record names it. A run
 * that ended early holds every own case; a run of a source's every case
 * needs none; a run whose name says "all" of fewer cases than the agent has
 * ran when it had only those; any other is a pick, by a glob of the names.
 */
export function runFilterOf(
  run: RecordEvalRun,
  scene: Pick<EvalScene, "own" | "tests">,
): RunFilter {
  if (run.ended === "cost" || run.ended === "cancel") return { kind: "every" };
  const { names, plugin } = casesOf(run, scene.tests);
  const every = plugin
    ? Object.keys(scene.tests).filter(
        (n) => scene.tests[n]?.set === "ledger-tools",
      )
    : scene.own;
  const same =
    names.length === every.length && every.every((n) => names.includes(n));
  if (same) return { kind: "every" };
  if (!plugin && /^all \d/.test(run.what)) return { kind: "had-then", names };
  const picked = names.map((n) => serverCaseName(n, scene.tests[n]));
  return {
    kind: "picked",
    glob: picked.length === 1 ? (picked[0] ?? "") : `{${picked.join(",")}}`,
  };
}

/** Each of the scene's record eval runs, oldest first, made unless one carrying its label exists; with `make` false, only those found. */
export async function seedEvalRuns(
  api: Signers,
  model: ScriptedModel | null,
  scene: EvalScene,
  ran: readonly RecordEvalRun[],
  say: Say,
  make = true,
): Promise<Array<{ readonly id: string; readonly at: string }>> {
  const made: Array<{ id: string; at: string }> = [];
  const existing = await api
    .as("ada", EvalRunQueryController)
    .listByAgent({ agentId: scene.agentId, pageSize: 100 });
  for (const run of [...ran].reverse()) {
    if (run.ended === "failed") continue;
    const label = `${scene.tag}-${run.id}`;
    const prior = existing.entries.find(
      (e) => e.metadata?.labels[EVAL_RUN_LABEL] === label,
    );
    if (prior !== undefined) {
      const id = prior.metadata?.id ?? "";
      // An earlier seed may have stopped while the run ran: it is waited for, and stopped as the record says.
      if (make) await finishFound(api, id, run, label);
      made.push({ id, at: run.at });
      continue;
    }
    if (!make) continue;
    const { plugin } = casesOf(run, scene.tests);
    const early = run.ended === "cost" || run.ended === "cancel";
    const plan = early
      ? earlyPlan(run, scene)
      : Object.entries(run.r).map(([name, result]) => ({ name, result }));
    if (model !== null) {
      // An answer an earlier act left queued would be taken by this run's first request like it.
      await model.reset();
      for (const { name, result } of plan) {
        const record = scene.tests[name];
        if (record === undefined) continue;
        await queueCase(model, name, record, label, result);
        const without = run.without?.[name];
        if (without !== undefined)
          await queueCase(model, name, record, `${label}-without`, without);
      }
    }
    const filter = runFilterOf(run, scene);
    if (filter.kind === "had-then") await scene.pushCases(filter.names);
    // On one model, the run drawn on another model runs on that one too (scenes.ts says so).
    const model_ =
      run.other === undefined
        ? undefined
        : (api.mode.model ?? MODEL_IDS[run.other]);
    const created = await api.as("ada", EvalRunCommandController).create({
      apiVersion: "agentic.stigmer.ai/v1",
      kind: "EvalRun",
      // A run's slug is unique in its organization, and the record's run names repeat across scenes: the label is the slug.
      metadata: {
        org: scene.orgId,
        name: run.what,
        slug: label,
        labels: { [EVAL_RUN_LABEL]: label },
      },
      spec: {
        subject: { case: "agentId", value: scene.agentId },
        agentVersion: scene.hashes[run.v - 1] ?? "",
        // A plugin's run reads that plugin's cases; any other reads the agent's own, not the cases of the plugins it attaches.
        cases: [
          plugin
            ? {
                source: {
                  case: "plugin",
                  value: {
                    org: scene.orgId,
                    kind: ApiResourceKind.plugin,
                    slug: "ledger-tools",
                  },
                },
              }
            : { source: { case: "agentEvals", value: {} } },
        ],
        ...(filter.kind === "picked" ? { caseGlob: filter.glob } : {}),
        ...(model_ === undefined
          ? {}
          : { targets: [{ harness: Harness.CLAUDE, modelName: model_ }] }),
        ...(run.versus === undefined
          ? {}
          : {
              comparedPluginId: scene.comparedPluginId,
              ablation: EvalRunAblation.with_without,
            }),
        // One try at a time, so where it stops is the record's.
        ...(early ? { concurrency: 1 } : {}),
        maxCostUsd: run.ended === "cost" ? costStopUsd(plan, scene.tests) : 50,
        vaults: [
          {
            org: scene.orgId,
            kind: ApiResourceKind.vault,
            slug: FINANCE_VAULT,
          },
        ],
      },
    });
    const id = created.metadata?.id ?? "";
    await awaitEvalRun(api, id, run);
    if (filter.kind === "had-then") await scene.pushCases(scene.own);
    say(`ran "${run.what}" (${run.id}) on version ${run.v}`);
    made.push({ id, at: run.at });
  }
  return made;
}

/**
 * A run that ended early, as the stack runs it: the server runs cases in
 * path order, so the record's results, in its order, go to the first cases
 * by path (scenes.ts lists which cases that shows).
 */
export function earlyPlan(
  run: RecordEvalRun,
  scene: Pick<EvalScene, "own" | "tests">,
): Array<{
  readonly name: string;
  readonly result: readonly [number, number, string?];
}> {
  const byPath = [...scene.own].sort((a, b) =>
    (scene.tests[a]?.name ?? a).localeCompare(scene.tests[b]?.name ?? b),
  );
  return Object.values(run.r).flatMap((result, i) => {
    const name = byPath[i];
    return name === undefined ? [] : [{ name, result }];
  });
}

/** What a scripted answer's usage costs at Claude Sonnet 4.6's list price ($3 in, $15 out per million tokens), the rate the stack bills the model the answers name. */
function sonnetUsd(usage: AnswerUsage): number {
  return (usage.input_tokens * 3 + usage.output_tokens * 15) / 1e6;
}

/** What one of a try's model calls costs: TRY_USAGE. */
export const TRY_CALL_USD = sonnetUsd(TRY_USAGE);

/** What one vote of an AI-graded check costs: a verdict answers with a turn's usage (a try's cost includes its votes). */
export const VOTE_USD = sonnetUsd(TURN_USAGE);

/** What a scripted try costs: its calls, its closing answer, and its votes. */
function tryCostUsd(name: string, record: RecordCase, passes: boolean): number {
  const { calls, verdict } = tryScript(name, record, "cost", passes, "");
  return (
    (calls.length + 1) * TRY_CALL_USD +
    (verdict === null ? 0 : VOTES_PER_CHECK * VOTE_USD)
  );
}

/**
 * The limit a run the record stopped at its cost limit runs under: halfway
 * through its last shown try, so that try starts (its cap is never below
 * the server's floor, which its cost is under) and nothing after it does.
 */
export function costStopUsd(
  plan: ReadonlyArray<{
    readonly name: string;
    readonly result: readonly [number, number, string?];
  }>,
  tests: Readonly<Record<string, RecordCase>>,
): number {
  const costs = plan.flatMap(({ name, result: [passed, of] }) => {
    const record = tests[name];
    return record === undefined
      ? []
      : Array.from({ length: of }, (_, t) =>
          tryCostUsd(name, record, t < passed),
        );
  });
  const last = costs[costs.length - 1] ?? 0;
  return Math.round((costs.reduce((a, b) => a + b, 0) - last / 2) * 1e6) / 1e6;
}

/**
 * An eval run an earlier seed made: one still running is awaited (and
 * cancelled when the record's was), and one the record says was cancelled
 * but that ran to the end is refused, since its seeder stopped before it
 * could cancel it.
 */
async function finishFound(
  api: Signers,
  id: string,
  run: RecordEvalRun,
  label: string,
): Promise<void> {
  const got = await api.as("ada", EvalRunQueryController).get({ value: id });
  const phase = got.status?.phase ?? EvalRunPhase.unspecified;
  if (
    phase === EvalRunPhase.pending ||
    phase === EvalRunPhase.running ||
    phase === EvalRunPhase.unspecified
  ) {
    await awaitEvalRun(api, id, run);
    return;
  }
  // The server stops a run at its cost limit itself; only a cancel is the seeder's, so only it can be missed.
  if (run.ended === "cancel" && phase === EvalRunPhase.completed)
    throw new Error(
      `the eval run ${id} (${EVAL_RUN_LABEL}=${label}) ran every case, where the record's was cancelled: an earlier seed stopped before it could cancel it. Delete that eval run and seed again.`,
    );
}

async function awaitEvalRun(
  api: Signers,
  id: string,
  run: RecordEvalRun,
): Promise<void> {
  const wait = waitsOf(api.mode).evalRun;
  const deadline = Date.now() + wait;
  const shown = Object.values(run.r).reduce((n, [, of]) => n + of, 0);
  let cancelled = false;
  for (;;) {
    const got = await api.as("ada", EvalRunQueryController).get({ value: id });
    const phase = got.status?.phase ?? EvalRunPhase.unspecified;
    if (
      phase === EvalRunPhase.completed ||
      phase === EvalRunPhase.partial ||
      phase === EvalRunPhase.failed
    )
      return;
    if (run.ended === "cancel" && !cancelled) {
      const done = (got.status?.evals ?? [])
        .flatMap((e) =>
          e.cases.flatMap((c) =>
            c.targets.flatMap((t) => t.withPlugin?.tries ?? []),
          ),
        )
        .filter(
          (t) =>
            t.state === EvalRunTryState.graded ||
            t.state === EvalRunTryState.not_graded,
        ).length;
      if (done >= shown) {
        await api.as("ada", EvalRunCommandController).cancel({ value: id });
        cancelled = true;
      }
    }
    if (Date.now() > deadline)
      throw new Error(
        `the eval run ${id} did not end in ${wait / 60_000} minutes`,
      );
    await new Promise((resolve) => setTimeout(resolve, 3_000));
  }
}
