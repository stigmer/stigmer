// Command-level contract for `connect plugin` and `connect agent`: the org guard (issue #140),
// the rendering of a listing, and the sign-in's gate: a browser that can
// open here (as `stigmer auth login` decides: a coding agent's shell has no
// terminal but opens the person's browser) or a terminal (an SSH session,
// whose person opens the printed address on any device); CI has neither.
//
// Listing through a runner reads the caller's My vault in an organization.
// Rather than let the backend reject the request with the cryptic "org value
// length must be at least 1" validation error, the command fails fast with
// actionable guidance, but only when a runner lists. `--dry-run` lists
// locally and must stay usable with no org configured.
//
// The guard fires only when no org is named AND the server holds several: a
// server that holds one organization fills it (client/single-org.ts). The
// test injects a config with no org by overriding `load()`, and the server's
// answer through a stand-in client the real guard asks; everything else stays real. The
// guard runs before the listing, so every case is deterministic and offline.
// The result names the plugin's organization by slug where the caller can
// see it, in place of the id the server stores, and marks the tools the
// server calls destructive.

import { create } from "@bufbuild/protobuf";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Stigmer } from "@stigmer/client";
import { OrganizationSchema } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/api_pb";
import type { Config } from "../../config/index.js";
import { classify, ExitCode } from "../../errors/index.js";
import { buildProgram } from "../../program.js";

// When set, `load()` returns this config instead of reading disk/defaults.
// Reset in beforeEach so each test opts in explicitly.
let configOverride: Config | undefined;

// The server's answer to "do you hold one organization?".
let singleOrg = false;

vi.mock("../../client/single-org.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../client/single-org.js")>();
  // A fresh stand-in client per call, whose server answers `singleOrg`; the
  // real guard runs over it.
  const answering = () =>
    ({
      platform: { getServerInfo: async () => ({ singleOrg }) },
    }) as unknown as Stigmer;
  return {
    ...actual,
    holdsOneOrganization: () => actual.holdsOneOrganization(answering()),
    omitsOrganization: () => actual.omitsOrganization(answering()),
    requireOrganization: (_stigmer: Stigmer, org: string, setItWith: readonly string[]) =>
      actual.requireOrganization(answering(), org, setItWith),
  };
});

// The organization id the plugin is filed under; unset, it is `stigmer`, an
// id no organization get answers, so the label falls back to it as given.
let serverOrg = "stigmer";

// When set, the client's organization get answers through this instead of
// reaching a backend (which none of these tests has, so the label falls back).
let organizationGet: ((value: string) => Promise<unknown>) | undefined;

vi.mock("../../backend.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../backend.js")>();
  return {
    ...actual,
    connectBackend: (...args: Parameters<typeof actual.connectBackend>) => {
      const real = actual.connectBackend(...args);
      const get = organizationGet;
      return get === undefined
        ? real
        : { ...real, stigmer: { organization: { get } } as unknown as Stigmer };
    },
  };
});

// A listing that settles, so the success rendering runs: the plugin's name
// and its organization as the backend returned them, and two tools.
// What the command handed the listing: whether it may run the browser sign-in.
let handedCanSignIn: boolean | undefined;
// When true, the mock resolves the console URL as a real sign-in would.
let shouldResolveConsoleURL = false;

// Whether the CLI's browser check (auth/browser.ts) says a browser can open.
let browserOpens = false;

vi.mock("../../auth/browser.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../auth/browser.js")>();
  return { ...actual, canOpenBrowser: () => browserOpens };
});

vi.mock("../../resources/connect/connect.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../resources/connect/connect.js")>();
  return {
    ...actual,
    connectPlugin: async (_client: unknown, opts: { canSignIn: boolean; consoleURL: () => string }) => {
      handedCanSignIn = opts.canSignIn;
      if (shouldResolveConsoleURL) {
        opts.consoleURL();
      }
      return connected();
    },
  };
});

// What the command handed the agent's listing, and what the listing answers.
let handedAgent: { reference: string; server?: string; org: string; canSignIn: boolean; signInAgain: boolean; consoleURL: () => string } | undefined;

vi.mock("../../resources/connect/connect-agent.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../resources/connect/connect-agent.js")>();
  return {
    ...actual,
    connectAgent: async (_client: unknown, opts: NonNullable<typeof handedAgent>) => {
      handedAgent = opts;
      if (shouldResolveConsoleURL) {
        opts.consoleURL();
      }
      return {
        agent: { metadata: { slug: "support", org: serverOrg, id: "agt_1" } },
        server: { name: "orders", transport: { case: "http", value: { url: "https://orders.example.com/mcp" } } },
        tools: [{ name: "look_up_order", description: "Look up an order", destructive: false }],
      };
    },
  };
});

