/**
 * Runtime verification: a SUB-AGENT that proposes two gated calls in one
 * round, on the durable (sqlite) checkpointer, and a person's answer runs
 * only the call it was given for.
 *
 * A sub-agent's gated calls interrupt inside the parent's one `task`-tool
 * task (`subagent-approval-propagation.test.ts` proves the mechanism for one
 * call), so how many cards that task keeps is the engine's: before
 * `@langchain/langgraph` 1.7.0 a task that raised several interrupts at once
 * saved only the last, from 1.7.0 it saves each, as a root round's Send tasks
 * always did. The resume map is keyed by interrupt id (`hitl.ts`
 * `resolveResumeInput`), and each answer also names the tool call it was given
 * for, which the gate holds it to (`middleware/approval-gate.ts`), so an
 * approval runs the call it names whatever ids the engine mints.
 *
 * Shape under test, as `subagent-approval-propagation.test.ts` builds it: a
 * deepagents PARENT with the checkpointer and `subagents: [worker]`; the
 * worker carries the real ApprovalGate and no checkpointer.
 *
 * The arms:
 *  - on this engine: both cards wait; approving one and rejecting the other
 *    runs exactly the approved call, once;
 *  - across an engine upgrade: a session paused with the worker's two gated
 *    calls, recorded on the engine it names before the upgrade that leaves
 *    it behind, resumes here. The recording saves the cards that engine kept;
 *    the answered call runs once, the unanswered call comes back as a card,
 *    and the turn does not fail;
 *  - an approval that reaches another call's interrupt is refused unrun.
 *
 * Recording a fixture (only on the engine that is about to be left behind,
 * before its upgrade lands; the same switch as the root net,
 * `hermetic/resume-across-engine-upgrade.test.ts`):
 *   RECORD_ENGINE_UPGRADE_FIXTURE=1 npx vitest run src/activities/execute-deep-agent/__tests__/subagent-parallel-gates.test.ts -t "records the paused session"
 * (the other arms are this engine's, and the filter leaves them out). The
 * fixture's name never matches the root net's prefix, so that net does not
 * read it.
 */

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { HumanMessage, ToolMessage } from "@langchain/core/messages";
import { tool } from "@langchain/core/tools";
import { z } from "zod";
import { Command } from "@langchain/langgraph";
import { createDeepAgent, StateBackend } from "deepagents";
import { createApprovalGateMiddleware } from "../../../middleware/approval-gate.js";
import { MISDIRECTED_MESSAGE } from "../../../shared/approval-policy.js";
import { McpToolIndex } from "../../../shared/mcp-tool-names.js";
import { SqliteCheckpointSaver } from "../../../shared/checkpointer/sqlite-saver.js";
import { ApprovalAction } from "../../../gen/turn/ai/stigmer/runner/turn/v1/enum_pb.js";
import { resolveResumeInput, type GraphStateSnapshot } from "../hitl.js";
import { ScriptedModel, readPendingInterrupts, type ScriptSelector } from "../__test-utils__/scripted-model.js";
import {
  engineVersions,
  installedVersion,
  loadRows,
  readRows,
  type CheckpointRow,
  type WriteRow,
} from "../__test-utils__/paused-session-fixture.js";

const FIXTURE_DIR = join(dirname(fileURLToPath(import.meta.url)), "hermetic", "fixtures");
const FIXTURE_PREFIX = "paused-session.subagent-parallel-gates.deepagents-";
const RECORDING = process.env.RECORD_ENGINE_UPGRADE_FIXTURE === "1";
const THREAD_ID = "thread-subagent-parallel-gates";

const WRITE_A = { name: "overwrite_file", args: { path: "/a.txt", content: "a" }, id: "write_a" };
const WRITE_B = { name: "overwrite_file", args: { path: "/b.txt", content: "b" }, id: "write_b" };
const PATH_OF: Readonly<Record<string, string>> = { [WRITE_A.id]: WRITE_A.args.path, [WRITE_B.id]: WRITE_B.args.path };

