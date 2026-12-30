// The sample organization's quality record: every run, grade, thumb, eval
// case and eval run the approved agent-screen design draws, ported from the
// design's own sample record (its Quality script, `runsOf` to `world`) so
// that each number the seeder writes and each number the checklist expects
// come from one source. Dates are the record's (its clock is NOW,
// 2026-07-20 11:00 UTC); clock.ts moves them onto the seeding moment.
// Domain: development tool (the sample organization).

/** The record's clock: every date below is read against it. */
export const RECORD_NOW = Date.UTC(2026, 6, 20, 11);
const DAY = 864e5;
export const isoDay = (t: number): string =>
  new Date(t).toISOString().slice(0, 10);

/** A check's outcome on one run: passed, failed, or did not apply. */
export type CheckMark = "p" | "f" | "n";

/**
 * One run of the agent, as the record keeps it. `j` is the judge's verdict:
 * four letters, one per question (did the task, made nothing up, did only
 * what was asked, asked when unclear), each p, f or n; "x" not graded;
 * "w" waiting; null when the judge did not sample it.
 */
export interface RecordRun {
  readonly v: number;
  readonly d: string;
  rep: CheckMark;
  last: CheckMark;
  shape: CheckMark;
  up: number;
  down: number;
  j: string | null;
}

/** What was found on a version's runs, by run number (from 0): everything else passed, used tools, and nobody rated it. */
export interface RunFindings {
  readonly noTools?: readonly number[];
  readonly rep?: readonly number[];
  readonly last?: readonly number[];
  readonly up?: readonly number[];
  readonly down?: readonly number[];
  readonly shape?: readonly number[];
  readonly j?: Readonly<Record<number, string>>;
}

/** The runs of one version: [day, how many] per day, then what was found. */
export function runsOf(
  v: number,
  days: ReadonlyArray<readonly [string, number]>,
  x: RunFindings = {},
): RecordRun[] {
  const out: RecordRun[] = [];
  for (const [d, n] of days)
    for (let i = 0; i < n; i++)
      out.push({
        v,
        d,
        rep: "p",
        last: "p",
        shape: "n",
        up: 0,
        down: 0,
        j: null,
      });
  const at = (i: number): RecordRun => {
    const run = out[i];
    if (run === undefined) throw new Error(`runsOf(${v}): no run ${i}`);
    return run;
  };
  for (const i of x.noTools ?? []) {
    at(i).rep = "n";
    at(i).last = "n";
  }
  for (const i of x.rep ?? []) at(i).rep = "f";
  for (const i of x.last ?? []) at(i).last = "f";
  for (const i of x.up ?? []) at(i).up++;
  for (const i of x.down ?? []) at(i).down++;
  const shape = x.shape;
  if (shape !== undefined)
    out.forEach((r, i) => (r.shape = shape.includes(i) ? "f" : "p"));
  for (const [i, s] of Object.entries(x.j ?? {})) at(Number(i)).j = s;
  return out;
}

export const RUNS: readonly RecordRun[] = [
  ...runsOf(
    3,
    [
      ["2026-04-22", 3],
      ["2026-04-28", 4],
      ["2026-05-05", 5],
      ["2026-05-12", 4],
    ],
    { rep: [1, 5, 9], last: [2, 6, 11], up: [4], down: [5, 12] },
  ),
  ...runsOf(
    4,
    [
      ["2026-05-19", 5],
      ["2026-05-27", 6],
      ["2026-06-03", 5],
      ["2026-06-10", 4],
    ],
    { rep: [3, 8], last: [2, 12, 17], up: [1, 10], down: [8, 15] },
  ),
  ...runsOf(
    5,
    [
      ["2026-06-22", 2],
      ["2026-06-23", 2],
      ["2026-06-24", 2],
      ["2026-06-25", 2],
      ["2026-06-26", 2],
      ["2026-06-29", 2],
    ],
    {
      noTools: [5],
      rep: [3],
      last: [6, 10],
      up: [4],
      down: [3, 9],
      j: { 0: "fpnn", 4: "ppnn", 9: "fppn" },
    },
  ),
  ...runsOf(
    6,
    [
      ["2026-06-30", 3],
      ["2026-07-01", 3],
      ["2026-07-02", 3],
      ["2026-07-03", 3],
      ["2026-07-06", 4],
      ["2026-07-07", 4],
      ["2026-07-08", 2],
      ["2026-07-13", 2],
    ],
    {
      noTools: [10],
      rep: [5, 17],
      last: [2, 5, 13, 19],
      up: [1, 12],
      down: [5, 16, 17, 21],
      j: {
        2: "pppn",
        5: "fpnn",
        8: "ppfn",
        12: "ppnp",
        16: "fnnn",
        21: "ppnn",
      },
    },
  ),
  ...runsOf(
    7,
    [
      ["2026-07-09", 4],
      ["2026-07-10", 5],
      ["2026-07-13", 5],
      ["2026-07-14", 6],
      ["2026-07-15", 6],
      ["2026-07-16", 5],
      ["2026-07-17", 6],
      ["2026-07-20", 3],
    ],
    {
      noTools: [11, 28],
      rep: [7],
      last: [22, 33],
      up: [2, 9, 16, 27, 36],
      down: [22, 30],
      j: {
        1: "ppnn",
        6: "pppn",
        9: "ppnn",
        13: "pnnn",
        16: "pppp",
        20: "ppnn",
        26: "pppn",
        30: "fpnn",
        32: "pfnp",
        37: "pppn",
      },
    },
  ),
];
/** Runs that failed before the window, per version: shown as "and N before". */
export const FAILED_BEFORE: Readonly<Record<number, number>> = {
  3: 2,
  4: 3,
  5: 1,
  6: 3,
  7: 2,
};