function connected() {
  return {
    plugin: { metadata: { slug: "orders", org: serverOrg } },
    server: { name: "orders", transport: { case: "http", value: { url: "https://orders.example.com/mcp" } } },
    tools: [
      { name: "list_orders", description: "List orders", destructive: false },
      { name: "cancel_order", description: "Cancel an order", destructive: true },
    ],
    dryRun: false,
  };
}

vi.mock("../../config/index.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../config/index.js")>();
  return {
    ...actual,
    load: (path?: string) => configOverride ?? actual.load(path),
  };
});

/** An authenticated cloud config with no org selected — the guard's target shape. */
function cloudConfigWithoutOrg(): Config {
  return {
    backend: {},
    backends: { cloud: { type: "cloud", token: "test-token" } },
    current_backend: "cloud",
  };
}

interface RunOutcome {
  readonly exitCode: number;
  readonly message: string;
  readonly stdout: string;
}

// Runs `connect plugin <ref> [flags]` in standalone mode with output
// suppressed, returning the thrown error's classified exit code and message (or
// a success sentinel). `--standalone` is a program-global flag, so it must
// precede the subcommand (commander's enablePositionalOptions).
async function runConnect(
  ref: string,
  ...flags: string[]
): Promise<RunOutcome> {
  return runConnectAs("plugin", ref, ...flags);
}

async function runConnectAs(
  holder: "plugin" | "agent",
  ref: string,
  ...flags: string[]
): Promise<RunOutcome> {
  const program = buildProgram();
  program.exitOverride();
  const written: string[] = [];
  const outSpy = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
    written.push(String(chunk));
    return true;
  });
  const errSpy = vi.spyOn(process.stderr, "write").mockReturnValue(true);
  try {
    await program.parseAsync([
      "node",
      "stigmer",
      "--standalone",
      "connect",
      holder,
      ref,
      ...flags,
    ]);
    return { exitCode: ExitCode.Success, message: "", stdout: written.join("") };
  } catch (err) {
    return {
      exitCode: classify(err)?.exitCode ?? -1,
      message: err instanceof Error ? err.message : String(err),
      stdout: written.join(""),
    };
  } finally {
    outSpy.mockRestore();
    errSpy.mockRestore();
  }
}

let savedOrg: string | undefined;
let savedApiKey: string | undefined;
let savedServerAddress: string | undefined;
let savedConsoleUrl: string | undefined;

beforeEach(() => {
  configOverride = undefined;
  singleOrg = false;
  handedCanSignIn = undefined;
  handedAgent = undefined;
  browserOpens = false;
  serverOrg = "stigmer";
  organizationGet = undefined;
  shouldResolveConsoleURL = false;
  savedOrg = process.env.STIGMER_ORG;
  savedApiKey = process.env.STIGMER_API_KEY;
  savedServerAddress = process.env.STIGMER_SERVER_ADDRESS;
  savedConsoleUrl = process.env.STIGMER_CONSOLE_URL;
  delete process.env.STIGMER_ORG;
  delete process.env.STIGMER_API_KEY;
  delete process.env.STIGMER_SERVER_ADDRESS;
  delete process.env.STIGMER_CONSOLE_URL;
});

afterEach(() => {
  if (savedOrg === undefined) delete process.env.STIGMER_ORG;
  else process.env.STIGMER_ORG = savedOrg;
  if (savedApiKey === undefined) delete process.env.STIGMER_API_KEY;
  else process.env.STIGMER_API_KEY = savedApiKey;
  if (savedServerAddress === undefined) delete process.env.STIGMER_SERVER_ADDRESS;
  else process.env.STIGMER_SERVER_ADDRESS = savedServerAddress;
  if (savedConsoleUrl === undefined) delete process.env.STIGMER_CONSOLE_URL;
  else process.env.STIGMER_CONSOLE_URL = savedConsoleUrl;
});

