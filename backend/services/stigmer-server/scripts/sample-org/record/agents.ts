// The sample organization's agents as the approved design draws them: the
// ledger reviewer's parts, each of its versions as a whole definition with
// who saved it, when and why, the twelve-version and sixty-version
// histories, the variance reporter, and the organization's library they
// name. Ported from the design's Overview and Versions scripts (AGENTS,
// ORG, VDEF, VMETA, twelveDefs, INV_INSTR), so a version's "what changed"
// is worked out from two definitions by the server, never typed.
// Domain: development tool (the sample organization).
import { RECORD_NOW, isoDay } from "./quality.js";

const DAY = 864e5;

export const LEDGER_LONG =
  "## Your job\nYou review Acme's ledger at month end. Read every entry for the month, check each expense against the chart of accounts, and propose an adjustment for anything coded to the wrong account.\n\n## How you work\n1. List the month's entries with the ledger tools.\n2. For each expense, find its account in the chart of accounts.\n3. If the account does not fit the vendor or the description, look the vendor up in the ERP.\n4. Write each proposed adjustment: the entry, the account it is in, the account it belongs in, and one line on why.\n\n## Rules\n- Never post an adjustment yourself. Propose it and ask first.\n- Adjustments under MATERIALITY_USD are listed, not proposed.\n- Use the fiscal year that starts on FISCAL_YEAR_START.\n- Do not change entries from a closed month.\n\n## When to ask first\n- The vendor is new, or the ERP has no record of it.\n- One adjustment would move more than 5% of an account's month.\n- Two accounts would fit equally well.\n\n## What you hand back\nA file named adjustments.md: a two-sentence summary, then one table of every proposed adjustment, largest first.";
export const LEDGER_INSTR =
  "You review the organization's ledger. Read the month's entries, check each expense against the chart of accounts, and propose an adjustment for anything coded to the wrong account. Never post an adjustment without asking first.";
export const VAR_INSTR =
  "You review a customer's quarterly ledger. Each row has an account,\nits budget and its actual amount.\n\nFor every account, work out the variance (actual minus budget), in\nmoney and as a percentage of the budget. Flag each account that is\nmore than 10% over or under budget, and say in one line what could\nexplain it.\n\nHand back the report as a file named variance-report.md: a\ntwo-sentence summary, then one table of every account, flagged\naccounts first.";
const HOOK_AFTER_CMD =
  'if ! grep -q "Total" reports/summary.md; then\n  echo "The summary has no Total line. Add one." >&2\n  exit 2\nfi';

export const L7 = LEDGER_LONG;
const ASK_BLOCK =
  "\n\n## When to ask first\n- The vendor is new, or the ERP has no record of it.\n- One adjustment would move more than 10% of an account's month.\n- Two accounts would fit equally well.";
export const I5 = L7.replace("more than 5% of", "more than 10% of");
export const I2 = I5.replace(ASK_BLOCK, "");
export const I8 = L7.replace(
  "- Never post an adjustment yourself. Propose it and ask first.",
  "- Post an adjustment under $200 yourself. Propose larger ones and ask first.",
);
export const I9 = I8.replace(
  "Propose larger ones and ask first.",
  "Propose larger ones and ask first.\n- Name the entry's ID in every proposal.",
);

/** A person of the record: the shown name (empty for a machine's key, shown by its address) and their address's local part. */
export interface RecordPerson {
  readonly name: string;
  readonly local: string;
  readonly org: "acme" | "globex";
  readonly role: "admin" | "editor" | "viewer";
}

/** Everyone the design names. Ada is Acme's admin; build and deploy are the keys CI saves with; Hedy is Globex's. */
export const PEOPLE: Readonly<Record<string, RecordPerson>> = {
  ada: {
    name: "Ada Lovelace",
    local: "ada.lovelace",
    org: "acme",
    role: "admin",
  },
  grace: {
    name: "Grace Hopper",
    local: "grace.hopper",
    org: "acme",
    role: "editor",
  },
  katherine: {
    name: "Katherine Johnson",
    local: "katherine.johnson",
    org: "acme",
    role: "editor",
  },
  reader: {
    name: "Dorothy Vaughan",
    local: "dorothy.vaughan",
    org: "acme",
    role: "viewer",
  },
  build: { name: "", local: "build", org: "acme", role: "editor" },
  deploy: { name: "", local: "deploy", org: "acme", role: "editor" },
  hedy: {
    name: "Hedy Lamarr",
    local: "hedy.lamarr",
    org: "globex",
    role: "admin",
  },
};

