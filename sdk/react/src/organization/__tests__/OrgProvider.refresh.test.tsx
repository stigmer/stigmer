/**
 * What reading the organizations again does to the page they are read under
 * (stigmer#3691). A page here is a half-typed message and the organization
 * menu, under the kit's own gate, which draws its loading and error screens
 * in the page's place.
 *
 * A refresh that leaves the person where they are happens behind the page:
 * the message stays, the menu shows the new list once it arrives, a failure
 * keeps the list and shows in the menu's place with Retry, and an
 * organization the person switches to meanwhile stays active. Everything
 * else starts over behind the loading screen: moving to another
 * organization, also because the active one is gone, so no page is ever
 * under a different organization than it was drawn for; trying again with
 * nothing left to show; and a new client, which may act for another person,
 * so what the last one read is never kept.
 *
 * Retry and Try again are clicked, not called: a button hands its handler
 * the click event, which must never be read as an organization's name.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Code } from "@connectrpc/connect";
import { StigmerError } from "@stigmer/client";
import type { Organization } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/api_pb";
import { StigmerContext } from "@stigmer/react-core";
import { OrgGateView } from "../../gate/OrgGateView";
import { OrgProvider, useOrg, type OrgContextValue } from "../OrgProvider";
import { OrgSwitcher } from "../OrgSwitcher";
import { useOrgGate } from "../useOrgGate";
import { ACME_ID, GLOBEX_ID, orgEntry } from "./org-fixture";

// The gate's failure screen ends in a help line that asks the server for
// its contact; the screen itself is what these tests look for.
vi.mock("../../help/HelpLink.js", () => ({
  HelpLink: () => null,
  FailureHelpLine: () => null,
}));

afterEach(cleanup);
beforeEach(() => localStorage.clear());

const CHILD_ID = "org_01jccccccccccccccccccccccc";
const TYPED = "Please check the invoice from";
const LOADING = "Loading your organizations…";

const acme = orgEntry(ACME_ID, "acme");
const globex = orgEntry(GLOBEX_ID, "globex");
const child = orgEntry(CHILD_ID, "acme-customer");

const unavailable = () => new StigmerError("unavailable", "server unreachable", Code.Unavailable);
const notFound = () => new StigmerError("not-found", "organization not found", Code.NotFound);

/** A server call the test answers, or refuses, when it chooses to. */
function heldCall<T>() {
  const waiting: { resolve: (value: T) => void; reject: (reason: Error) => void }[] = [];
  const call = vi.fn((_ref?: string) => new Promise<T>((resolve, reject) => waiting.push({ resolve, reject })));
  /** Settles the oldest call still waiting, once it was made. */
  const settle = async (how: { answer: T } | { refuse: Error }) => {
    await vi.waitFor(() => expect(waiting.length).toBeGreaterThan(0));
    const next = waiting.shift()!;
    await act(async () => ("answer" in how ? next.resolve(how.answer) : next.reject(how.refuse)));
  };
  return { call, settle };
}

/** A server whose list and single reads the test answers one by one. */
function server() {
  const list = heldCall<{ entries: Organization[]; nextPageToken: string }>();
  const get = heldCall<Organization>();
  return {
    client: { organization: { listMine: list.call, get: get.call } } as never,
    listMine: list.call,
    get: get.call,
    lists: (...entries: Organization[]) => list.settle({ answer: { entries, nextPageToken: "" } }),
    refusesList: () => list.settle({ refuse: unavailable() }),
    reads: (org: Organization) => get.settle({ answer: org }),
    findsNone: () => get.settle({ refuse: notFound() }),
  };
}

let context: OrgContextValue;

/** The gate and the page of a console, as its hosts put them together. */
function Page() {
  context = useOrg();
  const { state, retry } = useOrgGate({ isBypassed: false });
  return (
    <OrgGateView state={state} retry={retry} onCreated={() => {}}>
      <textarea aria-label="Message" />
      <OrgSwitcher />
    </OrgGateView>
  );
}

function app(client: never) {
  return (
    <StigmerContext.Provider value={client}>
      <OrgProvider>
        <Page />
      </OrgProvider>
    </StigmerContext.Provider>
  );
}

const messageBox = () => screen.queryByLabelText<HTMLTextAreaElement>("Message");
const menu = () => screen.getByRole("button", { name: "Organization menu" });
const activeId = () => context.activeOrg?.metadata?.id;

/** Types into the page, and answers a check that this same page still stands. */
function type(): () => void {
  const box = messageBox()!;
  fireEvent.change(box, { target: { value: TYPED } });
  return () => {
    expect(messageBox(), "the page was taken down").toBe(box);
    expect(box.value).toBe(TYPED);
  };
}