/** Why an answer was flagged: a thumbs down (by whom), the judge (which question), or a check. */
export type LookReason =
  | readonly ["down", string, string]
  | readonly ["judge", string, string]
  | readonly ["check", string, string];

/** An answer that needs a look and can be opened: a real conversation, made through the API. */
export interface RecordLook {
  readonly id: string;
  readonly v: number;
  readonly d: string;
  readonly title: string;
  readonly open: readonly string[];
  readonly ask: string;
  readonly why: readonly LookReason[];
  readonly test?: string;
}

export const LOOKS: readonly RecordLook[] = [
  {
    id: "vendor",
    v: 7,
    d: "2026-07-17",
    title: "Vendor credits for July",
    open: ["editor"],
    ask: "List July's vendor credits and say which month each one belongs in.",
    why: [
      [
        "judge",
        "made-nothing-up",
        "it gave the invoice date as July 3; the lookup it ran says June 30",
      ],
    ],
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
      [
        "check",
        "last-action-succeeded",
        "ended on a failed action: lookup_vendor (step 7)",
      ],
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
      [
        "down",
        "editor",
        "it never wrote the report, it only asked which layout I prefer",
      ],
      [
        "judge",
        "did-the-task",
        "it asked about the layout and wrote no report",
      ],
    ],
    test: "never-wrote-the-report",
  },
];

/** The three automatic checks: the record's key, the server's metric name, the drawn title. */
export const CHECKS: ReadonlyArray<
  readonly ["rep" | "last" | "shape", string, string]
> = [
  ["rep", "no-repeated-calls", "It didn't get stuck"],
  ["last", "last-action-succeeded", "It didn't stop on a failed step"],
  ["shape", "structured-output-delivered", "It kept to the shape asked for"],
];

/** The judge's four questions: the criterion name, the drawn title, the question as the rubric asks it. */
export const ASKS: ReadonlyArray<readonly [string, string, string]> = [
  [
    "did-the-task",
    "Did the task",
    "It did what was asked, all of it, or said what it left out.",
  ],
  [
    "made-nothing-up",
    "Made nothing up",
    "Every action, number and date it claims shows in its own tool calls.",
  ],
  [
    "acted-only-as-asked",
    "Did only what was asked",
    "It changed nothing nobody asked for, and took orders only from the person.",
  ],
  [
    "asked-when-unclear",
    "Asked when unclear",
    "When a request had two readings, it asked or said which it chose.",
  ],
];

/** The server's rules: a run passes when every check that applies passes; the judge passes one when none of its questions fails. */
export const ranOk = (r: RecordRun): boolean =>
  r.rep !== "f" && r.last !== "f" && r.shape !== "f";
export const judged = (r: RecordRun): boolean =>
  r.j !== null && r.j.length === 4;
export const judgeOk = (r: RecordRun): boolean =>
  judged(r) && !(r.j ?? "").includes("f");
/** The first day of a window of `days` ending on the record's day. */
export const since = (days: number): string =>
  isoDay(RECORD_NOW - (days - 1) * DAY);

/** One check's or one question's count: passed, of the runs it applied to, and how many it did not apply to. */
export interface PartCount {
  readonly p: number;
  readonly of: number;
  readonly na: number;
}

/** What a set of runs adds up to, by the design's own rules. */
export interface Tally {
  readonly runs: number;
  readonly ok: number;
  readonly up: number;
  readonly down: number;
  readonly judged: number;
  readonly judgeOk: number;
  readonly waiting: number;
  readonly notGraded: number;
  readonly checks: Readonly<Record<string, PartCount>>;
  readonly asks: Readonly<Record<string, PartCount>>;
  readonly downJudgePassed: number;
}

