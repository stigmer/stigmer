/**
 * The agent page's Overview as the agent's anatomy, in the states its
 * drawing holds: the ledger agent loaded with every part (its own skills,
 * three plugins and what each brings, two MCP servers, two subagents, tool
 * limits, its own Environment, run defaults, six variables and three
 * hooks), as its owner and as a person who may only read it; the same
 * agent bare, every empty part saying what it is for; parts gone or seen
 * by fewer people than the agent; its servers' sign-in states with Check
 * tools refused; and a skill whose scripts it can't run, the computer off.
 * The data is the drawing's sample record.
 */
import { clone, create } from "@bufbuild/protobuf";
import { timestampNow } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError } from "@connectrpc/connect";
import {
  AgentSchema,
  type Agent,
} from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import {
  AgentMcpServerSchema,
  AgentSpecSchema,
} from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import {
  AgentStatusSchema,
  AgentWarningSchema,
} from "@stigmer/apis/ai/stigmer/agentic/agent/v1/status_pb";
import {
  EnvironmentSchema,
  type Environment,
} from "@stigmer/apis/ai/stigmer/agentic/environment/v1/api_pb";
import {
  PluginSchema,
  type Plugin,
} from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/api_pb";
import { ListAgentVersionsResponseSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/version_pb";
import { HookFormat } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/hooks_pb";
import { PluginStatusSchema } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/status_pb";
import {
  ServiceTier,
  ThinkingMode,
} from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import {
  Computer,
  Harness,
} from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import type { Skill } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/api_pb";
import {
  VaultSchema,
  type Vault,
} from "@stigmer/apis/ai/stigmer/agentic/vault/v1/api_pb";
import { VaultConnectionSource } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/spec_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { ApiResourceVisibility } from "@stigmer/apis/ai/stigmer/commons/apiresource/enum_pb";
import { ApiResourceReferenceSchema } from "@stigmer/apis/ai/stigmer/commons/apiresource/io_pb";
import { ApiResourceAuditActorSchema } from "@stigmer/apis/ai/stigmer/commons/apiresource/status_pb";
import { samples } from "@stigmer/react-sdk/test";
import { LEDGER_AGENT, LEDGER_AGENT_VERSIONS, ORGANIZATION } from "../fixtures.ts";
import {
  agentProfileScene,
  type AgentPartReads,
  type AgentSave,
  type AgentViewer,
} from "./agent.tsx";
import type { Drawing } from "./drawing.ts";

/** The drawing's long instructions: five sections, as a person briefs a colleague. */
const LEDGER_INSTRUCTIONS = [
  "## Your job",
  "You review Acme's ledger at month end. Read every entry for the month, check each expense against the chart of accounts, and propose an adjustment for anything coded to the wrong account.",
  "",
  "## How you work",
  "1. List the month's entries with the ledger tools.",
  "2. For each expense, find its account in the chart of accounts.",
  "3. If the account does not fit the vendor or the description, look the vendor up in the ERP.",
  "4. Write each proposed adjustment: the entry, the account it is in, the account it belongs in, and one line on why.",
  "",
  "## Rules",
  "- Never post an adjustment yourself. Propose it and ask first.",
  "- Adjustments under MATERIALITY_USD are listed, not proposed.",
  "- Use the fiscal year that starts on FISCAL_YEAR_START.",
  "- Do not change entries from a closed month.",
  "",
  "## When to ask first",
  "- The vendor is new, or the ERP has no record of it.",
  "- One adjustment would move more than 5% of an account's month.",
  "- Two accounts would fit equally well.",
  "",
  "## What you hand back",
  "A file named adjustments.md: a two-sentence summary, then one table of every proposed adjustment, largest first.",
].join("\n");

/** The command the after-edit hook runs: the summary must hold a Total line. */
const SUMMARY_CHECK =
  'if ! grep -q "Total" reports/summary.md; then\n  echo "The summary has no Total line. Add one." >&2\n  exit 2\nfi';

/**
 * A ready answer as the rule form writes it: a one-line command printing
 * Claude Code's permission decision, with its reason.
 */
function readyAnswer(decision: "deny" | "ask" | "allow", why: string): string {
  const answer = {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: decision,
      permissionDecisionReason: why,
    },
  };
  return `echo '${JSON.stringify(answer).replace(/'/g, "'\\''")}'`;
}

/** The sample organization's id, which every reference names. */
const ORG_ID = ORGANIZATION.metadata?.id ?? "";

