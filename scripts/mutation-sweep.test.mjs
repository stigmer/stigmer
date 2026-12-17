// Tests for scripts/mutation-sweep.mjs: the targets file, the Stryker config
// it writes, the reading of Stryker's report, and the issue it keeps.
// Run via `node --test scripts/mutation-sweep.test.mjs` (wired into root `npm test`).
//
// What these guard: a targets file of the wrong shape is refused before a
// sweep starts (its `check` command included), and the committed one names
// packages that exist and globs that match tracked files; every target's config skips static mutants, writes only the
// JSON report, points every output outside the tree and removes its sandbox;
// a file mode git reports changed is read as the execute bit to put back, and
// the bit goes back wherever read is allowed, never as a fixed mode;
// a finding is named by what changed and the line of code it is on, not by
// Stryker's id or its line number, so a line moved by an edit above it keeps
// its name, two identical changes in one file stay two, and a new line with
// the same short text never hides behind an accepted one; only the changes no test noticed and the lines
// no test runs are findings, in one list; a `// Stryker disable` comment
// without a reason is listed; every target names a priority from 1 to 3,
// which its issue carries hidden and in words; the issue body carries its
// target and its keys back to the next run; the confirm step applies a change for real, keeps
// Stryker's verdict only when every related test stays green, always restores
// the file and refuses one with uncommitted changes, and its cached verdicts
// drop a refuted finding; blanked strings and emptied objects are never
// planted, nor is anything in a log line, while a condition around one still
// is; closing an issue accepts what it lists, so it reopens only for a
// new finding and lists that alone, while a finding that was caught and comes
// back is new and one whose run only timed out stays accepted, a list the page could not show whole accepts nothing, and an
// issue the sweep closes for a removed target loses its target's name; the
// body gives the targets file's command for
// checking a fix, or the script's own with its variable and the file's real
// path; the publish plan creates, rewrites, comments, closes and reopens
// exactly when it should; and an open issue whose target left the file is
// closed, while a narrowed run or a one-file check closes nothing else. Through a fake `gh` on PATH, the
// command's `--report --publish` and `--failed` end to end; through a fake
// `npx` in a throwaway repository, `--run` end to end: its record, the
// confirm step's verdicts and their cache, an interrupted run, a signal sent
// to the sweep alone, a run cut short by its budget, a dry run, a related run
// that hangs, an execute bit Stryker's restore dropped put back after a run,
// a failed one and a dry run so the next run starts, `--list`, and the
// refusals of a dirty package, an untracked
// file and a file outside it. The confirm step's budget is also driven by a
// fake clock: checks run until the deadline, the last one's limit cut to the
// time left; a check the budget cut gives no verdict, while one that hit its
// full hang limit is a catch; and no check is handed a limit of zero.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  acceptedKeys,
  applyChange,
  codeSpan,
  compareRuns,
  confirmFindings,
  confirmTimeout,
  defaultCheck,
  EXCLUDED_RULES,
  executableMode,
  findingKey,
  hasWork,
  issueTargetsPath,
  keepVerdicts,
  keysFromBody,
  MAX_BODY,
  modeChanges,
  oneLine,
  isLogLine,
  onlyLogs,
  orphanedIssues,
  PRIORITIES,
  priorityMarker,
  priorityOfBody,
  publishPlan,
  readTargets,
  reasonlessDisables,
  relatedOutcome,
  renderIssue,
  runRelatedTests,
  sliceSource,
  strykerConfig,
  strykerPlugins,
  summarize,
  targetMarker,
  targetOfBody,
  toConfirm,
  verdictsOf,
  withoutTarget,
} from "./mutation-sweep.mjs";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "mutation-sweep.mjs");

const TARGET = {
  title: "the credit gate",
  package: "backend/services/example",
  mutate: ["src/gate/**/*.ts", "!src/gate/**/__tests__/**"],
  concurrency: 2,
  priority: 2,
};

/** The command a body gives when its targets file names none. */
const CHECK = defaultCheck("test/mutation-targets.json");

const SOURCE = ["export function allowed(used: number, cap: number): boolean {", "  if (used < cap && cap > 0) return true;", "  return used < cap;", "}", ""].join("\n");

/** A Stryker mutant at line `line`, columns `from` to `to` (end exclusive). */
function mutant(id, status, mutatorName, line, from, to, replacement, coveredBy = []) {
  return { id, status, mutatorName, replacement, coveredBy, location: { start: { line, column: from }, end: { line, column: to } } };
}

/** A report for one file with these mutants and one test file naming the tests. */
function report(mutants, source = SOURCE) {
  return {
    schemaVersion: "2",
    thresholds: { high: 80, low: 60 },
    files: { "src/gate/allowed.ts": { language: "typescript", source, mutants } },
    testFiles: { "src/gate/__tests__/allowed.test.ts": { tests: [{ id: "t1", name: "allows a run under the cap" }, { id: "t2", name: "refuses a run at the cap" }] } },
  };
}

// ─── The targets file ───────────────────────────────────────────────────

test("a well-formed targets file reads with no problems", () => {
  const { targets, problems } = readTargets(JSON.stringify({ targets: { "credit-gate": TARGET } }));
  assert.deepEqual(problems, []);
  assert.equal(targets["credit-gate"].package, "backend/services/example");
});

test("a targets file may name the command its issues give for checking a fix, and that command names the target", () => {
  const targets = { "credit-gate": TARGET };
  assert.equal(readTargets(JSON.stringify({ targets })).check, undefined);
  const named = readTargets(JSON.stringify({ targets, check: "make sweep TARGET={target}" }));
  assert.deepEqual(named.problems, []);
  assert.equal(named.check, "make sweep TARGET={target}");
  for (const check of ["", "make sweep", 42, ["make sweep TARGET={target}"]]) {
    const { problems } = readTargets(JSON.stringify({ targets, check }));
    assert.equal(problems.length, 1, JSON.stringify(check));
    assert.match(problems[0], /"check" is the command that checks a fix in one file, with \{target\}/);
  }
});

test("a targets file of the wrong shape names every problem", () => {
  assert.match(readTargets("{").problems[0], /not JSON/);
  assert.deepEqual(readTargets("{}").problems, ['needs a "targets" object']);
  const { problems } = readTargets(
    JSON.stringify({ targets: { Bad_Name: { title: "", package: "../escape", mutate: ["!only/excludes/**"], concurrency: 0 } } }),
  );
  assert.equal(problems.length, 6);
  assert.ok(problems.some((p) => p.includes('"package"')));
  assert.ok(problems.some((p) => p.includes('"priority"')));
  assert.ok(problems.some((p) => p.includes('"mutate"')));
  assert.ok(problems.some((p) => p.includes('"concurrency"')));
});

test("every target names a priority from 1 to 3, and the refusal says what each means", () => {
  assert.deepEqual(Object.keys(PRIORITIES), ["1", "2", "3"]);
  for (const priority of [1, 2, 3]) {
    assert.deepEqual(readTargets(JSON.stringify({ targets: { "credit-gate": { ...TARGET, priority } } })).problems, [], String(priority));
  }
  const { priority: _dropped, ...unprioritized } = TARGET;
  for (const target of [unprioritized, { ...TARGET, priority: 0 }, { ...TARGET, priority: 4 }, { ...TARGET, priority: 1.5 }, { ...TARGET, priority: "1" }, { ...TARGET, priority: null }]) {
    const { problems } = readTargets(JSON.stringify({ targets: { "credit-gate": target } }));
    assert.equal(problems.length, 1, JSON.stringify(target.priority));
    assert.match(problems[0], /target "credit-gate": "priority" is a whole number from 1 \(most dangerous\) to 3: 1 access and agent safety, 2 money and usage, 3 the engine's other decisions$/);
  }
});

test("the committed targets file names real code: every package exists, and every glob matches a tracked file", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const { targets, problems } = readTargets(readFileSync(join(root, "test/mutation-targets.json"), "utf8"));
  assert.deepEqual(problems, []);
  assert.ok(Object.keys(targets).length > 0);
  for (const [name, target] of Object.entries(targets)) {
    assert.ok(existsSync(join(root, target.package, "package.json")), `${name}: ${target.package} is a package`);
    for (const glob of target.mutate.filter((g) => !g.startsWith("!"))) {
      assert.ok(!/[{}]/.test(glob), `${name}: "${glob}" uses a brace set, which git's glob pathspec (how this test reads it) does not have; write one glob per file`);
      const files = spawnSync("git", ["ls-files", "--", `:(glob)${target.package}/${glob}`], { cwd: root, encoding: "utf8" }).stdout.trim();
      assert.notEqual(files, "", `${name}: "${glob}" matches no tracked file under ${target.package}; after a rename the target would sweep nothing and close its issue as clean`);
    }
  }
});

test("every target's config skips static mutants, writes only JSON, keeps outputs outside the tree, removes its sandbox", () => {
  const config = strykerConfig(TARGET, "/out/credit-gate");
  assert.equal(config.testRunner, "vitest");
  assert.deepEqual(config.checkers, ["typescript"]);
  assert.ok(config.plugins.includes("@stryker-mutator/typescript-checker"));
  assert.equal(config.dryRunTimeoutMinutes, 60);
  assert.equal(config.testFiles, undefined, "every test that imports a file counts, never only the target's own");
  assert.equal(config.ignoreStatic, true);
  assert.deepEqual(config.mutator.excludedMutations, ["StringLiteral", "ObjectLiteral"]);
  assert.deepEqual(EXCLUDED_RULES, config.mutator.excludedMutations);
  assert.ok(config.plugins.includes(SCRIPT), "the script is the plugin that brings the ignorer");
  assert.deepEqual(config.ignorers, strykerPlugins.map((plugin) => plugin.name));
  assert.deepEqual(config.reporters, ["json", "progress"]);
  assert.ok(!config.reporters.includes("dashboard"));
  assert.equal(config.jsonReporter.fileName, "/out/credit-gate/mutation.json");
  assert.equal(config.incrementalFile, "/out/credit-gate/stryker-incremental.json");
  assert.equal(config.cleanTempDir, "always");
  assert.equal(config.inPlace, true, "a test that reads a fixture outside its package breaks in a copy one directory deeper");
  assert.equal(config.incremental, true);
  assert.deepEqual(config.mutate, TARGET.mutate);
  assert.equal(config.concurrency, 2);
});

test("a dry run asks Stryker for its first run only, and keeps no incremental file", () => {
  const config = strykerConfig(TARGET, "/out/credit-gate", { dryRun: true });
  assert.equal(config.dryRunOnly, true);
  assert.equal(config.incremental, false);
  assert.deepEqual(config.mutate, TARGET.mutate);
  assert.equal(strykerConfig(TARGET, "/out/credit-gate").dryRunOnly, undefined);
});

test("--only sweeps one file and does not read or write the incremental file", () => {
  const config = strykerConfig(TARGET, "/out/credit-gate", { only: "src/gate/allowed.ts" });
  assert.deepEqual(config.mutate, ["src/gate/allowed.ts"]);
  assert.equal(config.incremental, false);
});

// ─── Log lines ──────────────────────────────────────────────────────────

/** Syntax nodes as Babel, Stryker's parser, shapes them. */
const id = (name) => ({ type: "Identifier", name });
const member = (path, type = "MemberExpression") => path.split(".").map((name) => (name === "this" ? { type: "ThisExpression" } : id(name))).reduce((object, property) => ({ type, object, property, computed: false }));
const call = (path) => ({ type: "CallExpression", callee: path.includes(".") ? member(path) : id(path), arguments: [] });
const statement = (expression) => ({ type: "ExpressionStatement", expression });
const block = (...body) => ({ type: "BlockStatement", body });

test("a call to a logger, or to a function named for logging, is a log line; any other call is not", () => {
  for (const path of ["console.warn", "logger.info", "deps.logger.error", "this.deps.logger.debug", "logRefusal", "logChannelRefusal", "logInvalidToken"]) {
    assert.equal(onlyLogs(statement(call(path))), true, path);
  }
  assert.equal(onlyLogs(statement({ type: "OptionalCallExpression", callee: member("logger.warn", "OptionalMemberExpression"), arguments: [] })), true, "logger?.warn()");
  for (const path of ["logIn", "logOut", "logout", "log", "held.push", "audit.info", "Math.log", "logger.flush", "logger.info.bind", "console"]) {
    assert.equal(onlyLogs(statement(call(path))), false, path);
  }
  assert.equal(onlyLogs(statement({ type: "CallExpression", callee: { ...member("logger.warn"), computed: true }, arguments: [] })), false, "logger[warn]()");
});