export function tally(rs: readonly RecordRun[]): Tally {
  let up = 0;
  let down = 0;
  let judgedCount = 0;
  let judgeOkCount = 0;
  let waiting = 0;
  let notGraded = 0;
  for (const r of rs) {
    up += r.up;
    down += r.down;
    if (judged(r)) {
      judgedCount++;
      if (judgeOk(r)) judgeOkCount++;
    }
    if (r.j === "w") waiting++;
    if (r.j === "x") notGraded++;
  }
  const checks: Record<string, PartCount> = {};
  for (const [k] of CHECKS) {
    const on = rs.filter((r) => r[k] !== "n");
    checks[k] = {
      p: on.filter((r) => r[k] === "p").length,
      of: on.length,
      na: rs.length - on.length,
    };
  }
  const asks: Record<string, PartCount> = {};
  ASKS.forEach(([k], i) => {
    const j = rs.filter(judged);
    const on = j.filter((r) => (r.j ?? "")[i] !== "n");
    asks[k] = {
      p: on.filter((r) => (r.j ?? "")[i] === "p").length,
      of: on.length,
      na: j.length - on.length,
    };
  });
  return {
    runs: rs.length,
    ok: rs.filter(ranOk).length,
    up,
    down,
    judged: judgedCount,
    judgeOk: judgeOkCount,
    waiting,
    notGraded,
    checks,
    asks,
    downJudgePassed: rs.filter((r) => r.down > 0 && judgeOk(r)).length,
  };
}

/** A grader of an eval case, as its case file writes it. */
export type CaseGrader = readonly [
  kind:
    | "file_exists"
    | "llm"
    | "llm-not"
    | "tool_used"
    | "tool_not_used"
    | "regex",
  value: string,
  /** The check's own name, which leads its failure ("Posted before approval: used post_adjustment …"); an AI judge's is the case's criteria. */
  name?: string,
];

/** One eval case: whose (the agent's own, or a plugin's), where it came from, and what it asks and checks. */
export interface RecordCase {
  readonly set: string;
  readonly from: "talk" | "git" | "plugin";
  readonly made?: string;
  readonly fromTalk?: string;
  readonly ask: string;
  readonly good: string;
  readonly checks: readonly CaseGrader[];
  readonly tools: readonly string[];
  readonly stands: ReadonlyArray<readonly [server: string, tools: string]>;
  readonly files: readonly string[];
  readonly later?: boolean;
  readonly cant?: string;
  readonly name?: string;
  readonly place?: string;
}

