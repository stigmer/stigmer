/**
 * Replay determinism gate — the go-forward discipline:
 * committed histories from released workflow code must replay green on
 * the CURRENT code. A red run here means a change to the workflow's
 * logic is NOT replay-safe for in-flight executions: gate it with
 * patched()/deprecatePatch(), never regenerate the histories (regenerate
 * only when no producing release is still supported).
 *
 * Fully local: replay needs no Temporal server, so this gate runs in the
 * plain vitest suite (and the ci.stigmer-server workflow) on every
 * change. Histories are captured by scripts/capture-replay-histories.ts
 * (mock payloads only).
 */
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import proto from "@temporalio/proto";
import { Worker } from "@temporalio/worker";
import { describe, expect, it } from "vitest";

const HISTORY_DIR = fileURLToPath(
  new URL("./replay-histories", import.meta.url),
);
const WORKFLOWS_PATH = fileURLToPath(
  new URL("../workflows/index.ts", import.meta.url),
);

const historyFiles = readdirSync(HISTORY_DIR).filter((name) =>
  name.endsWith(".json"),
);

describe("invoke-agent-execution replay determinism", () => {
  it("has committed histories to replay (the gate cannot be empty)", () => {
    // One history per scenario of scripts/capture-replay-histories.ts: a
    // completed turn, a HITL approval cycle, a pause and resume, a failure
    // the runner reported, a user's cancel, a drained turn recovered, a
    // drained turn that continued, a Claude turn's HITL cycle on the
    // deterministic-state flow, a CLOUD turn that waited for a sandbox
    // with room (the first history past a patch marker), and a CLOUD
    // turn's approval and pause past the second marker, the ask before it
    // carries on (hitl-approval-reensured, pause-resume-reensured). Two
    // more were recorded from those scenarios' driving on the workflow
    // before the ask existed (cloud-hitl-approval, cloud-pause-resume), so
    // a CLOUD turn in flight across that change keeps its recorded path.
    // And a CLOUD turn whose ensure answered `not_carried` (stigmer#1843):
    // ended past the third marker (sandbox-not-carried), and gone on to the
    // runner on the workflow before that end existed
    // (sandbox-not-carried-went-on). And a CLOUD turn whose sandbox was
    // killed for its memory (stigmer#3347): ended at its recovery's ask
    // past the fourth marker (sandbox-out-of-memory), asked again at its
    // first ask (sandbox-out-of-memory-asked-again), and gone on to the
    // runner on the workflow before that end existed
    // (sandbox-out-of-memory-went-on). And a quick answer then a slow one
    // (stigmer#3637): recorded on the workflow before a wait took only an
    // answer that arrived after its read began, where the slow ask skipped
    // its wait (hitl-quick-then-slow), and past the fifth marker, where it
    // waits for its own answer (hitl-quick-then-slow-fresh).
    expect(historyFiles.length).toBeGreaterThanOrEqual(20);
  });

  it("replays every committed history deterministically", async () => {
    // ONE runReplayHistories call for all files: one native runtime, one
    // workflow bundle — per-history runReplayHistory calls in the same
    // process trip a native-bridge runtime-handle error in the pinned
    // SDK. History.fromObject is the exact inverse of the capture
    // script's toJSON (see scripts/capture-replay-histories.ts for why
    // the SDK's historyFromJSON pair is not usable here).
    const histories = historyFiles.map((file) => ({
      workflowId: file,
      history: proto.temporal.api.history.v1.History.fromObject(
        JSON.parse(readFileSync(`${HISTORY_DIR}/${file}`, "utf8")),
      ),
    }));
    // Throws on any nondeterminism between a history and current code.
    const results = await Worker.runReplayHistories(
      { workflowsPath: WORKFLOWS_PATH },
      histories,
    );
    for await (const result of results) {
      expect(
        result.error,
        `history ${result.workflowId} must replay without nondeterminism`,
      ).toBeUndefined();
    }
  }, 120_000);
});
