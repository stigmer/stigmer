// Run the real `stigmer setup` command with `--standalone` against a disposable
// home to verify that it never replaces saved settings (stigmer#3847):
//
//   - `stigmer setup --standalone` refuses, with the same refusal and exit code
//     the `stigmer config` writes give, whichever other flags it has or none,
//     and leaves the config file byte for byte as it was.
//   - It refuses first: before it reads a key from stdin, checks a key with
//     Anthropic, or asks anything.
//   - Without `--standalone`, `stigmer setup` still saves, and keeps the
//     settings it doesn't change.
//
// The Anthropic check, the prompts, the daemon probe and stdin are replaced
// (nothing dials out or waits for a person); the config file, the program and
// the command are real.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { configPath, load, save } from "../../config/index.js";
import { classify, ExitCode } from "../../errors/index.js";
import { buildProgram } from "../../program.js";
import { setStandalone } from "../../runtime.js";

const upstream = vi.hoisted(() => ({
  checked: [] as string[],
  asked: [] as string[],
  stdinReads: 0,
}));

vi.mock("../../local/key-check.js", () => ({
  checkAnthropicKey: async (key: string) => {
    upstream.checked.push(key);
    return "accepted" as const;
  },
}));

vi.mock("../../local/setup/prompt.js", () => ({
  promptSecret: async (question: string): Promise<string> => {
    upstream.asked.push(question);
    return "sk-ant-typed";
  },
  promptLine: async (question: string): Promise<string> => {
    upstream.asked.push(question);
    return "";
  },
  confirm: async (): Promise<boolean> => false,
}));

vi.mock("../../local/daemon/launch.js", () => ({ isRunning: async (): Promise<boolean> => false }));

let home: string;
const stdin = Object.getOwnPropertyDescriptor(process, "stdin");

/** Put a key on stdin, as a pipe would, and count the reads of it. */
function pipeKey(): void {
  async function* piped(): AsyncGenerator<Buffer> {
    upstream.stdinReads += 1;
    yield Buffer.from("sk-ant-piped\n");
  }
  Object.defineProperty(process, "stdin", {
    value: Object.assign(Readable.from(piped()), { isTTY: false }),
    configurable: true,
  });
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "stigmer-setup-standalone-"));
  vi.stubEnv("HOME", home);
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  vi.stubEnv("ANTHROPIC_BASE_URL", "");
  vi.stubEnv("STIGMER_ANTHROPIC_BACKEND", "");
  vi.stubEnv("STIGMER_PROXY_ENDPOINT", "");
  vi.spyOn(process.stdout, "write").mockReturnValue(true);
  vi.spyOn(process.stderr, "write").mockReturnValue(true);
  save({
    backend: {},
    backends: { staging: { type: "selfhost", endpoint: "staging.example:7234", token: "dummy" } },
    current_backend: "staging",
  });
  pipeKey();
});

afterEach(() => {
  setStandalone(false);
  if (stdin !== undefined) Object.defineProperty(process, "stdin", stdin);
  upstream.checked.length = 0;
  upstream.asked.length = 0;
  upstream.stdinReads = 0;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true });
});

async function setup(...args: string[]): Promise<void> {
  const program = buildProgram();
  program.exitOverride();
  await program.parseAsync(["node", "stigmer", "setup", ...args]);
}

it.each([
  { flags: "no flags", args: [] },
  { flags: "--provider skip", args: ["--provider", "skip"] },
  { flags: "--provider anthropic --api-key", args: ["--provider", "anthropic", "--api-key", "sk-ant-given"] },
  { flags: "--api-key-stdin", args: ["--api-key-stdin"] },
  { flags: "--operator-email", args: ["--operator-email", "dev@example.com"] },
])("refuses setup with $flags in standalone mode, before it reads, checks or asks anything", async ({ args }) => {
  const path = configPath();
  const original = readFileSync(path);

  const error = await setup(...args, "--standalone").catch((err: unknown) => err);

  expect.soft(readFileSync(path)).toEqual(original);
  expect.soft(upstream).toEqual({ checked: [], asked: [], stdinReads: 0 });
  expect.soft(classify(error)?.exitCode).toBe(ExitCode.Usage);
  expect(error).toHaveProperty("message", expect.stringMatching(/ignores the config file[\s\S]*Run without --standalone/));
});

it("still saves without --standalone, and keeps the saved server", async () => {
  await setup("--api-key-stdin");

  expect(upstream).toEqual({ checked: ["sk-ant-piped"], asked: [], stdinReads: 1 });
  expect(readFileSync(configPath(), "utf8")).toContain("sk-ant-piped");
  expect(load()).toMatchObject({
    backends: { staging: { type: "selfhost", endpoint: "staging.example:7234", token: "dummy" } },
    current_backend: "staging",
  });
});
