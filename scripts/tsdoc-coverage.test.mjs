// Run the React SDK coverage report on TypeDoc's two entry layouts. A
// re-export reference should not inflate the counts, and interface members
// should contribute only to field coverage.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ReflectionKind } from "typedoc";

const tsx = createRequire(import.meta.url).resolve("tsx/cli");
const script = new URL("../sdk/react/scripts/tsdoc-coverage.ts", import.meta.url);
const comment = { summary: [{ kind: "text", text: "Documented declaration." }] };
const hook = { id: 1, name: "useWidget", kind: ReflectionKind.Function, signatures: [{ comment }] };
const props = {
  id: 2,
  name: "WidgetProps",
  kind: ReflectionKind.Interface,
  comment,
  children: [{ id: 3, name: "widgetField", kind: ReflectionKind.Property }],
};
const variable = { id: 4, name: "widgetDefaults", kind: ReflectionKind.Variable };
const alias = { id: 5, name: "useWidgetAlias", kind: ReflectionKind.Reference, target: hook.id };

function runReport(t, children, { legacy = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), "stigmer-tsdoc-coverage-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  mkdirSync(join(root, "scripts"));
  const entry = join(root, "scripts", "tsdoc-coverage.ts");
  copyFileSync(script, entry);
  writeFileSync(join(root, "package.json"), '{"type":"module"}');
  const json = JSON.stringify({ kind: ReflectionKind.Project, children });
  writeFileSync(join(root, "typedoc-output.json"), json);
  // The wrapped case also lets the old reader reach its export counting.
  if (legacy) {
    mkdirSync(join(root, "dist"));
    writeFileSync(join(root, "dist", "api.json"), json);
  }
  const result = spawnSync(process.execPath, [tsx, entry, "--undocumented", "--fields"], { encoding: "utf8" });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

function assertCoverage(report) {
  assert.match(report, /^\*\*Total exports\*\*: 3$/m);
  assert.match(report, /^\*\*Documented\*\* \(has top-level summary\): 2 \(66\.7%\)$/m);
  assert.match(report, /\| widgetDefaults\s*\| Variables\s*\|/);
  assert.match(report, /\| WidgetProps\s*\| core\s*\|\s*0\/1\s*\|/);
  assert.doesNotMatch(report, /useWidgetAlias|widgetField/);
}

test("the React TSDoc report reads TypeDoc's output and counts flat exports", (t) => {
  assertCoverage(runReport(t, [hook, props, variable, alias]));
});

test("the React TSDoc report counts declared exports across entry modules", (t) => {
  const index = { id: 6, name: "index", kind: ReflectionKind.Module, children: [hook, props] };
  const headless = { id: 7, name: "headless", kind: ReflectionKind.Module, children: [alias, variable] };
  assertCoverage(runReport(t, [index, headless], { legacy: true }));
});
