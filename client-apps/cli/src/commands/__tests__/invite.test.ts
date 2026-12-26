// Command-level contract for `stigmer invite`:
//
//   - the bare link is all of stdout, so it can be piped; who can use it, the
//     day it ends and where to revoke it go to stderr; `-o json` prints the
//     invitation as the API returns it, plus `url`;
//   - with no flags it asks for what the console's form starts with: Viewer,
//     30 days, any number of people. The longest expiry is sent five minutes
//     short, because the server measures 30 days on its own clock;
//   - a wrong role, expiry, count or label is refused before anything is sent;
//   - a server that serves no invitations (open source) is refused in words,
//     with nothing sent;
//   - no invitation is made when the CLI cannot say where its link would
//     point: a live link at the wrong site is worse than none. For a server
//     at its own address the link assumes the console is served there, and
//     stderr says so.
//
// The backend client and the config file are replaced at their modules, so
// the test is offline.

import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { InvitationSchema } from "@stigmer/apis/ai/stigmer/iam/invitation/v1/api_pb";
import { IamRole } from "@stigmer/apis/ai/stigmer/iam/v1/enum_pb";
import type { InvitationInput } from "@stigmer/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BackendClient } from "../../client/index.js";
import type { Config } from "../../config/index.js";
import { buildProgram } from "../../program.js";
import { INVITATIONS_NOT_SERVED } from "../invite.js";

const NOW = new Date("2026-12-23T12:00:00Z");
const DAY_MS = 24 * 60 * 60 * 1000;

const CLOUD: Config = {
  backend: {},
  backends: { cloud: { type: "cloud", token: "test-token" } },
  current_backend: "cloud",
};
const OWN_SERVER: Config = {
  backend: {},
  backends: { ours: { type: "selfhost", endpoint: "stigmer.example.com:443", api_key: "test-key" } },
  current_backend: "ours",
};

const server = { config: CLOUD, servesInvitations: true, token: "tok3n", sent: [] as InvitationInput[] };

vi.mock("../../backend.js", () => ({
  connectBackend: (): BackendClient =>
    ({
      stigmer: {
        platform: { getServerInfo: () => Promise.resolve({ singleOrg: false }) },
        invitation: {
          create: (input: InvitationInput) => {
            server.sent.push(input);
            return Promise.resolve(
              create(InvitationSchema, {
                kind: "Invitation",
                metadata: { id: "inv_made", name: input.name, org: input.org },
                spec: {
                  role: input.role,
                  maxRedemptions: input.maxRedemptions ?? 0,
                  expiresAt: timestampFromDate(new Date(input.expiresAt)),
                  label: input.label ?? "",
                },
                status: { token: server.token },
              }),
            );
          },
        },
      },
      config: server.config,
      isResourceAvailable: (kind: ApiResourceKind) =>
        Promise.resolve(kind === ApiResourceKind.invitation && server.servesInvitations),
    }) as unknown as BackendClient,
}));

let stdout: string;
let stderr: string;

