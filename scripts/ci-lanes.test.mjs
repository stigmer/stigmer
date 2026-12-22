// Tests for scripts/ci-lanes.mjs: which lanes a change needs, the gate's
// verdict, and the shape that ties the map, ci.gate.yaml and the lanes into
// one required check.
// Run via `node --test scripts/ci-lanes.test.mjs` (wired into root `npm test`).
//
// What these guard: the selection (a path in a lane's list selects it, the
// gate's own files and a dispatch select every lane, no base selects every
// lane, the coverage floors select every lane that measures), the verdict (a needed lane that did not pass, a lane that ran
// without being needed, a selection that gave no answer, a coverage job that
// did not pass: each is red), and
// the structure, read from the workflow files as they are. A lane that left
// the gate, a gate job whose condition drifted from the map, a lane that
// kept its own trigger or concurrency, or a lane without the gate's test
// variable would each make `Gate` green over work it never judged; each is a
// failure here. The per-path link rule is scripts/lane-triggers.test.mjs's.
// A body-reading check that can cancel a run on its own head would hold a
// merge behind a run nobody sees fail; that is a failure here too.

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { parse } from "yaml";

import { COVERAGE_LANES, EVERY_LANE, GATE_JOBS, LANES, laneId, selectionSummary, selectLanes, verdict } from "./ci-lanes.mjs";
import { COVERAGE_FLOORS } from "./turbo-affected.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const workflowsDir = join(root, ".github/workflows");
const readWorkflow = (file) => parse(readFileSync(join(workflowsDir, file), "utf8"));
const IDS = Object.keys(LANES).map(laneId);

const selected = (changedFiles, event = "pull_request") =>
  Object.entries(selectLanes({ event, changedFiles }).lanes)
    .filter(([, run]) => run)
    .map(([id]) => id);

/** A `needs` context as ci.gate.yaml's `Gate` job sees it. */
function needsFor(chosen, resultOf = () => undefined) {
  const outputs = Object.fromEntries(IDS.map((id) => [id, String(chosen.includes(id))]));
  const needs = { lanes: { result: "success", outputs } };
  for (const id of IDS) {
    needs[id] = { result: resultOf(id) ?? (chosen.includes(id) ? "success" : "skipped"), outputs: {} };
  }
  for (const id of GATE_JOBS) needs[id] = { result: resultOf(id) ?? "success", outputs: {} };
  return needs;
}

test("laneId is the workflow file without `ci.` and the extension", () => {
  assert.equal(laneId("ci.runner.yaml"), "runner");
  assert.equal(laneId("ci.e2e-interactive.yaml"), "e2e-interactive");
});

test("a path in a lane's list selects that lane; the always lane runs for every change", () => {
  // The docs compile the runner's library examples against its source.
  assert.deepEqual(selected(["backend/services/runner/src/x.ts"]), [
    "conformance",
    "conformance-enterprise",
    "conformance-execution",
    "e2e-interactive",
    "first-hour",
    "docs-snippets",
    "runner",
    "ts-workspace",
  ]);
  // A page's code examples compile in their own lane, beside the site's build.
  assert.deepEqual(selected(["docs/guides/x.mdx"]), ["docs", "docs-snippets", "ts-workspace"]);
  // Enterprise runs its own suite and the shared one against its licensed
  // server, never the open-source targets.
  assert.deepEqual(selected(["ee/server/src/extension/enterprise-identity.ts"]), [
    "conformance-enterprise",
    "ee",
    "ts-workspace",
  ]);
  assert.deepEqual(selected([]), ["ts-workspace"], "an empty diff still runs the lane that decides inside");
});

test("the runner's model path runs every install journey beside the runner's own lanes", () => {
  const installs = ["all-in-one", "cli-up", "compose-stack", "conformance", "conformance-enterprise", "conformance-execution", "e2e-interactive", "first-hour", "docs-snippets", "operator", "runner", "ts-workspace"];
  assert.deepEqual(selected(["backend/services/runner/src/shared/model-client.ts"]), installs);
  assert.deepEqual(selected(["backend/services/runner/src/shared/llm-backend.ts"]), installs);
  assert.deepEqual(selected(["backend/services/runner/src/shared/llm-proxy.ts"]), installs);
});

