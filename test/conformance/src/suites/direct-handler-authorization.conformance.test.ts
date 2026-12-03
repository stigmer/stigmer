// Direct-handler authorization conformance.
//
// The config-annotated methods served by DIRECT handlers evaluate their
// annotations (docs/authorization-coverage.md carries the per-method
// dispositions). This suite pins the OUTSIDER contract on the
// multi-tenant edition — a second provisioned identity with no grants on
// the owner's resources:
//
//   - a write/read against an EXISTING foreign resource refuses
//     PERMISSION_DENIED with the method's byte-pinned annotation
//     error_msg (the copy doubles as the descriptor-mismatch guard), and
//     a denied write is side-effect free;
//   - an UNKNOWN id on the authorize-first family answers NOT_FOUND via
//     the authorizer's deny-path existence probe — the UNIFORM not-found
//     posture;
//   - the load-first family (updateSubject, a plugin's tools listing) keeps
//     its handler-owned NotFound copy for unknown ids, outsider or not — the
//     load fires before the check (#224).
//
// One arm below is enforced strictly so a regression turns the suite red
// (the per-method dispositions in docs/authorization-coverage.md):
//
//   - unknown ids on the authorize-first family answer the uniform NOT_FOUND,
//     never PERMISSION_DENIED (the load runs before the check).
//
// One contract holds on every target; nothing is selected per
// implementation (stigmer#1023).
//
// The arms run on the target's ENFORCING LANE (targets/target.ts): the
// cloud's primary, and on the managed local targets an open-source sibling
// in the OIDC posture, whose built-in Authorizer answers `authorizeDirect`
// the same way — so the outsider contract is one contract on the cloud and
// on both open-source store drivers. Where a target lends no lane the arms
// skip VISIBLY with its reason.
import { Code, ConnectError } from "@connectrpc/connect";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import type { ConformanceClients } from "../harness/clients";
import {
  createTarget,
  enforcingLaneOf,
  type EnforcingLane,
  type TargetProfile,
} from "../targets";
import { FixtureTracker } from "../harness/fixtures";
import { expectGrpcCode, grpcCodeOf } from "../contract/errors";
import { makeAgent, agentRefOf } from "../support/agents";
import { makeSlackChannel } from "../support/channels";
import { claudePlugin, oneServerPlugin, pushPlugin } from "../support/plugins";
import { makeSkillArtifact } from "../support/skills";
import { makeSession } from "../support/sessions";
import { makeSharedVault, vaultTarget } from "../support/vaults";
import { uniqueName } from "../support/naming";

let target: TargetProfile;
let enforcing: Awaited<ReturnType<typeof enforcingLaneOf>>;
// The lane's founder — the OWNER of every resource the outsider is refused.
let clients: ConformanceClients;
const fixtures = new FixtureTracker();

beforeAll(async () => {
  target = createTarget();
  await target.setup();
  enforcing = await enforcingLaneOf(target);
  clients = enforcing.lane?.clients ?? target.clients();
});

afterEach(async () => {
  await fixtures.cleanup();
});

afterAll(async () => {
  await target?.teardown();
});

function laneOrSkip(ctx: { skip: (note?: string) => never }): EnforcingLane {
  if (enforcing.lane === undefined) ctx.skip(enforcing.reason);
  return enforcing.lane;
}