async function invite(...args: string[]): Promise<void> {
  await buildProgram().exitOverride().parseAsync(["--org", "acme", "invite", ...args], { from: "user" });
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  vi.stubEnv("STIGMER_CONSOLE_URL", "");
  vi.stubEnv("STIGMER_SERVER_ADDRESS", "");
  server.config = CLOUD;
  server.servesInvitations = true;
  server.token = "tok3n";
  server.sent.length = 0;
  stdout = "";
  stderr = "";
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
    stdout += String(chunk);
    return true;
  });
  vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
    stderr += String(chunk);
    return true;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("stigmer invite", () => {
  it("prints the bare link on stdout, and who, until when and where to revoke it on stderr", async () => {
    await invite();
    expect(stdout).toBe("https://app.stigmer.ai/invite/tok3n\n");
    expect(stderr).toContain("Anyone with this link can join acme as a Viewer until 2027-01-22.");
    expect(stderr).toContain("https://app.stigmer.ai/settings/invitations");
  });

  it("asks for what the console's form starts with: Viewer, 30 days less a clock's drift, any number of people", async () => {
    await invite();
    expect(server.sent).toHaveLength(1);
    const [sent] = server.sent;
    expect(sent).toMatchObject({ org: "acme", role: IamRole.viewer, maxRedemptions: 0 });
    expect(sent!.name).toMatch(/^invite-\d+$/);
    expect(sent!.label).toBeUndefined();
    expect(new Date(sent!.expiresAt).getTime() - NOW.getTime()).toBe(30 * DAY_MS - 5 * 60 * 1000);
  });

  it("sends the role, expiry, count and label it is given, and says how many people can join", async () => {
    await invite("--role", "Member", "--expires-in", "7d", "--max-uses", "1", "--label", "Contractor");
    expect(server.sent[0]).toMatchObject({ role: IamRole.member, maxRedemptions: 1, label: "Contractor", name: "Contractor" });
    expect(new Date(server.sent[0]!.expiresAt).getTime() - NOW.getTime()).toBe(7 * DAY_MS);
    expect(stderr).toContain("One person can join acme with this link, as a Member, until 2026-12-30.");
    await invite("--max-uses", "3", "--role", "admin");
    expect(stderr).toContain("Up to 3 people can join acme with this link, as an Admin, until 2027-01-22.");
  });

  it("prints the invitation as the API returns it, plus url, with -o json", async () => {
    await invite("-o", "json", "--role", "member");
    const printed = JSON.parse(stdout) as Record<string, unknown>;
    expect(printed).toMatchObject({
      url: "https://app.stigmer.ai/invite/tok3n",
      kind: "Invitation",
      metadata: { id: "inv_made" },
      spec: { role: "member" },
      status: { token: server.token },
    });
    expect(stderr).toBe("");
  });

  it.each([
    [["--role", "boss"], /unknown role "boss"/],
    [["--expires-in", "31d"], /cannot exceed 30 days/],
    [["--expires-in", "soon"], /duration/],
    [["--max-uses", "0"], /--max-uses/],
    [["--max-uses", "two"], /--max-uses/],
    [["--max-uses", "2147483648"], /--max-uses/],
    [["--label", "x".repeat(201)], /200 characters/],
  ])("refuses %j before anything is sent", async (args, message) => {
    await expect(invite(...args)).rejects.toMatchObject({ exitCode: 2, message: expect.stringMatching(message) as string });
    expect(server.sent).toEqual([]);
  });

  it("says invitations are not an open-source server's, and sends nothing", async () => {
    server.config = OWN_SERVER;
    server.servesInvitations = false;
    await expect(invite()).rejects.toMatchObject({ exitCode: 2, message: INVITATIONS_NOT_SERVED });
    expect(server.sent).toEqual([]);
  });

  it("on a server at its own address, links there and says to set STIGMER_CONSOLE_URL if the console is elsewhere", async () => {
    server.config = OWN_SERVER;
    await invite("-o", "json");
    expect(JSON.parse(stdout)).toMatchObject({ url: "https://stigmer.example.com/invite/tok3n" });
    expect(stderr).toContain("STIGMER_CONSOLE_URL");
  });

  it("uses STIGMER_CONSOLE_URL when it is set, with one slash between", async () => {
    server.config = OWN_SERVER;
    vi.stubEnv("STIGMER_CONSOLE_URL", "https://console.example.com/");
    await invite();
    expect(stdout).toBe("https://console.example.com/invite/tok3n\n");
    expect(stderr).not.toContain("STIGMER_CONSOLE_URL");
  });

  it("links to Stigmer Cloud's console when STIGMER_SERVER_ADDRESS names Stigmer Cloud's API with nothing saved", async () => {
    server.config = { backend: {}, current_backend: "local" };
    vi.stubEnv("STIGMER_SERVER_ADDRESS", "api.stigmer.ai:443");
    await invite();
    expect(stdout).toBe("https://app.stigmer.ai/invite/tok3n\n");
  });

  it("makes no invitation when the console's address would be a wrong guess: a cloud entry's other endpoint, or an overridden server", async () => {
    server.config = { ...CLOUD, backends: { cloud: { type: "cloud", token: "test-token", endpoint: "api.other.example:443" } } };
    await expect(invite()).rejects.toMatchObject({ exitCode: 2, message: expect.stringContaining("STIGMER_CONSOLE_URL") as string });
    server.config = OWN_SERVER;
    vi.stubEnv("STIGMER_SERVER_ADDRESS", "127.0.0.1:7443");
    await expect(invite()).rejects.toMatchObject({ exitCode: 2, message: expect.stringContaining("STIGMER_CONSOLE_URL") as string });
    expect(server.sent).toEqual([]);
  });

  it("sends to the console for the link when the server's answer carries none", async () => {
    server.token = "";
    await expect(invite()).rejects.toMatchObject({
      message: "the server made the invitation but returned no link",
      hints: ["Copy it in the console: https://app.stigmer.ai/settings/invitations"],
    });
    expect(stdout).toBe("");
  });

  it("invites to the context's organization, and names it by its slug", async () => {
    server.config = { ...CLOUD, context: { org: "org_1", org_slug: "acme" } } as Config;
    vi.stubEnv("STIGMER_ORG", "");
    await buildProgram().exitOverride().parseAsync(["invite"], { from: "user" });
    expect(server.sent[0]?.org).toBe("org_1");
    expect(stderr).toContain("can join acme as a Viewer");
  });

  it("makes nothing when no organization is set", async () => {
    vi.stubEnv("STIGMER_ORG", "");
    await expect(buildProgram().exitOverride().parseAsync(["invite"], { from: "user" })).rejects.toThrow(/^organization not set/);
    expect(server.sent).toEqual([]);
  });
});
