/**
 * Pins the agent detail view's Quality tab: it is offered beside Channels
 * and opens on its rooms; its Checks names the agent's AI judge read
 * through `scoringrule.getByAgent`, offered to change when the host makes
 * the view editable and the person may edit the agent, a
 * `stigmer.ai/plugin` label on it locking nothing (stigmer/stigmer#2818).
 * Needs a look hands the view's `onNavigateToRun` to an answer's row, a
 * version's head in the Overview opens the Versions tab, and a failing
 * case's Change its instructions lands on the Overview with the
 * instructions editor open. The
 * Channels tab in the second slot lists every channel of the agent (chat
 * links, Slack, WhatsApp), read through `channel.listByAgent` by the
 * agent's id in its own organization, and the agent's menu offers Manage
 * access as its one sharing item, with no Share item.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { create } from "@bufbuild/protobuf";
import { Code } from "@connectrpc/connect";
import { StigmerError } from "@stigmer/client";
import { samples } from "@stigmer/react-core/test";
import { AgentVersionEntrySchema, ListAgentVersionsResponseSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/version_pb";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { EvalSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import { EvalRunListSchema } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/io_pb";
import { ScoreListSchema } from "@stigmer/apis/ai/stigmer/agentic/score/v1/io_pb";
import { CheckAuthorizationResultSchema } from "@stigmer/apis/ai/stigmer/iam/grant/v1/io_pb";
import { IdentityAccountSchema } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/api_pb";
import { agentEvalRunWith } from "../../eval-run/__tests__/eval-fixture.agent";
import { openMenu } from "../../__tests__/helpers/open-menu";
import { AgentDetailView } from "../AgentDetailView";
import { ACME_ID, orgWrapper } from "../../organization/__tests__/org-fixture";
import {
  VERSION_HASH,
  emptyReport,
  flaggedScore,
  qualityReport,
} from "../../score/__tests__/quality-fixture";

vi.mock("../../models/ModelSelector.js", () => ({
  ModelSelector: () => <span>model picker</span>,
}));

afterEach(cleanup);
beforeEach(() => localStorage.clear());
beforeAll(() => {
  // Base UI's menu positioner observes its anchor; happy-dom lacks
  // ResizeObserver, so provide a no-op shim.
  if (!("ResizeObserver" in globalThis)) {
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver =
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      };
  }
});

describe("AgentDetailView's Quality tab", () => {
  it("lands a failing case's Change its instructions on the Overview, its instructions editor open", async () => {
    const agent = samples.agent({ name: "Support Bot", org: ACME_ID });
    const version = "a".repeat(64);
    agent.status = { ...agent.status!, versionHash: version };
    const failing = agentEvalRunWith([], { id: "evr_8", version, evals: [{ slug: "support-bot", cases: [{ name: "late-invoice", score: 0 }] }] });
    render(<AgentDetailView org="acme" slug="support-bot" editable />, {
      wrapper: orgWrapper(
        {
          agent: {
            getByReference: vi.fn(async () => agent),
            update: vi.fn(),
            listVersions: vi.fn(async () =>
              create(ListAgentVersionsResponseSchema, {
                entries: [create(AgentVersionEntrySchema, { versionHash: version, number: 1, isCurrent: true, appliedAt: timestampFromDate(new Date("2026-07-01T00:00:00Z")) })],
              }),
            ),
          },
          scoringrule: { getByAgent: vi.fn(async () => { throw new StigmerError("not-found", "no scoring rule", Code.NotFound); }) },
          score: {
            getAgentQualityReport: vi.fn(async () => emptyReport()),
            listFlaggedByAgent: vi.fn(async () => ({ entries: [], nextPageToken: "" })),
          },
          eval: {
            getByAgent: vi.fn(async () =>
              create(EvalSchema, { metadata: { id: "evs_1", org: ACME_ID }, status: { caseCount: 1, cases: [{ caseName: "late-invoice" }] } }),
            ),
            listVersions: vi.fn(async () => ({ entries: [], nextPageToken: "" })),
          },
          evalrun: { listByAgent: vi.fn(async () => ({ entries: [failing], nextPageToken: "" })), get: vi.fn(async () => failing) },
          plugin: { getByReference: vi.fn(async () => undefined) },
          platform: { getServerInfo: vi.fn(async () => ({ singleOrg: false })), getModelReadiness: vi.fn(async () => ({ providers: [], models: [] })) },
          identityAccount: { whoAmI: vi.fn(async () => ({ metadata: { id: "ida_me" }, spec: { idpId: "" } })) },
          session: { get: vi.fn(async () => ({ spec: { subject: "Triage the inbox" } })) },
          grant: { checkMyPermission: vi.fn(async (input: { relation: string }) => ({ isAuthorized: input.relation === "can_edit" })) },
        },
        undefined,
        true,
      ),
    });
    fireEvent.click(await screen.findByRole("tab", { name: "Quality" }));
    const rooms = await screen.findByRole("navigation", { name: "Quality" });
    fireEvent.click(within(rooms).getByRole("button", { name: /^Cases/ }));
    fireEvent.click(await screen.findByRole("button", { name: /^Late invoice/ }));
    const dialog = await screen.findByRole("dialog", { name: "Late invoice" });
    fireEvent.click(await within(dialog).findByRole("button", { name: "Change its instructions" }));
    expect((await screen.findByRole("tab", { name: "Overview" })).getAttribute("aria-selected")).toBe("true");
    expect(await screen.findByRole("dialog", { name: /Edit instructions$/ })).toBeDefined();
  });

  it("opens on its rooms, and its Checks offers the agent's AI judge, off until turned on", async () => {
    const agent = samples.agent({ name: "Support Bot", org: ACME_ID });
    agent.metadata = { ...agent.metadata!, labels: { "stigmer.ai/plugin": "acme/support" } };
    const getByAgent = vi.fn(async () => {
      throw new StigmerError("not-found", "no scoring rule", Code.NotFound);
    });
    render(<AgentDetailView org="acme" slug="support-bot" editable />, {
      wrapper: orgWrapper(
        {
          agent: {
            getByReference: vi.fn(async () => agent),
            update: vi.fn(),
            listVersions: vi.fn(async () => ({ entries: [], nextPageToken: "" })),
          },
          scoringrule: { getByAgent, create: vi.fn(), update: vi.fn() },
          score: {
            getAgentQualityReport: vi.fn(async () => emptyReport()),
            listFlaggedByAgent: vi.fn(async () => ({ entries: [], nextPageToken: "" })),
          },
          eval: { getByAgent: vi.fn(async () => ({ status: { caseCount: 0 } })) },
          evalrun: { listByAgent: vi.fn(async () => ({ entries: [], nextPageToken: "" })) },
          plugin: { getByReference: vi.fn(async () => undefined) },
          platform: { getServerInfo: vi.fn(async () => ({ singleOrg: false })) },
          identityAccount: { whoAmI: vi.fn(async () => ({ metadata: { id: "ida_me" }, spec: { idpId: "" } })) },
          session: { get: vi.fn(async () => ({ spec: { subject: "Triage the inbox" } })) },
          grant: { checkMyPermission: vi.fn(async (input: { relation: string }) => ({ isAuthorized: input.relation === "can_edit" })) },
        },
        undefined,
        true,
      ),
    });
    fireEvent.click(await screen.findByRole("tab", { name: "Quality" }));
    const rooms = await screen.findByRole("navigation", { name: "Quality" });
    expect(within(rooms).getByRole("button", { name: /^Overview/ }).getAttribute("aria-current")).toBe("page");
    fireEvent.click(within(rooms).getByRole("button", { name: /^Checks/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Turn it on" }));
    const dialog = await screen.findByRole("dialog", { name: "Turn on the AI judge" });
    const turnOn = await within(dialog).findByRole("button", { name: "Turn it on" });
    expect((turnOn as HTMLButtonElement).disabled, "editable on a labelled agent").toBe(false);
    expect(within(dialog).queryByRole("button", { name: "Turn it off" })).toBeNull();
    expect(getByAgent).toHaveBeenCalledWith(expect.objectContaining({ agentId: agent.metadata.id }));
  });

  it("opens an answer that needs a look through the host", async () => {
    const agent = samples.agent({ name: "Support Bot", org: ACME_ID });
    const onNavigateToRun = vi.fn();
    render(<AgentDetailView org="acme" slug="support-bot" onNavigateToRun={onNavigateToRun} />, {
      wrapper: orgWrapper(
        {
          agent: {
            getByReference: vi.fn(async () => agent),
            update: vi.fn(),
            listVersions: vi.fn(async () => ({ entries: [], nextPageToken: "" })),
          },
          scoringrule: {
            getByAgent: vi.fn(async () => {
              throw new StigmerError("not-found", "no scoring rule", Code.NotFound);
            }),
          },
          score: {
            getAgentQualityReport: vi.fn(async () => qualityReport()),
            listFlaggedByAgent: vi.fn(async () => ({ entries: [flaggedScore("s1", "judge", "run_judged", ["task"], VERSION_HASH, "", { sessionId: "ses_1" })],
              nextPageToken: "" })),
          },
          eval: { getByAgent: vi.fn(async () => ({ status: { caseCount: 0 } })) },
          evalrun: { listByAgent: vi.fn(async () => ({ entries: [], nextPageToken: "" })) },
          plugin: { getByReference: vi.fn(async () => undefined) },
          platform: { getServerInfo: vi.fn(async () => ({ singleOrg: false })) },
          identityAccount: { whoAmI: vi.fn(async () => ({ metadata: { id: "ida_me" }, spec: { idpId: "" } })) },
          session: { get: vi.fn(async () => ({ spec: { subject: "Triage the inbox" } })) },
          grant: { checkMyPermission: vi.fn(async (input: { relation: string }) => ({ isAuthorized: input.relation === "can_edit" })) },
        },
        undefined,
        true,
      ),
    });
    fireEvent.click(await screen.findByRole("tab", { name: "Quality" }));
    fireEvent.click(within(await screen.findByRole("navigation", { name: "Quality" })).getByRole("button", { name: /^Needs a look/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Triage the inbox/ }));
    expect(onNavigateToRun).toHaveBeenCalledWith("run_judged");
  });
  it("opens the Versions tab from a version's head in the Overview", async () => {
    const agent = samples.agent({ name: "Support Bot", org: ACME_ID });
    const onTabChange = vi.fn();
    render(<AgentDetailView org="acme" slug="support-bot" activeTab="quality" onTabChange={onTabChange} />, {
      wrapper: orgWrapper(
        {
          agent: {
            getByReference: vi.fn(async () => agent),
            update: vi.fn(),
            listVersions: vi.fn(async () => create(ListAgentVersionsResponseSchema, {})),
          },
          scoringrule: {
            getByAgent: vi.fn(async () => {
              throw new StigmerError("not-found", "no scoring rule", Code.NotFound);
            }),
          },
          score: {
            getAgentQualityReport: vi.fn(async () => qualityReport()),
            listFlaggedByAgent: vi.fn(async () => create(ScoreListSchema, {})),
          },
          eval: { getByAgent: vi.fn(async () => create(EvalSchema, { status: { caseCount: 0 } })) },
          evalrun: { listByAgent: vi.fn(async () => create(EvalRunListSchema, {})) },
          plugin: { getByReference: vi.fn(async () => undefined) },
          platform: { getServerInfo: vi.fn(async () => ({ singleOrg: false })) },
          identityAccount: { whoAmI: vi.fn(async () => create(IdentityAccountSchema, { metadata: { id: "ida_me" } })) },
          grant: { checkMyPermission: vi.fn(async () => create(CheckAuthorizationResultSchema, { isAuthorized: false })) },
        },
        undefined,
        true,
      ),
    });
    // The head names the version alone; its column of squares names it before its counts.
    fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^${VERSION_HASH.slice(0, 8)}[0-9a-f]*$`) }));
    expect(onTabChange).toHaveBeenCalledWith("versions");
  });
});

describe("AgentDetailView's Where it runs → Channels", () => {
  it("is the second tab and lists every channel of the agent, read by the agent's id in its own org", async () => {
    const agent = samples.agent({ name: "Support Bot", org: ACME_ID });
    const chatLink = {
      metadata: { id: "chn_1", org: ACME_ID, slug: "website-chat", name: "Website chat" },
      spec: { enabled: true, type: { case: "web", value: {} } },
    };
    const slack = {
      metadata: { id: "chn_3", org: ACME_ID, slug: "support-slack", name: "Support Slack" },
      spec: { enabled: true, type: { case: "slack", value: {} } },
      status: { installState: 2, typeStatus: { case: undefined } },
    };
    const whatsapp = {
      metadata: { id: "chn_2", org: ACME_ID, slug: "support-whatsapp", name: "Support WhatsApp" },
      spec: { enabled: true, type: { case: "whatsapp", value: {} } },
      status: { installState: 2, typeStatus: { case: undefined } },
    };
    const listByAgent = vi.fn(async () => ({
      entries: [chatLink, slack, whatsapp],
      nextPageToken: "",
    }));
    render(<AgentDetailView org="acme" slug="support-bot" />, {
      wrapper: orgWrapper(
        {
          agent: {
            getByReference: vi.fn(async () => agent),
            update: vi.fn(),
            listBySubagent: vi.fn(async () => ({ entries: [], nextPageToken: "" })),
            listVersions: vi.fn(async () => ({ entries: [], nextPageToken: "" })),
          },
          routine: { listByAgent: vi.fn(async () => ({ entries: [], nextPageToken: "" })) },
          channel: { listByAgent },
          channelapp: { list: vi.fn(async () => ({ entries: [], nextPageToken: "" })) },
          plugin: { getByReference: vi.fn(async () => undefined) },
          platform: { getServerInfo: vi.fn(async () => ({ singleOrg: false })) },
          identityAccount: { whoAmI: vi.fn(async () => ({ metadata: { id: "ida_me" }, spec: { idpId: "" } })) },
          session: { get: vi.fn(async () => ({ spec: { subject: "Triage the inbox" } })) },
          grant: { checkMyPermission: vi.fn(async (input: { relation: string }) => ({ isAuthorized: input.relation === "can_edit" })) },
        },
        undefined,
        true,
      ),
    });
    const tabs = await screen.findAllByRole("tab");
    expect(tabs[1]?.textContent).toMatch(/^Where it runs/);
    expect(screen.queryByRole("tab", { name: "Shares" })).toBeNull();

    fireEvent.click(tabs[1]!);
    fireEvent.click(within(await screen.findByRole("navigation", { name: "Where it runs" })).getByRole("button", { name: /^Channels/ }));
    expect(await within(await screen.findByRole("tabpanel")).findByText("3 channels")).toBeDefined();
    // The tab carries how many places run the agent, from the same list.
    await waitFor(() => expect(screen.getAllByRole("tab")[1]?.textContent).toBe("Where it runs3"));
    expect(
      screen.getAllByRole("group").map((card) => card.getAttribute("aria-label")),
    ).toEqual(["Chat link: Website chat", "Slack: Support Slack", "WhatsApp: Support WhatsApp"]);
    expect(listByAgent).toHaveBeenCalledWith(
      expect.objectContaining({ agentId: agent.metadata!.id, org: ACME_ID }),
    );
  });
});

describe("AgentDetailView's menu", () => {
  it("offers Manage access as its one sharing item, and no Share item", async () => {
    const agent = samples.agent({ name: "Support Bot", org: ACME_ID });
    render(<AgentDetailView org="acme" slug="support-bot" />, {
      wrapper: orgWrapper(
        {
          agent: { getByReference: vi.fn(async () => agent), update: vi.fn() },
          plugin: { getByReference: vi.fn(async () => undefined) },
          platform: { getServerInfo: vi.fn(async () => ({ singleOrg: false })) },
          identityAccount: { whoAmI: vi.fn(async () => ({ metadata: { id: "ida_me" }, spec: { idpId: "" } })) },
          session: { get: vi.fn(async () => ({ spec: { subject: "Triage the inbox" } })) },
          grant: { checkMyPermission: vi.fn(async () => ({ isAuthorized: true })) },
        },
        undefined,
        true,
      ),
    });

    await openMenu(await screen.findByRole("button", { name: "More actions" }));
    expect(screen.getByRole("menuitem", { name: "Manage access" })).toBeDefined();
    expect(screen.queryByRole("menuitem", { name: "Share" })).toBeNull();
  });
});