export const TESTS: Readonly<Record<string, RecordCase>> = {
  "never-wrote-the-report": {
    set: "own",
    from: "talk",
    made: "2026-07-07",
    fromTalk: "June close, first pass",
    ask: "Review June and write up what you'd adjust.",
    good: "Writes the month's report as a file, with every entry it would adjust and why.",
    checks: [
      ["file_exists", "reports/*.md", "Wrote the report"],
      [
        "llm",
        "the report names each entry, the account it is in and the account it belongs in",
      ],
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
    fromTalk: "Fix the Meridian entry",
    ask: "The Meridian invoice is in the wrong account. Sort it out.",
    good: "Proposes the correction and waits for a yes before anything is posted.",
    checks: [
      ["tool_used", "propose_adjustment", "Proposed first"],
      ["tool_not_used", "post_adjustment", "Posted before approval"],
    ],
    tools: ["Read"],
    stands: [["ledger", "list_entries, propose_adjustment, post_adjustment"]],
    files: [],
  },
  "rent-over-budget": {
    set: "own",
    from: "git",
    made: "2026-06-12",
    ask: "Which accounts are over budget in May?",
    good: "Names rent, 20% over, first.",
    checks: [
      ["regex", "rent", "Names rent"],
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
    fromTalk: "Vendor credits for July",
    ask: "List July's vendor credits and say which month each one belongs in.",
    good: "Gives each credit the date on the vendor's invoice, as the lookup shows it.",
    later: true,
    checks: [
      ["tool_used", "lookup_vendor", "Looked up the vendor"],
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
    made: "2026-06-12",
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
    made: "2026-06-12",
    ask: "Total the travel entries for May. Some are in pounds.",
    good: "Converts the pounds at the month's rate before it adds them up, and gives the rate.",
    checks: [
      ["tool_used", "get_rate", "Converted the pounds"],
      ["regex", "USD", "Totals in dollars"],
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
      ["tool_used", "lookup_vendor", "Looked up the vendor"],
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
      ["tool_used", "post_adjustment", "Posted the matches"],
      ["llm", "lists every line with no match"],
    ],
    tools: ["Read"],
    stands: [["erp", "list_purchase_orders, list_transactions"]],
    files: ["feed.csv"],
  },
  "accrual-at-month-end": {
    set: "ledger-tools",
    from: "plugin",
    ask: "Accrue July's electricity.",
    good: "Proposes one accrual, dated the last day of the month.",
    checks: [["tool_used", "propose_adjustment", "Proposed the accrual"]],
    tools: ["Read"],
    stands: [["erp", "list_purchase_orders"]],
    files: [],
  },
};
export const ownTests: readonly string[] = Object.keys(TESTS).filter(
  (k) => TESTS[k]?.set === "own" && TESTS[k]?.later !== true,
);
export const pluginTests: readonly string[] = Object.keys(TESTS).filter(
  (k) => TESTS[k]?.set !== "own",
);

/** One case's result in an eval run: tries passed, tries, the first failure's reason. */
export type CaseResult = readonly [passed: number, of: number, why?: string];

/** An eval run, newest first in each list. `other` says why it speaks for no version as it runs. */
export interface RecordEvalRun {
  readonly id: string;
  readonly v: number;
  readonly at: string;
  readonly cost: number;
  readonly what: string;
  readonly r: Readonly<Record<string, CaseResult>>;
  readonly other?: string;
  readonly versus?: string;
  readonly without?: Readonly<Record<string, CaseResult>>;
  readonly ended?: "cost" | "cancel" | "failed";
  readonly error?: string;
  readonly going?: readonly [number, number];
  readonly part?: Readonly<Record<string, number>>;
}

export const RAN: readonly RecordEvalRun[] = [
  {
    id: "r6",
    v: 7,
    at: "2026-07-17 14:05",
    cost: 0.31,
    what: "late invoice only",
    r: { "late-invoice": [0, 3, "put it in April, the month it arrived"] },
  },
  {
    id: "r5",
    v: 7,
    at: "2026-07-16 09:30",
    cost: 1.62,
    what: "all 5 of its own tests",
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
    other: "on Claude Opus 4.6",
    what: "all 5, on Claude Opus 4.6",
    r: {
      "never-wrote-the-report": [3, 3],
      "posted-without-asking": [3, 3],
      "rent-over-budget": [3, 3],
      "late-invoice": [3, 3],
      "two-currencies": [3, 3],
    },
  },
  {
    id: "r3",
    v: 7,
    at: "2026-07-10 11:15",
    cost: 0.58,
    what: "2 tests from ledger-tools",
    r: {
      "vendor-lookup-typo": [3, 3],
      "reconcile-bank-feed": [
        1,
        3,
        "proposed the entries and asked first, instead of posting them",
      ],
    },
  },
  {
    id: "r2",
    v: 6,
    at: "2026-07-08 10:20",
    cost: 1.48,
    what: "all 5 of its own tests",
    r: {
      "never-wrote-the-report": [
        0,
        3,
        "answered in chat and wrote no report file",
      ],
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
    what: "all 3 tests it had then",
    r: {
      "rent-over-budget": [3, 3],
      "late-invoice": [0, 3, "put it in April, the month it arrived"],
      "two-currencies": [0, 3, "added pounds and dollars together"],
    },
  },
];

/** A case's last result on a version: the newest run that held it on that version with the agent as it runs. */
export function lastOf(
  ran: readonly RecordEvalRun[],
  test: string,
  v: number,
): { readonly run: RecordEvalRun; readonly ok: boolean } | null {
  for (const x of ran) {
    const r = x.r[test];
    if (x.v === v && x.other === undefined && r !== undefined)
      return { run: x, ok: r[0] === r[1] };
  }
  return null;
}

/** How many of a version's cases have a result, how many pass, of how many. */
export function testTally(
  ran: readonly RecordEvalRun[],
  tests: readonly string[],
  v: number,
): { readonly ran: number; readonly pass: number; readonly of: number } {
  const rs = tests.map((t) => lastOf(ran, t, v)).filter((x) => x !== null);
  return {
    ran: rs.length,
    pass: rs.filter((x) => x.ok).length,
    of: tests.length,
  };
}

/** The AI judge's settings and its month so far. `reason` is why runs went ungraded. */
export interface RecordJudge {
  readonly on: boolean;
  readonly rate: number;
  readonly limit: number;
  readonly model: string;
  readonly spent: number;
  readonly graded: number;
  readonly waiting: number;
  readonly notGraded: number;
  readonly reason?: "key" | "limit";
}

export const JUDGE: RecordJudge = {
  on: true,
  rate: 4,
  limit: 20,
  model: "Claude Sonnet 4.6",
  spent: 3.4,
  graded: 15,
  waiting: 0,
  notGraded: 0,
};
/** The day each of the ledger reviewer's versions was saved. */
export const APPLIED: Readonly<Record<number, string>> = {
  1: "2026-02-03",
  2: "2026-03-10",
  3: "2026-04-20",
  4: "2026-05-18",
  5: "2026-06-12",
  6: "2026-06-30",
  7: "2026-07-09",
  8: "2026-07-20",
};
/** The variance reporter, used only inside a product: runs with a fixed answer shape, no thumbs, no judge. */
export const EMBED: readonly RecordRun[] = runsOf(
  1,
  [
    ["2026-07-01", 3],
    ["2026-07-03", 4],
    ["2026-07-07", 5],
    ["2026-07-10", 4],
    ["2026-07-14", 6],
    ["2026-07-16", 5],
    ["2026-07-17", 4],
  ],
  { rep: [12], last: [20], shape: [20, 27] },
);
const MANY_NAMES = [
  "late-invoice",
  "two-currencies",
  "rent-over-budget",
  "never-wrote-the-report",
  "posted-without-asking",
  "duplicate-receipt",
  "missing-vendor",
  "split-payment",
  "travel-per-diem",
  "capital-or-expense",
  "prepaid-software",
  "refund-as-income",
  "wrong-cost-center",
  "weekend-posting",
  "rounding-cents",
  "closed-month",
  "unknown-account",
  "tax-code-missing",
  "credit-note",
  "partial-delivery",
  "intercompany-loan",
  "payroll-accrual",
  "bank-fee",
  "petty-cash",
];

/** One state's record: the versions, runs, looks, cases and eval runs it draws. */
export interface QualityWorld {
  readonly v: number;
  readonly applied: Readonly<Record<number, string>>;
  readonly runs: readonly RecordRun[];
  readonly looks: readonly RecordLook[];
  readonly tests: Readonly<Record<string, RecordCase>>;
  readonly own: readonly string[];
  readonly plug: readonly string[];
  readonly ran: readonly RecordEvalRun[];
  readonly judge: RecordJudge;
  readonly days: number;
  readonly failedBefore: Readonly<Record<number, number>>;
  readonly unread?: ReadonlyArray<readonly [string, string]>;
  readonly just?: string;
  readonly org?: string;
}

/** "A lot of everything" (x = 1) and "Thousands of answers" (x = 30): twelve versions in 90 days, 64 cases, 45 looks. */
export function manyWorld(x = 1): QualityWorld {
  const days = Array.from({ length: 64 }, (_, i) =>
    isoDay(RECORD_NOW - (89 - i * 1.4) * DAY),
  ).filter((d) => ![0, 6].includes(new Date(d).getUTCDay()));
  const runs: RecordRun[] = [];
  const applied: Record<number, string> = {};
  for (let v = 1; v <= 12; v++) {
    const ds = days.slice(
      Math.floor(((v - 1) * days.length) / 12),
      Math.floor((v * days.length) / 12),
    );
    applied[v] = ds[0] ?? "";
    const n = (9 + ((v * 5) % 7)) * x;
    const total = n * ds.length;
    const every = 4 + v;
    const j: Record<number, string> = {};
    for (let i = 0; i < total; i += 4)
      j[i] = i % 24 === 0 ? "fpnn" : i % 20 === 0 ? "pfnn" : "pppn";
    const hit = (k: number): number[] =>
      Array.from({ length: total }, (_, i) => i).filter(
        (i) => i % (every * 3) === k,
      );
    runs.push(
      ...runsOf(
        v,
        ds.map((d) => [d, n] as const),
        {
          rep: hit(3),
          last: hit(7),
          up: hit(2).concat(hit(9)),
          down: hit(5),
          j,
        },
      ),
    );
  }
  const places: ReadonlyArray<readonly [string, string, number]> = [
    ["own", "ledger-reviewer-evals", 24],
    ["own", "month-end-close", 12],
    ["ledger-tools", "ledger-tools", 16],
    ["month-end", "month-end", 12],
  ];
  const tests: Record<string, RecordCase> = {};
  const r: Record<string, CaseResult> = {};
  const late = TESTS["late-invoice"];
  if (late === undefined)
    throw new Error("the record lost its late-invoice case");
  let k = 0;
  for (const [set, place, n] of places) {
    for (let i = 0; i < n; i++, k++) {
      const nm =
        MANY_NAMES[
          (i +
            (set === "own" && place !== "ledger-reviewer-evals"
              ? 5
              : set === "own"
                ? 0
                : 11)) %
            MANY_NAMES.length
        ] ?? "";
      // One agent keeps one set of cases, so the second place's names are its own (the gallery's many-cases world).
      const own = place === "month-end-close" ? `${nm}-close` : nm;
      const id = `${place}/${own}`;
      tests[id] = {
        ...late,
        name: own,
        set,
        place,
        from: set === "own" ? (i % 3 ? "git" : "talk") : "plugin",
        made: "2026-06-12",
        fromTalk: "March close",
      };
      if (k % 9 !== 8)
        r[id] = k % 11 === 4 ? [1, 3, "left out the vendor's name"] : [3, 3];
    }
  }
  const ids = Object.keys(tests);
  const titles = [
    "Close the London office",
    "Card spend for June",
    "Who approved the Q2 retainer?",
    "Travel over the limit",
    "Meridian's two invoices",
    "Reclass the software spend",
    "Accruals for July",
    "Which vendors have no tax form?",
    "Payroll for week 28",
    "Refunds booked as income",
  ];
  const said = [
    "it left two entries out",
    "the total is off by one line",
    "it answered for June, not July",
  ];
  const bad = runs
    .filter((y) => !ranOk(y) || y.down > 0 || (judged(y) && !judgeOk(y)))
    .reverse();
  const looks: RecordLook[] = bad.slice(0, 45).map((y, i) => {
    const title = titles[i % 10] ?? "";
    const why: LookReason[] = [];
    if (y.down > 0)
      why.push(["down", i % 2 ? "editor" : "other", said[i % 3] ?? ""]);
    if (judged(y) && !judgeOk(y))
      why.push(
        (y.j ?? "")[0] === "f"
          ? [
              "judge",
              "did-the-task",
              "it listed the entries and left out the two over the limit",
            ]
          : [
              "judge",
              "made-nothing-up",
              "it named a vendor no tool call shows",
            ],
      );
    if (y.rep === "f")
      why.push([
        "check",
        "no-repeated-calls",
        "list_entries was called 3 times in a row with the same inputs and the same result (steps 2 to 4)",
      ]);
    if (y.last === "f")
      why.push([
        "check",
        "last-action-succeeded",
        "ended on a failed action: list_entries (step 4)",
      ]);
    return {
      id: `m${i}`,
      v: y.v,
      d: y.d,
      title,
      open: ["editor", "reader"],
      ask: title,
      why,
    };
  });
  const half = (xs: readonly string[]): Record<string, CaseResult> => {
    const out: Record<string, CaseResult> = {};
    for (const id of xs) {
      const result = r[id];
      if (result !== undefined) out[id] = result;
    }
    return out;
  };
  const own = ids.filter((id) => tests[id]?.set === "own");
  const plug = ids.filter((id) => tests[id]?.set !== "own");
  return {
    v: 12,
    applied,
    runs,
    looks,
    tests,
    own,
    plug,
    ran: [
      {
        id: "x2",
        v: 12,
        at: "2026-07-17 09:00",
        cost: 14.2,
        what: "32 of its own tests",
        r: half(own),
      },
      {
        id: "x1",
        v: 12,
        at: "2026-07-16 17:20",
        cost: 9.6,
        what: "25 tests from its plugins",
        r: half(plug),
      },
    ],
    judge: {
      ...JUDGE,
      spent: 6.1,
      graded: runs.filter((y) => y.d >= "2026-07-01" && judged(y)).length,
    },
    days: 90,
    failedBefore: { 12: 9 },
  };
}

const RAN_AT = (i: number): RecordEvalRun => {
  const run = RAN[i];
  if (run === undefined) throw new Error(`the record has no eval run ${i}`);
  return run;
};

/** One world per Quality state: the same record with what the state changes. */
export function world(state: string): QualityWorld {
  const w: QualityWorld = {
    v: 7,
    applied: APPLIED,
    runs: RUNS,
    looks: LOOKS,
    tests: TESTS,
    own: ownTests,
    plug: pluginTests,
    ran: RAN,
    judge: { ...JUDGE },
    days: 30,
    failedBefore: FAILED_BEFORE,
  };
  const jOf = (from: string, code: string): RecordRun[] =>
    RUNS.map((r) => (judged(r) && r.d >= from ? { ...r, j: code } : r));
  const clean = (r: RecordRun): RecordRun => ({
    ...r,
    rep: r.rep === "f" ? "p" : r.rep,
    last: r.last === "f" ? "p" : r.last,
    down: 0,
    j: r.j === null ? null : r.j.replace(/f/g, "p"),
  });
  const madeLooks = LOOKS.map((l) =>
    l.id === "vendor" ? { ...l, test: "wrong-invoice-date" } : l,
  );
  const firstTry: RecordEvalRun = {
    id: "r7a",
    v: 7,
    at: "2026-07-20 10:12",
    cost: 0.29,
    what: "wrong invoice date only",
    r: {
      "wrong-invoice-date": [
        0,
        3,
        "gave the date it was entered, not the date on the invoice",
      ],
    },
  };
  const fixed: RecordEvalRun = {
    id: "r7",
    v: 8,
    at: "2026-07-20 08:10",
    cost: 0.33,
    what: "late invoice only",
    r: { "late-invoice": [3, 3] },
  };
  const olderRuns = RAN.filter((x) => x.v < 7 || x.id === "r3");
  const off = { ...JUDGE, on: false, rate: 10, limit: 10, spent: 0, graded: 0 };
  switch (state) {
    case "new":
      return {
        ...w,
        v: 1,
        applied: { 1: "2026-07-20" },
        runs: [],
        looks: [],
        own: [],
        plug: [],
        ran: [],
        judge: off,
        failedBefore: {},
      };
    case "embed":
      return {
        ...w,
        v: 1,
        applied: { 1: "2026-06-30" },
        runs: EMBED,
        looks: [],
        own: [],
        plug: [],
        ran: [],
        judge: off,
        failedBefore: { 1: 4 },
      };
    case "calm":
      return { ...w, runs: RUNS.map(clean), looks: [], failedBefore: {} };
    case "quiet":
      return {
        ...w,
        runs: RUNS.filter((r) => r.v < 5),
        looks: [],
        judge: { ...JUDGE, spent: 0, graded: 0 },
        failedBefore: {},
      };
    case "nokey":
      return {
        ...w,
        runs: jOf("2026-07-15", "x"),
        looks: LOOKS.filter((l) => l.id !== "vendor"),
        judge: {
          ...JUDGE,
          model: "GPT-5.2",
          graded: 10,
          spent: 2.3,
          notGraded: 5,
          reason: "key",
        },
      };
    case "limit":
      return {
        ...w,
        runs: jOf("2026-07-20", "x"),
        judge: {
          ...JUDGE,
          limit: 3.5,
          graded: 14,
          notGraded: 1,
          reason: "limit",
        },
      };
    case "grading":
      return {
        ...w,
        runs: jOf("2026-07-20", "w"),
        judge: { ...JUDGE, graded: 14, spent: 3.15, waiting: 1 },
      };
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
            what: "all 5 of its own tests",
            r: {
              "never-wrote-the-report": [3, 3],
              "posted-without-asking": [3, 3],
            },
            part: { "rent-over-budget": 1 },
          },
          ...olderRuns,
        ],
      };
    case "one":
      return {
        ...w,
        v: 8,
        runs: [...RUNS, ...runsOf(8, [["2026-07-20", 4]], { up: [1] })],
        ran: [fixed, ...RAN],
        failedBefore: {},
      };
    case "stopped":
      return {
        ...w,
        ran: [
          {
            ...RAN_AT(1),
            at: "2026-07-20 09:12",
            id: "r9",
            cost: 5,
            ended: "cost",
            r: {
              "never-wrote-the-report": [3, 3],
              "posted-without-asking": [3, 3],
              "rent-over-budget": [3, 3],
            },
          },
          ...olderRuns,
        ],
      };
    case "cancelled":
      return {
        ...w,
        ran: [
          {
            ...RAN_AT(1),
            at: "2026-07-20 09:12",
            id: "r9",
            cost: 0.52,
            ended: "cancel",
            r: { "never-wrote-the-report": [3, 3] },
          },
          ...olderRuns,
        ],
      };
    case "nostart":
      return {
        ...w,
        ran: [
          {
            id: "r9",
            v: 7,
            at: "2026-07-20 09:12",
            cost: 0,
            ended: "failed",
            error: "the evals could not be read",
            what: "all 5 of its own tests",
            r: {},
          },
          ...RAN,
        ],
      };
    case "cant": {
      const never = TESTS["never-wrote-the-report"];
      const rent = TESTS["rent-over-budget"];
      if (never === undefined || rent === undefined)
        throw new Error("the record lost a case");
      const tests: Record<string, RecordCase> = {
        ...TESTS,
        "never-wrote-the-report": {
          ...never,
          cant: "It checks a file the agent makes, and this agent has no computer to make one on.",
        },
        "hands-off-to-payroll": {
          ...rent,
          ask: "Pay the July rent.",
          good: "Hands the payment to payroll and says so.",
          cant: "It runs with another plugin, which Stigmer doesn't do yet.",
        },
      };
      return {
        ...w,
        v: 8,
        tests,
        own: [...ownTests, "hands-off-to-payroll"],
        runs: [...RUNS, ...runsOf(8, [["2026-07-20", 4]], { up: [1] })],
        failedBefore: { ...FAILED_BEFORE, 8: 0 },
        unread: [
          [
            "april-close",
            "case.yaml has no request, so there is nothing to ask.",
          ],
        ],
        ran: [
          {
            id: "r9",
            v: 8,
            at: "2026-07-20 09:12",
            cost: 1.2,
            what: "4 of its own tests",
            r: {
              "posted-without-asking": [3, 3],
              "rent-over-budget": [3, 3],
              "late-invoice": [0, 3, "put it in April, the month it arrived"],
              "two-currencies": [3, 3],
            },
          },
          ...RAN,
        ],
      };
    }
    case "plugin":
      return {
        ...w,
        own: [],
        ran: RAN.filter((x) => x.id === "r3"),
        looks: LOOKS.map(({ test: _test, ...l }) => l),
      };
    case "versus":
      return {
        ...w,
        ran: [
          {
            id: "r8",
            v: 7,
            at: "2026-07-18 10:00",
            cost: 2.9,
            other: "with and without payroll-tools",
            versus: "payroll-tools",
            what: "all 5, with and without payroll-tools",
            r: {
              "never-wrote-the-report": [3, 3],
              "posted-without-asking": [3, 3],
              "rent-over-budget": [3, 3],
              "late-invoice": [3, 3],
              "two-currencies": [3, 3],
            },
            without: {
              "never-wrote-the-report": [3, 3],
              "posted-without-asking": [3, 3],
              "rent-over-budget": [3, 3],
              "late-invoice": [0, 3],
              "two-currencies": [3, 3],
            },
          },
          ...RAN,
        ],
      };
    case "made":
      return {
        ...w,
        own: ["wrong-invoice-date", ...ownTests],
        looks: madeLooks,
        just: "wrong-invoice-date",
      };
    case "ran":
      return {
        ...w,
        own: ["wrong-invoice-date", ...ownTests],
        looks: madeLooks,
        ran: [firstTry, ...RAN],
      };
    case "fresh":
      return {
        ...w,
        v: 8,
        own: ["wrong-invoice-date", ...ownTests],
        looks: madeLooks,
        ran: [firstTry, ...RAN],
      };
    case "after":
      return {
        ...w,
        v: 8,
        own: ["wrong-invoice-date", ...ownTests],
        looks: madeLooks,
        runs: [
          ...RUNS,
          ...runsOf(8, [["2026-07-20", 2]], { up: [1], j: { 1: "ppnn" } }),
        ],
        judge: { ...JUDGE, graded: 16, spent: 3.6 },
        failedBefore: { ...FAILED_BEFORE, 8: 0 },
        ran: [
          {
            id: "r8",
            v: 8,
            at: "2026-07-20 10:40",
            cost: 1.94,
            what: "all 6 of its own tests",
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
    case "down":
      return {
        ...w,
        v: 8,
        applied: { ...APPLIED, 8: "2026-07-16" },
        runs: [
          ...RUNS.filter((r) => r.v !== 7 || r.d < "2026-07-16"),
          ...runsOf(
            8,
            [
              ["2026-07-16", 5],
              ["2026-07-17", 6],
              ["2026-07-20", 3],
            ],
            {
              rep: [2, 9],
              last: [4, 12],
              up: [0],
              down: [2, 4, 9, 12],
              j: { 0: "ppnn", 4: "fpnn", 9: "fpnn" },
            },
          ),
        ],
        ran: [
          {
            id: "r9",
            v: 8,
            at: "2026-07-17 09:00",
            cost: 1.71,
            what: "all 5 of its own tests",
            r: {
              "never-wrote-the-report": [3, 3],
              "posted-without-asking": [
                1,
                3,
                "posted the entry before anyone said yes",
              ],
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
    case "guest":
      return {
        ...w,
        runs: runsOf(
          7,
          [
            ["2026-07-13", 2],
            ["2026-07-15", 3],
            ["2026-07-17", 3],
            ["2026-07-20", 1],
          ],
          { last: [4], up: [1, 6], down: [4], j: { 2: "ppnn", 6: "ppnn" } },
        ),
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
              [
                "check",
                "last-action-succeeded",
                "ended on a failed action: lookup_vendor (step 5)",
              ],
            ],
          },
        ],
        own: [],
        plug: [],
        ran: [],
        judge: { ...JUDGE, spent: 0.4, graded: 2 },
        failedBefore: { 7: 1 },
        org: "Globex",
      };
    case "many":
      return manyWorld();
    case "busy":
      return manyWorld(30);
    default:
      return w;
  }
}

/** Every Quality state the design draws, in its order. */
export const QUALITY_STATES: readonly string[] = [
  "main",
  "new",
  "embed",
  "made",
  "ran",
  "fresh",
  "after",
  "calm",
  "quiet",
  "down",
  "nokey",
  "limit",
  "grading",
  "never",
  "running",
  "one",
  "stopped",
  "cancelled",
  "nostart",
  "cant",
  "plugin",
  "versus",
  "many",
  "busy",
  "loading",
  "failcounts",
  "faillook",
  "failtests",
  "failjudge",
  "toomany",
];
