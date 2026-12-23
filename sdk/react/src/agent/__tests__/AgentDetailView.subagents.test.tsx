/**
 * AgentDetailView lists the saved agents an agent hands work to, each at the
 * version the server pinned when the agent was saved, and tells the reader
 * when a listed agent has moved on since. Every edit sends the whole list
 * back, so the tests pin what each save carries: an added agent goes without
 * a version (the server pins its latest), an update sends only that one
 * reference without its version and every other reference with its pin, and
 * a removal keeps the others' pins. Dropping a pin on any of these saves would
 * silently move a subagent to whatever its latest version is. The editor's
 * list never offers the agent itself, which the server refuses, and marks an
 * agent already listed "On this agent", with Remove; another organization's
 * agent, which the list doesn't hold, leads it, named as the page names it,
 * On this agent with Remove. The search hook is
 * stubbed; each listed agent is read by its slug from the stubbed client.
 * Done closes the list, and a section given no save handler offers no editor.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, within, waitFor } from "@testing-library/react";
import { RENAME_BUDGET_MS, renameThroughSlugField } from "../../__tests__/helpers/rename-slug";
import { openMenu } from "../../__tests__/helpers/open-menu";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { Code } from "@connectrpc/connect";
import { StigmerError } from "@stigmer/client";
import { AgentSpecSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import { AgentStatusSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/status_pb";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { samples } from "@stigmer/react-core/test";
import { sentRefs, sentUpdate } from "../../internal/__tests__/sent-update";
import { ACME_ID, GLOBEX_ID, orgWrapper } from "../../organization/__tests__/org-fixture";

const SEARCH_RESULTS = [
  { id: "agt_self", org: ACME_ID, slug: "pr-bot", name: "PR Bot", description: "" },
  { id: "agt_notes", org: ACME_ID, slug: "release-notes", name: "Release Notes", description: "" },
  { id: "agt_triage", org: ACME_ID, slug: "triager", name: "Triager", description: "" },
];

vi.mock("@stigmer/react-core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@stigmer/react-core")>()),
  useAgentSearch: () => ({
    results: SEARCH_RESULTS,
    isLoading: false,
    isRefetching: false,
    error: null,
    query: "",
    setQuery: () => {},
    refetch: () => {},
  }),
}));

import { AgentDetailView } from "../AgentDetailView";
import { AgentSubagentsSection } from "../AgentSubagentsSection";

/** The organization's skills, as the Skills editor's list reads them. */
const ORG_SKILLS = [
  samples.skill({ name: "triage-guide", org: ACME_ID, id: "skl_1" }),
  samples.skill({ name: "style-guide", org: ACME_ID, id: "skl_2" }),
];

const PIN_NOTES = "a".repeat(64);
const HEAD_NOTES = "b".repeat(64);
const PIN_CHANGELOG = "c".repeat(64);

