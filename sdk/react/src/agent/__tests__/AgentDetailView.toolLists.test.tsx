/**
 * AgentDetailView shows an agent's two tool lists under "What it can use":
 * "Only these" for `tools`, "Never these" for `disallowedTools`, each entry
 * in plain words beside its exact name. Neither list is no restriction: a
 * reader reads that its every tool is on, in the group's folded line.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { AgentSpecSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { AgentInput } from "@stigmer/client";
import { samples } from "@stigmer/react-core/test";
import { AgentDetailView } from "../AgentDetailView";
import { ACME_ID, orgWrapper } from "../../organization/__tests__/org-fixture";

afterEach(cleanup);
beforeEach(() => localStorage.clear());

function agentWith(spec: MessageInitShape<typeof AgentSpecSchema>): Agent {
  const agent = samples.agent({ name: "Support Bot", org: ACME_ID });
  agent.spec = create(AgentSpecSchema, spec);
  return agent;
}

function renderView(agent: Agent, props: { editable?: boolean } = {}) {
  const update = vi.fn(async (input: AgentInput) => {
    void input;
    return agent;
  });
  render(
    <AgentDetailView org="acme" slug="support-bot" editable={props.editable} />,
    {
      wrapper: orgWrapper(
        {
          agent: { getByReference: vi.fn(async () => agent), update },
          platform: { getServerInfo: vi.fn(async () => ({ singleOrg: false })) },
          grant: { checkMyPermission: vi.fn(async (input: { relation: string }) => ({ isAuthorized: input.relation === "can_edit" })) },
        },
        undefined,
        true,
      ),
    },
  );
  return { update };
}

describe("AgentDetailView tool lists", () => {
  it("shows the agent's allow-list and deny-list in plain words, entries verbatim", async () => {
    renderView(
      agentWith({
        instructions: "Answer tickets.",
        tools: ["Read", "Grep", "mcp__zendesk"],
        disallowedTools: ["Bash(git push *)"],
      }),
    );

    const only = await screen.findByRole("group", { name: "Only these" });
    expect(within(only).getByText("Read files")).toBeTruthy();
    expect(within(only).getByText("Read")).toBeTruthy();
    expect(within(only).getByText("Search inside files")).toBeTruthy();
    expect(within(only).getByText("Grep")).toBeTruthy();
    // An entry with no plain words is shown as it is, once.
    expect(within(only).getAllByText("mcp__zendesk")).toHaveLength(1);
    expect(screen.getByText("A new tool stays off until someone turns it on.")).toBeTruthy();

    const never = screen.getByRole("group", { name: "Never these" });
    expect(within(never).getByText("Run commands matching git push *")).toBeTruthy();
    expect(within(never).getByText("Bash(git push *)")).toBeTruthy();
  });

  it("shows only the list that is set", async () => {
    renderView(agentWith({ instructions: "Answer tickets.", disallowedTools: ["Bash"] }));

    const never = await screen.findByRole("group", { name: "Never these" });
    expect(within(never).getByText("Run commands")).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Only these" })).toBeNull();
    expect(screen.getByText("Every other tool it has is allowed.")).toBeTruthy();
  });

  it("tells a reader that every tool is on, folded with the group's other empty parts, when neither list is set", async () => {
    renderView(agentWith({ instructions: "Answer tickets." }));

    expect(await screen.findByText("Answer tickets.")).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Only these" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Never these" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Tools" })).toBeNull();
    expect(screen.getByText("Not used: plugins, MCP servers, subagents; every tool on.")).toBeTruthy();
  });

  it("tells an editor what an empty tool list means", async () => {
    renderView(agentWith({ instructions: "Answer tickets." }), { editable: true });

    expect(await screen.findByText("It can use every tool it has. Turn off any it must never use, such as running commands.")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Tools" })).toBeTruthy();
  });
});
