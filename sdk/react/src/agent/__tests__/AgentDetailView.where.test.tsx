/**
 * The agent page's Where it runs tab, through the page as a person meets
 * it, over a client that answers as the server does:
 * - Everywhere groups every place the viewer can see by the version it
 *   gets today (a channel following the current version, one following a
 *   tag, a routine held on a version, a listing agent keeping its pin),
 *   counts them in one line, and the tab's badge counts the same places;
 * - a tag no version holds is its own group, first, and the channel's
 *   card says every conversation would be refused;
 * - each channel's card says who it is for and who made it when, and its
 *   Conversations lists the channel's conversations, each on the version
 *   it ran;
 * - Change version on a channel saves only its reference's version;
 *   only a routine's owner is offered it; Update on a listing agent
 *   saves its list with that one pin cleared, and names a subagent's pin
 *   that moved by the subagent's own number;
 * - a server without `agent.listBySubagent` (UNIMPLEMENTED) says so in
 *   Other agents and on Everywhere, while every other room works;
 * - a guest (the agent is shared with their organization) reads their
 *   own organization's places, and Channels and Routines say whose they
 *   are, with no read of either;
 * - Delete from Everywhere or the menu names what goes with the agent and
 *   calls the host's `onDeleted`; declined, it deletes nothing and stays;
 *   while the channels or routines are still reading or failed, it says
 *   they go with it without naming them; while a visible agent of the
 *   agent's own organization lists it, it keeps its question, says why in
 *   a failed notice and holds Delete,
 *   and a guest's own organization's agents never refuse it; with nothing
 *   running it there is no line;
 * - after Tag it on Versions, each place is filed by where the tag is now;
 * - Update on a list that no longer names the agent by id says why;
 * - a row under Everywhere opens its room with the place brought into view;
 *   with nothing running it, each way opens its room, and the empty
 *   Channels room keeps Add channel and names each way; past twelve places a
 *   version shows four and links the rest's room; a controlled host's old
 *   tab ids land on their rooms as they change;
 * - New routine opens the routines page's form with this agent picked and
 *   reads the routines again once it is made; a routine's owner changes its
 *   version by its agent alone, and the row says when it runs next, on
 *   its schedule's clock;
 * - a refused save says why in its dialog, which closes on Cancel or
 *   Escape; a listing agent's name opens its page;
 * - a room still reading draws as loading, and one whose read failed offers
 *   Try again while the others work.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError } from "@connectrpc/connect";
import type { ReactNode } from "react";
import { AgentSchema, type Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { AgentSpecSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import { AgentVersionEntrySchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/version_pb";
import { ChannelSchema, type Channel } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/api_pb";
import { RoutineSchema, type Routine } from "@stigmer/apis/ai/stigmer/agentic/routine/v1/api_pb";
import { DeploymentModeContext } from "@stigmer/react-core";
import { FetchCacheContext } from "@stigmer/react-core/internal";
import { samples } from "@stigmer/react-core/test";
import { AgentDetailView, type AgentDetailViewProps } from "../AgentDetailView";
import { ACME_ID, GLOBEX_ID, GUEST_ORGS, orgWrapper } from "../../organization/__tests__/org-fixture";
import { openMenu } from "../../__tests__/helpers/open-menu";

vi.mock("../../feedback/toast", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

beforeAll(() => {
  // happy-dom does not implement the native dialog show/close methods.
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close() {
    this.open = false;
  };
});

afterEach(cleanup);

const V5 = "5".repeat(64);
const V6 = "6".repeat(64);
const V7 = "7".repeat(64);
const V8 = "8".repeat(64);
const DAY = (d: number) => new Date(Date.UTC(2026, 6, d, 12));

/** The history, newest first, with `stable` on the version `stableAt` names. */
function history(stableAt: string = V7, specs: Specs = {}) {
  const stable = (hash: string) => (hash === stableAt ? { tag: "stable" } : {});
  const spec = (hash: string) => (specs[hash] !== undefined ? { specSnapshot: specs[hash] } : {});
  return [
    create(AgentVersionEntrySchema, { versionHash: V8, number: 8, isCurrent: true, appliedAt: timestampFromDate(DAY(8)), ...stable(V8), ...spec(V8) }),
    create(AgentVersionEntrySchema, { versionHash: V7, number: 7, appliedAt: timestampFromDate(DAY(7)), ...stable(V7), ...spec(V7) }),
    create(AgentVersionEntrySchema, { versionHash: V6, number: 6, appliedAt: timestampFromDate(DAY(6)), ...stable(V6), ...spec(V6) }),
    create(AgentVersionEntrySchema, { versionHash: V5, number: 5, appliedAt: timestampFromDate(DAY(5)), ...stable(V5), ...spec(V5) }),
  ];
}

/** The specs some versions stored, by hash. */
type Specs = Readonly<Record<string, MessageInitShape<typeof AgentSpecSchema>>>;

function ledger(org: string): Agent {
  const agent = samples.agent({ name: "Ledger", slug: "ledger", org });
  agent.metadata = { ...agent.metadata!, id: "agt_ledger" };
  agent.status = { ...agent.status!, versionHash: V8 } as Agent["status"];
  return agent;
}