beforeAll(() => {
  if (!("ResizeObserver" in globalThis)) {
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});
afterEach(cleanup);
beforeEach(() => localStorage.clear());

function listed(slug: string, head: string, org = ACME_ID): Agent {
  const agent = samples.agent({ name: slug, slug, org });
  agent.status = create(AgentStatusSchema, { versionHash: head });
  return agent;
}

function parentWith(spec: MessageInitShape<typeof AgentSpecSchema>): Agent {
  const agent = samples.agent({ name: "PR Bot", slug: "pr-bot", org: ACME_ID });
  agent.spec = create(AgentSpecSchema, { instructions: "Review pull requests.", ...spec });
  return agent;
}

function renderView(
  parent: Agent,
  others: readonly Agent[],
  props: { editable?: boolean; defaultTab?: string; mayCreateSkill?: boolean; getVersion?: (input: { agentId: string; versionHash: string }) => Promise<unknown> } = {},
) {
  const update = vi.fn(async (resource: Agent, paths: string[]) => {
    void resource;
    void paths;
    return parent;
  });
  const onAgentClick = vi.fn();
  const getByReference = vi.fn(async (ref: { org: string; slug: string }) => {
    if (ref.slug === parent.metadata?.slug) return parent;
    // An agent the reader cannot see reads as not found, as the client throws it.
    const found = others.find((a) => a.metadata?.slug === ref.slug);
    if (found === undefined) throw new StigmerError("not-found", `agent ${ref.slug} not found`, Code.NotFound);
    return found;
  });
  render(
    <AgentDetailView
      org="acme"
      slug="pr-bot"
      editable={props.editable}
      defaultTab={props.defaultTab}
      onAgentClick={onAgentClick}
    />,
    {
      wrapper: orgWrapper(
        {
          agent: { getByReference, update, ...(props.getVersion !== undefined ? { getVersion: props.getVersion } : {}) },
          skill: { list: vi.fn(async () => ({ entries: ORG_SKILLS, nextPageToken: "" })) },
          platform: { getServerInfo: vi.fn(async () => ({ singleOrg: false })) },
          grant: {
            checkMyPermission: vi.fn(async (input: { relation: string }) => ({
              isAuthorized: input.relation === "can_edit" || (props.mayCreateSkill === true && input.relation === "can_create_skill"),
            })),
          },
        },
        undefined,
        true,
      ),
    },
  );
  return { update, onAgentClick };
}

describe("AgentDetailView subagents", () => {
  it("shows each listed agent with its pinned version, and no notice when the pin is the latest", async () => {
    renderView(
      parentWith({ subagents: [{ org: ACME_ID, slug: "release-notes", version: PIN_NOTES }] }),
      [listed("release-notes", PIN_NOTES)],
    );

    const list = await screen.findByRole("list", { name: "Subagents" });
    expect(within(list).getByText("release-notes")).toBeTruthy();
    // A pin the history can't number reads as its code.
    expect(within(list).getByText(PIN_NOTES.slice(0, 12))).toBeTruthy();
    // The listed agent is read, and its head is the pin: nothing to update.
    await waitFor(() => expect(within(list).queryByText("This agent was not found, or you cannot see it.")).toBeNull());
    expect(within(list).queryByText("A newer version exists")).toBeNull();
  });

  it("names a pin by its version's number where the listed agent's history answers one", async () => {
    const getVersion = vi.fn(async () => ({ number: 6 }));
    renderView(
      parentWith({ subagents: [{ id: "agt_notes", org: ACME_ID, slug: "release-notes", version: PIN_NOTES }] }),
      [listed("release-notes", PIN_NOTES)],
      { getVersion },
    );
    const list = await screen.findByRole("list", { name: "Subagents" });
    expect(await within(list).findByText("version 6")).toBeTruthy();
    expect(getVersion).toHaveBeenCalledWith(expect.objectContaining({ agentId: "agt_notes", versionHash: PIN_NOTES }));
  });

  it("says a newer version exists when the listed agent's head differs from the pin", async () => {
    renderView(
      parentWith({ subagents: [{ org: ACME_ID, slug: "release-notes", version: PIN_NOTES }] }),
      [listed("release-notes", HEAD_NOTES)],
    );

    expect(await screen.findByText("A newer version exists")).toBeTruthy();
    // A read-only page says so but offers no update.
    expect(screen.queryByRole("button", { name: /^Update/ })).toBeNull();
  });

  it("updates one pin: that reference goes without a version, every other keeps its own", async () => {
    const { update } = renderView(
      parentWith({
        subagents: [
          { org: ACME_ID, slug: "changelog", version: PIN_CHANGELOG },
          { org: ACME_ID, slug: "release-notes", version: PIN_NOTES },
        ],
      }),
      [listed("changelog", "d".repeat(64)), listed("release-notes", HEAD_NOTES)],
      { editable: true },
    );

    fireEvent.click(await screen.findByRole("button", { name: "Update release-notes to its latest version" }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(sentRefs(sentUpdate<Agent>(update).resource.spec?.subagents)).toEqual([
      { org: ACME_ID, slug: "changelog", version: PIN_CHANGELOG },
      { org: ACME_ID, slug: "release-notes" },
    ]);
    // The save names the subagents alone: the rest of the spec keeps its
    // stored value without being sent back.
    expect(sentUpdate<Agent>(update).paths).toEqual(["spec.subagents"]);
  });

  it("adds a picked agent without a version, keeps the listed pins, and never offers itself", async () => {
    const { update } = renderView(
      parentWith({ subagents: [{ org: ACME_ID, slug: "release-notes", version: PIN_NOTES }] }),
      [listed("release-notes", PIN_NOTES), listed("triager", "e".repeat(64))],
      { editable: true },
    );

    fireEvent.click(await screen.findByRole("button", { name: "Edit subagents" }));

    const list = screen.getByRole("list", { name: "Your organization's agents" });
    expect(within(list).queryByText("PR Bot")).toBeNull();
    expect(within(list).getByRole("button", { name: "Remove Release Notes" })).toBeTruthy();
    expect(screen.getByText("It hands a task to one of these and reads the answer back. Up to 20.")).toBeTruthy();
    fireEvent.click(within(list).getByRole("button", { name: "Add Triager" }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(sentRefs(sentUpdate<Agent>(update).resource.spec?.subagents)).toEqual([
      { org: ACME_ID, slug: "release-notes", version: PIN_NOTES },
      { org: ACME_ID, slug: "", id: "agt_triage" },
    ]);
  });

  it("removes one subagent and keeps the others' pins", async () => {
    const { update } = renderView(
      parentWith({
        subagents: [
          { org: ACME_ID, slug: "changelog", version: PIN_CHANGELOG },
          { org: ACME_ID, slug: "release-notes", version: PIN_NOTES },
        ],
      }),
      [listed("changelog", PIN_CHANGELOG), listed("release-notes", PIN_NOTES)],
      { editable: true },
    );

    fireEvent.click(await screen.findByRole("button", { name: "Edit subagents" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove Release Notes" }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(sentRefs(sentUpdate<Agent>(update).resource.spec?.subagents)).toEqual([
      { org: ACME_ID, slug: "changelog", version: PIN_CHANGELOG },
    ]);
  });

  it("leads the list with another organization's subagent, which it can remove", async () => {
    const { update } = renderView(
      parentWith({
        subagents: [
          { org: GLOBEX_ID, slug: "changelog", version: PIN_CHANGELOG },
          { org: ACME_ID, slug: "release-notes", version: PIN_NOTES },
        ],
      }),
      [listed("changelog", PIN_CHANGELOG, GLOBEX_ID), listed("release-notes", PIN_NOTES)],
      { editable: true },
    );

    fireEvent.click(await screen.findByRole("button", { name: "Edit subagents" }));
    const rows = within(screen.getByRole("list", { name: "Your organization's agents" })).getAllByRole("listitem");
    expect(rows[0]?.textContent).toContain("globex/changelog");
    expect(within(rows[0]!).getByText("On this agent")).toBeTruthy();
    fireEvent.click(within(rows[0]!).getByRole("button", { name: "Remove globex/changelog" }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(sentRefs(sentUpdate<Agent>(update).resource.spec?.subagents)).toEqual([
      { org: ACME_ID, slug: "release-notes", version: PIN_NOTES },
    ]);
  });

  it("names only the field it saves, so every pin stays as stored", async () => {
    const { update } = renderView(
      parentWith({ subagents: [{ org: ACME_ID, slug: "release-notes", version: PIN_NOTES }] }),
      [listed("release-notes", HEAD_NOTES)],
      { editable: true },
    );

    fireEvent.click(await screen.findByRole("button", { name: "Add a skill" }));
    fireEvent.click(await screen.findByRole("button", { name: "Add style-guide" }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(sentUpdate<Agent>(update).paths).toEqual(["spec.skill_refs"]);
  });

  it("says when a listed agent cannot be read, and that conversations fail when they reach it", async () => {
    renderView(
      parentWith({ subagents: [{ org: ACME_ID, slug: "gone", version: PIN_NOTES }] }),
      [],
    );

    expect(await screen.findByText("Conversations you start fail when they reach it.")).toBeTruthy();
    expect(screen.getByText("Ask its owner to share it, or ask this agent's owner to remove it.")).toBeTruthy();
  });

  it("labels another org's subagent by its slug and hands navigation the stored org id", async () => {
    const { onAgentClick } = renderView(
      parentWith({ subagents: [{ org: GLOBEX_ID, slug: "release-notes", version: PIN_NOTES }] }),
      [listed("release-notes", PIN_NOTES, GLOBEX_ID)],
    );

    fireEvent.click(await screen.findByText("globex/release-notes"));
    expect(onAgentClick).toHaveBeenCalledWith({ org: GLOBEX_ID, slug: "release-notes" });
  });

  it("links a subagent from its row", async () => {
    const { onAgentClick } = renderView(
      parentWith({ subagents: [{ org: ACME_ID, slug: "release-notes", version: PIN_NOTES }] }),
      [listed("release-notes", PIN_NOTES)],
    );

    fireEvent.click(await screen.findByRole("button", { name: /release-notes|Release Notes/ }));
    expect(onAgentClick).toHaveBeenCalledWith({ org: ACME_ID, slug: "release-notes" });
  });

  it("closes the list with Done and saves nothing", async () => {
    const { update } = renderView(
      parentWith({ subagents: [{ org: ACME_ID, slug: "release-notes", version: PIN_NOTES }] }),
      [listed("release-notes", PIN_NOTES)],
      { editable: true },
    );

    fireEvent.click(await screen.findByRole("button", { name: "Edit subagents" }));
    expect(screen.getByRole("list", { name: "Your organization's agents" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Done" }));

    expect(screen.queryByRole("list", { name: "Your organization's agents" })).toBeNull();
    expect(await screen.findByRole("list", { name: "Subagents" })).toBeTruthy();
    expect(update).not.toHaveBeenCalled();
  });

  it("offers no editor when the section has no save handler", async () => {
    render(
      <AgentSubagentsSection refs={[]} reads={[]} agentOrg={ACME_ID} self={null} editable />,
      { wrapper: orgWrapper({}, undefined, true) },
    );

    expect(await screen.findByText("No subagents. An agent hands work to the saved agents listed here.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit subagents" })).toBeNull();
  });
});

describe("AgentDetailView sends stored references back by id (stigmer#2172)", () => {
  it("a removal sends the subagents it keeps by their ids, pins kept", async () => {
    const { update } = renderView(
      parentWith({
        subagents: [
          { org: ACME_ID, slug: "changelog", id: "agt_changelog", version: PIN_CHANGELOG },
          { org: ACME_ID, slug: "release-notes", id: "agt_notes", version: PIN_NOTES },
        ],
      }),
      [listed("changelog", PIN_CHANGELOG), listed("release-notes", PIN_NOTES)],
      { editable: true },
    );

    fireEvent.click(await screen.findByRole("button", { name: "Edit subagents" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove Release Notes" }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(sentRefs(sentUpdate<Agent>(update).resource.spec?.subagents)).toEqual([
      { org: ACME_ID, slug: "", id: "agt_changelog", version: PIN_CHANGELOG },
    ]);
  });

  it("a skills save sends the skills it read by their ids", async () => {
    const { update } = renderView(
      parentWith({ skillRefs: [{ org: ACME_ID, slug: "triage-guide", id: "skl_1" }] }),
      [],
      { editable: true },
    );

    fireEvent.click(await screen.findByRole("button", { name: "Edit skills" }));
    expect(await screen.findByRole("button", { name: "Remove triage-guide" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add style-guide" }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(sentRefs(sentUpdate<Agent>(update).resource.spec?.skillRefs)).toEqual([
      { org: ACME_ID, slug: "", id: "skl_1" },
      { org: ACME_ID, slug: "", id: "skl_2" },
    ]);
  });
});

describe("AgentDetailView skills upload", () => {
  it("offers Upload a skill to whoever may make one, in a pop-up naming where it goes", async () => {
    renderView(parentWith({}), [], { editable: true, mayCreateSkill: true });
    fireEvent.click(await screen.findByRole("button", { name: "Add a skill" }));
    fireEvent.click(await screen.findByRole("button", { name: "Upload a skill" }));
    const dialog = await screen.findByRole("dialog", { name: "Upload a skill" });
    expect(within(dialog).getByText(/then is added to PR Bot\.$/)).toBeTruthy();
  });

  it("offers no Upload to whoever may not make a skill", async () => {
    renderView(parentWith({}), [], { editable: true });
    fireEvent.click(await screen.findByRole("button", { name: "Add a skill" }));
    expect(await screen.findByRole("button", { name: "Add style-guide" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Upload a skill" })).toBeNull();
  });
});

describe("AgentDetailView rename", () => {
  function renderRenamable(allowed: boolean, editable: boolean) {
    const parent = parentWith({});
    const onRenamed = vi.fn();
    const rename = vi.fn(async ({ slug }: { slug: string }) => {
      const renamed = parentWith({});
      renamed.metadata!.slug = slug;
      return renamed;
    });
    render(<AgentDetailView org="acme" slug="pr-bot" editable={editable} onRenamed={onRenamed} />, {
      wrapper: orgWrapper(
        {
          agent: { getByReference: vi.fn(async () => parent), update: vi.fn(), rename },
          platform: { getServerInfo: vi.fn(async () => ({ singleOrg: false })) },
          grant: {
            // Whoever may delete the agent may also see who has access, so the
            // menu's Manage access, offered while its check is out (reading
            // fails open), stays: the menu never empties and redraws mid-test.
            checkMyPermission: vi.fn(async (input: { relation: string }) => ({
              isAuthorized:
                input.relation === "can_edit" || (allowed && (input.relation === "can_delete" || input.relation === "can_view_access")),
            })),
          },
        },
        undefined,
        true,
      ),
    });
    return { rename, onRenamed };
  }

  it("offers Rename in the page's menu to whoever may delete the agent, and reports the rename", async () => {
    const { rename, onRenamed } = renderRenamable(true, true);
    await screen.findByText("Review pull requests.");
    await openMenu(await screen.findByRole("button", { name: "More actions" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Rename" }));
    expect(await screen.findByRole("dialog", { name: "Rename PR Bot" })).toBeTruthy();
    await renameThroughSlugField("pr-reviewer");

    await waitFor(() => expect(onRenamed).toHaveBeenCalledOnce(), { timeout: RENAME_BUDGET_MS });
    expect(rename.mock.calls[0]![0]).toMatchObject({ slug: "pr-reviewer" });
    expect(onRenamed.mock.calls[0]![0].metadata.slug).toBe("pr-reviewer");
  });

  it("closes Rename's dialog from its header, renaming nothing", async () => {
    const { rename } = renderRenamable(true, true);
    await screen.findByText("Review pull requests.");
    await openMenu(await screen.findByRole("button", { name: "More actions" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Rename" }));
    const dialog = await screen.findByRole("dialog", { name: "Rename PR Bot" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Rename PR Bot" })).toBeNull());
    expect(rename).not.toHaveBeenCalled();
  });

  it("offers no Rename to a caller who may not delete the agent, nor on a read-only view, and no slug field on the page", async () => {
    renderRenamable(false, true);
    await screen.findByText("Review pull requests.");
    expect(screen.queryByLabelText("Slug")).toBeNull();
    // Rename is the menu's only item here, so once the server says no, there is no menu.
    await waitFor(() => expect(screen.queryByRole("button", { name: "More actions" })).toBeNull());
    cleanup();

    renderRenamable(true, false);
    await screen.findByText("Review pull requests.");
    expect(screen.queryByLabelText("Slug")).toBeNull();
    // A read-only view keeps Manage access, and never offers Rename.
    await openMenu(await screen.findByRole("button", { name: "More actions" }));
    await screen.findByRole("menuitem", { name: "Manage access" });
    expect(screen.queryByRole("menuitem", { name: "Rename" })).toBeNull();
  });
});