const LEDGER_URL = "https://ledger.acme.example/mcp";
const BANKING_URL = "https://bank.acme.example/mcp";
const REPORTS_URL = "https://reports.acme.example/mcp";

function reference(kind: ApiResourceKind, slug: string) {
  return { org: ORG_ID, kind, slug };
}

/** The drawing's loaded ledger agent: every part filled. */
export function loadedAgent(): Agent {
  const agent = clone(AgentSchema, LEDGER_AGENT);
  agent.spec = create(AgentSpecSchema, {
    description: LEDGER_AGENT.spec?.description ?? "",
    instructions: LEDGER_INSTRUCTIONS,
    harness: Harness.CLAUDE,
    computer: Computer.REQUIRED,
    runConfig: {
      modelName: "claude-sonnet-4.6",
      serviceTier: ServiceTier.STANDARD,
      thinkingMode: ThinkingMode.ENABLED,
      maxCostUsd: 2,
    },
    skillRefs: [
      "chart-of-accounts",
      "month-end-close",
      "expense-policy",
      "capitalization-rules",
    ].map((slug) => reference(ApiResourceKind.skill, slug)),
    plugins: ["ledger-tools", "month-end", "audit-trail"].map((slug) =>
      reference(ApiResourceKind.plugin, slug),
    ),
    mcpServers: [
      { name: "ledger", url: LEDGER_URL },
      { name: "banking", url: BANKING_URL },
    ],
    subagents: ["receipt-matcher", "vendor-checker"].map((slug) =>
      reference(ApiResourceKind.agent, slug),
    ),
    tools: [
      "Read",
      "Grep",
      "Glob",
      "Write",
      "mcp__ledger__*",
      "mcp__banking__get_balance",
      "mcp__banking__list_transactions",
      "mcp__plugin_ledger-tools_erp",
    ],
    disallowedTools: ["mcp__ledger__post_adjustment"],
    environmentRef: reference(ApiResourceKind.environment, "finance-tools"),
    env: {
      LEDGER_API_TOKEN: {
        isSecret: true,
        description: "Reads and proposes entries on the ledger server.",
      },
      BANK_CLIENT_SECRET: {
        isSecret: true,
        description: "Signs the banking server's read-only calls.",
      },
      FISCAL_YEAR_START: {
        value: "04-01",
        description: "The month and day the fiscal year begins.",
      },
      MATERIALITY_USD: {
        value: "500",
        description: "Adjustments under this are listed, not proposed.",
      },
      REPORT_FORMAT: {
        value: "markdown",
        description: "How the month's findings are handed back.",
        optional: true,
      },
    },
    hooks: [
      {
        source: {
          case: "inline",
          value: {
            format: HookFormat.CLAUDE_CODE,
            groups: [
              {
                event: "PreToolUse",
                matcher: "Write",
                handlers: [
                  {
                    command: readyAnswer(
                      "deny",
                      "Closed months are not changed.",
                    ),
                    condition: "Write(closed-months/**)",
                  },
                ],
              },
              {
                event: "PreToolUse",
                matcher: "mcp__ledger__propose_adjustment",
                handlers: [
                  {
                    command: readyAnswer(
                      "ask",
                      "A person checks each proposal before it is sent.",
                    ),
                  },
                ],
              },
              {
                event: "PostToolUse",
                matcher: "Edit",
                handlers: [
                  {
                    command: SUMMARY_CHECK,
                    condition: "Edit(reports/summary.md)",
                  },
                ],
              },
            ],
          },
        },
      },
    ],
  });
  agent.status = create(AgentStatusSchema, {
    audit: agent.status?.audit,
    // Both servers answered at the last save that they ask each person to sign in.
    serverSignIns: [
      { name: "ledger", url: LEDGER_URL, signIn: { oauthOnly: true } },
      { name: "banking", url: BANKING_URL, signIn: { oauthOnly: true } },
    ],
  });
  return agent;
}

/** A skill of the organization's, seen by `visibility`. */
function skill(
  slug: string,
  visibility = ApiResourceVisibility.visibility_org,
): Skill {
  const made = samples.skill({ name: slug, slug, org: ORG_ID });
  if (made.metadata !== undefined) made.metadata.visibility = visibility;
  return made;
}

