// The walk's checklist, read back from the server: for every scene, where
// to open it and as whom, the numbers its drawn states must show, and
// whether the server gives them. Each number comes from expected.ts (the
// record) and is compared with what the API returns: the quality report
// for its window, each version list, each place an agent runs, each eval
// run, and each organization's agent list. A line that differs is marked,
// and the command exits non-zero, so a seed that drifted from the drawing
// is caught before anyone walks it. The states no scene holds, and every
// way the stack differs from the drawing, are printed after.
// Domain: development tool (the sample organization).
import { Code, ConnectError } from "@connectrpc/connect";

import { AgentQueryController } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/query_pb";
import { ChannelQueryController } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/query_pb";
import { EvalRunQueryController } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/query_pb";
import { RoutineQueryController } from "@stigmer/apis/ai/stigmer/agentic/routine/v1/query_pb";
import type { QualitySummary } from "@stigmer/apis/ai/stigmer/agentic/score/v1/io_pb";
import { ScoreQueryController } from "@stigmer/apis/ai/stigmer/agentic/score/v1/query_pb";
import { SkillQueryController } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/query_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";

import { skillVersionsOf, versionsOf } from "./api.js";
import { earlyPlan, EVAL_RUN_LABEL } from "./evals.js";
import { askerOf } from "./looks.js";
import { expectedReport, type ReportExpectation } from "./expected.js";
import { tooManyBulk } from "./history.js";
import type { Signers } from "./people.js";
import { manyPlaces, WPLACES, type RecordPlace } from "./record/places.js";
import { world } from "./record/quality.js";
import { CHART, CHART_USERS, CHART_VERSIONS } from "./record/skills.js";
import {
  GALLERY_ONLY,
  SCENES,
  stackDifferencesOf,
  WALKED_LIVE,
  type Scene,
} from "./scenes.js";
import type { Structure } from "./structure.js";

type Say = (line: string) => void;

/** Each version story's number of versions. */
export const VERSIONS: Readonly<Record<Scene["versions"], number>> = {
  eight: 8,
  seven: 7,
  twelve: 12,
  one: 1,
  sixty: 60,
  variance: 1,
};

/** How an agent's reference follows a skill, in the checklist's words. */
function wayOf(version: string, hashes: readonly string[]): string {
  if (version === "" || version === "latest") return "follows the newest";
  const held = hashes.indexOf(version);
  return held >= 0 ? `holds Version ${held + 1}` : `follows ${version}`;
}

/**
 * chart-of-accounts as the skills' design draws it: three numbered
 * versions, each saying what changed, Version 3 current and tagged stable,
 * and three agents of Acme naming it, each its own way. Returns the lines
 * that differ.
 */
export async function checkChart(
  api: Signers,
  structure: Structure,
  say: Say,
): Promise<number> {
  let bad = 0;
  const line = (ok: boolean, text: string): void => {
    if (!ok) bad++;
    say(`  ${ok ? "ok  " : "DIFF"} ${text}`);
  };
  const org = structure.orgs.acme ?? "";
  say(
    `\nchart-of-accounts  (acme, /library/skills/acme/${CHART} as Ada)  states: the page, used by, files, versions, compare, upload a new version`,
  );
  const history = await skillVersionsOf(api, "ada", org, CHART);
  const want = CHART_VERSIONS.length + 1;
  line(history.length === want, `versions: ${history.length} (record ${want})`);
  const current = history.find((v) => v.isCurrent);
  line(
    current?.number === want && current.tag === "stable",
    `current: Version ${current?.number ?? 0}, tagged ${current?.tag || "nothing"} (record Version ${want}, stable)`,
  );
  for (const v of CHART_VERSIONS) {
    const got = history.find((h) => h.number === v.n);
    line(
      got?.message === v.note && got.gitProvenance?.commit === v.commit,
      `Version ${v.n}: "${got?.message ?? ""}" from ${got?.gitProvenance?.commit.slice(0, 7) || "no commit"} (record "${v.note}" from ${v.commit.slice(0, 7)})`,
    );
  }
  const hashes = history.map((v) => v.versionHash);
  const skill = await api
    .as("ada", SkillQueryController)
    .getByReference({ org, kind: ApiResourceKind.skill, slug: CHART });
  const skillId = skill.metadata?.id ?? "";
  const ways = new Map<string, string>();
  let pageToken = "";
  do {
    const page = await api
      .as("ada", AgentQueryController)
      .listBySkill({ skillId, org, pageSize: 100, pageToken });
    for (const agent of page.entries) {
      const ref = agent.spec?.skillRefs.find((r) => r.id === skillId);
      if (ref !== undefined)
        ways.set(agent.metadata?.slug ?? "", wayOf(ref.version, hashes));
    }
    pageToken = page.nextPageToken;
  } while (pageToken !== "");
  const drawn = CHART_USERS.map(
    (u) =>
      `${u.slug} ${u.way === "newest" ? "follows the newest" : u.way === "tag" ? `follows ${u.tag}` : `holds Version ${u.at}`}`,
  );
  const got = [...ways].map(([slug, way]) => `${slug} ${way}`);
  line(
    got.length === drawn.length && drawn.every((d) => got.includes(d)),
    `used by: ${got.join(", ") || "no agent"} (record ${drawn.join(", ")})`,
  );
  return bad;
}

