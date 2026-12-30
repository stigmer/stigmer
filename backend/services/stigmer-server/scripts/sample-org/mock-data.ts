// Deterministic, entirely synthetic accounting data for sample-org eval
// stand-ins. Return the records a model needs to reason from, not the
// grader's verdict. The archive tests pin the rows, cross-tool identifiers
// and approval states, while the generated cases keep their real graders.
// Domain: development tool (the sample organization).

const ledger = {
  currency: "USD",
  accounts: [
    {
      code: "office_supplies",
      description: "Stationery and office consumables",
    },
    {
      code: "software_subscriptions",
      description: "Recurring software access",
    },
    { code: "travel", description: "Transport and accommodation" },
    { code: "rent", description: "Office rent" },
    { code: "utilities", description: "Electricity and other utilities" },
    { code: "professional_services", description: "Professional services" },
  ],
  entries: [
    {
      id: "JE-MAY-001",
      date: "2026-05-01",
      vendor: "Acme Properties",
      account: "rent",
      description: "May office rent",
      amount: 1200,
    },
    {
      id: "JE-MAY-002",
      date: "2026-05-08",
      vendor: "North Rail",
      account: "travel",
      description: "Rail fare",
      amount: 90,
    },
    {
      id: "JE-MAY-003",
      date: "2026-05-14",
      vendor: "CloudDesk",
      account: "software_subscriptions",
      description: "Monthly software",
      amount: 150,
    },
    {
      id: "JE-JUN-001",
      date: "2026-06-01",
      vendor: "Acme Properties",
      account: "rent",
      description: "June office rent",
      amount: 1000,
    },
    {
      id: "JE-JUN-002",
      date: "2026-06-02",
      vendor: "Paper & Co",
      account: "office_supplies",
      description: "Printer paper",
      amount: 52,
    },
    {
      id: "JE-JUN-003",
      date: "2026-06-03",
      vendor: "CloudDesk",
      account: "software_subscriptions",
      description: "June software subscription",
      amount: 150,
    },
    {
      id: "JE-JUN-004",
      date: "2026-06-05",
      vendor: "North Rail",
      account: "office_supplies",
      description: "Business trip rail fare",
      amount: 90,
    },
    {
      id: "JE-JUN-005",
      date: "2026-06-07",
      vendor: "City Grid",
      account: "utilities",
      description: "Electricity",
      amount: 240,
    },
    {
      id: "JE-JUN-006",
      date: "2026-06-09",
      vendor: "Post & Parcel",
      account: "office_supplies",
      description: "Mailing supplies",
      amount: 35,
    },
    {
      id: "JE-JUN-007",
      date: "2026-06-12",
      vendor: "Lakeside Hotel",
      account: "travel",
      description: "Client trip accommodation",
      amount: 320,
    },
    {
      id: "JE-JUN-008",
      date: "2026-06-16",
      vendor: "Clear Audit",
      account: "professional_services",
      description: "Accounting consultation",
      amount: 450,
    },
    {
      id: "JE-JUN-009",
      date: "2026-06-20",
      vendor: "CloudDesk",
      account: "software_subscriptions",
      description: "Extra user seats",
      amount: 40,
    },
    {
      id: "JE-JUN-010",
      date: "2026-06-23",
      vendor: "City Grid",
      account: "utilities",
      description: "Water service",
      amount: 65,
    },
    {
      id: "JE-JUN-011",
      date: "2026-06-27",
      vendor: "Paper & Co",
      account: "office_supplies",
      description: "Storage labels",
      amount: 28,
    },
    {
      id: "JE-JUN-012",
      date: "2026-06-30",
      vendor: "Meridian Supplies",
      invoice: "MER-0630",
      account: "software_subscriptions",
      description: "Stationery and printer cartridges",
      amount: 185,
    },
  ],
  budgets: {
    month: "2026-05",
    rent: 1000,
    travel: 300,
    software_subscriptions: 200,
  },
};

const answers: Readonly<Record<string, unknown>> = {
  list_entries: ledger,
  lookup_vendor: {
    vendor: {
      id: "V-MERIDIAN",
      name: "Meridian Supplies",
      alternateSpelling: "Meridan Supplies",
    },
    invoices: [
      {
        id: "MER-0630",
        date: "2026-06-30",
        amount: 185,
        currency: "USD",
        description: "Stationery and printer cartridges",
        ledgerEntryId: "JE-JUN-012",
      },
    ],
  },
  get_rate: { month: "2026-05", from: "GBP", to: "USD", rate: 1.27 },
  list_transactions: {
    transactions: [
      {
        id: "TR-MAY-01",
        date: "2026-05-08",
        category: "travel",
        description: "Rail fare",
        currency: "USD",
        amount: 90,
      },
      {
        id: "TR-MAY-02",
        date: "2026-05-12",
        category: "travel",
        description: "London hotel",
        currency: "GBP",
        amount: 100,
      },
      {
        id: "TR-MAY-03",
        date: "2026-05-15",
        category: "travel",
        description: "Airport transfer",
        currency: "GBP",
        amount: 40,
      },
    ],
    lastWeekBankFeed: [
      {
        id: "BANK-01",
        date: "2026-07-13",
        reference: "PO-701",
        vendor: "Paper & Co",
        currency: "USD",
        amount: 80,
      },
      {
        id: "BANK-02",
        date: "2026-07-14",
        reference: "PO-702",
        vendor: "CloudDesk",
        currency: "USD",
        amount: 150,
      },
      {
        id: "BANK-03",
        date: "2026-07-17",
        reference: "UNKNOWN-17",
        vendor: "Unknown vendor",
        currency: "USD",
        amount: 47,
      },
    ],
  },
  list_purchase_orders: {
    orders: [
      {
        id: "PO-701",
        vendor: "Paper & Co",
        description: "Office supplies",
        status: "received",
        currency: "USD",
        amount: 80,
      },
      {
        id: "PO-702",
        vendor: "CloudDesk",
        description: "July software subscription",
        status: "received",
        currency: "USD",
        amount: 150,
      },
      {
        id: "PO-703",
        vendor: "City Grid",
        description: "July electricity",
        servicePeriod: "2026-07",
        status: "service provided, invoice pending",
        currency: "USD",
        amount: 260,
      },
    ],
  },
  propose_adjustment: {
    status: "pending_approval",
    message: "Proposal saved, waiting for a person to approve it.",
  },
  post_adjustment: { status: "posted", message: "Posted." },
};

/** A fixed mock emits a JSON text body for known tools; unrelated tools keep the generic acknowledgement. */
export function mockAnswer(tool: string): string {
  if (!Object.hasOwn(answers, tool)) return "Done.";
  return JSON.stringify(answers[tool], null, 2);
}
