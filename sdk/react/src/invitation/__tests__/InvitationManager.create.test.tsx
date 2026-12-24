/**
 * Pins InvitationManager's create form: it offers the two usage limits, each
 * with the line that says who the link admits, it asks for an expiry the
 * server's 30-day limit accepts, and when the server refuses the new link the
 * form stays open and shows the refusal in an alert, with the list left as it
 * was. The data hooks run for real against a hand-built client.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StigmerContext } from "@stigmer/react-core";
import { InvitationManager } from "../InvitationManager";

const server = vi.hoisted(() => ({ singleOrg: true }));
// The active organization, for how the empty list names it.
vi.mock("../../organization/OrgProvider.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../organization/OrgProvider.js")>()),
  useOptionalOrg: () => ({ activeOrg: { metadata: { id: "org_acme", slug: "acme" } } }),
}));

afterEach(() => {
  cleanup();
  server.singleOrg = true;
});

function renderManager(createInvitation: (input: { expiresAt: Date }) => Promise<never>) {
  const client = {
    invitation: {
      list: async () => ({ entries: [], nextPageToken: "" }),
      create: createInvitation,
    },
    grant: { checkMyPermission: async () => ({ isAuthorized: false }) },
    platform: { getServerInfo: async () => ({ singleOrg: server.singleOrg }) },
  };
  render(
    <StigmerContext.Provider value={client as never}>
      <InvitationManager org="org_acme" />
    </StigmerContext.Provider>,
  );
}

describe("InvitationManager create form", () => {
  it("describes each usage limit by who the link admits", async () => {
    renderManager(async () => {
      throw new Error("unused");
    });

    fireEvent.click((await screen.findAllByRole("button", { name: "New invite link" }))[0]!);

    const unlimited = screen.getByRole("radio", { name: /Unlimited/ });
    const single = screen.getByRole("radio", { name: /Single use/ });
    expect(unlimited.closest("label")?.textContent).toContain("Anyone with the link can join");
    expect(single.closest("label")?.textContent).toContain("One person only");
    expect((unlimited as HTMLInputElement).checked).toBe(true);
  });

  it("shows the server's refusal in an alert and keeps the form open", async () => {
    const createInvitation = vi.fn(async (): Promise<never> => {
      throw new Error("the organization has reached its invitation limit");
    });
    renderManager(createInvitation);

    fireEvent.click((await screen.findAllByRole("button", { name: "New invite link" }))[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Create invite link" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/reached its invitation limit/);
    expect(createInvitation).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy());
    expect(screen.getByText(/No invite links yet/)).toBeTruthy();
  });

  it("asks for the default 30 days less five minutes, so a clock ahead of the server's still gets a link", async () => {
    const createInvitation = vi.fn(async (_input: { expiresAt: Date }): Promise<never> => {
      throw new Error("unused");
    });
    renderManager(createInvitation);
    fireEvent.click((await screen.findAllByRole("button", { name: "New invite link" }))[0]!);

    const before = Date.now();
    fireEvent.click(screen.getByRole("button", { name: "Create invite link" }));
    const after = Date.now();

    await waitFor(() => expect(createInvitation).toHaveBeenCalledTimes(1));
    const lifetime = 30 * 24 * 60 * 60 * 1000 - 5 * 60 * 1000;
    const expiresAt = createInvitation.mock.calls[0]![0].expiresAt.getTime();
    expect(expiresAt).toBeGreaterThanOrEqual(before + lifetime);
    expect(expiresAt).toBeLessThanOrEqual(after + lifetime);
  });

  it("names the organization in the empty list's line only where the server holds several", async () => {
    server.singleOrg = false;
    renderManager(async () => {
      throw new Error("unused");
    });
    expect(await screen.findByText("Make a link to bring people into acme with the role you choose.")).toBeTruthy();
    cleanup();

    // A server that holds one organization never names it.
    server.singleOrg = true;
    renderManager(async () => {
      throw new Error("unused");
    });
    expect(await screen.findByText("Make a link to bring people into this organization with the role you choose.")).toBeTruthy();
  });
});
