// The skills' record: chart-of-accounts as the skills' design draws it.
// Version 1 is the one-file skill every library skill starts as; Versions 2
// and 3 each say what changed, come from the finance team's repository (all
// three pushed by Ada: only an organization admin may push a skill), and
// carry the package the design shows (the rules, the accounts list, worked
// codings and, from Version 3, a lookup script), Version 3 tagged stable.
// Three agents name it, each its own way: the ledger reviewer follows the
// newest, Support triage the tag, Month-end close holds Version 1.
// Domain: development tool (the sample organization).

/** The skill the design draws whole. */
export const CHART = "chart-of-accounts";

/** The repository Versions 2 and 3 are pushed from. */
export const CHART_REPO = "https://github.com/acme/finance-skills";

/** A version of chart-of-accounts past the first: who pushed it, on which record day, what changed, from which commit. */
export interface ChartVersion {
  readonly n: 2 | 3;
  readonly by: string;
  readonly d: string;
  readonly note: string;
  readonly commit: string;
  readonly tag?: string;
}

/** Version 1's record day and pusher (the one-file skill the library pushes). */
export const CHART_FIRST = { by: "ada", d: "2026-06-30" } as const;

/** Versions 2 and 3, oldest first. */
export const CHART_VERSIONS: readonly ChartVersion[] = [
  {
    n: 2,
    by: "ada",
    d: "2026-07-07",
    note: "Adds the 6000s: operating expenses by department.",
    commit: "4a1c9e2b7f30d5a18c64e9b2f0a7d3c51e8b6a94",
  },
  {
    n: 3,
    // The design draws Grace; only an organization admin may push a skill, and Grace is Acme's editor.
    by: "ada",
    d: "2026-07-16",
    note: "Splits travel from meals; adds the account-lookup script.",
    commit: "9f2c41d07ab3e85c2d19f6a40b7e3c8d5a21f096",
    tag: "stable",
  },
];

/** How each agent that names chart-of-accounts follows it: the newest, a tag, or held at a version. */
export const CHART_USERS = [
  { org: "acme", slug: "ledger-reviewer", way: "newest" },
  { org: "acme", slug: "support-triage", way: "tag", tag: "stable" },
  { org: "acme", slug: "month-end-close", way: "held", at: 1 },
] as const;

/** The day Support triage and Month-end close add the skill: a version after their first. */
export const CHART_NAMED = {
  "support-triage": {
    d: "2026-07-17",
    by: "grace",
    note: "Codes each expense ticket by the chart of accounts.",
  },
  "month-end-close": {
    d: "2026-07-03",
    by: "grace",
    note: "Holds the chart of accounts at the version the close was checked against.",
  },
} as const;

const HEAD = [
  "---",
  `name: ${CHART}`,
  "description: How Acme numbers its accounts and what belongs in each.",
  "---",
  "",
  "# Chart of accounts",
  "",
  "How Acme numbers its accounts. Use it whenever you code an expense,",
  "check a coding, or propose an adjustment.",
  "",
  "## The ranges",
  "",
  "| Range | What belongs there |",
  "| --- | --- |",
  "| 1000 to 1999 | Assets: cash, receivables, equipment |",
];
const RANGES = [
  "| 2000 to 2999 | Liabilities: payables, accruals, loans |",
  "| 3000 to 3999 | Equity |",
  "| 4000 to 4999 | Revenue |",
  "| 5000 to 5999 | Cost of sales |",
  "| 6000 to 6999 | Operating expenses, by department |",
  "",
];
const TRAVEL = [
  "## Travel and meals",
  "",
  "Travel and meals are coded apart:",
  "",
  "- 6410 Travel: fares, hotels, mileage.",
  "- 6420 Meals: meals while travelling or with customers.",
  "- A receipt with both is split by line, never coded whole.",
  "",
];
const FIND2 = [
  "## Finding an account",
  "",
  "1. Look the vendor up in `references/accounts.csv`.",
  "2. If two accounts fit equally well, ask; don't guess.",
  "",
];
const FIND3 = [
  "## Finding an account",
  "",
  "1. Look the vendor up in `references/accounts.csv`.",
  "2. If the vendor isn't there, run `scripts/lookup_account.py`",
  "   with a word from the invoice.",
  "3. If two accounts fit equally well, ask; don't guess.",
  "",
];
const TAIL = [
  "## Examples",
  "",
  "`references/examples.md` holds eighteen worked codings,",
  "one for each common expense.",
  "",
  "## Never",
  "",
  "- Never code to 9999 (suspense) without saying why.",
  "- Never change a posted entry; propose an adjustment.",
];
const SKILL_MD: Readonly<Record<2 | 3, readonly string[]>> = {
  2: [...HEAD, ...RANGES, ...FIND2, ...TAIL],
  3: [...HEAD, ...RANGES, ...TRAVEL, ...FIND3, ...TAIL],
};
const EXAMPLES = [
  "# Worked codings",
  "",
  "| Expense | Account |",
  "| --- | --- |",
  "| Flight to a customer | 6410 Travel |",
  "| Hotel for a conference | 6410 Travel |",
  "| Parking at a client | 6410 Travel |",
  "| Dinner with a customer | 6420 Meals |",
  "| Laptop for a new hire | 1510 Equipment |",
  "| Office rent, one month | 6110 Rent |",
  "| Cloud hosting | 6230 Software and hosting |",
  "| Legal advice | 6310 Professional fees |",
  "| Courier | 6520 Postage and delivery |",
  "| Stationery | 6510 Office supplies |",
  "| Bank charges | 6610 Bank fees |",
  "| Staff training | 6720 Training |",
  "| Customer refund | 4900 Refunds |",
  "| Card payment fee | 6610 Bank fees |",
];
const LOOKUP = [
  '"""Find an account by vendor, or by a word from the invoice."""',
  "import csv",
  "import sys",
  "",
  'ACCOUNTS = "references/accounts.csv"',
  "",
  "",
  "def load(path=ACCOUNTS):",
  '    with open(path, newline="") as f:',
  "        return list(csv.DictReader(f))",
  "",
  "",
  "def lookup(word, rows):",
  "    word = word.lower()",
  '    hits = [r for r in rows if word in r["vendor"].lower()]',
  "    if not hits:",
  "        # no vendor matched: try the account names",
  '        hits = [r for r in rows if word in r["name"].lower()]',
  "    return hits",
  "",
  "",
  'if __name__ == "__main__":',
  "    rows = load()",
  '    for r in lookup(" ".join(sys.argv[1:]), rows)[:5]:',
  '        print(r["account"], r["name"], "-", r["vendor"])',
];

