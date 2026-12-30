#!/usr/bin/env node

/**
 * The Homebrew lines we print install and upgrade the CLI on a clean Mac's
 * current Homebrew. Homebrew 6.0 began refusing formulae from taps nobody had
 * trusted, and a developer copying our install line met "Refusing to load
 * formula stigmer/tap/stigmer from untrusted tap" with nothing in our CI to
 * see it. This smoke runs exactly the lines scripts/homebrew-lines.mjs holds,
 * the ones every page copies, as three kinds of reader:
 *
 *   a. A newcomer off a terminal, as a coding agent or a script runs the
 *      install lines.
 *   b. A newcomer at a terminal: the install lines under a pseudo-terminal,
 *      answering `y` to each question Homebrew asks, as a person would. The
 *      pages say Homebrew asks before it trusts the formula and before it
 *      installs Node.js with it, so both questions must come (the second
 *      only when the Mac had no Homebrew Node.js before the smoke).
 *   c. An existing user whose tap predates Homebrew 6: install, take the
 *      formula's trust away again (`brew untrust --formula`), then the
 *      upgrade line.
 * Each case ends with `stigmer version`, typed by name.
 *
 * "Current" and "clean" are made true, not assumed: it runs `brew update`
 * first and prints the version; it fails when the switch that turns tap trust
 * off (HOMEBREW_NO_REQUIRE_TAP_TRUST) is set in the environment or in a
 * brew.env Homebrew reads; each case gets a new, empty Homebrew trust store
 * (XDG_CONFIG_HOME, which Homebrew reads trust.json and the user's brew.env
 * from) and must start with nothing of ours trusted; and between cases it
 * uninstalls the CLI, untaps the tap and removes every formula a case
 * installed, so each newcomer meets Homebrew's questions afresh.
 *
 * It installs into the machine's Homebrew, so it refuses to run outside
 * GitHub Actions unless given --this-mac-is-disposable. The terminal is the
 * install smokes' own pseudo-terminal, test/install/lib/pty-run.py. It never touches the
 * caller's home: the trust store and brew.env it reads live in a scratch
 * folder.
 *
 * Usage:
 *   node test/install/smoke-homebrew.mjs [--this-mac-is-disposable]
 * Exit: 0 every case passed, 1 a case failed or the Mac was not clean.
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { HOMEBREW_FORMULA, HOMEBREW_INSTALL, HOMEBREW_UPGRADE } from "../../scripts/homebrew-lines.mjs";

const TAP = HOMEBREW_FORMULA.split("/").slice(0, 2).join("/");
const CASE_TIMEOUT_MS = 900_000;
const TRUST_SWITCH = "HOMEBREW_NO_REQUIRE_TAP_TRUST";
const REFUSAL = "Refusing to load";

class CaseFailure extends Error {}

function brewPrefix() {
  const result = spawnSync("brew", ["--prefix"], { encoding: "utf8" });
  if (result.status !== 0) throw new CaseFailure("brew is not on PATH");
  return result.stdout.trim();
}

/** Runs a command off a terminal and returns its status and combined output. */
function run(command, args, env, { timeout = CASE_TIMEOUT_MS } = {}) {
  const result = spawnSync(command, args, { env, encoding: "utf8", timeout, stdio: ["ignore", "pipe", "pipe"] });
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  return { status: result.status, output };
}

/** Runs one printed line in zsh, the shell a Mac's Terminal opens. */
function runLine(line, env) {
  return run("/bin/zsh", ["-c", line], env);
}

/** The install smokes' pseudo-terminal: it types each answer when its text shows. */
const PTY_RUN = join(dirname(fileURLToPath(import.meta.url)), "lib", "pty-run.py");

/** Homebrew's question before it records trust, and before an install whose plan brings dependencies. */
const TRUST_QUESTION = "proceed with the trust change? [y/n]";
const INSTALL_QUESTION = "proceed with the installation? [y/n]";

/**
 * Runs one printed line in zsh at a terminal, answering `y` to each of
 * `questions` in order, as a person would. pty-run.py exits 125 when a
 * question never shows. Returns the status, the screen and the questions asked.
 */
function runLineAtTerminal(line, env, questions) {
  const answers = questions.flatMap((question) => ["--answer", `${question}=y`]);
  const result = run("python3", [PTY_RUN, "--timeout", String(CASE_TIMEOUT_MS / 1000), ...answers, "--", "/bin/zsh", "-c", line], env);
  const asked = result.output.split("\n").filter((text) => text.includes("[y/n]")).map((text) => text.trim());
  return { ...result, asked };
}

function trustedOfOurs(env) {
  const result = run("brew", ["trust", "--json=v1"], env);
  if (result.status !== 0) throw new CaseFailure(`brew trust --json=v1 failed:\n${result.output}`);
  const store = JSON.parse(result.output.slice(result.output.indexOf("{")));
  return Object.values(store)
    .flat()
    .filter((entry) => typeof entry === "string" && entry.includes(TAP));
}

function installedFormulae(env) {
  const result = run("brew", ["list", "--formula", "-1"], env);
  return new Set(result.output.split("\n").map((name) => name.trim()).filter(Boolean));
}

/** A newcomer's state: no CLI, no tap, nothing a case installed, an empty trust store. */
function reset(baseline, env) {
  run("brew", ["uninstall", "--force", "stigmer"], env);
  run("brew", ["untap", TAP], env);
  const extra = [...installedFormulae(env)].filter((name) => !baseline.has(name));
  if (extra.length > 0) run("brew", ["uninstall", "--force", "--ignore-dependencies", ...extra], env);
}

