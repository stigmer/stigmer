// ConnectSlackDialog: connecting an agent to a Slack workspace. Pins the
// create-then-install flow through the OAuth popup, the serving-app picker
// (platform or the org's own Slack app), the tool-credential section, the
// guided and verbatim refusals, the section opening once a subagent's
// reading says the run uses tools (and staying shut once the person shut it), a reconnect that skips the create step, and
// the cloud notice that preempts the flow on every edition without vendor
// installs (open source and Enterprise). The tag picked under Version is
// the created channel's version. The done-step ticks and the
// connected tick are drawn in the ready colour the theme contract measures as
// text in a dialog, never the badge-fill green.

import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { act, render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import type { ReactNode } from "react";
import { Code, ConnectError } from "@connectrpc/connect";
import { StigmerError, type ChannelInput } from "@stigmer/client";
import { ErrorInfoSchema } from "@stigmer/apis/google/rpc/error_details_pb";
import { StigmerContext } from "@stigmer/react-core";
import { FetchCacheContext } from "@stigmer/react-core/internal";
import { DeploymentModeContext } from "@stigmer/react-core";
import { OAUTH_CALLBACK_MESSAGE_TYPE } from "../../internal/oauthPopup";
import { ConnectSlackDialog } from "../ConnectSlackDialog";

vi.mock("../../feedback/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

// happy-dom does not implement the native dialog show/close methods.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close() {
    this.open = false;
  };
});

afterEach(cleanup);

function fakePopup() {
  const popup = {
    closed: false,
    close() {
      popup.closed = true;
    },
    location: { href: "about:blank" },
  };
  return popup as unknown as Window & { location: { href: string } };
}

interface MockOverrides {
  create?: (input: ChannelInput) => Promise<unknown>;
  initiateInstall?: (input: unknown) => Promise<unknown>;
  completeInstall?: (input: unknown) => Promise<unknown>;
  /** Org channel apps returned by channelapp.list (BYO picker). */
  channelApps?: unknown[];
  /** Org-wide channels returned by channel.list (pre-OAuth advisory). */
  orgChannels?: unknown[];
  /** agent.getVersion: a listed subagent's pinned version. */
  getVersion?: (input: unknown) => Promise<unknown>;
}

/** The agent's versions as the Version field reads them: the current one, and `stable` on an older one. */
const TAGGED_HISTORY = {
  entries: [
    { versionHash: "b".repeat(64), number: 2, isCurrent: true },
    { versionHash: "a".repeat(64), number: 1, tag: "stable" },
  ],
  nextPageToken: "",
};

/** A registered BYO Slack app as channelapp.list returns it. */
function makeChannelApp(slug = "acme-support-app", name = "Acme Support App") {
  return {
    metadata: { id: `chapp_${slug}`, org: "acme", slug, name },
    spec: { providerConfig: { case: "slack", value: {} } },
  };
}

function createMockStigmer(overrides: MockOverrides = {}) {
  return {
    agent: {
      getVersion: overrides.getVersion ?? vi.fn().mockRejectedValue(new Error("no version")),
      listVersions: vi.fn().mockResolvedValue(TAGGED_HISTORY),
    },
    channelapp: {
      list: vi.fn().mockResolvedValue({
        entries: overrides.channelApps ?? [],
        nextPageToken: "",
      }),
    },
    channel: {
      list: vi.fn().mockResolvedValue({
        entries: overrides.orgChannels ?? [],
        nextPageToken: "",
      }),
      create:
        overrides.create ??
        vi.fn().mockResolvedValue({
          metadata: { id: "chn_new", org: "acme", slug: "support-agent-slack" },
        }),
      initiateInstall:
        overrides.initiateInstall ??
        vi.fn().mockResolvedValue({
          authorizationUrl: "https://slack.com/oauth/v2/authorize?x=1",
          state: "state-1",
        }),
      completeInstall:
        overrides.completeInstall ??
        vi.fn().mockResolvedValue({
          metadata: { id: "chn_new" },
          status: {
            installState: 2,
            typeStatus: { case: "slack", value: { teamName: "Acme HQ" } },
          },
        }),
    },
    vault: {
      list: vi.fn().mockResolvedValue({
        entries: [
          {
            metadata: { slug: "github-credentials", name: "GitHub Credentials", org: "acme" },
            spec: { owner: { case: "org", value: "acme" } },
          },
        ],
        nextPageToken: "",
      }),
      getByReference: vi.fn().mockResolvedValue({
        spec: { owner: { case: "org", value: "acme" } },
      }),
    },
  } as never;
}

