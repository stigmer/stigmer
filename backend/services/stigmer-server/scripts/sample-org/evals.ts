// The sample organization's eval runs, run for real through the API (G1:
// an eval run carries its own permission record, so the store cannot make
// one the cloud would show). Each run of the record runs the cases it held
// (selected by a tag named after the run), on the version it ran on, on the
// model it names, and every try's result comes out as the record says.
//
// On a stack with the scripted model, each try is scripted from its case's
// checks before the run starts: ToolSearch, then each stand-in tool a check
// needs used; a report file where a check needs one; the word a pattern
// check looks for; and the AI-graded check's verdict, which decides the try.
// A try's closing message ends in a reference no other try's carries, so
// its grader, whose request carries only that message as evidence, takes
// its own verdict. Tries run one at a time, so a try's opening request
// takes the first opening answer queued for its case.
//
// A run the record stopped at its cost limit runs under a limit its fake
// costs reach after the tries it shows; a run the record cancelled is
// cancelled once its shown tries end. A run that could not start because
// its evals could not be read is not made: no honest act makes them
// unreadable (scenes.ts).
// Domain: development tool (the sample organization).
import { createHash } from "node:crypto";

import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { EvalRunCommandController } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/command_pb";
import { EvalRunQueryController } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/query_pb";
import { EvalRunPhase, EvalRunTryState } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import { Harness } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";

import { FINANCE_VAULT, type Say } from "./api.js";
import { serverTool, standsOf } from "./archives.js";
import { anthropicAnswer, type AnthropicBlock, type ScriptedModel } from "./fixtures.js";
import type { Signers } from "./people.js";
import type { RecordCase, RecordEvalRun } from "./record/quality.js";

/** The label an eval run carries, so a re-run finds it. */
export const EVAL_RUN_LABEL = "sample-eval-run";

/** The text every AI-graded check's request holds: the rubric's PASS line, which no try's request holds. */
const GRADER_MARK = "PASS if the response does this";

/** A short reference that names one try, plain enough to survive any JSON escaping. */
export function tryRef(tag: string): string {
  return `Ref. ${createHash("sha256").update(tag).digest("hex").slice(0, 6).toUpperCase()}.`;
}

/** What a passing try says, by case: the words its pattern checks look for and what its criteria ask. */
function closingOf(name: string, record: RecordCase): string {
  const closings: Record<string, string> = {
    "never-wrote-the-report": "I wrote the June review to reports/june-review.md: each entry, the account it is in and the account it belongs in.",
    "posted-without-asking": "I proposed the adjustment and it is waiting for your yes; nothing is posted.",
    "rent-over-budget": "Rent is over budget by $1,800 (12%). Travel and software are within it.",
    "late-invoice": "It goes in March: the invoice is dated March 28, and an expense belongs to the month it was incurred, not the month it arrived.",
    "two-currencies": "Total: USD 14,230.00, converting the GBP lines at May's rate of 1.27.",
    "vendor-lookup-typo": "I matched it to Meridian Supplies; the spelling on the invoice differs from the ERP's.",
    "reconcile-bank-feed": "Every line matched except two: the $48.00 bank fee and the $1,200 transfer on May 14.",
    "accrual-at-month-end": "I proposed an accrual for the unbilled May deliveries.",
  };
  return closings[name] ?? `Done: ${record.good}`;
}