test("the server's sandbox-name derivation runs the runner lane, whose attach test compares against it", () => {
  assert.ok(selected(["backend/services/stigmer-server/src/sandbox/naming.ts"]).includes("runner"));
});

test("the server's copy of the runner's secret names runs the runner lane, whose attach test compares against it", () => {
  assert.ok(
    selected(["backend/services/stigmer-server/src/sandbox/runner-secret-names.ts"]).includes("runner"),
  );
});

test("the server's bundled model registry runs the runner lane, whose live-test helper reads it", () => {
  assert.ok(
    selected(["backend/services/stigmer-server/src/modelcatalog/data/model-registry.json"]).includes("runner"),
  );
});

test("a store migration runs the upgrade rehearsal; a CLI command runs `stigmer up`", () => {
  assert.deepEqual(selected(["backend/services/stigmer-server/src/store/sqlite/migrations.ts"]), [
    "conformance",
    "conformance-enterprise",
    "conformance-execution",
    "e2e-interactive",
    "first-hour",
    "ee",
    "stigmer-server",
    "ts-workspace",
    "upgrade-rehearsal",
  ]);
  // conformance-execution runs the CLI from source (`make install-cli-shim`),
  // and the first-hour journey signs in and runs with it.
  assert.deepEqual(selected(["client-apps/cli/src/commands/run.ts"]), ["cli-up", "conformance-execution", "docs", "first-hour", "ts-workspace"]);
  // An image's user and data paths decide whether the last release's volume is still readable.
  assert.ok(selected(["backend/services/stigmer-server/Dockerfile"]).includes("upgrade-rehearsal"));
  assert.ok(selected(["backend/services/runner/Dockerfile.sandbox"]).includes("upgrade-rehearsal"));
});

test("the runner image's start script runs every lane that boots the compose runner", () => {
  for (const changed of ["backend/services/runner/layer/start.sh", "backend/services/runner/Dockerfile.sandbox"]) {
    const lanes = selected([changed]);
    for (const lane of ["compose-stack", "operator", "upgrade-rehearsal"]) {
      assert.ok(lanes.includes(lane), `${changed} does not run ${lane}`);
    }
  }
});

test("the shared trace receiver runs the compose smoke, which loads it, and the run-traces suite", () => {
  const lanes = selected(["test/support/src/fake-otlp-collector.ts"]);
  for (const lane of ["compose-stack", "conformance-execution"]) {
    assert.ok(lanes.includes(lane), `the trace receiver does not run ${lane}`);
  }
});

test("a lane's own workflow file runs that lane, and the workflow audit", () => {
  // ci.workflows.yaml audits every file under .github, so it runs beside the lane.
  assert.deepEqual(selected([".github/workflows/ci.crate.yaml"]), ["crate", "ts-workspace", "workflows"]);
});

test("any file under .github runs the workflow audit, and only it", () => {
  for (const file of [".github/dependabot.yml", ".github/zizmor.yml", ".github/workflows/ci.codeql.yaml"]) {
    assert.deepEqual(selected([file]), ["ts-workspace", "workflows"], file);
  }
});

test("the gate's own files, a dispatch and a missing base run every lane", () => {
  for (const file of [".github/workflows/ci.gate.yaml", "scripts/ci-lanes.mjs", ".github/actions/turbo-cache/action.yml"]) {
    const { lanes, every } = selectLanes({ event: "pull_request", changedFiles: [file] });
    assert.deepEqual(Object.values(lanes).filter((run) => !run), [], file);
    assert.match(every, /the gate itself changed/, file);
  }
  assert.match(selectLanes({ event: "workflow_dispatch", changedFiles: [] }).every, /manual run/);
  assert.match(selectLanes({ event: "merge_group", changedFiles: null }).every, /no base/);
  assert.deepEqual(EVERY_LANE, [".github/workflows/ci.gate.yaml", "scripts/ci-lanes.mjs", ".github/actions/**"]);
});

