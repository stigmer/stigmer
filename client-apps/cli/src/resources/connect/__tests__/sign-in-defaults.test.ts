// The sign-in's own side effects, when no test double is injected: the
// browser opens the way every CLI sign-in opens one (auth/browser.ts):
// `BROWSER` when it is set, run through the shell with the address as its
// one argument, else the system's opener; where no browser can open (an SSH
// session, no display), nothing is launched and the address is printed for
// any device; the guidance goes to stderr; the wait asks every 2 seconds on
// the real clock; the console probe counts any HTTP answer as serving and a
// refused connection as not; and a vault read failing for any reason but a
// missing My vault fails. The launchers are replaced at their module seams
// (node:child_process and the `open` package), so no browser starts; the
// probe runs over a real loopback listener.

import { EventEmitter } from "node:events";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { create } from "@bufbuild/protobuf";
import { Code } from "@connectrpc/connect";
import { CompleteSignInOutputSchema } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/io_pb";
import { StigmerError } from "@stigmer/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UsageError } from "../../../errors/index.js";
import { readMyVault } from "../my-vault.js";
import { runSignIn, type SignInClient, type SignInDeps } from "../sign-in.js";

const launcher = vi.hoisted(() => ({
  calls: [] as { command: string; args: readonly string[]; options: unknown }[],
}));

const systemOpener = vi.hoisted(() => ({ opened: [] as string[] }));

vi.mock("open", () => ({
  default: async (url: string) => {
    systemOpener.opened.push(url);
  },
}));

vi.mock("node:child_process", () => ({
  spawn: (command: string, args: readonly string[], options: unknown) => {
    launcher.calls.push({ command, args, options });
    const child = new EventEmitter() as EventEmitter & { unref: () => void };
    child.unref = () => {};
    // A launched command reports it started, as Node's spawn does.
    queueMicrotask(() => child.emit("spawn"));
    return child;
  },
}));

const ADDRESS = "https://mcp.linear.app/mcp";
const LOGIN_PAGE = "https://linear.app/oauth/authorize?x=1";

// A server that answers pending until the `savedOnAsk`th ask, which saves the login.
function fakeClient(savedOnAsk: number): { client: SignInClient; reads: () => number } {
  let asks = 0;
  const client = {
    vault: {
      startSignIn: async () => ({ authorizationUrl: LOGIN_PAGE, state: "s", providerName: "", scopes: [] }),
      completeSignIn: async () => {
        asks += 1;
        return asks >= savedOnAsk
          ? create(CompleteSignInOutputSchema, { address: ADDRESS, description: "Signed in at mcp.linear.app" })
          : create(CompleteSignInOutputSchema, { pending: true });
      },
    },
  } as unknown as SignInClient;
  return { client, reads: () => asks };
}

function deps(client: SignInClient, overrides: Partial<SignInDeps> = {}): SignInDeps {
  return {
    client,
    address: ADDRESS,
    serverName: "linear",
    rerun: "stigmer connect plugin linear",
    org: "acme",
    consoleURL: () => "http://127.0.0.1:1",
    probeLocalConsole: false,
    ...overrides,
  };
}

const originalPlatform = process.platform;
/** The variables that decide whether and how a browser opens, cleared for each case. */
const BROWSER_ENV = ["BROWSER", "SSH_CONNECTION", "SSH_TTY", "DISPLAY", "WAYLAND_DISPLAY"] as const;
let stderr: string;

function setPlatform(platform: NodeJS.Platform): void {
  Object.defineProperty(process, "platform", { value: platform, configurable: true });
}

beforeEach(() => {
  launcher.calls.length = 0;
  systemOpener.opened.length = 0;
  for (const name of BROWSER_ENV) vi.stubEnv(name, "");
  stderr = "";
  vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
    stderr += String(chunk);
    return true;
  });
});