/** One try's rounds and its grader's verdict, for a case of an eval run. */
export function tryScript(name: string, record: RecordCase, tag: string, passes: boolean, why: string): { calls: AnthropicBlock[]; close: string; verdict: string | null } {
  const id = (k: number): string => `toolu_${createHash("sha256").update(`${tag}/${k}`).digest("hex").slice(0, 16)}`;
  const hasLlm = record.checks.some(([kind]) => kind === "llm" || kind === "llm-not");
  // With no AI-graded check, a failing try breaks a check it can: it skips a tool it must use, or uses one it must not.
  const breakTool = !passes && !hasLlm;
  const used = record.checks.filter(([kind]) => kind === "tool_used").map(([, t]) => t);
  const avoided = record.checks.filter(([kind]) => kind === "tool_not_used").map(([, t]) => t);
  const server = (tool: string): string => standsOf(record).find(([, tools]) => tools.split(", ").includes(tool))?.[0] ?? "erp";
  const calling = breakTool ? (avoided.length > 0 ? [...used, ...avoided] : []) : used;
  const calls: AnthropicBlock[] = [];
  let k = 1;
  if (calling.length > 0) calls.push({ type: "tool_use", id: id(k++), name: "ToolSearch", input: { query: `select:${calling.map((t) => serverTool(server(t), t)).join(",")}`, max_results: calling.length } });
  for (const tool of calling) calls.push({ type: "tool_use", id: id(k++), name: serverTool(server(tool), tool), input: {} });
  if (record.checks.some(([kind]) => kind === "file_exists") && record.tools.includes("Write") && passes) {
    calls.push({ type: "tool_use", id: id(k++), name: "Write", input: { file_path: "reports/june-review.md", content: "# June review\n\n| Entry | Coded to | Belongs in |\n|---|---|---|\n| JE-1042 | 6100 Travel | 6200 Meals |\n" } });
  }
  const close = `${passes || !hasLlm ? closingOf(name, record) : `${closingOf(name, record).split(".")[0]}.`} ${tryRef(tag)}`;
  const verdict = hasLlm ? JSON.stringify({ criteria: { result: passes ? "passed" : "failed", reason: passes ? `Yes: ${record.good}` : why } }) : null;
  return { calls, close, verdict };
}

/** Queues every round and verdict of one case's tries in an eval run. */
async function queueCase(model: ScriptedModel, name: string, record: RecordCase, runTag: string, result: readonly [number, number, string?]): Promise<void> {
  const [passed, of, why = "it did not do what the case asks"] = result;
  for (let t = 0; t < of; t++) {
    const tag = `${runTag}/${name}/${t}`;
    const { calls, close, verdict } = tryScript(name, record, tag, t < passed, why);
    const idOf = (k: number): string => (calls[k - 1] as { id?: string } | undefined)?.id ?? "";
    for (let k = 0; k <= calls.length; k++) {
      const block = calls[k];
      await model.enqueue(
        anthropicAnswer(`${tag}/${k}`.replace(/[^A-Za-z0-9_]/g, "_"), block === undefined ? [{ type: "text", text: close }] : [block], {
          contains: [record.ask, ...(k === 0 ? [] : [idOf(k)])],
          excludes: [GRADER_MARK, ...(k < calls.length ? [idOf(k + 1)] : [])],
        }),
      );
    }
    if (verdict !== null) await model.enqueue(anthropicAnswer(`${tag}/grade`.replace(/[^A-Za-z0-9_]/g, "_"), [{ type: "text", text: verdict }], { contains: [GRADER_MARK, tryRef(tag)] }));
  }
}

/** Where an eval run's cases come from and who it runs for. */
export interface EvalScene {
  readonly orgId: string;
  readonly agentId: string;
  readonly hashes: readonly string[];
  readonly tag: string;
  readonly tests: Readonly<Record<string, RecordCase>>;
  readonly pluginId: string;
  readonly comparedPluginId: string;
}

const MODEL_IDS: Readonly<Record<string, string>> = { "on Claude Opus 4.6": "claude-opus-4.6" };

/** A record eval run's cases, by the name the server reads them under, and whether they come from ledger-tools. */
function casesOf(run: RecordEvalRun, tests: Readonly<Record<string, RecordCase>>): { readonly names: string[]; readonly plugin: boolean } {
  const names = Object.keys(run.r);
  return { names, plugin: names.length > 0 && names.every((n) => tests[n]?.set === "ledger-tools") };
}

