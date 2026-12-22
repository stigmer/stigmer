// `stigmer runs to-eval-case <run-id>` — turn a run into an eval case the
// server builds: its request, the conversation before it, the files it was
// sent, the tool answers it got as mocks, and an AI rubric whose PASS line is
// --pass and whose FAIL line names what went wrong. Written under --dir on
// this machine, or with --add added to the evals of the agent the run's
// conversation ran (made when it has none). Thin handler: resolve the
// client, delegate to resources/run-to-eval-case.ts, which owns the rules.
// With `-o json` the case's directory (or the agent and its evals' new
// digest) is printed as JSON.

import type { Command } from "commander";
import { ensureAuthenticated } from "../../config/index.js";
import type { ToEvalCaseFlags } from "../../resources/run-to-eval-case.js";
import { renderValue } from "../../output/command-result.js";
import type { OutputFlags } from "../../output/format.js";
import { addValueFlags, resultFormat } from "../shared.js";

type Flags = ToEvalCaseFlags & OutputFlags;

export function registerRunsToEvalCase(runs: Command): void {
  const toEvalCase = runs
    .command("to-eval-case <run-id>")
    .description("turn a run into an eval case: written under evals/, or added to its agent's evals")
    .option("--dir <dir>", "the eval directory to write the case into (default: evals)")
    .option("--name <case>", "the case's name and directory (default: from the run's request)")
    .option("--skill <plugin:skill>", "also check that this skill was read")
    .option("--add", "add the case to the evals of the agent the run's conversation ran, as a new version, instead of writing it here")
    .option("--pass <sentence>", "what a good answer does, in one sentence: the case's PASS line")
    .option("--fail <sentence>", "what went wrong, in one sentence: the case's FAIL line (default: from the run's scores)")
    .action((runId: string, options: Flags) => runToEvalCase(runId, options));
  addValueFlags(toEvalCase);
}

async function runToEvalCase(runId: string, options: Flags): Promise<void> {
  const format = resultFormat(options);
  const [{ connectBackend }, { writeEvalCaseFromRun }, { access }, { extractArchive }] = await Promise.all([
    import("../../backend.js"),
    import("../../resources/run-to-eval-case.js"),
    import("node:fs/promises"),
    import("../../resources/eval.js"),
  ]);

  const client = connectBackend();
  ensureAuthenticated(client.config);

  const outcome = await writeEvalCaseFromRun(
    client.stigmer,
    runId,
    options,
    {
      exists: (path) => access(path).then(
        () => true,
        () => false,
      ),
      extract: extractArchive,
      stderr: process.stderr,
    },
  );
  // The lines above went to stderr; `-o json` adds where the case went.
  if (format === "json") {
    const data =
      outcome.kind === "written"
        ? { runId, caseDir: outcome.caseDir }
        : { runId, agentId: outcome.agentId, digest: outcome.digest };
    renderValue("", data, format);
  }
}