afterEach(() => {
  setPlatform(originalPlatform);
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("runSignIn with its own effects", () => {
  it("opens the login page with the system's opener, guides on stderr, and asks every 2 seconds", async () => {
    setPlatform("darwin");
    vi.useFakeTimers();
    const { client, reads } = fakeClient(2);
    const done = runSignIn(deps(client));

    // The system's opener loads on first use.
    await vi.dynamicImportSettled();
    await vi.advanceTimersByTimeAsync(2000);
    expect(reads()).toBe(1);
    await vi.advanceTimersByTimeAsync(2000);
    await done;

    expect(reads()).toBe(2);
    expect(systemOpener.opened).toEqual([LOGIN_PAGE]);
    expect(launcher.calls).toHaveLength(0);
    expect(stderr).toContain("Sign in to 'linear' with its login server.");
    expect(stderr).toContain(`If the browser doesn't open automatically, visit:\n  ${LOGIN_PAGE}`);
    expect(stderr).toContain(`Signed in to 'linear'. Saved in My vault as "Signed in at mcp.linear.app".`);
  });

  it("opens it with BROWSER when it is set, the address as the command's one argument", async () => {
    setPlatform("linux");
    vi.stubEnv("BROWSER", "firefox --new-tab");
    const { client } = fakeClient(1);
    await runSignIn(deps(client, { sleep: async () => {} }));

    expect(systemOpener.opened).toHaveLength(0);
    expect(launcher.calls).toEqual([
      {
        command: "/bin/sh",
        args: ["-c", 'firefox --new-tab "$1"', "stigmer-browser", LOGIN_PAGE],
        options: { stdio: "ignore", detached: true },
      },
    ]);
  });

  it("launches nothing where no browser can open, and prints the address for any device", async () => {
    setPlatform("linux");
    const { client, reads } = fakeClient(1);
    await runSignIn(deps(client, { sleep: async () => {} }));

    expect(systemOpener.opened).toHaveLength(0);
    expect(launcher.calls).toHaveLength(0);
    expect(stderr).toContain(`No browser can open here. Open this address in a browser on any device to sign in:\n  ${LOGIN_PAGE}`);
    expect(stderr).not.toContain("Opening the login page");
    expect(reads()).toBe(1);
  });

  it("asks over SSH too, where a desktop's browser is not the person's", async () => {
    setPlatform("darwin");
    vi.stubEnv("SSH_CONNECTION", "10.0.0.1 22 10.0.0.2 22");
    const { client } = fakeClient(1);
    await runSignIn(deps(client, { sleep: async () => {} }));
    expect(systemOpener.opened).toHaveLength(0);
    expect(stderr).toContain("No browser can open here.");
  });
});

describe("the local console probe", () => {
  let server: Server | undefined;

  afterEach(async () => {
    const listening = server;
    server = undefined;
    if (listening !== undefined) await new Promise<void>((resolve) => listening.close(() => resolve()));
  });

  async function listen(status: number): Promise<string> {
    const started = createServer((_req, res) => {
      res.statusCode = status;
      res.end("console");
    });
    server = started;
    await new Promise<void>((resolve) => started.listen(0, "127.0.0.1", resolve));
    return `http://127.0.0.1:${(started.address() as AddressInfo).port}`;
  }

  it("counts any HTTP answer, an error status included, as a running console", async () => {
    setPlatform("aix");
    const consoleURL = await listen(500);
    const { client, reads } = fakeClient(1);
    await runSignIn(deps(client, { consoleURL: () => consoleURL, probeLocalConsole: true, sleep: async () => {} }));
    expect(reads()).toBe(1);
  });

  it("refuses with the other ways when nothing answers at the console's address", async () => {
    const consoleURL = await listen(200);
    const listening = server;
    server = undefined;
    await new Promise<void>((resolve) => listening?.close(() => resolve()));

    const { client, reads } = fakeClient(1);
    const err = await runSignIn(deps(client, { consoleURL: () => consoleURL, probeLocalConsole: true })).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UsageError);
    expect((err as Error).message).toContain("returns to the web console, which is not running for this local backend");
    expect(reads()).toBe(0);
  });
});

describe("readMyVault", () => {
  it("fails on a vault read refused for any reason but a missing My vault", async () => {
    const denied = new StigmerError("permission-denied", "not yours", Code.PermissionDenied);
    const client = {
      vault: {
        getMine: async () => {
          throw denied;
        },
      },
    } as unknown as SignInClient;
    await expect(readMyVault(client, "acme")).rejects.toBe(denied);
  });
});
