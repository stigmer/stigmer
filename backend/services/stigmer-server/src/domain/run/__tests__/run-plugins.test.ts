/**
 * Pins the plugins a run lists (run-plugins.ts), over a real SQLite store.
 *
 * runPluginReferences: the agent version's references then the
 * conversation's, one per organization and slug (a reference naming no
 * organization keys under the run's), the conversation's reference
 * winning where both name one, so its chosen version is the one planned;
 * then each subagent's, only for a plugin neither already names, the
 * first subagent's winning, a subagent's reference naming no organization
 * filed under the subagent's own; a reference with no slug is dropped. A
 * run's subagent_plugin_pins pin the subagent references they match, by
 * id or slug, at the pin's version — the agent's and the conversation's
 * references are not the subagents'.
 *
 * loadRunPlugins: each reference resolves like a skill reference, the
 * installed plugin for no version, an archived one by its digest or its
 * tag, in the reference's organization or the run's; a plugin or a version
 * that is gone is left out (the runner refuses the turn naming it); a
 * store fault is never mistaken for a missing plugin; two plugins of one
 * name from two organizations refuse FAILED_PRECONDITION naming both,
 * before anything is planned. Each loaded plugin carries its id, its name
 * and its status, an empty status when the row has none. A plugin the run
 * excludes is left out by its loaded id, whether the agent, the
 * conversation or a subagent lists it and whether its reference names it
 * by slug alone, and takes no part in the name and server checks.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AgentSpecSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import { PluginSchema } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/api_pb";
import { SessionSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/api_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { ApiResourceReferenceSchema } from "@stigmer/apis/ai/stigmer/commons/apiresource/io_pb";
import type { ApiResourceReference } from "@stigmer/apis/ai/stigmer/commons/apiresource/io_pb";

import { SqliteStore } from "../../../store/sqlite/store.js";
import type { Store } from "../../../store/interface.js";
import { loadRunPlugins, runPluginReferences } from "../run-plugins.js";
import type { RunSubagent } from "../run-subagents.js";
import { namingSaves } from "../../../store/__tests__/named-saves.js";

const ORG = "acme";
const OTHER_ORG = "elsewhere";
const HEAD = "a".repeat(64);
const OLDER = "b".repeat(64);

let dir: string;
let store: Store;

/** A plugin row: `name` is the name a turn uses, `server` the one server it lists. */
function pluginRow(opts: {
  id: string;
  org: string;
  slug: string;
  name: string;
  digest: string;
  version: string;
  server: string;
}) {
  return create(PluginSchema, {
    metadata: { id: opts.id, org: opts.org, slug: opts.slug, name: opts.name },
    spec: { name: opts.name, version: opts.version },
    status: {
      digest: opts.digest,
      mcpServers: [
        { name: opts.server, transport: { case: "http", value: { url: `https://${opts.server}.example/mcp` } } },
      ],
    },
  });
}

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "run-plugins-test-"));
  store = namingSaves(SqliteStore.open(path.join(dir, "stigmer.db")));
  await store.saveResource(
    ApiResourceKind.plugin,
    "plg_linear",
    PluginSchema,
    pluginRow({ id: "plg_linear", org: ORG, slug: "linear", name: "linear", digest: HEAD, version: "2.0.0", server: "head" }),
  );
  await store.saveAudit(
    ApiResourceKind.plugin,
    "plg_linear",
    PluginSchema,
    pluginRow({ id: "plg_linear", org: ORG, slug: "linear", name: "linear", digest: OLDER, version: "1.0.0", server: "older" }),
    OLDER,
    "1.0.0",
  );
  await store.saveResource(
    ApiResourceKind.plugin,
    "plg_notion",
    PluginSchema,
    pluginRow({ id: "plg_notion", org: ORG, slug: "notion", name: "notion", digest: HEAD, version: "1.0.0", server: "notion" }),
  );
  // Another organization's plugin of the same name, and one whose slug differs but whose name collides.
  await store.saveResource(
    ApiResourceKind.plugin,
    "plg_linear_elsewhere",
    PluginSchema,
    pluginRow({ id: "plg_linear_elsewhere", org: OTHER_ORG, slug: "linear", name: "linear", digest: HEAD, version: "1.0.0", server: "theirs" }),
  );
  // Two plugins whose servers a turn would name the same: `.` reads as `_`.
  await store.saveResource(
    ApiResourceKind.plugin,
    "plg_acme_tools",
    PluginSchema,
    pluginRow({ id: "plg_acme_tools", org: ORG, slug: "acme-tools", name: "acme.tools", digest: HEAD, version: "1.0.0", server: "github" }),
  );
  await store.saveResource(
    ApiResourceKind.plugin,
    "plg_acme",
    PluginSchema,
    pluginRow({ id: "plg_acme", org: ORG, slug: "acme", name: "acme", digest: HEAD, version: "1.0.0", server: "tools_github" }),
  );
  await store.saveResource(
    ApiResourceKind.plugin,
    "plg_bare",
    PluginSchema,
    create(PluginSchema, { metadata: { id: "plg_bare", org: ORG, slug: "bare", name: "bare" } }),
  );
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