/** A run default as drawn: [label, value]. */
export type RunRow = readonly [string, string];

const LOADED_RUN: readonly RunRow[] = [
  ["Engine", "Claude Agent"],
  ["Model", "Claude Sonnet 4.6"],
  ["Speed", "Standard"],
  ["Thinking", "On"],
  ["Cost cap", "$2.00 a message"],
];
const RUN1: readonly RunRow[] = [
  ["Engine", "Claude Agent"],
  ["Model", "Claude Sonnet 4.5"],
];
const RUN4: readonly RunRow[] = [
  ["Engine", "Claude Agent"],
  ["Model", "Claude Sonnet 4.6"],
];
const RUN8: readonly RunRow[] = LOADED_RUN.map(
  ([k, v]) =>
    [
      k,
      k === "Thinking" ? "Off" : k === "Cost cap" ? "$0.50 a message" : v,
    ] as const,
);

/** A variable the agent declares: a secret found in a vault, or a plain setting with its value. */
export interface RecordVar {
  readonly k: string;
  readonly secret?: boolean;
  readonly v?: string;
  readonly d: string;
  readonly from?: string;
  readonly optional?: boolean;
}

/** A hook the agent declares: which tool, which path, what it does. */
export interface RecordHook {
  readonly tool: string;
  readonly match: string;
  readonly does: "stops it" | "asks a person first" | "runs your command";
  readonly why?: string;
  readonly after?: boolean;
  readonly cmd?: string;
}

/** The fully loaded ledger reviewer's parts: every version names a subset of them. */
export const LOADED = {
  name: "Ledger reviewer",
  slug: "ledger-reviewer",
  desc: "Reads the month's ledger, finds miscoded expenses and asks before it posts an adjustment.",
  plugins: [
    {
      name: "ledger-tools",
      skills: [
        "reconcile-bank-feed",
        "accrual-check",
        "fx-revaluation",
        "vendor-lookup",
      ],
      servers: ["erp"],
      hooks: 1,
      agents: 0,
      needs: 1,
    },
    {
      name: "month-end",
      skills: ["close-checklist", "flux-analysis", "journal-entry-format"],
      servers: [],
      hooks: 0,
      agents: 1,
      needs: 0,
    },
    {
      name: "audit-trail",
      skills: ["sox-evidence"],
      servers: [],
      hooks: 1,
      agents: 0,
      needs: 0,
    },
  ],
  servers: [
    { name: "ledger", url: "https://ledger.acme.example/mcp", signed: true },
    { name: "banking", url: "https://bank.acme.example/mcp", signed: false },
  ],
  subagents: [
    {
      name: "receipt-matcher",
      d: "Matches each card transaction to its receipt and flags the ones with none.",
    },
    {
      name: "vendor-checker",
      d: "Checks a new vendor against the approved list before the first payment.",
    },
  ],
  only: [
    "Read",
    "Grep",
    "Glob",
    "Write",
    "mcp__ledger__*",
    "mcp__banking__get_balance",
    "mcp__banking__list_transactions",
    "mcp__plugin_ledger-tools_erp",
  ],
  never: ["mcp__ledger__post_adjustment"],
  env: {
    name: "finance-tools",
    d: "Python 3.12 with pandas; may reach ledger.acme.example and bank.acme.example",
  },
  run: LOADED_RUN,
  vars: [
    {
      k: "LEDGER_API_TOKEN",
      secret: true,
      d: "Reads and proposes entries on the ledger server.",
    },
    {
      k: "BANK_CLIENT_SECRET",
      secret: true,
      d: "Signs the banking server's read-only calls.",
    },
    {
      k: "ERP_API_TOKEN",
      secret: true,
      d: "Looks vendors up in the ERP.",
      from: "ledger-tools",
    },
    {
      k: "FISCAL_YEAR_START",
      v: "04-01",
      d: "The month and day the fiscal year begins.",
    },
    {
      k: "MATERIALITY_USD",
      v: "500",
      d: "Adjustments under this are listed, not proposed.",
    },
    {
      k: "REPORT_FORMAT",
      v: "markdown",
      d: "How the month's findings are handed back.",
      optional: true,
    },
  ] as readonly RecordVar[],
  hooks: [
    {
      tool: "Write",
      match: "closed-months/**",
      does: "stops it",
      why: "Closed months are not changed.",
    },
    {
      tool: "mcp__ledger__propose_adjustment",
      match: "",
      does: "asks a person first",
      why: "A person checks each proposal before it is sent.",
    },
    {
      tool: "Edit",
      after: true,
      match: "reports/summary.md",
      does: "runs your command",
      cmd: HOOK_AFTER_CMD,
    },
  ] as readonly RecordHook[],
} as const;