function newCaseEnv() {
  const config = mkdtempSync(join(tmpdir(), "stigmer-brew-trust-"));
  const env = { ...process.env, XDG_CONFIG_HOME: config, HOMEBREW_NO_AUTO_UPDATE: "1" };
  delete env.HOMEBREW_XDG_CONFIG_HOME;
  return { env, config };
}

function expectNoRefusal(label, result) {
  if (result.output.includes(REFUSAL) || result.status !== 0) {
    throw new CaseFailure(`${label} exited ${result.status}:\n${result.output.trim()}`);
  }
}

function expectVersion(env) {
  const result = runLine("stigmer version", env);
  if (result.status !== 0) throw new CaseFailure(`stigmer version exited ${result.status}:\n${result.output}`);
  console.log(`   stigmer version: ${result.output.trim().split("\n")[0]}`);
}

function checkClean(prefix) {
  if (process.env[TRUST_SWITCH]) throw new CaseFailure(`${TRUST_SWITCH} is set in the environment; tap trust is off`);
  for (const file of ["/etc/homebrew/brew.env", join(prefix, "etc", "homebrew", "brew.env")]) {
    if (existsSync(file) && readFileSync(file, "utf8").includes(TRUST_SWITCH)) {
      throw new CaseFailure(`${file} sets ${TRUST_SWITCH}; tap trust is off`);
    }
  }
}

const CASES = [
  {
    name: "a. a newcomer off a terminal runs the install lines",
    async run(env) {
      for (const line of HOMEBREW_INSTALL) {
        console.log(`   $ ${line}`);
        expectNoRefusal(line, runLine(line, env));
      }
      console.log(`   trusted afterwards: ${trustedOfOurs(env).join(", ") || "nothing of ours"}`);
    },
  },
  {
    name: "b. a newcomer at a terminal runs the install lines, answering y",
    async run(env, baseline) {
      // The pages say Homebrew asks before it trusts the formula, and before
      // it installs Node.js with it when the Mac has none from Homebrew.
      const questions = baseline.has("node") ? [TRUST_QUESTION] : [TRUST_QUESTION, INSTALL_QUESTION];
      for (const line of HOMEBREW_INSTALL) {
        console.log(`   $ ${line}   (at a terminal)`);
        const result = runLineAtTerminal(line, env, questions);
        for (const question of result.asked) console.log(`   asked: ${question} -> y`);
        if (result.status === 125) {
          throw new CaseFailure(`Homebrew never asked what the pages say it asks (${questions.join("; ")}):\n${result.output.trim()}`);
        }
        expectNoRefusal(line, result);
      }
    },
  },
  {
    name: "c. an existing user whose tap predates Homebrew 6 runs the upgrade line",
    async run(env) {
      for (const line of HOMEBREW_INSTALL) {
        console.log(`   $ ${line}`);
        expectNoRefusal(line, runLine(line, env));
      }
      console.log(`   $ brew untrust --formula ${HOMEBREW_FORMULA}   (a tap from before Homebrew 6)`);
      expectNoRefusal("brew untrust", run("brew", ["untrust", "--formula", HOMEBREW_FORMULA], env));
      const left = trustedOfOurs(env);
      if (left.length > 0) throw new CaseFailure(`still trusted after untrust: ${left.join(", ")}`);
      console.log(`   $ ${HOMEBREW_UPGRADE}`);
      expectNoRefusal(HOMEBREW_UPGRADE, runLine(HOMEBREW_UPGRADE, env));
    },
  },
];

async function main() {
  if (process.env.GITHUB_ACTIONS !== "true" && !process.argv.includes("--this-mac-is-disposable")) {
    console.error("smoke-homebrew installs into this Mac's Homebrew; run it in CI, or pass --this-mac-is-disposable");
    process.exit(1);
  }
  if (process.platform !== "darwin") throw new CaseFailure("the Homebrew smoke runs on macOS");

  const prefix = brewPrefix();
  checkClean(prefix);
  const update = run("brew", ["update"], process.env);
  if (update.status !== 0) throw new CaseFailure(`brew update failed:\n${update.output}`);
  console.log(`== ${run("brew", ["--version"], process.env).output.trim().split("\n")[0]}`);

  const baseline = installedFormulae(process.env);
  const failures = [];
  for (const testCase of CASES) {
    const { env, config } = newCaseEnv();
    reset(baseline, env);
    console.log(`== ${testCase.name}`);
    try {
      const before = trustedOfOurs(env);
      if (before.length > 0) throw new CaseFailure(`trusted before the case began: ${before.join(", ")}`);
      await testCase.run(env, baseline);
      expectVersion(env);
      console.log("   PASS");
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.log(`   FAIL: ${message.split("\n").join("\n         ")}`);
      failures.push(testCase.name);
    } finally {
      reset(baseline, env);
      rmSync(config, { recursive: true, force: true });
    }
  }

  if (failures.length > 0) {
    console.error(`FAIL: ${failures.length} of ${CASES.length} case(s): ${failures.join("; ")}`);
    process.exitCode = 1;
    return;
  }
  console.log(`ok: ${CASES.length} case(s) passed`);
}

main().catch((err) => {
  console.error(`FAIL: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