const VENDOR_NAMES = [
  "Acorn",
  "Birch",
  "Cedar",
  "Delta",
  "Elm",
  "Fern",
  "Granite",
  "Harbor",
  "Iris",
  "Juniper",
  "Kestrel",
  "Linden",
  "Maple",
  "Nova",
  "Oak",
  "Pine",
  "Quarry",
  "River",
  "Summit",
  "Tide",
];
const VENDOR_KINDS: ReadonlyArray<readonly [string, string, string]> = [
  ["Supplies", "6510", "Office supplies"],
  ["Systems", "1510", "Equipment"],
  ["Partners", "6310", "Professional fees"],
  ["Logistics", "6520", "Postage and delivery"],
  ["Media", "6810", "Advertising"],
  ["Print", "6510", "Office supplies"],
  ["Software", "6230", "Software and hosting"],
  ["Legal", "6310", "Professional fees"],
  ["Labs", "5110", "Materials"],
  ["Works", "5120", "Subcontractors"],
];
const TRAVEL_VENDORS = [
  "Skyline Air",
  "Harborview Hotels",
  "CityCab",
  "Rail North",
  "Lakeside Inn",
  "Northwind Air",
  "Metro Cars",
  "Parkway Rentals",
];
const MEAL_VENDORS = [
  "Corner Bistro",
  "Bean and Leaf",
  "Noodle House",
  "Lunchbox Delivery",
];

/** The accounts list at version `n`: 200 vendors by kind and 12 travel and meals vendors, one account before Version 3 and two from it. */
export function accountsCsv(n: 2 | 3): string[] {
  const rows: string[][] = [];
  for (const a of VENDOR_NAMES)
    for (const [b, account, name] of VENDOR_KINDS)
      rows.push([`${a} ${b}`, account, name]);
  for (const t of TRAVEL_VENDORS)
    rows.push(n >= 3 ? [t, "6410", "Travel"] : [t, "6400", "Travel and meals"]);
  for (const m of MEAL_VENDORS)
    rows.push(n >= 3 ? [m, "6420", "Meals"] : [m, "6400", "Travel and meals"]);
  rows.sort((x, y) => ((x[0] ?? "") < (y[0] ?? "") ? -1 : 1));
  return ["vendor,account,name", ...rows.map((r) => r.join(","))];
}

/** chart-of-accounts' package at version `n`, path to text, as the design draws it. */
export function chartPackage(n: 2 | 3): Record<string, string> {
  const files: Record<string, string> = {
    "SKILL.md": `${SKILL_MD[n].join("\n")}\n`,
    "references/accounts.csv": `${accountsCsv(n).join("\n")}\n`,
    "references/examples.md": `${EXAMPLES.join("\n")}\n`,
  };
  if (n >= 3) files["scripts/lookup_account.py"] = `${LOOKUP.join("\n")}\n`;
  return files;
}
