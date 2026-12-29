/**
 * the Stigmer harness's capability flags — the facts about the
 * LangGraph engine the turn runtime branches on, declared once, and the
 * facts every harness shares, as this one meets them
 * (`harness/capabilities.ts` has the matrix and the meaning of each).
 *
 *  - The approval pause: the approval gate (`middleware/approval-gate.ts`)
 *    calls LangGraph's `interrupt()` at a gated tool; the graph checkpoints
 *    and stops, and the adapter resumes it with a `Command(resume)` carrying
 *    the decisions (`hitl.ts`). No engine re-run, no exact-apply.
 *  - The state id: the thread id is the runtime's, minted from the session
 *    before the first turn (`ensure-thread.ts`), and the runtime's
 *    reinvocation fact is the persisted transcript.
 *  - A system prompt: instructions, skills, input files and standing context
 *    ride `createDeepAgent`'s `systemPrompt` (`prompt-builder.ts`).
 *  - Sub-agents as compiled sub-graphs (`subagent-transformer.ts`), each
 *    with its own mounted skills from the runtime (`TurnSkills.bySubAgent`).
 *  - Tool restriction by the agent's tool lists: the tool-scope middleware
 *    (`middleware/tool-scope.ts`) hides every out-of-scope tool from each
 *    model call and refuses a call to one, on the parent and every sub-agent.
 *  - PNG, JPEG, WebP and GIF inline (`shared/attachment-vision.ts`), each
 *    sent as it is, so one the provider would refuse is held back first.
 *  - File review under the `stigmer` harness id with nothing excluded:
 *    this harness writes no transient file into the repo (the `.stigmer`
 *    link is the runtime's, created before its baseline pin and git-excluded
 *    at provision). The capture is the runtime's (`harness/capture.ts`,
 *    since #1096); this harness binds its `CasCaptureObserver`'s snapshot as the
 *    runtime's CAS observations (`turn.ts`).
 *  - Sub-agents stream: a sub-graph runs under the parent's config and its
 *    events reach the parent's stream tagged with its namespace
 *    (`translator.ts`), so the sub-agent's own calls are the open operations.
 */

import { Harness } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";

import type { HarnessCapabilities } from "../../harness/capabilities.js";
import { DEEP_AGENT_VISION_PROFILE } from "../../shared/attachment-vision.js";

/** The harness id stamped on this harness's file-review ledger events: its one word. */
export const STIGMER_HARNESS_ID = "stigmer";

export const DEEP_AGENT_CAPABILITIES: HarnessCapabilities = {
  harness: Harness.STIGMER,
  subAgents: true,
  runsHooks: true,
  visionProfile: DEEP_AGENT_VISION_PROFILE,
  fileReview: { harnessId: STIGMER_HARNESS_ID, excludePaths: [] },
  // deepagents' summarizer, under the runner's wrapper, on the turn's model
  // (middleware/compaction.ts).
  contextCompaction: "runner-summarizer",
};
