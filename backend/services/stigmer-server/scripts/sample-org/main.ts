// The sample organization's command: seed a running Stigmer with the
// design's sample record, move its dates to a new "now", or check what the
// server shows against what the record says it must.
//
//   npx tsx scripts/sample-org/main.ts <seed|redate|check> --api <url>
//     --database <url> | --database-file <file> --people <file>
//     [--fixtures <control url>]
//     [--now <iso>] [--scene <agent slug>] [--model <catalog id>]
//     [--hold-routines]
//
// --scene makes only one scene's missing live acts (conversations, eval
// runs), for a retake; every scene's are still found, and the structure is
// always made whole. check completes the structure first (the same apply
// that finds what exists), then reads; it makes no conversation or eval run.
//
// On a stack with a real model (no --fixtures), --model puts every version,
// eval run and judge on one catalog model and --hold-routines makes every
// routine held, so a shared stack's seed costs what one cheap model costs
// and nothing fires after it (mode.ts). check takes the same flags, to list
// what they change as ways the stack differs from the drawing.
//
// --database-file reads the database URL from a file readable by its owner
// only, so a shared stack's password never sits in a process's arguments.
//
// The README beside this file says what each phase writes and why.
// Domain: development tool (the sample organization).
import { parseArgs } from "node:util";

import { ScriptedModel } from "./fixtures.js";
import type { SeedMode } from "./mode.js";
import { askerOf, restoreJudge, seedLooks, type SeededLook } from "./looks.js";
import { readPeopleFile, readSecretFile, Signers } from "./people.js";
import { world } from "./record/quality.js";
import { SCENES } from "./scenes.js";
import { COMPARED_PLUGIN, seedStructure } from "./structure.js";
import { ensureEval, ensurePlugin } from "./api.js";
import { seedEvalRuns } from "./evals.js";
import {
  seedStore,
  tooManyBulk,
  type DatedEvalRun,
  type DatedLook,
} from "./history.js";
import { sampleClock } from "./clock.js";
import { SampleStoreInterrupted, openSampleStore } from "./store.js";
import { checkSample } from "./check.js";
import { ScoreQueryController } from "@stigmer/apis/ai/stigmer/agentic/score/v1/query_pb";

const USAGE =
  "usage: npx tsx scripts/sample-org/main.ts <seed|redate|check> --api <url> [--database <url> | --database-file <file>] --people <file> [--fixtures <control url>] [--now <iso>] [--scene <agent slug>] [--model <catalog id>] [--hold-routines]";

