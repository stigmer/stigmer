/**
 * The agent's Hooks editor, on the agent's page. Add a rule opens the form
 * (before a command, ask a person first); its save writes one hook group
 * and names only `spec.hooks`. A ready answer reads back as what it does,
 * with its reason. The pencil lists the rules, each with Edit, which opens
 * the same form filled, and Remove, each a save; a plugin's hook points to
 * its plugin; a refused removal says why under the list, and Add a rule
 * opens the form from it. Which tool names the agent's own servers, asks
 * one for its actions when it is picked, and writes the action chosen.
 * A command of one's own needs its words, and Give up after
 * becomes its timeout. On an agent with no computer the form says a rule
 * needs one, holds its save, and gives the agent one on its act.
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
import { AgentSpecSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { HookFormat } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/hooks_pb";
import { Computer } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import { samples } from "@stigmer/react-core/test";
import { AgentDetailView } from "../../AgentDetailView";
import { sentUpdate } from "../../../internal/__tests__/sent-update";
import {
  ACME_ID,
  orgWrapper,
} from "../../../organization/__tests__/org-fixture";
import { readyCommand } from "../hook-model";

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

const STOP_PUSH = {
  source: {
    case: "inline" as const,
    value: {
      format: HookFormat.CLAUDE_CODE,
      groups: [
        {
          event: "PreToolUse",
          matcher: "Bash",
          handlers: [
            {
              command: readyCommand("deny", "Pushing needs a person."),
              condition: "Bash(git push *)",
            },
          ],
        },
      ],
    },
  },
};

function renderView(agent: Agent) {
  const update = vi.fn(async (resource: Agent, paths: string[]) => {
    void resource;
    void paths;
    return agent;
  });
  const onPluginClick = vi.fn();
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
          agent: {
            getByReference: vi.fn(async () => agent),
            update,
            listServerTools: vi.fn(async () => ({
              tools: [{ name: "list_entries" }, { name: "post_adjustment" }],
            })),
          },
          platform: {
            getServerInfo: vi.fn(async () => ({ singleOrg: false })),
          },
          grant: {
            checkMyPermission: vi.fn(async (input: { relation: string }) => ({
              isAuthorized: input.relation === "can_edit",
            })),
          },
        },
        undefined,
        true,
      ),
    },
  );
  return { update, onPluginClick };
}

function choose(group: string, option: string) {
  fireEvent.click(
    within(screen.getByRole("radiogroup", { name: group })).getByRole("radio", {
      name: option,
    }),
  );
}

describe("HooksEditor", () => {
  it("adds a rule asking a person first before a command that matches, naming only the hooks", async () => {
    const { update } = renderView(agentWith({}));
    fireEvent.click(await screen.findByRole("button", { name: "Add a rule" }));

    expect(screen.getByRole("button", { name: /Runs a command/ })).toBeTruthy();
    expect(
      within(screen.getByRole("radiogroup", { name: "Then" }))
        .getByRole("radio", { name: "Ask a person first" })
        .getAttribute("aria-checked"),
    ).toBe("true");
    fireEvent.change(
      screen.getByRole("textbox", { name: "Only when it matches" }),
      { target: { value: "git push *" } },
    );
    fireEvent.change(
      screen.getByRole("textbox", { name: "Tell the agent why" }),
      { target: { value: "Pushing code needs a person to approve it." } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Add rule" }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    const sent = sentUpdate<Agent>(update);
    expect(sent.paths).toEqual(["spec.hooks"]);
    const source = sent.resource.spec?.hooks[0]?.source;
    expect(source?.case).toBe("inline");
    const group =
      source?.case === "inline" ? source.value.groups[0] : undefined;
    expect(group?.event).toBe("PreToolUse");
    expect(group?.matcher).toBe("Bash");
    expect(group?.handlers[0]?.condition).toBe("Bash(git push *)");
    expect(group?.handlers[0]?.command).toBe(
      readyCommand("ask", "Pushing code needs a person to approve it."),
    );
  });

  it("reads a ready rule as what it does, with its reason", async () => {
    renderView(agentWith({ hooks: [STOP_PUSH] }));
    const rules = await screen.findByRole("list", {
      name: "Hooks written in this agent",
    });
    expect(
      within(rules).getByText(
        "Before it runs a command, matching git push *: stops it",
      ),
    ).toBeTruthy();
    expect(
      within(rules).getByText(
        (_, node) =>
          node?.textContent ===
            '"Pushing needs a person." PreToolUse · Bash(git push *)' &&
          node.tagName === "SPAN",
      ),
    ).toBeTruthy();
  });

  it("lists the rules behind the pencil, and changes one in the same form", async () => {
    const { update } = renderView(agentWith({ hooks: [STOP_PUSH] }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit hooks" }));
    const list = screen.getByRole("list", { name: "Rules" });
    expect(
      within(list).getByText("Before it runs a command: stops it"),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Each change saves a new version of the agent. The one before stays under Versions.",
      ),
    ).toBeTruthy();

    fireEvent.click(
      within(list).getByRole("button", {
        name: "Edit Before it runs a command: stops it",
      }),
    );
    expect(
      (
        screen.getByRole("textbox", {
          name: "Only when it matches",
        }) as HTMLInputElement
      ).value,
    ).toBe("git push *");
    choose("Then", "Let it run without asking");
    fireEvent.click(screen.getByRole("button", { name: "Save rule" }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    const source = sentUpdate<Agent>(update).resource.spec?.hooks[0]?.source;
    const handler =
      source?.case === "inline"
        ? source.value.groups[0]?.handlers[0]
        : undefined;
    expect(handler?.command).toBe(
      readyCommand("allow", "Pushing needs a person."),
    );
    expect(source?.case === "inline" ? source.value.groups : []).toHaveLength(
      1,
    );
  });

  it("removes a rule at once", async () => {
    const { update } = renderView(agentWith({ hooks: [STOP_PUSH] }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit hooks" }));
    fireEvent.click(
      screen.getByRole("button", {
        name: "Remove Before it runs a command: stops it",
      }),
    );

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    const sent = sentUpdate<Agent>(update);
    expect(sent.paths).toEqual(["spec.hooks"]);
    expect(sent.resource.spec?.hooks).toEqual([]);
  });

  it("says a refused removal under the list, and adds another rule from it", async () => {
    const { update } = renderView(agentWith({ hooks: [STOP_PUSH] }));
    update.mockRejectedValueOnce(new Error("The ledger is closed for edits."));
    fireEvent.click(await screen.findByRole("button", { name: "Edit hooks" }));
    fireEvent.click(
      screen.getByRole("button", {
        name: "Remove Before it runs a command: stops it",
      }),
    );
    expect((await screen.findByRole("alert")).textContent).toContain(
      "The ledger is closed for edits.",
    );

    fireEvent.click(screen.getByRole("button", { name: "Add a rule" }));
    expect(screen.getByRole("button", { name: "Add rule" })).toBeTruthy();
  });

  it("names the agent's own server under Which tool, asks it for its actions, and writes the one picked", async () => {
    const { update } = renderView(
      agentWith({
        mcpServers: [
          { name: "ledger", url: "https://ledger.acme.example/mcp" },
        ],
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Add a rule" }));
    fireEvent.click(screen.getByRole("button", { name: /Runs a command/ }));
    const menu = screen.getByRole("group", { name: "Which tool" });
    fireEvent.click(within(menu).getByRole("checkbox", { name: /Any tool/ }));
    expect(screen.getByRole("button", { name: /^Any tool/ })).toBeTruthy();

    fireEvent.click(
      within(menu).getByRole("checkbox", { name: "Calls ledger" }),
    );
    expect(screen.getByRole("button", { name: /^ledger/ })).toBeTruthy();
    const action = screen.getByRole("combobox", {
      name: "Which action of ledger",
    });
    await within(action).findByRole("option", { name: "post_adjustment" });
    fireEvent.change(action, { target: { value: "post_adjustment" } });
    choose("Then", "Stop it");
    fireEvent.click(screen.getByRole("button", { name: "Add rule" }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    const source = sentUpdate<Agent>(update).resource.spec?.hooks[0]?.source;
    expect(
      source?.case === "inline" ? source.value.groups[0]?.matcher : "",
    ).toBe("mcp__ledger__post_adjustment");
  });

  it("asks for a command of one's own after a tool, and saves Give up after as its timeout", async () => {
    const { update } = renderView(agentWith({}));
    fireEvent.click(await screen.findByRole("button", { name: "Add a rule" }));
    choose("When", "After it uses a tool");
    expect(screen.getByText("How your command answers")).toBeTruthy();
    expect(
      screen.getByText(
        "A command written here is kept on the agent, which it can't edit; a script in its workspace it can.",
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add rule" }));
    expect(await screen.findByText("Write the command it runs.")).toBeTruthy();
    expect(update).not.toHaveBeenCalled();

    fireEvent.change(
      screen.getByRole("textbox", { name: "Then run your command" }),
      { target: { value: "./check-summary.sh" } },
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Give up after" }), {
      target: { value: "30" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add rule" }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    const source = sentUpdate<Agent>(update).resource.spec?.hooks[0]?.source;
    const group =
      source?.case === "inline" ? source.value.groups[0] : undefined;
    expect(group?.event).toBe("PostToolUse");
    expect(group?.handlers[0]?.command).toBe("./check-summary.sh");
    expect(group?.handlers[0]?.timeoutSeconds).toBe(30);
  });

  it("picks several tools from Which tool, and hides the match while several are picked", async () => {
    const { update } = renderView(agentWith({}));
    fireEvent.click(await screen.findByRole("button", { name: "Add a rule" }));
    fireEvent.click(screen.getByRole("button", { name: /Runs a command/ }));
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Writes or changes a file" }),
    );
    expect(
      screen.queryByRole("textbox", { name: "Only when it matches" }),
    ).toBeNull();
    expect(
      screen.getByText(
        "Only when it matches works with one tool, so it is hidden while several are picked.",
      ),
    ).toBeTruthy();
    choose("Then", "Stop it");
    fireEvent.click(screen.getByRole("button", { name: "Add rule" }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    const source = sentUpdate<Agent>(update).resource.spec?.hooks[0]?.source;
    expect(
      source?.case === "inline" ? source.value.groups[0]?.matcher : "",
    ).toBe("Bash|Write|Edit");
  });

  it("says a rule needs a computer on an agent with none, holds the save, and gives it one", async () => {
    const { update } = renderView(agentWith({ computer: Computer.NONE }));
    fireEvent.click(await screen.findByRole("button", { name: "Add a rule" }));
    expect(
      screen.getByText("A rule needs a computer, and this agent has none."),
    ).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Add rule" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Give it a computer" }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    const sent = sentUpdate<Agent>(update);
    expect(sent.paths).toEqual(["spec.computer"]);
    expect(sent.resource.spec?.computer).toBe(Computer.REQUIRED);
  });

  it("closes the form on Cancel, back to the empty part", async () => {
    renderView(agentWith({}));
    fireEvent.click(await screen.findByRole("button", { name: "Add a rule" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(
      await screen.findByRole("button", { name: "Add a rule" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add rule" })).toBeNull();
  });
});
