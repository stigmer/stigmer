// The Library's detail pages in the states their drawings name and no other
// scene draws: an agent page while it loads, when its read fails and when
// the agent isn't there; a plugin's page (a plugin of one server, signed in,
// one key saved and one not, its tools checked; a plugin pushed from a
// folder; the docs' Linear server signed in, and hookify's hooks, before and
// after it is added to an Agent), its Change address form, a key's Save to
// My vault form, its Remove asked first and its Evals; an environment's page, its network being changed and a member's
// read-only view; and the skill upload page after a package is chosen
// or refused.
//
// A gallery act presses and types, it can't drop a file, so the upload
// scene hands the page's own file input a .zip built here, as a person's
// drop would, once the page is drawn.
import { useEffect, type ReactElement } from "react";
import { clone, create } from "@bufbuild/protobuf";
import { AgentSchema, type Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { Computer } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import { AgentCommandController } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/command_pb";
import { PluginSchema, type Plugin } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/api_pb";
import { PluginCommandController } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/command_pb";
import { PluginToolSchema, type PluginTool } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/io_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { SearchResultSchema, type SearchResult } from "@stigmer/apis/ai/stigmer/search/v1/io_pb";
import { SearchService } from "@stigmer/apis/ai/stigmer/search/v1/query_pb";
import { McpServerEntrySchema, PluginSkillSchema, PluginAgentSchema } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/status_pb";
import { EnvVarDeclarationSchema } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/declaration_pb";
import { VaultSchema } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/api_pb";
import { VaultConnectionSource } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/spec_pb";
import { Code, ConnectError, type ConnectRouter } from "@connectrpc/connect";
import { strToU8, zipSync } from "fflate";
import { AgentQueryController } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/query_pb";
import { EnvironmentQueryController } from "@stigmer/apis/ai/stigmer/agentic/environment/v1/query_pb";
import { EvalRunQueryController } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/query_pb";
import { PluginQueryController } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/query_pb";
import { VaultQueryController } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/query_pb";
import { GrantQueryController } from "@stigmer/apis/ai/stigmer/iam/grant/v1/query_pb";
import { IdentityAccountQueryController } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/query_pb";
import { PlatformQueryController } from "@stigmer/apis/ai/stigmer/platform/v1/server_info_pb";
import { OrganizationQueryController } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/query_pb";
import { AgentDetailView, ConfirmDialog, EnvironmentDetailView, PluginDetailView } from "@stigmer/react-sdk";
import { samples } from "@stigmer/react-sdk/test";
import { MCP_SERVER_EXAMPLE } from "../docs-examples.ts";
import { DATA_SCIENCE, HOOKIFY, LINEAR, LINEAR_FILES, VARIANCE_REPORTER } from "../docs-fixtures.ts";
import { ACCOUNT, LEDGER_AGENT, ORGANIZATION } from "../fixtures.ts";
import { MENU, START_SESSION } from "./agent.tsx";
import type { Drawing } from "./drawing.ts";
import { pluginUploadScene, skillUploadScene } from "./library.tsx";

const ORG_SLUG = ORGANIZATION.metadata?.slug ?? "";
const ORG_ID = ORGANIZATION.metadata?.id ?? "";

/** A detail page's centred column, as the console's Library frames one. */
function column(page: ReactElement): ReactElement {
  return <div style={{ maxWidth: "56rem", margin: "0 auto", padding: "2rem 1.5rem" }}>{page}</div>;
}

/** Who the page belongs to and what they may do: an admin, or a member who may only read. */
function baseRoutes(router: ConnectRouter, may: boolean): void {
  router.service(OrganizationQueryController, { listMine: () => samples.organizationList([ORGANIZATION]), get: () => ORGANIZATION });
  router.service(IdentityAccountQueryController, { whoAmI: () => ACCOUNT });
  router.service(GrantQueryController, { checkMyPermission: () => ({ isAuthorized: may }), listResourceAccessByPrincipal: () => ({ entries: [] }) });
  router.service(PlatformQueryController, {
    getServerInfo: () => ({ environments: { applies: true, limitedNetworking: true, packages: true } }),
  });
}

/** How an agent's page read goes: still out, refused by a server that didn't answer, or not there. */
export type AgentPageRead = "loading" | "failed" | "not-found";

/** The ledger agent's page while its read is out, when it fails, or when the agent isn't there. */
export function agentPageReadScene(read: AgentPageRead): Drawing {
  const answer = () => {
    if (read === "loading") return new Promise<never>(() => {});
    if (read === "failed") throw new ConnectError("the agent store did not answer.", Code.Unavailable);
    throw new ConnectError("agent not found", Code.NotFound);
  };
  return {
    inOrganization: true,
    uncounted: read === "loading" ? ["getByReference", "get"] : undefined,
    routes: (router) => {
      baseRoutes(router, true);
      router.service(AgentQueryController, { getByReference: answer, get: answer });
    },
    render: () =>
      column(
        <AgentDetailView
          headingLevel={1}
          org={ORG_SLUG}
          slug={LEDGER_AGENT.metadata?.slug ?? ""}
          editable
          primaryAction={START_SESSION}
          actions={MENU}
          listHref="/library/agents"
        />,
      ),
  };
}

const LEDGER_URL = "https://ledger.acme.example/mcp";
const LEDGER_HEADERS = { Authorization: "Bearer ${LEDGER_TOKEN}", "X-Ledger-Company": "${LEDGER_COMPANY}" };
const LEDGER_DESCRIPTION = "Reads and posts to acme's general ledger.";

/**
 * The plugin the Library's plugin page shows: acme's ledger tools, a plugin
 * of one MCP server (what Add MCP server makes), which signs in and sends a
 * company id the person pastes. Its files are the two the console and the
 * CLI write, at its installed digest, so the page offers Change address.
 */
const LEDGER_TOOLS = (() => {
  const plugin = samples.plugin({
    id: "plg_00000000000000000000000081",
    name: "ledger-tools",
    org: ORG_ID,
    description: LEDGER_DESCRIPTION,
    serverUrl: LEDGER_URL,
  });
  const server = plugin.status!.mcpServers[0]!;
  if (server.transport.case === "http") server.transport.value.headers = { ...LEDGER_HEADERS };
  server.env = ["LEDGER_TOKEN", "LEDGER_COMPANY"];
  plugin.status!.digest = "5e".repeat(32);
  plugin.status!.env = {
    LEDGER_TOKEN: create(EnvVarDeclarationSchema, { isSecret: true, description: "The ledger login." }),
    LEDGER_COMPANY: create(EnvVarDeclarationSchema, { isSecret: false, description: "Which of acme's companies the ledger posts to." }),
  };
  return plugin;
})();

/** Its two files, as Add MCP server writes them: the manifest and the one server. */
const LEDGER_FILES = new Map([
  [".claude-plugin/plugin.json", `${JSON.stringify({ name: "ledger-tools", description: LEDGER_DESCRIPTION }, null, 2)}\n`],
  [".mcp.json", `${JSON.stringify({ mcpServers: { "ledger-tools": { type: "http", url: LEDGER_URL, headers: LEDGER_HEADERS } } }, null, 2)}\n`],
]);

/** The same plugin pushed from a folder: a skill, an agent and a second server beside the ledger. */
const LEDGER_PACKAGE = (() => {
  const plugin = clone(PluginSchema, LEDGER_TOOLS);
  const status = plugin.status!;
  status.skills = [create(PluginSkillSchema, { name: "month-end", description: "Closes the month: reconciles, then posts the adjustments." })];
  status.agents = [create(PluginAgentSchema, { name: "reviewer", description: "Reviews a month's postings before they close." })];
  status.mcpServers.push(
    create(McpServerEntrySchema, {
      name: "reports",
      transport: { case: "stdio", value: { command: "npx", args: ["ledger-reports-mcp"] } },
      env: ["REPORTS_KEY"],
    }),
  );
  status.env.REPORTS_KEY = create(EnvVarDeclarationSchema, { isSecret: true, description: "The reports service's key." });
  return plugin;
})();

/**
 * What a plugin's page reads: the plugin, the files of its installed
 * version, the addresses My vault holds a sign-in for, what Check tools
 * lists, and the Agents Add to an agent offers.
 */
export interface PluginPage {
  readonly plugin: Plugin;
  readonly files: ReadonlyMap<string, string>;
  /** The server addresses the person signed in to; every other key is not saved yet. */
  readonly signedIn: readonly string[];
  /** What the server's Check tools lists; unanswered unless a scene presses it. */
  readonly tools?: readonly PluginTool[];
  /** The organization's Agents, which Add to an agent searches, reads and saves; none unless a scene adds. */
  readonly agents?: readonly Agent[];
}

/** acme's ledger tools, a plugin of one server: signed in, its company id not saved yet. */
export const LEDGER_ONE_SERVER: PluginPage = { plugin: LEDGER_TOOLS, files: LEDGER_FILES, signedIn: [LEDGER_URL] };

/** The same plugin pushed from a folder. */
export const LEDGER_FROM_FOLDER: PluginPage = { plugin: LEDGER_PACKAGE, files: LEDGER_FILES, signedIn: [LEDGER_URL] };

/**
 * The ledger server's tools, as Check tools lists them: one that reads, and
 * the one the agents page's Agent proposes adjustments with, which the
 * server marks destructive, so it asks first.
 */
export const LEDGER_TOOL_LIST: readonly PluginTool[] = [
  create(PluginToolSchema, { name: "read_postings", description: "Reads an account's postings for a period." }),
  create(PluginToolSchema, { name: "post_adjustment", description: "Posts a correcting entry to an account.", destructive: true }),
];

/** The MCP server pages' Linear plugin, signed in at its address. */
export const LINEAR_SIGNED_IN: PluginPage = { plugin: LINEAR, files: LINEAR_FILES, signedIn: [MCP_SERVER_EXAMPLE.url] };

/** The hooks page's hookify, which reads no key and serves no server. */
export const HOOKIFY_INSTALLED: PluginPage = { plugin: HOOKIFY, files: new Map(), signedIn: [] };

/**
 * hookify's page with the agents page's Agent to add it to. The Agent is
 * saved with a computer: the server refuses a plugin with hooks on an
 * Agent saved without one, and the dialog does not ask.
 */
export const HOOKIFY_TO_ADD: PluginPage = (() => {
  const agent = clone(AgentSchema, VARIANCE_REPORTER);
  agent.spec!.computer = Computer.REQUIRED;
  return { ...HOOKIFY_INSTALLED, agents: [agent] };
})();

/** The Agent as the agent picker's search finds it. */
function searchResultOf(agent: Agent): SearchResult {
  return create(SearchResultSchema, {
    kind: ApiResourceKind.agent,
    id: agent.metadata?.id ?? "",
    name: agent.metadata?.name ?? "",
    slug: agent.metadata?.slug ?? "",
    org: agent.metadata?.org ?? "",
    description: agent.spec?.description ?? "",
  });
}

function pluginRoutes(router: ConnectRouter, may: boolean, page: PluginPage): void {
  baseRoutes(router, may);
  const { plugin, files, signedIn, tools, agents = [] } = page;
  const encoder = new TextEncoder();
  router.service(PluginQueryController, {
    getByReference: () => plugin,
    get: () => plugin,
    listVersions: () => ({ entries: [] }),
    listFiles: () => ({ files: [...files.keys()].map((path) => ({ path })) }),
    readFile: (input) => ({ content: encoder.encode(files.get(input.path) ?? "") }),
  });
  if (tools !== undefined) router.service(PluginCommandController, { listTools: () => ({ tools: [...tools] }) });
  const agentOf = (slug: string): Agent => {
    const agent = agents.find((candidate) => candidate.metadata?.slug === slug);
    if (agent === undefined) throw new ConnectError(`no agent ${slug}`, Code.NotFound);
    return agent;
  };
  router.service(AgentQueryController, {
    list: () => ({ entries: [...agents] }),
    getByReference: (input) => agentOf(input.slug),
  });
  if (agents.length > 0) {
    router.service(SearchService, { search: () => ({ entries: agents.map(searchResultOf), countsByKind: {} }) });
    // The save as the server answers it: the Agent as sent.
    router.service(AgentCommandController, {
      update: (input) => {
        if (input.resource === undefined) throw new ConnectError("no agent to save", Code.InvalidArgument);
        return input.resource;
      },
    });
  }
  const myVault = create(VaultSchema, {
    metadata: { org: ORG_ID, slug: "mine" },
    spec: {
      owner: { case: "person", value: ACCOUNT.metadata?.id ?? "" },
      connections: Object.fromEntries(signedIn.map((url) => [url, { source: VaultConnectionSource.sign_in }])),
    },
  });
  router.service(VaultQueryController, {
    list: () => ({ entries: [] }),
    getMine: () => myVault,
  });
  router.service(EvalRunQueryController, { listByPlugin: () => ({ entries: [], nextPageToken: "" }) });
}

/** The plugin's page as an admin sees it; with `removing`, its Remove asked first in the destructive confirm. */
export function pluginDetailScene(page: PluginPage, removing = false): Drawing {
  const name = page.plugin.metadata?.name ?? "";
  return {
    inOrganization: true,
    routes: (router) => pluginRoutes(router, true, page),
    render: () =>
      column(
        <>
          <PluginDetailView headingLevel={1} org={ORG_SLUG} slug={page.plugin.metadata?.slug ?? ""} onUploadNewVersion={() => {}} />
          <ConfirmDialog
            state={
              removing
                ? {
                    title: `Remove ${name}?`,
                    description:
                      "Removes the plugin and its versions. The server refuses while an agent of the organization uses it; a conversation that uses it fails its next message.",
                    confirmLabel: "Remove",
                    variant: "destructive",
                    resolve: () => {},
                  }
                : null
            }
            onConfirm={() => {}}
            onCancel={() => {}}
          />
        </>,
      ),
  };
}

/** The data-science Environment's page, as an admin (who may change it) or a member (who may only read it) sees it. */
export function environmentDetailScene(member = false): Drawing {
  return {
    inOrganization: true,
    routes: (router) => {
      baseRoutes(router, !member);
      router.service(EnvironmentQueryController, {
        getByReference: () => DATA_SCIENCE,
        get: () => DATA_SCIENCE,
        list: () => ({ entries: [DATA_SCIENCE] }),
      });
      router.service(AgentQueryController, { list: () => ({ entries: [] }) });
    },
    render: () => column(<EnvironmentDetailView headingLevel={1} org={ORG_SLUG} slug={DATA_SCIENCE.metadata?.slug ?? ""} />),
  };
}

/**
 * Hands the page's own .zip input a package built from `files`, as a person's
 * drop would, once the input is drawn (a page that asks first, as the plugin
 * upload asks whether this person may install, draws it a moment later).
 */
function DropOnce({ name, files }: { readonly name: string; readonly files: Readonly<Record<string, string>> }) {
  useEffect(() => {
    const drop = (input: HTMLInputElement) => {
      const bytes = zipSync(Object.fromEntries(Object.entries(files).map(([path, text]) => [path, strToU8(text)])));
      const chosen = new DataTransfer();
      chosen.items.add(new File([bytes], name, { type: "application/zip" }));
      input.files = chosen.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    };
    const timer = window.setInterval(() => {
      const input = document.querySelector<HTMLInputElement>('input[type="file"][accept=".zip"]');
      if (input === null) return;
      window.clearInterval(timer);
      drop(input);
    }, 50);
    return () => window.clearInterval(timer);
  }, [name, files]);
  return null;
}

/** A new skill as the upload page reads it: a SKILL.md that names it, and the table it refers to. */
const INTERCOMPANY_RULES = {
  "SKILL.md":
    "---\nname: intercompany-rules\ndescription: Which Acme companies trade with each other, and how each side books it.\n---\n\n# Intercompany rules\n\nWhen one Acme company bills another, both sides book it the same day.\n\n## Who trades with whom\n\nSee references/entities.csv for every pair and the accounts each side uses.\n",
  "references/entities.csv": "from,to,account\nAcme US,Acme UK,1810\nAcme UK,Acme US,2810\n",
};

/** What the upload page is handed. */
const DROPS = {
  /** A new skill, intercompany-rules. */
  package: { name: "intercompany-rules.zip", files: INTERCOMPANY_RULES },
  /** A .zip with no SKILL.md. */
  "not-a-skill": { name: "month-end.zip", files: { "notes.txt": "Not a skill: there is no SKILL.md here.\n" } },
  /** A new skill whose header gives no description. */
  "no-description": {
    name: "receipt-rules.zip",
    files: { "SKILL.md": "---\nname: receipt-rules\n---\n\n# Receipt rules\n\nKeep every receipt over 75.\n", "references/limits.md": "# Limits\n\nMeals: 75 a person.\n" },
  },
  /** A name the server refuses. */
  "bad-name": { name: "chart-of-accounts.zip", files: { "SKILL.md": "---\nname: Chart of Accounts\ndescription: How Acme numbers its accounts.\n---\n" } },
  /** The folder zipped, not its contents. */
  nested: { name: "chart-of-accounts.zip", files: { "chart-of-accounts/SKILL.md": "---\nname: chart-of-accounts\n---\n" } },
} as const;

/** What the upload page is handed: a skill package, a file that isn't one, or a package the server would refuse. */
export type SkillDrop = keyof typeof DROPS;

/**
 * The Upload skill page after a package is chosen, before anything is
 * uploaded; or after a .zip the server wouldn't take. With `skillCheck`, the
 * name check never answers (the page still reading) or fails.
 */
export function skillUploadDropScene(drop: SkillDrop, skillCheck?: "checking" | "fails"): Drawing {
  const page = skillUploadScene(false, skillCheck);
  return {
    ...page,
    uncounted: skillCheck === "checking" ? ["getByReference"] : undefined,
    render: () => (
      <>
        {page.render()}
        <DropOnce name={DROPS[drop].name} files={DROPS[drop].files} />
      </>
    ),
  };
}

/** Holds a file over the skill upload's drop zone, as a person's drag would, once the page is drawn. */
function DragOverOnce() {
  useEffect(() => {
    const zone = document.querySelector<HTMLElement>('[aria-label="Upload skill package"]');
    if (zone === null) return;
    const dragged = new DataTransfer();
    dragged.items.add(new File(["zip"], "month-end-close.zip", { type: "application/zip" }));
    zone.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: dragged }));
  }, []);
  return null;
}

