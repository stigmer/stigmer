/**
 * `MakeItYoursTab` on its own, now that the agent page draws the strip in
 * its place: the tab stays exported for a host that composes it. Its skill
 * card adds the offered skill beside the agent's own, each kept by its id
 * and pin, through the host's save, and says the skill is on once the agent
 * has it; its instructions save through the same save.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ApiResourceReferenceSchema } from "@stigmer/apis/ai/stigmer/commons/apiresource/io_pb";
import { create } from "@bufbuild/protobuf";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { samples } from "@stigmer/react-core/test";
import { MakeItYoursTab, type MakeItYoursLinks } from "../MakeItYoursTab";
import { ACME_ID, orgWrapper } from "../../organization/__tests__/org-fixture";

afterEach(cleanup);

const LINKS: MakeItYoursLinks = {
  launch: ({ agent, mode }) => `/?agent=${agent.org}/${agent.slug}&with=${mode}`,
  putInApp: (agent) => `/agents/${agent.slug}?tab=in-app`,
};

function agentWith(skills: readonly { slug: string; id?: string; version?: string }[]): Agent {
  const agent = samples.agent({ name: "Variance Reporter", org: ACME_ID });
  agent.metadata!.slug = "variance-reporter";
  agent.spec!.instructions = "Flag each account.";
  agent.spec!.skillRefs = skills.map((skill) => create(ApiResourceReferenceSchema, { org: ACME_ID, ...skill }));
  return agent;
}

function renderTab(agent: Agent) {
  const saveField = vi.fn(async () => true);
  render(<MakeItYoursTab agent={agent} links={LINKS} saveField={saveField} isSaving={false} saveError={null} onOpenVersions={vi.fn()} />, {
    wrapper: orgWrapper({
      skill: { getByReference: vi.fn(async () => samples.skill({ name: "Spreadsheet export" })) },
      grant: { checkMyPermission: vi.fn(async () => ({ isAuthorized: true })) },
    }),
  });
  return saveField;
}

describe("MakeItYoursTab", () => {
  it("adds the offered skill after the agent's own, each kept by its id and pin", async () => {
    const saveField = renderTab(agentWith([{ slug: "refunds", id: "skl_1", version: "v2" }, { slug: "tone" }]));
    const add = await screen.findByRole("button", { name: "Add it" });
    await waitFor(() => expect((add as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(add);
    await waitFor(() =>
      expect(saveField).toHaveBeenCalledWith("skillRefs", [
        { org: ACME_ID, slug: "", id: "skl_1", version: "v2" },
        { org: ACME_ID, slug: "tone" },
        { org: ACME_ID, slug: "spreadsheet-export" },
      ]),
    );
  });

  it("says the skill is on once the agent has it, with nothing to add", () => {
    renderTab(agentWith([{ slug: "spreadsheet-export" }]));
    expect(screen.getByText(/is on for this agent\./)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add it" })).toBeNull();
  });
});