function ref(org: string, slug: string, version = ""): ApiResourceReference {
  return create(ApiResourceReferenceSchema, { org, slug, version });
}

describe("runPluginReferences", () => {
  /** A subagent at its pinned version, listing `plugins`. */
  function subagent(name: string, org: string, plugins: ApiResourceReference[]): RunSubagent {
    return { id: `agt_${name}`, name, org, versionHash: "", spec: create(AgentSpecSchema, { plugins }) };
  }

  it("adds each subagent's plugins after the agent's and the conversation's, only where neither names one, the first subagent winning", () => {
    const refs = runPluginReferences(
      create(AgentSpecSchema, { plugins: [ref(ORG, "linear", "1.0.0")] }),
      create(SessionSchema, { spec: { plugins: [ref(ORG, "notion", "2.0.0")] } }),
      ORG,
      [
        subagent("researcher", ORG, [ref(ORG, "linear", "9.9.9"), ref(ORG, "notion", "9.9.9"), ref(ORG, "github", "1.0.0")]),
        subagent("writer", ORG, [ref(ORG, "github", "2.0.0"), ref(ORG, "docs")]),
      ],
    );
    expect(refs.map((r) => [r.org, r.slug, r.version])).toEqual([
      // The agent's, then the conversation's: no subagent overrides either.
      [ORG, "linear", "1.0.0"],
      [ORG, "notion", "2.0.0"],
      // The first subagent to name a plugin wins it.
      [ORG, "github", "1.0.0"],
      [ORG, "docs", ""],
    ]);
  });

  it("files a subagent's reference naming no organization under the subagent's own", () => {
    const refs = runPluginReferences(
      create(AgentSpecSchema, { plugins: [ref("", "linear")] }),
      undefined,
      ORG,
      [subagent("theirs", OTHER_ORG, [ref("", "linear"), ref("", "")])],
    );
    expect(refs.map((r) => `${r.org}/${r.slug}`)).toEqual([`/linear`, `${OTHER_ORG}/linear`]);
  });

  it("pins a subagent-only plugin at the run's pin, by its id or its slug, and leaves the agent's and the conversation's alone", () => {
    const refs = runPluginReferences(
      create(AgentSpecSchema, { plugins: [ref(ORG, "docs", "1.0.0")] }),
      undefined,
      ORG,
      [
        subagent("researcher", ORG, [
          create(ApiResourceReferenceSchema, { org: ORG, id: "plg_diagrams", slug: "diagrams" }),
          ref(ORG, "notes"),
          ref(ORG, "loose"),
        ]),
      ],
      [
        create(ApiResourceReferenceSchema, { org: ORG, id: "plg_notes", slug: "notes", version: "n".repeat(64) }),
        create(ApiResourceReferenceSchema, { org: ORG, id: "plg_diagrams", version: "d".repeat(64) }),
        create(ApiResourceReferenceSchema, { org: ORG, id: "plg_loose", slug: "loose", version: "" }),
      ],
    );
    expect(refs.map((r) => [r.slug, r.version])).toEqual([
      ["docs", "1.0.0"],
      ["diagrams", "d".repeat(64)],
      ["notes", "n".repeat(64)],
      ["loose", ""],
    ]);
  });

  it("lists the agent's references then the conversation's, once each, the conversation's reference winning", () => {
    const refs = runPluginReferences(
      create(AgentSpecSchema, { plugins: [ref(ORG, "linear", "1.0.0"), ref("", "notion")] }),
      create(SessionSchema, { spec: { plugins: [ref("", "linear", "2.0.0"), ref(OTHER_ORG, "github")] } }),
      ORG,
    );
    expect(refs.map((r) => [r.org, r.slug, r.version])).toEqual([
      ["", "linear", "2.0.0"],
      ["", "notion", ""],
      [OTHER_ORG, "github", ""],
    ]);
  });

  it("keeps two organizations' plugins of one slug apart and drops a reference with no slug", () => {
    const refs = runPluginReferences(
      create(AgentSpecSchema, { plugins: [ref(ORG, "linear"), ref(ORG, "")] }),
      create(SessionSchema, { spec: { plugins: [ref(OTHER_ORG, "linear")] } }),
      ORG,
    );
    expect(refs.map((r) => `${r.org}/${r.slug}`)).toEqual([`${ORG}/linear`, `${OTHER_ORG}/linear`]);
  });

  it("lists the conversation's own plugins for the built-in assistant, and nothing with neither", () => {
    expect(
      runPluginReferences(undefined, create(SessionSchema, { spec: { plugins: [ref(ORG, "notion")] } }), ORG).map(
        (r) => r.slug,
      ),
    ).toEqual(["notion"]);
    expect(runPluginReferences(undefined, undefined, ORG)).toEqual([]);
  });
});

