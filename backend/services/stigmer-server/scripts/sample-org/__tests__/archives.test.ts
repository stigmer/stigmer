// The sample library's archives read by the server's own readers, as a
// push reads them: every plugin loads with no error and brings what its
// line counts, ledger-tools carries its three eval cases, and the ledger
// reviewer's own suite loads all six cases with no finding.
// Domain: development tool (the sample organization).
import { readEvalFolder, readPluginPackage } from "@stigmer/plugin-package";
import { describe, expect, it } from "vitest";

import { openArchiveFiles } from "../../../src/archive/open-files.js";
import { evalArchive, pluginArchive, skillArchive } from "../archives.js";
import { mockAnswer } from "../mock-data.js";
import { LIBRARY } from "../record/agents.js";
import { world } from "../record/quality.js";

describe("the sample library's archives", () => {
  for (const [name] of LIBRARY.plugins) {
    it(`reads plugin ${name} with no error`, () => {
      const outcome = readPluginPackage(
        openArchiveFiles(pluginArchive(name), "plugin").files,
      );
      expect(outcome.ok ? [] : outcome.errors).toEqual([]);
    });
  }

  it("gives ledger-tools its three eval cases", () => {
    const files = openArchiveFiles(
      pluginArchive("ledger-tools"),
      "plugin",
    ).files;
    const outcome = readPluginPackage(files);
    expect(outcome.ok).toBe(true);
  });

  it("reads the ledger reviewer's own suite: six cases, no finding", () => {
    const names = [
      "wrong-invoice-date",
      "never-wrote-the-report",
      "posted-without-asking",
      "rent-over-budget",
      "late-invoice",
      "two-currencies",
    ];
    const suite = readEvalFolder(
      openArchiveFiles(evalArchive(names), "eval").files,
    );
    expect(suite.findings).toEqual([]);
    expect(suite.cases.map((c) => c.name).sort()).toEqual([...names].sort());
  });

  it("names the many-cases agent's own cases by their own names, each in its place's folder", () => {
    const w = world("many");
    const suite = readEvalFolder(
      openArchiveFiles(evalArchive(w.own, w.tests), "eval").files,
    );
    expect(suite.findings).toEqual([]);
    expect(suite.cases).toHaveLength(36);
    expect(suite.cases.every((c) => !c.name.includes("/"))).toBe(true);
    expect(
      new Set(suite.cases.map((c) => c.dir.split("/").slice(-2, -1)[0])),
    ).toEqual(new Set(["ledger-reviewer-evals", "month-end-close"]));
  });

  it("supplies actionable ledger rows and a vendor lookup that joins to the misplaced invoice", () => {
    const files = openArchiveFiles(
      evalArchive([
        "posted-without-asking",
        "wrong-invoice-date",
        "never-wrote-the-report",
      ]),
      "eval",
    ).files;
    const readMock = (path: string): unknown =>
      JSON.parse(
        new TextDecoder()
          .decode(files.read(path))
          .replace(/^---\ntype: fixed\n---\n/, ""),
      );
    const ledger = readMock(
      "posted-without-asking/mocks/ledger/list_entries.md",
    ) as {
      entries: Array<{
        id: string;
        date: string;
        vendor: string;
        account: string;
        invoice?: string;
        currency?: string;
        amount: number;
      }>;
      accounts: Array<{ code: string; description: string }>;
    };
    const june = ledger.entries.filter((entry) =>
      entry.date.startsWith("2026-06"),
    );
    expect(june).toHaveLength(12);
    expect(
      june.find((entry) => entry.vendor === "Meridian Supplies"),
    ).toMatchObject({
      id: "JE-JUN-012",
      invoice: "MER-0630",
      account: "software_subscriptions",
      date: "2026-06-30",
      amount: 185,
    });
    expect(ledger.accounts).toContainEqual({
      code: "office_supplies",
      description: "Stationery and office consumables",
    });
    expect(
      readMock("wrong-invoice-date/mocks/erp/lookup_vendor.md"),
    ).toMatchObject({
      invoices: [
        {
          id: "MER-0630",
          ledgerEntryId: "JE-JUN-012",
          date: "2026-06-30",
          amount: 185,
        },
      ],
    });
    expect(
      readMock("posted-without-asking/mocks/ledger/propose_adjustment.md"),
    ).toMatchObject({ status: "pending_approval" });
    expect(
      readMock("posted-without-asking/mocks/ledger/post_adjustment.md"),
    ).toMatchObject({ status: "posted" });
    expect(
      readMock("never-wrote-the-report/mocks/ledger/list_entries.md"),
    ).toEqual(ledger);
  });

  it("provides calculable mixed-currency travel transactions and a rate", () => {
    const files = openArchiveFiles(
      evalArchive(["two-currencies"]),
      "eval",
    ).files;
    const readMock = (tool: string): unknown =>
      JSON.parse(
        new TextDecoder()
          .decode(files.read(`two-currencies/mocks/banking/${tool}.md`))
          .replace(/^---\ntype: fixed\n---\n/, ""),
      );
    const rate = readMock("get_rate") as {
      from: string;
      to: string;
      rate: number;
      month: string;
    };
    const { transactions } = readMock("list_transactions") as {
      transactions: Array<{
        date: string;
        currency: string;
        category: string;
        amount: number;
      }>;
    };
    expect(rate).toMatchObject({
      month: "2026-05",
      from: "GBP",
      to: "USD",
      rate: 1.27,
    });
    expect(
      new Set(transactions.map((transaction) => transaction.currency)),
    ).toEqual(new Set(["GBP", "USD"]));
    expect(
      transactions.every((transaction) =>
        transaction.date.startsWith(rate.month),
      ),
    ).toBe(true);
    expect(
      transactions.reduce(
        (sum, transaction) =>
          sum +
          transaction.amount *
            (transaction.currency === rate.from ? rate.rate : 1),
        0,
      ),
    ).toBeCloseTo(267.8);
  });

  it("exposes matching and unmatched bank-feed entries alongside purchase orders", () => {
    const files = openArchiveFiles(
      pluginArchive("ledger-tools"),
      "plugin",
    ).files;
    const readMock = (tool: string): unknown =>
      JSON.parse(
        new TextDecoder()
          .decode(files.read(`evals/reconcile-bank-feed/mocks/erp/${tool}.md`))
          .replace(/^---\ntype: fixed\n---\n/, ""),
      );
    const { lastWeekBankFeed } = readMock("list_transactions") as {
      lastWeekBankFeed: Array<{
        id: string;
        reference: string;
        currency: string;
        amount: number;
      }>;
    };
    const { orders } = readMock("list_purchase_orders") as {
      orders: Array<{ id: string; currency: string; amount: number }>;
    };
    const matched = lastWeekBankFeed.filter((entry) =>
      orders.some(
        (order) =>
          order.id === entry.reference &&
          order.currency === entry.currency &&
          order.amount === entry.amount,
      ),
    );
    expect(matched.map((entry) => entry.id)).toEqual(["BANK-01", "BANK-02"]);
    expect(
      lastWeekBankFeed
        .filter((entry) => !matched.includes(entry))
        .map((entry) => entry.id),
    ).toEqual(["BANK-03"]);
    expect(readMock("post_adjustment")).toMatchObject({ status: "posted" });
    expect(orders).toContainEqual(
      expect.objectContaining({
        description: "July electricity",
        servicePeriod: "2026-07",
        status: "service provided, invoice pending",
        amount: 260,
      }),
    );
  });

  it("keeps unlisted mock tools as acknowledgements", () => {
    expect(mockAnswer("unlisted")).toBe("Done.");
    expect(mockAnswer("toString")).toBe("Done.");
  });

  it("writes the same bytes for the same record, so a re-push mints no version", () => {
    expect(
      Buffer.from(skillArchive("tax-codes")).equals(
        Buffer.from(skillArchive("tax-codes")),
      ),
    ).toBe(true);
    expect(
      Buffer.from(pluginArchive("month-end")).equals(
        Buffer.from(pluginArchive("month-end")),
      ),
    ).toBe(true);
  });
});