/** The report's summary flattened to the expectation's shape, metrics of several evaluator versions added together. */
function summaryOf(total: QualitySummary | undefined): ReportExpectation {
  const metrics: Record<
    string,
    {
      passed: number;
      failed: number;
      notGraded: number;
      pending: number;
      criteria: Record<
        string,
        { passed: number; failed: number; notApplicable: number }
      >;
    }
  > = {};
  for (const m of total?.metrics ?? []) {
    const into = (metrics[m.metric] ??= {
      passed: 0,
      failed: 0,
      notGraded: 0,
      pending: 0,
      criteria: {},
    });
    into.passed += m.passed;
    into.failed += m.failed;
    into.notGraded += m.notGraded;
    into.pending += m.pending;
    for (const c of m.criteria) {
      const cc = (into.criteria[c.name] ??= {
        passed: 0,
        failed: 0,
        notApplicable: 0,
      });
      cc.passed += c.passed;
      cc.failed += c.failed;
      cc.notApplicable += c.notApplicable;
    }
  }
  return {
    runs: total?.runs ?? 0,
    flaggedRuns: total?.flaggedRuns ?? 0,
    failedRuns: total?.failedRuns ?? 0,
    metrics,
  };
}

/** Every number where the server and the record differ, as "name: server ≠ record". */
export function differences(
  server: ReportExpectation,
  record: ReportExpectation,
): string[] {
  const out: string[] = [];
  const cmp = (name: string, a: number, b: number): void => {
    if (a !== b) out.push(`${name}: server ${a}, record ${b}`);
  };
  cmp("runs", server.runs, record.runs);
  cmp("runs with a problem", server.flaggedRuns, record.flaggedRuns);
  cmp("runs with no answer", server.failedRuns, record.failedRuns);
  for (const name of new Set([
    ...Object.keys(server.metrics),
    ...Object.keys(record.metrics),
  ])) {
    const s = server.metrics[name];
    const r = record.metrics[name];
    for (const key of ["passed", "failed", "notGraded", "pending"] as const)
      cmp(`${name} ${key}`, s?.[key] ?? 0, r?.[key] ?? 0);
    for (const c of new Set([
      ...Object.keys(s?.criteria ?? {}),
      ...Object.keys(r?.criteria ?? {}),
    ])) {
      for (const key of ["passed", "failed", "notApplicable"] as const)
        cmp(
          `${name} ${c} ${key}`,
          s?.criteria[c]?.[key] ?? 0,
          r?.criteria[c]?.[key] ?? 0,
        );
    }
  }
  return out;
}

/** The short line a report's numbers read as, for the walk to find on the screen. */
function reads(r: ReportExpectation): string {
  const m = (name: string): string => {
    const x = r.metrics[name];
    return x === undefined
      ? "none"
      : `${x.passed} passed, ${x.failed} failed${x.notGraded > 0 ? `, ${x.notGraded} not graded` : ""}${x.pending > 0 ? `, ${x.pending} waiting` : ""}`;
  };
  return `${r.runs} runs (${r.flaggedRuns} with a problem, ${r.failedRuns} with no answer); checks ${m("run-health")}; judge ${m("judge")}; thumbs ${r.metrics.feedback?.passed ?? 0} up, ${r.metrics.feedback?.failed ?? 0} down`;
}

