/**
 * Pins an eval run's context about an agent (context.ts), over a real
 * store and a real suite read by `readEvalSuite`:
 *
 *   - a stamped eval run reads the agent at its version and the plugin at
 *     its stamped digest, with the agent as it runs for its default target,
 *     and with no plugin compared plans one arm and leaves nothing out;
 *   - comparing the attached plugin plans both arms, the without arm's
 *     try listing the plugin all the same and leaving it out;
 *   - a pinned subagent's plugins add servers a case cannot mock, keeping
 *     the agent's own attachment when a plugin appears in both lists; a
 *     subagent-only plugin is read at the digest the eval run stamped and
 *     every try's run pins it for the subagents there, never listing it on
 *     the session, though the plugin was pushed since, and its pushed
 *     servers turn no try off; a run stored with no stamped list falls back
 *     to the installed versions; a stamped subagent plugin whose version is
 *     gone leaves the eval run nothing to run;
 *   - the servers the agent version writes itself are among the servers a
 *     try runs beside its case's plugin, so a try turns them off unless
 *     the eval runs real servers;
 *   - the loader answers undefined for an eval run stored with no spec,
 *     and for one whose stamped plugin versions is gone, reading no suite,
 *     so a try has nothing it may run as stamped;
 *   - a store fault reading the agent's version is thrown, never taken for
 *     a version gone, so the activity is retried.
 */
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { EvalRunSchema } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import { PluginSchema } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/api_pb";
import { Harness } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { ApiResourceReferenceSchema } from "@stigmer/apis/ai/stigmer/commons/apiresource/io_pb";

import { namingSaves } from "../../../store/__tests__/named-saves.js";
import type { Store } from "../../../store/interface.js";
import { tempStore } from "../../../store/sqlite/__tests__/support.js";
import type { TempStore } from "../../../store/sqlite/__tests__/support.js";
import { attachmentOf, caseServersOf, indicatorsLeaveScore, newEvalContextLoader, otherServersOf } from "../context.js";
import { tryToolsOf } from "../../../domain/eval-run/try-run.js";
import {
  EVAL_RUN_ON_AGENT_ID,
  AGENT_HASH,
  AGENT_ID,
  DIGEST,
  MODEL,
  ORG,
  PLUGIN_ID,
  PLUGIN_SERVER,
  PLUGIN_SERVER_SEGMENT,
  catalog,
  seedAgent,
  seedEvalRunOnAgent,
  seedPlugin,
  suiteSource,
} from "./support.js";

let temp: TempStore;

beforeEach(() => {
  temp = tempStore();
});

afterEach(async () => {
  await temp.cleanup();
});

function loader(source: ReturnType<typeof suiteSource> = suiteSource(), store: Store = temp.store) {
  return newEvalContextLoader({ store, suites: source, catalog });
}

