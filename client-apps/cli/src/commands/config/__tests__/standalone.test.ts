// Run the real config commands against a disposable home to verify that
// standalone mode preserves saved settings and still allows config reads.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { configPath, save } from "../../../config/index.js";
import { classify, ExitCode } from "../../../errors/index.js";
import { buildProgram } from "../../../program.js";
import { setStandalone } from "../../../runtime.js";

vi.mock("../../../backend.js", () => ({
  connectBackend: () => { throw new Error("standalone config must not contact a backend"); },
}));

let home: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "stigmer-config-cmd-"));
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
  await program.parseAsync(["node", "stigmer", "config", ...args]);
}

it.each([
  { command: "set", args: ["set", "context.org", "acme"] },
  { command: "backend set", args: ["backend", "set", "cloud"] },
  { command: "backend add", args: ["backend", "add", "new", "--endpoint", "new.example:7234"] },
  { command: "backend use", args: ["backend", "use", "staging"] },
  { command: "backend remove", args: ["backend", "remove", "staging"] },
  { command: "context set", args: ["context", "set", "--org", "acme"] },
  { command: "context set (clear)", args: ["context", "set", "--org", ""] },
])("refuses config $command in standalone mode", async ({ args }) => {
  vi.spyOn(process.stdout, "write").mockReturnValue(true);
  vi.spyOn(process.stderr, "write").mockReturnValue(true);
  const path = configPath();
  const original = readFileSync(path);
  const error = await run(...args, "--standalone").catch((err: unknown) => err);

  expect.soft(readFileSync(path)).toEqual(original);
  expect.soft(classify(error)?.exitCode).toBe(ExitCode.Usage);
  expect(error).toHaveProperty("message", expect.stringMatching(/ignores the config file[\s\S]*Run without --standalone/));
});

it("reads the default config in standalone mode", async () => {
  const stdout = vi.spyOn(process.stdout, "write").mockReturnValue(true);
  await run("get", "current_backend", "--standalone");
  expect(stdout).toHaveBeenCalledWith("local\n");
});

it("writes the configuration reference in the saved file header", async () => {
  vi.spyOn(process.stdout, "write").mockReturnValue(true);
  vi.spyOn(process.stderr, "write").mockReturnValue(true);
  await run("set", "context.org", "acme");
  expect(readFileSync(configPath(), "utf8")).toContain(
    "# https://github.com/stigmer/stigmer/blob/main/docs/cli/commands/config.mdx\n",
  );
});