/** The Upload skill page with a package held over its drop zone. */
export function skillUploadDragScene(): Drawing {
  const page = skillUploadScene();
  return {
    ...page,
    render: () => (
      <>
        {page.render()}
        <DragOverOnce />
      </>
    ),
  };
}

/** A plugin package as the upload page reads it: a Claude Code plugin with a skill and one MCP server. */
const LEDGER_TOOLS_PACKAGE = {
  ".claude-plugin/plugin.json": `${JSON.stringify({ name: "ledger-tools", version: "1.3.0", description: "Reads and posts to acme's general ledger." })}\n`,
  "skills/chart-of-accounts/SKILL.md":
    "---\nname: chart-of-accounts\ndescription: How acme codes expenses.\n---\n\n# Chart of accounts\n\nEvery account, what goes in it, and the usual mistakes.\n",
  ".mcp.json": `${JSON.stringify({ mcpServers: { ledger: { type: "http", url: "https://ledger.acme.example/mcp" } } })}\n`,
};

/** What the plugin upload page is handed: a plugin, a .zip that isn't one, or a plugin whose earlier version acme already holds. */
export type PluginDrop = "package" | "not-a-plugin" | "installed";

/** The Upload plugin page after a .zip is chosen: its preview, a refusal, or the preview over a version already installed. */
export function pluginUploadDropScene(drop: PluginDrop): Drawing {
  const installed = clone(PluginSchema, LEDGER_TOOLS);
  if (installed.status !== undefined) installed.status.digest = "sha256:1f0c00000000000000000000000000000000000000000000000000000000a120";
  const page = pluginUploadScene(drop === "installed" ? installed : undefined);
  return {
    ...page,
    render: () => (
      <>
        {page.render()}
        {drop === "not-a-plugin" ? (
          <DropOnce name="ledger-tools.zip" files={{ "notes.txt": "Not a plugin: there is no plugin.json here.\n" }} />
        ) : (
          <DropOnce name="ledger-tools-1.3.0.zip" files={LEDGER_TOOLS_PACKAGE} />
        )}
      </>
    ),
  };
}