test("a block or an arrow function is a log line only when logging is all it does", () => {
  const log = statement(call("logger.warn"));
  assert.equal(onlyLogs(block(log, log)), true);
  assert.equal(onlyLogs(block(log, statement(call("tuples.push")))), false);
  assert.equal(onlyLogs(block()), false, "an empty block logs nothing");
  assert.equal(onlyLogs({ type: "ArrowFunctionExpression", body: call("logger.warn") }), true);
  assert.equal(onlyLogs({ type: "ArrowFunctionExpression", body: call("release") }), false);
  assert.equal(onlyLogs({ type: "IfStatement", test: call("release"), consequent: block(log) }), false, "the condition can do more than decide to log");
  assert.equal(onlyLogs({ type: "ReturnStatement", argument: call("logger.warn") }), false);
});

test("a log call marked as a record is swept like any code, its call and arguments included", () => {
  const marked = (value) => {
    const inner = call("console.log");
    const outer = { ...statement(inner), leadingComments: [{ type: "CommentLine", value }] };
    const statementPath = { node: outer, parentPath: { node: block(outer) } };
    return [statementPath, { node: inner, parentPath: statementPath }];
  };
  for (const path of marked(" mutation-sweep: a record its tests parse")) assert.equal(isLogLine(path), false, path.node.type);
  for (const path of marked(" the receipt")) assert.equal(isLogLine(path), true, `any other comment changes nothing: ${path.node.type}`);
});

test("Stryker is handed an ignorer that names a reason for a log line, and none for other code", () => {
  const [{ kind, value }] = strykerPlugins;
  assert.equal(kind, "Ignore");
  assert.match(value.shouldIgnore({ node: statement(call("logger.warn")) }), /log line/);
  assert.equal(value.shouldIgnore({ node: statement(call("held.push")) }), undefined);
});

// ─── What Stryker's restore leaves behind ───────────────────────────────

/** One record of `git diff --raw -z`, as git prints it worktree against the index. */
const rawRecord = (from, to, status, path) => `:${from} ${to} 63d8dbd 0000000 ${status}\0${path}\0`;

test("a mode git reports changed is read as the bit to put back; content, a deletion, a link or a submodule is not", () => {
  const cases = [
    ["an executable file that lost its bit", rawRecord("100755", "100644", "M", "bin/run.mjs"), [{ path: "bin/run.mjs", executable: true }]],
    ["a plain file that gained one", rawRecord("100644", "100755", "M", "src/a.ts"), [{ path: "src/a.ts", executable: false }]],
    ["content and mode changed together", rawRecord("100755", "100644", "M", "bin/edited.mjs"), [{ path: "bin/edited.mjs", executable: true }]],
    ["content changed alone", rawRecord("100644", "100644", "M", "src/b.ts"), []],
    ["a deletion", rawRecord("100644", "000000", "D", "src/gone.ts"), []],
    ["a symlink", rawRecord("120000", "100644", "T", "src/link"), []],
    ["a submodule", rawRecord("160000", "160000", "M", "vendor/sub"), []],
    ["a path with a space", rawRecord("100755", "100644", "M", "bin/a b.mjs"), [{ path: "bin/a b.mjs", executable: true }]],
    ["a path with a newline", rawRecord("100755", "100644", "M", "bin/odd\nname.mjs"), [{ path: "bin/odd\nname.mjs", executable: true }]],
    ["no output", "", []],
  ];
  for (const [name, raw, expected] of cases) assert.deepEqual(modeChanges(raw), expected, name);
  assert.deepEqual(
    modeChanges(cases.map(([, raw]) => raw).join("")),
    cases.flatMap(([, , expected]) => expected),
    "every record of one output is read, in order",
  );
});

test("an execute bit is put back wherever read is allowed, or taken off everywhere, and the rest of the mode is kept", () => {
  assert.equal(executableMode(0o644, true), 0o755);
  assert.equal(executableMode(0o640, true), 0o750);
  assert.equal(executableMode(0o600, true), 0o700);
  assert.equal(executableMode(0o755, false), 0o644);
  assert.equal(executableMode(0o750, false), 0o640);
  assert.equal(executableMode(0o700, false), 0o600);
  assert.equal(executableMode(0o755, true), 0o755);
  assert.equal(executableMode(0o100644, true), 0o100755, "the file-type bits are kept");
  assert.equal(executableMode(0o100755, false), 0o100644);
});

// ─── Reading the report ─────────────────────────────────────────────────

test("a location's text is sliced with 1-based lines and columns and an exclusive end", () => {
  assert.equal(sliceSource(SOURCE, { start: { line: 2, column: 7 }, end: { line: 2, column: 17 } }), "used < cap");
  assert.equal(sliceSource("ab\ncd\nef", { start: { line: 1, column: 2 }, end: { line: 3, column: 2 } }), "b\ncd\ne");
});

test("long or multi-line text is flattened to one short line", () => {
  assert.equal(oneLine("a\n   b"), "a b");
  assert.equal(oneLine("x".repeat(100), 10), `${"x".repeat(9)}…`);
});

test("only the changes no test noticed and the lines no test runs are findings, counted apart", () => {
  const summary = summarize(
    report([
      mutant("1", "Killed", "EqualityOperator", 2, 7, 17, "used <= cap", ["t1", "t2"]),
      mutant("2", "Survived", "EqualityOperator", 2, 21, 28, "cap >= 0", ["t1"]),
      mutant("3", "NoCoverage", "BlockStatement", 3, 3, 21, "{}"),
      mutant("4", "Timeout", "ConditionalExpression", 2, 7, 28, "true"),
      mutant("5", "Ignored", "StringLiteral", 1, 1, 2, '""'),
      mutant("6", "CompileError", "ArrowFunction", 1, 1, 2, "() => undefined"),
    ]),
    "backend/services/example",
  );
  assert.deepEqual(summary.counts, { total: 6, killed: 1, survived: 1, refuted: 0, timeout: 1, noCoverage: 1, ignored: 1, errors: 1 });
  assert.equal(summary.judged, 4, "a change Stryker never planted, or that does not compile, is not one the tests judged");
  assert.equal(summary.score, 50);
  assert.deepEqual(
    summary.findings.map((f) => [f.status, f.path, f.line, f.original, f.replacement, f.tests]),
    [
      ["Survived", "backend/services/example/src/gate/allowed.ts", 2, "cap > 0", "cap >= 0", ["allows a run under the cap"]],
      ["NoCoverage", "backend/services/example/src/gate/allowed.ts", 3, "return used < cap;", "{}", []],
    ],
  );
});

test("a finding keeps its name when an edit above moves its line", () => {
  const before = summarize(report([mutant("1", "Survived", "EqualityOperator", 3, 10, 20, "used <= cap")]), "pkg").findings[0];
  const moved = summarize(report([mutant("9", "Survived", "EqualityOperator", 4, 10, 20, "used <= cap")], `// a new first line\n${SOURCE}`), "pkg").findings[0];
  assert.equal(moved.original, before.original);
  assert.equal(moved.key, before.key);
  assert.notEqual(moved.line, before.line);
});

test("two identical changes in one file are two findings", () => {
  const source = "const a = x < y;\nconst b = x < y;\n";
  const { findings } = summarize(
    report([mutant("1", "Survived", "EqualityOperator", 2, 11, 16, "x <= y"), mutant("2", "Survived", "EqualityOperator", 1, 11, 16, "x <= y")], source),
    "pkg",
  );
  assert.equal(findings.length, 2);
  assert.notEqual(findings[0].key, findings[1].key);
  assert.equal(findings[0].line, 1);
  assert.equal(findingKey("f", "m", "o", "r", 0), findingKey("f", "m", "o", "r", 0));
  assert.notEqual(findingKey("f", "m", "o", "r", 0), findingKey("f", "m", "o", "r", 1));
});

test("a finding keeps its name when an identical change before it starts being caught", () => {
  const source = "const a = x < y;\nconst b = x < y;\n";
  const both = summarize(report([mutant("1", "Survived", "EqualityOperator", 1, 11, 16, "x <= y"), mutant("2", "Survived", "EqualityOperator", 2, 11, 16, "x <= y")], source), "pkg");
  const firstCaught = summarize(report([mutant("1", "Killed", "EqualityOperator", 1, 11, 16, "x <= y"), mutant("2", "Survived", "EqualityOperator", 2, 11, 16, "x <= y")], source), "pkg");
  assert.equal(firstCaught.findings.length, 1);
  assert.equal(firstCaught.findings[0].key, both.findings[1].key, "the second change keeps its own name");
  assert.equal(firstCaught.findings[0].confirmKey, both.findings[1].confirmKey, "and its cached verdict");
});

test("on identical lines, each change keeps its own cached verdict when one before it starts being caught", () => {
  const source = "if (x < y) go();\nif (x < y) go();\n";
  const at = (line, status) => mutant(String(line), status, "EqualityOperator", line, 5, 10, "x <= y");
  const both = summarize(report([at(1, "Survived"), at(2, "Survived")], source), "pkg").findings;
  const second = summarize(report([at(1, "Killed"), at(2, "Survived")], source), "pkg").findings;
  assert.equal(new Set(both.map((f) => f.key)).size, 2);
  assert.deepEqual(second.map((f) => f.confirmKey), [both[1].confirmKey]);
});

test("a disable comment without a reason is listed; one with a reason, and a restore, are not", () => {
  const source = [
    "// Stryker disable next-line EqualityOperator: the count never equals the cap; the cap is checked first",
    "// Stryker disable next-line EqualityOperator",
    "// Stryker disable all",
    "// Stryker disable all:",
    "// Stryker restore all",
  ].join("\n");
  assert.deepEqual(
    reasonlessDisables(source).map((d) => d.line),
    [2, 3, 4],
  );
  const summary = summarize(report([], source), "pkg");
  assert.equal(summary.reasonless.length, 3);
  assert.equal(summary.reasonless[0].path, "pkg/src/gate/allowed.ts");
  assert.ok(hasWork(summary));
});

test("a block-comment disable without a reason is listed, inline or not", () => {
  const source = [
    "/* Stryker disable next-line BlockStatement */",
    "} catch /* Stryker disable next-line BlockStatement: a catch block needs it here */ {",
    "/* Stryker disable all: known */",
    "/* Stryker disable next-line EqualityOperator */ const y = 1;",
    "/* Stryker disable next-line EqualityOperator: a star * is fine */",
    "/* Stryker disable next-line",
    "   Rule: */",
  ].join("\n");
  assert.deepEqual(
    reasonlessDisables(source).map((d) => d.line),
    [1, 4, 6],
  );
});

test("a refuted finding is dropped and counted caught; a confirmed one is marked", () => {
  const mutants = [mutant("1", "Survived", "EqualityOperator", 2, 21, 28, "cap >= 0"), mutant("2", "Survived", "LogicalOperator", 2, 7, 28, "used < cap || cap > 0")];
  const first = summarize(report(mutants), "pkg");
  assert.deepEqual(first.survivedKeys, first.findings.map((f) => f.confirmKey));
  const [refuted, kept] = first.findings;
  const second = summarize(report(mutants), "pkg", { confirmed: { [refuted.confirmKey]: false, [kept.confirmKey]: true } });
  assert.equal(second.counts.refuted, 1);
  assert.equal(second.counts.survived, 1);
  assert.deepEqual(second.findings.map((f) => [f.key, f.confirmed]), [[kept.key, true]]);
  assert.equal(second.score, 50);
  assert.deepEqual(second.survivedKeys, first.survivedKeys, "a refuted finding's verdict stays cached");
});

test("a cached verdict no longer applies once its file changes", () => {
  const m = [mutant("1", "Survived", "EqualityOperator", 2, 21, 28, "cap >= 0")];
  const before = summarize(report(m), "pkg").findings[0];
  const edited = summarize(report(m, `${SOURCE}// edited\n`), "pkg", { confirmed: { [before.confirmKey]: false } });
  assert.equal(edited.findings[0].key, before.key);
  assert.notEqual(edited.findings[0].confirmKey, before.confirmKey);
  assert.equal(edited.counts.refuted, 0);
});

