import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { describe, expect, it } from "vitest";
import { APPLY_HANDLERS } from "../../resources/apply/handlers.js";
import { DELETE_HANDLERS } from "../../resources/delete.js";
import { DOWNLOAD_HANDLERS } from "../../resources/download.js";
import { GET_BINDINGS } from "../../resources/get-bindings.js";
import { isRunAlias } from "../../resources/runs.js";
import { LIST_HANDLERS } from "../../resources/list.js";
import { VALIDATE_SCHEMAS } from "../../resources/validate.js";
import { normalizeAlias } from "../aliases.js";
import { defaultRegistry } from "../registry.js";
import { Verb } from "../verbs.js";

const registry = defaultRegistry();

describe("registry — alias resolution", () => {
  it.each([
    ["agent", ApiResourceKind.agent],
    ["agents", ApiResourceKind.agent],
    ["agt", ApiResourceKind.agent],
    ["org", ApiResourceKind.organization],
    ["oapp", ApiResourceKind.oauth_app],
    // The canonical proto enum name and its kebab/plural companions
    // (stigmer/stigmer#470) plus the historical split-derived spellings,
    // which must keep working.
    ["oauth_app", ApiResourceKind.oauth_app],
    ["oauth-app", ApiResourceKind.oauth_app],
    ["oauth_apps", ApiResourceKind.oauth_app],
    ["o_auth_app", ApiResourceKind.oauth_app],
    ["o-auth-app", ApiResourceKind.oauth_app],
    ["channel", ApiResourceKind.channel],
    ["Channel", ApiResourceKind.channel],
    ["channels", ApiResourceKind.channel],
    ["chn", ApiResourceKind.channel],
    ["channelapp", ApiResourceKind.channel_app],
    ["channel-app", ApiResourceKind.channel_app],
    ["channel_app", ApiResourceKind.channel_app],
    ["chapp", ApiResourceKind.channel_app],
    ["file", ApiResourceKind.file],
    ["files", ApiResourceKind.file],
    ["File", ApiResourceKind.file],
  ])("resolves %s -> kind", (alias, kind) => {
    expect(registry.getByAlias(alias)?.kind).toBe(kind);
  });

  it("channel_app does not steal the channel alias (multi-word first-word guard)", () => {
    expect(registry.getByAlias("channel")?.kind).toBe(ApiResourceKind.channel);
  });

  it("resolution is case-insensitive", () => {
    expect(registry.getByAlias("CHANNEL-APP")?.kind).toBe(
      ApiResourceKind.channel_app,
    );
    expect(registry.getByAlias("CHANNELS")?.kind).toBe(ApiResourceKind.channel);
  });

  // The share and the Slack/WhatsApp connection merged into one kind; their
  // old spellings name no type now, so a script using one hears it at once
  // instead of reaching a kind it did not mean.
  it("resolves no spelling of the merged share and agent-channel kinds", () => {
    for (const alias of ["agentshare", "agent-share", "agentchannel", "agent_channel", "AgentChannel", "agentchannels"]) {
      expect(registry.getByAlias(alias), alias).toBeUndefined();
    }
  });

  it("returns undefined for an unknown alias", () => {
    expect(registry.getByAlias("nope")).toBeUndefined();
  });

  // An MCP server lives in a plugin or in an agent's own `mcp_servers`, never
  // as a kind of its own, so none of these spellings resolves to a kind.
  it("resolves no spelling of an MCP server kind", () => {
    for (const alias of ["mcp", "mcp-server", "mcp_server", "McpServer", "mcpservers"]) {
      expect(registry.getByAlias(alias), alias).toBeUndefined();
    }
  });

  // The run kind is served by the pre-gate `list runs` route and its
  // dedicated controller; registering it would put a row in `list types`
  // that the pre-gate route then shadows — the stigmer/stigmer#469 class
  // (see the alias-shadowing suite below).
  it("does not register the run kind as an addressable type", () => {
    expect(registry.getByKind(ApiResourceKind.run)).toBeUndefined();
  });
});