describe("connect plugin org guard", () => {
  it("fails fast with actionable guidance when cloud mode has no org (non-dry-run)", async () => {
    configOverride = cloudConfigWithoutOrg();
    const outcome = await runConnect("plg_test");
    expect(outcome.message).toContain("organization not set");
    expect(outcome.exitCode).toBe(ExitCode.Usage);
  });

  it("does not fire on a server that holds one organization: the server fills it, and the result names no organization", async () => {
    configOverride = cloudConfigWithoutOrg();
    singleOrg = true;
    const outcome = await runConnect("plg_test");
    expect(outcome.message).not.toContain("organization not set");
    expect(outcome.stdout).toContain("Plugin:     orders");
    expect(outcome.stdout).not.toContain("stigmer/orders");
    expect(outcome.stdout).toContain("MCP server: orders (http: https://orders.example.com/mcp)");
    expect(outcome.stdout).toMatch(/cancel_order\s+\[destructive\] Cancel an order/);
    expect(outcome.stdout).toMatch(/list_orders\s+List orders/);
    expect(outcome.stdout).toContain("Listed as you; nothing stored");
  });

  it("names the server with its organization on a server that holds several", async () => {
    configOverride = cloudConfigWithoutOrg();
    process.env.STIGMER_ORG = "stigmer";
    const outcome = await runConnect("plg_test");
    expect(outcome.stdout).toContain("Plugin:     stigmer/orders");
  });

  it("names the server's organization by slug where the server stores its id", async () => {
    const id = "org_01jaaaaaaaaaaaaaaaaaaaaaaa";
    configOverride = cloudConfigWithoutOrg();
    process.env.STIGMER_ORG = "acme";
    serverOrg = id;
    organizationGet = async (value) => {
      if (value !== id) throw new Error("organization not found");
      return create(OrganizationSchema, { metadata: { id, slug: "acme" } });
    };
    const outcome = await runConnect("plg_test");
    expect(outcome.stdout).toContain("Plugin:     acme/orders");
    expect(outcome.stdout).not.toContain(id);
  });

  it("does not apply the org guard in dry-run mode (offline dry-run stays usable)", async () => {
    // Dry-run lists locally, so the guard must not fire even with no org. The
    // command proceeds past the guard and fails later for an unrelated reason
    // (no reachable backend) — never with the org guidance error.
    const outcome = await runConnect("plg_test", "--dry-run");
    expect(outcome.message).not.toContain("organization not set");
  });

  it("CLI-02 prints the plugin, its server and its tools as JSON with -o json", async () => {
    configOverride = cloudConfigWithoutOrg();
    process.env.STIGMER_ORG = "stigmer";
    const outcome = await runConnect("plg_test", "-o", "json");
    expect(JSON.parse(outcome.stdout)).toEqual({
      plugin: { org: "stigmer", slug: "orders", id: "" },
      server: "orders",
      dryRun: false,
      tools: [
        { name: "list_orders", description: "List orders", destructive: false },
        { name: "cancel_order", description: "Cancel an order", destructive: true },
      ],
    });
  });

  it("--dry-run with STIGMER_SERVER_ADDRESS naming another server still lists (does not refuse)", async () => {
    configOverride = cloudConfigWithoutOrg();
    singleOrg = true;
    process.env.STIGMER_SERVER_ADDRESS = "staging.example.com:7234";
    const outcome = await runConnect("plg_test", "--dry-run");
    expect(outcome.message).not.toContain("does not know this server's console address");
    expect(outcome.stdout).toContain("Plugin:     orders");
    expect(outcome.exitCode).toBe(ExitCode.Success);
  });

  it("refuses with the console URL error when sign-in is about to run with STIGMER_SERVER_ADDRESS naming another server", async () => {
    configOverride = cloudConfigWithoutOrg();
    process.env.STIGMER_ORG = "stigmer";
    process.env.STIGMER_SERVER_ADDRESS = "staging.example.com:7234";
    shouldResolveConsoleURL = true;
    const outcome = await runConnect("plg_test");
    expect(outcome.message).toContain("does not know this server's console address");
    expect(outcome.message).toContain("STIGMER_CONSOLE_URL");
    expect(outcome.exitCode).toBe(ExitCode.Usage);
  });
});

describe("connect plugin's sign-in gate", () => {
  /** stderr as a terminal (`true`) or not, for one run. */
  async function runWithTerminal(terminal: boolean): Promise<void> {
    const saved = Object.getOwnPropertyDescriptor(process.stderr, "isTTY");
    Object.defineProperty(process.stderr, "isTTY", { value: terminal, configurable: true });
    try {
      await runConnect("plg_test");
    } finally {
      if (saved === undefined) delete (process.stderr as { isTTY?: boolean }).isTTY;
      else Object.defineProperty(process.stderr, "isTTY", saved);
    }
  }

  let savedCi: string | undefined;

  beforeEach(() => {
    configOverride = cloudConfigWithoutOrg();
    process.env.STIGMER_ORG = "stigmer";
    // The Gate sets CI, which keeps the sign-in off; these cases read the browser and the terminal.
    savedCi = process.env.CI;
    delete process.env.CI;
  });

  afterEach(() => {
    if (savedCi === undefined) delete process.env.CI;
    else process.env.CI = savedCi;
  });

  it("signs in where a browser can open, with no terminal (a coding agent's shell)", async () => {
    browserOpens = true;
    await runWithTerminal(false);
    expect(handedCanSignIn).toBe(true);
  });

  it("signs in at a terminal where no browser opens (an SSH session), by the printed address", async () => {
    browserOpens = false;
    await runWithTerminal(true);
    expect(handedCanSignIn).toBe(true);
  });

  it("is one gate for connect plugin and connect agent", async () => {
    const { signInCanFinishHere } = await import("../connect.js");
    const source = (await import("node:fs")).readFileSync(new URL("../connect.ts", import.meta.url), "utf8");
    expect(source.match(/canSignIn: signInCanFinishHere\(\)/g)?.length, "both commands hand the listing the one gate").toBe(2);
    browserOpens = true;
    expect(signInCanFinishHere()).toBe(true);
  });

  it("in CI, signs in only at a terminal, never by the browser check alone (a Mac or Windows runner reads as a desktop)", async () => {
    const { signInCanFinishHere } = await import("../connect.js");
    const saved = Object.getOwnPropertyDescriptor(process.stderr, "isTTY");
    try {
      browserOpens = true;
      Object.defineProperty(process.stderr, "isTTY", { value: false, configurable: true });
      expect(signInCanFinishHere({ CI: "true" }), "CI, no terminal").toBe(false);
      expect(signInCanFinishHere({ CI: "false" })).toBe(true);
      expect(signInCanFinishHere({})).toBe(true);
      Object.defineProperty(process.stderr, "isTTY", { value: true, configurable: true });
      expect(signInCanFinishHere({ CI: "true" }), "CI at a terminal, as a journey drives it").toBe(true);
    } finally {
      if (saved === undefined) delete (process.stderr as { isTTY?: boolean }).isTTY;
      else Object.defineProperty(process.stderr, "isTTY", saved);
    }
  });

  it("stops where neither holds (CI, a pipe)", async () => {
    browserOpens = false;
    await runWithTerminal(false);
    expect(handedCanSignIn).toBe(false);
  });
});

