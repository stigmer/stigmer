/**
 * OrgSwitcher picks organizations by id: it lists every organization in the
 * order the server returns them, choosing one in the menu makes it active
 * (and remembered by id), reports the choice and closes the menu, choosing
 * the active one again does nothing, and an organization created from the menu becomes the
 * active one once the list is fetched again. The create dialog is a form, so
 * a click outside it leaves it open with what was typed. An organization open outside
 * the caller's list (a child its parent's admin opened) is the menu's first,
 * checked item, "Child of" its parent, until another is chosen. A list that
 * fails to load shows its error and loads again on Retry.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup, within } from "@testing-library/react";
import type { ReactNode } from "react";
import type { Organization } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/api_pb";
import { StigmerContext } from "@stigmer/react-core";
import { openMenu } from "../../__tests__/helpers/open-menu";
import { OrgProvider, useActiveOrgId } from "../OrgProvider";
import { OrgSwitcher } from "../OrgSwitcher";
import { ACME_ID, GLOBEX_ID } from "./org-fixture";

afterEach(cleanup);

// happy-dom does not implement the native dialog show/close methods.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close() {
    this.open = false;
  };
});

const INITECH_ID = "org_01jcccccccccccccccccccccccc";

function org(id: string, slug: string, parentOrg = ""): Organization {
  return { metadata: { id, slug, name: slug }, spec: { parentOrg } } as Organization;
}

const ACME = org(ACME_ID, "acme");
const GLOBEX = org(GLOBEX_ID, "globex");
const INITECH = org(INITECH_ID, "initech");

/** Each fetch answers the next list; the last one repeats. */
function clientFor(lists: Organization[][], create = vi.fn(), get = vi.fn()) {
  let calls = 0;
  const listMine = vi.fn(async () => {
    const entries = lists[Math.min(calls, lists.length - 1)];
    calls += 1;
    return { entries, nextPageToken: "" };
  });
  return { organization: { listMine, create, get } };
}

function ActiveId() {
  return <output aria-label="active org">{useActiveOrgId()}</output>;
}

function renderSwitcher(client: unknown, onOrgChanged = vi.fn()) {
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <StigmerContext.Provider value={client as never}>
        <OrgProvider>{children}</OrgProvider>
      </StigmerContext.Provider>
    );
  }
  render(
    <>
      <OrgSwitcher onOrgChanged={onOrgChanged} />
      <ActiveId />
    </>,
    { wrapper: Wrapper },
  );
  return onOrgChanged;
}