describe("registry — YAML kind resolution", () => {
  it("resolves the exact YAML kind", () => {
    expect(registry.getByYamlKind("Channel")?.kind).toBe(
      ApiResourceKind.channel,
    );
    expect(registry.getByYamlKind("AgentChannel")).toBeUndefined();
    expect(registry.getByYamlKind("AgentShare")).toBeUndefined();
    expect(registry.getByYamlKind("Routine")?.kind).toBe(ApiResourceKind.routine);
    expect(registry.getByYamlKind("Schedule")).toBeUndefined();
    expect(registry.getByYamlKind("Agent")?.kind).toBe(
      ApiResourceKind.agent,
    );
  });
});

describe("registry — verb support matrix", () => {
  it("agent supports read + run + search verbs", () => {
    for (const v of [
      Verb.Apply,
      Verb.Validate,
      Verb.Get,
      Verb.List,
      Verb.Delete,
      Verb.Run,
      Verb.Search,
    ]) {
      expect(registry.supportsVerb(ApiResourceKind.agent, v)).toBe(true);
    }
    expect(registry.supportsVerb(ApiResourceKind.agent, Verb.Push)).toBe(false);
  });

  it("skill supports push but not apply", () => {
    expect(registry.supportsVerb(ApiResourceKind.skill, Verb.Push)).toBe(true);
    expect(registry.supportsVerb(ApiResourceKind.skill, Verb.Apply)).toBe(
      false,
    );
  });


  it("channel supports the full declarative verb set", () => {
    for (const v of [Verb.Apply, Verb.Get, Verb.List, Verb.Delete]) {
      expect(registry.supportsVerb(ApiResourceKind.channel, v)).toBe(
        true,
      );
    }
    // A Slack or WhatsApp install flow is console-driven and cloud-only —
    // never a CLI verb.
    expect(registry.supportsVerb(ApiResourceKind.channel, Verb.Run)).toBe(
      false,
    );
    expect(
      registry.supportsVerb(ApiResourceKind.channel, Verb.Search),
    ).toBe(false);
  });

  it("routine supports the full declarative verb set", () => {
    for (const v of [Verb.Apply, Verb.Get, Verb.List, Verb.Delete]) {
      expect(registry.supportsVerb(ApiResourceKind.routine, v)).toBe(true);
    }
    // Firing rides `stigmer routine fire`, never the generic run verb.
    expect(registry.supportsVerb(ApiResourceKind.routine, Verb.Run)).toBe(
      false,
    );
  });

  it("file promises get, list, delete and download; never apply (its bytes never change)", () => {
    for (const v of [Verb.Get, Verb.List, Verb.Delete, Verb.Download]) {
      expect(registry.supportsVerb(ApiResourceKind.file, v)).toBe(true);
    }
    for (const v of [Verb.Apply, Verb.Validate, Verb.Push]) {
      expect(registry.supportsVerb(ApiResourceKind.file, v)).toBe(false);
    }
  });

  it("session promises apply, get (by id, stigmer/stigmer#2502), list and download (its turns' outputs); delete stays narrowed (stigmer/stigmer#354, #469)", () => {
    for (const v of [Verb.Apply, Verb.Get, Verb.List, Verb.Download]) {
      expect(registry.supportsVerb(ApiResourceKind.session, v)).toBe(true);
    }
    expect(registry.supportsVerb(ApiResourceKind.session, Verb.Delete)).toBe(false);
  });

  it("typesForVerb(get) includes the core read kinds", () => {
    const kinds = new Set(registry.typesForVerb(Verb.Get).map((t) => t.kind));
    expect(kinds).toContain(ApiResourceKind.agent);
    expect(kinds).toContain(ApiResourceKind.skill);
    expect(kinds).toContain(ApiResourceKind.plugin);
  });
});