describe("connect agent", () => {
  it("fails fast with actionable guidance when cloud mode has no org", async () => {
    configOverride = cloudConfigWithoutOrg();
    const outcome = await runConnectAs("agent", "support");
    expect(outcome.message).toContain("organization not set");
    expect(outcome.message).toContain("stigmer connect agent <agent> --org <org>");
    expect(handedAgent).toBeUndefined();
  });

  it("hands the listing the agent, its --server and --sign-in-again, and prints the agent, its server and its tools", async () => {
    configOverride = cloudConfigWithoutOrg();
    process.env.STIGMER_ORG = "stigmer";
    const outcome = await runConnectAs("agent", "support", "--server", "orders", "--sign-in-again");
    expect(handedAgent).toMatchObject({ reference: "support", server: "orders", org: "stigmer", signInAgain: true });
    expect(outcome.stdout).toContain("Agent:      stigmer/support");
    expect(outcome.stdout).toContain("MCP server: orders (http: https://orders.example.com/mcp)");
    expect(outcome.stdout).toMatch(/look_up_order\s+Look up an order/);
  });

  it("names no organization on a server that holds one, and leaves --server unset when not given", async () => {
    configOverride = cloudConfigWithoutOrg();
    singleOrg = true;
    const outcome = await runConnectAs("agent", "support");
    expect(handedAgent?.server).toBeUndefined();
    expect(handedAgent?.signInAgain).toBe(false);
    expect(outcome.stdout).toContain("Agent:      support");
  });

  it("CLI-02 prints the agent, its server and its tools as JSON with -o json", async () => {
    configOverride = cloudConfigWithoutOrg();
    process.env.STIGMER_ORG = "stigmer";
    const outcome = await runConnectAs("agent", "support", "-o", "json");
    expect(JSON.parse(outcome.stdout)).toEqual({
      agent: { org: "stigmer", slug: "support", id: "agt_1" },
      server: "orders",
      tools: [{ name: "look_up_order", description: "Look up an order", destructive: false }],
    });
  });

  it("does not refuse eagerly when STIGMER_SERVER_ADDRESS names another server and no sign-in is about to run", async () => {
    configOverride = cloudConfigWithoutOrg();
    process.env.STIGMER_ORG = "stigmer";
    process.env.STIGMER_SERVER_ADDRESS = "staging.example.com:7234";
    const outcome = await runConnectAs("agent", "support");
    expect(outcome.message).not.toContain("does not know this server's console address");
    expect(outcome.stdout).toContain("Agent:      stigmer/support");
    expect(outcome.exitCode).toBe(ExitCode.Success);
  });

  it("refuses with the console URL error when sign-in is about to run with STIGMER_SERVER_ADDRESS naming another server", async () => {
    configOverride = cloudConfigWithoutOrg();
    process.env.STIGMER_ORG = "stigmer";
    process.env.STIGMER_SERVER_ADDRESS = "staging.example.com:7234";
    shouldResolveConsoleURL = true;
    const outcome = await runConnectAs("agent", "support");
    expect(outcome.message).toContain("does not know this server's console address");
    expect(outcome.message).toContain("STIGMER_CONSOLE_URL");
    expect(outcome.exitCode).toBe(ExitCode.Usage);
  });
});
