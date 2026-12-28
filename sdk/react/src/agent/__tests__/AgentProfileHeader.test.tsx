/**
 * Pins the agent's profile header: its face, its name as the page's
 * heading, what it does, its qualified slug and who made it. What it is
 * made of is the overview's index below it now, so the header lists no
 * facts. The day it was last updated reads in UTC, as every date on the
 * tabs below it does. Given a save, the description is edited in place: a
 * pencil beside it opens the text there, Cancel closes it unsaved, and an
 * empty description says so to whoever may write one.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { AgentSpecSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import { AgentStatusSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/status_pb";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { samples } from "@stigmer/react-core/test";
import { AgentProfileHeader } from "../AgentProfileHeader";

vi.mock("../../models/useModelRegistry.js", () => ({
  useModelRegistry: () => ({
    getModel: (id: string) => (id === "claude-sonnet-4-6" ? { displayName: "Claude Sonnet 4.6" } : undefined),
  }),
}));

vi.mock("../../organization/useOrgRefs.js", () => ({
  useKnownOrgSlug: () => (id: string) => (id === "org_acme" ? "acme" : undefined),
}));

afterEach(cleanup);

function agentWith(spec: MessageInitShape<typeof AgentSpecSchema>): Agent {
  const agent = samples.agent({ name: "Ledger", slug: "ledger", org: "org_acme" });
  agent.spec = create(AgentSpecSchema, spec);
  agent.status = create(AgentStatusSchema, {
    audit: {
      specAudit: {
        createdBy: { id: "ia-ada", displayName: "Ada Lovelace", email: "ada@acme.example" },
        // Late in the UTC day, so a reader west of UTC would see the day before in local time.
        updatedAt: timestampFromMs(Date.UTC(2026, 11, 9, 23, 30)),
      },
    },
  });
  return agent;
}

describe("AgentProfileHeader", () => {
  it("names the agent, says what it does and who made it, and lists no facts", () => {
    const agent = agentWith({
      description: "Reconciles the books every night.",
      runConfig: { modelName: "claude-sonnet-4-6" },
      skillRefs: [{ org: "org_acme", slug: "ledger-rules" }],
    });
    render(<AgentProfileHeader agent={agent} icon={<span>face</span>} />);

    expect(screen.getByRole("heading", { level: 2, name: "Ledger" })).toBeTruthy();
    expect(screen.getByText("Reconciles the books every night.")).toBeTruthy();
    expect(screen.getByText("acme/ledger")).toBeTruthy();
    expect(screen.getByText("Made by Ada Lovelace")).toBeTruthy();
    // The day in UTC, as every date on the tabs below reads.
    expect(screen.getByText("Updated 2026-12-09")).toBeTruthy();
    expect(screen.queryByRole("list", { name: "What the agent is made of" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit description" })).toBeNull();
  });

  it("shows no address for an organization the person can't name, never its id", () => {
    const agent = agentWith({ description: "Reconciles the books every night." });
    if (agent.metadata !== undefined) agent.metadata.org = "org_01jzzzzzzzzzzzzzzzzzzzzzzz";
    const { container } = render(<AgentProfileHeader agent={agent} icon={<span>face</span>} />);
    expect(container.textContent).not.toMatch(/org_01jz/);
    expect(container.querySelector(".stg\\:font-mono")).toBeNull();
  });

  it("edits the description in place, from the pencil beside it", async () => {
    const onSaveDescription = vi.fn(async () => true);
    render(<AgentProfileHeader agent={agentWith({ description: "Reconciles the books." })} icon={null} onSaveDescription={onSaveDescription} />);

    fireEvent.click(screen.getByRole("button", { name: "Edit description" }));
    const field = await screen.findByPlaceholderText("Say in a sentence what it does");
    fireEvent.change(field, { target: { value: "Reconciles the books every night." } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onSaveDescription).toHaveBeenCalledWith("Reconciles the books every night."));
    await waitFor(() => expect(screen.queryByPlaceholderText("Say in a sentence what it does")).toBeNull());
  });

  it("closes the editor on Cancel without a save", async () => {
    const onSaveDescription = vi.fn(async () => true);
    render(<AgentProfileHeader agent={agentWith({ description: "Reconciles the books." })} icon={null} onSaveDescription={onSaveDescription} />);

    fireEvent.click(screen.getByRole("button", { name: "Edit description" }));
    await screen.findByPlaceholderText("Say in a sentence what it does");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByPlaceholderText("Say in a sentence what it does")).toBeNull();
    expect(screen.getByText("Reconciles the books.")).toBeTruthy();
    expect(onSaveDescription).not.toHaveBeenCalled();
  });

  it("says an empty description is empty to whoever may write one, and nothing to a reader", () => {
    render(<AgentProfileHeader agent={agentWith({})} icon={null} onSaveDescription={vi.fn(async () => true)} />);
    expect(screen.getByText("No description yet.")).toBeTruthy();
    cleanup();

    render(<AgentProfileHeader agent={agentWith({})} icon={null} />);
    expect(screen.queryByText("No description yet.")).toBeNull();
  });
});