describe("registry — completeness", () => {
  it("registers every CLI-relevant kind with metadata", () => {
    for (const info of registry.all()) {
      expect(info.name).not.toBe("");
      expect(info.singular).toBe(info.name.toLowerCase());
      expect(info.aliases.length).toBeGreaterThan(0);
    }
  });

  // The canonical proto enum name is the spelling a proto-literate user is most
  // likely to type; it must resolve for EVERY kind by construction, not by
  // accident of PascalCase spelling. OAuthApp was the counterexample
  // (stigmer/stigmer#470): its split-derived aliases (o_auth_app) diverged from
  // the proto name (oauth_app), so only it failed.
  it("resolves every registered kind's canonical proto enum name (snake and kebab)", () => {
    for (const info of registry.all()) {
      const protoName = ApiResourceKind[info.kind];
      expect(
        registry.getByAlias(protoName)?.kind,
        `canonical proto name '${protoName}' must resolve to its own kind`,
      ).toBe(info.kind);
      const kebab = protoName.replaceAll("_", "-");
      expect(
        registry.getByAlias(kebab)?.kind,
        `kebab form '${kebab}' of the canonical proto name must resolve to its own kind`,
      ).toBe(info.kind);
    }
  });

  // buildRegistry's byAlias.set is last-wins: a collision between two kinds'
  // alias sets would silently shadow the earlier kind. The one collision found
  // by hand (a multi-word "Agent ..." name nearly stealing "agent") is prevented inside
  // generateAliases; this pin makes the whole class a red test instead of a
  // hand-check as future kinds (and their derived forms) are added.
  it("no two kinds share an alias (silent last-wins shadowing guard)", () => {
    const claimedBy = new Map<string, string>();
    for (const info of registry.all()) {
      for (const alias of info.aliases) {
        const key = normalizeAlias(alias);
        const owner = claimedBy.get(key);
        expect(
          owner === undefined || owner === info.name,
          `alias '${key}' is claimed by both ${owner} and ${info.name} — the later registration silently wins`,
        ).toBe(true);
        claimedBy.set(key, info.name);
      }
    }
  });
});