function channel(id: string, name: string, version: string, kind: "web" | "slack"): Channel {
  const audit = { specAudit: { createdBy: { id: "ida_ada", displayName: "Ada Lovelace" }, createdAt: timestampFromDate(new Date(2026, 4, 2, 12)) } };
  return create(ChannelSchema, {
    metadata: { id, org: ACME_ID, slug: id, name, etag: `etag-${id}` },
    spec: { agentRef: { org: ACME_ID, slug: "ledger", id: "agt_ledger", version }, enabled: true, type: { case: kind, value: {} } },
    status:
      kind === "web"
        ? { audit, typeStatus: { case: "web", value: { linkToken: "tok" } } }
        : { audit, installState: 2, typeStatus: { case: "slack", value: { teamName: "Acme HQ" } } },
  });
}

function routine(id: string, name: string, version: string, ownerId: string, nextFire?: Date): Routine {
  return create(RoutineSchema, {
    metadata: { id, org: ACME_ID, slug: id, name, etag: `etag-${id}` },
    spec: {
      agent: { agentRef: { org: ACME_ID, slug: "ledger", id: "agt_ledger", version } },
      enabled: true,
      ...(nextFire !== undefined ? { cron: "0 2 * * *", timeZone: "UTC" } : {}),
    },
    status: {
      audit: { specAudit: { createdBy: { id: ownerId, displayName: ownerId === "ida_me" ? "Me" : "Grace Hopper" } } },
      ...(nextFire !== undefined ? { nextFireAt: timestampFromDate(nextFire) } : {}),
    },
  });
}

/** A read that never answers, or one the server refuses. */
type Unread = "pending" | "fails";

function answer<T>(value: T | Unread): Promise<T> {
  if (value === "pending") return new Promise<never>(() => undefined);
  if (value === "fails") return Promise.reject(new ConnectError("store unavailable", Code.Unavailable));
  return Promise.resolve(value);
}

function lister(org: string): Agent {
  return create(AgentSchema, {
    metadata: { id: "agt_close", org, slug: "month-end-close", name: "Month-end close", etag: "etag-close" },
    spec: {
      instructions: "Close the month.",
      subagents: [
        { org, slug: "reconciler", id: "agt_rec", version: V5 },
        { org: ACME_ID, slug: "ledger", id: "agt_ledger", version: V6 },
      ],
    },
    status: { audit: { specAudit: { createdBy: { id: "ida_grace", displayName: "Grace Hopper" } } } },
  });
}

interface Setup {
  readonly guest?: boolean;
  readonly channels?: Channel[] | Unread;
  readonly routines?: Routine[] | Unread;
  readonly listers?: Agent[] | Unread | "unimplemented";
  /** Saves are refused with this message. */
  readonly saveFails?: string;
  readonly canEdit?: boolean;
  readonly canDelete?: boolean;
  /** The specs some versions stored; the subagents they pin are numbered by `versionNumbers`. */
  readonly specs?: Specs;
  /** A subagent's version numbers, by hash, as `agent.getVersion` answers. */
  readonly versionNumbers?: Readonly<Record<string, number>>;
  readonly props?: Partial<AgentDetailViewProps>;
}

