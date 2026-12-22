/**
 * The agent's overview counts and names what its plugins bring, read one
 * plugin at a time: their skills under Skills ("From ledger-tools"), their
 * servers under MCP servers, their hooks under Hooks, their secrets under
 * Variables, and the index's totals. A plugin another organization deleted
 * and one the viewer can't see each say what they mean for a conversation,
 * and an editor removes the deleted one, every other plugin kept by its id.
 * A skill seen by fewer people than the agent says who misses it. The
 * index's cells lead to their group; the variables editor saves the
 * agent's own variables. Behind the pencils: the plugin's hook leads to
 * its plugin, its server is offered under a rule's Which tool and in the
 * Tools editor with the actions the plugin reports, and Skills says a
 * plugin's skills are not in its list.
 */
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { create } from "@bufbuild/protobuf";
import { Code } from "@connectrpc/connect";
import { StigmerError } from "@stigmer/client";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { AgentSpecSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import { PluginStatusSchema } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/status_pb";
import { ApiResourceVisibility } from "@stigmer/apis/ai/stigmer/commons/apiresource/enum_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { samples } from "@stigmer/react-core/test";
import { AgentDetailView } from "../AgentDetailView";
import { ACME_ID, orgWrapper } from "../../organization/__tests__/org-fixture";

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close() {
    this.open = false;
  };
});
afterEach(cleanup);
beforeEach(() => localStorage.clear());

function ledgerAgent(): Agent {
  const agent = samples.agent({ name: "Ledger reviewer", org: ACME_ID });
  agent.metadata!.slug = "ledger-reviewer";
  agent.metadata!.visibility = ApiResourceVisibility.visibility_org;
  agent.spec = create(AgentSpecSchema, {
    instructions: "Review the ledger.",
    skillRefs: [
      { org: ACME_ID, kind: ApiResourceKind.skill, slug: "chart-of-accounts" },
      { org: ACME_ID, kind: ApiResourceKind.skill, slug: "my-notes" },
    ],
    plugins: [
      {
        org: ACME_ID,
        kind: ApiResourceKind.plugin,
        id: "plg_ledger",
        slug: "ledger-tools",
      },
      {
        org: "org_other",
        kind: ApiResourceKind.plugin,
        id: "plg_gone",
        slug: "",
      },
      { org: ACME_ID, kind: ApiResourceKind.plugin, slug: "secret-plugin" },
      { org: ACME_ID, kind: ApiResourceKind.plugin, slug: "bare-plugin" },
    ],
    env: { FISCAL_YEAR_START: { isSecret: false, value: "04-01" } },
  });
  return agent;
}

function ledgerTools() {
  const plugin = samples.plugin({ name: "ledger-tools" });
  plugin.metadata!.slug = "ledger-tools";
  plugin.metadata!.visibility = ApiResourceVisibility.visibility_org;
  plugin.status = create(PluginStatusSchema, {
    skills: [{ name: "reconcile-bank-feed" }, { name: "accrual-check" }],
    mcpServers: [{ name: "erp" }],
    hooks: {
      groups: [{ event: "PreToolUse", handlers: [{ command: "./check.sh" }] }],
    },
    env: {
      FISCAL_YEAR_START: {
        isSecret: false,
        description: "Also the agent's own: listed once, as its own.",
      },
      ERP_API_TOKEN: {
        isSecret: true,
        description: "Looks vendors up in the ERP.",
      },
    },
  });
  return plugin;
}

/** A plugin that brings nothing the overview counts. */
function barePlugin() {
  const plugin = samples.plugin({ name: "bare-plugin" });
  plugin.metadata!.slug = "bare-plugin";
  plugin.status = create(PluginStatusSchema, {});
  return plugin;
}

function notFound(): StigmerError {
  return new StigmerError("not-found", "not found", Code.NotFound);
}

function renderPage() {
  const agent = ledgerAgent();
  const update = vi.fn(async (input: Agent) => input);
  const onPluginClick = vi.fn();
  const listTools = vi.fn(async () => ({
    tools: [{ name: "find_vendor" }, { name: "post_invoice" }],
  }));
  render(
    <AgentDetailView
      org="acme"
      slug="ledger-reviewer"
      editable
      onPluginClick={onPluginClick}
    />,
    {
    wrapper: orgWrapper(
      {
        agent: { getByReference: vi.fn(async () => agent), update },
        plugin: {
          getByReference: vi.fn(async (ref: { slug: string }) => {
            if (ref.slug === "ledger-tools") return ledgerTools();
            if (ref.slug === "bare-plugin") return barePlugin();
            throw notFound();
          }),
          listTools,
        },
        skill: {
          list: vi.fn(async () => ({ entries: [], nextPageToken: "" })),
          getByReference: vi.fn(async (ref: { slug: string }) => {
            const skill = samples.skill({ name: ref.slug });
            skill.metadata!.visibility =
              ref.slug === "my-notes"
                ? ApiResourceVisibility.visibility_private
                : ApiResourceVisibility.visibility_org;
            return skill;
          }),
        },
        platform: { getServerInfo: vi.fn(async () => ({ singleOrg: false })) },
        grant: {
          checkMyPermission: vi.fn(async () => ({ isAuthorized: true })),
        },
      },
      undefined,
      true,
    ),
    },
  );
  return { update, onPluginClick, listTools };
}

function group(name: string): HTMLElement {
  return screen.getByRole("group", { name });
}