// The verb matrix is a PROMISE (`list types` prints it; the command layer
// gates on it), but each verb actually runs through its own dispatch
// registry. A pair present in the matrix but absent from its registry fails
// at the point of use with "not implemented" — the stigmer/stigmer#353 bug
// class. This suite holds the two to strict bidirectional equality so the
// drift is a red test instead of a runtime surprise. Verbs deliberately
// withheld are narrowed out of the matrix (recorded in stigmer/stigmer#354),
// never exempted here — an exemption category would legitimize exactly the
// state this suite exists to reject.
describe("registry — verb/dispatch conformance", () => {
  // Special cases are kind/verb pairs that genuinely work through bespoke
  // code instead of a registry entry; each names its dispatch site.
  const DISPATCH: ReadonlyArray<{
    label: string;
    verb: Verb;
    wired: ReadonlySet<ApiResourceKind>;
    specialCases: ReadonlyMap<ApiResourceKind, string>;
  }> = [
    {
      label: "apply",
      verb: Verb.Apply,
      wired: new Set(APPLY_HANDLERS.keys()),
      specialCases: new Map(),
    },
    {
      label: "get",
      verb: Verb.Get,
      wired: new Set(GET_BINDINGS.keys()),
      specialCases: new Map([
        [
          ApiResourceKind.organization,
          "fetchOrganization in resources/get.ts (not org-scoped; a slug resolves via listMine)",
        ],
        [
          ApiResourceKind.eval,
          "runGetEval in commands/get.ts (an agent's evals, named by --agent and read with getByAgent)",
        ],
      ]),
    },
    {
      label: "list",
      verb: Verb.List,
      wired: new Set(LIST_HANDLERS.keys()),
      specialCases: new Map(),
    },
    {
      label: "validate",
      verb: Verb.Validate,
      wired: new Set(VALIDATE_SCHEMAS.keys()),
      specialCases: new Map(),
    },
    {
      // Runs download through the pre-gate alias, outside the registry,
      // like their list and get.
      label: "download",
      verb: Verb.Download,
      wired: new Set(DOWNLOAD_HANDLERS.keys()),
      specialCases: new Map(),
    },
    {
      label: "delete",
      verb: Verb.Delete,
      wired: new Set(DELETE_HANDLERS.keys()),
      specialCases: new Map([
        [
          ApiResourceKind.organization,
          "planOrganizationDelete in resources/delete.ts (not org-scoped; resolved via memberships)",
        ],
      ]),
    },
  ];

  it.each(DISPATCH)(
    "every kind promising '$label' has a dispatch entry",
    ({ verb, wired, specialCases }) => {
      for (const info of registry.all()) {
        if (!info.supportedVerbs.has(verb)) continue;
        if (specialCases.has(info.kind)) continue;
        expect(
          wired.has(info.kind),
          `${info.name} promises '${verb}' in the verb matrix but has no dispatch entry — ` +
            "wire it or narrow the matrix (stigmer/stigmer#353, #354)",
        ).toBe(true);
      }
    },
  );

  it.each(DISPATCH)(
    "every '$label' dispatch entry is promised in the matrix",
    ({ verb, wired }) => {
      for (const kind of wired) {
        expect(
          registry.supportsVerb(kind, verb),
          `${ApiResourceKind[kind]} is wired for '${verb}' but the verb matrix does not promise it — ` +
            "dead dispatch the command-layer gate blocks",
        ).toBe(true);
      }
    },
  );

  it("special cases do not shadow a real dispatch entry", () => {
    for (const { label, wired, specialCases } of DISPATCH) {
      for (const kind of specialCases.keys()) {
        expect(
          wired.has(kind),
          `${ApiResourceKind[kind]} '${label}' is documented as a special case yet also has a registry entry — drop one`,
        ).toBe(false);
      }
    }
  });

  it("every kind supporting 'apply' also supports 'validate'", () => {
    for (const info of registry.all()) {
      if (!info.supportedVerbs.has(Verb.Apply)) continue;
      expect(
        info.supportedVerbs.has(Verb.Validate),
        `${info.name} supports 'apply' but does not support 'validate' — keep offline validation in lockstep with apply`,
      ).toBe(true);
    }
  });
});

// `stigmer list` resolves a handful of aliases BEFORE consulting the
// registry (commands/list.ts): `types` (a command word, not a kind) and the
// run family. A pre-gate alias that intercepts a REGISTERED kind hides
// that kind's registry dispatch behind bespoke behavior the verb matrix
// cannot describe — sessions shipped working-but-unadvertised for two months
// exactly this way (stigmer/stigmer#469). Every pre-gate predicate must be
// listed here; the pin holds each one away from every registered kind's
// alias set, so a future bypass for an addressable kind is a red test, not
// a silently lying `list types` row.
describe("registry — pre-gate list aliases cannot shadow registered kinds", () => {
  const PRE_GATE_PREDICATES: ReadonlyArray<{
    name: string;
    matches: (type: string) => boolean;
  }> = [
    {
      name: "runs (resources/runs.ts isRunAlias)",
      matches: isRunAlias,
    },
  ];

  it("no registered kind's alias is intercepted by a pre-gate predicate", () => {
    for (const { name, matches } of PRE_GATE_PREDICATES) {
      for (const info of registry.all()) {
        for (const alias of info.aliases) {
          expect(
            matches(alias),
            `registry alias '${alias}' (${info.name}) is intercepted by the pre-gate route ${name} — ` +
              "it shadows the kind's registry dispatch (the stigmer/stigmer#469 works-but-unadvertised class)",
          ).toBe(false);
        }
      }
    }
  });
});
