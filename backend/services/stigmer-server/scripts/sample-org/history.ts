// The store phase, scene by scene, after the API made everything someone
// opens: every agent's versions and every place moved to their record days,
// each scene's counted-only history written (the runs and grades the
// quality report counts and nobody opens), each AI judge's month set, and
// the conversations and eval runs the API made moved to the days the
// record gives them. Every row it touches is in a sample organization
// (store.ts refuses any other), and every id it writes is fixed by the
// scene, so a second seed or a redate overwrites what the first wrote.
// Domain: development tool (the sample organization).
import { timestampFromMs, timestampMs } from "@bufbuild/protobuf/wkt";

import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { SkillSchema } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/api_pb";
import { ChannelSchema } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/api_pb";
import { EvalRunSchema } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import { RoutineSchema } from "@stigmer/apis/ai/stigmer/agentic/routine/v1/api_pb";
import { RunSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import { ScoreSchema } from "@stigmer/apis/ai/stigmer/agentic/score/v1/api_pb";
import { SessionSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/api_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";

import { periodOf } from "../../src/domain/scoring-rule/budget.js";
import type { SampleClock } from "./clock.js";
import { failedDays, RECORD_TODAY } from "./expected.js";
import { LOOK_RUNS } from "./looks.js";
import {
  runsOf,
  isoDay,
  RECORD_NOW,
  type QualityWorld,
  type RecordRun,
} from "./record/quality.js";
import {
  JUDGE_LIMIT_REACHED_REASON,
  JUDGE_NO_KEY_REASON,
  SampleStoreRefusal,
  interruptedAt,
  redateArchive,
  redateResource,
  redateSessionEvents,
  requireSampleOrg,
  setJudgeMonth,
  writeCountedHistory,
  type CountedRun,
  type SampleStore,
} from "./store.js";
import type { Structure } from "./structure.js";

type Say = (line: string) => void;

/** One scene the store phase writes history for. */
export interface HistoryScene {
  readonly key: string;
  readonly world: QualityWorld;
  /** Its looks were made as real conversations, so the record runs they stand for are not written again. */
  readonly liveLooks: boolean;
  /** Extra counted history past the record, for "too many to count". */
  readonly bulk?: readonly RecordRun[];
}

/** A conversation the API made, with the grades it earned and the record day it belongs on. */
export interface DatedLook {
  readonly sessionId: string;
  readonly runId: string;
  readonly scoreIds: readonly string[];
  readonly d: string;
}

/** An eval run the API made, and the record instant it ran at. */
export interface DatedEvalRun {
  readonly id: string;
  readonly at: string;
}

/**
 * "Too many to count": more than the report's 50,000 grades in 30 days,
 * all of them 8 to 17 days back, so the last 7 days still count. Clean
 * runs on version 6, one check grade each.
 */
export function tooManyBulk(): RecordRun[] {
  const days = Array.from({ length: 10 }, (_, i) =>
    isoDay(RECORD_NOW - (17 - i) * 864e5),
  );
  return runsOf(
    6,
    days.map((d) => [d, 5_001] as const),
  );
}

/**
 * When the i-th of a day's n runs happened: spread from 01:00 to 10:30,
 * and on the record's own day before the seeding moment's time of day, so
 * no grade is dated after now.
 */
function instantOf(
  clock: SampleClock,
  day: string,
  i: number,
  n: number,
): Date {
  const midnight = clock.at(day, "00:00").getTime();
  let end = 630;
  if (day === RECORD_TODAY) {
    const nowMinutes =
      (clock.now.getTime() - clock.at(RECORD_TODAY, "00:00").getTime()) /
      60_000;
    end = Math.max(1, Math.min(630, nowMinutes - 5));
  }
  const start = Math.min(60, end / 2);
  return new Date(
    midnight + (start + ((end - start) * i) / Math.max(1, n)) * 60_000,
  );
}

/** A scene's record runs as counted rows: each on its day, at its place in the day, on its version's hash. */
function countedRuns(
  clock: SampleClock,
  runs: readonly RecordRun[],
  hashes: readonly string[],
  skip: ReadonlySet<string>,
): CountedRun[] {
  const perDay = new Map<string, number>();
  for (const r of runs) perDay.set(r.d, (perDay.get(r.d) ?? 0) + 1);
  const seenDay = new Map<string, number>();
  const seenVersion = new Map<number, number>();
  const out: CountedRun[] = [];
  for (const run of runs) {
    const i = seenDay.get(run.d) ?? 0;
    seenDay.set(run.d, i + 1);
    const n = seenVersion.get(run.v) ?? 0;
    seenVersion.set(run.v, n + 1);
    if (skip.has(`${run.v}/${n}`)) continue;
    out.push({
      run,
      versionHash: hashes[run.v - 1] ?? "",
      at: instantOf(clock, run.d, i, perDay.get(run.d) ?? 1),
    });
  }
  return out;
}

/** The runs that ended with no answer, on the days expected.ts places them. */
function failedRuns(
  clock: SampleClock,
  w: QualityWorld,
  hashes: readonly string[],
): Array<{ versionHash: string; at: Date }> {
  return failedDays(w).map(({ v, d }) => ({
    versionHash: hashes[v - 1] ?? "",
    at: instantOf(clock, d, 1, 2),
  }));
}

/** The reason a scene's judge wrote on a run it could not grade. */
function notGradedReason(w: QualityWorld): string {
  return w.judge.reason === "limit"
    ? JUDGE_LIMIT_REACHED_REASON
    : JUDGE_NO_KEY_REASON;
}

/** Every version's instant: its record day and time, a minute after the one before when two share a day. */
function versionDates(
  clock: SampleClock,
  meta: Structure["applied"][number]["meta"],
): Date[] {
  const out: Date[] = [];
  for (const m of meta) {
    let at = clock.at(m.d, m.at ?? "09:00");
    const before = out[out.length - 1];
    if (before !== undefined && at.getTime() <= before.getTime())
      at = new Date(before.getTime() + 60_000);
    out.push(at);
  }
  return out;
}

/** Moves an eval run to its record instant, its start and end with it. */
async function redateEvalRun(
  sample: SampleStore,
  orgs: ReadonlySet<string>,
  id: string,
  at: Date,
): Promise<void> {
  const row = await sample.store.getResource(
    ApiResourceKind.eval_run,
    id,
    EvalRunSchema,
  );
  if (!orgs.has(row.metadata?.org ?? ""))
    throw new SampleStoreRefusal(
      `eval run ${id} is not in a sample organization`,
    );
  const started =
    row.status?.startedAt === undefined
      ? at.getTime()
      : timestampMs(row.status.startedAt);
  const created = row.status?.audit?.specAudit?.createdAt;
  const shift =
    at.getTime() - (created === undefined ? started : timestampMs(created));
  const move = (t: { seconds: bigint; nanos: number } | undefined) =>
    t === undefined
      ? undefined
      : timestampFromMs(
          timestampMs(t as Parameters<typeof timestampMs>[0]) + shift,
        );
  if (row.status !== undefined) {
    row.status.startedAt = move(row.status.startedAt);
    row.status.finishedAt = move(row.status.finishedAt);
  }
  await sample.store.saveResource(
    ApiResourceKind.eval_run,
    id,
    EvalRunSchema,
    row,
  );
  await redateResource(
    sample.store,
    orgs,
    ApiResourceKind.eval_run,
    id,
    EvalRunSchema,
    at,
  );
}

/**
 * The store phase: dates, history and judges, for everything the API phase
 * made. A database lost partway stops it with one line that says what it
 * was doing and how far it got (store.ts, SampleStoreInterrupted).
 */
export async function seedStore(
  sample: SampleStore,
  clock: SampleClock,
  structure: Structure,
  scenes: readonly HistoryScene[],
  looks: readonly DatedLook[],
  evalRuns: readonly DatedEvalRun[],
  say: Say,
): Promise<void> {
  let doing = "checking the sample organizations";
  try {
    await writeStorePhase(
      sample,
      clock,
      structure,
      scenes,
      looks,
      evalRuns,
      say,
      (now) => (doing = now),
    );
  } catch (error) {
    throw interruptedAt(error, doing);
  }
}

async function writeStorePhase(
  sample: SampleStore,
  clock: SampleClock,
  structure: Structure,
  scenes: readonly HistoryScene[],
  looks: readonly DatedLook[],
  evalRuns: readonly DatedEvalRun[],
  say: Say,
  doing: Say,
): Promise<void> {
  const orgs = new Set<string>();
  for (const id of Object.values(structure.orgs)) {
    await requireSampleOrg(sample.store, id);
    orgs.add(id);
  }

  for (const [i, agent] of structure.applied.entries()) {
    doing(`dating agents' versions, ${i} of ${structure.applied.length} done`);
    const dates = versionDates(clock, agent.meta);
    const first = dates[0];
    const last = dates[dates.length - 1];
    if (first === undefined || last === undefined) continue;
    await redateArchive(
      sample.pool,
      ApiResourceKind.agent,
      agent.id,
      AgentSchema,
      dates,
    );
    await redateResource(
      sample.store,
      orgs,
      ApiResourceKind.agent,
      agent.id,
      AgentSchema,
      first,
      last,
    );
  }
  say(`dated ${structure.applied.length} agents' versions`);

  for (const skill of structure.skills) {
    const dates = versionDates(clock, skill.meta);
    const first = dates[0];
    const last = dates[dates.length - 1];
    if (first === undefined || last === undefined) continue;
    await redateArchive(
      sample.pool,
      ApiResourceKind.skill,
      skill.id,
      SkillSchema,
      dates,
    );
    await redateResource(
      sample.store,
      orgs,
      ApiResourceKind.skill,
      skill.id,
      SkillSchema,
      first,
      last,
    );
  }
  say(`dated ${structure.skills.length} skills' versions`);

  for (const [i, place] of structure.places.entries()) {
    doing(`dating places, ${i} of ${structure.places.length} done`);
    const at = clock.at(place.d, "09:00");
    if (place.kind === ApiResourceKind.routine)
      await redateResource(
        sample.store,
        orgs,
        place.kind,
        place.id,
        RoutineSchema,
        at,
      );
    else
      await redateResource(
        sample.store,
        orgs,
        place.kind,
        place.id,
        ChannelSchema,
        at,
      );
  }
  say(`dated ${structure.places.length} places`);

  let scores = 0;
  let failed = 0;
  for (const scene of scenes) {
    const agentId = structure.agents[scene.key] ?? "";
    const hashes = structure.hashes[scene.key] ?? [];
    const w = scene.world;
    const skip = new Set(
      scene.liveLooks
        ? w.looks.map((l) => (LOOK_RUNS[l.id] ?? [0, -1]).join("/"))
        : [],
    );
    const org = structure.orgs[scene.key.split("/")[0] ?? ""] ?? "";
    const target = {
      org,
      agentId,
      prefix: `sample-${scene.key.replace("/", "-")}`,
    };
    const counting = (written: number, total: number): void =>
      doing(
        `writing ${scene.key}'s counted history, ${written} of ${total} rows done`,
      );
    const wrote = await writeCountedHistory(
      sample.store,
      target,
      countedRuns(clock, w.runs, hashes, skip),
      failedRuns(clock, w, hashes),
      notGradedReason(w),
      counting,
    );
    scores += wrote.scores;
    failed += wrote.failedRuns;
    if (scene.bulk !== undefined) {
      const bulk = await writeCountedHistory(
        sample.store,
        { ...target, prefix: `${target.prefix}-bulk` },
        countedRuns(clock, scene.bulk, hashes, new Set()),
        [],
        undefined,
        counting,
      );
      scores += bulk.scores;
    }
    const ruleId = structure.judges[scene.key];
    if (ruleId !== undefined && ruleId !== "") {
      await setJudgeMonth(sample.store, orgs, ruleId, {
        period: periodOf(clock.now),
        spentUsd: w.judge.spent,
        graded: w.judge.graded,
        notGraded: w.judge.notGraded,
        lastNotGradedReason:
          w.judge.reason === undefined ? "" : notGradedReason(w),
      });
    }
  }
  say(`counted history: ${scores} grades, ${failed} runs with no answer`);

  for (const [i, look] of looks.entries()) {
    doing(`dating conversations, ${i} of ${looks.length} done`);
    const at = clock.at(look.d, "10:00");
    await redateResource(
      sample.store,
      orgs,
      ApiResourceKind.session,
      look.sessionId,
      SessionSchema,
      at,
    );
    await redateResource(
      sample.store,
      orgs,
      ApiResourceKind.run,
      look.runId,
      RunSchema,
      at,
    );
    for (const id of look.scoreIds)
      await redateResource(
        sample.store,
        orgs,
        ApiResourceKind.score,
        id,
        ScoreSchema,
        new Date(at.getTime() + 60_000),
      );
    await redateSessionEvents(sample.pool, look.sessionId, at);
  }
  for (const [i, run] of evalRuns.entries()) {
    doing(`dating eval runs, ${i} of ${evalRuns.length} done`);
    await redateEvalRun(sample, orgs, run.id, clock.instant(run.at));
  }
  say(`dated ${looks.length} conversations and ${evalRuns.length} eval runs`);
}
