// Command-level contract for `stigmer channel`: `link` turns its flags into
// the resource layer's options (audience, --off, --reset-link, --name), refuses
// the combinations that make no sense before any call, renders the result,
// and opens the chat link only when asked and only while the link is on;
// `enable` and `disable` hand the resource layer the switch's new state. The
// backend, the channel resource and the browser launcher are replaced at their
// module seams; the program and the flag parsing are real.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Config } from "../../config/index.js";
import { CommandResult, Section } from "../../output/command-result.js";
import { buildProgram } from "../../program.js";

const CONFIG: Config = {
  backend: {},
  backends: { cloud: { type: "cloud", token: "test-token" } },
  current_backend: "cloud",
};

const stigmer = vi.hoisted(() => ({ name: "stub-client" }));
const backend = vi.hoisted(() => ({ serverInfo: vi.fn(), config: undefined as Config | undefined }));

vi.mock("../../backend.js", () => ({
  connectBackend: () => ({ config: backend.config ?? CONFIG, stigmer, serverInfo: backend.serverInfo }),
}));

const channel = vi.hoisted(() => ({
  linkAgent: vi.fn(),
  setChannelEnabled: vi.fn(),
}));
vi.mock("../../resources/channel.js", () => channel);

const opener = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock("open", () => ({ default: opener.open }));

const LINK = "https://app.stigmer.ai/chat/chn_1?k=tok";

/** The result `linkAgent` answers: the chat link in its own section. */
function linkResult(): CommandResult {
  const result = CommandResult.success("Chat link on");
  result.sections.push(new Section("Public chat link").item(LINK));
  return result;
}

let stdout: string[];
let stderr: string[];
let savedServerAddress: string | undefined;
let savedConsoleUrl: string | undefined;

/** Runs `stigmer ...`, returning what it wrote to stdout. */
async function run(...args: string[]): Promise<string> {
  const program = buildProgram();
  program.exitOverride();
  await program.parseAsync(["node", "stigmer", "--standalone", ...args]);
  return stdout.join("");
}

beforeEach(() => {
  backend.serverInfo.mockResolvedValue({ deploymentMode: "cloud" });
  stdout = [];
  stderr = [];
  savedServerAddress = process.env.STIGMER_SERVER_ADDRESS;
  savedConsoleUrl = process.env.STIGMER_CONSOLE_URL;
  delete process.env.STIGMER_SERVER_ADDRESS;
  delete process.env.STIGMER_CONSOLE_URL;
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
    stdout.push(String(chunk));
    return true;
  });
  vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
    stderr.push(String(chunk));
    return true;
  });
});

afterEach(() => {
  if (savedServerAddress === undefined) delete process.env.STIGMER_SERVER_ADDRESS;
  else process.env.STIGMER_SERVER_ADDRESS = savedServerAddress;
  if (savedConsoleUrl === undefined) delete process.env.STIGMER_CONSOLE_URL;
  else process.env.STIGMER_CONSOLE_URL = savedConsoleUrl;
  vi.restoreAllMocks();
  backend.config = undefined;
  backend.serverInfo.mockReset();
  channel.linkAgent.mockReset();
  channel.setChannelEnabled.mockReset();
  opener.open.mockReset();
});