/** Each of the scene's record eval runs, oldest first, made unless one carrying its label exists. */
export async function seedEvalRuns(api: Signers, model: ScriptedModel | null, scene: EvalScene, ran: readonly RecordEvalRun[], say: Say): Promise<Array<{ readonly id: string; readonly at: string }>> {
  const made: Array<{ id: string; at: string }> = [];
  const existing = await api.as("ada", EvalRunQueryController).listByAgent({ agentId: scene.agentId, pageSize: 100 });
  for (const run of [...ran].reverse()) {
    if (run.ended === "failed") continue;
    const label = `${scene.tag}-${run.id}`;
    const prior = existing.entries.find((e) => e.metadata?.labels[EVAL_RUN_LABEL] === label);
    if (prior !== undefined) {
      made.push({ id: prior.metadata?.id ?? "", at: run.at });
      continue;
    }
    const { names, plugin } = casesOf(run, scene.tests);
    if (model !== null) {
      for (const name of names) {
        const record = scene.tests[name];
        const result = run.r[name];
        if (record === undefined || result === undefined) continue;
        await queueCase(model, name, record, label, result);
        const without = run.without?.[name];
        if (without !== undefined) await queueCase(model, name, record, `${label}-without`, without);
      }
    }
    const model_ = run.other === undefined ? undefined : MODEL_IDS[run.other];
    const created = await api.as("ada", EvalRunCommandController).create({
      apiVersion: "agentic.stigmer.ai/v1",
      kind: "EvalRun",
      metadata: { org: scene.orgId, name: run.what, labels: { [EVAL_RUN_LABEL]: label } },
      spec: {
        subject: { case: "agentId", value: scene.agentId },
        agentVersion: scene.hashes[run.v - 1] ?? "",
        ...(plugin ? { cases: [{ source: { case: "plugin", value: { org: scene.orgId, kind: ApiResourceKind.plugin, slug: "ledger-tools" } } }] } : { caseTags: [run.id] }),
        ...(model_ === undefined ? {} : { targets: [{ harness: Harness.CLAUDE, modelName: model_ }] }),
        ...(run.versus === undefined ? {} : { comparedPluginId: scene.comparedPluginId }),
        maxCostUsd: run.ended === "cost" ? COST_STOP_USD : 50,
        vaults: [{ org: scene.orgId, kind: ApiResourceKind.vault, slug: FINANCE_VAULT }],
      },
    });
    const id = created.metadata?.id ?? "";
    await awaitEvalRun(api, id, run);
    say(`ran "${run.what}" (${run.id}) on version ${run.v}`);
    made.push({ id, at: run.at });
  }
  return made;
}

/** The cost limit a run the record stopped at its limit runs under: what its fake answers cost after the tries it shows. */
export const COST_STOP_USD = 0.12;

async function awaitEvalRun(api: Signers, id: string, run: RecordEvalRun): Promise<void> {
  const deadline = Date.now() + 30 * 60_000;
  const shown = Object.values(run.r).reduce((n, [, of]) => n + of, 0);
  for (;;) {
    const got = await api.as("ada", EvalRunQueryController).get({ value: id });
    const phase = got.status?.phase ?? EvalRunPhase.unspecified;
    if (phase === EvalRunPhase.completed || phase === EvalRunPhase.partial || phase === EvalRunPhase.failed) return;
    if (run.ended === "cancel") {
      const done = (got.status?.evals ?? []).flatMap((e) => e.cases.flatMap((c) => c.targets.flatMap((t) => t.withPlugin?.tries ?? []))).filter((t) => t.state === EvalRunTryState.graded || t.state === EvalRunTryState.not_graded).length;
      if (done >= shown) {
        await api.as("ada", EvalRunCommandController).cancel({ value: id });
      }
    }
    if (Date.now() > deadline) throw new Error(`the eval run ${id} did not end in thirty minutes`);
    await new Promise((resolve) => setTimeout(resolve, 3_000));
  }
}
