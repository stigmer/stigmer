// The licenses console end to end over a mock client: every state (the
// edition notice by provider and by server answer, the access notice, the
// empty calendar, a failed read that still offers Issue license), the
// calendar's order under the page's purpose line, the detail titled by its
// customer as every settings detail is, the detail's ticket
// (read on open, copied without being shown) and issuer line (a name and
// an address, or an address once), the issue path (the SDK input
// sent, landing on the detail with the created ticket and no second read),
// the refusals (a contract rule before sending, at its own field, a limit
// below 1 among them; a duplicate from the server), the new-customer duplicate guard and Renew's pre-fill.

import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { StigmerError, type LicenseInput } from "@stigmer/client";
import { Feature } from "@stigmer/apis/ai/stigmer/platform/v1/entitlement_pb";
import { LicenseTerm } from "@stigmer/apis/ai/stigmer/platform/v1/license_pb";
import { StigmerContext } from "@stigmer/react-core";
import { DeploymentModeContext } from "@stigmer/react-core";
import { FetchCacheContext } from "@stigmer/react-core/internal";
import { LicensesConsole } from "../LicensesConsole";
import { license, type LicenseFixture } from "./fixtures";

const NOW = new Date("2026-09-28T09:00:00Z");

interface MockLicenseClient {
  list: ReturnType<typeof vi.fn>;
  get: ReturnType<typeof vi.fn>;
  create: ReturnType<typeof vi.fn>;
}

function mockClient(overrides: Partial<MockLicenseClient> = {}): { license: MockLicenseClient } {
  return {
    license: {
      list: vi.fn().mockResolvedValue({ entries: [], nextPageToken: "" }),
      get: vi.fn(),
      create: vi.fn(),
      ...overrides,
    },
  };
}

function renderConsole(client: unknown, mode: "local" | "cloud" = "cloud") {
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <FetchCacheContext.Provider value={null}>
        <DeploymentModeContext.Provider value={mode}>
          <StigmerContext.Provider value={client as never}>{children}</StigmerContext.Provider>
        </DeploymentModeContext.Provider>
      </FetchCacheContext.Provider>
    );
  }
  return render(<LicensesConsole now={NOW} />, { wrapper: Wrapper });
}

const trialFirst = license({
  id: "lic_trial",
  term: LicenseTerm.trial,
  issuedAt: "2026-09-01T00:00:00Z",
  expiresAt: "2026-10-01T00:00:00Z",
  maxUsers: 5,
  maxOrgs: 1,
});
const PAID_RENEWAL: LicenseFixture = {
  id: "lic_paid",
  issuedAt: "2026-09-25T00:00:00Z",
  expiresAt: "2027-10-01T00:00:00Z",
  graceUntil: "2027-10-31T00:00:00Z",
  maxUsers: 50,
  features: [Feature.channels],
  notes: "PO 4411",
};
const paidRenewal = license(PAID_RENEWAL);
const globexExpiring = license({
  id: "lic_globex",
  customerId: "cus_globex",
  customerName: "Globex",
  contactEmail: "it@globex.test",
  issuedAt: "2025-10-01T00:00:00Z",
  expiresAt: "2026-10-01T00:00:00Z",
});

function rowNames(): string[] {
  const table = screen.getByRole("table", { name: "Licenses" });
  return within(table)
    .getAllByRole("row")
    .slice(1)
    .map((row) => within(row).getAllByRole("button")[0]?.textContent ?? "");
}

afterEach(() => {
  cleanup();
});

