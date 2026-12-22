// Run the real `stigmer auth login` and `stigmer up` commands with
// `--standalone` against a disposable home to verify that standalone mode never
// overwrites saved settings (stigmer#3963):
//
//   - `stigmer auth login --standalone` refuses before it contacts the server
//     or signs in, with the same refusal and exit code the `stigmer config`
//     writes give, and leaves the config file byte for byte as it was.
//   - `stigmer up --standalone` still starts the local stack. On a terminal it
//     never asks for a model key and never saves one; where it would have
//     asked, it writes one line pointing at ANTHROPIC_API_KEY to stderr. An
//     exported ANTHROPIC_API_KEY is still checked as it is today. The config
//     file is byte for byte what it was.
//   - Without `--standalone`, `stigmer up` still asks for and saves a key.
//
// The sign-in, the daemon launcher, the Anthropic check and the prompt are
// replaced (nothing signs in, boots, dials or reads stdin); the config file,
// the program and the commands are real.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { configPath, save } from "../../config/index.js";
import { classify, ExitCode } from "../../errors/index.js";
import { STANDALONE_NO_MODEL_KEY } from "../../local/model-key-step.js";
import { buildProgram } from "../../program.js";
import { setStandalone } from "../../runtime.js";

const upstream = vi.hoisted(() => ({
  signedIn: [] as unknown[],
  launched: [] as unknown[],
  checked: [] as Array<{ key: string; baseUrl: string }>,
  asked: [] as string[],
}));

vi.mock("../../auth/index.js", () => ({
  login: async (options: unknown): Promise<never> => {
    upstream.signedIn.push(options);
    throw new Error("standalone auth login must refuse before signing in");
  },
}));

vi.mock("../../backend.js", () => ({
  connectBackend: (): never => {
    throw new Error("standalone commands must not contact a backend");
  },
}));

vi.mock("../../local/daemon/launch.js", () => ({
  refuseRunningStack: (): void => undefined,
  up: async (run: unknown) => {
    upstream.launched.push(run);
    return { runnerReach: [{ provider: "anthropic", via: "key" }] };
  },
  upForeground: async (): Promise<number> => 0,
  startupFailure: (): null => null,
}));

vi.mock("../../local/key-check.js", () => ({
  checkAnthropicKey: async (key: string, baseUrl: string) => {
    upstream.checked.push({ key, baseUrl });
    return "accepted" as const;
  },
}));

vi.mock("../../local/setup/prompt.js", () => ({
  promptSecret: async (question: string): Promise<string> => {
    upstream.asked.push(question);
    return "sk-ant-typed";
  },
  promptLine: async (): Promise<string> => "",
  confirm: async (): Promise<boolean> => false,
}));

vi.mock("../../local/webconsole/index.js", () => ({
  isWebConsoleAvailable: async (): Promise<boolean> => false,
}));

let home: string;
const tty = { stdin: process.stdin.isTTY, stderr: process.stderr.isTTY };

function onATerminal(on: boolean): void {
  Object.defineProperty(process.stdin, "isTTY", { value: on, configurable: true });
  Object.defineProperty(process.stderr, "isTTY", { value: on, configurable: true });
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "stigmer-standalone-cmd-"));
  vi.stubEnv("HOME", home);
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  vi.stubEnv("ANTHROPIC_BASE_URL", "");
  vi.stubEnv("STIGMER_ANTHROPIC_BACKEND", "");
  vi.stubEnv("STIGMER_LLM_PROVIDER", "");
  vi.stubEnv("STIGMER_PROXY_ENDPOINT", "");
  save({
    backend: {},
    backends: { staging: { type: "selfhost", endpoint: "staging.example:7234", token: "dummy" } },
    current_backend: "staging",
  });
});

afterEach(() => {
  setStandalone(false);
  onATerminal(tty.stdin === true);
  Object.defineProperty(process.stdin, "isTTY", { value: tty.stdin, configurable: true });
  Object.defineProperty(process.stderr, "isTTY", { value: tty.stderr, configurable: true });
  upstream.signedIn.length = 0;
  upstream.launched.length = 0;
  upstream.checked.length = 0;
  upstream.asked.length = 0;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true });
});

/** Run `stigmer …` and return what it wrote to stdout and stderr. */
async function run(...args: string[]): Promise<{ stdout: string; stderr: string }> {
  let stdout = "";
  let stderr = "";
  const outSpy = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
    stdout += String(chunk);
    return true;
  });
  const errSpy = vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
    stderr += String(chunk);
    return true;
  });
  const program = buildProgram();
  program.exitOverride();
  try {
    await program.parseAsync(["node", "stigmer", ...args]);
  } finally {
    outSpy.mockRestore();
    errSpy.mockRestore();
  }
  return { stdout, stderr };
}

describe("stigmer auth login --standalone", () => {
  it("refuses before signing in, with the config refusal's words and exit code, and leaves the file as it was", async () => {
    onATerminal(true);
    const path = configPath();
    const original = readFileSync(path);

    const error = await run("auth", "login", "--standalone").catch((err: unknown) => err);

    expect.soft(readFileSync(path)).toEqual(original);
    expect.soft(upstream.signedIn).toEqual([]);
    expect.soft(upstream.asked).toEqual([]);
    expect.soft(classify(error)?.exitCode).toBe(ExitCode.Usage);
    expect(error).toHaveProperty(
      "message",
      expect.stringMatching(/ignores the config file[\s\S]*Run without --standalone/),
    );
  });
});

describe("stigmer up --standalone", () => {
  it("starts the stack without asking for or saving a model key, and points at ANTHROPIC_API_KEY", async () => {
    onATerminal(true);
    const path = configPath();
    const original = readFileSync(path);

    const { stderr } = await run("up", "--standalone");

    expect.soft(readFileSync(path)).toEqual(original);
    expect.soft(upstream.asked).toEqual([]);
    expect.soft(upstream.checked).toEqual([]);
    expect.soft(upstream.launched).toEqual([{ serverOnly: false, noWeb: false, foreground: false }]);
    expect(stderr).toContain(STANDALONE_NO_MODEL_KEY);
  });

  it("still checks an exported ANTHROPIC_API_KEY, asking and saving nothing", async () => {
    onATerminal(true);
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-exported");
    const path = configPath();
    const original = readFileSync(path);

    const { stderr } = await run("up", "--standalone");

    expect.soft(readFileSync(path)).toEqual(original);
    expect.soft(upstream.asked).toEqual([]);
    expect.soft(upstream.checked).toEqual([{ key: "sk-ant-exported", baseUrl: "" }]);
    expect.soft(upstream.launched).toHaveLength(1);
    expect(stderr).toContain("anthropic (key checked just now)");
    expect(stderr).not.toContain(STANDALONE_NO_MODEL_KEY);
  });
});

describe("stigmer up without --standalone", () => {
  it("still asks for a model key and saves it", async () => {
    onATerminal(true);

    const { stderr } = await run("up");

    expect(upstream.asked).toHaveLength(1);
    expect(upstream.checked).toEqual([{ key: "sk-ant-typed", baseUrl: "" }]);
    expect(upstream.launched).toHaveLength(1);
    expect(readFileSync(configPath(), "utf8")).toContain("sk-ant-typed");
    expect(stderr).toContain("Saved for this computer's agents.");
  });
});