describe("direct-handler authorization — outsider denials (on the enforcing lane)", () => {
  it("[rpc:SessionCommandController.updateSubject] session updateSubject refuses an outsider with the annotation copy; the subject survives", async (ctx) => {
    const lane = laneOrSkip(ctx);
    const { org } = await lane.provisionTenancy();
    const outsider = await lane.provisionIdentity();

    const agent = await clients.agentCommand.create(
      makeAgent({ org, name: uniqueName("authz-agent") }),
    );
    fixtures.defer(() =>
      clients.agentCommand.delete({ value: agent.metadata!.id }),
    );
    const session = await clients.sessionCommand.create(
      makeSession({
        org,
        name: uniqueName("authz-session"),
        agentRef: agentRefOf(agent),
        subject: "owner's subject",
      }),
    );
    fixtures.defer(() =>
      clients.sessionCommand.delete({ value: session.metadata!.id }),
    );

    const denied = await expectGrpcCode(
      () =>
        outsider.sessionCommand.updateSubject({
          id: session.metadata!.id,
          subject: "hijacked",
        }),
      Code.PermissionDenied,
      "outsider updateSubject on a foreign session",
    );
    expect(denied.rawMessage).toBe("unauthorized to update session subject");
    // The denied write left the row untouched.
    const after = await clients.sessionQuery.get({
      value: session.metadata!.id,
    });
    expect(after.spec?.subject).toBe("owner's subject");
  });

  it("[rpc:PluginCommandController.listTools] a plugin's tools listing refuses an outsider with its annotation copy before the engine is asked, and answers an unknown plugin NotFound", async (ctx) => {
    const lane = laneOrSkip(ctx);
    const { org } = await lane.provisionTenancy();
    const outsider = await lane.provisionIdentity();

    // A server whose header names its key is never probed at install, so
    // the push asks no network.
    const plugin = await pushPlugin(
      clients,
      fixtures,
      org,
      oneServerPlugin({
        name: uniqueName("authz-plugin"),
        server: {
          url: "https://mcp.vendor.test/mcp",
          headers: { Authorization: "Bearer ${VENDOR_TOKEN}" },
        },
      }),
    );
    const pluginId = plugin.metadata!.id;

    // Ordering pin: the listing loads the plugin and authorizes BEFORE it
    // checks the engine (domain/plugin/list-tools.ts), the
    // authorize-before-precondition order the run gate keeps, so an
    // outsider hears the denial on every target, a Temporal-less server
    // included, and learns nothing about the engine or the plugin's servers.
    for (const server of ["tools", "no-such-server"]) {
      const refused = await expectGrpcCode(
        () => outsider.pluginCommand.listTools({ pluginId, server, org }),
        Code.PermissionDenied,
        `outsider listTools of server '${server}' on a foreign plugin`,
      );
      expect(refused.rawMessage, "listTools annotation copy").toBe(
        "unauthorized to list plugin tools",
      );
    }

    // Load-first: an unknown plugin is the handler's NotFound, outsider or not.
    const missing = await expectGrpcCode(
      () =>
        outsider.pluginCommand.listTools({
          pluginId: "plg_direct_handler_missing",
          server: "tools",
          org,
        }),
      Code.NotFound,
      "outsider listTools on an unknown plugin",
    );
    expect(missing.rawMessage).toBe(
      "plugin not found: plg_direct_handler_missing",
    );
  });

  it("[rpc:AgentCommandController.listServerTools] an agent's server tools listing refuses an outsider with its annotation copy before the engine is asked, and answers an unknown agent NotFound", async (ctx) => {
    const lane = laneOrSkip(ctx);
    const { org } = await lane.provisionTenancy();
    const outsider = await lane.provisionIdentity();

    // A server whose header names its key is never probed at the save, so
    // the apply asks no network.
    const agent = await clients.agentCommand.apply(
      makeAgent({
        org,
        name: uniqueName("authz-agent-tools"),
        mcpServers: [
          {
            name: "tools",
            url: "https://mcp.vendor.test/mcp",
            headers: { Authorization: "Bearer ${VENDOR_TOKEN}" },
          },
        ],
      }),
    );
    fixtures.defer(() => clients.agentCommand.delete({ value: agent.metadata!.id }));
    const agentId = agent.metadata!.id;

    // Ordering pin: the listing loads the agent and authorizes BEFORE it
    // checks the engine or the server (domain/agent/list-server-tools.ts),
    // so an outsider hears the denial on every target and learns nothing
    // about the engine or the agent's servers.
    for (const server of ["tools", "no-such-server"]) {
      const refused = await expectGrpcCode(
        () => outsider.agentCommand.listServerTools({ agentId, server, org }),
        Code.PermissionDenied,
        `outsider listServerTools of server '${server}' on a foreign agent`,
      );
      expect(refused.rawMessage, "listServerTools annotation copy").toBe(
        "unauthorized to list agent server tools",
      );
    }

    // Load-first: an unknown agent is the handler's NotFound, outsider or not.
    const missing = await expectGrpcCode(
      () =>
        outsider.agentCommand.listServerTools({
          agentId: "agt_direct_handler_missing",
          server: "tools",
          org,
        }),
      Code.NotFound,
      "outsider listServerTools on an unknown agent",
    );
    expect(missing.rawMessage).toBe("agent not found: agt_direct_handler_missing");
  });

  it("[rpc:VaultCommandController.startSignIn] [rpc:VaultCommandController.createConnectLink] a sign-in and a Connect link refuse an outsider naming someone else's shared vault, before any login server is asked", async (ctx) => {
    const lane = laneOrSkip(ctx);
    const { org } = await lane.provisionTenancy();
    const outsider = await lane.provisionIdentity();
    const vault = await clients.vaultCommand.create(makeSharedVault({ org, name: uniqueName("authz-vault") }));
    fixtures.defer(() => clients.vaultCommand.delete({ resourceId: vault.metadata!.id }));
    const vaultId = vault.metadata!.id;
    // A Git host with no login app: were authorization to come second, the
    // answer would be the no-login refusal, not the denial.
    const address = "git.conformance.test";

    const signIn = await expectGrpcCode(
      () => outsider.vaultCommand.startSignIn({ vault: vaultTarget(org, vaultId), address }),
      Code.PermissionDenied,
      "outsider startSignIn into a foreign shared vault",
    );
    expect(signIn.rawMessage).toBe("unauthorized to save a sign-in in this vault");

    const link = await expectGrpcCode(
      () =>
        outsider.vaultCommand.createConnectLink({
          org,
          vaultId,
          address,
          returnUrl: "https://integrator.test/back",
        }),
      Code.PermissionDenied,
      "outsider createConnectLink on a foreign shared vault",
    );
    expect(link.rawMessage).toBe("unauthorized to make a Connect link for this vault");
  });

  it("[rpc:ChannelCommandController.initiateInstall] [rpc:ChannelCommandController.completeInstall] the channel install pair refuses an outsider with its annotation copy (the arm both editions declare)", async (ctx) => {
    const lane = laneOrSkip(ctx);
    const { org } = await lane.provisionTenancy();
    const outsider = await lane.provisionIdentity();

    const agent = await clients.agentCommand.create(
      makeAgent({ org, name: uniqueName("authz-channel-agent") }),
    );
    fixtures.defer(() =>
      clients.agentCommand.delete({ value: agent.metadata!.id }),
    );
    const channel = await clients.channelCommand.create(
      makeSlackChannel(
        org,
        uniqueName("authz-channel"),
        agent.metadata!.slug,
      ),
    );
    fixtures.defer(() =>
      clients.channelCommand.delete({ value: channel.metadata!.id }),
    );

    const initiateDenied = await expectGrpcCode(
      () =>
        outsider.channelCommand.initiateInstall({
          resourceId: channel.metadata!.id,
        }),
      Code.PermissionDenied,
      "outsider initiateInstall on a foreign channel",
    );
    expect(initiateDenied.rawMessage).toBe(
      "unauthorized to install channel",
    );
    const completeDenied = await expectGrpcCode(
      () =>
        outsider.channelCommand.completeInstall({
          resourceId: channel.metadata!.id,
          state: "outsider-state",
          code: "outsider-code",
        }),
      Code.PermissionDenied,
      "outsider completeInstall on a foreign channel",
    );
    expect(completeDenied.rawMessage).toBe(
      "unauthorized to install channel",
    );
  });

  it("[rpc:RunQueryController.getArtifactContent] [rpc:RunQueryController.getArtifactDownloadUrl] the authorize-first read lanes answer an outsider's unknown id with the uniform NOT_FOUND", async (ctx) => {
    const lane = laneOrSkip(ctx);
    const outsider = await lane.provisionIdentity();
    const missingAgentExecution = "run_01conformancemissing";
    const missingArtifactKey = `artifacts/${missingAgentExecution}/f.txt`;

    const lanes: ReadonlyArray<[string, () => Promise<unknown>]> = [
      [
        "agentExecution.getArtifactDownloadUrl",
        () =>
          outsider.agentExecutionQuery.getArtifactDownloadUrl({
            runId: missingAgentExecution,
            storageKey: missingArtifactKey,
          }),
      ],
      [
        "agentExecution.getArtifactContent",
        () =>
          outsider.agentExecutionQuery.getArtifactContent({
            runId: missingAgentExecution,
            storageKey: missingArtifactKey,
          }),
      ],
    ];

    // Observe every lane, THEN assert the whole table: a first-mismatch
    // abort would hide the lanes after it (the shape that once left most of
    // these lanes unobserved for a month).
    const observed: Record<string, string> = {};
    for (const [lane, op] of lanes) {
      observed[lane] =
        Code[await grpcCodeOf(op, `outsider ${lane} on an unknown execution`)];
    }
    expect(observed).toEqual(
      Object.fromEntries(lanes.map(([lane]) => [lane, "NotFound"])),
    );
  });

  it("[rpc:SkillQueryController.listFiles] [rpc:SkillQueryController.readFile] [rpc:PluginQueryController.listFiles] [rpc:PluginQueryController.readFile] the file reads refuse an outsider a foreign skill's or plugin's files with their annotation copy, and answer an unknown id with the uniform NOT_FOUND", async (ctx) => {
    const lane = laneOrSkip(ctx);
    const { org } = await lane.provisionTenancy();
    const outsider = await lane.provisionIdentity();

    const skill = await clients.skillCommand.push({ org, artifact: makeSkillArtifact({ name: uniqueName("authz-skill") }) });
    fixtures.defer(() => clients.skillCommand.delete({ value: skill.metadata!.id }));
    const plugin = await pushPlugin(clients, fixtures, org, claudePlugin({ name: uniqueName("authz-files") }));
    const skillId = skill.metadata!.id;
    const versionHash = skill.status!.versionHash;
    const pluginId = plugin.metadata!.id;
    const digest = plugin.status!.digest;

    const foreign: ReadonlyArray<[string, () => Promise<unknown>, string]> = [
      ["skill listFiles", () => outsider.skillQuery.listFiles({ skillId, versionHash }), "unauthorized to read skill files"],
      ["skill readFile", () => outsider.skillQuery.readFile({ skillId, versionHash, path: "SKILL.md" }), "unauthorized to read skill files"],
      ["plugin listFiles", () => outsider.pluginQuery.listFiles({ pluginId, digest }), "unauthorized to read plugin files"],
      ["plugin readFile", () => outsider.pluginQuery.readFile({ pluginId, digest, path: ".claude-plugin/plugin.json" }), "unauthorized to read plugin files"],
    ];
    const missing: ReadonlyArray<[string, () => Promise<unknown>]> = [
      ["skill listFiles", () => outsider.skillQuery.listFiles({ skillId: "skl_direct_handler_missing", versionHash: "" })],
      ["skill readFile", () => outsider.skillQuery.readFile({ skillId: "skl_direct_handler_missing", versionHash: "", path: "SKILL.md" })],
      ["plugin listFiles", () => outsider.pluginQuery.listFiles({ pluginId: "plg_direct_handler_missing", digest })],
      ["plugin readFile", () => outsider.pluginQuery.readFile({ pluginId: "plg_direct_handler_missing", digest, path: "x" })],
    ];

    // Observe every lane, THEN assert the whole table.
    const observed: Record<string, string> = {};
    for (const [name, op, copy] of foreign) {
      try {
        await op();
        observed[name] = "answered";
      } catch (error) {
        const refused = ConnectError.from(error);
        observed[name] = refused.code === Code.PermissionDenied && refused.rawMessage === copy ? "denied with its copy" : `${Code[refused.code]}: ${refused.rawMessage}`;
      }
    }
    for (const [name, op] of missing) {
      observed[`unknown ${name}`] = Code[await grpcCodeOf(op, `outsider ${name} on an unknown id`)];
    }
    expect(observed).toEqual({
      ...Object.fromEntries(foreign.map(([name]) => [name, "denied with its copy"])),
      ...Object.fromEntries(missing.map(([name]) => [`unknown ${name}`, "NotFound"])),
    });
  });
});