/** The worker (its bound tools hold the gated `overwrite_file`) writes two files at once; the parent delegates. */
const roleScript: ScriptSelector = (toolNames) =>
  toolNames.includes("overwrite_file")
    ? { toolCalls: [WRITE_A, WRITE_B], done: "worker done" }
    : { toolCalls: [{ name: "task", args: { description: "write both files", subagent_type: "worker" }, id: "task_1" }], done: "parent done" };

/** A session paused with the worker's two gated calls, and the cards its engine kept. */
interface SubagentPausedFixture {
  readonly recordedWith: Readonly<Record<string, string>>;
  readonly threadId: string;
  readonly checkpoints: readonly CheckpointRow[];
  readonly writes: readonly WriteRow[];
  /** The tool calls whose cards the recording engine saved, in the order it reported them. */
  readonly cards: readonly string[];
}

const scratch = mkdtempSync(join(tmpdir(), "subagent-parallel-gates-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
let dbSeq = 0;
const freshDbPath = (): string => join(scratch, `checkpoints-${++dbSeq}.db`);

/** The parent over a sqlite checkpoint file, and the paths the worker wrote, one entry per run. */
async function buildParent(dbPath: string) {
  const written: string[] = [];
  const results: string[] = [];
  const overwriteFile = tool(
    async ({ path }) => {
      written.push(path);
      return `wrote ${path}`;
    },
    { name: "overwrite_file", description: "overwrite a file at a path", schema: z.object({ path: z.string(), content: z.string() }) },
  );
  const worker = await createDeepAgent({
    model: new ScriptedModel(roleScript),
    tools: [overwriteFile],
    middleware: [
      // Outside the gate, so it reads what the gate answers.
      {
        name: "ResultTap",
        wrapToolCall: async (request: unknown, handler: (r: unknown) => Promise<unknown>) => {
          const out = await handler(request);
          if (out instanceof ToolMessage) results.push(String(out.content));
          return out;
        },
      },
      createApprovalGateMiddleware({ mcpDefault: { destructive: new Set(), unlisted: new Set<string>(), leasedServers: new Set() }, mcpIndex: McpToolIndex.EMPTY }),
    ],
    backend: new StateBackend(),
    generalPurposeAgent: false,
  } as unknown as Parameters<typeof createDeepAgent>[0]);
  const parent = await createDeepAgent({
    model: new ScriptedModel(roleScript),
    checkpointer: new SqliteCheckpointSaver(dbPath) as never,
    backend: new StateBackend(),
    subagents: [{ name: "worker", description: "writes files", runnable: worker as never }],
  } as unknown as Parameters<typeof createDeepAgent>[0]);
  const config = { configurable: { thread_id: THREAD_ID }, recursionLimit: 50 };
  const state = async () => (await parent.getState(config)) as unknown as GraphStateSnapshot;
  return { parent, config, state, written, results };
}

/** Answer the waiting cards as the turn's resume does, from decisions keyed by tool-call id. */
async function answer(p: Awaited<ReturnType<typeof buildParent>>, decisions: ReadonlyMap<string, ApprovalAction>): Promise<void> {
  const resume = resolveResumeInput(decisions, await p.state());
  if (!resume.isResumeFromApproval) throw new Error("expected an approval resume");
  await p.parent.invoke(resume.graphInput, p.config);
}

function committedFixtures(): string[] {
  if (!existsSync(FIXTURE_DIR)) return [];
  return readdirSync(FIXTURE_DIR).filter((f) => f.startsWith(FIXTURE_PREFIX) && f.endsWith(".json")).sort();
}

describe("a sub-agent's two gated calls at once", () => {
  it.runIf(RECORDING)("records the paused session on the installed engine", async () => {
    const target = join(FIXTURE_DIR, `${FIXTURE_PREFIX}${installedVersion("deepagents")}.langgraph-${installedVersion("@langchain/langgraph")}.json`);
    expect(existsSync(target), `${target} is frozen; a fixture is recorded once, on the engine it names`).toBe(false);

    const dbPath = freshDbPath();
    const p = await buildParent(dbPath);
    await p.parent.invoke({ messages: [new HumanMessage({ content: "go" })] }, p.config);
    const cards = readPendingInterrupts(await p.state()).map((c) => c.toolCallId);
    expect(p.written, "nothing gated ran").toEqual([]);
    expect(cards.length, "the session paused on at least one card").toBeGreaterThanOrEqual(1);
    for (const id of cards) expect([WRITE_A.id, WRITE_B.id]).toContain(id);

    const fixture: SubagentPausedFixture = { recordedWith: engineVersions(), threadId: THREAD_ID, ...readRows(dbPath), cards };
    mkdirSync(FIXTURE_DIR, { recursive: true });
    writeFileSync(target, JSON.stringify(fixture, null, 2) + "\n");
  });

  it("keeps both cards, and approving one and rejecting the other runs exactly the approved call, once", async () => {
    const p = await buildParent(freshDbPath());
    await p.parent.invoke({ messages: [new HumanMessage({ content: "go" })] }, p.config);
    expect(readPendingInterrupts(await p.state()).map((c) => c.toolCallId).sort()).toEqual([WRITE_A.id, WRITE_B.id]);
    expect(p.written).toEqual([]);

    await answer(p, new Map([[WRITE_A.id, ApprovalAction.APPROVE], [WRITE_B.id, ApprovalAction.REJECT]]));

    expect(p.written, "the approved call ran once; the rejected one never").toEqual([WRITE_A.args.path]);
    expect(readPendingInterrupts(await p.state())).toEqual([]);
  });

  it("refuses unrun an approval that reaches another call's interrupt", async () => {
    const p = await buildParent(freshDbPath());
    await p.parent.invoke({ messages: [new HumanMessage({ content: "go" })] }, p.config);
    const cards = readPendingInterrupts(await p.state());
    const a = cards.find((c) => c.toolCallId === WRITE_A.id);
    const b = cards.find((c) => c.toolCallId === WRITE_B.id);
    if (!a || !b) throw new Error("expected both cards");

    // Each interrupt receives the answer given for the OTHER call.
    await p.parent.invoke(
      new Command({ resume: { [a.interruptId]: { action: "approve", tool_call_id: WRITE_B.id }, [b.interruptId]: { action: "approve", tool_call_id: WRITE_A.id } } }),
      p.config,
    );

    expect(p.written, "no call ran on an answer given for another").toEqual([]);
    expect(p.results).toEqual([MISDIRECTED_MESSAGE, MISDIRECTED_MESSAGE]);
  });

  describe.each(committedFixtures())("%s", (file) => {
    const fixture = JSON.parse(readFileSync(join(FIXTURE_DIR, file), "utf8")) as SubagentPausedFixture;

    it("resumes on this engine: the answered call runs once, the unanswered one comes back as a card", async () => {
      const dbPath = freshDbPath();
      await loadRows(dbPath, fixture);
      const p = await buildParent(dbPath);
      const saved = readPendingInterrupts(await p.state()).map((c) => c.toolCallId);
      expect(saved, "the cards the old engine saved").toEqual(fixture.cards);

      const answered = fixture.cards[0]!;
      const unanswered = [WRITE_A.id, WRITE_B.id].filter((id) => id !== answered);
      await answer(p, new Map([[answered, ApprovalAction.APPROVE]]));

      expect(p.written, "the answered call ran once, and no other").toEqual([PATH_OF[answered]]);
      expect(readPendingInterrupts(await p.state()).map((c) => c.toolCallId).sort(), "the unanswered call waits on its own card").toEqual(unanswered);

      await answer(p, new Map(unanswered.map((id) => [id, ApprovalAction.APPROVE])));
      expect(p.written.slice().sort(), "each call ran exactly once").toEqual([WRITE_A.args.path, WRITE_B.args.path]);
      expect(readPendingInterrupts(await p.state())).toEqual([]);
    });
  });
});