/** One version's whole definition: which of the loaded agent's parts it holds. */
export interface VersionDef {
  readonly instr: string;
  readonly skills: readonly string[];
  readonly plugins: readonly string[];
  readonly servers: readonly string[];
  /** Subagent name → "latest" or "its version N". */
  readonly subs: Readonly<Record<string, string>>;
  readonly only: readonly string[];
  readonly never: readonly string[];
  readonly computer: boolean;
  readonly env: boolean;
  readonly run: readonly RunRow[] | null;
  readonly vars: readonly string[];
  readonly hooks: readonly number[];
}

/** Who saved a version, on which record day (and time), and the note they left. */
export interface VersionMeta {
  readonly d: string;
  readonly by: string;
  readonly at?: string;
  readonly note?: string;
}

const V1: VersionDef = {
  instr: LEDGER_INSTR,
  skills: ["chart-of-accounts"],
  plugins: [],
  servers: ["ledger"],
  subs: {},
  only: ["Read", "Grep", "mcp__ledger__*"],
  never: [],
  computer: false,
  env: false,
  run: RUN1,
  vars: ["LEDGER_API_TOKEN"],
  hooks: [],
};
const V2: VersionDef = {
  ...V1,
  instr: I2,
  skills: ["chart-of-accounts", "month-end-close", "expense-policy"],
  never: ["mcp__ledger__post_adjustment"],
  hooks: [1],
  vars: ["LEDGER_API_TOKEN", "FISCAL_YEAR_START", "MATERIALITY_USD"],
};
const V3: VersionDef = {
  ...V2,
  plugins: ["ledger-tools"],
  computer: true,
  env: true,
  only: [
    "Read",
    "Grep",
    "Glob",
    "Write",
    "mcp__ledger__*",
    "mcp__plugin_ledger-tools_erp",
  ],
};
const V4: VersionDef = {
  ...V3,
  plugins: ["ledger-tools", "month-end", "audit-trail"],
  skills: [...V3.skills, "capitalization-rules"],
  hooks: [0, 1],
  run: RUN4,
  subs: { "receipt-matcher": "its version 2" },
};
const V5: VersionDef = { ...V4, instr: I5 };
const V6: VersionDef = {
  ...V5,
  servers: ["ledger", "banking"],
  only: LOADED.only,
  vars: [...V5.vars, "BANK_CLIENT_SECRET"],
  subs: { "receipt-matcher": "its version 2", "vendor-checker": "latest" },
};
const V7: VersionDef = {
  ...V6,
  instr: L7,
  hooks: [0, 1, 2],
  vars: [...V6.vars, "REPORT_FORMAT"],
  run: LOADED_RUN,
  subs: { "receipt-matcher": "latest", "vendor-checker": "latest" },
};
const V8: VersionDef = { ...V7, instr: I8, never: [], run: RUN8 };
const V9: VersionDef = { ...V8, instr: I9 };

