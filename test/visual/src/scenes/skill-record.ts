// chart-of-accounts as the approved Skills drawing holds it: SKILL.md,
// references/accounts.csv and references/examples.md at every version,
// scripts/lookup_account.py from Version 3. The drawing's own definitions,
// so the gallery's skill page shows the drawn files, line for line.
const MD_HEAD = ["---", "name: chart-of-accounts", "description: How Acme numbers its accounts and what belongs in each.", "---", "", "# Chart of accounts", "", "How Acme numbers its accounts. Use it whenever you code an expense,", "check a coding, or propose an adjustment.", "", "## The ranges", "", "| Range | What belongs there |", "| --- | --- |", "| 1000 to 1999 | Assets: cash, receivables, equipment |"];
const MD_PREPAID_ROW = "| 1400 to 1499 | Prepaid expenses: bills paid months ahead |";
const MD_RANGES = ["| 2000 to 2999 | Liabilities: payables, accruals, loans |", "| 3000 to 3999 | Equity |", "| 4000 to 4999 | Revenue |", "| 5000 to 5999 | Cost of sales |", "| 6000 to 6999 | Operating expenses, by department |", ""];
const MD_TRAVEL = ["## Travel and meals", "", "Travel and meals are coded apart:", "", "- 6410 Travel: fares, hotels, mileage.", "- 6420 Meals: meals while travelling or with customers.", "- A receipt with both is split by line, never coded whole.", ""];
const MD_PREPAID = ["## Bills paid ahead", "", "A bill paid for several months ahead goes to the 1400s first,", "then moves to its expense month by month. Never expense it whole.", ""];
const MD_FIND2 = ["## Finding an account", "", "1. Look the vendor up in `references/accounts.csv`.", "2. If two accounts fit equally well, ask; don't guess.", ""];
const MD_FIND3 = ["## Finding an account", "", "1. Look the vendor up in `references/accounts.csv`.", "2. If the vendor isn't there, run `scripts/lookup_account.py`", "   with a word from the invoice.", "3. If two accounts fit equally well, ask; don't guess.", ""];
const MD_TAIL = ["## Examples", "", "`references/examples.md` holds eighteen worked codings,", "one for each common expense.", "", "## Never", "", "- Never code to 9999 (suspense) without saying why.", "- Never change a posted entry; propose an adjustment."];
const SKILL_MD: Readonly<Record<2 | 3 | 4, readonly string[]>> = {
  2: [...MD_HEAD, ...MD_RANGES, ...MD_FIND2, ...MD_TAIL],
  3: [...MD_HEAD, ...MD_RANGES, ...MD_TRAVEL, ...MD_FIND3, ...MD_TAIL],
  4: [...MD_HEAD, MD_PREPAID_ROW, ...MD_RANGES, ...MD_TRAVEL, ...MD_PREPAID, ...MD_FIND3, ...MD_TAIL],
};
const EXAMPLES_MD = ["# Worked codings", "", "| Expense | Account |", "| --- | --- |", "| Flight to a customer | 6410 Travel |", "| Hotel for a conference | 6410 Travel |", "| Parking at a client | 6410 Travel |", "| Dinner with a customer | 6420 Meals |", "| Laptop for a new hire | 1510 Equipment |", "| Office rent, one month | 6110 Rent |", "| Cloud hosting | 6230 Software and hosting |", "| Legal advice | 6310 Professional fees |", "| Courier | 6520 Postage and delivery |", "| Stationery | 6510 Office supplies |", "| Bank charges | 6610 Bank fees |", "| Staff training | 6720 Training |", "| Customer refund | 4900 Refunds |", "| Card payment fee | 6610 Bank fees |"];
const LOOKUP_PY = ['"""Find an account by vendor, or by a word from the invoice."""', "import csv", "import sys", "", 'ACCOUNTS = "references/accounts.csv"', "", "", "def load(path=ACCOUNTS):", '    with open(path, newline="") as f:', "        return list(csv.DictReader(f))", "", "", "def lookup(word, rows):", "    word = word.lower()", '    hits = [r for r in rows if word in r["vendor"].lower()]', "    if not hits:", '        # no vendor matched: try the account names', '        hits = [r for r in rows if word in r["name"].lower()]', "    return hits", "", "", 'if __name__ == "__main__":', "    rows = load()", '    for r in lookup(" ".join(sys.argv[1:]), rows)[:5]:', '        print(r["account"], r["name"], "-", r["vendor"])'];
// accounts.csv: 200 vendors by kind, 12 travel and meals vendors (one account before Version 3, two after), 7 bills paid ahead from Version 4
const CSV_A = ["Acorn", "Birch", "Cedar", "Delta", "Elm", "Fern", "Granite", "Harbor", "Iris", "Juniper", "Kestrel", "Linden", "Maple", "Nova", "Oak", "Pine", "Quarry", "River", "Summit", "Tide"];
const CSV_B = [["Supplies", "6510", "Office supplies"], ["Systems", "1510", "Equipment"], ["Partners", "6310", "Professional fees"], ["Logistics", "6520", "Postage and delivery"], ["Media", "6810", "Advertising"], ["Print", "6510", "Office supplies"], ["Software", "6230", "Software and hosting"], ["Legal", "6310", "Professional fees"], ["Labs", "5110", "Materials"], ["Works", "5120", "Subcontractors"]];
const CSV_TRAVEL = ["Skyline Air", "Harborview Hotels", "CityCab", "Rail North", "Lakeside Inn", "Northwind Air", "Metro Cars", "Parkway Rentals"];
const CSV_MEALS = ["Corner Bistro", "Bean and Leaf", "Noodle House", "Lunchbox Delivery"];
const CSV_PREPAID = [["Shield Insurance", "1410", "Prepaid insurance"], ["Tower Offices", "1420", "Prepaid rent"], ["Cloudline Annual", "1430", "Prepaid software"], ["Safeguard Cover", "1410", "Prepaid insurance"], ["Plaza Leases", "1420", "Prepaid rent"], ["Keystone Insurance", "1410", "Prepaid insurance"], ["Northgate Offices", "1420", "Prepaid rent"]];
function accountsCsv(n: number): string[] {
  const rows: string[][] = [];
  for (const a of CSV_A) for (const [b, acc, name] of CSV_B) rows.push([`${a} ${b}`, acc, name]);
  for (const t of CSV_TRAVEL) rows.push(n >= 3 ? [t, "6410", "Travel"] : [t, "6400", "Travel and meals"]);
  for (const m of CSV_MEALS) rows.push(n >= 3 ? [m, "6420", "Meals"] : [m, "6400", "Travel and meals"]);
  if (n >= 4) for (const p of CSV_PREPAID) rows.push(p);
  rows.sort((x: string[], y: string[]) => x[0] < y[0] ? -1 : 1);
  return ["vendor,account,name", ...rows.map((r) => r.join(","))];
}
const CSV_ROWS = (n: number): number => accountsCsv(n).length - 1;
// A skill version's package.
function skillPkg(n: 2 | 3 | 4): Record<string, readonly string[]> {
  const f: Record<string, readonly string[]> = { "SKILL.md": SKILL_MD[n], "references/accounts.csv": accountsCsv(n), "references/examples.md": EXAMPLES_MD };
  if (n >= 3) f["scripts/lookup_account.py"] = LOOKUP_PY;
  return f;
}

export { CSV_ROWS, SKILL_MD, skillPkg };