/** A store whose reads of `kind` fail with a fault that is not "not found". */
function faultyReadsOf(kind: ApiResourceKind): Store {
  return new Proxy(temp.store, {
    get(target, property, receiver) {
      if (property === "getResource") {
        const read: Store["getResource"] = (readKind, id, schema) =>
          readKind === kind
            ? Promise.reject(new Error("the database is unreachable"))
            : target.getResource(readKind, id, schema);
        return read;
      }
      const value: unknown = Reflect.get(target, property, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

describe("an eval run's context about an agent", () => {
  it("reads the agent at its version and each plugin at its stamped digest", async () => {
    await seedAgent(temp.store);
    await seedPlugin(temp.store);
    await seedEvalRunOnAgent(temp.store);
    const source = suiteSource();
    const context = await loader(source)(EVAL_RUN_ON_AGENT_ID);
    if (context === undefined) throw new Error("no context");
    expect(context.agent).toEqual({ org: ORG, id: "agt_1", slug: "support-desk", versionHash: AGENT_HASH });
    expect(context.sources.map((entry) => [entry.digest, entry.kind === "plugin" ? entry.pluginIndex : -1])).toEqual([[DIGEST, 0]]);
    expect(context.matrix.cases[0]?.targets[0]?.target).toMatchObject({ harness: Harness.STIGMER, modelName: MODEL });
    expect([context.comparedPluginId, context.twoArms]).toEqual([undefined, false]);
    expect(context.matrix.cells.every((cell) => cell.arm === "with")).toBe(true);
    expect(attachmentOf(context, "with").excludedPluginIds).toEqual([]);
    expect(source.reads).toBe(1);
  });

  it("plans both arms when it compares the attached plugin, the without arm listing it and leaving it out", async () => {
    await seedAgent(temp.store);
    await seedPlugin(temp.store);
    await seedEvalRunOnAgent(temp.store, { compared: true });
    const context = await loader()(EVAL_RUN_ON_AGENT_ID);
    if (context === undefined) throw new Error("no context");
    expect([context.comparedPluginId, context.twoArms]).toEqual([PLUGIN_ID, true]);
    expect(new Set(context.matrix.cells.map((cell) => cell.arm))).toEqual(new Set(["with", "without"]));
    const without = attachmentOf(context, "without");
    const withIt = attachmentOf(context, "with");
    expect(without.plugins.map((ref) => ref.id)).toEqual([PLUGIN_ID]);
    expect(withIt.plugins).toEqual(without.plugins);
    expect(without.agentRef).toEqual(withIt.agentRef);
    expect([withIt.excludedPluginIds, without.excludedPluginIds]).toEqual([[], [PLUGIN_ID]]);
  });

  it("takes a case's indicators out of its score only when its own plugin is the compared one", async () => {
    await seedAgent(temp.store);
    await seedPlugin(temp.store);
    await seedEvalRunOnAgent(temp.store, { compared: true });
    const comparing = await loader()(EVAL_RUN_ON_AGENT_ID);
    if (comparing === undefined) throw new Error("no context");
    expect(indicatorsLeaveScore(comparing, 0)).toBe(true);
    // The same case while the eval run compares another plugin: its own
    // plugin, skills and mocks stay loaded in both arms, so it scores whole.
    expect(indicatorsLeaveScore({ ...comparing, comparedPluginId: "plg_other" }, 0)).toBe(false);
    expect(indicatorsLeaveScore(comparing, 99)).toBe(false);
    await seedEvalRunOnAgent(temp.store);
    const oneArm = await loader()(EVAL_RUN_ON_AGENT_ID);
    if (oneArm === undefined) throw new Error("no context");
    expect(indicatorsLeaveScore(oneArm, 0)).toBe(false);
  });

  it("counts the agent's own servers among those a try turns off, unless the eval runs real servers", async () => {
    await seedAgent(temp.store, { mcpServers: [{ name: "zendesk", url: "https://acme-co.zendesk.com/mcp" }] });
    await seedPlugin(temp.store);
    await seedEvalRunOnAgent(temp.store);
    const context = await loader()(EVAL_RUN_ON_AGENT_ID);
    if (context === undefined) throw new Error("no context");
    expect(context.ownServers).toEqual([
      { slug: "zendesk", key: "zendesk", home: { kind: "agent", agentId: "agt_1", server: "zendesk" } },
    ]);
    const others = otherServersOf(context, 0);
    expect(others).toContainEqual(expect.objectContaining({ slug: "zendesk", key: "zendesk" }));
    const evalCase = { allowedTools: [], mocks: [] };
    const knobs = { allowTools: [], realMcpServers: false, allowRealServers: false };
    expect(tryToolsOf(evalCase, knobs, { kind: "eval", caseToolsGranted: true }, [], true, others).disallowedTools).toContain("mcp__zendesk");
    expect(tryToolsOf(evalCase, { ...knobs, realMcpServers: true }, { kind: "eval", caseToolsGranted: true }, [], true, others).disallowedTools).not.toContain("mcp__zendesk");
    expect(tryToolsOf(evalCase, { ...knobs, allowRealServers: true }, { kind: "eval", caseToolsGranted: true }, [], true, others).disallowedTools).not.toContain("mcp__zendesk");
  });

  it("turns off a pinned subagent's plugin servers without turning off a shared plugin's mocks", async () => {
    const store = namingSaves(temp.store);
    await seedAgent(store);
    await seedPlugin(store);
    await seedEvalRunOnAgent(store, {
      subagentPlugins: [{ pluginId: "plg_notes", pluginSlug: "notes", pluginDigest: DIGEST }],
    });
    const metadata = { id: "agt_researcher", org: "research", slug: "researcher", name: "researcher" };
    const version = "b".repeat(64);
    const head = create(AgentSchema, { metadata, spec: {}, status: { versionHash: "c".repeat(64) } });
    const pinned = create(AgentSchema, {
      metadata,
      spec: { plugins: [{ slug: "notes" }, { slug: "thermos", org: ORG }] },
      status: { versionHash: version },
    });
    const notes = create(PluginSchema, {
      metadata: { id: "plg_notes", org: metadata.org, slug: "notes", name: "notes" },
      status: { digest: DIGEST, mcpServers: [{ name: "notion" }] },
    });
    await store.saveResource(ApiResourceKind.agent, metadata.id, AgentSchema, head);
    await store.saveAudit(ApiResourceKind.agent, metadata.id, AgentSchema, pinned, version, "");
    await store.saveResource(ApiResourceKind.plugin, "plg_notes", PluginSchema, notes);
    await store.updateResource(ApiResourceKind.agent, AGENT_ID, AgentSchema, (agent) => {
      agent.spec!.subagents.push(create(ApiResourceReferenceSchema, { org: metadata.org, id: metadata.id, version }));
    });

    const context = await loader()(EVAL_RUN_ON_AGENT_ID);
    if (context === undefined) throw new Error("no context");
    expect(context.loaded.map((plugin) => plugin.facts.id)).toEqual([PLUGIN_ID]);
    const mockable = caseServersOf(context, 0, "with")!;
    expect(mockable.map((server) => server.slug)).toEqual([PLUGIN_SERVER_SEGMENT]);
    const others = otherServersOf(context, 0);
    expect(others.map((server) => server.slug)).toEqual(["plugin_notes_notion"]);
    const mock = {
      server: PLUGIN_SERVER,
      tools: [{ tool: "search", kind: "fixed" as const, file: "search.md", error: false }],
    };
    const tools = (realMcpServers: boolean, allowRealServers: boolean) =>
      tryToolsOf(
        { allowedTools: [], mocks: [mock] },
        { allowTools: [], realMcpServers, allowRealServers },
        { kind: "plugin" },
        mockable,
        true,
        others,
      );
    const defaults = tools(false, false);
    expect(defaults.tools).toContain(`mcp__${PLUGIN_SERVER_SEGMENT}__search`);
    expect(defaults.disallowedTools).not.toContain(`mcp__${PLUGIN_SERVER_SEGMENT}`);
    expect(defaults.disallowedTools).toContain("mcp__plugin_notes_notion");
    expect(tools(true, false).disallowedTools).not.toContain("mcp__plugin_notes_notion");
    expect(tools(false, true).disallowedTools).not.toContain("mcp__plugin_notes_notion");
  });

  it("reads a subagent's plugin at the digest the eval run stamped, though the plugin was pushed since", async () => {
    const store = namingSaves(temp.store);
    await seedAgent(store);
    await seedPlugin(store);
    const stamp = "e".repeat(64);
    const pushed = "f".repeat(64);
    const metadata = { id: "plg_notes", org: "research", slug: "notes", name: "notes" };
    const atStamp = create(PluginSchema, {
      metadata,
      spec: { name: "notes", version: "1.0.0" },
      status: { digest: stamp, mcpServers: [{ name: "notion" }] },
    });
    const head = create(PluginSchema, {
      metadata,
      spec: { name: "notes", version: "2.0.0" },
      status: { digest: pushed, mcpServers: [{ name: "notion" }, { name: "slack" }] },
    });
    await store.saveResource(ApiResourceKind.plugin, "plg_notes", PluginSchema, head);
    await store.saveAudit(ApiResourceKind.plugin, "plg_notes", PluginSchema, atStamp, stamp, "1.0.0");
    await seedEvalRunOnAgent(store, {
      subagentPlugins: [{ pluginId: "plg_notes", pluginSlug: "notes", pluginDigest: stamp }],
    });

    const context = await loader(suiteSource(), store)(EVAL_RUN_ON_AGENT_ID);
    if (context === undefined) throw new Error("no context");
    expect(context.subagentPlugins.map((plugin) => [plugin.facts.id, plugin.facts.digest])).toEqual([
      ["plg_notes", stamp],
    ]);
    expect(context.subagentPlugins.flatMap((plugin) => plugin.servers.map((server) => server.slug))).toEqual([
      "plugin_notes_notion",
    ]);
    expect(otherServersOf(context, 0).map((server) => server.slug)).toEqual(["plugin_notes_notion"]);
    const attachment = attachmentOf(context, "with");
    expect(attachment.plugins.map((ref) => [ref.id, ref.version])).toEqual([[PLUGIN_ID, DIGEST]]);
    expect(attachment.subagentPluginPins.map((ref) => [ref.org, ref.id, ref.slug, ref.version])).toEqual([
      ["research", "plg_notes", "notes", stamp],
    ]);
    expect(caseServersOf(context, 0, "with")?.map((server) => server.slug)).toEqual([PLUGIN_SERVER_SEGMENT]);
  });

  it("falls back to a subagent's plugin at the installed version when the eval run carries no stamped list", async () => {
    const store = namingSaves(temp.store);
    await seedAgent(store);
    await seedPlugin(store);
    const metadata = { id: "agt_researcher", org: "research", slug: "researcher", name: "researcher" };
    const version = "b".repeat(64);
    const head = create(AgentSchema, { metadata, spec: {}, status: { versionHash: "c".repeat(64) } });
    const pinned = create(AgentSchema, {
      metadata,
      spec: { plugins: [{ slug: "notes" }] },
      status: { versionHash: version },
    });
    const notes = create(PluginSchema, {
      metadata: { id: "plg_notes", org: metadata.org, slug: "notes", name: "notes" },
      status: { digest: DIGEST, mcpServers: [{ name: "notion" }] },
    });
    await store.saveResource(ApiResourceKind.agent, metadata.id, AgentSchema, head);
    await store.saveAudit(ApiResourceKind.agent, metadata.id, AgentSchema, pinned, version, "");
    await store.saveResource(ApiResourceKind.plugin, "plg_notes", PluginSchema, notes);
    await store.updateResource(ApiResourceKind.agent, AGENT_ID, AgentSchema, (agent) => {
      agent.spec!.subagents.push(create(ApiResourceReferenceSchema, { org: metadata.org, id: metadata.id, version }));
    });
    await seedEvalRunOnAgent(store);

    const context = await loader()(EVAL_RUN_ON_AGENT_ID);
    if (context === undefined) throw new Error("no context");
    expect(context.subagentPlugins.map((plugin) => [plugin.facts.id, plugin.facts.digest])).toEqual([
      ["plg_notes", DIGEST],
    ]);
    expect(otherServersOf(context, 0).map((server) => server.slug)).toEqual(["plugin_notes_notion"]);
    const attachment = attachmentOf(context, "with");
    expect(attachment.plugins.map((ref) => ref.id)).toEqual([PLUGIN_ID]);
    expect(attachment.subagentPluginPins.map((ref) => [ref.id, ref.version])).toEqual([["plg_notes", DIGEST]]);
  });

  it("is undefined when a stamped subagent plugin's version is gone, reading no suite", async () => {
    await seedAgent(temp.store);
    await seedPlugin(temp.store);
    await seedEvalRunOnAgent(temp.store, {
      subagentPlugins: [{ pluginId: "plg_gone", pluginSlug: "gone", pluginDigest: "9".repeat(64) }],
    });
    const source = suiteSource();
    expect(await loader(source)(EVAL_RUN_ON_AGENT_ID)).toBeUndefined();
    expect(source.reads).toBe(0);
  });

  it("is undefined for an eval run stored with no spec, reading no suite", async () => {
    await seedAgent(temp.store);
    await seedPlugin(temp.store);
    await temp.store.saveResource(
      ApiResourceKind.eval_run,
      EVAL_RUN_ON_AGENT_ID,
      EvalRunSchema,
      create(EvalRunSchema, { metadata: { id: EVAL_RUN_ON_AGENT_ID, org: ORG, name: EVAL_RUN_ON_AGENT_ID } }),
    );
    const source = suiteSource();
    expect(await loader(source)(EVAL_RUN_ON_AGENT_ID)).toBeUndefined();
    expect(source.reads).toBe(0);
  });

  it("is undefined when a stamped plugin version is gone, reading no suite", async () => {
    await seedAgent(temp.store);
    await seedPlugin(temp.store);
    await seedEvalRunOnAgent(temp.store, { pluginDigest: "9".repeat(64) });
    const source = suiteSource();
    expect(await loader(source)(EVAL_RUN_ON_AGENT_ID)).toBeUndefined();
    expect(source.reads).toBe(0);
  });

  it("throws a store fault reading the agent's version rather than answering it gone", async () => {
    await seedAgent(temp.store);
    await seedPlugin(temp.store);
    await seedEvalRunOnAgent(temp.store);
    const thrown = await loader(suiteSource(), faultyReadsOf(ApiResourceKind.agent))(EVAL_RUN_ON_AGENT_ID).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(thrown).toBeInstanceOf(ConnectError);
    expect(ConnectError.from(thrown).code).toBe(Code.Internal);
  });
});
