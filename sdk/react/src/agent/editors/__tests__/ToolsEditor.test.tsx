/**
 * The agent's Tools editor, on the agent's page: each built-in tool in plain
 * words with On and Off, each MCP server's actions as the server listed them
 * when the editor opened, and the one question. A save writes both lists as
 * one edit and names only them. Run commands reads "Needs a computer" on an
 * agent with none; an agent written with both lists is told saving writes
 * one; a server that doesn't answer says so with Try again and one switch for
 * all its actions; a list of nothing can't be saved, because it means every
 * tool; Add a rule opens the Hooks part's form.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { AgentSpecSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { Computer } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import { samples } from "@stigmer/react-core/test";
import { AgentDetailView } from "../../AgentDetailView";
import { sentUpdate } from "../../../internal/__tests__/sent-update";
import {
  ACME_ID,
  orgWrapper,
} from "../../../organization/__tests__/org-fixture";

afterEach(cleanup);
beforeEach(() => localStorage.clear());

function agentWith(spec: MessageInitShape<typeof AgentSpecSchema>): Agent {
  const agent = samples.agent({
    name: "Ledger Reviewer",
    slug: "ledger-reviewer",
    org: ACME_ID,
  });
  agent.spec = create(AgentSpecSchema, {
    instructions: "Review the ledger.",
    computer: Computer.REQUIRED,
    ...spec,
  });
  return agent;
}

const LEDGER = { name: "ledger", url: "https://ledger.acme.example/mcp" };
const LEDGER_TOOLS = [
  {
    name: "list_entries",
    description: "Lists the month's entries.",
    destructive: false,
  },
  {
    name: "post_adjustment",
    description: "Posts an adjustment to the ledger.",
    destructive: true,
  },
];

function renderView(
  agent: Agent,
  listed: readonly unknown[] | Error = LEDGER_TOOLS,
) {
  const update = vi.fn(async (resource: Agent, paths: string[]) => {
    void resource;
    void paths;
    return agent;
  });
  const listServerTools = vi.fn(async () => {
    if (listed instanceof Error) throw listed;
    return { tools: listed };
  });
  render(<AgentDetailView org="acme" slug="ledger-reviewer" editable />, {
    wrapper: orgWrapper(
      {
        agent: {
          getByReference: vi.fn(async () => agent),
          update,
          listServerTools,
        },
        platform: { getServerInfo: vi.fn(async () => ({ singleOrg: false })) },
        grant: {
          checkMyPermission: vi.fn(async (input: { relation: string }) => ({
            isAuthorized: input.relation === "can_edit",
          })),
        },
      },
      undefined,
      true,
    ),
  });
  return { update, listServerTools };
}

async function openTools(name: "Choose tools" | "Edit tools" = "Choose tools") {
  fireEvent.click(await screen.findByRole("button", { name }));
  return screen.getByRole("group", { name: "Files" });
}

function choose(group: string, option: "On" | "Off") {
  fireEvent.click(
    within(screen.getByRole("radiogroup", { name: group })).getByRole("radio", {
      name: option,
    }),
  );
}

describe("ToolsEditor", () => {
  it("turns one tool off and saves both lists as one edit", async () => {
    const { update } = renderView(agentWith({}));
    await openTools();
    expect(
      screen.getByText(
        "Tools are the actions it can take while it works. Turn off what it must never do.",
      ),
    ).toBeTruthy();
    choose("Search the web", "Off");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    const sent = sentUpdate<Agent>(update);
    expect(sent.paths).toEqual(["spec.tools", "spec.disallowed_tools"]);
    expect(sent.resource.spec?.tools).toEqual([]);
    expect(sent.resource.spec?.disallowedTools).toEqual(["WebSearch"]);
  });

  it("writes what is on when new tools wait", async () => {
    const { update } = renderView(agentWith({ disallowedTools: ["Bash"] }));
    await openTools("Edit tools");
    fireEvent.click(
      screen.getByRole("radio", {
        name: "Leave it off until someone turns it on",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    const spec = sentUpdate<Agent>(update).resource.spec;
    expect(spec?.disallowedTools).toEqual([]);
    expect(spec?.tools).toContain("Agent");
    expect(spec?.tools).not.toContain("Bash");
  });

  it("says Run commands needs a computer on an agent with none", async () => {
    renderView(agentWith({ computer: Computer.NONE }));
    await openTools();
    const commands = screen.getByRole("group", { name: "Commands" });
    expect(within(commands).getByText("Needs a computer")).toBeTruthy();
    expect(within(commands).queryByRole("radiogroup")).toBeNull();
  });

  it("tells an agent written with both lists that saving writes one", async () => {
    renderView(
      agentWith({ tools: ["Read", "Grep"], disallowedTools: ["Grep"] }),
    );
    await openTools("Edit tools");
    expect(
      screen.getByText(
        "This agent was written with two lists: only some tools, and never others.",
      ),
    ).toBeTruthy();
    expect(
      within(screen.getByRole("radiogroup", { name: "Search inside files" }))
        .getByRole("radio", { name: "Off" })
        .getAttribute("aria-checked"),
    ).toBe("true");
  });

  it("lists each server's actions when it opens, and saves one turned off by name", async () => {
    const { update, listServerTools } = renderView(
      agentWith({ mcpServers: [LEDGER] }),
    );
    await openTools();
    expect(
      await screen.findByText("2 of 2 on · as the server lists them"),
    ).toBeTruthy();
    expect(listServerTools).toHaveBeenCalledTimes(1);
    choose("ledger post_adjustment", "Off");
    expect(
      screen.getByText("1 of 2 on · as the server lists them"),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(sentUpdate<Agent>(update).resource.spec?.disallowedTools).toEqual([
      "mcp__ledger__post_adjustment",
    ]);
  });

  it("says when a server can't list its actions, with Try again and one switch for all of them", async () => {
    const { update, listServerTools } = renderView(
      agentWith({ mcpServers: [LEDGER] }),
      new ConnectError("the server did not answer", Code.Unavailable),
    );
    await openTools();
    expect(await screen.findByText("Couldn't list its tools.")).toBeTruthy();
    expect(
      screen.getByText("Every action, as one switch until it lists them."),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(listServerTools).toHaveBeenCalledTimes(2));

    choose("Every action of ledger", "Off");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(sentUpdate<Agent>(update).resource.spec?.disallowedTools).toEqual([
      "mcp__ledger",
    ]);
  });

  it("holds Save when nothing would be on and new tools wait", async () => {
    renderView(agentWith({ tools: ["Read"] }));
    await openTools("Edit tools");
    choose("Read files", "Off");
    expect(
      screen.getByText(
        "Turn on at least one tool, or let a new tool turn on: a list of nothing means every tool.",
      ),
    ).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Save" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("opens the Hooks part's form from Add a rule, closing the Tools editor", async () => {
    const { update } = renderView(agentWith({}));
    const files = await openTools();
    const tools = files.closest("section")!;
    fireEvent.click(within(tools).getByRole("button", { name: "Add a rule" }));
    expect(
      await screen.findByRole("button", { name: "Add rule" }),
    ).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Files" })).toBeNull();
    expect(update).not.toHaveBeenCalled();
  });

  it("closes on Cancel and saves nothing", async () => {
    const { update } = renderView(agentWith({}));
    await openTools();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("group", { name: "Files" })).toBeNull();
    expect(update).not.toHaveBeenCalled();
  });
});
