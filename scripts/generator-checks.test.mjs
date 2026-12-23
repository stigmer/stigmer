// Exercise the real Makefile freshness recipes with local generator stand-ins.
// Docs generators can fail after writing matching output. Every check must
// propagate that failure, diagnose stale output, and clean up its temp directory.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const makefile = fileURLToPath(new URL("../Makefile", import.meta.url));
const cases = [
  ["runner-turn-stubs", "backend/services/runner/src/gen/turn/stub.ts", "bin/node", "$2", "turn/stub.ts"],
  ["proto-sdk-docs", "docs/sdk/resources/reference.mdx", "node_modules/.bin/tsx", "$6"],
  ["react-sdk-docs", "docs/sdk/react/reference.mdx", "bin/yarn", "$REACT_SDK_DOCS_OUTPUT_DIR"],
  ["react-core-docs", "docs/sdk/react-core/reference.mdx", "bin/yarn", "$REACT_CORE_DOCS_OUTPUT_DIR"],
  ["ink-sdk-docs", "docs/sdk/ink/reference.mdx", "bin/yarn", "$INK_SDK_DOCS_OUTPUT_DIR"],
  ["theme-docs", "docs/sdk/theme/reference.mdx", "bin/yarn", "$THEME_DOCS_OUTPUT_DIR"],
  ["cli-docs", "docs/cli/commands/reference.mdx", "bin/npx", "$4"],
];

function runCheck(t, [name, committed, generator, outputDir, generated = basename(committed)], mode) {
  const root = mkdtempSync(join(tmpdir(), "stigmer-generator-check-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));

  const temp = join(root, "tmp with spaces");
  const outputPath = join(root, "generator-output-path");
  for (const dir of [
    "bin", "node_modules/.bin", "site", "sdk/react", "sdk/react-core", "sdk/ink",
    "client-apps/cli", dirname(committed),
  ]) {
    mkdirSync(join(root, dir), { recursive: true });
  }
  mkdirSync(temp);
  writeFileSync(join(root, committed), "current\n");
  writeFileSync(join(root, "site/Makefile"), "deps:\n\t@:\n");
  writeFileSync(join(root, "bin/npm"), `#!/bin/sh
if [ "$GENERATOR_TEST_MODE" = typedoc ] && [ "$2" = typedoc:json ]; then
  echo "TypeDoc fixture: generation failed" >&2
  exit 17
fi
`, { mode: 0o755 });
  writeFileSync(join(root, "node_modules/.bin/prettier"), `#!/bin/sh
if [ "$GENERATOR_TEST_MODE" = prettier ]; then
  echo "Prettier fixture: formatting failed" >&2
  exit 23
fi
cat
`, { mode: 0o755 });
  writeFileSync(join(root, generator), `#!/bin/sh
set -eu
printf '%s\\n' "${outputDir}" > "$GENERATOR_TEST_OUTPUT_PATH"
mkdir -p "${outputDir}/${dirname(generated)}"
printf '%s\\n' "$GENERATOR_TEST_CONTENT" > "${outputDir}/${generated}"
if [ "$GENERATOR_TEST_MODE" = fail ]; then
  echo "${name} fixture: generation failed" >&2
  exit 17
fi
`, { mode: 0o755 });

  const result = spawnSync("make", ["-f", makefile, `gen-${name}-check`], {
    cwd: root,
    env: {
      ...process.env,
      PATH: `${join(root, "bin")}:${process.env.PATH}`,
      TMPDIR: temp,
      GENERATOR_TEST_MODE: mode,
      GENERATOR_TEST_CONTENT: mode === "stale" ? "outdated" : "current",
      GENERATOR_TEST_OUTPUT_PATH: outputPath,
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
  assert.equal(dirname(generated), temp, "the generator ran inside the isolated TMPDIR");
  assert.equal(existsSync(generated), false, `temporary generation directory remains: ${generated}`);
}

for (const fixture of cases) {
  const [name, committed] = fixture;
  const target = `gen-${name}-check`;

  if (["react-sdk-docs", "react-core-docs", "ink-sdk-docs"].includes(name)) {
    test(`${target} stops before rendering when TypeDoc fails`, (t) => {
      const { status, stderr, stdout, outputPath } = runCheck(t, fixture, "typedoc");
      assert.ok(status > 0, stdout + stderr);
      assert.match(stderr, /TypeDoc fixture: generation failed/);
      assert.equal(existsSync(outputPath), false, "the renderer ran after TypeDoc failed");
    });
  }

  if (name === "cli-docs") {
    test(`${target} propagates a Prettier failure and cleans up`, (t) => {
      const result = runCheck(t, fixture, "prettier");
      const { status, stderr, stdout } = result;
      assert.ok(status > 0, stdout + stderr);
      assert.match(stderr, /Prettier fixture: formatting failed/);
      assert.doesNotMatch(stdout, /are stale|are up to date/);
      assertCleanedUp(result);
    });
  }

  test(`${target} propagates a generator failure and cleans up`, (t) => {
    const result = runCheck(t, fixture, "fail");
    const { status, stderr, stdout } = result;
    assert.ok(status > 0, stdout + stderr);
    assert.ok(stderr.includes(`${name} fixture: generation failed`), stderr);
    assert.match(stderr, /Error 17/);
    assert.doesNotMatch(stdout, /are stale|are up to date/);
    assertCleanedUp(result);
  });

  test(`${target} reports the stale file and cleans up`, (t) => {
    const result = runCheck(t, fixture, "stale");
    const { status, stderr, stdout } = result;
    assert.ok(status > 0, stdout + stderr);
    assert.match(stdout, /are stale/);
    assert.ok(stdout.includes(committed), stdout);
    assertCleanedUp(result);
  });

  test(`${target} accepts matching output and cleans up`, (t) => {
    const result = runCheck(t, fixture, "matching");
    const { status, stderr, stdout } = result;
    assert.equal(status, 0, stdout + stderr);
    assertCleanedUp(result);
  });
}
