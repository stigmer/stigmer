// Pins the root README and the examples folder to the Getting Started pages
// the smoke runs (smoke-getting-started.mjs), so the first commands and code
// a visitor to the repository sees are ones that have run. Run via
// `npm run test:scripts`.
//
// What these pin, each read with the smoke's own parser (lib/doc-steps.mjs):
//   - the README's quick start (every bash fence of its section, in order) is
//     the quickstart's commands in its order, plus only the install lines the
//     harness performs and one `curl` per file the quickstart has the reader
//     write, each fetching that file from examples/variance-report after
//     folder setup and before either file is used;
//   - `stigmer up` ends its fence: on a terminal it asks for the model key at
//     a hidden prompt, and lines pasted after it in the same block would
//     arrive as the key;
//   - those example files are byte-equal to the quickstart's;
//   - the commands examples/README.md shows are the quickstart's, in its order;
//   - "Make it yours" (make-it-yours.mdx) writes the ready-made skill byte for
//     byte as examples/skills/spreadsheet-export/SKILL.md holds it, edits the
//     quickstart's Agent by its one 10% line and then only adds the skill to
//     it, and its second ledger has the sample's columns;
//   - the README's React code is runs of consecutive lines of the src/App.tsx
//     "Put the agent in your app" writes, each run split from the next by a
//     `// …` line, so no line goes missing without a mark (the rule for
//     quoting a page is lib/doc-steps.mjs's, shared with the homepage's
//     snippets).
// The smoke runs the pages; this holds the copies to them, so a README line
// that drifts from its page, or a page that drops the line, fails here,
// naming the line.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { docSteps, elidedRuns, fencesOf, firstFence, firstOutOfOrder, firstUnmarkedGap, sectionOf } from "./lib/doc-steps.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFileSync(`${ROOT}${path}`, "utf8");

const EXAMPLE_DIR = "examples/variance-report";
const EXAMPLE_URL = `https://raw.githubusercontent.com/stigmer/stigmer/main/${EXAMPLE_DIR}/`;

const quickstart = docSteps(read("docs/getting-started/quickstart.mdx"));
const quickstartCommands = quickstart.filter((step) => step.kind === "command").map((step) => step.line);
const quickstartFiles = quickstart.filter((step) => step.kind === "file");

/** The bash fences of the README's quick start, in order, before its folded "Other install methods". */
const readmeQuickStartFences = fencesOf(sectionOf(read("README.md"), "Quick start").split("<details>")[0]).filter(
  ({ info }) => info.trim().split(/\s+/)[0] === "bash",
);

/** The README quick start's steps: every bash fence of the section, read as the smoke reads a page. */
function readmeQuickStart() {
  return docSteps(readmeQuickStartFences.map(({ body }) => ["```bash", ...body, "```"].join("\n")).join("\n\n"));
}

const isFetch = (line) => line.startsWith("curl ");

const SKILL_FILE = "examples/skills/spreadsheet-export/SKILL.md";
const makeItYoursFiles = docSteps(read("docs/getting-started/make-it-yours.mdx")).filter((step) => step.kind === "file");

test("the README's quick start is the quickstart's commands, in its order", () => {
  const steps = readmeQuickStart();
  assert.ok(steps.some((step) => step.kind === "harness" && step.performs === "cli"), "installs the CLI");
  const lines = steps.flatMap((step) => (step.kind === "command" ? [step.line] : []));
  const up = lines.indexOf("stigmer up");
  const apply = lines.findIndex((line) => line.startsWith("stigmer apply"));
  assert.ok(up !== -1 && apply !== -1 && up < apply, "starts Stigmer before the first `stigmer apply`");
  const commands = steps.filter((step) => step.kind === "command" && !isFetch(step.line)).map((step) => step.line);
  assert.deepEqual(commands, quickstartCommands);
});

test("the README's `stigmer up` ends its fence, so a pasted block stops at the key prompt", () => {
  const fence = readmeQuickStartFences.find(({ body }) => body.some((line) => line.trim() === "stigmer up"));
  assert.ok(fence, "a quick-start fence runs `stigmer up`");
  const lines = fence.body.filter((line) => line.trim() !== "");
  assert.equal(lines.at(-1).trim(), "stigmer up", `README.md line ${fence.line}: nothing follows \`stigmer up\` in its block`);
});