function Providers({
  client,
  mode = "cloud",
  children,
}: {
  client: unknown;
  mode?: "cloud" | "local" | "enterprise";
  children: ReactNode;
}) {
  return (
    <FetchCacheContext.Provider value={null}>
      <DeploymentModeContext.Provider value={mode}>
        <StigmerContext.Provider value={client as never}>
          {children}
        </StigmerContext.Provider>
      </DeploymentModeContext.Provider>
    </FetchCacheContext.Provider>
  );
}

/** The pinned version a subagent with a GitHub plugin reads as. */
const SUBAGENT_WITH_TOOLS = { specSnapshot: { plugins: [{ org: "acme", slug: "github" }] } };

/** An agent with no tools of its own that hands work to one subagent. */
function makeDelegatingAgent() {
  return {
    metadata: { id: "agt_1", org: "acme", slug: "support-agent", name: "Support Agent" },
    spec: { subagents: [{ org: "acme", id: "agt_sub", version: "a".repeat(64) }] },
  } as never;
}

function makeAgent(overrides: { withTools?: boolean } = {}) {
  return {
    metadata: {
      id: "agt_1",
      org: "acme",
      slug: "support-agent",
      name: "Support Agent",
    },
    spec: overrides.withTools
      ? { plugins: [{ org: "acme", slug: "github" }] }
      : {},
  } as never;
}

function deliverCallback(state: string, code = "auth-code-123") {
  window.dispatchEvent(
    new MessageEvent("message", {
      data: { type: OAUTH_CALLBACK_MESSAGE_TYPE, code, state },
      origin: window.location.origin,
    }),
  );
}