/** The ledger reviewer's versions, 1 to 9 (9 is the one saved while someone else edited: Versions' conflict). */
export const VDEF: readonly VersionDef[] = [V1, V2, V3, V4, V5, V6, V7, V8, V9];
/** Version 8 as the walk's "fixed" story makes it: version 7 with the invoice-date rule. */
export const FIX8: VersionDef = {
  ...V7,
  instr: L7.replace(
    "- Do not change entries from a closed month.",
    "- Do not change entries from a closed month.\n- Give each vendor credit the date on the vendor's invoice, as the lookup shows it.",
  ),
};

/** Who saved each of versions 1 to 9, as VDEF lists them. */
export const VMETA: readonly VersionMeta[] = [
  { d: "2026-02-03", by: "ada" },
  { d: "2026-03-10", by: "ada" },
  {
    d: "2026-04-20",
    by: "build",
    note: "From git: agents/ledger-reviewer.yaml at 4f2c91e",
  },
  { d: "2026-05-18", by: "grace" },
  { d: "2026-06-12", by: "ada" },
  { d: "2026-06-30", by: "ada", note: "Add the banking server, read-only" },
  { d: "2026-07-09", by: "ada" },
  {
    d: "2026-07-16",
    by: "grace",
    note: "Cheaper settings for month-end. It posts small fixes itself now.",
  },
  { d: "2026-07-20", by: "grace", at: "10:58" },
];

const XRULES = [
  "- Name the entry's ID in every proposal.",
  "- Round every amount to the cent.",
  "- Say which month each entry belongs in.",
  "- Quote the vendor's name as the ERP spells it.",
  "- List entries you skipped, and why.",
  "- Put the largest adjustment first.",
];

/** Twelve versions, all used in 90 days: Quality's "A lot of everything" and Versions' "twelve". */
export function twelveDefs(): VersionDef[] {
  const defs: VersionDef[] = [];
  let d: VersionDef = { ...V7 };
  for (let n = 1; n <= 12; n++) {
    if (n > 1) {
      let next: VersionDef = { ...d };
      if (n % 2 === 0) {
        const [head = "", tail = ""] = [
          L7.split("\n\n## When to ask first")[0],
          L7.split("## When to ask first")[1],
        ];
        const rules = [
          "- Do not change entries from a closed month.",
          ...XRULES.slice(0, n / 2),
        ].join("\n");
        next = {
          ...next,
          instr: `${head.replace("- Do not change entries from a closed month.", rules)}\n\n## When to ask first${tail}`,
        };
      }
      if (n === 3) next = { ...next, skills: [...next.skills, "vendor-terms"] };
      if (n === 5)
        next = {
          ...next,
          run: (next.run ?? []).map(
            ([k, v]) => [k, k === "Model" ? "Claude Opus 4.6" : v] as const,
          ),
        };
      if (n === 7) next = { ...next, hooks: [0, 1] };
      if (n === 8)
        next = {
          ...next,
          vars: next.vars.filter((k) => k !== "REPORT_FORMAT"),
        };
      if (n === 9) next = { ...next, run: LOADED_RUN };
      if (n === 11) next = { ...next, subs: { "receipt-matcher": "latest" } };
      d = next;
    }
    defs.push(d);
  }
  return defs;
}

/** Who saved each of the twelve versions, on the days Quality's busy history applies them. */
export function twelveMeta(
  applied: Readonly<Record<number, string>>,
): VersionMeta[] {
  const notes: Record<number, string> = {
    4: "From git: agents/ledger-reviewer.yaml at 9be20d4",
    5: "Try Opus for the close",
    9: "Back to Sonnet: Opus cost too much",
    12: "From git: agents/ledger-reviewer.yaml at c03a7f1",
  };
  return Array.from({ length: 12 }, (_, i) => {
    const n = i + 1;
    const note = notes[n];
    return {
      d: applied[n] ?? "",
      by: n % 4 === 0 ? "build" : n % 3 === 0 ? "grace" : "ada",
      ...(note === undefined ? {} : { note }),
    };
  });
}

