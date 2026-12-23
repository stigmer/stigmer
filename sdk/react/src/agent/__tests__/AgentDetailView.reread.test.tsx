/**
 * AgentDetailView after an edit whose re-read fails (stigmer#3799): the save
 * went through, then the page's read of the saved agent failed. The page
 * keeps the agent it held, with its tabs and acts, says under the header that
 * it couldn't show the latest version, and Try again reads again and takes
 * the line away once the read answers.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { AgentSpecSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { Computer } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import { samples } from "@stigmer/react-core/test";
import { AgentDetailView } from "../AgentDetailView";
import { COMPUTER_COPY } from "../computer";
import { ACME_ID, orgWrapper } from "../../organization/__tests__/org-fixture";

afterEach(cleanup);
beforeEach(() => localStorage.clear());

describe("AgentDetailView when the read after a save fails", () => {
  it("keeps the agent, says so under the header, and reads again on Try again", async () => {
    const agent = samples.agent({ name: "Support desk", org: ACME_ID });
    agent.spec = create(AgentSpecSchema, { computer: Computer.REQUIRED });
    let failNext = false;
    const getByReference = vi.fn(async () => {
      if (failNext) {
        failNext = false;
        throw new ConnectError("the agent store did not answer", Code.Unavailable);
      }
      return agent;
    });
    const update = vi.fn(async (resource: Agent) => {
      failNext = true;
      return resource;
    });
    render(<AgentDetailView org="acme" slug="support-desk" editable />, {
      wrapper: orgWrapper(
        {
          agent: { getByReference, update },
          platform: { getServerInfo: vi.fn(async () => ({ singleOrg: false })) },
          grant: { checkMyPermission: vi.fn(async (input: { relation: string }) => ({ isAuthorized: input.relation === "can_edit" })) },
          environment: { list: vi.fn(async () => ({ entries: [], nextPageToken: "" })) },
          organization: { get: vi.fn(async () => ({ metadata: { id: ACME_ID }, spec: { preferences: {} } })) },
        },
        undefined,
        true,
      ),
    });

    const control = await screen.findByRole("switch", { name: COMPUTER_COPY.label });
    await waitFor(() => expect(control.hasAttribute("disabled")).toBe(false));
    fireEvent.click(control);

    expect(await screen.findByText("Couldn't show the latest version: Stigmer didn't answer.")).toBeTruthy();
    expect(screen.getByText("Saved.")).toBeTruthy();
    expect(screen.getByText("What you see is the agent before your edit.")).toBeTruthy();
    // The page is still the agent's: its name, its tabs, its switch.
    expect(screen.getByRole("heading", { name: "Support desk" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Overview" })).toBeTruthy();
    expect(screen.getByRole("switch", { name: COMPUTER_COPY.label })).toBeTruthy();
    expect(screen.queryByText("Couldn't load the agent.")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Try again/ }));
    await waitFor(() => expect(screen.queryByText("What you see is the agent before your edit.")).toBeNull());
    expect(getByReference).toHaveBeenCalledTimes(3);
  });

  it("names the save by its number once the history holds it, though the agent couldn't be read again", async () => {
    const OLD = "a".repeat(64);
    const SAVED = "b".repeat(64);
    const agent = samples.agent({ name: "Support desk", org: ACME_ID });
    agent.spec = create(AgentSpecSchema, { computer: Computer.REQUIRED });
    agent.status = { ...agent.status!, versionHash: OLD } as Agent["status"];
    let failNext = false;
    let saved = false;
    const getByReference = vi.fn(async () => {
      if (failNext) {
        failNext = false;
        throw new ConnectError("the agent store did not answer", Code.Unavailable);
      }
      return agent;
    });
    const update = vi.fn(async (resource: Agent) => {
      failNext = true;
      saved = true;
      return { ...resource, status: { ...resource.status, versionHash: SAVED } } as Agent;
    });
    const listVersions = vi.fn(async () => ({
      entries: saved
        ? [{ versionHash: SAVED, number: 4, isCurrent: true }, { versionHash: OLD, number: 3 }]
        : [{ versionHash: OLD, number: 3, isCurrent: true }],
      nextPageToken: "",
    }));
    render(<AgentDetailView org="acme" slug="support-desk" editable />, {
      wrapper: orgWrapper(
        {
          agent: { getByReference, update, listVersions },
          platform: { getServerInfo: vi.fn(async () => ({ singleOrg: false })) },
          grant: { checkMyPermission: vi.fn(async (input: { relation: string }) => ({ isAuthorized: input.relation === "can_edit" })) },
          environment: { list: vi.fn(async () => ({ entries: [], nextPageToken: "" })) },
          organization: { get: vi.fn(async () => ({ metadata: { id: ACME_ID }, spec: { preferences: {} } })) },
        },
        undefined,
        true,
      ),
    });

    const control = await screen.findByRole("switch", { name: COMPUTER_COPY.label });
    await waitFor(() => expect(control.hasAttribute("disabled")).toBe(false));
    fireEvent.click(control);
    expect(await screen.findByText("Saved as version 4.")).toBeTruthy();
    expect(screen.getByText("Couldn't show the latest version: Stigmer didn't answer.")).toBeTruthy();
  });
});