describe("LicensesConsole states", () => {
  it("says the edition does not issue licenses, without asking the server", () => {
    const client = mockClient();
    renderConsole(client, "local");
    expect(screen.getByRole("status").textContent).toMatch(/Licenses come with Stigmer Cloud, which issues them/);
    expect(screen.getByRole("heading", { name: "Licenses" })).toBeTruthy();
    expect(client.license.list).not.toHaveBeenCalled();
  });

  it("says the same when the server answers that it does not implement licenses", async () => {
    renderConsole(
      mockClient({ list: vi.fn().mockRejectedValue(new StigmerError("unknown", "not implemented", 12)) }),
    );
    await waitFor(() => expect(screen.getByText(/Licenses come with Stigmer Cloud, which issues them/)).toBeTruthy());
  });

  it("shows the access notice to a non-operator", async () => {
    renderConsole(
      mockClient({
        list: vi.fn().mockRejectedValue(new StigmerError("permission-denied", "only platform operators", 7)),
      }),
    );
    await waitFor(() => expect(screen.getByText("Platform operator access required")).toBeTruthy());
  });

  it("still offers Issue license when the licenses fail to load, and opens the issue form from it", async () => {
    const user = userEvent.setup();
    renderConsole(mockClient({ list: vi.fn().mockRejectedValue(new Error("the server did not answer in time")) }));
    expect(await screen.findByText("Couldn't load the licenses.")).toBeTruthy();
    expect(screen.getByText("Every Stigmer license issued, ordered by when it needs renewing.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Issue license/ }));
    expect(screen.getByRole("heading", { name: "Issue license" })).toBeTruthy();
  });

  it("invites the first issue when nothing has been issued", async () => {
    const user = userEvent.setup();
    renderConsole(mockClient());
    await waitFor(() => expect(screen.getByText("No licenses issued yet")).toBeTruthy());
    await user.click(screen.getByRole("button", { name: /Issue license/ }));
    expect(screen.getByRole("heading", { name: "Issue license" })).toBeTruthy();
  });
});

describe("LicensesConsole calendar", () => {
  it("says what the page is for under its title and lists what needs action first, renewed licenses last", async () => {
    renderConsole(mockClient({ list: vi.fn().mockResolvedValue({ entries: [trialFirst, paidRenewal, globexExpiring], nextPageToken: "" }) }));
    await waitFor(() => expect(screen.getByRole("table", { name: "Licenses" })).toBeTruthy());

    const header = screen.getByRole("heading", { name: "Licenses" }).closest("header")!;
    const purpose = within(header).getByText("Every Stigmer license issued, ordered by when it needs renewing.");
    expect(purpose.className).toContain("stg:text-sm");
    expect(within(header).getByRole("button", { name: /Issue license/ })).toBeTruthy();
    expect(rowNames()).toEqual(["Globex", "Acme Corp", "Acme Corp"]);
    const rows = within(screen.getByRole("table", { name: "Licenses" })).getAllByRole("row");
    expect(within(rows[1]!).getByText("Renew soon")).toBeTruthy();
    expect(within(rows[2]!).getByText("Active")).toBeTruthy();
    expect(within(rows[3]!).getByText("Renewed")).toBeTruthy();
    expect(within(rows[2]!).getByText("Sep 30, 2027")).toBeTruthy();
    expect(within(rows[3]!).getAllByRole("cell")[2]!.textContent).toBe("5 users · 1 organization");
  });
});

describe("LicensesConsole detail", () => {
  it("reads the ticket as it opens and copies it without showing it", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window.navigator, "clipboard", { value: { writeText }, configurable: true });
    const client = mockClient({
      list: vi.fn().mockResolvedValue({ entries: [paidRenewal], nextPageToken: "" }),
      get: vi.fn().mockResolvedValue(license({ ...PAID_RENEWAL, ticket: "eyJhbGciOiJFZERTQSJ9.payload.sig" })),
    });
    renderConsole(client);

    await user.click(await screen.findByRole("button", { name: "Acme Corp" }));
    expect(client.license.get).toHaveBeenCalledWith("lic_paid");
    // The customer is the page's title, drawn as every settings detail's
    // title, with the way back to the list above it.
    const title = screen.getByRole("heading", { level: 2, name: "Acme Corp" });
    expect(title.className).toContain("stg:text-xl");
    expect(title.className).toContain("stg:font-semibold");
    expect(screen.getByRole("button", { name: "Licenses" })).toBeTruthy();
    // The record is one section of label and value pairs.
    const record = screen.getByRole("heading", { name: "The license" }).closest("section")!;
    expect(within(record).getByText("Signing key").tagName).toBe("DT");
    expect(screen.getByText("Paid")).toBeTruthy();
    expect(screen.getByText("PO 4411")).toBeTruthy();
    // No server reads a license's features, so the detail names none of the
    // ones this license lists.
    expect(screen.queryByText("Features")).toBeNull();
    expect(screen.queryByText("Slack and WhatsApp")).toBeNull();
    expect(screen.queryByText(/eyJhbGciOiJFZERTQSJ9/)).toBeNull();

    const copy = await screen.findByRole("button", { name: /Copy ticket/ });
    await waitFor(() => expect((copy as HTMLButtonElement).disabled).toBe(false));
    await user.click(copy);
    expect(writeText).toHaveBeenCalledWith("eyJhbGciOiJFZERTQSJ9.payload.sig");
    expect(screen.queryByText(/eyJhbGciOiJFZERTQSJ9/)).toBeNull();

    await user.click(screen.getByRole("button", { name: /Show ticket/ }));
    expect(screen.getByText("eyJhbGciOiJFZERTQSJ9.payload.sig")).toBeTruthy();
  });

  it.each([
    ["a name and an address", "Ada Lovelace", "ada@stigmer.test", "by Ada Lovelace (ada@stigmer.test)"],
    ["an account called by its address", "ada@stigmer.test", "ada@stigmer.test", "by ada@stigmer.test"],
    ["an account called by its address in another case", "Ada@Stigmer.test", "ada@stigmer.test", "by ada@stigmer.test"],
    ["an address alone", "", "ada@stigmer.test", "by ada@stigmer.test"],
  ])("names the issuer once: %s", async (_case, displayName, email, line) => {
    const user = userEvent.setup();
    const issued = license({ ...PAID_RENEWAL, issuer: { displayName, email } });
    const client = mockClient({
      list: vi.fn().mockResolvedValue({ entries: [issued], nextPageToken: "" }),
      get: vi.fn().mockResolvedValue(issued),
    });
    renderConsole(client);

    await user.click(await screen.findByRole("button", { name: "Acme Corp" }));
    expect(await screen.findByText(line)).toBeTruthy();
  });
});