/** The invoice matcher's sixty versions, each pushed from git by the deploy key: Versions' "sixty". */
export function sixtyVersions(): {
  readonly defs: VersionDef[];
  readonly meta: VersionMeta[];
} {
  const defs: VersionDef[] = [];
  const meta: VersionMeta[] = [];
  for (let n = 1; n <= 60; n++) {
    defs.push({
      ...V1,
      instr: `Match each invoice against its purchase order.\n\nFor every line, check the quantity, the unit price and the total.\nList every line that differs by more than $${(n % 7) + 1} or ${(n % 3) + 1} units.\nHand back one table: the invoice line, the order line and the difference.`,
      skills: ["purchase-orders"],
      servers: ["ledger"],
      only: ["Read", "mcp__ledger__*"],
      vars: ["LEDGER_API_TOKEN"],
      run: RUN4,
    });
    meta.push({
      d: isoDay(RECORD_NOW - (60 - n) * 2.9 * DAY),
      by: "deploy",
      note: `From git: agents/invoice-matcher.yaml at ${((n * 40503) >>> 0).toString(16).padStart(7, "0").slice(0, 7)}`,
    });
  }
  return { defs, meta };
}

/** The organization's library: what its agents name, each with the line its list shows. */
export const LIBRARY = {
  skills: [
    [
      "chart-of-accounts",
      "How Acme numbers its accounts and what belongs in each.",
    ],
    ["month-end-close", "The close, step by step, with who signs off."],
    ["expense-policy", "What staff may claim, and the limits."],
    ["capitalization-rules", "When a purchase is an asset, not an expense."],
    [
      "spreadsheet-export",
      "Hands back a table as a .csv file anyone can open.",
    ],
    ["tax-codes", "Acme's tax codes by country."],
    [
      "vendor-onboarding",
      "What a new vendor must send before the first payment.",
    ],
    ["vendor-terms", "Each vendor's payment terms."],
    ["purchase-orders", "How a purchase order is read, line by line."],
  ],
  plugins: [
    [
      "ledger-tools",
      "Brings 4 skills · 1 MCP server · 1 hook · needs 1 secret",
    ],
    ["month-end", "Brings 3 skills · 1 agent"],
    ["audit-trail", "Brings 1 skill · 1 hook"],
    ["github-review", "Brings 2 skills · 1 MCP server · needs 1 secret"],
    ["slack-notify", "Brings 1 MCP server · needs 1 secret"],
  ],
  envs: [
    [
      "finance-tools",
      "Python 3.12 with pandas; may reach ledger.acme.example and bank.acme.example",
    ],
    ["data-science", "Python with numpy and scikit-learn; open internet"],
  ],
} as const;

/** A row of the agents list: name, slug, line, who made it, and the record day it was made. */
export interface ListAgent {
  readonly name: string;
  readonly slug: string;
  readonly desc: string;
  readonly by: string;
  readonly d: string;
  readonly priv?: boolean;
}

const dayBefore = (days: number): string => isoDay(RECORD_NOW - days * DAY);
const byName = (name: string): string =>
  Object.entries(PEOPLE).find(([, p]) => p.name === name)?.[0] ?? "ada";