test("only the unchecked not-noticed findings are confirmed, never a line no test runs", () => {
  const summary = summarize(
    report([
      mutant("1", "Survived", "EqualityOperator", 2, 21, 28, "cap >= 0"),
      mutant("2", "Survived", "LogicalOperator", 2, 7, 28, "x"),
      mutant("3", "NoCoverage", "BlockStatement", 3, 3, 21, "{}"),
    ]),
    "pkg",
    { confirmed: {} },
  );
  assert.deepEqual(toConfirm(summary).map((f) => f.mutator), ["LogicalOperator", "EqualityOperator"], "applying a change to a line no test runs would prove nothing");
  summary.findings[0].confirmed = true;
  assert.deepEqual(toConfirm(summary).map((f) => f.mutator), ["EqualityOperator"]);
});

test("a change is applied by its exact location", () => {
  assert.equal(applyChange(SOURCE, { start: { line: 2, column: 7 }, end: { line: 2, column: 17 } }, "used <= cap").split("\n")[1], "  if (used <= cap && cap > 0) return true;");
  assert.equal(applyChange("ab\ncd\nef", { start: { line: 1, column: 2 }, end: { line: 3, column: 2 } }, "X"), "aXf");
});

test("a related run is red only when a test failed, green only when tests ran and passed, and interrupted when killed", () => {
  const report = (total, failed, failedSuites = 0, passed = total - failed) => ({ numTotalTests: total, numPassedTests: passed, numFailedTests: failed, numFailedTestSuites: failedSuites, testResults: [] });
  assert.equal(relatedOutcome({ status: 1, signal: null }, report(5, 2)), "red");
  assert.equal(relatedOutcome({ status: 0, signal: null }, report(5, 0)), "green");
  assert.equal(relatedOutcome({ status: null, signal: "SIGINT" }, report(5, 2)), "interrupted");
  assert.equal(relatedOutcome({ status: 130, signal: null }, undefined), "interrupted", "vitest catches SIGINT and exits 130 with no report");
  assert.equal(relatedOutcome({ status: 143, signal: null }, undefined), "interrupted", "and SIGTERM, 143");
  assert.equal(relatedOutcome({ status: null, signal: "SIGTERM", error: Object.assign(new Error("spawnSync npx ETIMEDOUT"), { code: "ETIMEDOUT" }) }, undefined), "timeout");
  assert.equal(relatedOutcome({ status: 1, signal: null }, report(5, 0, 1), { afterGreen: true }), "red", "a test file that fails to load right after a green run: the change broke it");
  assert.equal(relatedOutcome({ status: 1, signal: null }, report(0, 0, 2), { afterGreen: true }), "red", "every related file failed to load, so no test ran: still the change's doing");
  assert.equal(relatedOutcome({ status: 1, signal: null }, report(0, 0, 2)), "inconclusive", "the same with no green run just before proves nothing");
  assert.equal(relatedOutcome({ status: 1, signal: null }, undefined), "inconclusive", "no report: a crash proves nothing");
  assert.equal(relatedOutcome({ status: 1, signal: null }, report(0, 0)), "inconclusive", "no test ran");
  assert.equal(relatedOutcome({ status: 0, signal: null }, report(5, 0, 0, 0)), "inconclusive", "every test skipped: vitest counts them in its total, but none ran");
  assert.equal(relatedOutcome({ status: 1, signal: null }, report(5, 0, 1)), "inconclusive", "a file that failed to load, as when an engine is down");
  assert.equal(relatedOutcome({ status: 1, signal: null }, report(5, 0)), "inconclusive", "red exit with no failed test");
});

/** A package directory holding SOURCE as src/gate/allowed.ts, and the two findings on its line 2. */
function confirmFixture() {
  const dir = mkdtempSync(join(tmpdir(), "mutation-sweep-confirm-"));
  mkdirSync(join(dir, "src/gate"), { recursive: true });
  writeFileSync(join(dir, "src/gate/allowed.ts"), SOURCE);
  const summary = summarize(
    report([mutant("1", "Survived", "EqualityOperator", 2, 21, 28, "cap >= 0"), mutant("2", "Survived", "LogicalOperator", 2, 7, 28, "used < cap || cap > 0")]),
    "pkg",
  );
  return { dir, file: join(dir, "src/gate/allowed.ts"), findings: toConfirm(summary) };
}

