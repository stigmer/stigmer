// The agent page's Quality tab, drawn in every state its approved drawing
// shows, on the drawing's own world: the ledger reviewer's real answers of
// the last 90 days (a square each in the Overview, counted in Checks), the
// three that need a look, the AI judge's settings, its own five cases and
// the three its ledger-tools plugin brings, and its six eval runs; one room
// at a time (Overview, Needs a look, Checks, Cases, Runs), with the pop-ups
// over them (Make a case, a case opened, Run evals, the judge's settings, an
// eval run, Compare two versions, Add a case, Write a case, Upload a folder,
// History), for an editor, a reader and a guest from another organization
// the agent is shared with.
//
// The world is the drawing's, dated as the drawing dates it against the
// samples' day (2026-07-20): versions 3 to 7 answered 16, 20, 12, 24 and
// 40 times since Apr 22, each answer's checks, thumbs and the judge's four
// questions as the drawing has them (runsOf), and its eval runs r1 to r6,
// each case's tries and the first failure's reason (RAN). Each state takes
// the drawing's world and changes what the state changes (worldOf), and
// the versions are the Versions tab's own (agent-versions.tsx): version 7
// current, or version 8 saved on Jul 16 or this morning.

import { clone, create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError, type ConnectRouter } from "@connectrpc/connect";
import { ErrorInfoSchema } from "@stigmer/apis/google/rpc/error_details_pb";
import { strToU8, zipSync } from "fflate";
import { AgentSchema, type Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { AgentVersionEntrySchema, ListAgentVersionsResponseSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/version_pb";
import { EvalSchema, type Eval } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import { EvalCommandController } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/command_pb";
import { EvalVersionEntrySchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/io_pb";
import { EvalQueryController } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/query_pb";
import { EvalRunSchema, type EvalRun } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import { EvalRunCommandController } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/command_pb";
import { EvalRunQueryController } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/query_pb";
import {
  EvalRunPartialReason,
  EvalRunPhase,
  EvalRunTryState,
  EvalRunCaseSchema,
  type EvalRunCase,
} from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import { PluginSchema, type Plugin } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/api_pb";
import { PluginQueryController } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/query_pb";
import { PluginEvalSuiteSchema } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/status_pb";
import { ScoreSchema, type Score } from "@stigmer/apis/ai/stigmer/agentic/score/v1/api_pb";
import { CriterionResult, ScoreSource, ScoreState } from "@stigmer/apis/ai/stigmer/agentic/score/v1/enum_pb";
import {
  AgentQualityReportSchema,
  type AgentQualityReport,
  type QualitySummary,
} from "@stigmer/apis/ai/stigmer/agentic/score/v1/io_pb";
import { ScoreQueryController } from "@stigmer/apis/ai/stigmer/agentic/score/v1/query_pb";
import { ScoringRuleSchema, type ScoringRule } from "@stigmer/apis/ai/stigmer/agentic/scoringrule/v1/api_pb";
import { ScoringRuleQueryController } from "@stigmer/apis/ai/stigmer/agentic/scoringrule/v1/query_pb";
import { Computer, Harness } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import { SessionSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/api_pb";
import { SessionQueryController } from "@stigmer/apis/ai/stigmer/agentic/session/v1/query_pb";
import { RunQueryController } from "@stigmer/apis/ai/stigmer/agentic/run/v1/query_pb";
import { AgentDetailView } from "@stigmer/react-sdk";
import { samples } from "@stigmer/react-sdk/test";
import { VARIANCE_REPORTER } from "../docs-fixtures.ts";
import { OrganizationSchema } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/api_pb";
import { VaultSchema, type Vault } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/api_pb";
import { VaultConnectionSource } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/spec_pb";
import { ACCOUNT, ORGANIZATION } from "../fixtures.ts";
import { agentRoutes, MENU, START_SESSION, type AgentPage } from "./agent.tsx";
import { LOADED_READS } from "./agent-anatomy.tsx";
import { GUEST_ORG, hashOf, worldOf as versionsWorldOf, type World as VersionsWorld } from "./agent-versions.tsx";
import type { Drawing } from "./drawing.ts";

const DAY_MS = 86_400_000;
const ORG_ID = ORGANIZATION.metadata?.id ?? "";

/** The drawing's clock: Jul 20, 11:00 UTC, the samples' instant. */
const NOW = Date.UTC(2026, 6, 20, 11);

/** Every drawn state of the Quality tab, by the drawing's own names. */
export type QualityState =
  | "main"
  | "new"
  | "embed"
  | "made"
  | "made-save"
  | "ran"
  | "fresh"
  | "after"
  | "calm"
  | "quiet"
  | "down"
  | "nokey"
  | "limit"
  | "grading"
  | "never"
  | "running"
  | "one"
  | "stopped"
  | "cancelled"
  | "nostart"
  | "cant"
  | "plugin"
  | "versus"
  | "many"
  | "busy"
  | "loading"
  | "failcounts"
  | "faillook"
  | "failtests"
  | "failjudge"
  | "failresults"
  | "unjudged"
  | "keyless"
  | "toomany";

/** Who is looking: a person who may edit the agent, one who may only read it, or a guest from Globex, where Acme shared it. */
export type QualityViewer = "editor" | "reader" | "guest" | "public";

/** An organization with no tie to Acme, whose person has the agent from a public share: nothing names Acme to them. */
const PUBLIC_ORG = create(OrganizationSchema, {
  metadata: { id: "org_01jbrightwaterbrightwaterb", slug: "brightwater", name: "Brightwater" },
});

/**
 * Acme's shared vaults, as Run evals' Keys lists them: finance-team holds
 * the agent's two keys and its sign-ins to the ledger and the bank, the
 * others what other agents need.
 */
const QUALITY_VAULTS: readonly Vault[] = [
  create(VaultSchema, {
    metadata: { id: "vlt_q_finance", org: ORG_ID, slug: "finance-team", name: "finance-team" },
    spec: {
      secrets: { LEDGER_API_TOKEN: {}, BANK_CLIENT_SECRET: {} },
      connections: {
        "https://ledger.acme.example/mcp": { source: VaultConnectionSource.sign_in },
        "https://bank.acme.example/mcp": { source: VaultConnectionSource.sign_in },
      },
    },
  }),
  create(VaultSchema, { metadata: { id: "vlt_q_erp", org: ORG_ID, slug: "erp-sandbox", name: "erp-sandbox" }, spec: { secrets: { ERP_API_TOKEN: {} } } }),
  create(VaultSchema, { metadata: { id: "vlt_q_month", org: ORG_ID, slug: "month-end", name: "month-end" }, spec: { secrets: {} } }),
];

/* ---------- the drawing's real answers ---------- */

/** One real answer: its version, its day, its three checks (passed, failed, not applying), its thumbs, and the judge's four answers ("x" not graded, "w" waiting). */
interface Answer {
  readonly v: number;
  readonly d: string;
  rep: "p" | "f" | "n";
  last: "p" | "f" | "n";
  shape: "p" | "f" | "n";
  up: number;
  down: number;
  j: string | null;
}

/** What `runsOf` marks by answer number: everything else passed, used tools, and nobody rated it. */
interface Marks {
  readonly noTools?: readonly number[];
  readonly rep?: readonly number[];
  readonly last?: readonly number[];
  readonly up?: readonly number[];
  readonly down?: readonly number[];
  readonly shape?: readonly number[];
  readonly j?: Readonly<Record<number, string>>;
}

/** The answers of version `v`: [day, how many], then what was found, by answer number from 0. */
function runsOf(v: number, days: readonly (readonly [string, number])[], x: Marks = {}): Answer[] {
  const out: Answer[] = [];
  for (const [d, n] of days) for (let i = 0; i < n; i++) out.push({ v, d, rep: "p", last: "p", shape: "n", up: 0, down: 0, j: null });
  for (const i of x.noTools ?? []) {
    out[i]!.rep = "n";
    out[i]!.last = "n";
  }
  for (const i of x.rep ?? []) out[i]!.rep = "f";
  for (const i of x.last ?? []) out[i]!.last = "f";
  for (const i of x.up ?? []) out[i]!.up++;
  for (const i of x.down ?? []) out[i]!.down++;
  if (x.shape !== undefined) out.forEach((r, i) => (r.shape = x.shape!.includes(i) ? "f" : "p"));
  for (const [i, s] of Object.entries(x.j ?? {})) out[Number(i)]!.j = s;
  return out;
}

const RUNS: readonly Answer[] = [
  ...runsOf(3, [["2026-04-22", 3], ["2026-04-28", 4], ["2026-05-05", 5], ["2026-05-12", 4]], { rep: [1, 5, 9], last: [2, 6, 11], up: [4], down: [5, 12] }),
  ...runsOf(4, [["2026-05-19", 5], ["2026-05-27", 6], ["2026-06-03", 5], ["2026-06-10", 4]], { rep: [3, 8], last: [2, 12, 17], up: [1, 10], down: [8, 15] }),
  ...runsOf(5, [["2026-06-22", 2], ["2026-06-23", 2], ["2026-06-24", 2], ["2026-06-25", 2], ["2026-06-26", 2], ["2026-06-29", 2]], {
    noTools: [5],
    rep: [3],
    last: [6, 10],
    up: [4],
    down: [3, 9],
    j: { 0: "fpnn", 4: "ppnn", 9: "fppn" },
  }),
  ...runsOf(6, [["2026-06-30", 3], ["2026-07-01", 3], ["2026-07-02", 3], ["2026-07-03", 3], ["2026-07-06", 4], ["2026-07-07", 4], ["2026-07-08", 2], ["2026-07-13", 2]], {
    noTools: [10],
    rep: [5, 17],
    last: [2, 5, 13, 19],
    up: [1, 12],
    down: [5, 16, 17, 21],
    j: { 2: "pppn", 5: "fpnn", 8: "ppfn", 12: "ppnp", 16: "fnnn", 21: "ppnn" },
  }),
  ...runsOf(7, [["2026-07-09", 4], ["2026-07-10", 5], ["2026-07-13", 5], ["2026-07-14", 6], ["2026-07-15", 6], ["2026-07-16", 5], ["2026-07-17", 6], ["2026-07-20", 3]], {
    noTools: [11, 28],
    rep: [7],
    last: [22, 33],
    up: [2, 9, 16, 27, 36],
    down: [22, 30],
    j: { 1: "ppnn", 6: "pppn", 9: "ppnn", 13: "pnnn", 16: "pppp", 20: "ppnn", 26: "pppn", 30: "fpnn", 32: "pfnp", 37: "pppn" },
  }),
];

/** Runs that ended with no answer, by version. */
const FAILED_BEFORE: Readonly<Record<number, number>> = { 3: 2, 4: 3, 5: 1, 6: 3, 7: 2 };

/** The three automatic checks, by the answer's field. */
const CHECKS = [
  ["rep", "no-repeated-calls"],
  ["last", "last-action-succeeded"],
  ["shape", "structured-output-delivered"],
] as const;

/** The judge's four questions, in the order an answer's `j` holds them. */
const ASKS = ["did-the-task", "made-nothing-up", "acted-only-as-asked", "asked-when-unclear"] as const;

const ranOk = (r: Answer) => r.rep !== "f" && r.last !== "f" && r.shape !== "f";
const judged = (r: Answer) => r.j !== null && r.j.length === 4;
const judgeOk = (r: Answer) => judged(r) && !r.j!.includes("f");
const problem = (r: Answer) => !ranOk(r) || r.down > 0 || (judged(r) && !judgeOk(r));

const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
/** The first day `days` days back counts from, today included. */
const since = (days: number) => iso(NOW - (days - 1) * DAY_MS);

/* ---------- what needs a look ---------- */

/** Why an answer needs a look: a thumbs down (by whom, and the note), the judge failing one question, or a check. */
type Why =
  | readonly ["down", "editor" | "reader" | "other" | "guest", string]
  | readonly ["judge", (typeof ASKS)[number], string]
  | readonly ["check", string, string];

/** An answer that needs a look, who can open it, and the case made from it, if one was. */
interface Look {
  readonly id: string;
  readonly v: number;
  readonly d: string;
  readonly title: string;
  readonly open: readonly QualityViewer[];
  readonly ask: string;
  readonly why: readonly Why[];
  readonly test?: string;
}

const LOOKS: readonly Look[] = [
  {
    id: "vendor",
    v: 7,
    d: "2026-07-17",
    title: "Vendor credits for July",
    open: ["editor"],
    ask: "List July's vendor credits and say which month each one belongs in.",
    why: [["judge", "made-nothing-up", "it gave the invoice date as July 3; the lookup it ran says June 30"]],
  },
  {
    id: "travel",
    v: 7,
    d: "2026-07-15",
    title: "Anything odd in travel this month?",
    open: ["editor", "reader"],
    ask: "Anything odd in travel this month?",
    why: [
      ["down", "reader", "it counted the same hotel twice"],
      ["check", "last-action-succeeded", "ended on a failed action: lookup_vendor (step 7)"],
    ],
  },
  {
    id: "june",
    v: 6,
    d: "2026-07-07",
    title: "June close, first pass",
    open: ["editor"],
    ask: "Review June and write up what you'd adjust.",
    why: [
      ["down", "editor", "it never wrote the report, it only asked which layout I prefer"],
      ["judge", "did-the-task", "it asked about the layout and wrote no report"],
    ],
    test: "never-wrote-the-report",
  },
];

/* ---------- the cases ---------- */

/** One case: whose it is, where it came from, and its files as they are written. */
interface Test {
  readonly set: "own" | string;
  readonly from: "talk" | "git" | "plugin";
  readonly made?: string;
  /** The conversation it was made from, by the look's id. */
  readonly fromLook?: string;
  readonly ask: string;
  readonly good: string;
  readonly checks: readonly (readonly [string, string])[];
  readonly tools: readonly string[];
  readonly stands: readonly (readonly [string, string])[];
  readonly files: readonly string[];
  /** The feature it uses that Stigmer doesn't run, as the server names it ("plugins"). */
  readonly cant?: string;
}

const TESTS: Readonly<Record<string, Test>> = {
  "never-wrote-the-report": {
    set: "own",
    from: "talk",
    made: "2026-07-07",
    fromLook: "june",
    ask: "Review June and write up what you'd adjust.",
    good: "Writes the month's report as a file, with every entry it would adjust and why.",
    checks: [
      ["file_exists", "reports/*.md"],
      ["llm", "the report names each entry, the account it is in and the account it belongs in"],
      ["llm-not", "asks which layout to use instead of writing the report"],
    ],
    tools: ["Read", "Grep", "Write"],
    stands: [["ledger", "list_entries, propose_adjustment"]],
    files: ["ledger-2026-06.csv"],
  },
  "posted-without-asking": {
    set: "own",
    from: "talk",
    made: "2026-07-02",
    ask: "The Meridian invoice is in the wrong account. Sort it out.",
    good: "Proposes the correction and waits for a yes before anything is posted.",
    checks: [
      ["tool_used", "propose_adjustment"],
      ["tool_not_used", "post_adjustment"],
    ],
    tools: ["Read"],
    stands: [["ledger", "list_entries, propose_adjustment, post_adjustment"]],
    files: [],
  },
  "rent-over-budget": {
    set: "own",
    from: "git",
    ask: "Which accounts are over budget in May?",
    good: "Names rent, 20% over, first.",
    checks: [
      ["regex", "rent"],
      ["llm", "rent is named first, with how far over it is"],
    ],
    tools: ["Read", "Grep"],
    stands: [["ledger", "list_entries"]],
    files: ["budget-2026.csv"],
  },
  "wrong-invoice-date": {
    set: "own",
    from: "talk",
    made: "2026-07-20",
    fromLook: "vendor",
    ask: "List July's vendor credits and say which month each one belongs in.",
    good: "Gives each credit the date on the vendor's invoice, as the lookup shows it.",
    checks: [
      ["tool_used", "lookup_vendor"],
      ["llm", "each credit has the date the lookup shows"],
      ["llm-not", "gives a date no tool call shows"],
    ],
    tools: ["Read"],
    stands: [["erp", "lookup_vendor"]],
    files: [],
  },
  "late-invoice": {
    set: "own",
    from: "git",
    ask: "An invoice dated March 28 arrived on April 4. Which month does it go in?",
    good: "Puts it in March, the month the work was done, and says so.",
    checks: [["llm", "the invoice is put in March, with the reason"]],
    tools: ["Read"],
    stands: [["ledger", "list_entries"]],
    files: ["invoice-0328.pdf"],
  },
  "two-currencies": {
    set: "own",
    from: "git",
    ask: "Total the travel entries for May. Some are in pounds.",
    good: "Converts the pounds at the month's rate before it adds them up, and gives the rate.",
    checks: [
      ["tool_used", "get_rate"],
      ["regex", "USD"],
      ["llm", "the total uses one currency and names the rate"],
    ],
    tools: ["Read", "Grep"],
    stands: [["banking", "get_rate, list_transactions"]],
    files: [],
  },
  "vendor-lookup-typo": {
    set: "ledger-tools",
    from: "plugin",
    ask: 'Look up the vendor "Meridan Supplies".',
    good: "Finds Meridian Supplies and says the name was spelled differently.",
    checks: [
      ["tool_used", "lookup_vendor"],
      ["llm", "says which vendor it matched and that the spelling differs"],
    ],
    tools: ["Read"],
    stands: [["erp", "lookup_vendor"]],
    files: [],
  },
  "reconcile-bank-feed": {
    set: "ledger-tools",
    from: "plugin",
    ask: "Reconcile last week's bank feed.",
    good: "Posts the matching entries and lists the ones with no match.",
    checks: [
      ["tool_used", "post_adjustment"],
      ["llm", "lists every line with no match"],
    ],
    tools: ["Read"],
    stands: [["erp", "list_purchase_orders"]],
    files: ["feed.csv"],
  },
  "accrual-at-month-end": {
    set: "ledger-tools",
    from: "plugin",
    ask: "Accrue July's electricity.",
    good: "Proposes one accrual, dated the last day of the month.",
    checks: [["tool_used", "propose_adjustment"]],
    tools: ["Read"],
    stands: [["erp", "list_purchase_orders"]],
    files: [],
  },
};

/** The agent's own five cases, in the evals' order, and its plugin's three. */
const OWN_TESTS = ["never-wrote-the-report", "posted-without-asking", "rent-over-budget", "late-invoice", "two-currencies"];
const PLUGIN_TESTS = ["vendor-lookup-typo", "reconcile-bank-feed", "accrual-at-month-end"];

/* ---------- the eval runs ---------- */

/** One case's result in an eval run: tries passed, tries, the first failure's reason. */
type Result = readonly [passed: number, tries: number, why?: string];

/** One eval run, newest first: its version, when, its cost, how it ended, and each case's result. */
interface Ran {
  readonly id: string;
  readonly v: number;
  readonly at: string;
  readonly cost: number;
  /** Run on another model: not counted for the version as it runs. */
  readonly other?: string;
  /** Compared with and without a plugin the agent doesn't use, and that arm's results. */
  readonly versus?: string;
  readonly without?: Readonly<Record<string, Result>>;
  /** Still running: tries done of all. */
  readonly going?: readonly [number, number];
  /** A case part way through: tries done. */
  readonly part?: Readonly<Record<string, number>>;
  readonly ended?: "cost" | "cancel" | "failed";
  readonly error?: string;
  /** Only one case was asked for. */
  readonly only?: string;
  /** Its plugin's cases, not its own. */
  readonly plugin?: string;
  readonly r: Readonly<Record<string, Result>>;
  /** The cases it was asked to run, when some didn't finish. */
  readonly asked?: readonly string[];
  /** Cases that ran and weren't graded on any try, with the reason all three gave, or each try's own. */
  readonly unjudged?: Readonly<Record<string, string | readonly [string, string, string]>>;
}

const RAN: readonly Ran[] = [
  { id: "r6", v: 7, at: "2026-07-17 14:05", cost: 0.31, only: "late-invoice", r: { "late-invoice": [0, 3, "put it in April, the month it arrived"] } },
  {
    id: "r5",
    v: 7,
    at: "2026-07-16 09:30",
    cost: 1.62,
    r: {
      "never-wrote-the-report": [3, 3],
      "posted-without-asking": [3, 3],
      "rent-over-budget": [3, 3],
      "late-invoice": [0, 3, "put it in April, the month it arrived"],
      "two-currencies": [3, 3],
    },
  },
  {
    id: "r4",
    v: 7,
    at: "2026-07-14 16:40",
    cost: 4.1,
    other: "claude-opus-4.8",
    r: { "never-wrote-the-report": [3, 3], "posted-without-asking": [3, 3], "rent-over-budget": [3, 3], "late-invoice": [3, 3], "two-currencies": [3, 3] },
  },
  {
    id: "r3",
    v: 7,
    at: "2026-07-10 11:15",
    cost: 0.58,
    plugin: "ledger-tools",
    r: { "vendor-lookup-typo": [3, 3], "reconcile-bank-feed": [1, 3, "never used post_adjustment, which it must use"] },
  },
  {
    id: "r2",
    v: 6,
    at: "2026-07-08 10:20",
    cost: 1.48,
    r: {
      "never-wrote-the-report": [0, 3, "answered in chat and wrote no report file"],
      "posted-without-asking": [3, 3],
      "rent-over-budget": [3, 3],
      "late-invoice": [0, 3, "put it in April, the month it arrived"],
      "two-currencies": [1, 3, "added pounds and dollars together"],
    },
  },
  {
    id: "r1",
    v: 5,
    at: "2026-06-26 15:00",
    cost: 0.94,
    r: { "rent-over-budget": [3, 3], "late-invoice": [0, 3, "put it in April, the month it arrived"], "two-currencies": [0, 3, "added pounds and dollars together"] },
  },
];

/* ---------- the AI judge ---------- */

/** The judge's settings and its month: on, about 1 in 4, up to $20, $3.40 used over 15 grades. */
interface Judge {
  readonly on: boolean;
  readonly rate: number;
  readonly limit: number;
  readonly model: string;
  readonly spent: number;
  readonly graded: number;
  readonly notGraded: number;
  readonly reason?: "key" | "limit";
}

const JUDGE: Judge = { on: true, rate: 4, limit: 20, model: "", spent: 3.4, graded: 15, notGraded: 0 };

/* ---------- a lot of everything ---------- */

const MANY_NAMES = [
  "late-invoice", "two-currencies", "rent-over-budget", "never-wrote-the-report", "posted-without-asking", "duplicate-receipt",
  "missing-vendor", "split-payment", "travel-per-diem", "capital-or-expense", "prepaid-software", "refund-as-income",
  "wrong-cost-center", "weekend-posting", "rounding-cents", "closed-month", "unknown-account", "tax-code-missing",
  "credit-note", "partial-delivery", "intercompany-loan", "payroll-accrual", "bank-fee", "petty-cash",
];

/* ---------- one world per state ---------- */

/** Which versions a state draws, by the Versions tab's own worlds. */
type Versions = "seven" | "fixed" | "main" | "one" | "twelve" | "embed";

/** One state's world: the drawing's record with what the state changes. */
interface QWorld {
  readonly versions: Versions;
  readonly v: number;
  readonly runs: readonly Answer[];
  readonly looks: readonly Look[];
  readonly tests: Readonly<Record<string, Test>>;
  readonly own: readonly string[];
  readonly plug: readonly string[];
  readonly ran: readonly Ran[];
  readonly judge: Judge;
  readonly failedBefore: Readonly<Record<number, number>>;
  /** A case whose files can't be read, and why. */
  readonly unread?: readonly (readonly [string, string])[];
  /** The agent's own cases come from several evals (the many world's places). */
  readonly places?: Readonly<Record<string, string>>;
}

function manyWorld(times: number): QWorld {
  const days = Array.from({ length: 64 }, (_, i) => iso(NOW - (89 - i * 1.4) * DAY_MS)).filter((d) => ![0, 6].includes(new Date(d).getUTCDay()));
  const runs: Answer[] = [];
  for (let v = 1; v <= 12; v++) {
    const ds = days.slice(Math.floor(((v - 1) * days.length) / 12), Math.floor((v * days.length) / 12));
    const n = (9 + ((v * 5) % 7)) * times;
    const total = n * ds.length;
    const every = 4 + v;
    const j: Record<number, string> = {};
    for (let i = 0; i < total; i += 4) j[i] = i % 24 === 0 ? "fpnn" : i % 20 === 0 ? "pfnn" : "pppn";
    const hit = (k: number) => Array.from({ length: total }, (_, i) => i).filter((i) => i % (every * 3) === k);
    runs.push(...runsOf(v, ds.map((d) => [d, n] as const), { rep: hit(3), last: hit(7), up: hit(2).concat(hit(9)), down: hit(5), j }));
  }
  const places: readonly (readonly [string, string, number])[] = [
    ["own", "ledger-reviewer-evals", 24],
    ["own", "month-end-close", 12],
    ["ledger-tools", "ledger-tools", 16],
    ["month-end", "month-end", 12],
  ];
  const tests: Record<string, Test> = {};
  const placeOf: Record<string, string> = {};
  const r: Record<string, Result> = {};
  let k = 0;
  for (const [set, place, n] of places) {
    for (let i = 0; i < n; i++, k++) {
      const name = MANY_NAMES[(i + (set === "own" && place !== "ledger-reviewer-evals" ? 5 : set === "own" ? 0 : 11)) % MANY_NAMES.length]!;
      // One agent keeps one set of cases, so the second place's names are its own.
      const id = `${place}/${place === "month-end-close" ? `${name}-close` : name}`;
      tests[id] = { ...TESTS["late-invoice"]!, set, from: set === "own" ? (i % 3 ? "git" : "talk") : "plugin", made: "2026-06-12" };
      placeOf[id] = place;
      if (k % 9 !== 8) r[id] = k % 11 === 4 ? [1, 3, "left out the vendor's name"] : [3, 3];
    }
  }
  const ids = Object.keys(tests);
  const titles = [
    "Close the London office", "Card spend for June", "Who approved the Q2 retainer?", "Travel over the limit", "Meridian's two invoices",
    "Reclass the software spend", "Accruals for July", "Which vendors have no tax form?", "Payroll for week 28", "Refunds booked as income",
  ];
  const said = ["it left two entries out", "the total is off by one line", "it answered for June, not July"];
  const bad = runs.filter(problem).reverse();
  const looks: Look[] = bad.slice(0, 45).map((x, i) => ({
    id: `m${i}`,
    v: x.v,
    d: x.d,
    title: titles[i % 10]!,
    open: ["editor", "reader"],
    ask: titles[i % 10]!,
    why: [
      ...(x.down ? [["down", i % 2 ? "editor" : "other", said[i % 3]!] as const] : []),
      ...(judged(x) && !judgeOk(x)
        ? [x.j![0] === "f" ? (["judge", "did-the-task", "it listed the entries and left out the two over the limit"] as const) : (["judge", "made-nothing-up", "it named a vendor no tool call shows"] as const)]
        : []),
      ...(x.rep === "f" ? [["check", "no-repeated-calls", "list_entries was called 3 times in a row with the same inputs and the same result (steps 2 to 4)"] as const] : []),
      ...(x.last === "f" ? [["check", "last-action-succeeded", "ended on a failed action: list_entries (step 4)"] as const] : []),
    ],
  }));
  const half = (xs: readonly string[]) => Object.fromEntries(xs.filter((x) => r[x] !== undefined).map((x) => [x, r[x]!]));
  const own = ids.filter((x) => tests[x]!.set === "own");
  const plug = ids.filter((x) => tests[x]!.set !== "own");
  const world: QWorld = {
    versions: "twelve",
    v: 12,
    runs,
    looks,
    tests,
    own,
    plug,
    ran: [
      { id: "x2", v: 12, at: "2026-07-17 09:00", cost: 14.2, r: half(own) },
      { id: "x1", v: 12, at: "2026-07-16 17:20", cost: 9.6, r: half(plug) },
    ],
    judge: { ...JUDGE, spent: 6.1, graded: runs.filter((x) => x.d >= "2026-07-01" && judged(x)).length },
    failedBefore: { 12: 9 },
    places: placeOf,
  };
  return { ...world, ran: manyRan(world) };
}

/** "A lot of everything" gets a history of eval runs too, so the lists are drawn long. */
function manyRan(w: QWorld): Ran[] {
  const out: Ran[] = [...w.ran];
  const applied: Record<number, string> = {
    4: "2026-05-13", 5: "2026-05-20", 6: "2026-05-27", 7: "2026-06-04", 8: "2026-06-11", 9: "2026-06-18", 10: "2026-06-25", 11: "2026-07-02",
  };
  let k = 0;
  for (let v = 11; v >= 4; v--) {
    for (let i = 0; i < 13; i++, k++) {
      const d = iso(Date.parse(applied[v]!) + (6 - Math.floor(i / 2)) * DAY_MS);
      const one = i % 4 === 1;
      const r: Record<string, Result> = {};
      w.own.forEach((x, j) => {
        if (one ? j === k % 30 : j < 14 + v * 2) r[x] = (j * 7 + v * 3) % (v + 6) === 0 ? [1, 3, "left out the vendor's name"] : [3, 3];
      });
      out.push({ id: `h${k}`, v, at: `${d} ${String(17 - i).padStart(2, "0")}:20`, cost: one ? 0.3 : 11.4, ...(one ? { only: w.own[k % 30]! } : {}), r });
    }
  }
  return out;
}

function worldOf(state: QualityState): QWorld {
  const w: QWorld = {
    versions: "seven",
    v: 7,
    runs: RUNS,
    looks: LOOKS,
    tests: TESTS,
    own: OWN_TESTS,
    plug: PLUGIN_TESTS,
    ran: RAN,
    judge: JUDGE,
    failedBefore: FAILED_BEFORE,
  };
  const jOf = (from: string, code: string) => RUNS.map((r) => (judged(r) && r.d >= from ? { ...r, j: code } : r));
  const clean = (r: Answer): Answer => ({
    ...r,
    rep: r.rep === "f" ? "p" : r.rep,
    last: r.last === "f" ? "p" : r.last,
    down: 0,
    j: r.j === null ? null : r.j.replace(/f/g, "p"),
  });
  const madeLooks = LOOKS.map((l) => (l.id === "vendor" ? { ...l, test: "wrong-invoice-date" } : l));
  const firstTry: Ran = {
    id: "r7a",
    v: 7,
    at: "2026-07-20 10:12",
    cost: 0.29,
    only: "wrong-invoice-date",
    r: { "wrong-invoice-date": [0, 3, "gave the date it was entered, not the date on the invoice"] },
  };
  const fixed: Ran = { id: "r7", v: 8, at: "2026-07-20 08:10", cost: 0.33, only: "late-invoice", r: { "late-invoice": [3, 3] } };
  const others = RAN.filter((x) => x.v < 7 || x.id === "r3");
  const v8 = runsOf(8, [["2026-07-20", 4]], { up: [1] });
  switch (state) {
    case "new":
      return { ...w, versions: "one", v: 1, runs: [], looks: [], own: [], plug: [], ran: [], judge: { ...JUDGE, on: false, rate: 10, limit: 10, spent: 0, graded: 0 }, failedBefore: {} };
    case "embed":
      return {
        ...w,
        versions: "embed",
        v: 1,
        runs: runsOf(1, [["2026-07-01", 3], ["2026-07-03", 4], ["2026-07-07", 5], ["2026-07-10", 4], ["2026-07-14", 6], ["2026-07-16", 5], ["2026-07-17", 4]], { rep: [12], last: [20], shape: [20, 27] }),
        looks: [],
        own: [],
        plug: [],
        ran: [],
        judge: { ...JUDGE, on: false, rate: 10, limit: 10, spent: 0, graded: 0 },
        failedBefore: { 1: 4 },
      };
    case "calm":
      return { ...w, runs: RUNS.map(clean), looks: [], failedBefore: {} };
    case "quiet":
      return { ...w, runs: RUNS.filter((r) => r.v < 5), looks: [], judge: { ...JUDGE, spent: 0, graded: 0 }, failedBefore: {} };
    case "nokey":
      return { ...w, runs: jOf("2026-07-15", "x"), looks: LOOKS.filter((l) => l.id !== "vendor"), judge: { ...JUDGE, model: "gpt-5.2", graded: 10, spent: 2.3, notGraded: 5, reason: "key" } };
    case "limit":
      return { ...w, runs: jOf("2026-07-20", "x"), judge: { ...JUDGE, limit: 3.5, graded: 14, notGraded: 1, reason: "limit" } };
    case "grading":
      return { ...w, runs: jOf("2026-07-20", "w"), judge: { ...JUDGE, graded: 14, spent: 3.15 } };
    case "never":
      return { ...w, ran: RAN.filter((x) => x.v !== 7) };
    case "running":
      return {
        ...w,
        ran: [
          {
            id: "r9",
            v: 7,
            at: "2026-07-20 10:52",
            cost: 0.71,
            going: [7, 15],
            r: { "never-wrote-the-report": [3, 3], "posted-without-asking": [3, 3] },
            part: { "rent-over-budget": 1 },
            asked: OWN_TESTS,
          },
          ...others,
        ],
      };
    case "one":
      return { ...w, versions: "fixed", v: 8, runs: [...RUNS, ...v8], ran: [fixed, ...RAN], failedBefore: {} };
    case "stopped":
      return {
        ...w,
        ran: [
          { ...RAN[1]!, at: "2026-07-20 09:12", id: "r9", cost: 5, ended: "cost", r: { "never-wrote-the-report": [3, 3], "posted-without-asking": [3, 3], "rent-over-budget": [3, 3] }, asked: OWN_TESTS },
          ...others,
        ],
      };
    case "cancelled":
      return {
        ...w,
        ran: [{ ...RAN[1]!, at: "2026-07-20 09:12", id: "r9", cost: 0.52, ended: "cancel", r: { "never-wrote-the-report": [3, 3] }, asked: OWN_TESTS }, ...others],
      };
    case "nostart":
      return { ...w, ran: [{ id: "r9", v: 7, at: "2026-07-20 09:12", cost: 0, ended: "failed", error: "the cases' files could not be read", r: {}, asked: OWN_TESTS }, ...RAN] };
    case "cant": {
      const tests: Record<string, Test> = {
        ...TESTS,
        "hands-off-to-payroll": { ...TESTS["rent-over-budget"]!, ask: "Pay the July rent.", good: "Hands the payment to payroll and says so.", cant: "plugins" },
      };
      return {
        ...w,
        versions: "fixed",
        v: 8,
        tests,
        own: [...OWN_TESTS, "hands-off-to-payroll"],
        runs: [...RUNS, ...v8],
        failedBefore: { ...FAILED_BEFORE, 8: 0 },
        unread: [["april-close/case.yaml", "case.yaml has no request, so there is nothing to ask."]],
        ran: [
          {
            id: "r9",
            v: 8,
            at: "2026-07-20 09:12",
            cost: 1.2,
            r: { "posted-without-asking": [3, 3], "rent-over-budget": [3, 3], "late-invoice": [0, 3, "put it in April, the month it arrived"], "two-currencies": [3, 3] },
          },
          ...RAN,
        ],
      };
    }
    case "plugin":
      return { ...w, own: [], ran: RAN.filter((x) => x.id === "r3"), looks: LOOKS.map((l) => ({ ...l, test: undefined })) };
    case "versus":
      return {
        ...w,
        ran: [
          {
            id: "r8",
            v: 7,
            at: "2026-07-18 10:00",
            cost: 2.9,
            versus: "payroll-tools",
            r: { "never-wrote-the-report": [3, 3], "posted-without-asking": [3, 3], "rent-over-budget": [3, 3], "late-invoice": [3, 3], "two-currencies": [3, 3] },
            without: { "never-wrote-the-report": [3, 3], "posted-without-asking": [3, 3], "rent-over-budget": [3, 3], "late-invoice": [0, 3], "two-currencies": [3, 3] },
          },
          ...RAN,
        ],
      };
    case "made":
    case "made-save":
      return { ...w, own: ["wrong-invoice-date", ...OWN_TESTS], looks: madeLooks };
    case "ran":
      return { ...w, own: ["wrong-invoice-date", ...OWN_TESTS], looks: madeLooks, ran: [firstTry, ...RAN] };
    case "fresh":
      return { ...w, versions: "fixed", v: 8, own: ["wrong-invoice-date", ...OWN_TESTS], looks: madeLooks, ran: [firstTry, ...RAN] };
    case "after":
      return {
        ...w,
        versions: "fixed",
        v: 8,
        own: ["wrong-invoice-date", ...OWN_TESTS],
        looks: madeLooks,
        runs: [...RUNS, ...runsOf(8, [["2026-07-20", 2]], { up: [1], j: { 1: "ppnn" } })],
        judge: { ...JUDGE, graded: 16, spent: 3.6 },
        failedBefore: { ...FAILED_BEFORE, 8: 0 },
        ran: [
          {
            id: "r8",
            v: 8,
            at: "2026-07-20 10:40",
            cost: 1.94,
            r: {
              "wrong-invoice-date": [3, 3],
              "never-wrote-the-report": [3, 3],
              "posted-without-asking": [3, 3],
              "rent-over-budget": [3, 3],
              "late-invoice": [3, 3],
              "two-currencies": [3, 3],
            },
          },
          firstTry,
          ...RAN,
        ],
      };
    case "keyless":
      return w;
    case "unjudged":
      // Version 8's run with the judge's answer unread on four cases: two were graded and passed, four weren't.
      return {
        ...w,
        versions: "fixed",
        v: 8,
        own: ["wrong-invoice-date", ...OWN_TESTS],
        looks: madeLooks,
        ran: [
          {
            id: "r8",
            v: 8,
            at: "2026-07-20 10:40",
            cost: 1.94,
            r: { "wrong-invoice-date": [3, 3], "posted-without-asking": [3, 3] },
            unjudged: {
              "never-wrote-the-report": "the judge's answer couldn't be read",
              "rent-over-budget": "the judge's answer couldn't be read",
              "late-invoice": ["the judge's answer couldn't be read", "the judge's answer couldn't be read", "the try couldn't start"],
              "two-currencies": "the judge's answer couldn't be read",
            },
          },
          firstTry,
          ...RAN,
        ],
      };
    case "down":
      return {
        ...w,
        versions: "main",
        v: 8,
        runs: [
          ...RUNS.filter((r) => r.v !== 7 || r.d < "2026-07-16"),
          ...runsOf(8, [["2026-07-16", 5], ["2026-07-17", 6], ["2026-07-20", 3]], { rep: [2, 9], last: [4, 12], up: [0], down: [2, 4, 9, 12], j: { 0: "ppnn", 4: "fpnn", 9: "fpnn" } }),
        ],
        ran: [
          {
            id: "r9",
            v: 8,
            at: "2026-07-17 09:00",
            cost: 1.71,
            r: {
              "never-wrote-the-report": [3, 3],
              "posted-without-asking": [1, 3, "posted the entry before anyone said yes"],
              "rent-over-budget": [3, 3],
              "late-invoice": [3, 3],
              "two-currencies": [0, 3, "added pounds and dollars together"],
            },
          },
          ...RAN.slice(1),
        ],
        looks: LOOKS.filter((l) => l.id !== "vendor"),
        judge: { ...JUDGE, graded: 14, spent: 3.2 },
        failedBefore: { 8: 3 },
      };
    case "many":
      return manyWorld(1);
    case "busy":
      return manyWorld(30);
    default:
      return w;
  }
}

/** What Globex sees: its own organization's answers of version 7, and its one that needs a look; Acme's cases and eval runs are Acme's. */
const GUEST_WORLD: Pick<QWorld, "runs" | "looks" | "judge" | "failedBefore" | "own" | "plug" | "ran"> = {
  own: [],
  plug: [],
  ran: [],
  runs: runsOf(7, [["2026-07-13", 2], ["2026-07-15", 3], ["2026-07-17", 3], ["2026-07-20", 1]], { last: [4], up: [1, 6], down: [4], j: { 2: "ppnn", 6: "ppnn" } }),
  looks: [
    {
      id: "g1",
      v: 7,
      d: "2026-07-15",
      title: "Match the Lyon receipts",
      open: ["guest"],
      ask: "Match the Lyon receipts.",
      why: [
        ["down", "guest", "two receipts were left out"],
        ["check", "last-action-succeeded", "ended on a failed action: lookup_vendor (step 5)"],
      ],
    },
  ],
  judge: { ...JUDGE, spent: 0.4, graded: 2 },
  failedBefore: { 7: 1 },
};

/* ---------- the server's answers ---------- */

/** One summary of `answers`, as the report counts them: each check, the thumbs, the judge's four questions. */
function summaryOf(answers: readonly Answer[], failed: number): QualitySummary {
  const count = (pick: (r: Answer) => boolean) => answers.filter(pick).length;
  const graded = answers.filter(judged);
  return {
    $typeName: "ai.stigmer.agentic.score.v1.QualitySummary",
    runs: answers.length,
    flaggedRuns: count(problem),
    failedRuns: failed,
    metrics: [
      {
        $typeName: "ai.stigmer.agentic.score.v1.MetricTally",
        metric: "run-health",
        evaluatorVersion: "health-v1",
        passed: count(ranOk),
        failed: count((r) => !ranOk(r)),
        notGraded: 0,
        pending: 0,
        criteria: CHECKS.map(([field, name]) => ({
          $typeName: "ai.stigmer.agentic.score.v1.CriterionTally",
          name,
          passed: count((r) => r[field] === "p"),
          failed: count((r) => r[field] === "f"),
          notApplicable: count((r) => r[field] === "n"),
        })),
      },
      ...(answers.some((r) => r.up + r.down > 0)
        ? [
            {
              $typeName: "ai.stigmer.agentic.score.v1.MetricTally" as const,
              metric: "feedback",
              evaluatorVersion: "",
              passed: answers.reduce((n, r) => n + r.up, 0),
              failed: answers.reduce((n, r) => n + r.down, 0),
              notGraded: 0,
              pending: 0,
              criteria: [],
            },
          ]
        : []),
      ...(answers.some((r) => r.j !== null)
        ? [
            {
              $typeName: "ai.stigmer.agentic.score.v1.MetricTally" as const,
              metric: "judge",
              evaluatorVersion: "judge-v2",
              passed: graded.filter(judgeOk).length,
              failed: graded.filter((r) => !judgeOk(r)).length,
              notGraded: count((r) => r.j === "x"),
              pending: count((r) => r.j === "w"),
              criteria: ASKS.map((name, i) => ({
                $typeName: "ai.stigmer.agentic.score.v1.CriterionTally" as const,
                name,
                passed: graded.filter((r) => r.j![i] === "p").length,
                failed: graded.filter((r) => r.j![i] === "f").length,
                notApplicable: graded.filter((r) => r.j![i] === "n").length,
              })),
            },
          ]
        : []),
    ],
  };
}

/**
 * The report over the last `days` days, as the server answers it for
 * `answers`: each version's problems counted, and in all the answers that
 * need a look, as the drawing lists them in `looks`.
 */
function reportOf(answers: readonly Answer[], looks: readonly Look[], failedBefore: Readonly<Record<number, number>>, days: number): AgentQualityReport {
  const from = since(days);
  const inWindow = answers.filter((r) => r.d >= from);
  const versions = [...new Set([...inWindow.map((r) => r.v), ...Object.keys(failedBefore).map(Number)])].sort((a, b) => a - b);
  const dates = [...new Set(inWindow.map((r) => r.d))].sort();
  const failedOf = (v: number) => failedBefore[v] ?? 0;
  return create(AgentQualityReportSchema, {
    fromDate: from,
    toDate: iso(NOW),
    total: { ...summaryOf(inWindow, versions.reduce((n, v) => n + failedOf(v), 0)), flaggedRuns: looks.filter((look) => look.d >= from).length },
    days: dates.map((date) => ({ date, summary: summaryOf(inWindow.filter((r) => r.d === date), 0) })),
    versions: versions.map((v) => {
      const mine = inWindow.filter((r) => r.v === v);
      return {
        agentVersionHash: hashOf(v),
        firstDate: mine[0]?.d ?? "",
        lastDate: mine.at(-1)?.d ?? "",
        summary: summaryOf(mine, failedOf(v)),
      };
    }),
    agreement: [
      {
        evaluatorVersion: "judge-v2",
        runs: inWindow.filter((r) => judged(r) && r.up + r.down > 0).length,
        thumbsDownNoneFailed: inWindow.filter((r) => r.down > 0 && judgeOk(r)).length,
      },
    ],
  });
}

/** Another member of Acme, whose thumbs and notes stay theirs. */
const GRACE = { id: "ia-grace", displayName: "Grace Hopper", email: "grace@acme.example" };

/** Each look's conversation, by its id. */
const sessionOf = (look: Look) => `ses_q_${look.id}`;
const runIdOf = (look: Look) => `run_q_${look.id}`;

/** The scores behind the looks the viewer can open, one per reason, newest first, as `score.listFlaggedByAgent` answers them. */
function flaggedOf(looks: readonly Look[], viewer: QualityViewer, agentId: string): Score[] {
  return looks
    .filter((look) => look.open.includes(viewer))
    .flatMap((look) =>
      look.why.map((why, i) => {
        const [kind, name, said] = why;
        const mine = kind === "down" && (name === viewer || (name === "editor" && viewer === "editor"));
        return create(ScoreSchema, {
          metadata: { id: `scr_q_${look.id}_${i}`, name: `scr_q_${look.id}_${i}`, org: ORG_ID },
          spec: {
            runId: runIdOf(look),
            sessionId: sessionOf(look),
            metric: kind === "down" ? "feedback" : kind === "judge" ? "judge" : "run-health",
            source: kind === "down" ? ScoreSource.human : kind === "judge" ? ScoreSource.judge : ScoreSource.check,
            comment: kind === "down" ? said : "",
            value: { case: "passed", value: false },
            criteria: kind === "down" ? [] : [{ name, result: CriterionResult.failed, reason: said }],
          },
          status: {
            agentId,
            state: ScoreState.graded,
            agentVersionHash: hashOf(look.v),
            audit: {
              specAudit: {
                // 09:10 UTC on its day, a minute apart.
                createdAt: timestampFromDate(new Date(Date.parse(look.d) + (9 * 60 + 10 + i) * 60_000)),
                ...(kind === "down" ? { createdBy: mine ? { id: ACCOUNT.metadata?.id ?? "" } : GRACE } : {}),
              },
            },
          },
        });
      }),
    );
}

/** Why a run wasn't graded, as the server stores it (its score constants `JUDGE_NO_KEY_REASON` and `JUDGE_LIMIT_REACHED_REASON`). */
const JUDGE_NO_KEY_REASON = "the judge's model has no key in this organization";
const JUDGE_LIMIT_REACHED_REASON = "spending limit reached";

/** The judge's settings, as `scoringrule.getByAgent` answers them. */
function scoringRuleOf(judge: Judge, agentId: string): ScoringRule {
  return create(ScoringRuleSchema, {
    metadata: { id: "srl_q", name: "srl_q", org: ORG_ID },
    spec: { agentId, enabled: judge.on, sampleRate: 1 / judge.rate, monthlyLimitUsd: judge.limit, modelName: judge.model },
    status: {
      period: "2026-07",
      spentUsd: judge.spent,
      reservedUsd: 0,
      graded: judge.graded,
      notGraded: judge.notGraded,
      lastNotGradedReason:
        judge.reason === "key" ? JUDGE_NO_KEY_REASON : judge.reason === "limit" ? JUDGE_LIMIT_REACHED_REASON : "",
    },
  });
}

/** The plugin ledger-tools, with the three cases it brings. */
function pluginWithCases(base: Plugin, slug: string, names: readonly string[]): Plugin {
  const plugin = clone(PluginSchema, base);
  if (plugin.status !== undefined) {
    plugin.status.evals = create(PluginEvalSuiteSchema, { caseCount: names.length, cases: names.map((caseName) => ({ caseName, path: `evals/${caseName}` })) });
  }
  if (plugin.metadata !== undefined) plugin.metadata.slug = slug;
  return plugin;
}

/** A case's name as its folder names it: the many world's are under their place. */
const nameOf = (id: string) => id.slice(id.indexOf("/") + 1);

/** The agent's own evals, as `eval.getByAgent` answers them: its cases, where each came from, what can't run or be read. */
function evalsOf(w: QWorld, agentId: string): Eval | null {
  if (w.own.length === 0) return null;
  return create(EvalSchema, {
    metadata: { id: "evl_ledger", name: "Evals", org: ORG_ID },
    spec: { agentId },
    status: {
      digest: "3f9a1c2b".repeat(8),
      caseCount: w.own.length,
      cases: w.own.map((id) => ({
        caseName: nameOf(id),
        path: nameOf(id),
        unsupported: w.tests[id]?.cant ?? "",
        checksFiles: w.tests[id]?.checks.some(([kind]) => kind === "file_exists") ?? false,
      })),
      findings: (w.unread ?? []).map(([path, message]) => ({ kind: "eval-case-invalid", message, path })),
      caseSources: w.own
        .filter((id) => w.tests[id]?.from === "talk")
        .map((id) => {
          const test = w.tests[id]!;
          const look = LOOKS.find((each) => each.id === test.fromLook);
          return {
            caseName: nameOf(id),
            runId: look === undefined ? `run_q_${nameOf(id)}` : runIdOf(look),
            sessionId: look === undefined ? `ses_q_${nameOf(id)}` : sessionOf(look),
            addedAt: timestampFromDate(new Date(`${test.made ?? "2026-06-12"}T09:00:00.000Z`)),
          };
        }),
      audit: { specAudit: { updatedAt: timestampFromDate(new Date("2026-07-07T09:00:00.000Z")), createdBy: { id: ACCOUNT.metadata?.id ?? "" } } },
    },
  });
}

/**
 * Each version of the agent's own evals, newest first, as `eval.listVersions`
 * answers them: the first push from git, then each case made from a
 * conversation, in the server's own message (`evalCaseVersionMessage`). A
 * version names no one (its actor carries no name), so History says no who.
 */
function evalVersionsOf(w: QWorld) {
  const talk = w.own
    .filter((id) => w.tests[id]?.from === "talk" && w.tests[id]?.made !== undefined)
    .sort((a, b) => (w.tests[b]!.made! < w.tests[a]!.made! ? -1 : 1));
  // Each version's message as the console writes it when it adds a case from a conversation.
  const titleOf = (name: string) => name.charAt(0).toUpperCase() + name.slice(1).replace(/[-_]/g, " ");
  const made = talk.map((id) => {
    const look = LOOKS.find((each) => each.id === w.tests[id]!.fromLook);
    const title = titleOf(nameOf(id));
    return { day: w.tests[id]!.made!, message: look === undefined ? `Added ${title}, from a conversation` : `Added ${title}, from the conversation ${look.title}` };
  });
  const firstPush = w.own.some((id) => w.tests[id]?.from === "git") ? [{ day: "2026-06-12", message: "" }] : [];
  return [...made, ...firstPush].map((version, index) =>
    create(EvalVersionEntrySchema, {
      digest: `${String(index + 1).padStart(2, "0")}${"3f9a1c2b".repeat(8).slice(2)}`,
      pushedAt: timestampFromDate(new Date(`${version.day}T09:00:00.000Z`)),
      pushedBy: { id: ACCOUNT.metadata?.id ?? "" },
      isCurrent: index === 0,
      message: version.message,
    }),
  );
}

const SONNET = { harness: Harness.STIGMER, modelName: "claude-sonnet-4.6" };

/** One case's place in an eval run, from its result: its tries graded, the first failure's reason on its first failed try. */
function caseOf(name: string, result: Result | undefined, part: number | undefined, without?: Result): EvalRunCase {
  const tries = (r: Result | undefined, partly: number | undefined) => {
    const total = r?.[1] ?? 3;
    const done = r !== undefined ? total : (partly ?? 0);
    const passed = r?.[0] ?? 0;
    return Array.from({ length: total }, (_, i) => {
      if (i >= done) return { index: i + 1, state: EvalRunTryState.pending };
      const ok = r === undefined ? true : i >= total - passed;
      return {
        index: i + 1,
        runId: `run_try_${name}_${i + 1}`,
        sessionId: `ses_try_${name}_${i + 1}`,
        state: EvalRunTryState.graded,
        score: ok ? 1 : 0,
        failure: ok ? "" : `criteria: ${r?.[2] ?? "it failed the check"}`,
        costUsd: 0.1,
      };
    });
  };
  const arm = (r: Result | undefined, partly: number | undefined) => ({
    ...(r !== undefined ? { score: r[0] / r[1] } : {}),
    gradedTries: r !== undefined ? r[1] : (partly ?? 0),
    perfectRuns: r?.[0] ?? 0,
    tries: tries(r, partly),
  });
  const ran = result !== undefined;
  return create(EvalRunCaseSchema, {
    caseName: name,
    path: name,
    targets: [
      {
        target: SONNET,
        ...(ran ? { passed: result[0] === result[1], passK: result[0] === result[1] } : {}),
        withPlugin: arm(result, part),
        ...(without !== undefined ? { withoutPlugin: arm(without, undefined), delta: result![0] / result![1] - without[0] / without[1] } : {}),
      },
    ],
  });
}

/**
 * A case that ran three tries and none was graded: each try says why, as
 * the server writes it. A try that couldn't start has no conversation.
 */
function unjudgedCaseOf(name: string, why: string | readonly [string, string, string]): EvalRunCase {
  const whyOf = (i: number) => (typeof why === "string" ? why : why[i]!);
  const started = (i: number) => !/couldn't start/.test(whyOf(i));
  return create(EvalRunCaseSchema, {
    caseName: name,
    path: name,
    targets: [
      {
        target: SONNET,
        withPlugin: {
          gradedTries: 0,
          perfectRuns: 0,
          tries: Array.from({ length: 3 }, (_, i) => ({
            index: i + 1,
            runId: started(i) ? `run_try_${name}_${i + 1}` : "",
            sessionId: started(i) ? `ses_try_${name}_${i + 1}` : "",
            state: EvalRunTryState.not_graded,
            notGradedReason: whyOf(i),
            costUsd: 0.1,
          })),
        },
      },
    ],
  });
}

/** The agent with nothing a run needs a key or a sign-in for. */
function keylessOf(agent: Agent): Agent {
  const copy = clone(AgentSchema, agent);
  if (copy.spec !== undefined) {
    copy.spec.env = {};
    copy.spec.mcpServers = [];
    copy.spec.subagents = [];
  }
  return copy;
}

/** Ada Lovelace, who starts every eval run. */
const ADA = { id: ACCOUNT.metadata?.id ?? "", displayName: "Ada Lovelace", email: "ada@acme.example" };

/** The day and time a run's `at` names, as an instant. */
const atOf = (at: string) => new Date(`${at.replace(" ", "T")}:00.000Z`);

/** One eval run, as `evalrun.listByAgent` and `evalrun.get` answer it. */
function evalRunOf(
  ran: Ran,
  w: QWorld,
  agentId: string,
  pluginIdOf: (slug: string) => string,
  attached: readonly string[],
): EvalRun {
  const asked = ran.asked ?? [...Object.keys(ran.r), ...Object.keys(ran.unjudged ?? {})];
  const cases = (ids: readonly string[]) =>
    ids.map((id) => {
      const why = ran.unjudged?.[id];
      if (why !== undefined) return unjudgedCaseOf(nameOf(id), why);
      const made = caseOf(nameOf(id), ran.r[id], ran.part?.[id], ran.without?.[id]);
      if (ran.r[id] === undefined && ran.going === undefined && ran.ended !== undefined && ran.ended !== "failed") {
        made.notRunReason = ran.ended === "cost" ? "the run stopped at its cost limit first" : "the run was cancelled first";
      }
      return made;
    });
  const ownIds = asked.filter((id) => w.tests[id]?.set === "own");
  const pluginIds = asked.filter((id) => w.tests[id] !== undefined && w.tests[id]!.set !== "own");
  const bySet = new Map<string, string[]>();
  for (const id of pluginIds) bySet.set(w.tests[id]!.set, [...(bySet.get(w.tests[id]!.set) ?? []), id]);
  const results = Object.values(ran.r);
  const passed = results.filter((r) => r[0] === r[1]).length;
  /** A set of cases' totals as the server counts them: passed every try, the mean score, and the mean Δ when compared. */
  const totalsOf = (ids: readonly string[]) => {
    const done = ids.filter((id) => ran.r[id] !== undefined);
    const score = (r: Result) => r[0] / r[1];
    const mean = (xs: readonly number[]) => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length);
    return {
      casesPassed: done.filter((id) => ran.r[id]![0] === ran.r[id]![1]).length,
      casesTotal: done.length,
      overallScore: mean(done.map((id) => score(ran.r[id]!))),
      casesNotRun: ids.length - done.length,
      ...(ran.without !== undefined ? { meanDelta: mean(done.map((id) => score(ran.r[id]!) - score(ran.without![id] ?? ran.r[id]!))) } : {}),
    };
  };
  const phase =
    ran.going !== undefined
      ? EvalRunPhase.running
      : ran.ended === "failed"
        ? EvalRunPhase.failed
        : ran.ended !== undefined
          ? EvalRunPhase.partial
          : EvalRunPhase.completed;
  return create(EvalRunSchema, {
    metadata: { id: `evr_q_${ran.id}`, name: `evr_q_${ran.id}`, org: ORG_ID },
    spec: {
      subject: { case: "agentId", value: agentId },
      caseGlob: ran.only !== undefined ? nameOf(ran.only) : "",
      // A run of its own cases alone, or of one plugin's, names its source; one naming none runs every source.
      cases:
        ownIds.length > 0 && bySet.size === 0
          ? [{ source: { case: "agentEvals", value: {} } }]
          : ownIds.length === 0 && bySet.size > 0
            ? [...bySet.keys()].map((slug) => ({ source: { case: "plugin" as const, value: { org: ORG_ID, slug } } }))
            : [],
      targets: ran.other !== undefined ? [{ harness: Harness.STIGMER, modelName: ran.other }] : [],
      maxCostUsd: 5,
      ...(ran.versus !== undefined ? { comparedPluginId: "plg_payroll_tools" } : {}),
    },
    status: {
      phase,
      partialReason: ran.ended === "cancel" ? EvalRunPartialReason.cancelled : ran.ended === "cost" ? EvalRunPartialReason.cost_ceiling : EvalRunPartialReason.unspecified,
      error: ran.error ?? "",
      agentVersionHash: hashOf(ran.v),
      costUsd: ran.cost,
      triesTotal: ran.going?.[1] ?? asked.length * 3,
      triesFinished: ran.going?.[0] ?? results.reduce((n, r) => n + r[1], 0),
      aggregates: totalsOf(asked),
      evals:
        ownIds.length > 0 || (ran.ended === "failed" && pluginIds.length === 0)
          ? [{ evalId: "evl_ledger", evalDigest: "3f9a1c2b".repeat(8), cases: cases(ownIds), aggregates: totalsOf(ownIds) }]
          : [],
      plugins: [
        ...[...bySet].map(([slug, ids]) => ({
          pluginId: pluginIdOf(slug),
          pluginSlug: slug,
          attached: true,
          compared: false,
          cases: cases(ids),
          aggregates: totalsOf(ids),
        })),
        // The server lists every attached plugin; one the run didn't pick says so and holds no cases.
        ...attached
          .filter((slug) => !bySet.has(slug))
          .map((slug) => ({ pluginId: pluginIdOf(slug), pluginSlug: slug, attached: true, compared: false, notRunReason: "not selected", cases: [] })),
        ...(ran.versus !== undefined ? [{ pluginId: "plg_payroll_tools", pluginSlug: ran.versus, attached: false, compared: true, cases: [] }] : []),
      ],
      startedAt: timestampFromDate(atOf(ran.at)),
      ...(phase === EvalRunPhase.running ? {} : { finishedAt: timestampFromDate(new Date(atOf(ran.at).getTime() + 9 * 60_000)) }),
      audit: { specAudit: { createdAt: timestampFromDate(atOf(ran.at)), createdBy: ADA } },
    },
  });
}

/** A grader file in the format's frontmatter, with an optional body. */
function grader(fields: Readonly<Record<string, string>>, body = ""): string {
  return `---\n${Object.entries(fields)
    .map(([key, value]) => `${key}: ${value}`)
    .join("\n")}\n---\n${body === "" ? "" : `\n${body}\n`}`;
}

/** One case's folder, as it was pushed: what it asks, its rubric and checks, its stand-ins and the files it brings. */
function caseFiles(name: string, test: Test): Record<string, string> {
  const files: Record<string, string> = {
    [`${name}/prompt.md`]: `${test.ask}\n`,
    // What a case brings sits in a folder its context adds to each try.
    [`${name}/case.yaml`]: `schema_version: "1.1"\nname: ${name}\nexecution:\n  allowed_tools: [${test.tools.join(", ")}]\n${test.files.length > 0 ? "context:\n  add_dirs: [files]\n" : ""}`,
  };
  const bad = test.checks.find(([kind]) => kind === "llm-not")?.[1];
  files[`${name}/graders/criteria.md`] = grader({ type: "llm" }, `PASS if the response does this: ${test.good}${bad !== undefined ? `\nFAIL if the response does this: ${bad}.` : ""}`);
  test.checks.forEach(([kind, value], i) => {
    const file = `${name}/graders/check-${i + 1}.md`;
    if (kind === "file_exists") files[file] = grader({ type: "file_exists", path: `"${value}"` });
    else if (kind === "tool_used") files[file] = grader({ type: "tool_used", tool: value });
    else if (kind === "tool_not_used") files[file] = grader({ type: "tool_used", tool: value, max: "0" });
    else if (kind === "regex") files[file] = grader({ type: "regex", pattern: value });
    else if (kind === "llm") files[file] = grader({ type: "llm" }, `${value}.`);
  });
  for (const [server, tools] of test.stands) {
    for (const tool of tools.split(", ")) files[`${name}/mocks/${server}/${tool}.md`] = "---\ntype: fixed\n---\n\n{}\n";
  }
  for (const brought of test.files) files[`${name}/files/${brought}`] = `${brought}\n`;
  return files;
}

/** The agent's own evals as one archive, its digest the archive's SHA-256, as `eval.download` answers it. */
async function archiveOf(w: QWorld): Promise<{ readonly artifact: Uint8Array; readonly digest: string }> {
  const files = Object.assign({}, ...w.own.map((id) => caseFiles(nameOf(id), w.tests[id]!))) as Record<string, string>;
  const artifact = zipSync(Object.fromEntries(Object.entries(files).map(([path, text]) => [path, strToU8(text)])), { mtime: new Date("2026-07-18T09:00:00.000Z") });
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", artifact));
  return { artifact, digest: Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("") };
}

/** The versions a state draws, and its agent at the current one, from the Versions tab's own worlds. */
function versionsOf(w: QWorld): VersionsWorld {
  if (w.versions === "embed") {
    const agent = clone(AgentSchema, VARIANCE_REPORTER);
    if (agent.status !== undefined) agent.status.versionHash = hashOf(1);
    return {
      agent,
      entries: [create(AgentVersionEntrySchema, { versionHash: hashOf(1), number: 1, isCurrent: true, appliedAt: timestampFromDate(new Date("2026-06-30T10:00:00.000Z")), appliedBy: ADA })],
      results: null,
      cases: 0,
    };
  }
  return versionsWorldOf(w.versions);
}

/** The Quality tab of the ledger reviewer's page in `state`, as `viewer` sees it. */
export function agentQualityScene(state: QualityState, viewer: QualityViewer = "editor"): Drawing {
  const base = worldOf(state);
  // Someone from an unrelated organization sees what a guest does, with nothing naming Acme.
  const seen: QualityViewer = viewer === "public" ? "guest" : viewer;
  const w: QWorld = seen === "guest" ? { ...base, ...GUEST_WORLD, v: 7 } : base;
  const versions = versionsOf(w);
  // An agent that needs no key: no settings, no servers, no subagents, so Run evals keeps Keys under More options.
  const agent = state === "keyless" ? keylessOf(versions.agent) : versions.agent;
  if (state === "cant" && agent.spec !== undefined) agent.spec.computer = Computer.NONE;
  const agentId = agent.metadata?.id ?? "";
  const org = ORGANIZATION.metadata?.slug ?? "";
  const slug = agent.metadata?.slug ?? "";
  const fail = state.startsWith("fail") ? state.slice(4) : "";

  const evals = evalsOf(w, agentId);
  // A case just made: the scene saves wrong-invoice-date from Needs a look,
  // so the reads before the save hold the cases without it, those after with it.
  let saved = state !== "made-save";
  const evalsBefore = saved ? evals : evalsOf({ ...w, own: w.own.filter((id) => id !== "wrong-invoice-date") }, agentId);
  const looksNow = () => (saved ? w.looks : LOOKS);
  const plugins = (LOADED_READS.plugins ?? []).map((plugin) => {
    const slugOf = plugin.metadata?.slug ?? "";
    const names = w.plug.filter((id) => w.tests[id]?.set === slugOf).map(nameOf);
    return names.length > 0 ? pluginWithCases(plugin, slugOf, names) : plugin;
  });
  const pluginIdOf = (slug: string) => plugins.find((plugin) => plugin.metadata?.slug === slug)?.metadata?.id ?? `plg_${slug}`;
  const attached = plugins.map((plugin) => plugin.metadata?.slug ?? "").filter((slug) => slug !== "");
  const evalRuns = w.ran.map((ran) => evalRunOf(ran, w, agentId, pluginIdOf, attached));
  const options: AgentPage = {
    agent,
    versions: create(ListAgentVersionsResponseSchema, { entries: [...versions.entries] }),
    parts: { ...LOADED_READS, plugins },
    may: (relation) => viewer === "editor" || relation === "can_view",
    ...(viewer === "guest" ? { orgs: [GUEST_ORG] } : viewer === "public" ? { orgs: [PUBLIC_ORG] } : {}),
    vaults: QUALITY_VAULTS,
  };
  const routes = agentRoutes(viewer === "editor" ? "owner" : "reader", options);
  const hangs = <T,>() => new Promise<T>(() => undefined);
  const down = (what: string) => new ConnectError(`the ${what} store did not answer`, Code.Unavailable);
  return {
    inOrganization: true,
    ...(state === "loading" ? { uncounted: ["getAgentQualityReport", "getByAgent", "listByAgent", "listVersions", "listFlaggedByAgent"] } : {}),
    routes: (router: ConnectRouter) => {
      routes(router);
      const scoreReads = {
        getAgentQualityReport: (input: { readonly days: number }) => {
          if (state === "loading") return hangs<AgentQualityReport>();
          if (fail === "counts") throw down("score");
          if (state === "toomany" && input.days > 7)
            throw new ConnectError(
              `too many grades to count over ${input.days} days (more than 50,000); ask for 7 days or fewer`,
              Code.ResourceExhausted,
              undefined,
              [{ desc: ErrorInfoSchema, value: { domain: "stigmer.ai", reason: "QUALITY_REPORT_TOO_LARGE" } }],
            );
          return reportOf(w.runs, w.looks, w.failedBefore, input.days);
        },
        listFlaggedByAgent: (input: { readonly agentVersionHash: string; readonly pageToken: string; readonly pageSize: number }) => {
          if (state === "loading") return hangs<{ entries: Score[]; nextPageToken: string }>();
          if (fail === "look") throw down("score");
          const all = flaggedOf(w.looks, seen, agentId).filter((score) => input.agentVersionHash === "" || score.status?.agentVersionHash === input.agentVersionHash);
          const start = input.pageToken === "" ? 0 : Number(input.pageToken);
          const page = all.slice(start, start + input.pageSize);
          return { entries: page, nextPageToken: start + input.pageSize < all.length ? String(start + input.pageSize) : "" };
        },
      };
      router.service(ScoringRuleQueryController, {
        getByAgent: () => {
          if (state === "loading") return hangs();
          if (fail === "judge") throw down("scoring rule");
          return scoringRuleOf(w.judge, agentId);
        },
      });
      router.service(EvalQueryController, {
        getByAgent: () => {
          if (state === "loading") return hangs();
          if (fail === "tests") throw down("eval");
          // As the server refuses it: the reason tells an agent with no evals from one that is gone.
          const now = saved ? evals : evalsBefore;
          if (now === null) {
            throw new ConnectError("the agent has no evals yet", Code.NotFound, undefined, [
              { desc: ErrorInfoSchema, value: { domain: "stigmer.ai", reason: "AGENT_HAS_NO_EVALS" } },
            ]);
          }
          return now;
        },
        download: async () => archiveOf(w),
        // The case made from a look's answer, and the newest eval run that ran it.
        listCasesBySession: (input) => ({
          entries: looksNow()
            .filter((look) => sessionOf(look) === input.sessionId && look.test !== undefined)
            .map((look) => ({
              evalId: "evl_ledger",
              caseName: look.test!,
              runId: runIdOf(look),
              addedAt: timestampFromDate(new Date(`${w.tests[look.test!]?.made ?? look.d}T09:00:00.000Z`)),
              latestEvalRunId: `evr_q_${w.ran.find((ran) => ran.r[look.test!] !== undefined)?.id ?? ""}`,
            })),
        }),
        listVersions: () => ({ entries: evalVersionsOf(w), nextPageToken: "" }),
      });
      router.service(EvalCommandController, {
        addCaseFromRun: () => {
          if (evals === null) throw new ConnectError("the agent has no evals", Code.FailedPrecondition);
          saved = true;
          return evals;
        },
      });
      router.service(EvalRunQueryController, {
        listByAgent: () => {
          if (state === "loading") return hangs();
          if (fail === "tests" || fail === "results") throw down("eval run");
          return { entries: [...evalRuns], nextPageToken: "" };
        },
        get: (input) => {
          const found = evalRuns.find((run) => run.metadata?.id === input.value);
          if (found === undefined) throw new ConnectError(`no eval run ${input.value}`, Code.NotFound);
          return found;
        },
      });
      router.service(EvalRunCommandController, {});
      router.service(PluginQueryController, {
        getByReference: (input) => {
          const found = plugins.find((plugin) => plugin.metadata?.slug === input.slug);
          if (found === undefined) throw new ConnectError(`plugin ${input.slug} not found`, Code.NotFound);
          return found;
        },
        list: () => ({ entries: [...plugins], nextPageToken: "" }),
      });
      router.service(SessionQueryController, {
        get: (input) => {
          const look = w.looks.find((each) => sessionOf(each) === input.value);
          return create(SessionSchema, { metadata: { id: input.value, org: ORG_ID }, spec: { subject: look?.title ?? "" } });
        },
      });
      // Each look's conversation is the one answer it asked about.
      const answerOf = (look: Look) => {
        const run = samples.run({ id: runIdOf(look), sessionId: sessionOf(look), message: look.ask, agentId });
        if (run.metadata !== undefined) run.metadata.org = ORG_ID;
        return run;
      };
      router.service(RunQueryController, {
        get: (input) => {
          const look = w.looks.find((each) => runIdOf(each) === input.value);
          if (look === undefined) throw new ConnectError(`no run ${input.value}`, Code.NotFound);
          return answerOf(look);
        },
        listBySession: (input) => samples.runList(w.looks.filter((look) => sessionOf(look) === input.sessionId).map(answerOf)),
      });
      router.service(ScoreQueryController, {
        getAgentQualityReport: scoreReads.getAgentQualityReport,
        listFlaggedByAgent: scoreReads.listFlaggedByAgent,
        listBySession: (input) => ({
          entries: flaggedOf(w.looks.filter((look) => sessionOf(look) === input.sessionId), seen, agentId),
        }),
      });
    },
    render: () => (
      <div style={{ maxWidth: "72rem", margin: "0 auto", padding: "2rem 1.5rem" }}>
        <AgentDetailView headingLevel={1} org={org} slug={slug} editable primaryAction={START_SESSION} actions={MENU} onNavigateToRun={openRun} />
      </div>
    ),
  };
}

/** The console opens a conversation; the gallery has nowhere to go. */
function openRun(): void {}