describe("LicensesConsole issue", () => {
  it("issues to a new customer and lands on the detail with the created ticket", async () => {
    const user = userEvent.setup();
    const created = license({
      id: "lic_new",
      customerId: "cus_new",
      customerName: "Initech",
      contactEmail: "ops@initech.test",
      issuedAt: NOW.toISOString(),
      expiresAt: "2027-09-28T00:00:00Z",
      graceUntil: "2027-10-28T00:00:00Z",
      ticket: "created.ticket.sig",
    });
    const client = mockClient({ create: vi.fn().mockResolvedValue(created) });
    renderConsole(client);

    await user.click(await screen.findByRole("button", { name: /Issue license/ }));
    await user.type(screen.getByLabelText(/Display name/), "Initech");
    await user.type(screen.getByLabelText(/Contact email/), "ops@initech.test");
    await user.click(screen.getByLabelText(/Paid/));
    await user.type(screen.getByLabelText(/Max users/), "25");
    // A license carries limits only: the form offers no features.
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByText("Paid license for Initech until 2027-09-27")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Issue license" }));

    expect(client.license.create).toHaveBeenCalledTimes(1);
    const input = client.license.create.mock.calls[0]![0] as LicenseInput;
    expect(input).toMatchObject({
      name: "Paid license for Initech until 2027-09-27",
      org: "",
      customer: { displayName: "Initech", contactEmail: "ops@initech.test" },
      entitlements: { limits: { maxUsers: 25 } },
      term: LicenseTerm.paid,
      expiresAt: new Date("2027-09-28T00:00:00Z"),
      graceUntil: new Date("2027-10-28T00:00:00Z"),
    });
    expect(input.entitlements).toEqual({ limits: { maxUsers: 25 } });
    expect(input.customer.id).toMatch(/^cus_[0-9a-hjkmnp-tv-z]{26}$/);

    await waitFor(() => expect(screen.getByText(/License issued and signed/)).toBeTruthy());
    expect(screen.getByRole("button", { name: /Copy ticket/ })).toBeTruthy();
    expect(client.license.get).not.toHaveBeenCalled();
  });

  it("says a lapsed license stops only growth, with or without grace (#3016)", async () => {
    const user = userEvent.setup();
    renderConsole(mockClient({}));

    await user.click(await screen.findByRole("button", { name: /Issue license/ }));
    await user.type(screen.getByLabelText(/Display name/), "Initech");
    const grace = screen.getByLabelText(/Grace period/);
    await user.clear(grace);
    await user.type(grace, "0");
    expect(
      screen.getByText(
        "No grace period: from the day after, the licensed server stops creating organizations, teams and federation issuers; everything already there keeps working.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/server stops the day after/)).toBeNull();

    await user.clear(grace);
    await user.type(grace, "14");
    expect(screen.getByText(/Then 14 days of grace, while the licensed server keeps serving and warns\. After that it stops creating organizations/)).toBeTruthy();
  });

  it("holds a draft that breaks a contract rule and says which field", async () => {
    const user = userEvent.setup();
    const client = mockClient();
    renderConsole(client);

    await user.click(await screen.findByRole("button", { name: /Issue license/ }));
    await user.type(screen.getByLabelText(/Display name/), "Initech");
    await user.type(screen.getByLabelText(/Contact email/), "not-an-address");
    expect(screen.getByText("Enter the address renewal notices go to.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Issue license" }));
    expect(client.license.create).not.toHaveBeenCalled();
  });

  it("holds a limit below 1 at its own field, by the contract's rule", async () => {
    const user = userEvent.setup();
    const client = mockClient();
    renderConsole(client);

    await user.click(await screen.findByRole("button", { name: /Issue license/ }));
    await user.type(screen.getByLabelText(/Display name/), "Initech");
    await user.type(screen.getByLabelText(/Contact email/), "ops@initech.test");
    await user.type(screen.getByLabelText(/Max users/), "0");
    await user.type(screen.getByLabelText(/Max organizations/), "-3");
    expect(screen.getAllByText("Enter at least 1, or leave it empty for unlimited.")).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: "Issue license" }));
    expect(client.license.create).not.toHaveBeenCalled();
  });

  it("explains a duplicate issue refused by the server", async () => {
    const user = userEvent.setup();
    const client = mockClient({
      create: vi.fn().mockRejectedValue(new StigmerError("already-exists", "license already exists", 6)),
    });
    renderConsole(client);

    await user.click(await screen.findByRole("button", { name: /Issue license/ }));
    await user.type(screen.getByLabelText(/Display name/), "Initech");
    await user.type(screen.getByLabelText(/Contact email/), "ops@initech.test");
    await user.click(screen.getByRole("button", { name: "Issue license" }));
    await waitFor(() => expect(screen.getByText(/This license was already issued/)).toBeTruthy());
  });

  it("steers a new customer that duplicates an existing one back to the picker", async () => {
    const user = userEvent.setup();
    renderConsole(mockClient({ list: vi.fn().mockResolvedValue({ entries: [globexExpiring], nextPageToken: "" }) }));

    await user.click(await screen.findByRole("button", { name: /Issue license/ }));
    await user.click(screen.getByLabelText("New customer"));
    await user.type(screen.getByLabelText(/Contact email/), "IT@globex.test");
    await user.click(screen.getByRole("button", { name: "Use Globex" }));
    expect((screen.getByLabelText(/Licensed customer/) as HTMLSelectElement).value).toBe("cus_globex");
  });

  it("renews from the customer's current license with its terms and continued coverage", async () => {
    const user = userEvent.setup();
    // The renewal carries none of the license's features forward, since no
    // server reads a license's features.
    const current = license({
      id: "lic_globex",
      customerId: "cus_globex",
      customerName: "Globex",
      contactEmail: "it@globex.test",
      issuedAt: "2025-10-01T00:00:00Z",
      expiresAt: "2026-10-01T00:00:00Z",
      features: [Feature.channels],
    });
    const client = mockClient({
      list: vi.fn().mockResolvedValue({ entries: [current], nextPageToken: "" }),
      get: vi.fn().mockResolvedValue(current),
    });
    renderConsole(client);

    await user.click(await screen.findByRole("button", { name: "Globex" }));
    await user.click(screen.getByRole("button", { name: /Renew/ }));
    expect(screen.getByRole("heading", { name: "Renew license" })).toBeTruthy();
    // A renewal's customer is fixed and said as text: no picker to change it.
    const customerSection = screen.getByRole("region", { name: "Customer" });
    expect(within(customerSection).getByText("Globex")).toBeTruthy();
    expect(within(customerSection).queryByRole("combobox")).toBeNull();
    expect((screen.getByLabelText(/Paid/) as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByRole("checkbox")).toBeNull();
    // Covered through 2026-09-30, so the renewal starts 2026-10-01.
    expect(screen.getByText("Paid license for Globex until 2027-09-30")).toBeTruthy();
  });
});