function renderPage(setup: Setup = {}) {
  const org = setup.guest === true ? GLOBEX_ID : ACME_ID;
  const agent = ledger(org);
  const channels = setup.channels ?? [channel("chn_month", "Month-end questions", "", "web"), channel("chn_finance", "Slack #finance", "stable", "slack")];
  const routines = setup.routines ?? [routine("rtn_sweep", "Nightly sweep", V5, "ida_me")];
  const listers = setup.listers ?? [lister(ACME_ID)];
  const listByAgent = vi.fn(async () => ({ entries: await answer(channels), nextPageToken: "" }));
  // Tag it moves `stable`; the history read after it says so.
  let stableAt = V7;
  const tagVersion = vi.fn(async (input: { readonly versionHash: string }) => {
    stableAt = input.versionHash;
    return agent;
  });
  const routinesByAgent = vi.fn(async () => ({ entries: await answer(routines), nextPageToken: "" }));
  const listBySubagent = vi.fn(async () => {
    if (listers === "unimplemented") throw new ConnectError("unknown method", Code.Unimplemented);
    return { entries: await answer(listers), nextPageToken: "" };
  });
  const saved = async <T,>(value: T): Promise<T> => {
    if (setup.saveFails !== undefined) throw new ConnectError(setup.saveFails, Code.FailedPrecondition);
    return value;
  };
  const channelUpdate = vi.fn(async (resource: Channel, _paths: string[]) => saved(resource));
  const routineUpdate = vi.fn(async (resource: Routine, _paths: string[]) => saved(resource));
  const routineCreate = vi.fn(async () => routine("rtn_new", "Month-end check", "", "ida_me"));
  const agentUpdate = vi.fn(async () => saved(agent));
  const agentDelete = vi.fn(async () => ({}));
  const client = {
    agent: {
      getByReference: vi.fn(async () => agent),
      update: agentUpdate,
      delete: agentDelete,
      listBySubagent,
      listVersions: vi.fn(async () => ({ entries: history(stableAt, setup.specs), nextPageToken: "" })),
      getVersion: vi.fn(async (input: { readonly versionHash: string }) => {
        const number = setup.versionNumbers?.[input.versionHash];
        if (number === undefined) throw new ConnectError("no such version", Code.NotFound);
        return { versionHash: input.versionHash, number };
      }),
      tagVersion,
      // The routine form's agent field.
      list: vi.fn(async () => ({ entries: [agent], nextPageToken: "" })),
    },
    channel: { listByAgent, update: channelUpdate },
    // A channel's conversations: one on version 8, one on version 6.
    session: {
      listByChannel: vi.fn(async () => ({
        entries: [
          { metadata: { id: "ses_1", org: ACME_ID }, spec: { subject: "Is March closed?" }, status: { agentVersionHash: V8 } },
          { metadata: { id: "ses_2", org: ACME_ID }, spec: { subject: "Why the accrual?" }, status: { agentVersionHash: V6 } },
        ],
        nextPageToken: "",
      })),
    },
    routine: { listByAgent: routinesByAgent, update: routineUpdate, create: routineCreate },
    // The routine form's other fields.
    organization: { get: vi.fn(async () => ({ metadata: { id: ACME_ID }, spec: {} })) },
    file: { list: vi.fn(async () => ({ entries: [], nextPageToken: "" })) },
    environment: { list: vi.fn(async () => ({ entries: [], nextPageToken: "" })) },
    channelapp: { list: vi.fn(async () => ({ entries: [], nextPageToken: "" })) },
    // Versions' grades, cases and eval runs: none.
    score: {
      getAgentQualityReport: vi.fn(async () => ({ versions: [] })),
      listFlaggedByAgent: vi.fn(async () => ({ entries: [], nextPageToken: "" })),
    },
    eval: { getByAgent: vi.fn(async () => ({ status: { caseCount: 0 } })) },
    evalrun: { listByAgent: vi.fn(async () => ({ entries: [], nextPageToken: "" })) },
    platform: { getServerInfo: vi.fn(async () => ({ singleOrg: false })) },
    identityAccount: { whoAmI: vi.fn(async () => ({ metadata: { id: "ida_me" }, spec: { idpId: "" } })) },
    grant: {
      checkMyPermission: vi.fn(async (input: { relation: string }) => ({
        isAuthorized:
          input.relation === "can_edit"
            ? setup.canEdit !== false
            : input.relation === "can_delete"
              ? setup.canDelete !== false
              : input.relation !== "can_create_channel" || setup.guest !== true,
      })),
    },
  };
  // A guest belongs to Acme alone, Globex's child.
  const Org = orgWrapper(client, setup.guest === true ? GUEST_ORGS : undefined, true);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <FetchCacheContext.Provider value={null}>
      <DeploymentModeContext.Provider value="cloud">
        <Org>{children}</Org>
      </DeploymentModeContext.Provider>
    </FetchCacheContext.Provider>
  );
  const page = (props: Partial<AgentDetailViewProps> = {}) => (
    <AgentDetailView org={setup.guest === true ? "globex" : "acme"} slug="ledger" defaultTab="where-it-runs" editable {...setup.props} {...props} />
  );
  const view = render(page(), { wrapper });
  return {
    listByAgent,
    routinesByAgent,
    listBySubagent,
    channelUpdate,
    routineUpdate,
    routineCreate,
    agentUpdate,
    agentDelete,
    rerender: (props: Partial<AgentDetailViewProps>) => view.rerender(page(props)),
  };
}

/** Where it runs' room menu. */
async function rooms(): Promise<HTMLElement> {
  return screen.findByRole("navigation", { name: "Where it runs" });
}

async function openRoom(name: RegExp): Promise<void> {
  fireEvent.click(within(await rooms()).getByRole("button", { name }));
}

/** The group under Everywhere headed by `label`. */
function group(label: RegExp): HTMLElement {
  const head = screen.getAllByText(label, { selector: "span" }).find((each) => each.closest("section") !== null);
  return head!.closest("section") as HTMLElement;
}