describe("OrgSwitcher", () => {
  beforeEach(() => localStorage.clear());

  it("lists every organization in the order the server returns them", async () => {
    renderSwitcher(clientFor([[GLOBEX, ACME, INITECH]]));
    await waitFor(() => expect(screen.getByLabelText("active org").textContent).toBe(GLOBEX_ID));

    await openMenu(screen.getByRole("button", { name: "Organization menu" }));
    const names = screen.getAllByRole("menuitemradio").map((item) => item.textContent);
    expect(names).toEqual(["globex", "acme", "initech"]);
  });

  it("switches to the organization chosen by its id and remembers the id", async () => {
    const onOrgChanged = renderSwitcher(clientFor([[ACME, GLOBEX]]));
    await waitFor(() => expect(screen.getByLabelText("active org").textContent).toBe(ACME_ID));

    await openMenu(screen.getByRole("button", { name: "Organization menu" }));
    const active = screen.getByRole("menuitemradio", { name: /acme/ });
    expect(active.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("menuitemradio", { name: /globex/ }));

    await waitFor(() => expect(screen.getByLabelText("active org").textContent).toBe(GLOBEX_ID));
    expect(onOrgChanged).toHaveBeenCalledWith(GLOBEX);
    expect(localStorage.getItem("stigmer:activeOrg")).toBe(GLOBEX_ID);
  });

  it("closes the menu once an organization is chosen", async () => {
    renderSwitcher(clientFor([[ACME, GLOBEX]]));
    await waitFor(() => expect(screen.getByLabelText("active org").textContent).toBe(ACME_ID));

    await openMenu(screen.getByRole("button", { name: "Organization menu" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /globex/ }));

    await waitFor(() => expect(screen.getByLabelText("active org").textContent).toBe(GLOBEX_ID));
    await waitFor(() => expect(screen.queryByRole("menuitemradio")).toBeNull());
  });

  it("does nothing when the active organization is chosen again", async () => {
    const onOrgChanged = renderSwitcher(clientFor([[ACME, GLOBEX]]));
    await waitFor(() => expect(screen.getByLabelText("active org").textContent).toBe(ACME_ID));

    await openMenu(screen.getByRole("button", { name: "Organization menu" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /acme/ }));

    expect(onOrgChanged).not.toHaveBeenCalled();
    expect(screen.getByLabelText("active org").textContent).toBe(ACME_ID);
  });

  it("makes an organization created from the menu the active one", async () => {
    const create = vi.fn().mockResolvedValue(INITECH);
    const onOrgChanged = renderSwitcher(clientFor([[ACME, GLOBEX], [ACME, GLOBEX, INITECH]], create));
    await waitFor(() => expect(screen.getByLabelText("active org").textContent).toBe(ACME_ID));

    await openMenu(screen.getByRole("button", { name: "Organization menu" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Create organization" }));
    fireEvent.change(await screen.findByPlaceholderText("e.g. Acme Corp"), {
      target: { value: "initech" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create organization" }));

    await waitFor(() => expect(screen.getByLabelText("active org").textContent).toBe(INITECH_ID));
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ name: "initech", slug: "initech" }));
    expect(onOrgChanged).toHaveBeenCalledWith(INITECH);
    expect(localStorage.getItem("stigmer:activeOrg")).toBe(INITECH_ID);
  });

  it("keeps the create dialog and its typed name open on a click outside it", async () => {
    renderSwitcher(clientFor([[ACME, GLOBEX]]));
    await waitFor(() => expect(screen.getByLabelText("active org").textContent).toBe(ACME_ID));

    await openMenu(screen.getByRole("button", { name: "Organization menu" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Create organization" }));
    const dialog = await screen.findByRole("dialog", { name: "Create organization" });
    const name = screen.getByPlaceholderText("e.g. Acme Corp");
    fireEvent.change(name, { target: { value: "initech" } });

    // A backdrop click lands on the <dialog> element itself.
    fireEvent.click(dialog);

    expect((dialog as HTMLDialogElement).open).toBe(true);
    expect((screen.getByPlaceholderText("e.g. Acme Corp") as HTMLInputElement).value).toBe("initech");
  });

  it("closes the create dialog from its header's close button and from the form's Cancel", async () => {
    renderSwitcher(clientFor([[ACME, GLOBEX]]));
    await waitFor(() => expect(screen.getByLabelText("active org").textContent).toBe(ACME_ID));

    await openMenu(screen.getByRole("button", { name: "Organization menu" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Create organization" }));
    const dialog = await screen.findByRole("dialog", { name: "Create organization" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect((dialog as HTMLDialogElement).open).toBe(false));

    await openMenu(screen.getByRole("button", { name: "Organization menu" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Create organization" }));
    const again = await screen.findByRole("dialog", { name: "Create organization" });
    fireEvent.click(within(again).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect((again as HTMLDialogElement).open).toBe(false));
  });

  it("lists an opened child first, checked, as a child of its parent, until another is chosen", async () => {
    const childId = "org_01jdddddddddddddddddddddddd";
    const child = org(childId, "acme-customer", ACME_ID);
    localStorage.setItem("stigmer:activeOrg", childId);
    const onOrgChanged = renderSwitcher(
      clientFor([[ACME, GLOBEX]], vi.fn(), vi.fn().mockResolvedValue(child)),
    );
    await waitFor(() => expect(screen.getByLabelText("active org").textContent).toBe(childId));

    const trigger = screen.getByRole("button", { name: "Organization menu" });
    expect(trigger.textContent).toContain("acme-customer");
    await openMenu(trigger);
    const items = screen.getAllByRole("menuitemradio");
    expect(items.map((item) => item.textContent)).toEqual([
      "acme-customerChild of acme",
      "acme",
      "globex",
    ]);
    expect(items[0].getAttribute("aria-checked")).toBe("true");
    expect(items[1].getAttribute("aria-checked")).toBe("false");

    fireEvent.click(screen.getByRole("menuitemradio", { name: /globex/ }));

    await waitFor(() => expect(screen.getByLabelText("active org").textContent).toBe(GLOBEX_ID));
    expect(onOrgChanged).toHaveBeenCalledTimes(1);
    expect(onOrgChanged).toHaveBeenCalledWith(GLOBEX);
    expect(localStorage.getItem("stigmer:activeOrg")).toBe(GLOBEX_ID);
    // The choice closes the menu; opened again, it lists the caller's own alone.
    await waitFor(() => expect(screen.queryByRole("menuitemradio")).toBeNull());
    await openMenu(screen.getByRole("button", { name: "Organization menu" }));
    expect(screen.getAllByRole("menuitemradio").map((item) => item.textContent)).toEqual([
      "acme",
      "globex",
    ]);
  });

  it.each([
    ["a child whose parent the caller's list lacks", "org_01jzzzzzzzzzzzzzzzzzzzzzzz", "Child organization"],
    // Its slug only repeats its name, so the name stands alone.
    ["an organization with no parent", "", ""],
  ])("labels an opened organization that is %s", async (_label, parentOrg, detail) => {
    const id = "org_01jeeeeeeeeeeeeeeeeeeeeeee";
    localStorage.setItem("stigmer:activeOrg", id);
    renderSwitcher(clientFor([[ACME, GLOBEX]], vi.fn(), vi.fn().mockResolvedValue(org(id, "elsewhere", parentOrg))));
    await waitFor(() => expect(screen.getByLabelText("active org").textContent).toBe(id));

    await openMenu(screen.getByRole("button", { name: "Organization menu" }));
    const first = screen.getAllByRole("menuitemradio")[0];
    expect(first.textContent).toBe(`elsewhere${detail}`);
    expect(first.getAttribute("aria-checked")).toBe("true");
  });

  it("draws a slug that only repeats the name once, and a different slug under its name", async () => {
    const named = { metadata: { id: INITECH_ID, slug: "initech", name: "Initech Holdings" }, spec: { parentOrg: "" } } as Organization;
    renderSwitcher(clientFor([[ACME, named]]));
    await waitFor(() => expect(screen.getByLabelText("active org").textContent).toBe(ACME_ID));

    await openMenu(screen.getByRole("button", { name: "Organization menu" }));
    expect(screen.getAllByRole("menuitemradio").map((item) => item.textContent)).toEqual(["acme", "Initech Holdingsinitech"]);
  });

  it("keeps a long name readable: one line with its full text in the trigger, wrapped in full in the menu (stigmer#3630)", async () => {
    const name = "Acme Trading and Logistics International";
    const slug = "acme-trading-and-logistics-intl";
    const long = { metadata: { id: ACME_ID, slug, name }, spec: { parentOrg: "" } } as Organization;
    renderSwitcher(clientFor([[long]]));
    await waitFor(() => expect(screen.getByLabelText("active org").textContent).toBe(ACME_ID));

    const trigger = screen.getByRole("button", { name: "Organization menu" });
    const triggerName = within(trigger).getByText(name);
    expect(triggerName.className).toContain("stg:truncate");
    // A crowded bar shortens the name, never past a few letters: the name keeps a floor.
    expect(triggerName.className).toContain("stg:min-w-[4ch]");
    // One line: the slug lives in the menu.
    expect(within(trigger).queryByText(slug)).toBeNull();

    await openMenu(trigger);
    const item = screen.getByRole("menuitemradio");
    for (const text of [name, slug]) {
      const line = within(item).getByText(text);
      expect(line.className).toContain("stg:break-words");
      expect(line.className).not.toContain("stg:truncate");
    }
  });

  it("shows a failed load and loads the list again on Retry", async () => {
    let calls = 0;
    const listMine = vi.fn(async () => {
      calls += 1;
      if (calls === 1) throw new Error("organizations unavailable");
      return { entries: [ACME], nextPageToken: "" };
    });
    renderSwitcher({ organization: { listMine, create: vi.fn(), get: vi.fn() } });

    expect(await screen.findByText("organizations unavailable")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry loading organizations" }));

    await waitFor(() => expect(screen.getByLabelText("active org").textContent).toBe(ACME_ID));
    expect(listMine).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("organizations unavailable")).toBeNull();
  });
});

describe("OrgSwitcher in the top bar", () => {
  beforeEach(() => localStorage.clear());

  it("draws the active organization's name on one line, and switches from the same menu", async () => {
    const onOrgChanged = renderSwitcher(
      clientFor([[{ metadata: { id: ACME_ID, slug: "acme", name: "Acme" }, spec: { parentOrg: "" } } as Organization, GLOBEX]]),
    );
    await waitFor(() => expect(screen.getByLabelText("active org").textContent).toBe(ACME_ID));
    const trigger = screen.getByRole("button", { name: "Organization menu" });
    // The name alone: the slug lives in the menu, so the bar keeps one line.
    expect(trigger.textContent).toBe("Acme");

    await openMenu(trigger);
    fireEvent.click(screen.getByRole("menuitemradio", { name: /globex/ }));
    await waitFor(() => expect(screen.getByLabelText("active org").textContent).toBe(GLOBEX_ID));
    expect(onOrgChanged).toHaveBeenCalledWith(GLOBEX);
  });
});