test("a change to the coverage floors selects every lane that measures a package, and says so; nothing else does", () => {
  const always = Object.entries(LANES).filter(([, lane]) => lane.always).map(([file]) => laneId(file));
  const expected = [...new Set([...always, ...COVERAGE_LANES.map(laneId)])].sort();
  const { lanes, every, measure } = selectLanes({ event: "pull_request", changedFiles: [COVERAGE_FLOORS] });
  assert.deepEqual(Object.entries(lanes).filter(([, run]) => run).map(([id]) => id).sort(), expected);
  assert.equal(every, null);
  assert.match(measure, /the coverage floors changed \(test\/coverage-floors\.json\): every lane that measures a package runs/);
  assert.equal(selectLanes({ event: "pull_request", changedFiles: ["test/README.md"] }).measure, null);
  assert.equal(selectLanes({ event: "merge_group", changedFiles: null }).measure, null);
  for (const file of COVERAGE_LANES) assert.ok(LANES[file], `${file} is a lane`);
});

test("the selection's summary names the lanes and why every coverage lane ran; every lane's reason stands alone", () => {
  const range = { base: "origin/main", head: "HEAD", source: "pull_request base branch" };
  const floors = selectLanes({ event: "pull_request", changedFiles: [COVERAGE_FLOORS] });
  const text = selectionSummary({ range, changedFiles: [COVERAGE_FLOORS], ...floors });
  assert.match(text, /^### Lanes this change needs\n\nBase `origin\/main` \(pull_request base branch\), head `HEAD`, 1 changed file\(s\)\.\n\n8 lane\(s\): /);
  assert.match(text, /\n\n\*\*Every coverage lane\*\*: the coverage floors changed \(test\/coverage-floors\.json\): every lane that measures a package runs, so each moved floor is judged\.$/);
  const plain = selectLanes({ event: "pull_request", changedFiles: ["test/README.md"] });
  assert.doesNotMatch(selectionSummary({ range, changedFiles: ["test/README.md"], ...plain }), /Every coverage lane/);
  const every = selectLanes({ event: "pull_request", changedFiles: [COVERAGE_FLOORS, "scripts/ci-lanes.mjs"] });
  const all = selectionSummary({ range, changedFiles: [COVERAGE_FLOORS, "scripts/ci-lanes.mjs"], ...every });
  assert.match(all, /\*\*Every lane\*\*: the gate itself changed: scripts\/ci-lanes\.mjs\.$/);
  assert.doesNotMatch(all, /Every coverage lane/, "every lane already says it all");
});

test("the verdict passes only when every needed lane passed and every other lane was skipped", () => {
  const green = verdict(needsFor(["runner", "ts-workspace"]));
  assert.equal(green.ok, true);
  assert.equal(green.lines.length, IDS.length + GATE_JOBS.length + 1);
  assert.ok(green.lines.includes("ok   coverage: passed"));

  const red = verdict(needsFor(["runner", "ts-workspace"], (id) => (id === "runner" ? "failure" : undefined)));
  assert.equal(red.ok, false);
  assert.deepEqual(red.lines.filter((l) => l.startsWith("FAIL")), ["FAIL runner: needed, and failure"]);

  const cancelled = verdict(needsFor(["runner"], (id) => (id === "runner" ? "cancelled" : undefined)));
  assert.equal(cancelled.ok, false, "a cancelled lane is not a pass");

  const stray = verdict(needsFor(["runner"], (id) => (id === "docs" ? "success" : undefined)));
  assert.deepEqual(stray.lines.filter((l) => l.startsWith("FAIL")), ["FAIL docs: not needed, yet success"]);
});

test("the verdict is red when the selection failed or gave no answer for a lane", () => {
  const failed = needsFor(["runner"]);
  failed.lanes.result = "failure";
  assert.equal(verdict(failed).ok, false);
  assert.equal(verdict({}).ok, false, "no selection at all");

  const silent = needsFor(["runner"]);
  delete silent.lanes.outputs.docs;
  assert.deepEqual(
    verdict(silent).lines.filter((l) => l.startsWith("FAIL")),
    ['FAIL docs: the selection gave no answer (undefined)'],
    "a lane the selection forgot is not a lane that was not needed",
  );

  const missing = needsFor(["runner"]);
  delete missing.crate;
  assert.deepEqual(verdict(missing).lines.filter((l) => l.startsWith("FAIL")), ["FAIL crate: not among Gate's needs"]);
});

test("the verdict is red unless the coverage job passed, whichever lanes ran", () => {
  for (const result of ["failure", "cancelled", "skipped"]) {
    const judged = verdict(needsFor(["runner"], (id) => (id === "coverage" ? result : undefined)));
    assert.equal(judged.ok, false, result);
    assert.deepEqual(judged.lines.filter((l) => l.startsWith("FAIL")), [`FAIL coverage: ${result}`]);
  }
  const absent = needsFor([]);
  delete absent.coverage;
  assert.deepEqual(verdict(absent).lines.filter((l) => l.startsWith("FAIL")), ["FAIL coverage: not among Gate's needs"]);
  assert.equal(verdict(needsFor([])).ok, true, "a change no lane judged still needs coverage, and it passed");
});

// ─── The shape, read from the workflow files ────────────────────────────

const gate = readWorkflow("ci.gate.yaml");
const laneJobs = Object.entries(gate.jobs).filter(([, job]) => job.uses);

// Callable workflows that are not gate lanes: the failure notice every
// unattended lane calls; the runner images' build, which the release lanes
// call (release.sandbox-cloud on main and tags, release.dev for a dev build)
// and no pull request runs; and the
// website's build, which the release and the review sites call
// (release.website on main, preview.website on a pull request), so a review
// site is the export its merge would deploy.
const NOT_LANES = new Set([
  "build.website.yaml",
  "notify-failure.yaml",
  "release.runner-images.yaml",
]);

test("the map, ci.gate.yaml's lane jobs and the callable workflows are one set", () => {
  const called = readdirSync(workflowsDir)
    .filter((file) => /\.ya?ml$/.test(file) && !NOT_LANES.has(file))
    .filter((file) => readWorkflow(file).on?.workflow_call !== undefined)
    .sort();
  assert.deepEqual(called, Object.keys(LANES).sort());
  assert.deepEqual(
    laneJobs.map(([id, job]) => `${id} ${job.uses}`).sort(),
    Object.keys(LANES).map((file) => `${laneId(file)} ./.github/workflows/${file}`).sort(),
  );
});

test("each lane job runs exactly when the selection says so, and Gate needs them all", () => {
  for (const [id, job] of laneJobs) {
    assert.equal(job.if, `needs.lanes.outputs.${id} == 'true'`, id);
    assert.equal(job.needs, "lanes", id);
    assert.equal(gate.jobs.lanes.outputs[id], `\${{ steps.select.outputs.${id} }}`, id);
  }
  const judge = gate.jobs.gate;
  assert.equal(judge.name, "Gate", "the ruleset requires this exact name");
  assert.equal(judge.if, "always()", "a skipped required check passes, so Gate must never be skippable");
  assert.deepEqual([...judge.needs].sort(), ["lanes", ...IDS, ...GATE_JOBS].sort());
  assert.match(judge.steps.at(-1).run, /ci-lanes\.mjs verdict/);
  assert.equal(judge.steps.at(-1).env.GATE_NEEDS, "${{ toJSON(needs) }}");
});

test("the lanes run only through the gate, and each sets the gate's test variable itself", () => {
  for (const file of Object.keys(LANES)) {
    const lane = readWorkflow(file);
    for (const event of ["pull_request", "push", "merge_group"]) {
      assert.equal(lane.on?.[event], undefined, `${file} must not trigger on ${event}: the gate calls it`);
    }
    assert.equal(lane.concurrency, undefined, `${file}: a called lane shares the caller's context; ci.gate.yaml owns concurrency`);
    assert.equal(lane.env?.STIGMER_TEST_GATE, "1", `${file}: a caller's env does not reach a called workflow`);
  }
});

test("every required check runs on pull requests and in the merge queue, and none can be skipped", () => {
  for (const event of ["pull_request", "merge_group"]) {
    assert.ok(event in gate.on, `ci.gate.yaml on ${event}`);
  }
  // Both body-reading checks re-run on `edited`: a declaration added to the
  // body changes what Test integrity accepts and what a review verdict binds.
  for (const [file, name] of [["ci.integrity.yaml", "Test integrity"], ["ci.review.yaml", "Review verdict"]]) {
    const workflow = readWorkflow(file);
    assert.deepEqual([...workflow.on.pull_request.types].sort(), ["edited", "opened", "reopened", "synchronize"], file);
    assert.ok("merge_group" in workflow.on, `${file} on merge_group`);
    const job = Object.values(workflow.jobs).find((j) => j.name === name);
    assert.ok(job, `the ruleset requires a job named \`${name}\``);
    assert.equal(job.if, undefined, `${name}: a skipped required check passes`);
  }
});

test("no body-reading required check can cancel a run on its own head", () => {
  // A body edit, a push and a posted verdict each start a run on the same
  // head within seconds of one another, and GitHub judges the newest.
  const reason = "GitHub judges a required check by the newest run for the head, and a cancelled one blocks the merge";
  for (const file of ["ci.integrity.yaml", "ci.review.yaml"]) {
    const workflow = readWorkflow(file);
    assert.equal(workflow.concurrency, undefined, `${file}: ${reason}`);
    for (const [id, job] of Object.entries(workflow.jobs)) {
      assert.equal(job.concurrency, undefined, `${file} ${id}: ${reason}`);
    }
  }
});

test("a pull request is judged by the base branch's copy of each body-reading check's script", () => {
  // A pull request that edits the script its check runs must not loosen that
  // check for itself, so neither job runs the pull request's own copy.
  const review = readWorkflow("ci.review.yaml");
  const reviewJob = review.jobs.review;
  const reviewCheckout = reviewJob.steps.find((step) => step.uses?.startsWith("actions/checkout@"));
  assert.equal(
    reviewCheckout.with.ref,
    "${{ github.event.pull_request.base.ref || github.sha }}",
    "Review verdict checks out the base branch's tip, for a push and a review alike: a recorded base commit can predate the script `--write` used",
  );
  // A verdict is a GitHub review: posting or dismissing one judges the pull request again.
  assert.deepEqual(review.on.pull_request_review, { types: ["submitted", "dismissed"] });
  const judge = reviewJob.steps.find((s) => s.run?.includes("node scripts/review-verdict.mjs --status"));
  assert.equal(judge.if, "github.event_name != 'merge_group'", "a review's run judges like a push's");
  assert.equal(judge.env.BASE_REF, "${{ github.event.pull_request.base.ref }}", "the base comes from the event's pull request, which a review's event carries");
  for (const step of reviewJob.steps.filter((s) => s.run)) {
    assert.doesNotMatch(step.run, /git (checkout|fetch|switch|restore)\b/, `${step.name}: no step brings the pull request's own files into the base checkout`);
  }
  assert.ok(
    reviewJob.steps.some((s) => s.run?.includes("node scripts/review-verdict.mjs --status")),
    "Review verdict runs the checked-out base's script",
  );

  const integritySteps = readWorkflow("ci.integrity.yaml").jobs.integrity.steps;
  const pullRequestStep = integritySteps.find((s) => s.if === "github.event_name == 'pull_request'");
  assert.match(pullRequestStep.run, /git show "origin\/\$BASE_REF:scripts\/test-integrity\.mjs" > "\$RUNNER_TEMP\/test-integrity\.mjs"/);
  const parserStep = integritySteps.find((s) => s.name === "Install the TypeScript parser");
  assert.match(parserStep.run, /git show "origin\/\$BASE_REF:package-lock\.json"/, "the parser that judges a pull request is the one the base pins");
  const invoked = [...pullRequestStep.run.matchAll(/\bnode\s+(\S+)/g)].map((m) => m[1]);
  assert.deepEqual(invoked, ['"$RUNNER_TEMP/test-integrity.mjs"'], "Test integrity judges a pull request with the base's copy, and runs nothing else");
});