/** A plugin of the organization's and what it brings. */
function plugin(
  slug: string,
  brings: {
    skills?: readonly string[];
    servers?: readonly string[];
    hooks?: number;
    agents?: readonly string[];
    secrets?: Readonly<Record<string, string>>;
  },
  visibility = ApiResourceVisibility.visibility_org,
): Plugin {
  const made = samples.plugin({ name: slug, slug, org: ORG_ID });
  if (made.metadata !== undefined) made.metadata.visibility = visibility;
  made.status = create(PluginStatusSchema, {
    skills: (brings.skills ?? []).map((name) => ({ name })),
    mcpServers: (brings.servers ?? []).map((name) => ({ name })),
    agents: (brings.agents ?? []).map((name) => ({ name })),
    hooks: {
      groups: Array.from({ length: brings.hooks ?? 0 }, () => ({
        event: "PreToolUse",
        handlers: [{ command: "./check.sh" }],
      })),
    },
    env: Object.fromEntries(
      Object.entries(brings.secrets ?? {}).map(([key, description]) => [
        key,
        { isSecret: true, description },
      ]),
    ),
  });
  return made;
}

/** A subagent the ledger agent lists, said in its description. */
function subagent(
  slug: string,
  name: string,
  description: string,
  visibility = ApiResourceVisibility.visibility_org,
): Agent {
  const made = samples.agent({ name, slug, org: ORG_ID, description });
  if (made.metadata !== undefined) made.metadata.visibility = visibility;
  return made;
}

const SKILLS = [
  "chart-of-accounts",
  "month-end-close",
  "expense-policy",
  "capitalization-rules",
].map((slug) => skill(slug));

const PLUGINS = [
  plugin("ledger-tools", {
    skills: [
      "reconcile-bank-feed",
      "accrual-check",
      "fx-revaluation",
      "vendor-lookup",
    ],
    servers: ["erp"],
    hooks: 1,
    secrets: { ERP_API_TOKEN: "Looks vendors up in the ERP." },
  }),
  plugin("month-end", {
    skills: ["close-checklist", "flux-analysis", "journal-entry-format"],
    agents: ["close-coordinator"],
  }),
  plugin("audit-trail", { skills: ["sox-evidence"], hooks: 1 }),
];

const SUBAGENTS = [
  subagent(
    "receipt-matcher",
    "Receipt matcher",
    "Matches each card transaction to its receipt and flags the ones with none.",
  ),
  subagent(
    "vendor-checker",
    "Vendor checker",
    "Checks a new vendor against the approved list before the first payment.",
  ),
];

const ENVIRONMENTS: readonly Environment[] = [
  create(EnvironmentSchema, {
    metadata: { org: ORG_ID, slug: "finance-tools", name: "finance-tools" },
    spec: {
      description:
        "Python 3.12 with pandas; may reach ledger.acme.example and bank.acme.example",
    },
  }),
  create(EnvironmentSchema, {
    metadata: { org: ORG_ID, slug: "data-science", name: "data-science" },
    spec: { description: "Python with numpy and scikit-learn; open internet" },
  }),
];

/** A resource of the organization's, with the line its list row reads. */
function described<T extends { spec?: { description: string } }>(
  made: T,
  line: string,
): T {
  if (made.spec !== undefined) made.spec.description = line;
  return made;
}

/** The organization's skills, as the Skills editor lists them: the drawing's seven. */
const ORG_SKILLS: readonly Skill[] = [
  [
    "chart-of-accounts",
    "How Acme numbers its accounts and what belongs in each.",
  ],
  ["month-end-close", "The close, step by step, with who signs off."],
  ["expense-policy", "What staff may claim, and the limits."],
  ["capitalization-rules", "When a purchase is an asset, not an expense."],
  ["spreadsheet-export", "Hands back a table as a .csv file anyone can open."],
  ["tax-codes", "Acme's tax codes by country."],
  [
    "vendor-onboarding",
    "What a new vendor must send before the first payment.",
  ],
].map(([slug, line]) => described(skill(slug ?? ""), line ?? ""));

/** The organization's plugins, as the Plugins editor lists them: the agent's three and two more. */
const ORG_PLUGINS: readonly Plugin[] = [
  described(
    clone(PluginSchema, PLUGINS[0]!),
    "Acme's ledger: post, look up and reconcile entries.",
  ),
  described(
    clone(PluginSchema, PLUGINS[1]!),
    "The month-end close, with a coordinator agent.",
  ),
  described(
    clone(PluginSchema, PLUGINS[2]!),
    "Keeps the evidence an auditor asks for.",
  ),
  described(
    plugin("github-review", {
      skills: ["review-checklist", "commit-style"],
      servers: ["github"],
    }),
    "Reviews pull requests on GitHub.",
  ),
  described(
    plugin("slack-notify", { servers: ["slack"] }),
    "Posts a message to a Slack channel.",
  ),
];

