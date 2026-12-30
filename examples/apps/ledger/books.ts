/**
 * Two fictional customers' quarterly books. Each has a miscoded subscription
 * and a distinct chart, so the example can show a correction and prove that
 * a caller cannot read or adjust another customer's accounts. Each server
 * copies the sample lines before it accepts adjustments.
 */
export interface LedgerLine {
  readonly date: string;
  readonly account: string;
  readonly amount: number;
  readonly memo: string;
}

export interface SampleBook {
  readonly accounts: readonly string[];
  readonly lines: readonly LedgerLine[];
}

export const ACME: SampleBook = {
  accounts: ["Travel", "Software", "Office Supplies"],
  lines: [
    { date: "2026-10-06", account: "Travel", amount: 120, memo: "Acme hosted software subscription" },
    { date: "2026-10-19", account: "Travel", amount: 450, memo: "Acme train tickets" },
    { date: "2026-11-03", account: "Office Supplies", amount: 85, memo: "Acme stationery" },
  ],
};

export const GLOBEX: SampleBook = {
  accounts: ["Travel", "Software", "Warehouse Supplies"],
  lines: [
    { date: "2026-10-08", account: "Travel", amount: 95, memo: "Globex hosted software subscription" },
    { date: "2026-11-11", account: "Travel", amount: 300, memo: "Globex rail tickets" },
    { date: "2026-11-23", account: "Warehouse Supplies", amount: 55, memo: "Globex packing tape" },
  ],
};