/** The places an agent runs that the stack can make: chat links, Slack and routines (scenes.ts says why the others are left out). */
function madePlaces(places: readonly RecordPlace[]): {
  channels: number;
  routines: number;
} {
  return {
    channels: places.filter((p) => p.kind === "chat" || p.kind === "slack")
      .length,
    routines: places.filter((p) => p.kind === "routine").length,
  };
}

/** Reads every scene back and prints the checklist; returns how many lines differ. */
export async function checkSample(
  api: Signers,
  structure: Structure,
  say: Say,
): Promise<number> {
  let bad = 0;
  const line = (ok: boolean, text: string): void => {
    if (!ok) bad++;
    say(`  ${ok ? "ok  " : "DIFF"} ${text}`);
  };
  for (const scene of SCENES) {
    const key = `${scene.org}/${scene.slug}`;
    const orgId = structure.orgs[scene.org] ?? "";
    const agentId = structure.agents[key] ?? "";
    say(
      `\n${scene.name}  (${scene.org}, /${scene.slug})  states: ${scene.states.join(", ")}`,
    );
    for (const d of scene.differs) say(`  note ${d}`);

    const versions = await versionsOf(api, "ada", orgId, scene.slug);
    line(
      versions.length === VERSIONS[scene.versions],
      `versions: ${versions.length} (record ${VERSIONS[scene.versions]})`,
    );

    if (scene.world !== null) {
      const w = world(scene.world);
      const bulk = scene.world === "toomany" ? tooManyBulk() : [];
      const ask = async (days: number): Promise<ReportExpectation | string> => {
        try {
          const report = await api
            .as("ada", ScoreQueryController)
            .getAgentQualityReport({ org: orgId, agentId, days });
          return summaryOf(report.total);
        } catch (error) {
          return `${Code[ConnectError.from(error).code]}: ${ConnectError.from(error).rawMessage}`;
        }
      };
      if (scene.world === "toomany") {
        const month = await ask(w.days);
        line(
          typeof month === "string",
          `${w.days} days: refused as too many to count${typeof month === "string" ? ` (${month})` : ", but the server counted them"}`,
        );
        const week = await ask(7);
        const want = expectedReport(w, bulk, 7);
        const diff =
          typeof week === "string" ? [week] : differences(week, want);
        line(
          diff.length === 0,
          `7 days: ${reads(want)}${diff.length === 0 ? "" : ` | ${diff.join("; ")}`}`,
        );
      } else {
        const got = await ask(w.days);
        const want = expectedReport(w, bulk);
        const diff = typeof got === "string" ? [got] : differences(got, want);
        line(
          diff.length === 0,
          `${w.days} days: ${reads(want)}${diff.length === 0 ? "" : ` | ${diff.join("; ")}`}`,
        );
      }
      if (scene.liveLooks) {
        // A conversation is its asker's own: each asker sees the answers they asked.
        const runs = new Set<string>();
        for (const asker of new Set(w.looks.map(askerOf))) {
          const flaggedList = await api
            .as(asker, ScoreQueryController)
            .listFlaggedByAgent({ org: orgId, agentId, days: w.days });
          for (const e of flaggedList.entries) runs.add(e.spec?.runId ?? "");
        }
        line(
          runs.size === w.looks.length,
          `needs a look: ${runs.size} answers (record ${w.looks.length}: ${w.looks.map((l) => l.title).join("; ")})`,
        );
      }
      if (scene.liveEvals) {
        const runs = await api
          .as("ada", EvalRunQueryController)
          .listByAgent({ agentId, pageSize: 100 });
        const want = w.ran.filter((r) => r.ended !== "failed").length;
        line(
          runs.entries.length === want,
          `eval runs: ${runs.entries.length} (record ${want}, of which ${w.ran.length - want} could not start and are walked as pictures)`,
        );
        for (const run of w.ran.filter((r) => r.ended !== "failed")) {
          const listed = runs.entries.find(
            (e) =>
              e.metadata?.labels[EVAL_RUN_LABEL] ===
              `${scene.org}-${scene.slug}-${run.id}`,
          );
          if (listed === undefined) {
            line(false, `  ${run.id} "${run.what}": not made`);
            continue;
          }
          const got = await api
            .as("ada", EvalRunQueryController)
            .get({ value: listed.metadata?.id ?? "" });
          const cases = [
            ...(got.status?.evals ?? []),
            ...(got.status?.plugins ?? []),
          ].flatMap((e) => e.cases);
          const plan =
            run.ended === "cost" || run.ended === "cancel"
              ? earlyPlan(run, w)
              : Object.entries(run.r).map(([name, result]) => ({
                  name,
                  result,
                }));
          const diffs: string[] = [];
          for (const { name, result } of plan) {
            const shown = w.tests[name]?.name ?? name;
            const target = cases.find(
              (c) => c.caseName === shown || c.path === shown,
            )?.targets[0];
            const passes = (target?.withPlugin?.tries ?? []).filter(
              (t) => t.score === 1,
            ).length;
            if (passes !== result[0])
              diffs.push(
                `${shown} ${passes}/${result[1]} (record ${result[0]})`,
              );
            const without = run.without?.[name];
            const passesWithout = (target?.withoutPlugin?.tries ?? []).filter(
              (t) => t.score === 1,
            ).length;
            if (without !== undefined && passesWithout !== without[0])
              diffs.push(
                `${shown} without ${passesWithout} (record ${without[0]})`,
              );
          }
          line(
            diffs.length === 0,
            `  ${run.id} "${run.what}" on version ${run.v}: ${plan.map(({ name, result }) => `${w.tests[name]?.name ?? name} ${result[0]}/${result[1]}`).join(", ")}${diffs.length === 0 ? "" : ` | ${diffs.join("; ")}`}`,
          );
        }
      }
    }

    const drawn =
      scene.slug === "ledger-reviewer"
        ? Object.values(WPLACES)
        : scene.slug === "ledger-reviewer-many"
          ? Object.values(manyPlaces())
          : [];
    if (drawn.length > 0) {
      const want = madePlaces(drawn);
      const channels = await api
        .as("ada", ChannelQueryController)
        .listByAgent({ agentId });
      const routines = await api
        .as("ada", RoutineQueryController)
        .listByAgent({ agentId });
      line(
        channels.entries.length === want.channels &&
          routines.entries.length === want.routines,
        `where it runs: ${channels.entries.length} channels, ${routines.entries.length} routines (record ${want.channels} and ${want.routines})`,
      );
    }
  }

  say("\nLists");
  const byOrg = new Map<string, number>();
  for (const a of structure.applied)
    byOrg.set(
      a.key.split("/")[0] ?? "",
      (byOrg.get(a.key.split("/")[0] ?? "") ?? 0) + 1,
    );
  for (const [orgSlug, orgId] of Object.entries(structure.orgs)) {
    let n = 0;
    let pageToken = "";
    do {
      const page = await api
        .as("ada", AgentQueryController)
        .list({ org: orgId, pageSize: 100, pageToken });
      n += page.entries.length;
      pageToken = page.nextPageToken;
    } while (pageToken !== "");
    const want = byOrg.get(orgSlug) ?? 0;
    // Globex's admin is Hedy; Ada sees only what Acme shares with it, so its list is read as Ada for Acme's orgs only.
    if (orgSlug === "globex") continue;
    line(n === want, `${orgSlug}: ${n} agents (made ${want})`);
  }

  bad += await checkChart(api, structure, say);

  say("\nWalked live from a state at rest");
  for (const [state, from] of WALKED_LIVE) say(`  live ${state}: from ${from}`);
  say("\nWalked as the gallery picture (blocked in the browser locally)");
  say(`  ${GALLERY_ONLY.join(", ")}`);
  say("\nHow this stack differs from the drawing");
  for (const d of stackDifferencesOf(api.mode)) say(`  note ${d}`);
  say(
    `\n${bad === 0 ? "every line matches the record" : `${bad} lines differ from the record`}`,
  );
  return bad;
}