/** The organization's agents, as the Subagents editor lists them: the drawing's four, the ledger agent's two among them. */
const ORG_AGENTS: readonly Agent[] = [
  ...SUBAGENTS,
  subagent(
    "variance-reporter",
    "Variance reporter",
    "Turns a customer's ledger into a variance report.",
  ),
  subagent(
    "policy-answers",
    "Policy answers",
    "Answers staff questions about the expense policy.",
  ),
];

/** The viewer's My vault, holding the sign-in at `addresses`. */
function myVault(addresses: readonly string[]): Vault {
  return create(VaultSchema, {
    metadata: { org: ORG_ID, slug: "my-vault", name: "My vault" },
    spec: {
      owner: { case: "person", value: "ia-ada" },
      connections: Object.fromEntries(
        addresses.map((address) => [
          address,
          { source: VaultConnectionSource.sign_in },
        ]),
      ),
    },
  });
}

/** Everything the loaded agent's overview reads, its owner signed in to ledger. */
export const LOADED_READS: AgentPartReads = {
  skills: SKILLS,
  plugins: PLUGINS,
  orgSkills: ORG_SKILLS,
  orgPlugins: ORG_PLUGINS,
  orgAgents: ORG_AGENTS,
  subagents: SUBAGENTS,
  environments: ENVIRONMENTS,
  myVault: myVault([LEDGER_URL]),
};

/** What an editor scene changes on the loaded or bare agent: its lists failing, and how a save answers. */
export interface AgentSceneExtras {
  readonly listsDown?: boolean;
  readonly save?: AgentSave;
}

/** The loaded ledger agent, as `viewer` sees it. */
export function agentLoadedScene(
  viewer: AgentViewer,
  extras: AgentSceneExtras = {},
): Drawing {
  return agentProfileScene(viewer, {
    agent: loadedAgent(),
    parts: { ...LOADED_READS, listsDown: extras.listsDown },
    save: extras.save,
  });
}

/** The loaded agent as a teammate saved it while its owner edited the instructions: one more rule in them, saved by Grace Hopper. */
export function loadedAgentSavedByGrace(): Agent {
  return savedByGrace(loadedAgent());
}

/** The bare agent as a teammate saved it while its owner edited the instructions. */
export function bareAgentSavedByGrace(): Agent {
  return savedByGrace(bareAgent());
}

/**
 * A save refused because a teammate saved `theirs` first: the page reads
 * `theirs` again, and the history holds their save as its newest version,
 * so the editor's save is named by the number after it.
 */
export function staleSaveByGrace(theirs: Agent): AgentSave {
  return {
    kind: "stale",
    theirs,
    theirHistory: create(ListAgentVersionsResponseSchema, {
      entries: [
        { versionHash: theirs.status?.versionHash ?? "", appliedAt: timestampNow(), isCurrent: true, message: "Name the entry's ID in every proposal" },
        ...LEDGER_AGENT_VERSIONS.entries.map((entry) => ({ ...entry, isCurrent: false })),
      ],
    }),
  };
}

function savedByGrace(agent: Agent): Agent {
  const theirs = clone(AgentSchema, agent);
  // The drawing's teammate adds one rule: after "Never post…" in the long instructions, at the end of the short ones.
  const rule = "- Never post an adjustment yourself. Propose it and ask first.";
  const mine = theirs.spec!.instructions;
  theirs.spec!.instructions = mine.includes(rule)
    ? mine.replace(rule, `${rule}\n- Name the entry's ID in every proposal.`)
    : `${mine} Name the entry's ID in every proposal.`;
  // Their save is a new definition, so a version of its own.
  if (theirs.status !== undefined) theirs.status.versionHash = "5d0e7a31";
  const audit = theirs.status?.audit?.specAudit;
  if (audit !== undefined)
    audit.updatedBy = create(ApiResourceAuditActorSchema, {
      id: "ia-grace",
      displayName: "Grace Hopper",
      email: "grace@acme.example",
    });
  return theirs;
}