describe("AgentDetailView: what its plugins bring", () => {
  it("lists each plugin's skills, servers, hook and secret in their parts, and counts them in the index", async () => {
    renderPage();
    expect(
      await screen.findByText(
        "Brings 2 skills · 1 MCP server · 1 hook · needs 1 secret",
      ),
    ).toBeTruthy();

    expect(
      within(group("Skills")).getByText("reconcile-bank-feed"),
    ).toBeTruthy();
    expect(within(group("Skills")).getByText("accrual-check")).toBeTruthy();
    expect(
      within(group("MCP servers")).getByText(
        "Its plugins add erp (ledger-tools).",
      ),
    ).toBeTruthy();
    expect(
      within(group("Hooks")).getByText(
        /1 hook comes with its plugins: ledger-tools/,
      ),
    ).toBeTruthy();
    expect(within(group("Variables")).getByText("ERP_API_TOKEN")).toBeTruthy();
    expect(
      within(group("Variables")).getAllByText(/from ledger-tools/),
    ).toHaveLength(1);
    expect(
      within(group("Variables")).getAllByText("FISCAL_YEAR_START"),
    ).toHaveLength(1);
    expect(within(group("Plugins")).getByText("bare-plugin")).toBeTruthy();

    const index = screen.getByRole("navigation", {
      name: "What it is made of",
    });
    expect(within(index).getByText("4 skills")).toBeTruthy();
    expect(within(index).getByText("1 hook")).toBeTruthy();
    expect(within(index).getByText("1 secret · 1 setting")).toBeTruthy();
  });

  it("says what a deleted and a hidden plugin mean, and who misses a narrower skill", async () => {
    renderPage();
    expect(
      await screen.findByText(
        "Listed from another organization, which deleted it. Conversations run without it.",
      ),
    ).toBeTruthy();
    // A deleted plugin is said from the first draw; a hidden one once its read answers.
    expect(
      await screen.findByText("Conversations you start fail when they reach it."),
    ).toBeTruthy();
    expect(
      await screen.findByText("Some people's conversations run without it."),
    ).toBeTruthy();
    expect(
      within(
        screen.getByRole("navigation", { name: "What it is made of" }),
      ).getByText("1 fails for some people"),
    ).toBeTruthy();
  });

  it("removes the deleted plugin, keeping every other one by its id", async () => {
    const { update } = renderPage();
    fireEvent.click(
      await screen.findByRole("button", { name: "Remove deleted plugin" }),
    );
    await waitFor(() => expect(update).toHaveBeenCalled());
    const saved = update.mock.calls[0]![0];
    expect(
      saved.spec?.plugins.map((ref) => ({
        org: ref.org,
        slug: ref.slug,
        id: ref.id,
      })),
    ).toEqual([
      { org: ACME_ID, slug: "", id: "plg_ledger" },
      { org: ACME_ID, slug: "secret-plugin", id: "" },
      { org: ACME_ID, slug: "bare-plugin", id: "" },
    ]);
  });

  it("removes a skill seen by fewer people than the agent, keeping the other", async () => {
    const { update } = renderPage();
    fireEvent.click(
      await screen.findByRole("button", { name: "Remove my-notes" }),
    );
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(
      update.mock.calls[0]![0].spec?.skillRefs.map((ref) => ref.slug),
    ).toEqual(["chart-of-accounts"]);
  });

  it("leads from an index cell to its group", async () => {
    renderPage();
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    const index = await screen.findByRole("navigation", {
      name: "What it is made of",
    });
    fireEvent.click(within(index).getByText("Watched by").closest("button")!);
    await waitFor(() => expect(scrolled).toHaveBeenCalled());
  });

  it("lists the plugin's hook behind the Hooks pencil, leading to its plugin", async () => {
    const { onPluginClick } = renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Edit hooks" }));
    expect(await screen.findByText("A hook from ledger-tools")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open plugin" }));
    expect(onPluginClick).toHaveBeenCalledWith(
      expect.objectContaining({ slug: "ledger-tools" }),
    );
  });

  it("names the plugin's server under a rule's Which tool, and asks the plugin for its actions", async () => {
    const { listTools } = renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Edit hooks" }));
    fireEvent.click(await screen.findByRole("button", { name: "Add a rule" }));
    fireEvent.click(screen.getByRole("button", { name: /Runs a command/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Calls erp" }));
    const action = screen.getByRole("combobox", { name: "Which action of erp" });
    expect(
      await within(action).findByRole("option", { name: "post_invoice" }),
    ).toBeTruthy();
    expect(listTools).toHaveBeenCalled();
  });

  it("lists the plugin's server's actions in the Tools editor, as the plugin reports them", async () => {
    const { listTools } = renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Choose tools" }));
    expect(
      await screen.findByText("2 of 2 on · as the server lists them"),
    ).toBeTruthy();
    expect(listTools).toHaveBeenCalledTimes(1);
  });

  it("says in the Skills editor that a plugin's skills aren't in its list, and closes on Done", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Edit skills" }));
    expect(
      await screen.findByText(
        "Skills that come with a plugin are not listed here: they stay while the plugin does.",
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Edit skills" })).toBeTruthy(),
    );
  });

  it("edits only the agent's own variables, never a plugin's", async () => {
    const { update } = renderPage();
    fireEvent.click(
      await screen.findByRole("button", { name: "Edit variables" }),
    );
    expect(
      await screen.findByRole("button", { name: "Remove FISCAL_YEAR_START" }),
    ).toBeTruthy();
    const list = screen.getByRole("list", { name: "Variables" });
    expect(within(list).getAllByRole("button", { name: /^Remove / })).toHaveLength(1);
    fireEvent.click(
      screen.getByRole("button", { name: "Remove FISCAL_YEAR_START" }),
    );
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls[0]![0].spec?.env ?? {}).toEqual({});
  });
});