async function main(argv: readonly string[]): Promise<number> {
  const { positionals, values } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      api: { type: "string" },
      database: { type: "string" },
      "database-file": { type: "string" },
      people: { type: "string" },
      fixtures: { type: "string" },
      now: { type: "string" },
      scene: { type: "string" },
      model: { type: "string" },
      "hold-routines": { type: "boolean" },
    },
  });
  const [command] = positionals;
  if (
    command === undefined ||
    !["seed", "redate", "check"].includes(command) ||
    values.people === undefined
  ) {
    console.error(USAGE);
    return 2;
  }
  if (values.database !== undefined && values["database-file"] !== undefined) {
    console.error("give --database or --database-file, not both");
    return 2;
  }
  const database =
    values["database-file"] === undefined
      ? values.database
      : readSecretFile(values["database-file"]);
  const file = readPeopleFile(values.people);
  const fixtures = values.fixtures ?? file.fixtures;
  const mode: SeedMode = {
    scripted: fixtures !== "",
    model: values.model ?? null,
    holdRoutines: values["hold-routines"] ?? false,
  };
  if (mode.scripted && mode.model !== null) {
    console.error(
      "--model is for a stack with a real model: the scripted model answers as the record says, whatever model a run names",
    );
    return 2;
  }
  const api = new Signers(
    {
      ...file,
      api: values.api ?? file.api,
      fixtures,
    },
    mode,
  );
  const say = (line: string): void => console.log(line);
  // A redate is a seed that finds everything made: only the dates move, to the new --now.
  if (command === "seed" || command === "redate") {
    const made = await seedStructure(api, say);
    say(
      `structure: ${Object.keys(made.orgs).length} organizations, ${Object.keys(made.hashes).length} agents`,
    );
    const model = fixtures === "" ? null : new ScriptedModel(fixtures);
    const looks: SeededLook[] = [];
    // Every scene's acts are found, for the store phase to date; only the --scene one's (or every one's) are made.
    const live = SCENES.filter((s) => s.world !== null);
    const makes = (slug: string): boolean =>
      values.scene === undefined || slug === values.scene;
    for (const scene of live.filter((s) => s.liveLooks)) {
      const key = `${scene.org}/${scene.slug}`;
      const w = world(scene.world ?? "");
      const ruleId = made.judges[key] ?? "";
      looks.push(
        ...(await seedLooks(
          api,
          model,
          {
            orgId: made.orgs[scene.org] ?? "",
            slug: scene.slug,
            agentId: made.agents[key] ?? "",
            hashes: made.hashes[key] ?? [],
            ruleId,
            tag: `${scene.org}-${scene.slug}`,
          },
          w.looks,
          say,
          makes(scene.slug),
        )),
      );
      await restoreJudge(api, ruleId, w.judge.on, w.judge.rate);
    }
    say(`conversations: ${looks.length}`);
    const compared = await ensurePlugin(
      api,
      made.orgs["acme-lab"] ?? "",
      "ada",
      COMPARED_PLUGIN,
      say,
    );
    const evalRuns: DatedEvalRun[] = [];
    for (const scene of live.filter((s) => s.liveEvals)) {
      const key = `${scene.org}/${scene.slug}`;
      const w = world(scene.world ?? "");
      const runs = await seedEvalRuns(
        api,
        model,
        {
          orgId: made.orgs[scene.org] ?? "",
          agentId: made.agents[key] ?? "",
          hashes: made.hashes[key] ?? [],
          tag: `${scene.org}-${scene.slug}`,
          tests: w.tests,
          own: w.own,
          pushCases: (names) =>
            ensureEval(
              api,
              "ada",
              made.orgs[scene.org] ?? "",
              scene.slug,
              names,
              w.tests,
              say,
            ),
          pluginId: "",
          comparedPluginId: compared,
        },
        w.ran,
        say,
        makes(scene.slug),
      );
      evalRuns.push(...runs);
    }
    say(`eval runs: ${evalRuns.length}`);
    if (database === undefined) {
      say(
        "no --database or --database-file: the store phase (dates, past weeks, judges' months) was skipped",
      );
      return 0;
    }
    const dated: DatedLook[] = [];
    for (const { look, runId, sessionId } of looks) {
      const scores = await api
        .as(askerOf(look), ScoreQueryController)
        .listByRun({ runId, pageSize: 50 });
      dated.push({
        sessionId,
        runId,
        scoreIds: scores.entries.map((e) => e.metadata?.id ?? ""),
        d: look.d,
      });
    }
    const clock = sampleClock(
      values.now === undefined ? new Date() : new Date(values.now),
    );
    const sample = await openSampleStore(database);
    try {
      await seedStore(
        sample,
        clock,
        made,
        SCENES.filter((s) => s.world !== null).map((s) => ({
          key: `${s.org}/${s.slug}`,
          world: world(s.world ?? ""),
          liveLooks: s.liveLooks,
          ...(s.world === "toomany" ? { bulk: tooManyBulk() } : {}),
        })),
        dated,
        evalRuns,
        say,
      );
    } finally {
      await sample.close();
    }
    say(
      `dated to ${clock.now.toISOString()} (the record moved ${clock.shiftDays} days)`,
    );
  }
  if (command === "check") {
    // The structure's ids come from the same apply seed runs: on a seeded stack it finds everything and writes nothing.
    const made = await seedStructure(api, say);
    return (await checkSample(api, made, say)) === 0 ? 0 : 1;
  }
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(
      error instanceof SampleStoreInterrupted ? error.message : error,
    );
    process.exit(1);
  },
);