test("the README fetches both quickstart files after folder setup and before either is used", () => {
  const lines = readmeQuickStart().flatMap((step) => (step.kind === "command" ? [step.line] : []));
  const fetched = lines.filter(isFetch).map((line) => {
    const match = /^curl -fsSLO (\S+)$/.exec(line);
    assert.ok(match !== null, `one URL per curl, saved under its own name: ${line}`);
    assert.ok(match[1].startsWith(EXAMPLE_URL), `fetched from ${EXAMPLE_DIR}: ${line}`);
    return match[1].slice(EXAMPLE_URL.length);
  });
  assert.deepEqual(fetched, quickstartFiles.map((step) => step.path));
  const setup = lines.indexOf("mkdir -p stigmer-quickstart && cd ./stigmer-quickstart");
  assert.ok(setup >= 0 && setup < lines.findIndex(isFetch), "sets up the folder before either download");
  const firstUse = lines.findIndex((line, index) => index !== setup && line !== "stigmer up" && !isFetch(line));
  assert.ok(lines.findLastIndex(isFetch) < firstUse, "fetches both files before the first command that uses either");
});

test("the example files are the quickstart's, byte for byte", () => {
  for (const step of quickstartFiles) {
    assert.equal(read(`${EXAMPLE_DIR}/${step.path}`), step.content, `${EXAMPLE_DIR}/${step.path}`);
  }
});

test("examples/README.md shows the quickstart's commands, in its order", () => {
  const shown = docSteps(read("examples/README.md")).flatMap((step) => (step.kind === "command" ? [step.line] : []));
  assert.ok(shown.some((line) => line.startsWith("stigmer run ")), "shows the run");
  assert.equal(firstOutOfOrder(shown, quickstartCommands), undefined);
});

test("the README's React code is runs of the embed page's src/App.tsx, every gap marked", () => {
  const app = docSteps(read("docs/getting-started/embed-agent.mdx")).find(
    (step) => step.kind === "file" && step.path === "src/App.tsx",
  );
  assert.ok(app !== undefined, "embed-agent.mdx writes src/App.tsx");
  const runs = elidedRuns(firstFence(read("README.md"), "Put the agent in your app", "tsx").split("\n"));
  assert.ok(runs.flat().length > 10, "shows more than a fragment");
  assert.equal(firstUnmarkedGap(runs, app.content.split("\n")), undefined);
});

test("a run that skips a line without a mark, or a line out of order, is named", () => {
  const source = ["a", "", "b", "c", "d", "b", "e"];
  assert.deepEqual(elidedRuns(["a", "b", "  // …  ", "", "d"]), [["a", "b"], ["d"]]);
  assert.equal(firstUnmarkedGap([["a", "b"], ["d"]], source), undefined);
  assert.equal(firstUnmarkedGap([["b", "e"]], source), undefined);
  assert.equal(firstUnmarkedGap([["a", "c"]], source), "a");
  assert.equal(firstUnmarkedGap([["d"], ["c"]], source), "c");
  assert.equal(firstOutOfOrder(["a", "c"], ["a", "b", "c"]), undefined);
  assert.equal(firstOutOfOrder(["c", "a"], ["a", "b", "c"]), "a");
});

test("Make it yours writes the ready-made skill as the examples hold it, byte for byte", () => {
  const skill = makeItYoursFiles.find((step) => step.path === "spreadsheet-export/SKILL.md");
  assert.ok(skill !== undefined, "make-it-yours.mdx writes spreadsheet-export/SKILL.md");
  assert.equal(skill.content, read(SKILL_FILE), SKILL_FILE);
});

test("Make it yours changes the quickstart's Agent by its 10% line, then only adds the skill", () => {
  const manifests = makeItYoursFiles.filter((step) => step.path === "variance-reporter.yaml");
  assert.equal(manifests.length, 2, "the edited Agent, then the Agent with the skill");
  const original = quickstartFiles.find((step) => step.path === "variance-reporter.yaml");
  assert.ok(original !== undefined, "the quickstart writes variance-reporter.yaml");
  const changed = original.content.replace("more than 10% over or under", "more than 5% over or under");
  assert.notEqual(changed, original.content, "the quickstart's Agent flags at 10%");
  assert.equal(manifests[0].content, changed);
  assert.equal(manifests[1].content, `${changed}  skill_refs:\n    - kind: skill\n      slug: spreadsheet-export\n`);
});

test("Make it yours's own ledger has the sample's columns", () => {
  const ledger = makeItYoursFiles.find((step) => step.path === "ledger-q4.csv");
  assert.ok(ledger !== undefined, "make-it-yours.mdx writes ledger-q4.csv");
  assert.equal(ledger.content.split("\n")[0], read(`${EXAMPLE_DIR}/ledger.csv`).split("\n")[0]);
});
