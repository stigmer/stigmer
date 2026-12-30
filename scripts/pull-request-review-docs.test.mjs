// The pull-request review page publishes a GitHub Actions workflow that teams
// copy whole into their repositories, and this test holds that file to the
// guarantees the page makes about it.
// Run via `node --test scripts/pull-request-review-docs.test.mjs` (wired into root `npm run test:root`).
//
// The docs YAML gate skips the block (it is not resource YAML), so nothing
// else reads it. A copied file that ran on `pull_request_target`, lost the
// fork guard, gave the job that hands its token to Stigmer a write
// permission, wrote an event value into a shell line, cancelled paid runs or
// named a `stigmer run` flag the CLI does not have would reach every team that
// copied it. This test fails naming each such line.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** The page that publishes the workflow. */
export const REVIEW_PAGE = "docs/pull-request-reviews.mdx";

/** The generated reference for `stigmer run`, whose options table lists every flag. */
export const RUN_REFERENCE = "docs/cli/commands/run.mdx";

/** The condition that keeps a pull request from a fork away from the secrets. */
export const FORK_GUARD = "github.event.pull_request.head.repo.full_name == github.repository";

const read = (path) => readFileSync(join(ROOT, path), "utf8");

/** The body of the page's one YAML fence holding a workflow (`jobs:`). */
export function workflowBlock(page) {
  const blocks = [...page.matchAll(/^```yaml[^\n]*\n([\s\S]*?)^```$/gm)].map((match) => match[1]);
  const workflows = blocks.filter((body) => /^jobs:/m.test(body));
  assert.equal(workflows.length, 1, `${REVIEW_PAGE} must show exactly one workflow block, found ${workflows.length}`);
  return workflows[0];
}

/** Every step's `run` text in `job`, joined. */
const runsOf = (job) => (job.steps ?? []).map((step) => step.run ?? "").join("\n");

/** Whether `job` hands anything to Stigmer: it runs the CLI or holds its key. */
const touchesStigmer = (job) => /\bstigmer\s/.test(runsOf(job)) || "STIGMER_API_KEY" in (job.env ?? {});

/** Every flag a `stigmer run` command in `text` passes, long or short. */
export function runFlags(text) {
  const command = text.replace(/\\\n/g, " ").match(/stigmer run [^\n]*/g) ?? [];
  return [...new Set(command.flatMap((line) => line.match(/(?<=\s)--?[a-z][a-z-]*/g) ?? []))];
}

/** Every flag the generated `stigmer run` reference lists in its options table. */
export function referenceFlags(reference) {
  return new Set([...reference.matchAll(/^\| (`-[^|]*)\|/gm)].flatMap((match) => match[1].match(/--?[a-z][a-z-]*/g) ?? []));
}

const page = read(REVIEW_PAGE);
const text = workflowBlock(page);
const workflow = parse(text);
const jobs = Object.entries(workflow.jobs ?? {});
const reviewJobs = jobs.filter(([, job]) => touchesStigmer(job));

test("the workflow runs on pull_request and never on pull_request_target", () => {
  assert.doesNotMatch(text, /pull_request_target/, "the page's workflow names pull_request_target");
  assert.ok(workflow.on?.pull_request !== undefined, "the page's workflow does not run on pull_request");
});

test("some job runs Stigmer, and every such job skips forks", () => {
  assert.ok(reviewJobs.length > 0, "no job in the page's workflow runs stigmer");
  for (const [name, job] of reviewJobs) {
    assert.ok(String(job.if ?? "").includes(FORK_GUARD), `job ${name} runs Stigmer without the fork guard (${FORK_GUARD})`);
  }
});

test("every job that hands anything to Stigmer reads the code and writes nothing", () => {
  assert.equal(workflow.permissions, undefined, "the page's workflow sets permissions for every job at once");
  for (const [name, job] of reviewJobs) {
    assert.equal(job.permissions?.contents, "read", `job ${name} runs Stigmer without contents: read`);
    const writes = Object.entries(job.permissions ?? {}).filter(([, level]) => level !== "read");
    assert.deepEqual(writes, [], `job ${name} runs Stigmer with ${writes.map(([scope, level]) => `${scope}: ${level}`).join(", ")}`);
  }
});

test("only a job that never touches Stigmer may write to the pull request", () => {
  const writers = jobs.filter(([, job]) => job.permissions?.["pull-requests"] === "write");
  assert.ok(writers.length > 0, "no job in the page's workflow may write the comment");
  for (const [name, job] of writers) {
    assert.ok(!touchesStigmer(job), `job ${name} can write to the pull request and also touches Stigmer`);
  }
});

test("no shell line has an expression written into it", () => {
  for (const [name, job] of jobs) {
    for (const step of job.steps ?? []) {
      assert.doesNotMatch(step.run ?? "", /\$\{\{/, `a step of job ${name} writes \${{ }} into its run line; pass it through env:`);
    }
  }
});

test("no run is cancelled mid-turn", () => {
  const groups = [workflow.concurrency, ...jobs.map(([, job]) => job.concurrency)];
  for (const group of groups) {
    assert.notEqual(typeof group === "object" && group?.["cancel-in-progress"], true, "the page's workflow sets cancel-in-progress: true, which leaves a cancelled job's run going");
  }
});

test("every action is pinned to a commit", () => {
  const uses = jobs.flatMap(([, job]) => (job.steps ?? []).map((step) => step.uses).filter(Boolean));
  assert.ok(uses.length > 0, "the page's workflow uses no action");
  for (const ref of uses) {
    assert.match(ref, /^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/, `${ref} is not pinned to a 40-character commit`);
  }
});

test("every flag the workflow passes to stigmer run is one the CLI has", () => {
  const flags = runFlags(text);
  assert.ok(flags.includes("--git-token-from-env"), "the page's workflow does not hand the job's token to the run");
  const known = referenceFlags(read(RUN_REFERENCE));
  const unknown = flags.filter((flag) => !known.has(flag));
  assert.deepEqual(unknown, [], `${RUN_REFERENCE} lists no ${unknown.join(", ")}`);
});
