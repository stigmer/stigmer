// Exercise the real Makefile freshness recipe with a local buf stand-in.
// A generator failure and stale output must both fail, with distinct
// diagnostics, and every run must remove its generation directory.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const makefile = fileURLToPath(new URL("../Makefile", import.meta.url));
const stale = "error: the Agent Substrate stubs are stale — run 'make gen-substrate-stubs'";

function runCheck(t, output) {
  const root = mkdtempSync(join(tmpdir(), "stigmer-substrate-check-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const bin = join(root, "bin");
  const temp = join(root, "tmp with spaces");
  const outputPath = join(root, "buf-output-path");
  const committed = join(root, "backend/services/stigmer-server/src/sandbox/substrate/gen");
  mkdirSync(bin);
  mkdirSync(temp);
  mkdirSync(committed, { recursive: true });
  writeFileSync(join(committed, "stub.ts"), "current\n");
  writeFileSync(join(bin, "buf"), `#!/bin/sh
set -eu
printf '%s\\n' "$5" > "$STUB_TEST_OUTPUT_PATH"
if [ "$STUB_TEST_OUTPUT" = fail ]; then
  echo "buf fixture: generation failed" >&2
  exit 17
fi
[ "$#" -eq 5 ] && [ "$1" = generate ] && [ "$2" = --template ] && [ "$3" = buf.gen.substrate.yaml ] && [ "$4" = -o ] || exit 18
mkdir -p "$5/gen"
printf '%s\\n' "$STUB_TEST_OUTPUT" > "$5/gen/stub.ts"
`, { mode: 0o755 });

  const result = spawnSync("make", ["-f", makefile, "gen-substrate-stubs-check"], {
    cwd: root,
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      TMPDIR: temp,
      STUB_TEST_OUTPUT: output,
      STUB_TEST_OUTPUT_PATH: outputPath,
      MAKEFLAGS: "",
      LC_ALL: "C",
    },
    encoding: "utf8",
  });
  assert.ifError(result.error);
  return { ...result, temp, outputPath };
}

function assertCleanedUp({ temp, outputPath }) {
  const generated = readFileSync(outputPath, "utf8").trim();
  assert.equal(dirname(generated), temp, "buf generated inside the isolated TMPDIR");
  assert.deepEqual(readdirSync(temp), []);
}

test("gen-substrate-stubs-check propagates a generator failure and cleans up", (t) => {
  const result = runCheck(t, "fail");
  const { status, stderr, stdout } = result;
  assert.ok(status > 0);
  assert.match(stderr, /buf fixture: generation failed/);
  assert.match(stderr, /Error 17/);
  assert.ok(!stdout.includes(stale));
  assertCleanedUp(result);
});

test("gen-substrate-stubs-check accepts matching output with a space in TMPDIR", (t) => {
  const result = runCheck(t, "current");
  const { status, stderr } = result;
  assert.equal(status, 0, stderr);
  assertCleanedUp(result);
});

test("gen-substrate-stubs-check reports stale output and cleans up with a space in TMPDIR", (t) => {
  const result = runCheck(t, "outdated");
  const { status, stdout } = result;
  assert.ok(status > 0);
  assert.ok(stdout.includes(stale), stdout);
  assertCleanedUp(result);
});