test("the confirm step keeps a finding only when the related tests stay green, and always restores the file", () => {
  const { dir, file, findings } = confirmFixture();
  try {
    const seen = [];
    const { verdicts, interrupted } = confirmFindings(findings, dir, {
      isClean: () => true,
      hashFile: (test) => `hash-of-${test}`,
      runRelated: (relativePath) => {
        const text = readFileSync(join(dir, relativePath), "utf8");
        seen.push(text.split("\n")[1]);
        return { outcome: text.includes("||") ? "red" : "green", tests: ["src/gate/__tests__/allowed.test.ts"] };
      },
    });
    assert.equal(interrupted, false);
    assert.deepEqual(seen, [SOURCE.split("\n")[1], "  if (used < cap || cap > 0) return true;", "  if (used < cap && cap >= 0) return true;"], "one unchanged run first, then each change");
    assert.deepEqual(Object.values(verdicts).map((v) => v.verdict), [false, true]);
    assert.deepEqual(Object.values(verdicts)[0].tests, { "src/gate/__tests__/allowed.test.ts": "hash-of-src/gate/__tests__/allowed.test.ts" });
    assert.equal(readFileSync(file, "utf8"), SOURCE);

    assert.throws(
      () => confirmFindings(findings, dir, { isClean: () => true, hashFile: () => "h", runRelated: (p) => { if (readFileSync(join(dir, p), "utf8") !== SOURCE) throw new Error("vitest crashed"); return { outcome: "green", tests: [] }; } }),
      /vitest crashed/,
    );
    assert.equal(readFileSync(file, "utf8"), SOURCE, "a crash mid-run still restores the file");
    assert.throws(() => confirmFindings(findings, dir, { isClean: () => false, hashFile: () => "h", runRelated: () => ({ outcome: "green", tests: [] }) }), /uncommitted changes/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an interrupted or unclear run gives no verdict, and tests not green before any change skip the file", () => {
  const { dir, file, findings } = confirmFixture();
  try {
    let calls = 0;
    const interruptedRun = confirmFindings(findings, dir, {
      isClean: () => true,
      hashFile: () => "h",
      runRelated: () => (++calls === 1 ? { outcome: "green", tests: [] } : { outcome: "interrupted", tests: [] }),
    });
    assert.deepEqual(interruptedRun, { verdicts: {}, interrupted: true });
    assert.equal(calls, 2, "it stops at the interruption");
    assert.equal(readFileSync(file, "utf8"), SOURCE);

    const unclear = confirmFindings(findings, dir, { isClean: () => true, hashFile: () => "h", runRelated: (p) => ({ outcome: readFileSync(join(dir, p), "utf8") === SOURCE ? "green" : "inconclusive", tests: [] }) });
    assert.deepEqual(unclear.verdicts, {});

    const logged = [];
    const redFirst = confirmFindings(findings, dir, { isClean: () => true, hashFile: () => "h", runRelated: () => ({ outcome: "red", tests: [] }), log: (l) => logged.push(l) });
    assert.deepEqual(redFirst.verdicts, {}, "a red run before any change would read as a catch");
    assert.match(logged[0], /red before any change, so 2 finding\(s\) stay not re-checked/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a change that makes the tests hang is caught, and a changed run is limited to three times the unchanged one", () => {
  const { dir, findings } = confirmFixture();
  try {
    const seen = [];
    const { verdicts } = confirmFindings(findings, dir, {
      isClean: () => true,
      hashFile: () => "h",
      runRelated: (p, options) => {
        seen.push(options);
        return { outcome: readFileSync(join(dir, p), "utf8") === SOURCE ? "green" : "timeout", tests: [] };
      },
    });
    assert.deepEqual(Object.values(verdicts).map((v) => v.verdict), [false, false]);
    assert.deepEqual(seen[0], { timeoutMs: undefined, afterGreen: false }, "the unchanged run has no limit");
    assert.equal(seen[1].afterGreen, true);
    assert.ok(seen[1].timeoutMs >= 120_000);
    assert.equal(confirmTimeout(60_000), 180_000);
    assert.equal(confirmTimeout(1_000), 120_000);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the confirm step runs changed runs until the budget ends, cutting the last one's limit to the time left, and says how many it left", () => {
  const { dir, file, findings } = confirmFixture();
  try {
    const minute = 60_000;
    let clock = 0;
    const seen = [];
    const logged = [];
    // Every run, unchanged or changed, takes 4 minutes, so the hang limit is 12.
    const runRelated = (p, options) => {
      seen.push(options);
      clock += 4 * minute;
      return { outcome: "green", tests: [] };
    };
    const options = (deadline) => ({ isClean: () => true, hashFile: () => "h", runRelated, log: (l) => logged.push(l), deadline, now: () => clock });

    // 10 minutes left after the unchanged run: the first changed run gets 10, the second the 6 still left.
    const both = confirmFindings(findings, dir, options(14 * minute));
    assert.equal(Object.keys(both.verdicts).length, 2, "a 12-minute reserve would have started neither");
    assert.deepEqual(seen.map((o) => o.timeoutMs), [14 * minute, 10 * minute, 6 * minute], "each run is handed the smaller of its hang limit and the time left");
    assert.deepEqual(logged.filter((l) => l.startsWith("budget")), []);
    assert.equal(readFileSync(file, "utf8"), SOURCE);

    // 6 minutes left after the unchanged run: one changed run fits; then 2 are left, less than the unchanged run took.
    clock = 0;
    seen.length = 0;
    logged.length = 0;
    const one = confirmFindings(findings, dir, options(10 * minute));
    assert.equal(Object.keys(one.verdicts).length, 1);
    assert.deepEqual(seen.map((o) => o.timeoutMs), [10 * minute, 6 * minute]);
    assert.deepEqual(logged.filter((l) => l.startsWith("budget")), ["budget reached; 1 finding(s) left not re-checked"]);

    clock = 200_000;
    logged.length = 0;
    seen.length = 0;
    const spent = confirmFindings(findings, dir, options(200_000));
    assert.deepEqual(spent.verdicts, {});
    assert.equal(seen.length, 0, "no run starts with no time left");
    assert.deepEqual(logged, ["budget reached; 2 finding(s) left not re-checked"], "at the deadline exactly nothing starts: a zero limit would be none");

    clock = 0;
    logged.length = 0;
    const cutShort = confirmFindings(findings, dir, { isClean: () => true, hashFile: () => "h", runRelated: () => ({ outcome: "timeout", tests: [] }), log: (l) => logged.push(l), deadline: 60_000, now: () => clock });
    assert.deepEqual(cutShort, { verdicts: {}, interrupted: false });
    assert.deepEqual(logged, ["budget reached; 2 finding(s) left not re-checked"], "an unchanged run cut short by the budget is the budget, not a red file");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a changed run the budget cut gives no verdict, while one that hit its full hang limit is still a catch", () => {
  const { dir, file, findings } = confirmFixture();
  try {
    const minute = 60_000;
    let clock = 0;
    const seen = [];
    const logged = [];
    // The unchanged run takes 4 minutes; every changed run runs until it is stopped.
    const runRelated = (p, options) => {
      seen.push(options);
      if (readFileSync(join(dir, p), "utf8") === SOURCE) {
        clock += 4 * minute;
        return { outcome: "green", tests: [] };
      }
      clock += options.timeoutMs;
      return { outcome: "timeout", tests: [] };
    };
    const options = (deadline) => ({ isClean: () => true, hashFile: () => "h", runRelated, log: (l) => logged.push(l), deadline, now: () => clock });

    const cut = confirmFindings(findings, dir, options(9 * minute));
    assert.deepEqual(cut, { verdicts: {}, interrupted: false }, "the tests did not hang: the budget stopped them");
    assert.deepEqual(seen.map((o) => o.timeoutMs), [9 * minute, 5 * minute], "the cut run was started with the 5 minutes left");
    assert.deepEqual(logged, ["budget reached; 2 finding(s) left not re-checked"], "the cut finding is still not re-checked");
    assert.equal(readFileSync(file, "utf8"), SOURCE, "the file is restored after a cut run");

    clock = 0;
    seen.length = 0;
    logged.length = 0;
    const hung = confirmFindings(findings, dir, options(1_000 * minute));
    assert.deepEqual(Object.values(hung.verdicts).map((v) => v.verdict), [false, false]);
    assert.deepEqual(seen.map((o) => o.timeoutMs), [1_000 * minute, 12 * minute, 12 * minute]);
    assert.equal(logged.length, 2);
    for (const line of logged) assert.match(line, /^refuted .* \(the tests hung\)$/);
    assert.equal(readFileSync(file, "utf8"), SOURCE);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("no changed run is handed a limit of zero, even after an unchanged run that measured 0 ms", () => {
  const { dir, findings } = confirmFixture();
  try {
    const deadline = 5_000;
    let baselineDone = false;
    let readsAfter = 0;
    // The first read after the unchanged run measures it as 0 ms; every later read is at the deadline.
    const now = () => (!baselineDone ? 0 : readsAfter++ === 0 ? 0 : deadline);
    const seen = [];
    const logged = [];
    const { verdicts } = confirmFindings(findings, dir, {
      isClean: () => true,
      hashFile: () => "h",
      runRelated: (p, options) => {
        seen.push(options);
        baselineDone = true;
        return { outcome: "green", tests: [] };
      },
      log: (l) => logged.push(l),
      deadline,
      now,
    });
    assert.deepEqual(verdicts, {});
    assert.equal(seen.length, 1, "only the unchanged run: spawnSync reads a limit of 0 as no limit");
    assert.deepEqual(logged, ["budget reached; 2 finding(s) left not re-checked"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a code span survives backticks in its text, and keeps an issue number from becoming a link", () => {
  assert.equal(codeSpan("cap > 0"), "`cap > 0`");
  assert.equal(codeSpan("`${a}` b"), "`` `${a}` b ``");
  assert.equal(codeSpan("a ``b`` c"), "```a ``b`` c```");
  const summary = summarize(report([mutant("1", "Survived", "EqualityOperator", 2, 21, 28, "cap >= 0", ["t9"])]), "pkg");
  summary.findings[0].tests = ["keeps the grant (#776) and cloud #226"];
  const { body } = renderIssue({ name: "credit-gate", target: TARGET, check: CHECK, summary });
  assert.match(body, /ran by: `keeps the grant \(#776\) and cloud #226`/);
});

test("a cached verdict is kept only while its finding is reported and the tests that judged it are unchanged", () => {
  const cached = {
    "a@1": { verdict: false, tests: { "t/x.test.ts": "h1" } },
    "b@1": { verdict: true, tests: { "t/x.test.ts": "h1", "t/y.test.ts": "h2" } },
    "c@1": { verdict: true, tests: {} },
    "d@1": { verdict: false, tests: { "t/gone.test.ts": "h3" } },
  };
  const hashes = { "t/x.test.ts": "h1", "t/y.test.ts": "changed" };
  const kept = keepVerdicts(cached, new Set(["a@1", "b@1", "d@1"]), (t) => hashes[t]);
  assert.deepEqual(Object.keys(kept), ["a@1"], "b: a test changed; c: no longer reported; d: its test is gone");
  assert.deepEqual(verdictsOf(kept), { "a@1": false });
});

test("a run with no mutants judged has no score", () => {
  assert.equal(summarize(report([]), "pkg").score, undefined);
});

// ─── The issue ──────────────────────────────────────────────────────────

test("what changed between two runs is the keys new and the keys gone", () => {
  assert.deepEqual(compareRuns(["a", "b"], ["b", "c"]), { added: ["c"], gone: ["a"] });
  assert.deepEqual(compareRuns([], []), { added: [], gone: [] });
});

test("the body names its target and carries this run's keys back to the next run", () => {
  const summary = summarize(
    report([mutant("2", "Survived", "EqualityOperator", 2, 21, 28, "cap >= 0", ["t1", "t2"]), mutant("3", "NoCoverage", "BlockStatement", 3, 3, 21, "{}")]),
    "backend/services/example",
  );
  const { title, body } = renderIssue({ name: "credit-gate", target: TARGET, check: CHECK, summary, change: { added: ["x"], gone: [] }, commit: "0123456789abcdef", runUrl: "https://example.test/run/1" });
  assert.equal(title, "Mutation sweep: the credit gate -- 2 changes no test notices", "a line no test runs counts with the rest");
  assert.ok(body.startsWith(`${targetMarker("credit-gate")}\n${priorityMarker(2)}\n`));
  assert.equal(priorityOfBody(body), 2);
  assert.match(body, /priority 2 of 3: money and usage · \[run\]\(https:\/\/example\.test\/run\/1\)/);
  assert.deepEqual(keysFromBody(body), summary.findings.map((f) => f.key));
  assert.match(body, /### Not noticed \(2\)/);
  assert.equal(body.match(/^### /gm).length, 1, "one list");
  assert.match(body, /- L3 `return used < cap;` -> `\{\}` \(BlockStatement\) \(no test runs this line\)/);
  assert.match(body, /Closing this issue says the rest is not worth a test\. It reopens only for a new one\./);
  assert.match(body, /- L2 `cap > 0` -> `cap >= 0` \(EqualityOperator\) -- ran by: `allows a run under the cap` and 1 more/);
  assert.match(body, /`0123456789`|`012345678`/);
  assert.match(body, /1 new and 0 gone since the last run/);
  assert.ok(body.includes("\nSTIGMER_TEST_GATE=1 node scripts/mutation-sweep.mjs --targets test/mutation-targets.json --run credit-gate --out <dir> --only <file>\n"), body);
  assert.match(body, /\(not re-checked\)/);
});

test("the default command names the targets file from the repository root, never by a path of the machine that ran it", () => {
  const repo = join(tmpdir(), "repo");
  assert.equal(issueTargetsPath(join(repo, "test", "mutation-targets.json"), repo), "test/mutation-targets.json");
  assert.equal(issueTargetsPath(join(repo, "test", ".", "mutation-targets.json"), repo), "test/mutation-targets.json");
  assert.equal(issueTargetsPath(join(tmpdir(), "elsewhere.json"), repo), join(tmpdir(), "elsewhere.json"));
  assert.equal(issueTargetsPath(repo, repo), repo);
});

test("the body gives the targets file's own command for checking a fix, with the target's name in it", () => {
  const summary = summarize(report([mutant("2", "Survived", "EqualityOperator", 2, 21, 28, "cap >= 0", ["t1"])]), TARGET.package);
  const { body } = renderIssue({ name: "credit-gate", target: TARGET, check: "make sweep TARGET={target} ONLY=<file> # {target}", summary });
  assert.ok(body.includes("\nmake sweep TARGET=credit-gate ONLY=<file> # credit-gate\n"), body);
  assert.ok(!body.includes("node scripts/mutation-sweep.mjs"), body);
});

test("a change Stryker missed and a re-check caught is reported as caught, and a confirmed one is not marked", () => {
  const mutants = [mutant("1", "Survived", "EqualityOperator", 2, 21, 28, "cap >= 0"), mutant("3", "Survived", "LogicalOperator", 2, 7, 28, "x")];
  const first = summarize(report(mutants), "pkg");
  const byMutator = Object.fromEntries(first.findings.map((f) => [f.mutator, f.confirmKey]));
  const summary = summarize(report(mutants), "pkg", { confirmed: { [byMutator.EqualityOperator]: true, [byMutator.LogicalOperator]: false } });
  const { title, body } = renderIssue({ name: "credit-gate", target: TARGET, check: CHECK, summary });
  assert.equal(title, "Mutation sweep: the credit gate -- 1 change no test notices");
  assert.match(body, /1 that Stryker missed were caught on re-check/);
  assert.doesNotMatch(body, /- L\d+ .*\(not re-checked\)/);
});

test("a body over the listing budget says how many more there are", () => {
  const mutants = Array.from({ length: 230 }, (_, i) => mutant(String(i), "Survived", "BooleanLiteral", 1, 1, 2, `v${i}`));
  const summary = summarize(report(mutants, "e\n"), "pkg");
  const { body } = renderIssue({ name: "credit-gate", target: TARGET, check: CHECK, summary });
  assert.match(body, /…and 30 more in the run's `mutation\.json`\. While some are not shown, closing this issue accepts none of them/);
  assert.equal(keysFromBody(body), undefined, "nobody saw the last 30, so the body is marked partial");
  assert.equal(acceptedKeys({ state: "CLOSED", body }, summary.findings).size, 0, "and closing it accepts nothing");
  assert.ok(body.length < 65_536);
});

test("a body never passes GitHub's limit: too many keys are left out and marked partial", () => {
  const many = Array.from({ length: 5000 }, (_, i) => mutant(String(i), i % 2 ? "Survived" : "NoCoverage", "ConditionalExpression", 1, 1, 2, `v${i}`));
  const { body } = renderIssue({ name: "credit-gate", target: TARGET, check: CHECK, summary: summarize(report(many, "e\n"), "pkg") });
  assert.ok(body.length <= MAX_BODY, `${body.length} characters`);
  assert.equal(keysFromBody(body), undefined, "the next run cannot compare against a partial list");
  const accepted = Array.from({ length: 1000 }, (_, i) => i.toString(16).padStart(12, "0"));
  const some = Array.from({ length: 200 }, (_, i) => mutant(String(i), "Survived", "ConditionalExpression", 1, 1, 2, `v${i}`));
  const full = renderIssue({ name: "credit-gate", target: TARGET, check: CHECK, summary: summarize(report(some, "e\n"), "pkg"), accepted });
  assert.ok(full.body.length <= MAX_BODY, `${full.body.length} characters`);
  assert.equal(keysFromBody(full.body).length, 200, "a list shown whole is recorded whole");
  assert.equal(acceptedKeys({ state: "OPEN", body: full.body }, accepted.map((key) => ({ key, group: key }))).size, 1000, "a long accepted list takes its room from the listing, and is kept");
});

test("a body's visible text stops short of GitHub's limit however long its lines are", () => {
  const long = "x".repeat(400);
  const files = {};
  for (let i = 0; i < 200; i++) {
    files[`src/${"deeply/nested/".repeat(8)}module-${i}.ts`] = { language: "typescript", source: `${long}\n`, mutants: [{ ...mutant(String(i), "Survived", "ConditionalExpression", 1, 1, 400, long), coveredBy: ["t1", "t2"] }] };
  }
  const wide = { schemaVersion: "2", thresholds: { high: 80, low: 60 }, files, testFiles: { "t.test.ts": { tests: [{ id: "t1", name: long }, { id: "t2", name: long }] } } };
  const { body } = renderIssue({ name: "credit-gate", target: TARGET, check: CHECK, summary: summarize(wide, `backend/${"services/".repeat(10)}example`) });
  assert.ok(body.length <= MAX_BODY, `${body.length} characters`);
  assert.match(body, /…and \d+ more in the run's `mutation.json`/);
  const disables = Array.from({ length: 5000 }, (_, i) => `// Stryker disable next-line Rule${i}`).join("\n");
  const reasonless = renderIssue({ name: "credit-gate", target: TARGET, check: CHECK, summary: summarize(report([], disables), "pkg") });
  assert.ok(reasonless.body.length <= MAX_BODY, `${reasonless.body.length} characters`);
  assert.match(reasonless.body, /### Disable comments without a reason \(5000\)/);
  assert.match(reasonless.body, /…and \d+ more\./);
});

test("a body with no findings says the issue closes itself", () => {
  const summary = summarize(report([mutant("1", "Killed", "EqualityOperator", 2, 7, 17, "used <= cap")]), "pkg");
  const { title, body } = renderIssue({ name: "credit-gate", target: TARGET, check: CHECK, summary });
  assert.equal(title, "Mutation sweep: the credit gate -- 0 changes no test notices");
  assert.match(body, /Every change was caught/);
  assert.deepEqual(keysFromBody(body), []);
  assert.equal(hasWork(summary), false);
});

// ─── What closing an issue accepts ─────────────────────────────────────

const A = mutant("1", "Survived", "EqualityOperator", 2, 21, 28, "cap >= 0", ["t1"]);
const B = mutant("2", "Survived", "LogicalOperator", 2, 7, 28, "used < cap || cap > 0", ["t1"]);
const C = mutant("3", "NoCoverage", "BlockStatement", 3, 3, 21, "{}");
const findingOf = (m) => summarize(report([m]), TARGET.package).findings[0];
const keyOf = (m) => findingOf(m).key;
/** The body of an issue listing `listed`, with `accepted` left by an earlier closing. */
const bodyOf = (listed, accepted = []) => renderIssue({ name: "credit-gate", target: TARGET, check: CHECK, summary: summarize(report(listed), TARGET.package), accepted: accepted.map(keyOf) }).body;

test("closing an issue accepts what it lists and keeps what was accepted before; an open issue accepts nothing new", () => {
  const now = [A, B, C].map(findingOf);
  const left = (existing, current = now) => [...acceptedKeys(existing, current)].sort();
  assert.deepEqual(left(undefined), []);
  assert.deepEqual(left({ state: "OPEN", body: bodyOf([A, B]) }), []);
  assert.deepEqual(left({ state: "OPEN", body: bodyOf([B], [A]) }), [keyOf(A)]);
  assert.deepEqual(left({ state: "CLOSED", body: bodyOf([A]) }), [keyOf(A)]);
  assert.deepEqual(left({ state: "CLOSED", body: bodyOf([B], [A]) }), [keyOf(A), keyOf(B)].sort());
  assert.deepEqual(left({ state: "CLOSED", body: bodyOf([B], [A]) }, [findingOf(B)]), [keyOf(B)], "a finding this run no longer has is forgotten, so it is new if it returns");
  assert.deepEqual(left({ state: "CLOSED", body: "an issue closed by hand, with no keys" }), []);
});

test("an accepted finding whose run timed out stays accepted; one nobody accepted does not become so", () => {
  const closed = { state: "CLOSED", body: bodyOf([A]) };
  const slow = (m) => summarize(report([{ ...m, status: "Timeout" }]), TARGET.package);
  const left = ({ findings, timedOut }) => [...acceptedKeys(closed, findings, timedOut)];
  assert.deepEqual(slow(A).findings, [], "it still counts as caught");
  assert.deepEqual(left(slow(A)), [keyOf(A)]);
  assert.deepEqual(left(slow(B)), []);
});

test("of two identical accepted lines, one that times out leaves both accepted", () => {
  const run = (...statuses) => summarize(report(statuses.map((status, i) => mutant(String(i), status, "EqualityOperator", i + 1, 5, 10, "x <= y")), "if (x < y) go();\n".repeat(statuses.length)), TARGET.package);
  const closed = { state: "CLOSED", body: renderIssue({ name: "credit-gate", target: TARGET, check: CHECK, summary: run("Survived", "Survived") }).body };
  const left = ({ findings, timedOut }) => acceptedKeys(closed, findings, timedOut).size;
  assert.equal(left(run("Timeout", "Survived")), 2);
  assert.equal(left(run("Survived", "Timeout")), 2);
  assert.equal(left(run("Timeout", "Survived", "Survived", "Survived")), 0, "three not noticed where two were accepted: all are listed");
});

test("a new line with an accepted finding's short text is new, above it or below, and the accepted one stays accepted", () => {
  const flag = (line, name, status = "Survived") => mutant(name, status, "BooleanLiteral", line, 11, 15, "false");
  const findingsIn = (source, mutants) => summarize(report(mutants, source), TARGET.package);
  const listed = findingsIn("const a = true;\n", [flag(1, "a")]);
  const closed = { state: "CLOSED", body: renderIssue({ name: "credit-gate", target: TARGET, check: CHECK, summary: listed }).body };
  const left = (summary) => summary.findings.filter((f) => acceptedKeys(closed, summary.findings).has(f.key)).map((f) => f.line);

  assert.deepEqual(left(findingsIn("const z = true;\nconst a = true;\n", [flag(1, "z"), flag(2, "a")])), [2], "an unchecked line above it is new");
  assert.deepEqual(left(findingsIn("const z = true;\nconst a = true;\n", [flag(1, "z", "Killed"), flag(2, "a")])), [2], "a checked line above it changes nothing");
  assert.deepEqual(left(findingsIn("  const a = true;\n", [mutant("a", "Survived", "BooleanLiteral", 1, 13, 17, "false")])), [1], "nor does its indent");
});

test("identical unchecked lines are accepted together: one more than was accepted lists them all", () => {
  const line = "if (x < y) go();";
  const run = (statuses) => summarize(report(statuses.map((status, i) => mutant(String(i), status, "EqualityOperator", i + 1, 5, 10, "x <= y")), `${statuses.map(() => line).join("\n")}\n`), TARGET.package).findings;
  const closed = { state: "CLOSED", body: renderIssue({ name: "credit-gate", target: TARGET, check: CHECK, summary: summarize(report(["Survived", "Survived"].map((status, i) => mutant(String(i), status, "EqualityOperator", i + 1, 5, 10, "x <= y")), `${line}\n${line}\n`), TARGET.package) }).body };
  const accepted = (statuses) => acceptedKeys(closed, run(statuses)).size;
  assert.equal(accepted(["Survived", "Survived"]), 2);
  assert.equal(accepted(["Killed", "Survived", "Survived"]), 2, "a checked copy above them takes neither's place");
  assert.equal(accepted(["Killed", "Survived"]), 1);
  assert.equal(accepted(["Survived", "Survived", "Survived"]), 0, "nothing says which of the three is new, so all are listed");
});

test("an accepted finding is counted in one line, not listed, and a body with nothing else says so", () => {
  const one = renderIssue({ name: "credit-gate", target: TARGET, check: CHECK, summary: summarize(report([B]), TARGET.package), accepted: [keyOf(A)] });
  assert.equal(one.title, "Mutation sweep: the credit gate -- 1 change no test notices");
  assert.match(one.body, /\n1 more was left as it is when this issue was closed before, and is not listed\.\n/);
  assert.doesNotMatch(one.body, /cap >= 0/);
  const none = renderIssue({ name: "credit-gate", target: TARGET, check: CHECK, summary: summarize(report([]), TARGET.package), accepted: [A, C].map(keyOf) });
  assert.match(none.body, /\n2 more were left as they are when this issue was closed before, and are not listed\.\n/);
  assert.match(none.body, /Nothing new\. This issue closes itself/);
  assert.doesNotMatch(none.body, /Every change was caught/);
});

test("an open issue whose target left the targets file is an orphan; a listed, closed or unmarked one is not", () => {
  const body = (name) => `${targetMarker(name)}\nThe weekly mutation sweep planted …`;
  assert.equal(targetOfBody(body("credit-gate")), "credit-gate");
  assert.equal(targetOfBody("A person's issue that quotes no marker"), undefined);
  assert.equal(targetOfBody(undefined), undefined);
  const issues = [
    { number: 1, state: "OPEN", body: body("credit-gate") },
    { number: 2, state: "OPEN", body: body("removed-area") },
    { number: 3, state: "CLOSED", body: body("removed-area") },
    { number: 4, state: "OPEN", body: "Labelled by hand, with no marker" },
    { number: 5, state: "OPEN", body: body("constructor") },
  ];
  assert.deepEqual(orphanedIssues(issues, { "credit-gate": TARGET }).map((i) => i.number), [2, 5]);
  assert.deepEqual(orphanedIssues(issues, { "credit-gate": TARGET, "removed-area": TARGET, constructor: TARGET }).map((i) => i.number), []);
});

test("an issue's priority is read back from its body; a body written before priorities, or naming one there is no longer, has none", () => {
  for (const priority of [1, 2, 3]) assert.equal(priorityOfBody(`${targetMarker("credit-gate")}\n${priorityMarker(priority)}\nThe weekly …`), priority);
  assert.equal(priorityOfBody(`${targetMarker("credit-gate")}\nThe weekly …`), undefined);
  assert.equal(priorityOfBody(priorityMarker(4)), undefined);
  assert.equal(priorityOfBody(priorityMarker(7)), undefined);
  assert.equal(priorityOfBody(undefined), undefined);
});

test("an issue body with no keys marker reads as no previous findings", () => {
  assert.deepEqual(keysFromBody(undefined), []);
  assert.deepEqual(keysFromBody("no marker here"), []);
});

// ─── The publish plan ───────────────────────────────────────────────────

const rendered = { title: "T", body: "B" };
const verbs = (calls) => calls.map((c) => c.slice(0, 2).join(" "));

test("no issue and no findings: nothing is filed", () => {
  assert.deepEqual(publishPlan({ repo: "o/r", existing: undefined, rendered, work: false, change: { added: [], gone: [] } }), []);
});

test("no issue and findings: one issue is created with the label and the body file", () => {
  const calls = publishPlan({ repo: "o/r", existing: undefined, rendered, work: true, change: { added: ["a"], gone: [] } });
  assert.deepEqual(calls, [["issue", "create", "--repo", "o/r", "--label", "mutation-sweep", "--title", "T", "--body-file", "{body}"]]);
});

test("an open issue whose list did not change is rewritten, with no comment", () => {
  const calls = publishPlan({ repo: "o/r", existing: { number: 7, state: "OPEN" }, rendered, work: true, change: { added: [], gone: [] } });
  assert.deepEqual(verbs(calls), ["issue edit"]);
});

test("an open issue whose list changed is rewritten and gets one comment", () => {
  const calls = publishPlan({ repo: "o/r", existing: { number: 7, state: "OPEN" }, rendered, work: true, change: { added: ["a"], gone: ["b", "c"] } });
  assert.deepEqual(verbs(calls), ["issue edit", "issue comment"]);
  assert.equal(calls[1].at(-1), "1 new and 2 gone since the last run.");
});

test("an open issue whose list emptied is rewritten, told, and closed", () => {
  const calls = publishPlan({ repo: "o/r", existing: { number: 7, state: "OPEN" }, rendered, work: false, change: { added: [], gone: ["a"] } });
  assert.deepEqual(verbs(calls), ["issue edit", "issue comment", "issue close"]);
  assert.equal(calls[2].at(-1), "Every change was caught this run.");
});

test("an open issue left with only accepted findings closes saying that, not that every change was caught", () => {
  const closing = (accepted) => publishPlan({ repo: "o/r", existing: { number: 7, state: "OPEN" }, rendered, work: false, change: { added: [], gone: ["a"] }, accepted }).at(-1).at(-1);
  assert.equal(closing(3), "Nothing new is left: the other 3 were left as they are when this issue was closed before.");
  assert.equal(closing(1), "Nothing new is left: the other 1 was left as it is when this issue was closed before.");
});

test("a closed issue whose finding returned is reopened, rewritten and told", () => {
  const calls = publishPlan({ repo: "o/r", existing: { number: 7, state: "CLOSED" }, rendered, work: true, change: { added: ["a"], gone: [] } });
  assert.deepEqual(verbs(calls), ["issue reopen", "issue edit", "issue comment"]);
});

test("a closed issue that stays clean is only rewritten", () => {
  const calls = publishPlan({ repo: "o/r", existing: { number: 7, state: "CLOSED" }, rendered, work: false, change: { added: [], gone: [] } });
  assert.deepEqual(verbs(calls), ["issue edit"]);
});

// ─── The command, through a fake gh ─────────────────────────────────────

/** A scratch directory with a fake `gh` that logs its calls and answers `issue list` from a file. */
function fakeGh(existingIssues) {
  const dir = mkdtempSync(join(tmpdir(), "mutation-sweep-test-"));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  writeFileSync(join(dir, "issues.json"), JSON.stringify(existingIssues));
  writeFileSync(
    join(bin, "gh"),
    [
      "#!/bin/sh",
      `printf '%s\\n' "$*" >> "${join(dir, "calls.log")}"`,
      'for a in "$@"; do case "$prev" in --body-file) cat "$a" >> ' + `"${join(dir, "bodies.log")}"` + ";; esac; prev=$a; done",
      `case "$1 $2" in "issue list") cat "${join(dir, "issues.json")}";; esac`,
      "",
    ].join("\n"),
  );
  chmodSync(join(bin, "gh"), 0o755);
  return { dir, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, calls: () => readFileSync(join(dir, "calls.log"), "utf8").trim().split("\n") };
}

function writeRun(dir, name, mutants, source) {
  const runDir = join(dir, "runs", name);
  mkdirSync(runDir, { recursive: true });
  writeFileSync(join(runDir, "target.json"), JSON.stringify({ target: name, package: TARGET.package, commit: "abc1234567", only: null }));
  writeFileSync(join(runDir, "mutation.json"), JSON.stringify(report(mutants, source)));
  writeFileSync(join(dir, "targets.json"), JSON.stringify({ targets: { [name]: TARGET } }));
}

test("--report --publish files a new issue for a target with findings", () => {
  const gh = fakeGh([]);
  try {
    writeRun(gh.dir, "credit-gate", [mutant("2", "Survived", "EqualityOperator", 2, 21, 28, "cap >= 0", ["t1"])]);
    const out = spawnSync(process.execPath, [SCRIPT, "--targets", join(gh.dir, "targets.json"), "--report", "--input", join(gh.dir, "runs"), "--publish", "--repo", "o/r", "--run-url", "https://example.test/run/2"], { env: gh.env, encoding: "utf8" });
    assert.equal(out.status, 0, out.stderr);
    const calls = gh.calls();
    assert.match(calls[0], /^issue list --repo o\/r --label mutation-sweep --state all/);
    assert.match(calls[1], /^issue create --repo o\/r --label mutation-sweep --title Mutation sweep: the credit gate -- 1 change no test notices --body-file /);
    const body = readFileSync(join(gh.dir, "bodies.log"), "utf8");
    assert.ok(body.includes(targetMarker("credit-gate")));
    assert.ok(body.includes("[run](https://example.test/run/2)"));
  } finally {
    rmSync(gh.dir, { recursive: true, force: true });
  }
});

/** Publishes one run of `mutants` against an issue, and returns the gh calls after the listing and the body written. */
function publishOver(issue, mutants, source) {
  const gh = fakeGh([{ number: 41, ...issue }]);
  try {
    writeRun(gh.dir, "credit-gate", mutants, source);
    const out = spawnSync(process.execPath, [SCRIPT, "--targets", join(gh.dir, "targets.json"), "--report", "--input", join(gh.dir, "runs"), "--publish", "--repo", "o/r"], { env: gh.env, encoding: "utf8" });
    assert.equal(out.status, 0, out.stderr);
    return { calls: gh.calls().slice(1), verbs: gh.calls().slice(1).map((c) => c.split(" ").slice(0, 3).join(" ")), body: readFileSync(join(gh.dir, "bodies.log"), "utf8") };
  } finally {
    rmSync(gh.dir, { recursive: true, force: true });
  }
}

test("--report --publish leaves a closed issue closed and silent when it finds nothing new, and remembers what was accepted", () => {
  const first = publishOver({ state: "CLOSED", body: bodyOf([A, C]) }, [A, C]);
  assert.deepEqual(first.verbs, ["issue edit 41"]);
  assert.match(first.calls[0], /-- 0 changes no test notices/);
  const again = publishOver({ state: "CLOSED", body: first.body }, [A, C]);
  assert.deepEqual(again.verbs, ["issue edit 41"], "the next run still knows, from the body alone");
});

test("--report --publish reopens a closed issue for a new finding, and lists that one alone", () => {
  const { verbs: did, calls, body } = publishOver({ state: "CLOSED", body: bodyOf([A, C]) }, [A, B, C]);
  assert.deepEqual(did, ["issue reopen 41", "issue edit 41", "issue comment 41"]);
  assert.match(calls[1], /-- 1 change no test notices/);
  assert.match(calls[2], /1 new and 0 gone since the last run\./);
  assert.deepEqual(keysFromBody(body), [keyOf(B)]);
  assert.match(body, /used < cap \|\| cap > 0/);
  assert.doesNotMatch(body, /cap >= 0|no test runs this line\)$/m);
});

test("--report --publish takes an accepted finding that a test caught and that came back as new", () => {
  const caught = publishOver({ state: "CLOSED", body: bodyOf([A, C]) }, [{ ...A, status: "Killed" }, C]);
  assert.deepEqual(caught.verbs, ["issue edit 41"]);
  const back = publishOver({ state: "CLOSED", body: caught.body }, [A, C]);
  assert.deepEqual(back.verbs, ["issue reopen 41", "issue edit 41", "issue comment 41"]);
  assert.deepEqual(keysFromBody(back.body), [keyOf(A)]);
});

test("--report --publish keeps a closed issue closed when an accepted finding times out one week and is back the next", () => {
  const slow = publishOver({ state: "CLOSED", body: bodyOf([A, C]) }, [{ ...A, status: "Timeout" }, C]);
  assert.deepEqual(slow.verbs, ["issue edit 41"]);
  const back = publishOver({ state: "CLOSED", body: slow.body }, [A, C]);
  assert.deepEqual(back.verbs, ["issue edit 41"]);
});

test("--report --publish keeps an open issue's accepted list, and closes it once only those are left", () => {
  const open = { state: "OPEN", body: bodyOf([B], [A]) };
  const still = publishOver(open, [A, B]);
  assert.deepEqual(still.verbs, ["issue edit 41"]);
  assert.deepEqual([keysFromBody(still.body), [...acceptedKeys({ state: "OPEN", body: still.body }, [A, B].map(findingOf))]], [[keyOf(B)], [keyOf(A)]]);
  const done = publishOver(open, [A, { ...B, status: "Killed" }]);
  assert.deepEqual(done.verbs, ["issue edit 41", "issue comment 41", "issue close 41"]);
  assert.match(done.calls[2], /Nothing new is left: the other 1 was left as it is/);
});

test("--report --publish reopens a closed issue whose list was not shown whole", () => {
  const many = Array.from({ length: 230 }, (_, i) => mutant(String(i), "Survived", "BooleanLiteral", 2, 7, 11, `v${i}`));
  const { verbs: did, body } = publishOver({ state: "CLOSED", body: bodyOf(many) }, many);
  assert.deepEqual(did, ["issue reopen 41", "issue edit 41"]);
  assert.match(body, /### Not noticed \(230\)/);
});

test("--report --publish reopens a closed issue for a disable comment with no reason, accepted findings or not", () => {
  const source = `${SOURCE}// Stryker disable next-line EqualityOperator\n`;
  const { verbs: did } = publishOver({ state: "CLOSED", body: bodyOf([A]) }, [A], source);
  assert.deepEqual(did, ["issue reopen 41", "issue edit 41"]);
});

test("--report --publish closes the target's open issue once every change is caught", () => {
  const previous = renderIssue({ name: "credit-gate", target: TARGET, check: CHECK, summary: summarize(report([mutant("2", "Survived", "EqualityOperator", 2, 21, 28, "cap >= 0")]), TARGET.package) });
  const gh = fakeGh([{ number: 41, state: "OPEN", body: previous.body }]);
  try {
    writeRun(gh.dir, "credit-gate", [mutant("2", "Killed", "EqualityOperator", 2, 21, 28, "cap >= 0", ["t2"])]);
    const out = spawnSync(process.execPath, [SCRIPT, "--targets", join(gh.dir, "targets.json"), "--report", "--input", join(gh.dir, "runs"), "--publish", "--repo", "o/r"], { env: gh.env, encoding: "utf8" });
    assert.equal(out.status, 0, out.stderr);
    assert.deepEqual(gh.calls().slice(1).map((c) => c.split(" ").slice(0, 3).join(" ")), ["issue edit 41", "issue comment 41", "issue close 41"]);
  } finally {
    rmSync(gh.dir, { recursive: true, force: true });
  }
});

test("--report --publish closes an open issue whose target left the file, rewrites the swept one with the file's check, and leaves an unswept one alone", () => {
  const swept = renderIssue({ name: "credit-gate", target: TARGET, check: CHECK, summary: summarize(report([mutant("2", "Survived", "EqualityOperator", 2, 21, 28, "cap >= 0")]), TARGET.package) });
  const unswept = renderIssue({ name: "other-area", target: TARGET, check: CHECK, summary: summarize(report([mutant("2", "Survived", "EqualityOperator", 2, 21, 28, "cap >= 0")]), TARGET.package) });
  const removed = renderIssue({ name: "removed-area", target: TARGET, check: CHECK, summary: summarize(report([mutant("2", "Survived", "EqualityOperator", 2, 21, 28, "cap >= 0")]), TARGET.package) });
  const gh = fakeGh([
    { number: 41, state: "OPEN", body: swept.body },
    { number: 42, state: "OPEN", body: unswept.body },
    { number: 43, state: "OPEN", body: removed.body },
  ]);
  try {
    writeRun(gh.dir, "credit-gate", [mutant("2", "Survived", "EqualityOperator", 2, 21, 28, "cap >= 0", ["t1"])]);
    writeFileSync(join(gh.dir, "targets.json"), JSON.stringify({ targets: { "credit-gate": TARGET, "other-area": TARGET }, check: "make sweep TARGET={target} ONLY=<file>" }));
    const out = spawnSync(process.execPath, [SCRIPT, "--targets", join(gh.dir, "targets.json"), "--report", "--input", join(gh.dir, "runs"), "--publish", "--repo", "o/r"], { env: gh.env, encoding: "utf8" });
    assert.equal(out.status, 0, out.stderr);
    const calls = gh.calls().slice(1);
    assert.deepEqual(calls.map((c) => c.split(" ").slice(0, 3).join(" ")), ["issue edit 41", "issue edit 43", "issue close 43"]);
    assert.match(calls[2], /--comment Its target is no longer in the targets file/);
    assert.match(out.stdout, /closed #43: its target, removed-area, is no longer in /);
    const bodies = readFileSync(join(gh.dir, "bodies.log"), "utf8");
    assert.ok(bodies.includes("\nmake sweep TARGET=credit-gate ONLY=<file>\n"));
    assert.ok(!bodies.includes(targetMarker("removed-area")), "the sweep closing it is nobody's decision, so a target that comes back starts a fresh issue");
    assert.ok(bodies.endsWith(withoutTarget(removed.body)), "and the rest of its body stays");
    assert.equal(withoutTarget(removed.body), removed.body.split("\n").slice(1).join("\n"));
  } finally {
    rmSync(gh.dir, { recursive: true, force: true });
  }
});

test("--report reads the confirm step's verdicts beside the report, and leaves a refuted finding out", () => {
  const gh = fakeGh([]);
  try {
    const mutants = [mutant("2", "Survived", "EqualityOperator", 2, 21, 28, "cap >= 0", ["t1"]), mutant("3", "Survived", "LogicalOperator", 2, 7, 28, "used < cap || cap > 0", ["t1"])];
    writeRun(gh.dir, "credit-gate", mutants);
    const [refuted, kept] = summarize(report(mutants), TARGET.package).findings;
    writeFileSync(join(gh.dir, "runs/credit-gate/confirmed.json"), JSON.stringify({ [refuted.confirmKey]: { verdict: false, tests: {} }, [kept.confirmKey]: { verdict: true, tests: {} } }));
    const out = spawnSync(process.execPath, [SCRIPT, "--targets", join(gh.dir, "targets.json"), "--report", "--input", join(gh.dir, "runs")], { env: gh.env, encoding: "utf8" });
    assert.equal(out.status, 0, out.stderr);
    assert.match(out.stdout, /2 changes, 1 caught \(1 on re-check\), 1 not noticed/);
    assert.match(out.stdout, /-- 1 change no test notices/);
    assert.doesNotMatch(out.stdout, /used < cap \|\| cap > 0/);
    assert.doesNotMatch(out.stdout, /- L\d+ .*\(not re-checked\)/);
  } finally {
    rmSync(gh.dir, { recursive: true, force: true });
  }
});

test("--report --publish files nothing for a one-file check, and closes no orphan", () => {
  const removed = renderIssue({ name: "removed-area", target: TARGET, check: CHECK, summary: summarize(report([]), TARGET.package) });
  const gh = fakeGh([{ number: 43, state: "OPEN", body: removed.body }]);
  try {
    writeRun(gh.dir, "credit-gate", [mutant("2", "Survived", "EqualityOperator", 2, 21, 28, "cap >= 0", ["t1"])]);
    const meta = join(gh.dir, "runs/credit-gate/target.json");
    writeFileSync(meta, JSON.stringify({ ...JSON.parse(readFileSync(meta, "utf8")), only: "src/gate/allowed.ts" }));
    const out = spawnSync(process.execPath, [SCRIPT, "--targets", join(gh.dir, "targets.json"), "--report", "--input", join(gh.dir, "runs"), "--publish", "--repo", "o/r"], { env: gh.env, encoding: "utf8" });
    assert.equal(out.status, 0, out.stderr);
    assert.deepEqual(gh.calls().map((c) => c.split(" ").slice(0, 2).join(" ")), ["issue list"]);
  } finally {
    rmSync(gh.dir, { recursive: true, force: true });
  }
});

test("--report given the repository's targets file by an absolute path prints its check command, the default naming the file from the root", () => {
  const gh = fakeGh([]);
  try {
    const repoTargets = join(dirname(fileURLToPath(import.meta.url)), "..", "test", "mutation-targets.json");
    const { targets, check } = readTargets(readFileSync(repoTargets, "utf8"));
    const name = Object.keys(targets)[0];
    // The script is copied between repositories, and a repository whose file
    // names its own `check` prints that; one that names none prints the
    // default, with the path from the root rather than the absolute one given.
    const expected = (check ?? defaultCheck("test/mutation-targets.json")).replaceAll("{target}", name);
    writeRun(gh.dir, name, [mutant("2", "Survived", "EqualityOperator", 2, 21, 28, "cap >= 0", ["t1"])]);
    const out = spawnSync(process.execPath, [SCRIPT, "--targets", repoTargets, "--report", "--input", join(gh.dir, "runs")], { env: gh.env, encoding: "utf8" });
    assert.equal(out.status, 0, out.stderr);
    assert.ok(out.stdout.includes(`\n${expected}\n`), out.stdout);
  } finally {
    rmSync(gh.dir, { recursive: true, force: true });
  }
});

test("--report refuses a run for a target the file does not name", () => {
  const gh = fakeGh([]);
  try {
    writeRun(gh.dir, "credit-gate", []);
    writeFileSync(join(gh.dir, "targets.json"), JSON.stringify({ targets: { other: TARGET } }));
    const out = spawnSync(process.execPath, [SCRIPT, "--targets", join(gh.dir, "targets.json"), "--report", "--input", join(gh.dir, "runs")], { env: gh.env, encoding: "utf8" });
    assert.equal(out.status, 2);
    assert.match(out.stderr, /targets the file does not name: credit-gate/);
  } finally {
    rmSync(gh.dir, { recursive: true, force: true });
  }
});

test("--failed comments on the open failure issue, or files one", () => {
  for (const [existing, verb] of [
    [[{ number: 9 }], "issue comment 9"],
    [[], "issue create --repo"],
  ]) {
    const gh = fakeGh(existing);
    try {
      const out = spawnSync(process.execPath, [SCRIPT, "--failed", "--repo", "o/r", "--run-url", "https://example.test/run/3"], { env: gh.env, encoding: "utf8" });
      assert.equal(out.status, 0, out.stderr);
      const calls = gh.calls();
      assert.match(calls[0], /^issue list --repo o\/r --label mutation-sweep-failure --state open/);
      assert.ok(calls[1].startsWith(verb), calls[1]);
    } finally {
      rmSync(gh.dir, { recursive: true, force: true });
    }
  }
});

test("a usage error exits 2 and names the problem", () => {
  const out = spawnSync(process.execPath, [SCRIPT, "--report"], { encoding: "utf8" });
  assert.equal(out.status, 2);
  assert.match(out.stderr, /--targets <file> is required/);
  const both = spawnSync(process.execPath, [SCRIPT, "--targets", "x", "--report", "--failed"], { encoding: "utf8" });
  assert.equal(both.status, 2);
  assert.match(both.stderr, /exactly one of/);
});

// ─── --run, through a fake npx in a throwaway repository ────────────────

/**
 * A git repository holding one package with SOURCE in it, and a fake `npx`
 * on PATH that plays Stryker (it writes `FAKE_REPORT` where the config asks,
 * and nothing on a dry run)
 * and vitest (red when the file under test contains `FAKE_RED_TEXT`; on a
 * changed file, interrupted as vitest is, exiting 130 with no report, when
 * `FAKE_VITEST=signal`, or killed by SIGINT when `FAKE_VITEST=killed`; on
 * the unchanged run too when `FAKE_VITEST=signal-first`; for ever when
 * `FAKE_VITEST=hang`; sending SIGTERM to the sweep alone on a changed file
 * when `FAKE_VITEST=term-parent`; a failed Stryker
 * when `FAKE_STRYKER_STATUS` is set, or one that leaves the source file
 * changed when `FAKE_STRYKER_DIRTY` is; no
 * tests run when `FAKE_VITEST=none`; red on the unchanged file when
 * `FAKE_VITEST=red`). Every vitest call is logged, one line each.
 */
function runFixture() {
  const dir = mkdtempSync(join(tmpdir(), "mutation-sweep-run-"));
  const repo = join(dir, "repo");
  const pkg = join(repo, "backend/services/example");
  mkdirSync(join(pkg, "src/gate/__tests__"), { recursive: true });
  writeFileSync(join(pkg, "package.json"), "{}\n");
  writeFileSync(join(pkg, "src/gate/allowed.ts"), SOURCE);
  writeFileSync(join(pkg, "src/gate/__tests__/allowed.test.ts"), "// the gate's tests\n");
  mkdirSync(join(pkg, "bin"));
  writeFileSync(join(pkg, "bin/example.mjs"), "#!/usr/bin/env node\n");
  chmodSync(join(pkg, "bin/example.mjs"), 0o755);
  writeFileSync(join(dir, "targets.json"), JSON.stringify({ targets: { "credit-gate": TARGET } }));
  const git = (...args) => spawnSync("git", args, { cwd: repo, encoding: "utf8" });
  git("init", "-q");
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@example.test", "commit", "-q", "-m", "fixture");
  writeFileSync(
    join(dir, "report.json"),
    JSON.stringify(report([mutant("1", "Survived", "EqualityOperator", 2, 21, 28, "cap >= 0"), mutant("2", "Survived", "LogicalOperator", 2, 7, 28, "used < cap || cap > 0")])),
  );
  const bin = join(dir, "bin");
  mkdirSync(bin);
  writeFileSync(
    join(bin, "npx"),
    `#!${process.execPath}
const { appendFileSync, copyFileSync, readFileSync, renameSync, writeFileSync } = require("node:fs");
const { join, resolve } = require("node:path");
const args = process.argv.slice(2);
if (args[1] === "stryker") {
  // Stryker's vitest runner leaves its per-worker setup file in the package, as the real one can.
  writeFileSync("stryker-setup-1.js", "// a worker's setup\\n");
  // Stryker rewrites every script of the package and restores each by renaming
  // a fresh copy over it, which drops an execute bit, as the real one does.
  writeFileSync("bin/example.mjs.backup", readFileSync("bin/example.mjs"));
  renameSync("bin/example.mjs.backup", "bin/example.mjs");
  if (process.env.FAKE_STRYKER_STATUS) process.exit(Number(process.env.FAKE_STRYKER_STATUS));
  const config = JSON.parse(readFileSync(args[3], "utf8"));
  if (config.dryRunOnly) process.exit(0);
  copyFileSync(process.env.FAKE_REPORT, config.jsonReporter.fileName);
  if (process.env.FAKE_STRYKER_DIRTY) appendFileSync("src/gate/allowed.ts", "// left behind\\n");
  process.exit(0);
}
const file = args[4];
const out = args.find((a) => a.startsWith("--outputFile=")).slice("--outputFile=".length);
const text = readFileSync(file, "utf8");
const changed = !text.includes("used < cap && cap > 0");
appendFileSync(process.env.FAKE_LOG, (changed ? "changed " : "unchanged ") + file + "\\n");
const mode = process.env.FAKE_VITEST ?? "";
if (mode === "hang") {
  setInterval(() => {}, 1000);
  return;
}
if (mode === "term-parent" && changed) process.kill(process.ppid, "SIGTERM");
if (mode === "signal" && changed) process.exit(130);
if (mode === "signal-first") process.exit(130);
if (mode === "killed" && changed) process.kill(process.pid, "SIGINT");
const red = (mode === "red" && !changed) || (process.env.FAKE_RED_TEXT && changed && text.includes(process.env.FAKE_RED_TEXT));
const tests = mode === "none" ? [] : [resolve("src/gate/__tests__/allowed.test.ts")];
writeFileSync(out, JSON.stringify({ numTotalTests: tests.length, numPassedTests: red ? 0 : tests.length, numFailedTests: red ? 1 : 0, numFailedTestSuites: 0, testResults: tests.map((name) => ({ name })) }));
process.exit(red ? 1 : 0);
`,
  );
  chmodSync(join(bin, "npx"), 0o755);
  const log = join(dir, "vitest.log");
  const run = (env = {}, extra = []) =>
    spawnSync(process.execPath, [SCRIPT, "--targets", join(dir, "targets.json"), "--run", "credit-gate", "--out", join(dir, "out"), ...extra], {
      cwd: repo,
      encoding: "utf8",
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, FAKE_REPORT: join(dir, "report.json"), FAKE_LOG: log, FAKE_RED_TEXT: "||", ...env },
    });
  const calls = () => {
    try {
      return readFileSync(log, "utf8").trim().split("\n").filter(Boolean);
    } catch {
      return [];
    }
  };
  const confirmed = () => JSON.parse(readFileSync(join(dir, "out/credit-gate/confirmed.json"), "utf8"));
  return { dir, repo, pkg, run, calls, confirmed, resetLog: () => rmSync(log, { force: true }) };
}

test("--run writes the target's record, confirms one finding, refutes the other, and leaves the tree clean", () => {
  const f = runFixture();
  try {
    const out = f.run();
    assert.equal(out.status, 0, out.stderr);
    const meta = JSON.parse(readFileSync(join(f.dir, "out/credit-gate/target.json"), "utf8"));
    assert.equal(meta.target, "credit-gate");
    assert.equal(meta.package, TARGET.package);
    assert.match(meta.commit, /^[0-9a-f]{40}$/);
    const config = JSON.parse(readFileSync(join(f.dir, "out/credit-gate/stryker.config.json"), "utf8"));
    assert.equal(config.jsonReporter.fileName, join(f.dir, "out/credit-gate/mutation.json"));
    assert.deepEqual(f.calls().map((c) => c.split(" ")[0]), ["unchanged", "changed", "changed"]);
    const verdicts = Object.values(f.confirmed());
    assert.deepEqual(verdicts.map((v) => v.verdict).sort(), [false, true]);
    assert.deepEqual(Object.keys(verdicts[0].tests), ["src/gate/__tests__/allowed.test.ts"]);
    assert.equal(readFileSync(join(f.pkg, "src/gate/allowed.ts"), "utf8"), SOURCE);
    assert.equal(spawnSync("git", ["status", "--porcelain"], { cwd: f.repo, encoding: "utf8" }).stdout, "");
  } finally {
    rmSync(f.dir, { recursive: true, force: true });
  }
});

test("--run puts back the execute bit Stryker's restore drops, so the next run starts, whatever Stryker's outcome", () => {
  const f = runFixture();
  const script = join(f.pkg, "bin/example.mjs");
  const executable = () => (statSync(script).mode & 0o100) === 0o100;
  const status = (repo) => spawnSync("git", ["status", "--porcelain"], { cwd: repo, encoding: "utf8" }).stdout;
  try {
    for (const run of ["first run", "second run"]) {
      const out = f.run();
      assert.equal(out.status, 0, `${run}: ${out.stderr}`);
      assert.ok(executable(), run);
      assert.equal(status(f.repo), "", run);
    }
    assert.equal(f.run({ FAKE_STRYKER_STATUS: "1" }).status, 1);
    assert.ok(executable(), "a failed Stryker run");
    assert.equal(status(f.repo), "", "a failed Stryker run");
    assert.equal(f.run({}, ["--dry-run"]).status, 0);
    assert.ok(executable(), "a dry run");
    assert.equal(status(f.repo), "", "a dry run");
  } finally {
    rmSync(f.dir, { recursive: true, force: true });
  }
  const dirty = runFixture();
  try {
    const out = dirty.run({ FAKE_STRYKER_DIRTY: "1" });
    assert.equal(out.status, 2);
    assert.match(out.stderr, /uncommitted changes/, "content Stryker left changed is still refused");
    assert.ok((statSync(join(dirty.pkg, "bin/example.mjs")).mode & 0o100) === 0o100);
    assert.equal(status(dirty.repo), " M backend/services/example/src/gate/allowed.ts\n", "only the content is left changed");
  } finally {
    rmSync(dirty.dir, { recursive: true, force: true });
  }
});

test("--run reuses cached verdicts, and judges again once a test that judged them changes", () => {
  const f = runFixture();
  try {
    assert.equal(f.run().status, 0);
    f.resetLog();
    assert.equal(f.run().status, 0);
    assert.deepEqual(f.calls(), [], "both findings were judged and nothing changed");
    assert.equal(Object.keys(f.confirmed()).length, 2);
    writeFileSync(join(f.pkg, "src/gate/__tests__/allowed.test.ts"), "// the gate's tests, weakened\n");
    spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", "commit", "-q", "-am", "edit the test"], { cwd: f.repo });
    f.resetLog();
    assert.equal(f.run().status, 0);
    assert.equal(f.calls().length, 3, "the edited test invalidates both verdicts");
  } finally {
    rmSync(f.dir, { recursive: true, force: true });
  }
});

test("--run interrupted mid-confirm exits 130, records no verdict for the interrupted run, and restores the file", () => {
  for (const mode of ["signal", "killed"]) {
    const f = runFixture();
    try {
      const out = f.run({ FAKE_VITEST: mode });
      assert.equal(out.status, 130, `${mode}: ${out.stderr}`);
      assert.match(out.stderr, /interrupted/);
      assert.deepEqual(f.confirmed(), {}, mode);
      assert.equal(f.calls().length, 2, `${mode}: it stops at the first interrupted run`);
      assert.equal(readFileSync(join(f.pkg, "src/gate/allowed.ts"), "utf8"), SOURCE);
    } finally {
      rmSync(f.dir, { recursive: true, force: true });
    }
  }
});

test("--run interrupted on the unchanged run stops there, exits 130 and records nothing", () => {
  const f = runFixture();
  try {
    const out = f.run({ FAKE_VITEST: "signal-first" });
    assert.equal(out.status, 130, out.stderr);
    assert.deepEqual(f.calls().map((c) => c.split(" ")[0]), ["unchanged"], "no change is applied after the interruption");
    assert.deepEqual(f.confirmed(), {});
  } finally {
    rmSync(f.dir, { recursive: true, force: true });
  }
});

test("a failed Stryker run leaves no record that names its commit beside an earlier report", () => {
  const f = runFixture();
  try {
    assert.equal(f.run().status, 0);
    const out = f.run({ FAKE_STRYKER_STATUS: "1" });
    assert.equal(out.status, 1);
    assert.equal(existsSync(join(f.dir, "out/credit-gate/target.json")), false);
    assert.equal(existsSync(join(f.dir, "out/credit-gate/mutation.json")), false);
    assert.ok(existsSync(join(f.dir, "out/credit-gate/confirmed.json")), "the verdict cache stays for the next run");
  } finally {
    rmSync(f.dir, { recursive: true, force: true });
  }
});

test("a confirm step that throws leaves no record to publish, and no verdict whose tests changed", () => {
  const f = runFixture();
  try {
    assert.equal(f.run().status, 0);
    assert.equal(Object.keys(f.confirmed()).length, 2);
    writeFileSync(join(f.pkg, "src/gate/__tests__/allowed.test.ts"), "// the gate's tests, weakened\n");
    spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", "commit", "-q", "-am", "edit the test"], { cwd: f.repo });
    const out = f.run({ FAKE_STRYKER_DIRTY: "1" });
    assert.equal(out.status, 2);
    assert.match(out.stderr, /uncommitted changes/);
    assert.equal(existsSync(join(f.dir, "out/credit-gate/target.json")), false, "--report reads only a run with a record");
    assert.deepEqual(f.confirmed(), {}, "both cached verdicts were judged by the test that changed");
  } finally {
    rmSync(f.dir, { recursive: true, force: true });
  }
});

test("--run --only writes beside the weekly run, so the weekly report and its verdicts survive", () => {
  const f = runFixture();
  try {
    assert.equal(f.run().status, 0);
    const weekly = f.confirmed();
    const out = f.run({}, ["--only", join(f.pkg, "src/gate/allowed.ts")]);
    assert.equal(out.status, 0, out.stderr);
    assert.deepEqual(f.confirmed(), weekly);
    const only = JSON.parse(readFileSync(join(f.dir, "out/credit-gate.only/target.json"), "utf8"));
    assert.equal(only.only, "src/gate/allowed.ts");
    assert.equal(only.target, "credit-gate");
  } finally {
    rmSync(f.dir, { recursive: true, force: true });
  }
});

test("--run records nothing when no test ran, or when the tests are red before any change", () => {
  for (const mode of ["none", "red"]) {
    const f = runFixture();
    try {
      const out = f.run({ FAKE_VITEST: mode });
      assert.equal(out.status, 0, out.stderr);
      assert.deepEqual(f.confirmed(), {}, mode);
    } finally {
      rmSync(f.dir, { recursive: true, force: true });
    }
  }
});

test("--run refuses a package with uncommitted changes, and an --only file outside the package", () => {
  const f = runFixture();
  try {
    writeFileSync(join(f.pkg, "src/gate/allowed.ts"), `${SOURCE}// an edit\n`);
    const dirty = f.run();
    assert.equal(dirty.status, 2);
    assert.match(dirty.stderr, /backend\/services\/example has uncommitted changes/);
    spawnSync("git", ["checkout", "--", "."], { cwd: f.repo });
    writeFileSync(join(f.repo, "elsewhere.ts"), "export {};\n");
    const outside = f.run({}, ["--only", join(f.repo, "elsewhere.ts")]);
    assert.equal(outside.status, 2);
    assert.match(outside.stderr, /is not inside backend\/services\/example/);
    const missing = f.run({}, ["--only", join(f.pkg, "src/gate/missing.ts")]);
    assert.equal(missing.status, 2);
    assert.match(missing.stderr, /no such file/);
    assert.deepEqual(f.calls(), []);
  } finally {
    rmSync(f.dir, { recursive: true, force: true });
  }
});

test("a related run that hangs is stopped at its limit and reads as a timeout; a passing one names the tests that ran", () => {
  const f = runFixture();
  const saved = { PATH: process.env.PATH, FAKE_LOG: process.env.FAKE_LOG, FAKE_VITEST: process.env.FAKE_VITEST };
  try {
    process.env.PATH = `${join(f.dir, "bin")}:${saved.PATH}`;
    process.env.FAKE_LOG = join(f.dir, "vitest.log");
    process.env.FAKE_VITEST = "hang";
    const started = Date.now();
    // git names the package by its real path (macOS's /var is /private/var), and so does the caller.
    const pkg = realpathSync(f.pkg);
    const hung = runRelatedTests(pkg, "src/gate/allowed.ts", join(f.dir, "related.json"), { timeoutMs: 500, afterGreen: true });
    assert.equal(hung.outcome, "timeout");
    assert.ok(Date.now() - started < 10_000, "the limit reached the child");
    process.env.FAKE_VITEST = "";
    assert.deepEqual(runRelatedTests(pkg, "src/gate/allowed.ts", join(f.dir, "related.json"), { timeoutMs: undefined, afterGreen: false }), { outcome: "green", tests: ["src/gate/__tests__/allowed.test.ts"] });
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(f.dir, { recursive: true, force: true });
  }
});

test("a refused run leaves no earlier record behind to publish", () => {
  const f = runFixture();
  try {
    assert.equal(f.run().status, 0);
    assert.ok(existsSync(join(f.dir, "out/credit-gate/target.json")));
    writeFileSync(join(f.pkg, "src/gate/allowed.ts"), `${SOURCE}// an edit\n`);
    const refused = f.run();
    assert.equal(refused.status, 2);
    assert.equal(existsSync(join(f.dir, "out/credit-gate/target.json")), false, "last week's record would publish under this run");
    assert.equal(existsSync(join(f.dir, "out/credit-gate/mutation.json")), false);
    assert.ok(existsSync(join(f.dir, "out/credit-gate/confirmed.json")), "the verdict cache stays for the next run");
  } finally {
    rmSync(f.dir, { recursive: true, force: true });
  }
});

test("--run refuses a package with an untracked file, which git could not restore after a killed run", () => {
  const f = runFixture();
  try {
    writeFileSync(join(f.pkg, "src/gate/scratch.ts"), "export {};\n");
    const out = f.run();
    assert.equal(out.status, 2);
    assert.match(out.stderr, /has uncommitted changes or untracked files/);
    assert.match(out.stderr, /scratch\.ts/);
    assert.deepEqual(f.calls(), []);
  } finally {
    rmSync(f.dir, { recursive: true, force: true });
  }
});

test("--run --dry-run runs Stryker's first run only, beside the weekly run, and leaves no record", () => {
  const f = runFixture();
  try {
    const out = f.run({}, ["--dry-run"]);
    assert.equal(out.status, 0, out.stderr);
    assert.match(out.stdout, /credit-gate's tests pass under Stryker/);
    const config = JSON.parse(readFileSync(join(f.dir, "out/credit-gate.dry-run/stryker.config.json"), "utf8"));
    assert.equal(config.dryRunOnly, true);
    assert.equal(existsSync(join(f.dir, "out/credit-gate.dry-run/target.json")), false, "--report never publishes a dry run");
    assert.equal(existsSync(join(f.dir, "out/credit-gate")), false, "the weekly run's directory is untouched");
    assert.deepEqual(f.calls(), [], "no confirm step");
    assert.equal(f.run({ FAKE_STRYKER_STATUS: "1" }, ["--dry-run"]).status, 1, "a red first run is Stryker's failure");
    assert.equal(spawnSync("git", ["status", "--porcelain"], { cwd: f.repo, encoding: "utf8" }).stdout, "", "Stryker's setup file is removed on success and on failure");
  } finally {
    rmSync(f.dir, { recursive: true, force: true });
  }
});

test("--run --budget stops the confirm step when the time is spent, keeps the run's record, and exits 0", () => {
  const f = runFixture();
  try {
    const out = f.run({}, ["--budget", "0.00001"]);
    assert.equal(out.status, 0, out.stderr);
    assert.match(out.stdout, /budget reached; 2 finding\(s\) left not re-checked/);
    assert.deepEqual(f.calls(), []);
    assert.deepEqual(f.confirmed(), {});
    assert.ok(existsSync(join(f.dir, "out/credit-gate/target.json")), "the findings are published, marked not re-checked");
  } finally {
    rmSync(f.dir, { recursive: true, force: true });
  }
});

test("--run told to stop by a signal sent to it alone finishes the step it is in, and exits 130", () => {
  const f = runFixture();
  try {
    const out = f.run({ FAKE_VITEST: "term-parent" });
    assert.equal(out.status, 130, out.stderr);
    assert.match(out.stderr, /interrupted/);
    assert.equal(Object.keys(f.confirmed()).length, 2, "the runs that finished keep their verdicts");
    assert.equal(readFileSync(join(f.pkg, "src/gate/allowed.ts"), "utf8"), SOURCE);
  } finally {
    rmSync(f.dir, { recursive: true, force: true });
  }
});

test("--list prints the targets file's targets for a workflow's matrix, and refuses a malformed file", () => {
  const dir = mkdtempSync(join(tmpdir(), "mutation-sweep-list-"));
  try {
    writeFileSync(join(dir, "targets.json"), JSON.stringify({ targets: { "credit-gate": TARGET } }));
    const out = spawnSync(process.execPath, [SCRIPT, "--targets", join(dir, "targets.json"), "--list"], { encoding: "utf8" });
    assert.equal(out.status, 0, out.stderr);
    assert.deepEqual(JSON.parse(out.stdout), [{ name: "credit-gate", package: "backend/services/example" }]);
    writeFileSync(join(dir, "targets.json"), JSON.stringify({ targets: { Bad: TARGET } }));
    const bad = spawnSync(process.execPath, [SCRIPT, "--targets", join(dir, "targets.json"), "--list"], { encoding: "utf8" });
    assert.equal(bad.status, 2);
    assert.match(bad.stderr, /lowercase words/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--dry-run, --only and --budget are refused where they mean nothing", () => {
  for (const [args, message] of [
    [["--report", "--input", "x", "--budget", "5"], /are for --run/],
    [["--run", "t", "--out", "o", "--dry-run", "--only", "f"], /takes no --only or --budget/],
    [["--run", "t", "--out", "o", "--budget", "0"], /more than 0/],
    [["--run", "t", "--out", "o", "--budget", "soon"], /more than 0/],
  ]) {
    const out = spawnSync(process.execPath, [SCRIPT, "--targets", "x", ...args], { encoding: "utf8" });
    assert.equal(out.status, 2, args.join(" "));
    assert.match(out.stderr, message, args.join(" "));
  }
});