describe("ConnectSlackDialog", () => {
  beforeEach(() => {
    vi.spyOn(window, "open").mockReturnValue(fakePopup());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("prefills a derived channel name and states who pays", () => {
    render(
      <Providers client={createMockStigmer()}>
        <ConnectSlackDialog open onOpenChange={() => {}} agent={makeAgent()} />
      </Providers>,
    );

    expect(screen.getByDisplayValue("Support Agent Slack")).toBeTruthy();
    expect(screen.getByText(/billed to/i)).toBeTruthy();
    expect(screen.getByText(/one agent per Slack app/i)).toBeTruthy();
  });

  it("sets workspace-picker expectations and explains how members reach the bot", () => {
    render(
      <Providers client={createMockStigmer()}>
        <ConnectSlackDialog open onOpenChange={() => {}} agent={makeAgent()} />
      </Providers>,
    );

    // Slack's consent page has a workspace picker
    // in the corner — first-time installers must expect to choose.
    expect(
      screen.getByText(/Slack asks which workspace to add the bot to/i),
    ).toBeTruthy();
    // The reach affordance names the bot members will actually @mention —
    // selection-driven (platform app = "Stigmer"; a BYO app = its own
    // name), so the copy is accurate instead of mechanism-only.
    expect(
      screen.getByText(/typing @ in a channel and picking/i),
    ).toBeTruthy();
    expect(screen.getAllByText("Stigmer").length).toBeGreaterThan(0);
    // The agent still appears as the answering identity.
    expect(screen.getByText(/it answers as/i)).toBeTruthy();
  });

  it("names the selected app's bot in the addressing copy when connecting as a BYO app", async () => {
    render(
      <Providers
        client={createMockStigmer({
          channelApps: [makeChannelApp("acme-support-app", "Acme Support App")],
        })}
      >
        <ConnectSlackDialog open onOpenChange={() => {}} agent={makeAgent()} />
      </Providers>,
    );

    fireEvent.click(
      await screen.findByRole("radio", { name: /acme support app/i }),
    );

    // The @mention target switches from "Stigmer" to the app's name — the
    // bot name its generated manifest declared.
    const explainer = screen.getByText(/opening a direct message with/i);
    expect(explainer.textContent).toContain("Acme Support App");
    expect(explainer.textContent).not.toContain("with Stigmer");
  });

  it("creates the channel, runs the install, and reports the workspace", async () => {
    const create = vi.fn().mockResolvedValue({
      metadata: { id: "chn_new", org: "acme" },
    });
    const onChannelsChanged = vi.fn();
    const client = createMockStigmer({ create });

    render(
      <Providers client={client}>
        <ConnectSlackDialog
          open
          onOpenChange={() => {}}
          agent={makeAgent()}
          onChannelsChanged={onChannelsChanged}
        />
      </Providers>,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: /connect to slack/i }),
    );

    // Create carries the full input derived from the agent.
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Support Agent Slack",
        org: "acme",
        agentRef: { org: "acme", slug: "support-agent" },
        enabled: true,
        slack: {},
      }),
    );

    // Progress is phase-visible while the popup is open.
    expect(
      await screen.findByText(/waiting for your approval/i),
    ).toBeTruthy();
    const doneTick = screen.getByText("Contacting Slack").querySelector("svg");
    expect(doneTick?.getAttribute("class")?.split(" ")).toContain("stg:text-status-ready");

    deliverCallback("state-1");

    const connected = await screen.findByText(/connected to Acme HQ/i);
    expect(connected.querySelector("svg")?.getAttribute("class")?.split(" ")).toContain("stg:text-status-ready");
    // The success state says exactly how to start chatting — DM or @-pick
    // the bot BY NAME (platform app = "Stigmer") — and names the agent
    // that answers.
    expect(
      screen.getByText(/open a direct message with/i),
    ).toBeTruthy();
    expect(screen.getAllByText("Stigmer").length).toBeGreaterThan(0);
    expect(screen.getByText(/answers come from/i)).toBeTruthy();
    expect(screen.getByText("Support Agent")).toBeTruthy();
    // Once for the created row, once for the completed install.
    expect(onChannelsChanged).toHaveBeenCalledTimes(2);
  });

  it("keeps the tool-credentials section collapsed for agents without tools", async () => {
    render(
      <Providers client={createMockStigmer()}>
        <ConnectSlackDialog open onOpenChange={() => {}} agent={makeAgent()} />
      </Providers>,
    );

    const toggle = await screen.findByRole("button", { name: "Tool credentials" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByLabelText("Add vault")).toBeNull();
  });

  it("opens the tool-credentials section once a subagent's reading says the run uses tools", async () => {
    const client = createMockStigmer({ getVersion: vi.fn().mockResolvedValue(SUBAGENT_WITH_TOOLS) });
    render(
      <Providers client={client}>
        <ConnectSlackDialog open onOpenChange={() => {}} agent={makeDelegatingAgent()} />
      </Providers>,
    );

    const toggle = await screen.findByRole("button", { name: "Tool credentials" });
    await waitFor(() => expect(toggle.getAttribute("aria-expanded")).toBe("true"));
    expect(await screen.findByText(/this channel names no vault/i)).toBeTruthy();
  });

  it("keeps the section shut when the person shut it before the subagent's reading landed", async () => {
    let answer: (version: unknown) => void = () => {};
    const getVersion = vi.fn().mockReturnValue(new Promise((resolve) => (answer = resolve)));
    render(
      <Providers client={createMockStigmer({ getVersion })}>
        <ConnectSlackDialog open onOpenChange={() => {}} agent={makeDelegatingAgent()} />
      </Providers>,
    );

    const toggle = await screen.findByRole("button", { name: "Tool credentials" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    fireEvent.click(toggle);
    await waitFor(() => expect(getVersion).toHaveBeenCalled());
    await act(async () => {
      answer(SUBAGENT_WITH_TOOLS);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");

    // The reading did land: opened by hand, the section warns.
    fireEvent.click(toggle);
    expect(await screen.findByText(/this channel names no vault/i)).toBeTruthy();
  });

  it("names vaults at connect time — create carries the chosen vaults", async () => {
    const create = vi.fn().mockResolvedValue({
      metadata: { id: "chn_new", org: "acme" },
    });
    const client = createMockStigmer({ create });

    render(
      <Providers client={client}>
        <ConnectSlackDialog
          open
          onOpenChange={() => {}}
          agent={makeAgent({ withTools: true })}
        />
      </Providers>,
    );

    // Tool-using agent: the section is expanded by default (essential
    // configuration, not an advanced option) and warns while unbound.
    const toggle = await screen.findByRole("button", { name: "Tool credentials" });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(
      await screen.findByText(/this channel names no vault/i),
    ).toBeTruthy();

    const select = await screen.findByLabelText("Add vault");
    fireEvent.change(select, { target: { value: "github-credentials" } });

    fireEvent.click(
      screen.getByRole("button", { name: /connect to slack/i }),
    );

    await waitFor(() =>
      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({
          vaults: [{ org: "acme", slug: "github-credentials" }],
        }),
      ),
    );
  });

  it("with no channel apps, states the platform default and offers the register path", async () => {
    render(
      <Providers client={createMockStigmer()}>
        <ConnectSlackDialog open onOpenChange={() => {}} agent={makeAgent()} />
      </Providers>,
    );

    // The section is always visible — the zero-apps case states the
    // default plainly (no one-option radio group, which would be noise)
    // and makes BYO registration discoverable from the connect flow.
    await screen.findByRole("button", { name: /connect to slack/i });
    expect(screen.getByText("Connect as")).toBeTruthy();
    // The only radio group is the new channel's Version.
    expect(screen.getAllByRole("radiogroup").map((group) => group.getAttribute("aria-label"))).toEqual(["Version"]);
    // No channelAppsHref prop: the affordance degrades to guidance text
    // naming the console location (embedded hosts without the route).
    expect(
      screen.getByText(/register a channel app under settings/i),
    ).toBeTruthy();
    expect(
      screen.queryByRole("link", { name: /register a channel app/i }),
    ).toBeNull();
  });

  it("renders the register affordance as a link when the host provides channelAppsHref", async () => {
    render(
      <Providers client={createMockStigmer()}>
        <ConnectSlackDialog
          open
          onOpenChange={() => {}}
          agent={makeAgent()}
          channelAppsHref="/settings/channel-apps"
        />
      </Providers>,
    );

    const link = await screen.findByRole("link", {
      name: /register a channel app/i,
    });
    expect(link.getAttribute("href")).toBe("/settings/channel-apps");
  });

  it("warns before OAuth when the selected app already serves a workspace", async () => {
    const orgChannels = [
      {
        metadata: { id: "chn_other" },
        spec: { agentRef: { org: "acme", slug: "other-agent" } },
        status: {
          installState: 2, // installed
          typeStatus: {
            case: "slack",
            // Empty channelAppId = the platform app — the same key the
            // DB uniqueness index uses.
            value: { teamName: "Acme HQ", channelAppId: "" },
          },
        },
      },
    ];
    render(
      <Providers
        client={createMockStigmer({
          orgChannels,
          channelApps: [makeChannelApp("acme-support-app", "Acme Support App")],
        })}
      >
        <ConnectSlackDialog open onOpenChange={() => {}} agent={makeAgent()} />
      </Providers>,
    );

    // Platform app is pre-selected and already holds Acme HQ.
    const note = await screen.findByRole("status");
    expect(note.textContent).toContain("Acme HQ");
    expect(note.textContent).toContain("other-agent");
    // Drawn in the at-risk colour the theme contract measures in a dialog.
    expect(note.className).toContain("stg:text-status-degraded");

    // Selecting the BYO app clears the advisory — that app serves nothing.
    fireEvent.click(
      screen.getByRole("radio", { name: /acme support app/i }),
    );
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  });

  it("defaults to the platform app and create carries no appRef", async () => {
    const create = vi.fn().mockResolvedValue({
      metadata: { id: "chn_new", org: "acme" },
    });
    const client = createMockStigmer({
      create,
      channelApps: [makeChannelApp()],
    });

    render(
      <Providers client={client}>
        <ConnectSlackDialog open onOpenChange={() => {}} agent={makeAgent()} />
      </Providers>,
    );

    // Both options render; the platform app is pre-selected.
    const platform = await screen.findByRole("radio", { name: /stigmer app/i });
    expect((platform as HTMLInputElement).checked).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: /connect to slack/i }));

    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ slack: {} }));
  });

  it("creates the channel on the tag picked under Version", async () => {
    const create = vi.fn().mockResolvedValue({ metadata: { id: "chn_new", org: "acme" } });
    render(
      <Providers client={createMockStigmer({ create })}>
        <ConnectSlackDialog open onOpenChange={() => {}} agent={makeAgent()} />
      </Providers>,
    );
    const follow = await screen.findByRole("radio", { name: /Follow a tag/ });
    await waitFor(() => expect((follow as HTMLInputElement).disabled).toBe(false));
    fireEvent.click(follow);
    fireEvent.click(screen.getByRole("button", { name: /connect to slack/i }));
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect((create.mock.calls[0]![0] as ChannelInput).agentRef).toEqual(expect.objectContaining({ version: "stable" }));
  });

  it("connecting as your own app carries its appRef on create", async () => {
    const create = vi.fn().mockResolvedValue({
      metadata: { id: "chn_new", org: "acme" },
    });
    const client = createMockStigmer({
      create,
      channelApps: [makeChannelApp("acme-support-app", "Acme Support App")],
    });

    render(
      <Providers client={client}>
        <ConnectSlackDialog open onOpenChange={() => {}} agent={makeAgent()} />
      </Providers>,
    );

    fireEvent.click(
      await screen.findByRole("radio", { name: /acme support app/i }),
    );
    fireEvent.click(screen.getByRole("button", { name: /connect to slack/i }));

    await waitFor(() =>
      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({
          slack: { appRef: { org: "acme", slug: "acme-support-app" } },
        }),
      ),
    );
  });

  it("offers only Slack-typed channel apps in the picker", async () => {
    const client = createMockStigmer({
      channelApps: [
        makeChannelApp("acme-support-app", "Acme Support App"),
        {
          metadata: { id: "chapp_wa", org: "acme", slug: "acme-whatsapp", name: "Acme WhatsApp" },
          spec: { providerConfig: { case: "whatsapp", value: {} } },
        },
      ],
    });

    render(
      <Providers client={client}>
        <ConnectSlackDialog open onOpenChange={() => {}} agent={makeAgent()} />
      </Providers>,
    );

    expect(
      await screen.findByRole("radio", { name: /acme support app/i }),
    ).toBeTruthy();
    expect(screen.queryByRole("radio", { name: /acme whatsapp/i })).toBeNull();
  });

  it("skips the create step when reconnecting an existing channel", async () => {
    const create = vi.fn();
    const initiateInstall = vi.fn().mockResolvedValue({
      authorizationUrl: "https://slack.com/oauth",
      state: "state-1",
    });
    const client = createMockStigmer({ create, initiateInstall });
    const channel = {
      metadata: { id: "chn_1", org: "acme", slug: "support-slack", name: "Support Slack" },
      spec: { enabled: true },
      status: { installState: 3 },
    } as never;

    render(
      <Providers client={client}>
        <ConnectSlackDialog
          open
          onOpenChange={() => {}}
          agent={makeAgent()}
          channel={channel}
        />
      </Providers>,
    );

    // Reconnect mode: no name field, header says Reconnect.
    expect(screen.queryByDisplayValue(/slack/i)).toBeNull();
    expect(
      await screen.findByRole("heading", { name: "Reconnect to Slack" }),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /reconnect to slack/i }));

    await waitFor(() =>
      expect(initiateInstall).toHaveBeenCalledWith(
        expect.objectContaining({ resourceId: "chn_1" }),
      ),
    );
    expect(create).not.toHaveBeenCalled();
  });

  it("renders a guided refusal for the duplicate-workspace reason, with the register path", async () => {
    // The wire shape: FAILED_PRECONDITION with a google.rpc.ErrorInfo
    // detail (grpc-status-details-bin), wrapped by the SDK into a
    // StigmerError with the ConnectError chained as cause.
    const connectError = new ConnectError(
      "This Slack workspace is already connected to a Stigmer agent through this app.",
      Code.FailedPrecondition,
      undefined,
      [
        {
          desc: ErrorInfoSchema,
          value: {
            domain: "stigmer.ai",
            reason: "SLACK_WORKSPACE_ALREADY_CONNECTED",
            metadata: { team_name: "Acme HQ", channel_app_id: "" },
          },
        },
      ],
    );
    const completeInstall = vi.fn().mockRejectedValue(
      new StigmerError(
        "failed-precondition",
        connectError.rawMessage,
        Code.FailedPrecondition,
        { cause: connectError },
      ),
    );

    render(
      <Providers client={createMockStigmer({ completeInstall })}>
        <ConnectSlackDialog
          open
          onOpenChange={() => {}}
          agent={makeAgent()}
          channelAppsHref="/settings/channel-apps"
        />
      </Providers>,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: /connect to slack/i }),
    );
    // Deliver the OAuth callback only once the flow is listening for it.
    expect(
      await screen.findByText(/waiting for your approval/i),
    ).toBeTruthy();
    deliverCallback("state-1");

    // Guided treatment: names the occupied workspace from the ErrorInfo
    // metadata, explains the rule, and links to registration — instead of
    // the verbatim server string.
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Acme HQ");
    expect(alert.textContent).toContain("one agent per Slack app");
    // The register path is offered inside the refusal itself (the
    // serving-app section carries its own copy of the link).
    const link = alert.querySelector("a");
    expect(link?.getAttribute("href")).toBe("/settings/channel-apps");
    expect(screen.getByRole("button", { name: /try again/i })).toBeTruthy();
  });

  it("renders the server's refusal copy verbatim and offers retry", async () => {
    const initiateInstall = vi
      .fn()
      .mockRejectedValue(
        new StigmerError(
          "failed-precondition",
          "Slack integration is not configured on this deployment.",
          9,
        ),
      );
    const client = createMockStigmer({ initiateInstall });

    render(
      <Providers client={client}>
        <ConnectSlackDialog open onOpenChange={() => {}} agent={makeAgent()} />
      </Providers>,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: /connect to slack/i }),
    );

    expect(
      await screen.findByText(/not configured on this deployment/i),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: /try again/i })).toBeTruthy();
  });

  it("preempts the flow with the cloud notice in local mode", () => {
    render(
      <Providers client={createMockStigmer()} mode="local">
        <ConnectSlackDialog open onOpenChange={() => {}} agent={makeAgent()} />
      </Providers>,
    );

    expect(screen.getByText(/require Stigmer Cloud/i)).toBeTruthy();
    // No connect button at all — the flow is preempted, not just failing.
    expect(screen.queryByRole("button", { name: /connect to slack/i })).toBeNull();
  });

  it("preempts the flow with the cloud notice on enterprise too — vendor installs are Stigmer Cloud's", () => {
    render(
      <Providers client={createMockStigmer()} mode="enterprise">
        <ConnectSlackDialog open onOpenChange={() => {}} agent={makeAgent()} />
      </Providers>,
    );

    expect(screen.getByText(/require Stigmer Cloud/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /connect to slack/i })).toBeNull();
  });

  it("resets flow state when reopened (body remounts per session)", async () => {
    const initiateInstall = vi
      .fn()
      .mockRejectedValue(new StigmerError("unavailable", "slack is down", 14));
    const client = createMockStigmer({ initiateInstall });

    const { rerender } = render(
      <Providers client={client}>
        <ConnectSlackDialog open onOpenChange={() => {}} agent={makeAgent()} />
      </Providers>,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: /connect to slack/i }),
    );
    expect(await screen.findByText(/slack is down/i)).toBeTruthy();

    rerender(
      <Providers client={client}>
        <ConnectSlackDialog open={false} onOpenChange={() => {}} agent={makeAgent()} />
      </Providers>,
    );
    rerender(
      <Providers client={client}>
        <ConnectSlackDialog open onOpenChange={() => {}} agent={makeAgent()} />
      </Providers>,
    );

    expect(screen.queryByText(/slack is down/i)).toBeNull();
  });
});