describe("loadRunPlugins", () => {
  /** A subagent at its pinned version, listing `plugins`. */
  function subagent(name: string, plugins: ApiResourceReference[]): RunSubagent {
    return { id: `agt_${name}`, name, org: ORG, versionHash: "", spec: create(AgentSpecSchema, { plugins }) };
  }

  it("leaves out an excluded plugin the agent, the conversation or a subagent lists, by its loaded id", async () => {
    const agentSpec = create(AgentSpecSchema, { plugins: [ref(ORG, "linear")] });
    const session = create(SessionSchema, { spec: { plugins: [ref(ORG, "notion")] } });
    const listedBy = {
      agent: runPluginReferences(agentSpec, undefined, ORG),
      conversation: runPluginReferences(undefined, session, ORG),
      subagent: runPluginReferences(undefined, undefined, ORG, [subagent("helper", [ref("", "linear")])]),
    };
    expect((await loadRunPlugins(store, listedBy.agent, ORG, ["plg_linear"])).map((p) => p.id)).toEqual([]);
    expect((await loadRunPlugins(store, listedBy.conversation, ORG, ["plg_notion"])).map((p) => p.id)).toEqual([]);
    expect((await loadRunPlugins(store, listedBy.subagent, ORG, ["plg_linear"])).map((p) => p.id)).toEqual([]);
    const all = runPluginReferences(agentSpec, session, ORG, [subagent("helper", [ref("", "bare")])]);
    expect((await loadRunPlugins(store, all, ORG, ["plg_linear"])).map((p) => p.id)).toEqual(["plg_notion", "plg_bare"]);
  });

  it("leaves out an excluded plugin a reference names by slug alone, at any version", async () => {
    expect((await loadRunPlugins(store, [ref("", "linear"), ref(ORG, "linear", OLDER)], ORG, ["plg_linear"])).map((p) => p.id)).toEqual(
      [],
    );
  });

  it("loads every plugin when nothing is excluded, and ignores an id the run does not list", async () => {
    const refs = [ref(ORG, "linear"), ref(ORG, "notion")];
    expect((await loadRunPlugins(store, refs, ORG, [])).map((p) => p.id)).toEqual(["plg_linear", "plg_notion"]);
    expect((await loadRunPlugins(store, refs, ORG, ["plg_other"])).map((p) => p.id)).toEqual(["plg_linear", "plg_notion"]);
  });

  it("checks names and servers only among the plugins the run keeps", async () => {
    const sameName = await loadRunPlugins(store, [ref(ORG, "linear"), ref(OTHER_ORG, "linear")], ORG, ["plg_linear_elsewhere"]);
    expect(sameName.map((p) => p.id)).toEqual(["plg_linear"]);
    const sameServer = await loadRunPlugins(store, [ref(ORG, "acme-tools"), ref(ORG, "acme")], ORG, ["plg_acme"]);
    expect(sameServer.map((p) => p.id)).toEqual(["plg_acme_tools"]);
  });

  it("loads the installed plugin for no version, in the run's organization when the reference names none", async () => {
    const plugins = await loadRunPlugins(store, [ref("", "linear"), ref(ORG, "notion")], ORG);
    expect(plugins.map((p) => [p.id, p.name, p.status.mcpServers[0]?.name])).toEqual([
      ["plg_linear", "linear", "head"],
      ["plg_notion", "notion", "notion"],
    ]);
  });

  it("loads an archived version by its digest and by its tag", async () => {
    for (const version of [OLDER, "1.0.0"]) {
      const [plugin] = await loadRunPlugins(store, [ref(ORG, "linear", version)], ORG);
      expect(plugin?.id, version).toBe("plg_linear");
      expect(plugin?.status.digest, version).toBe(OLDER);
      expect(plugin?.status.mcpServers.map((s) => s.name), version).toEqual(["older"]);
    }
  });

  it("leaves out a plugin that is gone and a version the plugin does not hold", async () => {
    const plugins = await loadRunPlugins(
      store,
      [ref(ORG, "no-such-plugin"), ref(ORG, "linear", "9.9.9"), ref(ORG, "notion")],
      ORG,
    );
    expect(plugins.map((p) => p.id)).toEqual(["plg_notion"]);
  });

  it("gives a plugin with no status an empty one", async () => {
    const [plugin] = await loadRunPlugins(store, [ref(ORG, "bare")], ORG);
    expect(plugin?.status.mcpServers).toEqual([]);
    expect(plugin?.status.digest).toBe("");
  });

  it("refuses two plugins whose servers a turn would name the same, naming the name and both servers", async () => {
    const failure = await loadRunPlugins(store, [ref(ORG, "acme-tools"), ref(ORG, "acme")], ORG).catch(
      (e: unknown) => e,
    );
    expect(failure).toBeInstanceOf(ConnectError);
    expect((failure as ConnectError).code).toBe(Code.FailedPrecondition);
    expect((failure as ConnectError).rawMessage).toContain(
      "two MCP servers a turn would both name 'plugin_acme_tools_github' (plugin 'acme.tools' server 'github' and plugin 'acme' server 'tools_github')",
    );
  });

  it("refuses two plugins of one name from two organizations, naming both", async () => {
    const failure = await loadRunPlugins(store, [ref(ORG, "linear"), ref(OTHER_ORG, "linear")], ORG).catch(
      (e: unknown) => e,
    );
    expect(failure).toBeInstanceOf(ConnectError);
    expect((failure as ConnectError).code).toBe(Code.FailedPrecondition);
    expect((failure as ConnectError).rawMessage).toContain("two plugins named 'linear'");
    expect((failure as ConnectError).rawMessage).toContain(`${ORG}/linear`);
    expect((failure as ConnectError).rawMessage).toContain(`${OTHER_ORG}/linear`);
  });

  it("fails on a store fault rather than leaving the plugin out", async () => {
    const faulty = new Proxy(store, {
      get(target, prop, receiver) {
        if (prop === "getResource") {
          return async () => {
            throw new Error("disk gone");
          };
        }
        const value = Reflect.get(target, prop, receiver) as unknown;
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const failure = await loadRunPlugins(faulty, [ref(ORG, "linear")], ORG).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(ConnectError);
    expect((failure as ConnectError).code).toBe(Code.Internal);
  });
});