/** The ledger agent with its instructions and description alone, as `viewer` sees it: no computer, as a new agent starts, and every other part empty. */
export function agentBareScene(
  viewer: AgentViewer,
  extras: AgentSceneExtras = {},
): Drawing {
  return agentProfileScene(viewer, {
    agent: bareAgent(),
    parts: { listsDown: extras.listsDown },
    save: extras.save,
  });
}

export function bareAgent(): Agent {
  const agent = clone(AgentSchema, LEDGER_AGENT);
  agent.spec = create(AgentSpecSchema, {
    description: LEDGER_AGENT.spec?.description ?? "",
    instructions: LEDGER_AGENT.spec?.instructions ?? "",
    computer: Computer.NONE,
  });
  return agent;
}

/**
 * The loaded agent with parts not there for everyone, as its owner sees
 * it: a skill deleted since it was added, a plugin another organization
 * listed and then deleted, and a skill, a plugin and a subagent private to
 * their maker while the agent is visible to the organization.
 */
export function agentGonePartsScene(): Drawing {
  const agent = loadedAgent();
  // The server answers a deleted part's reference with its id and no slug.
  agent.spec?.skillRefs.push(
    create(ApiResourceReferenceSchema, {
      org: ORG_ID,
      kind: ApiResourceKind.skill,
      id: "skl_deleted_since",
    }),
  );
  agent.spec?.plugins.push(
    create(ApiResourceReferenceSchema, {
      org: "org_northwind",
      kind: ApiResourceKind.plugin,
      id: "plg_deleted_elsewhere",
    }),
  );
  const reads: AgentPartReads = {
    ...LOADED_READS,
    skills: SKILLS.map((candidate) =>
      candidate.metadata?.slug === "capitalization-rules"
        ? skill(
            "capitalization-rules",
            ApiResourceVisibility.visibility_private,
          )
        : candidate,
    ),
    plugins: PLUGINS.map((candidate) =>
      candidate.metadata?.slug === "audit-trail"
        ? plugin(
            "audit-trail",
            { skills: ["sox-evidence"], hooks: 1 },
            ApiResourceVisibility.visibility_private,
          )
        : candidate,
    ),
    subagents: SUBAGENTS.map((candidate) =>
      candidate.metadata?.slug === "vendor-checker"
        ? subagent(
            "vendor-checker",
            "Vendor checker",
            "Checks a new vendor against the approved list before the first payment.",
            ApiResourceVisibility.visibility_private,
          )
        : candidate,
    ),
  };
  return agentProfileScene("owner", { agent, parts: reads });
}

/**
 * The loaded agent's MCP servers, one per sign-in state its owner can
 * meet: ledger signed in, banking owed a sign-in, reports not answering
 * the question when the agent was saved; Check tools pressed on ledger,
 * refused in the server's own words.
 */
export function agentSignInScene(): Drawing {
  const agent = loadedAgent();
  agent.spec?.mcpServers.push(
    create(AgentMcpServerSchema, { name: "reports", url: REPORTS_URL }),
  );
  return agentProfileScene("owner", {
    agent,
    parts: {
      ...LOADED_READS,
      toolsRefusal: new ConnectError(
        "ledger didn't answer within 30 seconds; it may be down",
        Code.DeadlineExceeded,
      ),
    },
  });
}

/**
 * The bare agent with its computer off and two skills, one of them with
 * scripts it can't run without a computer: the save's warning sits on
 * that skill. The drawing shows the loaded agent with its computer off,
 * which no save accepts (its hooks, Environment and Claude harness need
 * one), so the scene is an agent a save does accept.
 */
export function agentSkillWarningScene(): Drawing {
  const agent = clone(AgentSchema, LEDGER_AGENT);
  agent.spec = create(AgentSpecSchema, {
    description: LEDGER_AGENT.spec?.description ?? "",
    instructions: LEDGER_AGENT.spec?.instructions ?? "",
    computer: Computer.NONE,
    harness: Harness.STIGMER,
    skillRefs: ["chart-of-accounts", "month-end-close"].map((slug) =>
      reference(ApiResourceKind.skill, slug),
    ),
  });
  agent.status = create(AgentStatusSchema, {
    audit: agent.status?.audit,
    warnings: [
      create(AgentWarningSchema, {
        kind: "skill-scripts",
        skill: "month-end-close",
        message:
          "skill 'month-end-close' has scripts this agent can't run without a computer; it can still read them",
      }),
    ],
  });
  return agentProfileScene("owner", { agent, parts: { skills: SKILLS } });
}
