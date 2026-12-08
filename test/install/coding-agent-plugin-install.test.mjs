// The pure parts of the coding-agent plugin's install check
// (coding-agent-plugin-install.mjs): reading the version each tool reports
// from its own `plugin list --json`, in the shapes Claude Code 2.1.325 and
// Codex 0.161.0 print, and the command line, run as the lane runs it up to
// its refusal of bad arguments; and the update lines, one copy here, said
// word for word in every text that tells a person how to install the plugin
// (the setup guide, the plugin's README, both docs pages). The installs and
// updates themselves run in the reconcile lane against the public repository.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import { claudeInstalledVersion, codexInstalledVersion, commandOf, parseArgs, DEFAULT_SOURCE, UPDATE_LINES } from "./coding-agent-plugin-install.mjs";

test("claudeInstalledVersion reads the plugin's entry and nothing else", () => {
  const list = JSON.stringify([
    { id: "other@stigmer", version: "9.9.9", scope: "user" },
    { id: "stigmer@stigmer", version: "0.2.0", scope: "project", enabled: true },
  ]);
  assert.equal(claudeInstalledVersion(list), "0.2.0");
  assert.equal(claudeInstalledVersion("[]"), undefined);
  assert.throws(() => claudeInstalledVersion("{}"), /expected an array/);
});

test("codexInstalledVersion reads the installed plugin's entry and nothing else", () => {
  const list = JSON.stringify({
    installed: [{ pluginId: "stigmer@stigmer", name: "stigmer", version: "0.2.0", installed: true, enabled: true }],
    available: [{ pluginId: "other@stigmer", version: "9.9.9" }],
  });
  assert.equal(codexInstalledVersion(list), "0.2.0");
  assert.equal(codexInstalledVersion(JSON.stringify({ installed: [], available: [] })), undefined);
  assert.throws(() => codexInstalledVersion("[]"), /expected an `installed` array/);
});

test("parseArgs needs a version and defaults the source to the public repository", () => {
  assert.deepEqual(parseArgs(["--version=0.2.0"]), { source: DEFAULT_SOURCE, version: "0.2.0", from: undefined });
  assert.deepEqual(parseArgs(["--version=0.2.0", "--source=/tmp/tree"]), { source: "/tmp/tree", version: "0.2.0", from: undefined });
  assert.equal(DEFAULT_SOURCE, "stigmer/coding-agent-plugin");
  assert.throws(() => parseArgs([]), /--version=<v> is required/);
  assert.throws(() => parseArgs(["--version=0.2.0", "--force"]), /unknown argument --force/);
});

test("parseArgs takes the release an update starts from, by version or as the one before the newest", () => {
  assert.equal(parseArgs(["--version=0.4.3", "--from=0.4.2"]).from, "0.4.2");
  assert.equal(parseArgs(["--version=0.4.3", "--from=previous"]).from, "previous");
  assert.throws(() => parseArgs(["--version=0.4.3", "--from=0.4.3"]), /needs an older start/);
});

/** A text of the repository, from its root. */
function read(path) {
  return readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), "utf8");
}

test("every text that says how to install the plugin says how to update it, in the lines this check runs", () => {
  assert.deepEqual(Object.keys(UPDATE_LINES).sort(), ["claude", "codex", "cursor"]);
  const prose = { guide: read("coding-agents/plugin/skills/stigmer-setup/SKILL.md"), readme: read("coding-agents/plugin/README.md") };
  const pages = { gettingStarted: read("docs/getting-started/coding-agent.mdx"), connectMcp: read("docs/guides/editors/connect-mcp.mdx") };
  for (const [tool, lines] of Object.entries(UPDATE_LINES)) {
    assert.ok(lines.length > 0, `${tool} has an update line`);
    for (const line of lines) {
      for (const [name, text] of Object.entries(prose)) assert.ok(text.includes(`\`${line}\``), `${name} says \`${line}\``);
      // On a docs page each line is one line of a bash block a person copies.
      for (const [name, text] of Object.entries(pages)) assert.ok(text.split("\n").includes(line), `${name} has the line ${line}`);
    }
  }
  // Step 0 says the update lines inside step 0, as its own act.
  const step0 = prose.guide.slice(prose.guide.indexOf("## 0."), prose.guide.indexOf("## 1."));
  for (const line of Object.values(UPDATE_LINES).flat()) assert.ok(step0.includes(line), `step 0 says ${line}`);
});

test("a lane's update line is its program and arguments, split where a person's shell splits it", () => {
  assert.deepEqual(commandOf("claude plugin update stigmer@stigmer"), { command: "claude", args: ["plugin", "update", "stigmer@stigmer"] });
  for (const line of [...UPDATE_LINES.claude, ...UPDATE_LINES.codex]) assert.doesNotMatch(line, /['"\\~$]/, `${line} needs no shell`);
});

/** The script run as the lane runs it; resolves with its exit code and output. */
function runScript(args) {
  const script = fileURLToPath(new URL("./coding-agent-plugin-install.mjs", import.meta.url));
  return new Promise((resolve) => {
    execFile(process.execPath, [script, ...args], { encoding: "utf8" }, (error, stdout, stderr) =>
      resolve({ code: error ? error.code : 0, stdout, stderr }),
    );
  });
}

test("the command line refuses a missing version or an unknown argument before installing anything", async () => {
  const missing = await runScript([]);
  assert.equal(missing.code, 1);
  assert.match(missing.stderr, /^coding-agent-plugin-install: --version=<v> is required/);
  const unknown = await runScript(["--version=0.2.0", "--force"]);
  assert.equal(unknown.code, 1);
  assert.match(unknown.stderr, /unknown argument --force/);
  assert.equal(missing.stdout + unknown.stdout, "");
});
