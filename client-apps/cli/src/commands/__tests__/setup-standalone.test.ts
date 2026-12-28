// Command-level contract for `stigmer setup --standalone` (stigmer#3847):
// standalone mode ignores saved settings, so setup must refuse before it reads
// a key from stdin, checks a key, or asks anything, and leave the config file
// byte for byte as it was.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { configPath, save } from "../../config/index.js";
import { classify, ExitCode } from "../../errors/index.js";
import { buildProgram } from "../../program.js";
import { setStandalone } from "../../runtime.js";

vi.mock("../../backend.js", () => ({
  connectBackend: () => { throw new Error("standalone setup must not contact a backend"); },
}));

let home: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "stigmer-setup-standalone-"));
  vi.stubEnv("HOME", home);
  save({
    backend: {},
    backends: { staging: { type: "selfhost", endpoint: "staging.example:7234", token: "dummy" } },
    current_backend: "staging",
  });
});

afterEach(() => {
  setStandalone(false);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true });
});

async function run(...args: string[]): Promise<void> {
  const program = buildProgram();
  program.exitOverride();
  await program.parseAsync(["node", "stigmer", "setup", ...args, "--standalone"]);
}

it.each([
  { command: "--provider skip", args: ["--provider", "skip"] },
  { command: "--operator-email", args: ["--operator-email", "operator@example.com"] },
  { command: "--api-key-stdin", args: ["--api-key-stdin"] },
  { command: "no flags", args: [] },
])("refuses setup $command in standalone mode before reading or asking anything", async ({ args }) => {
  vi.spyOn(process.stdout, "write").mockReturnValue(true);
  vi.spyOn(process.stderr, "write").mockReturnValue(true);
  const path = configPath();
  const original = readFileSync(path);
  const error = await run(...args).catch((err: unknown) => err);

  expect.soft(readFileSync(path)).toEqual(original);
  expect.soft(classify(error)?.exitCode).toBe(ExitCode.Usage);
  expect(error).toHaveProperty("message", expect.stringMatching(/ignores the config file[\s\S]*Run without --standalone/));
});