describe("AgentDetailView's Where it runs", () => {
  it("groups every place the viewer can see by the version it gets today, and the badge counts the same places", async () => {
    renderPage();
    expect(
      await screen.findByText("Places you can see: 2 channels, 1 routine, 1 agent. Routines you can\u2019t see aren\u2019t counted."),
    ).toBeTruthy();
    await waitFor(() => expect(screen.getByRole("tab", { name: /^Where it runs/ }).textContent).toBe("Where it runs4"));

    const current = group(/^Version 8/);
    expect(within(current).getByText("Current")).toBeTruthy();
    expect(within(current).getByText("Month-end questions")).toBeTruthy();
    const stable = group(/^Version 7/);
    expect(within(stable).getByText("Slack #finance")).toBeTruthy();
    expect(within(group(/^Version 6/)).getByText("Month-end close")).toBeTruthy();
    expect(within(group(/^Version 5/)).getByText("Nightly sweep")).toBeTruthy();
    // Newest version first.
    const order = screen
      .getAllByText(/^Version \d$/, { selector: "span" })
      .filter((each) => each.closest("section") !== null)
      .map((each) => /^Version \d/.exec(each.textContent ?? "")?.[0]);
    expect(order.slice(0, 4)).toEqual(["Version 8", "Version 7", "Version 6", "Version 5"]);
    expect(screen.getByText("Deleting this agent deletes 2 channels and 1 routine with it.", { exact: false })).toBeTruthy();
  });

  it("puts a tag no version holds first, and the channel's card says every conversation would be refused", async () => {
    renderPage({ channels: [channel("chn_night", "Night chat", "nightly", "web")], routines: [], listers: [] });
    const none = await screen.findByRole("region", { name: "No such version" });
    expect(within(none).getByText("Night chat")).toBeTruthy();
    expect(within(none).getByText("every conversation it starts is refused")).toBeTruthy();
    await openRoom(/^Channels/);
    expect(await screen.findByText(/every conversation here would be refused/)).toBeTruthy();
  });

  it("says on each channel's card who it is for and who made it when, and opens a Slack channel's conversations, each on the version it ran, offering none on a members' link", async () => {
    renderPage();
    await openRoom(/^Channels/);
    const chat = await screen.findByRole("group", { name: "Chat link: Month-end questions" });
    // The organization by its name (the fixture's is "acme"), the kind not said twice.
    expect(within(chat).getByText(/^Acme\u2019s members who have the link · made by Ada Lovelace, May 2(, 2026)?$/)).toBeTruthy();
    const slack = screen.getByRole("group", { name: "Slack: Slack #finance" });
    expect(within(slack).getByText(/^Acme HQ\u2019s workspace · made by Ada Lovelace, May 2(, 2026)?$/)).toBeTruthy();
    expect(within(chat).getByRole("button", { name: "Copy link for Month-end questions" })).toBeTruthy();
    // A members' link lists no conversations: a member's conversation isn't tied to it.
    expect(within(chat).queryByRole("button", { name: /^Conversations/ })).toBeNull();

    fireEvent.click(within(slack).getByRole("button", { name: "Conversations in Slack #finance" }));
    const dialog = (await screen.findByText(/^The conversations in Slack #finance, newest first/)).closest("dialog") as HTMLElement;
    expect(within(dialog).getByRole("heading", { name: "Conversations", hidden: true })).toBeTruthy();
    const row = (subject: string) => within(dialog).getByText(subject).closest("li") as HTMLElement;
    await waitFor(() => expect(row("Is March closed?").textContent).toContain("on version 8"));
    expect(row("Why the accrual?").textContent).toContain("on version 6");
  });

  it("changes a channel's version by its reference alone", async () => {
    const { channelUpdate } = renderPage();
    await openRoom(/^Channels/);
    const card = await screen.findByRole("group", { name: "Slack: Slack #finance" });
    expect(within(card).getByText(/Follows the tag/)).toBeTruthy();
    fireEvent.click(within(card).getByRole("button", { name: "Change the version Slack #finance runs" }));
    const dialog = (await screen.findByText("Which version Slack #finance runs")).closest("dialog") as HTMLElement;
    fireEvent.click(within(dialog).getByRole("radio", { name: /Follow the current version/, hidden: true }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save", hidden: true }));
    await waitFor(() => expect(channelUpdate).toHaveBeenCalled());
    const [resource, paths] = channelUpdate.mock.calls[0]! as unknown as [Channel, string[]];
    expect(paths).toEqual(["spec.agent_ref"]);
    expect(resource.spec?.agentRef).toEqual(expect.objectContaining({ id: "agt_ledger", version: "" }));
    expect(resource.metadata?.etag).toBe("etag-chn_finance");
  });

  it("offers Change version on a routine only to its owner", async () => {
    renderPage({ routines: [routine("rtn_mine", "Nightly sweep", V5, "ida_me"), routine("rtn_theirs", "Weekly review", "", "ida_grace")] });
    await openRoom(/^Routines/);
    const mine = (await screen.findByText("Nightly sweep")).closest("[id^=where-place-]") as HTMLElement;
    expect(within(mine).getByRole("button", { name: "Change version" })).toBeTruthy();
    const theirs = screen.getByText("Weekly review").closest("[id^=where-place-]") as HTMLElement;
    expect(within(theirs).queryByRole("button", { name: "Change version" })).toBeNull();
    expect(within(theirs).getByText("Only Grace Hopper, who owns it, can change what it runs.")).toBeTruthy();
  });

  it("updates a listing agent by clearing its one pin on this agent, keeping its other subagents", async () => {
    const { agentUpdate } = renderPage();
    await openRoom(/^Other agents/);
    const row = (await screen.findByText("Month-end close")).closest("[id^=where-place-]") as HTMLElement;
    // The version it keeps, said once, with no date: the server keeps none for when a pin was taken.
    expect(within(row).getByText(/A newer version exists: version 8\./).closest("p")?.textContent).toBe("Saved with version 6. A newer version exists: version 8.");
    fireEvent.click(await within(row).findByRole("button", { name: "Update to version 8" }));
    const dialog = (await screen.findByText("Update Month-end close to version 8?")).closest("dialog") as HTMLElement;
    fireEvent.click(within(dialog).getByRole("button", { name: "Update", hidden: true }));
    await waitFor(() => expect(agentUpdate).toHaveBeenCalled());
    const sent = JSON.stringify(agentUpdate.mock.calls[0]);
    expect(sent).toContain(V5);
    expect(sent).not.toContain(V6);
  });

  it("names what the newer version changed in a subagent's pin by the subagent's own number", async () => {
    const R1 = "a".repeat(64);
    const R2 = "b".repeat(64);
    const pin = (version: string) => ({ subagents: [{ org: ACME_ID, slug: "reconciler", id: "agt_rec", version }] });
    renderPage({ specs: { [V6]: pin(R1), [V8]: pin(R2) }, versionNumbers: { [R1]: 1, [R2]: 2 } });
    await openRoom(/^Other agents/);
    fireEvent.click(await screen.findByRole("button", { name: "Update to version 8" }));
    const dialog = (await screen.findByText("Update Month-end close to version 8?")).closest("dialog") as HTMLElement;
    await waitFor(() => expect(dialog.textContent).toContain("its version 2"));
    expect(dialog.textContent).not.toContain(R2.slice(0, 12));
  });

  it("tells a reader who can't edit a listing agent whom to ask", async () => {
    renderPage({ canEdit: false });
    await openRoom(/^Other agents/);
    expect(await screen.findByText("Ask Grace Hopper, who can edit Month-end close.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Update to/ })).toBeNull();
  });

  it("on a server without the listers' read, says so in Other agents and on Everywhere, and every other room works", async () => {
    renderPage({ listers: "unimplemented" });
    expect(await screen.findByText("This Stigmer can\u2019t list the agents that use it yet; it needs an update.")).toBeTruthy();
    expect(screen.getByText("Places you can see: 2 channels, 1 routine. Routines you can\u2019t see aren\u2019t counted.")).toBeTruthy();
    // The badge counts what was read, as at least that many.
    await waitFor(() => expect(screen.getByRole("tab", { name: /^Where it runs/ }).textContent).toBe("Where it runs3+"));
    await openRoom(/^Other agents/);
    expect(await screen.findByText("This Stigmer can\u2019t list the agents that use it yet; it needs an update.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    await openRoom(/^Routines/);
    expect(await screen.findByText("Nightly sweep")).toBeTruthy();
  });

  it("shows a guest their own organization's places, and says whose the channels and routines are, reading neither", async () => {
    const { listByAgent, routinesByAgent, listBySubagent } = renderPage({ guest: true, listers: [lister(ACME_ID)] });
    expect(await screen.findByText(/^Places in acme you can see: 1 agent\. globex.s own channels and routines belong to globex/)).toBeTruthy();
    await waitFor(() => expect(listBySubagent).toHaveBeenCalledWith(expect.objectContaining({ org: ACME_ID, agentId: "agt_ledger" })));
    await openRoom(/^Channels/);
    expect(await screen.findByText(/A channel runs an agent of its own organization/)).toBeTruthy();
    await openRoom(/^Routines/);
    expect(await screen.findByText(/A routine runs an agent of its own organization/)).toBeTruthy();
    expect(routinesByAgent).not.toHaveBeenCalled();
    expect(listByAgent).not.toHaveBeenCalled();
  });

  it("deletes from Everywhere, naming what goes with it, and hands the host the agent", async () => {
    const onDeleted = vi.fn();
    const { agentDelete } = renderPage({ listers: [], props: { onDeleted } });
    fireEvent.click(await screen.findByRole("button", { name: "Delete…" }));
    const dialog = (await screen.findByText("Delete Ledger?")).closest("dialog") as HTMLElement;
    expect(within(dialog).getByText("Month-end questions")).toBeTruthy();
    expect(within(dialog).getByText("Nightly sweep")).toBeTruthy();
    expect(within(dialog).getByText(/^Routines you can.t see go with it too\.$/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete", hidden: true }));
    await waitFor(() => expect(agentDelete).toHaveBeenCalledWith("agt_ledger"));
    await waitFor(() => expect(onDeleted).toHaveBeenCalledWith(expect.objectContaining({ metadata: expect.objectContaining({ id: "agt_ledger" }) })));
  });

  it("deletes nothing and stays on the page when Delete is declined", async () => {
    const onDeleted = vi.fn();
    const { agentDelete } = renderPage({ listers: [], props: { onDeleted } });
    fireEvent.click(await screen.findByRole("button", { name: "Delete…" }));
    const dialog = (await screen.findByText("Delete Ledger?")).closest("dialog") as HTMLElement;
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel", hidden: true }));
    await waitFor(() => expect(screen.queryByText("Delete Ledger?")).toBeNull());
    expect(agentDelete).not.toHaveBeenCalled();
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it("says the channels and routines go with it, unnamed, while their read is still going or failed", async () => {
    for (const [channels, words] of [
      ["pending", "Its channels and routines go with it. This page is still reading which."],
      ["fails", "Its channels and routines go with it. This page couldn\u2019t read which."],
    ] as const) {
      renderPage({ channels, listers: [], props: { onDeleted: vi.fn() } });
      await screen.findByRole("tab", { name: /^Where it runs/ });
      await openMenu(screen.getByRole("button", { name: "More actions" }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
      const dialog = (await screen.findByText("Delete Ledger?")).closest("dialog") as HTMLElement;
      expect(within(dialog).getByText(words)).toBeTruthy();
      expect(within(dialog).queryByText("Nothing else.")).toBeNull();
      expect(within(dialog).queryByText(/Routines you can.t see/)).toBeNull();
      cleanup();
    }
  });

  it("lets a guest who may delete it delete it, whatever their own organization's agents list", async () => {
    const { agentDelete } = renderPage({ guest: true, props: { onDeleted: vi.fn() } });
    await screen.findByRole("tab", { name: /^Where it runs/ });
    await openMenu(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    const dialog = (await screen.findByText("Delete Ledger?")).closest("dialog") as HTMLElement;
    expect(within(dialog).getByText(/^Its channels and routines in .+ go with it\.$/)).toBeTruthy();
    expect(within(dialog).queryByText(/Can.t delete it yet/)).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete", hidden: true }));
    await waitFor(() => expect(agentDelete).toHaveBeenCalledWith("agt_ledger"));
  });

  it("after Tag it on Versions, files each place by where the tag is now", async () => {
    renderPage({ routines: [], listers: [] });
    expect(within(await waitFor(() => group(/^Version 7/))).getByText("Slack #finance")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: /Versions/ }));
    fireEvent.click(await screen.findByRole("button", { name: /^Version 8\b/ }));
    const heading = await screen.findByRole("heading", { level: 3, name: /^Version 8/ });
    fireEvent.click(within(heading.closest("[data-version]") as HTMLElement).getByRole("button", { name: "Tag it" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "stable" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Tag version 8" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("tab", { name: /^Where it runs/ }));
    await waitFor(() => expect(within(group(/^Version 8/)).getByText("Slack #finance")).toBeTruthy());
    expect(screen.queryByRole("region", { name: /^Version 7/ })).toBeNull();
  });

  it("says why Update can't run on an agent whose list no longer names this one by id", async () => {
    const listed = lister(ACME_ID);
    const bySlug = create(AgentSchema, {
      metadata: listed.metadata,
      status: listed.status,
      spec: { instructions: "Close the month.", subagents: [{ org: ACME_ID, slug: "ledger", version: V6 }] },
    });
    const { agentUpdate } = renderPage({ listers: [bySlug] });
    await openRoom(/^Other agents/);
    fireEvent.click(await screen.findByRole("button", { name: /^Update to version 8/ }));
    const dialog = (await screen.findByText(/^Update Month-end close to /)).closest("dialog") as HTMLElement;
    fireEvent.click(within(dialog).getByRole("button", { name: "Update", hidden: true }));
    expect((await within(dialog).findByRole("alert", { hidden: true })).textContent).toBe(
      "Month-end close doesn\u2019t list Ledger as a subagent any more, so there is nothing to update.",
    );
    expect(agentUpdate).not.toHaveBeenCalled();
  });

  it("opens Delete refused while an agent the viewer can see lists it", async () => {
    const { agentDelete } = renderPage({ props: { onDeleted: vi.fn() } });
    expect(await screen.findByText(/It\u2019s refused while Month-end close lists it\./)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Delete…" }));
    // The question stays; why it can't go yet is a failed notice under it, Delete held beside Cancel.
    const dialog = (await screen.findByText("Delete Ledger?")).closest("dialog") as HTMLElement;
    const notice = within(dialog).getByRole("alert", { hidden: true });
    expect(within(notice).getByText("Can\u2019t delete it yet: Month-end close lists it as a subagent.")).toBeTruthy();
    expect(within(notice).getByText("Remove it there first, or ask Grace Hopper.")).toBeTruthy();
    expect(within(dialog).getByText("Goes with it")).toBeTruthy();
    const remove = within(dialog).getByRole("button", { name: "Delete", hidden: true }) as HTMLButtonElement;
    expect(remove.disabled).toBe(true);
    fireEvent.click(remove);
    expect(within(dialog).getByRole("button", { name: "Cancel", hidden: true }).hasAttribute("data-autofocus")).toBe(true);
    expect(agentDelete).not.toHaveBeenCalled();
  });

  it("CON-01 offers Delete neither in the menu nor on Everywhere when the server refuses can_delete", async () => {
    renderPage({ listers: [], canDelete: false, props: { onDeleted: vi.fn() } });
    await screen.findByText(/Deleting this agent deletes/);
    expect(screen.queryByRole("button", { name: "Delete…" })).toBeNull();
    await openMenu(screen.getByRole("button", { name: "More actions" }));
    expect(screen.getAllByRole("menuitem").length).toBeGreaterThan(0);
    expect(screen.queryByRole("menuitem", { name: "Delete" })).toBeNull();
  });

  it("CON-01 offers Delete in the menu on the server's can_delete yes", async () => {
    renderPage({ listers: [], props: { onDeleted: vi.fn() } });
    await screen.findByRole("button", { name: "Delete…" });
    await openMenu(screen.getByRole("button", { name: "More actions" }));
    expect(screen.getByRole("menuitem", { name: "Delete" })).toBeTruthy();
  });

  it("offers no Delete without the host's onDeleted", async () => {
    renderPage({ listers: [] });
    await screen.findByText(/Deleting this agent deletes/);
    expect(screen.queryByRole("button", { name: "Delete…" })).toBeNull();
  });

  it("deletes from the menu as from Everywhere", async () => {
    const { agentDelete } = renderPage({ listers: [], props: { onDeleted: vi.fn() } });
    await screen.findByRole("button", { name: "Delete…" });
    await openMenu(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    const dialog = (await screen.findByText("Delete Ledger?")).closest("dialog") as HTMLElement;
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete", hidden: true }));
    await waitFor(() => expect(agentDelete).toHaveBeenCalledWith("agt_ledger"));
  });

  it("opens a place's room from its row under Everywhere, bringing the place into view", async () => {
    const scrolled = vi.fn();
    const scrollIntoView = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrolled;
    try {
      renderPage();
      fireEvent.click(await screen.findByRole("button", { name: /^Slack #finance/ }));
      expect(within(await rooms()).getByRole("button", { name: /^Channels/ }).getAttribute("aria-current")).toBe("page");
      await waitFor(() => expect(scrolled).toHaveBeenCalledWith({ block: "nearest" }));
    } finally {
      Element.prototype.scrollIntoView = scrollIntoView;
    }
  });

  it("with nothing running it, says so, opens each way's room, and draws no delete line", async () => {
    renderPage({ channels: [], routines: [], listers: [], props: { onDeleted: vi.fn() } });
    expect(await screen.findByText("Nothing runs it yet.")).toBeTruthy();
    expect(screen.queryByText(/Deleting this agent/)).toBeNull();
    const back = () => openRoom(/^Everywhere/);
    fireEvent.click(screen.getByRole("button", { name: "channel" }));
    expect(await screen.findByText("No channels yet.")).toBeTruthy();
    // The empty room keeps Add channel in its head and names each way by itself.
    expect(await screen.findByRole("button", { name: /^Add channel/ })).toBeTruthy();
    for (const way of ["Chat link", "Slack", "WhatsApp"]) expect(screen.getByRole("button", { name: way })).toBeTruthy();
    await back();
    fireEvent.click(await screen.findByRole("button", { name: "routine" }));
    expect(await screen.findByText("No routine runs it yet.")).toBeTruthy();
    await back();
    fireEvent.click(await screen.findByRole("button", { name: "put it in your app" }));
    expect(await screen.findByText("What puts this agent's chat in your own product.")).toBeTruthy();
    await back();
    const nav = await rooms();
    const codeLink = (await screen.findAllByRole("button", { name: "In your app" })).find((each) => !nav.contains(each));
    fireEvent.click(codeLink!);
    expect(await screen.findByText("What puts this agent's chat in your own product.")).toBeTruthy();
    await openRoom(/^Other agents/);
    expect(await screen.findByText("No other agent hands work to it.")).toBeTruthy();
  });

  it("past twelve places, shows four a version and opens the room holding the rest", async () => {
    const many = Array.from({ length: 13 }, (_, index) => channel(`chn_${index}`, `Chat ${index}`, "", "web"));
    renderPage({ channels: many, routines: [], listers: [] });
    expect(await screen.findByText(/^And 9 more:/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "channels" }));
    expect(within(await rooms()).getByRole("button", { name: /^Channels/ }).getAttribute("aria-current")).toBe("page");
  });

  it("from Versions, Where it runs lists the places a tag would move past the three it names", async () => {
    const many = Array.from({ length: 5 }, (_, index) => channel(`chn_${index}`, `Desk ${index}`, "stable", "web"));
    renderPage({ channels: many, routines: [], listers: [] });
    fireEvent.click(await screen.findByRole("tab", { name: /Versions/ }));
    fireEvent.click(await screen.findByRole("button", { name: /^Version 8\b/ }));
    const heading = await screen.findByRole("heading", { level: 3, name: /^Version 8/ });
    fireEvent.click(within(heading.closest("[data-version]") as HTMLElement).getByRole("button", { name: "Tag it" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "stable" } });
    fireEvent.click(await within(dialog).findByRole("button", { name: "Where it runs" }));
    expect(within(await rooms()).getByRole("button", { name: /^Everywhere/ }).getAttribute("aria-current")).toBe("page");
  });

  it("follows a controlled host's old tab ids to their rooms as they change", async () => {
    const { rerender } = renderPage({ props: { activeTab: "channels", onTabChange: vi.fn() } });
    await waitFor(async () => expect(within(await rooms()).getByRole("button", { name: /^Channels/ }).getAttribute("aria-current")).toBe("page"));
    rerender({ activeTab: "in-app", onTabChange: vi.fn() });
    await waitFor(async () => expect(within(await rooms()).getByRole("button", { name: /^In your app/ }).getAttribute("aria-current")).toBe("page"));
  });

  it("makes a routine with this agent picked, from the room's head or its empty card, and reads the routines again", async () => {
    const { routinesByAgent, routineCreate } = renderPage({ routines: [] });
    await openRoom(/^Routines/);
    expect(await screen.findByText("No routine runs it yet.")).toBeTruthy();
    const [fromHead, fromCard] = screen.getAllByRole("button", { name: "New routine" });
    fireEvent.click(fromCard!);
    let dialog = (await screen.findByText("A routine starts this agent on a schedule with the same message each time.")).closest("dialog") as HTMLElement;
    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    await waitFor(() => expect(screen.queryByText("A routine starts this agent on a schedule with the same message each time.")).toBeNull());
    fireEvent.click(fromCard!);
    dialog = (await screen.findByText("A routine starts this agent on a schedule with the same message each time.")).closest("dialog") as HTMLElement;
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel", hidden: true }));
    await waitFor(() => expect(screen.queryByText("A routine starts this agent on a schedule with the same message each time.")).toBeNull());

    fireEvent.click(fromHead!);
    dialog = (await screen.findByText("A routine starts this agent on a schedule with the same message each time.")).closest("dialog") as HTMLElement;
    expect(within(dialog).queryByText("Choose an agent…")).toBeNull();
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "month-end-check" } });
    fireEvent.change(within(dialog).getByLabelText("Message"), { target: { value: "Check the month's ledger." } });
    const submit = within(dialog).getByRole("button", { name: "Create routine", hidden: true });
    await waitFor(() => expect((submit as HTMLButtonElement).disabled).toBe(false));
    const reads = routinesByAgent.mock.calls.length;
    fireEvent.click(submit);
    await waitFor(() => expect(routineCreate).toHaveBeenCalled());
    expect(JSON.stringify(routineCreate.mock.calls[0])).toContain('"slug":"ledger"');
    await waitFor(() => expect(routinesByAgent.mock.calls.length).toBeGreaterThan(reads));
    await waitFor(() => expect(screen.queryByText("A routine starts this agent on a schedule with the same message each time.")).toBeNull());
  });

  it("changes a routine's version for its owner by its agent alone, says when it runs next, and reads the routines again", async () => {
    const { routineUpdate, routinesByAgent } = renderPage({
      routines: [routine("rtn_mine", "Nightly sweep", V5, "ida_me", new Date(Date.now() + 3 * 3600_000))],
    });
    await openRoom(/^Routines/);
    const row = (await screen.findByText("Nightly sweep")).closest("[id^=where-place-]") as HTMLElement;
    // On the schedule's own clock, in its zone, not "in 3h".
    expect(within(row).getByText(/ · next (today|tonight|tomorrow), \d\d:\d\d/)).toBeTruthy();
    fireEvent.click(within(row).getByRole("button", { name: "Change version" }));
    fireEvent.click(within((await screen.findByText("Which version Nightly sweep runs")).closest("dialog") as HTMLElement).getByRole("button", { name: "Cancel", hidden: true }));
    await waitFor(() => expect(screen.queryByText("Which version Nightly sweep runs")).toBeNull());
    fireEvent.click(within(row).getByRole("button", { name: "Change version" }));
    const dialog = (await screen.findByText("Which version Nightly sweep runs")).closest("dialog") as HTMLElement;
    fireEvent.click(within(dialog).getByRole("radio", { name: /Follow the current version/, hidden: true }));
    const reads = routinesByAgent.mock.calls.length;
    fireEvent.click(within(dialog).getByRole("button", { name: "Save", hidden: true }));
    await waitFor(() => expect(routineUpdate).toHaveBeenCalled());
    const [resource, paths] = routineUpdate.mock.calls[0]!;
    expect(paths).toEqual(["spec.agent"]);
    expect(resource.spec?.agent?.agentRef?.version).toBe("");
    await waitFor(() => expect(routinesByAgent.mock.calls.length).toBeGreaterThan(reads));
    await waitFor(() => expect(screen.queryByText("Which version Nightly sweep runs")).toBeNull());
  });

  it("says why a channel's version change was refused, and closes on Cancel or Escape", async () => {
    renderPage({ saveFails: "agent 'acme/ledger' has no version 'nightly'" });
    await openRoom(/^Channels/);
    const card = await screen.findByRole("group", { name: /Month-end questions/ });
    const change = () => fireEvent.click(within(card).getByRole("button", { name: "Change the version Month-end questions runs" }));
    change();
    let dialog = (await screen.findByText("Which version Month-end questions runs")).closest("dialog") as HTMLElement;
    fireEvent.click(within(dialog).getByRole("radio", { name: /Stay on one version/, hidden: true }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save", hidden: true }));
    expect((await within(dialog).findByRole("alert", { hidden: true })).textContent).toContain("has no version 'nightly'");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel", hidden: true }));
    await waitFor(() => expect(screen.queryByText("Which version Month-end questions runs")).toBeNull());
    change();
    dialog = (await screen.findByText("Which version Month-end questions runs")).closest("dialog") as HTMLElement;
    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    await waitFor(() => expect(screen.queryByText("Which version Month-end questions runs")).toBeNull());
  });

  it("opens a listing agent's page, says why its update was refused, and closes on Cancel or Escape", async () => {
    const onAgentClick = vi.fn();
    renderPage({ saveFails: "Month-end close changed since you read it", props: { onAgentClick } });
    await openRoom(/^Other agents/);
    fireEvent.click(await screen.findByRole("button", { name: "Month-end close" }));
    expect(onAgentClick).toHaveBeenCalledWith({ org: ACME_ID, slug: "month-end-close" });
    const update = () => fireEvent.click(screen.getByRole("button", { name: "Update to version 8" }));
    update();
    let dialog = (await screen.findByText("Update Month-end close to version 8?")).closest("dialog") as HTMLElement;
    fireEvent.click(within(dialog).getByRole("button", { name: "Update", hidden: true }));
    expect((await within(dialog).findByRole("alert", { hidden: true })).textContent).toContain("changed since you read it");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel", hidden: true }));
    await waitFor(() => expect(screen.queryByText("Update Month-end close to version 8?")).toBeNull());
    update();
    dialog = (await screen.findByText("Update Month-end close to version 8?")).closest("dialog") as HTMLElement;
    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    await waitFor(() => expect(screen.queryByText("Update Month-end close to version 8?")).toBeNull());
  });

  it("draws a room still reading as loading, and one whose read failed with Try again, the others working", async () => {
    renderPage({ routines: "pending", listers: "pending" });
    await openRoom(/^Routines/);
    expect(await screen.findByRole("status", { name: "Loading the routines that run this agent" })).toBeTruthy();
    await openRoom(/^Other agents/);
    expect(await screen.findByRole("status", { name: "Loading the agents that hand work to this one" })).toBeTruthy();
    cleanup();

    const { routinesByAgent } = renderPage({ routines: "fails", listers: "fails" });
    await openRoom(/^Routines/);
    expect(await screen.findByText("Couldn't read this agent\u2019s routines.")).toBeTruthy();
    const reads = routinesByAgent.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(routinesByAgent.mock.calls.length).toBeGreaterThan(reads));
    await openRoom(/^Other agents/);
    expect(await screen.findByText("Couldn't read the agents that hand work to this one.")).toBeTruthy();
    await openRoom(/^Channels/);
    expect(await screen.findByRole("group", { name: /Month-end questions/ })).toBeTruthy();
  });
});