/** The list's eight agents (LIST), with the record day each "3 days ago" or "Jul 11" names. */
export const LIST: readonly ListAgent[] = (
  [
    [
      "Ledger reviewer",
      "ledger-reviewer",
      LOADED.desc,
      "Ada Lovelace",
      dayBefore(3),
    ],
    [
      "Refund checker",
      "refund-checker",
      "Checks each refund against the policy and drafts the reply.",
      "Grace Hopper",
      dayBefore(5),
    ],
    [
      "Variance Reporter",
      "variance-reporter",
      "Turns a customer's ledger into a variance report.",
      "Ada Lovelace",
      "2026-07-11",
    ],
    [
      "Support triage",
      "support-triage",
      "Reads each new support ticket, labels it, and drafts a first reply for a person to send.",
      "Grace Hopper",
      "2026-07-06",
    ],
    [
      "Contract notes",
      "contract-notes",
      "Keeps a private list of what each contract promised.",
      "Ada Lovelace",
      "2026-07-02",
      true,
    ],
    [
      "Data analyst",
      "data-analyst",
      "You answer the data team's questions from its reports and its API.",
      "Katherine Johnson",
      "2026-06-29",
    ],
    [
      "Receipt matcher",
      "receipt-matcher",
      "Matches each card transaction to its receipt and flags the ones with none.",
      "Katherine Johnson",
      "2026-06-16",
    ],
    [
      "Release notes",
      "release-notes",
      "Turns a week's merged pull requests into release notes in the team's voice.",
      "Grace Hopper",
      "2026-05-21",
    ],
  ] as const
).map(([name, slug, desc, by, d, priv]) => ({
  name,
  slug,
  desc,
  by: byName(by),
  d,
  ...(priv === true ? { priv: true } : {}),
}));

/** The sixteen older agents that make "24 agents": two pages of twenty. */
export const OLDER: readonly ListAgent[] = (
  [
    [
      "Invoice Matcher",
      "Matches an invoice against its purchase order and lists every line that differs.",
      "2026-05-17",
    ],
    [
      "Vendor checker",
      "Checks a new vendor against the approved list before the first payment.",
      "2026-05-13",
    ],
    [
      "Policy answers",
      "Answers staff questions about the expense policy.",
      "2026-05-09",
    ],
    [
      "Onboarding guide",
      "Walks a new hire through their first week.",
      "2026-05-05",
    ],
    [
      "Meeting notes",
      "Turns a transcript into decisions and who does what.",
      "2026-05-01",
    ],
    [
      "Tax code finder",
      "Finds the tax code for a line by country.",
      "2026-04-27",
    ],
    [
      "Churn watcher",
      "Lists the accounts whose use fell this month.",
      "2026-04-23",
    ],
    ["Press summary", "Sums up the day's mentions of Acme.", "2026-04-19"],
    [
      "Bug sorter",
      "Groups new bug reports by the part they touch.",
      "2026-04-15",
    ],
    [
      "Price checker",
      "Compares list prices with last quarter's.",
      "2026-04-11",
    ],
    [
      "Travel approver",
      "Checks a trip against the travel policy.",
      "2026-04-07",
    ],
    [
      "Standup digest",
      "Sums up each team's standup in five lines.",
      "2026-04-03",
    ],
    [
      "Lease reader",
      "Pulls dates and rent steps out of a lease.",
      "2026-03-30",
    ],
    [
      "Survey reader",
      "Groups survey answers by what they ask for.",
      "2026-03-26",
    ],
    [
      "Payroll checker",
      "Flags a pay run that moved more than 5%.",
      "2026-03-22",
    ],
    ["Docs helper", "Answers questions from the product docs.", "2026-03-18"],
  ] as const
).map(([name, desc, d], i) => ({
  name,
  slug: name.toLowerCase().replace(/ /g, "-"),
  desc,
  d,
  by: ["ada", "grace", "katherine"][i % 3] ?? "ada",
}));

/** The variance reporter as onboarding makes it: Bash blocked, no computer. */
export const VARIANCE = {
  name: "Variance Reporter",
  slug: "variance-reporter",
  desc: "Turns a customer's ledger into a variance report.",
  instr: VAR_INSTR,
  never: ["Bash"],
} as const;

/** The agent Acme's ledger reviewer is a subagent of, and Globex's. */
export const LISTERS = [
  {
    org: "acme",
    name: "Month-end close",
    slug: "month-end-close",
    by: "grace",
    pin: 6,
    d: "2026-07-02",
    desc: "Runs the close checklist and hands each ledger question to the ledger reviewer.",
  },
  {
    org: "globex",
    name: "Globex controller",
    slug: "globex-controller",
    by: "hedy",
    pin: 7,
    d: "2026-07-10",
    desc: "Globex's own close; hands ledger questions to Acme's ledger reviewer.",
  },
] as const;