describe("stigmer channel link", () => {
  it("passes the audience, the name and the switch to the resource layer and renders its result", async () => {
    channel.linkAgent.mockResolvedValue(linkResult());
    const out = await run("--org", "acme", "channel", "link", "support", "--audience", "public", "--name", "support-site", "--json");
    const [client, ref, org, options] = channel.linkAgent.mock.calls[0] ?? [];
    expect(client).toBe(stigmer);
    expect([ref, org]).toEqual(["support", "acme"]);
    expect(options).toMatchObject({ enabled: true, audience: "public", name: "support-site", resetLink: false });
    expect(out).toContain(LINK);
  });

  it("doesn't warn about an unserved public link on Stigmer Cloud", async () => {
    channel.linkAgent.mockResolvedValue(linkResult());
    await run("--org", "acme", "channel", "link", "support", "--audience", "public");
    const options = channel.linkAgent.mock.calls[0]?.[3] as Record<string, unknown>;
    expect(options.warnPublicLinkUnserved).toBe(false);
  });

  it("doesn't warn on Stigmer Cloud reached with no saved backend", async () => {
    backend.config = { backend: {}, current_backend: "local" };
    channel.linkAgent.mockResolvedValue(linkResult());
    await run("--org", "acme", "channel", "link", "support", "--audience", "public");
    const options = channel.linkAgent.mock.calls[0]?.[3] as Record<string, unknown>;
    expect(options.warnPublicLinkUnserved).toBe(false);
  });

  it("warns about an unserved public link when the server's edition isn't cloud", async () => {
    backend.serverInfo.mockResolvedValue({ deploymentMode: "enterprise" });
    channel.linkAgent.mockResolvedValue(linkResult());
    await run("--org", "acme", "channel", "link", "support", "--audience", "public");
    const options = channel.linkAgent.mock.calls[0]?.[3] as Record<string, unknown>;
    expect(options.warnPublicLinkUnserved).toBe(true);
  });

  it("still links, without the warning, when the server doesn't say its edition", async () => {
    backend.serverInfo.mockRejectedValue(new Error("no answer"));
    channel.linkAgent.mockResolvedValue(linkResult());
    const out = await run("--org", "acme", "channel", "link", "support", "--audience", "public", "--json");
    const options = channel.linkAgent.mock.calls[0]?.[3] as Record<string, unknown>;
    expect(options.warnPublicLinkUnserved).toBe(false);
    expect(out).toContain(LINK);
  });

  it("doesn't ask the server's edition for an organization link", async () => {
    channel.linkAgent.mockResolvedValue(linkResult());
    await run("--org", "acme", "channel", "link", "support", "--audience", "org");
    const options = channel.linkAgent.mock.calls[0]?.[3] as Record<string, unknown>;
    expect(options.warnPublicLinkUnserved).toBe(false);
    expect(backend.serverInfo).not.toHaveBeenCalled();
  });

  it("warns when re-printing a public link without --audience on a server that isn't cloud", async () => {
    backend.serverInfo.mockResolvedValue({ deploymentMode: "enterprise" });
    channel.linkAgent.mockResolvedValue(linkResult());
    await run("--org", "acme", "channel", "link", "support");
    const options = channel.linkAgent.mock.calls[0]?.[3] as Record<string, unknown>;
    expect(options.warnPublicLinkUnserved).toBe(true);
  });

  it("turns the link off with --off and keeps the audience the link has", async () => {
    channel.linkAgent.mockResolvedValue(linkResult());
    await run("channel", "link", "acme/support", "--off");
    const options = channel.linkAgent.mock.calls[0]?.[3] as Record<string, unknown>;
    expect(options.enabled).toBe(false);
    expect("audience" in options).toBe(false);
    expect("name" in options).toBe(false);
    expect(backend.serverInfo).not.toHaveBeenCalled();
  });

  it("refuses an audience other than public or org before any call", async () => {
    await expect(run("channel", "link", "acme/support", "--audience", "everyone")).rejects.toThrow(/invalid --audience 'everyone'/);
    expect(channel.linkAgent).not.toHaveBeenCalled();
  });

  it("refuses --reset-link with --off before any call", async () => {
    await expect(run("channel", "link", "acme/support", "--off", "--reset-link")).rejects.toThrow(/--reset-link cannot be combined with --off/);
    expect(channel.linkAgent).not.toHaveBeenCalled();
  });

  it("refuses an empty --name before any call", async () => {
    await expect(run("channel", "link", "acme/support", "--name", "")).rejects.toThrow(/--name needs a slug/);
    expect(channel.linkAgent).not.toHaveBeenCalled();
  });

  it("opens the chat link in the browser with --open", async () => {
    channel.linkAgent.mockResolvedValue(linkResult());
    opener.open.mockResolvedValue(undefined);
    await run("channel", "link", "acme/support", "--open");
    expect(opener.open).toHaveBeenCalledWith(LINK);
  });

  it("only nudges when the browser cannot be opened: the link is already on screen", async () => {
    channel.linkAgent.mockResolvedValue(linkResult());
    opener.open.mockRejectedValue(new Error("no browser"));
    await run("channel", "link", "acme/support", "--open");
    expect(stderr.join("")).toContain("Could not open the browser automatically");
  });

  it("opens nothing when --open turns the link off", async () => {
    channel.linkAgent.mockResolvedValue(linkResult());
    await run("channel", "link", "acme/support", "--open", "--off");
    expect(opener.open).not.toHaveBeenCalled();
  });

  it("prints the link on Stigmer Cloud's console when STIGMER_SERVER_ADDRESS names Stigmer Cloud's API with nothing saved", async () => {
    backend.config = { backend: {}, current_backend: "local" };
    process.env.STIGMER_SERVER_ADDRESS = "api.stigmer.ai:443";
    channel.linkAgent.mockResolvedValue(linkResult());
    await run("--org", "acme", "channel", "link", "support");
    const options = channel.linkAgent.mock.calls[0]?.[3] as Record<string, unknown>;
    expect(options.appOrigin).toBe("https://app.stigmer.ai");
  });

  it("refuses when STIGMER_SERVER_ADDRESS names another server, before making or changing anything", async () => {
    process.env.STIGMER_SERVER_ADDRESS = "staging.example.com:7234";
    await expect(run("channel", "link", "acme/support")).rejects.toThrow(
      /does not know this server's console address/,
    );
    expect(channel.linkAgent).not.toHaveBeenCalled();
    expect(backend.serverInfo).not.toHaveBeenCalled();
  });

  it("STIGMER_CONSOLE_URL wins over STIGMER_SERVER_ADDRESS", async () => {
    process.env.STIGMER_SERVER_ADDRESS = "staging.example.com:7234";
    process.env.STIGMER_CONSOLE_URL = "https://console.example.com";
    channel.linkAgent.mockResolvedValue(linkResult());
    await run("--org", "acme", "channel", "link", "support");
    const options = channel.linkAgent.mock.calls[0]?.[3] as Record<string, unknown>;
    expect(options.appOrigin).toBe("https://console.example.com");
  });

  it("STIGMER_CONSOLE_URL wins when STIGMER_SERVER_ADDRESS names Stigmer Cloud's API", async () => {
    process.env.STIGMER_SERVER_ADDRESS = "api.stigmer.ai:443";
    process.env.STIGMER_CONSOLE_URL = "https://console.example.com";
    channel.linkAgent.mockResolvedValue(linkResult());
    await run("--org", "acme", "channel", "link", "support");
    const options = channel.linkAgent.mock.calls[0]?.[3] as Record<string, unknown>;
    expect(options.appOrigin).toBe("https://console.example.com");
  });
});

describe("stigmer channel enable and disable", () => {
  it.each([
    ["enable", true],
    ["disable", false],
  ] as const)("%s hands the resource layer the switch's new state", async (verb, enabled) => {
    channel.setChannelEnabled.mockResolvedValue(CommandResult.success(`Channel ${verb}d`));
    const out = await run("--org", "acme", "channel", verb, "support-slack", "--json");
    expect(channel.setChannelEnabled).toHaveBeenCalledWith(stigmer, "support-slack", "acme", enabled);
    expect(out).toContain(`Channel ${verb}d`);
  });
});