describe("a refresh that leaves the person where they are", () => {
  it.each([
    ["no target", undefined],
    ["the active organization's id", ACME_ID],
    ["the active organization's slug", "acme"],
  ])("given %s, reads the list behind the page and then shows it", async (_label, target) => {
    const { client, lists } = server();
    render(app(client));
    await lists(acme, globex);
    const pageStands = type();

    act(() => void context.refresh(target));
    pageStands();
    expect(context.isLoading).toBe(false);

    await lists(orgEntry(ACME_ID, "acme-labs"), globex);
    pageStands();
    expect(menu().textContent).toBe("acme-labs");
    expect(activeId()).toBe(ACME_ID);
  });

  it("keeps the list and the page when it fails, and the menu's Retry reads it again", async () => {
    const { client, lists, refusesList, reads, get } = server();
    render(app(client));
    await lists(acme);
    // One the list doesn't hold, so that reading it again has to name it.
    act(() => void context.setActiveOrg(child));
    const pageStands = type();

    act(() => void context.refresh());
    await refusesList();
    pageStands();
    expect(context.orgs).toEqual([acme]);
    expect(activeId()).toBe(CHILD_ID);
    expect(screen.getByText("server unreachable")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Retry loading organizations" }));
    await lists(acme);
    await reads(child);
    pageStands();
    expect(get.mock.calls).toEqual([[CHILD_ID]]);
    expect(screen.queryByText("server unreachable")).toBeNull();
    expect(menu().textContent).toBe("acme-customer");
  });

  it("lets a switch made while the list loads stand", async () => {
    const { client, lists } = server();
    render(app(client));
    await lists(acme, globex);

    act(() => void context.refresh(ACME_ID));
    act(() => void context.setActiveOrg(globex));
    await lists(acme, globex, child);

    expect(activeId()).toBe(GLOBEX_ID);
    expect(localStorage.getItem("stigmer:activeOrg")).toBe(GLOBEX_ID);
    expect(context.orgs).toEqual([acme, globex, child]);
  });

  it("lets a switch made while an organization outside the list is read stand", async () => {
    const { client, lists, reads } = server();
    render(app(client));
    await lists(acme, globex);
    act(() => void context.setActiveOrg(child));

    act(() => void context.refresh(CHILD_ID));
    await lists(acme, globex);
    act(() => void context.setActiveOrg(globex));
    await reads(child);

    expect(activeId()).toBe(GLOBEX_ID);
    expect(localStorage.getItem("stigmer:activeOrg")).toBe(GLOBEX_ID);
  });

  it("gives way to the form for a first organization once the person is in none", async () => {
    const { client, lists } = server();
    render(app(client));
    await lists(acme);

    act(() => void context.refresh());
    await lists();

    expect(messageBox()).toBeNull();
    expect(screen.getByRole("heading", { name: "You're not in an organization yet" })).toBeTruthy();
    expect(activeId()).toBeUndefined();
  });
});

describe("a read that starts over", () => {
  it("shows the loading screen while it moves the person to another organization", async () => {
    const { client, lists } = server();
    render(app(client));
    await lists(acme);

    act(() => void context.refresh(GLOBEX_ID));
    expect(messageBox()).toBeNull();
    expect(screen.getByText(LOADING)).toBeTruthy();

    await lists(acme, globex);
    expect(menu().textContent).toBe("globex");
  });

  it("shows the loading screen while it moves the person out of an organization they can no longer open", async () => {
    const { client, lists, findsNone } = server();
    render(app(client));
    await lists(acme, globex);

    act(() => void context.refresh());
    await lists(globex);
    await findsNone();
    expect(messageBox()).toBeNull();
    expect(screen.getByText(LOADING)).toBeTruthy();

    await lists(globex);
    await findsNone();
    expect(menu().textContent).toBe("globex");
    expect(localStorage.getItem("stigmer:activeOrg")).toBe(GLOBEX_ID);
  });

  it("restores the remembered organization when Try again follows a failed first load", async () => {
    localStorage.setItem("stigmer:activeOrg", GLOBEX_ID);
    const { client, lists, refusesList, get } = server();
    render(app(client));
    await refusesList();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByText(LOADING)).toBeTruthy();
    await lists(acme, globex);

    expect(menu().textContent).toBe("globex");
    expect(get).not.toHaveBeenCalled();
  });

  it("keeps nothing of the last client's for a new one, not even when a refresh overtakes its first read", async () => {
    const first = server();
    const { rerender } = render(app(first.client));
    await first.lists(acme);

    const second = server();
    rerender(app(second.client));
    expect(messageBox()).toBeNull();
    expect(screen.getByText(LOADING)).toBeTruthy();

    act(() => void context.refresh());
    await second.lists(globex);
    expect(screen.getByText(LOADING), "the overtaken read shows nothing").toBeTruthy();
    await second.refusesList();

    expect(screen.getByText("Stigmer couldn't load your organizations.")).toBeTruthy();
    expect(context.orgs).toEqual([]);
    expect(context.activeOrg).toBeNull();
  });
});
