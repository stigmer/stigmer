// Runs the published door command with a failing prompt response and an
// empty home. Its setup failure must reach both stderr and the report before
// the walk starts any services, and the command must still fail.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

for (const target of ["local", "deployed"]) {
  test(`a prompt body timeout writes the ${target} door's setup verdict and exits nonzero`, () => {
    const home = mkdtempSync(join(tmpdir(), "stigmer-door-setup-test-"));
    try {
      const report = join(home, "report.json");
      const preload = join(home, "fetch.mjs");
      writeFileSync(preload, `globalThis.fetch = async () => ({
        status: 200,
        async text() { throw new DOMException("The operation was aborted due to timeout", "TimeoutError"); },
      });\n`);
      const script = fileURLToPath(new URL("./coding-agent-door.mjs", import.meta.url));
      const args = [`--import=${pathToFileURL(preload).href}`, script, "--published", "--version=0.4.4", `--report=${report}`];
      // The target does not exist: the prompt must fail before loading it.
      if (target === "deployed") args.push("--repo=empty", `--target=${join(home, "target.mjs")}`);
      const run = spawnSync(process.execPath, args, {
        env: { ...process.env, HOME: home, USERPROFILE: home, TMPDIR: home, CLAUDE_CONFIG_DIR: undefined, PATH: home },
        encoding: "utf8",
        timeout: 10_000,
      });
      assert.ifError(run.error);
      assert.equal(run.status, 1, run.stderr);
      const reason = "could not read the prompt's page https://stigmer.ai/docs/getting-started/coding-agent: The operation was aborted due to timeout";
      assert.deepEqual(JSON.parse(readFileSync(report, "utf8")), { verdict: "failed", target, step: "setup", reason });
      assert.ok(run.stderr.includes(reason), run.stderr);
      assert.deepEqual(readdirSync(home).sort(), ["fetch.mjs", "report.json"]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
}
