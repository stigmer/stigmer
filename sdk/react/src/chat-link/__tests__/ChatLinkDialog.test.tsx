// ChatLinkDialog: create a web channel (name, slug, audience) and edit it
// (serving switch, link, embed, origins, credentials, messages, link reset),
// every edit naming the dialog's fields on the channel as loaded. An agent
// whose only tools are a subagent's warns and opens its credentials once the
// subagent is read, unless the person shut the section first. A link pinned
// to an agent version is judged at that version, not the agent's head. A live link's
// Copy writes the link to the clipboard; Reset drops unsaved message edits.
// Create asks which version the link runs. Off Stigmer Cloud, where nothing
// can let a public link's visitors in (stigmer/stigmer#3071), a link is for
// people signed in, with no Embed tab, and an old public link says so with
// the one act that makes it work. A host that knows no address for the link
// (`null`) gets no link, Copy or embed line, and where to copy it instead,
// with every other setting still working. An organization the person can't
// name is "the organization that owns this link", never its id.

import { describe, it, expect, vi, beforeAll, afterEach } from "vitest";
import { sentRefs, sentUpdate } from "../../internal/__tests__/sent-update";
import { act, render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { Fragment, type ReactNode } from "react";
import { Code } from "@connectrpc/connect";
import { ChannelAudience } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/spec_pb";
import type { Channel } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/api_pb";
import { StigmerError, type ChannelInput } from "@stigmer/client";
import { StigmerContext } from "@stigmer/react-core";
import { FetchCacheContext } from "@stigmer/react-core/internal";
import { DeploymentModeContext } from "@stigmer/react-core";
import { PublicBaseUrlContext } from "../../public-base-url-context";
import { ChatLinkDialog } from "../ChatLinkDialog";
import { ORGS, orgEntry, orgWrapper } from "../../organization/__tests__/org-fixture";
import { toast } from "../../feedback/toast";

// Toasts are visual feedback owned by the feedback module; keep them inert.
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

interface MockOverrides {
  create?: (input: ChannelInput) => Promise<unknown>;
  update?: (resource: Channel, paths: string[]) => Promise<unknown>;
  rotateLink?: (input: unknown) => Promise<unknown>;
  getOrCreateBillingAccount?: (orgId: string) => Promise<unknown>;
  vaults?: unknown[];
  baseUrl?: string;
  /** agent.getVersion: a listed subagent's pinned version. */
  getVersion?: (input: unknown) => Promise<unknown>;
  /** agent.getByReference: the agent at a channel's pinned version. */
  getAgentByReference?: (ref: unknown) => Promise<unknown>;
  /** agent.listVersions: the agent's history, for the Version field. */
  listVersions?: (input: unknown) => Promise<unknown>;
}

const CLOUD_API_BASE_URL = "https://api.stigmer.ai";

/** The web channel an edit's update sent: the id it named, its paths, and the dialog's fields. */
function sentChatLink(update: { mock: { calls: unknown[][] } }) {
  const sent = sentUpdate<Channel>(update);
  const spec = sent.resource.spec;
  const web = spec?.type.case === "web" ? spec.type.value : undefined;
  return {
    id: sent.id,
    paths: sent.paths,
    enabled: spec?.enabled,
    audience: web?.audience,
    allowedOrigins: web?.allowedOrigins,
    messages: web?.messages,
    vaults: sentRefs(spec?.vaults),
  };
}

function createMockStigmer(overrides: MockOverrides = {}) {
  return {
    baseUrl: overrides.baseUrl ?? CLOUD_API_BASE_URL,
    agent: {
      getVersion: overrides.getVersion ?? vi.fn().mockRejectedValue(new Error("no version")),
      getByReference: overrides.getAgentByReference ?? vi.fn().mockRejectedValue(new Error("no such version")),
      listVersions: overrides.listVersions ?? vi.fn().mockResolvedValue({ entries: [], nextPageToken: "" }),
    },
    channel: {
      create: overrides.create ?? vi.fn().mockResolvedValue({}),
      update: overrides.update ?? vi.fn().mockResolvedValue({}),
      rotateLink:
        overrides.rotateLink ?? vi.fn().mockResolvedValue({}),
    },
    vault: {
      list: vi.fn().mockResolvedValue({
        entries: overrides.vaults ?? [],
        nextPageToken: "",
      }),
      // The readiness hook reads each named vault; the picker's list above
      // is the source of the fixtures, so resolve from it.
      getByReference: vi
        .fn()
        .mockImplementation(({ slug }: { org: string; slug: string }) => {
          const env = (overrides.vaults ?? []).find(
            (e) => (e as { metadata?: { slug?: string } }).metadata?.slug === slug,
          );
          return env
            ? Promise.resolve(env)
            : Promise.reject(new Error("not found"));
        }),
    },
    billing: {
      getOrCreateBillingAccount:
        overrides.getOrCreateBillingAccount ??
        vi.fn().mockResolvedValue(null),
    },
  } as never;
}

function Providers({
  client,
  mode = "cloud",
  publicBaseUrl,
  children,
}: {
  client: unknown;
  mode?: "cloud" | "local";
  publicBaseUrl?: string;
  children: ReactNode;
}) {
  return (
    <FetchCacheContext.Provider value={null}>
      <DeploymentModeContext.Provider value={mode}>
        <StigmerContext.Provider value={client as never}>
          <PublicBaseUrlContext.Provider value={publicBaseUrl}>
            {children}
          </PublicBaseUrlContext.Provider>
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

function makeAgent(overrides?: { plugins?: boolean }) {
  return {
    metadata: {
      id: "agt_1",
      org: "acme",
      slug: "support-agent",
      name: "Support Agent",
    },
    spec: {
      plugins: overrides?.plugins
        ? [{ org: "acme", slug: "github" }]
        : [],
    },
  } as never;
}

/** A web channel's spec from the dialog's fields, the web settings in the web arm. */
function webSpec(spec?: {
  enabled?: boolean;
  audience?: ChannelAudience;
  allowedOrigins?: string[];
  messages?: { rateLimited?: string; unavailable?: string; conversationEnded?: string };
  vaults?: { org: string; slug: string }[];
  agentVersion?: string;
}) {
  const { enabled, vaults, agentVersion, ...web } = { audience: ChannelAudience.public, ...spec };
  return {
    agentRef: { org: "acme", slug: "support-agent", ...(agentVersion !== undefined && { version: agentVersion }) },
    ...(enabled !== undefined && { enabled }),
    ...(vaults !== undefined && { vaults }),
    type: { case: "web", value: web },
  };
}

function makeChatLink(
  spec?: {
    enabled?: boolean;
    audience?: ChannelAudience;
    allowedOrigins?: string[];
    messages?: {
      rateLimited?: string;
      unavailable?: string;
      conversationEnded?: string;
    };
    vaults?: { org: string; slug: string }[];
    agentVersion?: string;
  },
  linkToken?: string,
) {
  return {
    metadata: {
      id: "chn_1",
      org: "acme",
      slug: "support-agent",
      name: "Support Agent",
    },
    // A public link unless the case says otherwise: most cases here exercise
    // the public link's own sections. A case about the default passes
    // `audience: undefined`.
    spec: webSpec(spec),
    ...(linkToken !== undefined
      ? { status: { typeStatus: { case: "web", value: { linkToken } } } }
      : {}),
  } as never;
}

function sharedVault(slug: string, name?: string) {
  return {
    metadata: { slug, name: name ?? slug },
    spec: { description: "", owner: { case: "org", value: "acme" } },
  };
}

// A link names the channel by its id alone — never its organization or slug.
const buildChatLinkUrl = (channelId: string) =>
  `https://app.example.com/chat/${channelId}`;

/** Render the dialog open. Pass `channel` for edit mode; omit for create mode. */
function renderOpenDialog(
  client: unknown,
  props?: Partial<Parameters<typeof ChatLinkDialog>[0]> & {
    mode?: "cloud" | "local";
    publicBaseUrl?: string;
    /** The person's organizations; none are loaded unless given. */
    orgs?: typeof ORGS;
  },
) {
  const { mode, publicBaseUrl, orgs, ...dialogProps } = props ?? {};
  const Orgs = orgs === undefined ? Fragment : orgWrapper(client as Record<string, unknown>, orgs, true);
  render(
    <Providers client={client} mode={mode} publicBaseUrl={publicBaseUrl}>
      <Orgs>
        <ChatLinkDialog
          open
          onOpenChange={() => {}}
          agent={makeAgent()}
          buildChatLinkUrl={buildChatLinkUrl}
          {...dialogProps}
        />
      </Orgs>
    </Providers>,
  );
}

describe("ChatLinkDialog", () => {
  it("mounts no body while closed", () => {
    render(
      <Providers client={createMockStigmer()}>
        <ChatLinkDialog
          open={false}
          onOpenChange={() => {}}
          agent={makeAgent()}
          channel={makeChatLink({ enabled: true })}
          buildChatLinkUrl={buildChatLinkUrl}
        />
      </Providers>,
    );

    expect(screen.queryByText("Chat link")).toBeNull();
  });

  it("renders header, toggle, and the chat link link from buildChatLinkUrl", () => {
    renderOpenDialog(createMockStigmer(), {
      channel: makeChatLink({ enabled: true }),
    });

    expect(screen.getByText("Chat link")).toBeTruthy();
    expect(screen.getByText("Support Agent")).toBeTruthy();
    expect(screen.getByRole("switch", { hidden: true }).getAttribute("aria-checked")).toBe("true");
    expect(
      screen.getByText("https://app.example.com/chat/chn_1"),
    ).toBeTruthy();
  });

  it("builds the link from the CHANNEL's id, never its slug or organization", () => {
    // A chat link whose slug differs from the agent's: the hosted URL still
    // names only the chat link's id, so neither name reaches the link.
    const buildChatLinkUrlSpy = vi.fn(buildChatLinkUrl);
    const renamed = {
      ...(makeChatLink({ enabled: true }) as Record<string, unknown>),
      metadata: { id: "chn_9", org: "acme", slug: "help-desk", name: "Help Desk" },
    } as never;
    renderOpenDialog(createMockStigmer(), {
      channel: renamed,
      buildChatLinkUrl: buildChatLinkUrlSpy,
    });

    expect(screen.getByText("https://app.example.com/chat/chn_9")).toBeTruthy();
    expect(buildChatLinkUrlSpy).toHaveBeenCalledWith("chn_9");
    expect(screen.queryByText(/chat\/acme|help-desk/)).toBeNull();
  });

  it("falls back to the relative /chat path when buildChatLinkUrl is omitted", () => {
    renderOpenDialog(createMockStigmer(), {
      channel: makeChatLink({ enabled: true }),
      buildChatLinkUrl: undefined,
    });

    expect(screen.getByText("/chat/chn_1")).toBeTruthy();
  });

  describe("when the host knows no address for the link (buildChatLinkUrl is null)", () => {
    const WORDS =
      "This app doesn't know your server's web console. Open this agent there in a browser to copy its chat link.";

    it("says where to copy the link instead of showing one, and still turns it off", async () => {
      const update = vi.fn().mockResolvedValue(makeChatLink({ enabled: false }));
      renderOpenDialog(createMockStigmer({ update }), {
        channel: makeChatLink({ enabled: true }),
        buildChatLinkUrl: null,
      });

      expect(screen.getByText(WORDS)).toBeTruthy();
      expect(screen.queryByText(/\/chat\/chn_1/)).toBeNull();
      expect(screen.queryByRole("button", { name: "Copy", hidden: true })).toBeNull();
      expect(screen.queryByRole("link", { name: "Open", hidden: true })).toBeNull();

      fireEvent.click(screen.getByRole("switch", { hidden: true }));
      await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    });

    it("gives no embed line of either kind, and keeps the allowed origins editable", () => {
      renderOpenDialog(createMockStigmer(), {
        channel: makeChatLink({ enabled: true }),
        buildChatLinkUrl: null,
      });
      fireEvent.click(screen.getByRole("tab", { name: /Embed/, hidden: true }));

      expect(screen.getByText(WORDS)).toBeTruthy();
      expect(screen.queryByText("Embed on your site")).toBeNull();
      expect(screen.queryByRole("button", { name: "No-JavaScript alternative", hidden: true })).toBeNull();
      expect(screen.getByRole("textbox", { hidden: true })).toBeTruthy();
    });
  });

  describe("create mode (no channel prop)", () => {
    it("renders the create step with identity prefilled from the agent", () => {
      renderOpenDialog(createMockStigmer());

      expect(
        screen.getByRole("heading", { name: "Create a chat link", hidden: true }),
      ).toBeTruthy();
      expect(
        (screen.getByLabelText("Name", { selector: "input" }) as HTMLInputElement).value,
      ).toBe("Support Agent");
      expect(
        (screen.getByLabelText("Slug", { selector: "input" }) as HTMLInputElement).value,
      ).toBe("support-agent");
      // No channel exists yet — no switch, no link, and the footer offers
      // Cancel rather than Done.
      expect(screen.queryByRole("switch", { hidden: true })).toBeNull();
      expect(screen.getByText("Cancel")).toBeTruthy();
      // The slug names the chat link, not its link: the link names the chat link's
      // id, which exists only once the chat link does, so none is previewed.
      expect(
        screen.getByText(
          "Names this chat link in the CLI and API. The link itself is made when you create it.",
        ),
      ).toBeTruthy();
      expect(screen.queryByText(/\/chat\//)).toBeNull();
    });

    it("auto-derives the slug from the name until the slug is edited", () => {
      renderOpenDialog(createMockStigmer());

      const name = screen.getByLabelText("Name", { selector: "input" });
      const slug = screen.getByLabelText("Slug", { selector: "input" }) as HTMLInputElement;

      fireEvent.change(name, { target: { value: "Docs Site Widget" } });
      expect(slug.value).toBe("docs-site-widget");

      fireEvent.change(slug, { target: { value: "docs-widget" } });
      fireEvent.change(name, { target: { value: "Renamed Again" } });
      // Touched slug stays put.
      expect(slug.value).toBe("docs-widget");
    });

    it("creates the chat link live with the chosen identity, then becomes its editor", async () => {
      const create = vi.fn().mockResolvedValue(makeChatLink({ enabled: true }));
      renderOpenDialog(createMockStigmer({ create }));

      fireEvent.click(screen.getByRole("button", { name: "Create chat link", hidden: true }));

      await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
      const input = create.mock.calls[0][0] as ChannelInput;
      expect(input.org).toBe("acme");
      expect(input.slug).toBe("support-agent");
      expect(input.name).toBe("Support Agent");
      expect(input.agentRef).toEqual({ org: "acme", slug: "support-agent" });
      // One intent-click yields a live link: created enabled, for the
      // organization's members unless the owner chose otherwise.
      expect(input.enabled).toBe(true);
      expect(input.web?.audience).toBe(ChannelAudience.org);

      // The dialog transitions to the editor on the created chat link.
      await waitFor(() =>
        expect(
          screen.getByText("https://app.example.com/chat/chn_1"),
        ).toBeTruthy(),
      );
      expect(screen.getByText("Done")).toBeTruthy();
    });

    it("asks who can chat, with organization members preselected, and creates a public link only when chosen", async () => {
      const create = vi.fn().mockResolvedValue(makeChatLink({ enabled: true }));
      renderOpenDialog(createMockStigmer({ create }));

      const org = screen.getByRole("radio", { name: "Organization members", hidden: true });
      expect(org.getAttribute("aria-checked")).toBe("true");
      fireEvent.click(screen.getByRole("radio", { name: "Anyone with the link", hidden: true }));
      fireEvent.click(screen.getByRole("button", { name: "Create chat link", hidden: true }));

      await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
      const input = create.mock.calls[0][0] as ChannelInput;
      expect(input.web?.audience).toBe(ChannelAudience.public);
    });

    it("pins an (org, slug) collision to the slug field with a pick-another-slug remedy", async () => {
      const create = vi
        .fn()
        .mockRejectedValue(
          new StigmerError("already-exists", "duplicate slug", Code.AlreadyExists),
        );
      renderOpenDialog(createMockStigmer({ create }));

      fireEvent.click(screen.getByRole("button", { name: "Create chat link", hidden: true }));

      expect(
        await screen.findByText(/pick a different slug/i),
      ).toBeTruthy();
      // Still on the create step — nothing was created.
      expect(screen.queryByRole("switch", { hidden: true })).toBeNull();

      // Editing the slug clears the collision so the user can retry.
      fireEvent.change(screen.getByLabelText("Slug", { selector: "input" }), {
        target: { value: "support-agent-2" },
      });
      expect(screen.queryByText(/pick a different slug/i)).toBeNull();
    });

    it("surfaces other server refusals verbatim (e.g. a permission the caller lacks)", async () => {
      const create = vi
        .fn()
        .mockRejectedValue(
          new StigmerError(
            "permission-denied",
            "creating a channel needs can_create_channel on organization acme",
            Code.PermissionDenied,
          ),
        );
      renderOpenDialog(createMockStigmer({ create }));

      fireEvent.click(screen.getByRole("button", { name: "Create chat link", hidden: true }));

      expect(
        await screen.findByText(/needs can_create_channel/i),
      ).toBeTruthy();
    });

    it("creates the chat link in the agent's own organization and names it as the paying org", async () => {
      const create = vi.fn().mockResolvedValue({
        metadata: {
          id: "chn_new",
          org: "acme",
          slug: "support-agent",
          name: "Support Agent",
        },
        spec: {
          agentRef: { org: "acme", slug: "support-agent" },
          enabled: true,
        },
      });
      renderOpenDialog(createMockStigmer({ create }));

      // The create copy names the org whose own provider keys serve the channel.
      expect(screen.getByText(/own provider keys/)).toBeTruthy();

      fireEvent.click(screen.getByRole("button", { name: "Create chat link", hidden: true }));

      await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
      const input = create.mock.calls[0][0] as ChannelInput;
      expect(input.org).toBe("acme");
      expect(input.agentRef).toEqual({ org: "acme", slug: "support-agent" });

      // The editor shows the created chat link's link, by the id the server
      // minted, and offers the audience choice.
      await waitFor(() =>
        expect(
          screen.getByText("https://app.example.com/chat/chn_new"),
        ).toBeTruthy(),
      );
      expect(screen.getByRole("radiogroup", { hidden: true })).toBeTruthy();
    });
  });

  describe("paused chat link (enabled: false)", () => {
    it("renders the off state with disabled copy affordances", () => {
      renderOpenDialog(createMockStigmer(), {
        channel: makeChatLink({ enabled: false }),
      });

      expect(
        screen.getByRole("switch", { hidden: true }).getAttribute("aria-checked"),
      ).toBe("false");
      const copy = screen.getByRole("button", {
        name: "Copy",
        hidden: true,
      }) as HTMLButtonElement;
      expect(copy.disabled).toBe(true);
      expect(
        screen.getByText(/this chat link is paused, so this link doesn't work yet/i),
      ).toBeTruthy();
    });

    it("shows the reason on the Embed tab too", () => {
      renderOpenDialog(createMockStigmer(), {
        channel: makeChatLink({ enabled: false }),
      });

      fireEvent.click(screen.getByRole("tab", { name: /Embed/, hidden: true }));
      expect(
        screen.getByText(/this chat link is paused, so this embed doesn't work yet/i),
      ).toBeTruthy();
    });

    it("drops the hint and enables copy once the link is on", () => {
      renderOpenDialog(createMockStigmer(), {
        channel: makeChatLink({ enabled: true }),
      });

      const copy = screen.getByRole("button", {
        name: "Copy",
        hidden: true,
      }) as HTMLButtonElement;
      expect(copy.disabled).toBe(false);
      expect(screen.queryByText(/this chat link is paused/i)).toBeNull();
    });
  });

  it("copies a live link to the clipboard and says so", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    renderOpenDialog(createMockStigmer(), {
      channel: makeChatLink({ enabled: true }),
    });

    fireEvent.click(screen.getByRole("button", { name: "Copy", hidden: true }));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith("https://app.example.com/chat/chn_1"),
    );
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Link copied"));
  });

  it("shows the indexability warning", () => {
    renderOpenDialog(createMockStigmer(), {
      channel: makeChatLink({ enabled: true }),
    });

    // Drawn in the at-risk colour the theme contract measures in a dialog.
    expect(
      screen.getByText(/forwarded and indexed by search engines/).className,
    ).toContain("stg:text-status-degraded");
  });

  describe("the version a new link runs", () => {
    it("creates the link on the tag picked", async () => {
      const create = vi.fn().mockResolvedValue(makeChatLink({ enabled: true }));
      const listVersions = vi.fn().mockResolvedValue({
        entries: [
          { versionHash: "b".repeat(64), number: 2, isCurrent: true },
          { versionHash: "a".repeat(64), number: 1, tag: "stable" },
        ],
        nextPageToken: "",
      });
      renderOpenDialog(createMockStigmer({ create, listVersions }));
      fireEvent.click(await screen.findByRole("radio", { name: /Follow a tag/, hidden: true }));
      fireEvent.click(screen.getByRole("button", { name: "Create chat link", hidden: true }));
      await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
      expect((create.mock.calls[0][0] as ChannelInput).agentRef).toEqual(expect.objectContaining({ slug: "support-agent", version: "stable" }));
    });

    it("follows the current version unless another is picked", async () => {
      const create = vi.fn().mockResolvedValue(makeChatLink({ enabled: true }));
      renderOpenDialog(createMockStigmer({ create }));
      fireEvent.click(screen.getByRole("button", { name: "Create chat link", hidden: true }));
      await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
      expect((create.mock.calls[0][0] as ChannelInput).agentRef?.version ?? "").toBe("");
    });
  });

  describe("off Stigmer Cloud (stigmer/stigmer#3071)", () => {
    it("makes a link for people signed in, offering neither a public audience nor an embed line", async () => {
      const create = vi.fn().mockResolvedValue(makeChatLink({ enabled: true, audience: ChannelAudience.org }));
      renderOpenDialog(createMockStigmer({ create }), { mode: "local" });
      expect(screen.queryByRole("radio", { name: "Anyone with the link", hidden: true })).toBeNull();
      expect(screen.getByText("People signed in to this server")).toBeTruthy();
      expect(screen.getByText("A link anyone can open, and the embed line built on one, need Stigmer Cloud.")).toBeTruthy();
      expect(screen.queryByText(/embed origins/)).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Create chat link", hidden: true }));
      await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
      expect((create.mock.calls[0][0] as ChannelInput).web?.audience).toBe(ChannelAudience.org);
    });

    it("offers no Embed tab on a members' link", () => {
      renderOpenDialog(createMockStigmer(), { mode: "local", channel: makeChatLink({ enabled: true, audience: ChannelAudience.org }) });
      expect(screen.queryByRole("tab", { name: "Embed", hidden: true })).toBeNull();
      expect(screen.getByRole("tab", { name: "Developer", hidden: true })).toBeTruthy();
    });

    it("says an old public link can't let its visitors in, and makes it for people signed in", async () => {
      const update = vi.fn().mockResolvedValue({});
      renderOpenDialog(createMockStigmer({ update }), { mode: "local", channel: makeChatLink({ enabled: true }) });
      expect(screen.getByText("This server can't let this link's visitors in.")).toBeTruthy();
      expect(screen.queryByRole("tab", { name: "Embed", hidden: true })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Make it for people signed in to this server", hidden: true }));
      await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
      expect(sentChatLink(update).audience).toBe(ChannelAudience.org);
    });
  });

  describe("Audience", () => {
    it("reads an omitted audience as organization members, never public", () => {
      renderOpenDialog(createMockStigmer(), {
        channel: makeChatLink({ enabled: true, audience: undefined }),
      });

      expect(
        screen
          .getByRole("radio", { name: "Organization members", hidden: true })
          .getAttribute("aria-checked"),
      ).toBe("true");
      expect(
        screen
          .getByRole("radio", { name: "Anyone with the link", hidden: true })
          .getAttribute("aria-checked"),
      ).toBe("false");
      expect(screen.getByText("Member chat link")).toBeTruthy();
    });

    it("switching to Organization members saves the dialog's fields on the chat link's id", async () => {
      const update = vi.fn().mockResolvedValue({});
      renderOpenDialog(createMockStigmer({ update }), {
        channel: makeChatLink({
          enabled: true,
          allowedOrigins: ["https://example.com"],
          messages: { rateLimited: "Easy there." },
        }),
      });

      const publicOption = screen.getByRole("radio", {
        name: "Anyone with the link",
        hidden: true,
      });
      expect(publicOption.getAttribute("aria-checked")).toBe("true");

      fireEvent.click(
        screen.getByRole("radio", { name: "Organization members", hidden: true }),
      );

      await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
      const input = sentChatLink(update);
      expect(input.audience).toBe(ChannelAudience.org);
      // The dialog's fields travel with the switch, from the edit state.
      expect(input.enabled).toBe(true);
      expect(input.allowedOrigins).toEqual(["https://example.com"]);
      expect(input.messages?.rateLimited).toBe("Easy there.");
      // The edit addresses the existing chat link by its id — never a new row.
      expect(input.id).toBe("chn_1");
    });

    it("switching to Organization members drops the chat link's vaults (public-audience only)", async () => {
      const update = vi.fn().mockResolvedValue({});
      renderOpenDialog(
        createMockStigmer({
          update,
          vaults: [sharedVault("github-creds")],
        }),
        {
          channel: makeChatLink({
            enabled: true,
            vaults: [{ org: "acme", slug: "github-creds" }],
          }),
        },
      );

      fireEvent.click(
        screen.getByRole("radio", { name: "Organization members", hidden: true }),
      );

      // The proto CEL rule rejects vaults on org-audience
      // chat links — carrying them would fail the whole apply.
      await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
      const input = sentChatLink(update);
      expect(input.audience).toBe(ChannelAudience.org);
      expect(input.vaults).toEqual([]);
    });

    it("renders org-audience copy: member link, revocation note, no indexability warning", () => {
      renderOpenDialog(createMockStigmer(), {
        channel: makeChatLink({ enabled: true, audience: ChannelAudience.org }),
      });

      expect(screen.getByText("Organization members can chat")).toBeTruthy();
      expect(screen.getByText("Member chat link")).toBeTruthy();
      expect(
        screen.getByText(/access is checked on every message/i),
      ).toBeTruthy();
      expect(
        screen.queryByText(/forwarded and indexed by search engines/),
      ).toBeNull();
    });

    it("replaces the Embed tab with a public-only explanation for the org audience", () => {
      renderOpenDialog(createMockStigmer(), {
        channel: makeChatLink({ enabled: true, audience: ChannelAudience.org }),
      });

      fireEvent.click(screen.getByRole("tab", { name: /Embed/, hidden: true }));
      expect(
        screen.getByText(/Embedding isn't available while only organization members can/),
      ).toBeTruthy();
      expect(screen.queryByText(/<stigmer-agent/)).toBeNull();
    });
  });

  describe("edit mode identity", () => {
    it("names the agent in the header, offers the audience choice, and builds the link from the chat link's own id", () => {
      renderOpenDialog(createMockStigmer(), {
        channel: makeChatLink({ enabled: true }),
      });

      expect(screen.getByText("Support Agent")).toBeTruthy();
      expect(screen.getByRole("radiogroup", { hidden: true })).toBeTruthy();
      expect(
        screen.getByText("https://app.example.com/chat/chn_1"),
      ).toBeTruthy();
    });

    it("edits a chat link that lives in another organization than its agent's by its own identity", () => {
      // An edit addresses the row that exists rather than re-home it under
      // the agent's org: its link names that row's own id.
      const otherOrgChannel = {
        metadata: {
          id: "chn_ext",
          org: "consumer-org",
          slug: "support-agent",
          name: "Support Agent",
        },
        spec: {
          agentRef: { org: "acme", slug: "support-agent" },
          enabled: true,
        },
      } as never;
      renderOpenDialog(createMockStigmer(), { channel: otherOrgChannel });

      expect(
        screen.getByText("https://app.example.com/chat/chn_ext"),
      ).toBeTruthy();
    });
  });

  it("enabling saves the dialog's fields and notifies the host", async () => {
    const update = vi.fn().mockResolvedValue({});
    const onChannelsChanged = vi.fn();
    renderOpenDialog(createMockStigmer({ update }), {
      onChannelsChanged,
      channel: makeChatLink({
        enabled: false,
        allowedOrigins: ["https://example.com"],
        messages: { rateLimited: "Easy there." },
      }),
    });

    fireEvent.click(screen.getByRole("switch", { hidden: true }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    const input = sentChatLink(update);
    expect(input.enabled).toBe(true);
    // The dialog's fields travel with the toggle, from the edit state.
    expect(input.allowedOrigins).toEqual(["https://example.com"]);
    expect(input.messages?.rateLimited).toBe("Easy there.");
    await waitFor(() => expect(onChannelsChanged).toHaveBeenCalled());
  });

  it("adopts the server's returned chat link state after a commit", async () => {
    // Server echoes the apply but with a normalized origin list.
    const update = vi.fn().mockResolvedValue(
      makeChatLink({
        enabled: true,
        allowedOrigins: ["https://normalized.example.com"],
      }),
    );
    renderOpenDialog(createMockStigmer({ update }), {
      channel: makeChatLink({ enabled: false }),
    });

    fireEvent.click(screen.getByRole("switch", { hidden: true }));
    await waitFor(() =>
      expect(screen.getByRole("switch", { hidden: true }).getAttribute("aria-checked")).toBe(
        "true",
      ),
    );

    fireEvent.click(screen.getByRole("tab", { name: /Embed/, hidden: true }));
    expect(screen.getByText("https://normalized.example.com")).toBeTruthy();
  });

  describe("Tool credentials", () => {
    it("names the vaults that cannot serve the chat link's runs", async () => {
      renderOpenDialog(createMockStigmer(), {
        agent: makeAgent({ plugins: true }),
        channel: makeChatLink({
          enabled: true,
          vaults: [
            { org: "acme", slug: "gone-one" },
            { org: "acme", slug: "gone-two" },
          ],
        }),
      });
      expect(await screen.findByText("acme/gone-one, acme/gone-two")).toBeTruthy();
      const note = screen.getByText(/not a shared vault you can read/i);
      expect(note.textContent).toMatch(/vaults/);
      expect(note.className).toContain("stg:text-status-degraded");
    });

    it("warns needs-credentials for a tool-using chat link naming no vault", () => {
      renderOpenDialog(createMockStigmer(), {
        agent: makeAgent({ plugins: true }),
        channel: makeChatLink({ enabled: true }),
      });

      expect(
        screen.getByText(/this\s+chat\s+link names no vault/i).className,
      ).toContain("stg:text-status-degraded");
    });

    it("names a shared vault by saving the appended refs", async () => {
      const update = vi.fn().mockResolvedValue({});
      renderOpenDialog(
        createMockStigmer({
          update,
          vaults: [sharedVault("github-creds", "GitHub Creds")],
        }),
        {
          agent: makeAgent({ plugins: true }),
          channel: makeChatLink({ enabled: true }),
        },
      );

      // The section is expanded by default for tool-using agents.
      const picker = await screen.findByLabelText("Add vault", {
        // The select is visually present inside the collapsible.
        selector: "select",
      });
      fireEvent.change(picker, { target: { value: "github-creds" } });

      await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
      const input = sentChatLink(update);
      expect(input.vaults).toEqual([
        { org: "acme", slug: "github-creds" },
      ]);
      // The rest of the dialog's fields travel unchanged.
      expect(input.enabled).toBe(true);
    });

    it("never offers the viewer's own My vault in the picker", async () => {
      const myVault = {
        metadata: { slug: "my-vault-ana", name: "My vault" },
        spec: { description: "", owner: { case: "person", value: "ida_ana" } },
      };
      renderOpenDialog(
        createMockStigmer({
          vaults: [sharedVault("github-creds", "GitHub Creds"), myVault],
        }),
        {
          agent: makeAgent({ plugins: true }),
          channel: makeChatLink({ enabled: true }),
        },
      );

      await screen.findByLabelText("Add vault", { selector: "select" });
      // A guest's runs have no person, and the server refuses a My vault on
      // a chat link, so the picker never offers it.
      expect(screen.getByText("GitHub Creds")).toBeTruthy();
      expect(screen.queryByText("My vault")).toBeNull();
    });

    it("warns and opens the section once a subagent's reading says the run uses tools", async () => {
      renderOpenDialog(createMockStigmer({ getVersion: vi.fn().mockResolvedValue(SUBAGENT_WITH_TOOLS) }), {
        agent: makeDelegatingAgent(),
        channel: makeChatLink({ enabled: true }),
      });

      const toggle = screen.getByRole("button", { name: "Tool credentials", hidden: true });
      await waitFor(() => expect(toggle.getAttribute("aria-expanded")).toBe("true"));
      expect(screen.getByText(/this\s+chat\s+link names no vault/i)).toBeTruthy();
    });

    it("keeps the section shut when the person shut it before the subagent's reading landed", async () => {
      let answer: (version: unknown) => void = () => {};
      const getVersion = vi.fn().mockReturnValue(new Promise((resolve) => (answer = resolve)));
      renderOpenDialog(createMockStigmer({ getVersion }), {
        agent: makeDelegatingAgent(),
        channel: makeChatLink({ enabled: true }),
      });

      const toggle = screen.getByRole("button", { name: "Tool credentials", hidden: true });
      expect(toggle.getAttribute("aria-expanded")).toBe("false");
      expect(screen.queryByText(/this\s+chat\s+link names no vault/i)).toBeNull();
      fireEvent.click(toggle);
      fireEvent.click(toggle);
      await act(async () => {
        answer(SUBAGENT_WITH_TOOLS);
        await new Promise((resolve) => setTimeout(resolve, 0));
      });

      expect(screen.getByText(/this\s+chat\s+link names no vault/i)).toBeTruthy();
      expect(toggle.getAttribute("aria-expanded")).toBe("false");
    });

    it("judges the version the link runs: a pinned version with tools warns and opens the section, though the agent has none today", async () => {
      const getAgentByReference = vi.fn().mockImplementation(({ version }: { version?: string }) =>
        version === "stable"
          ? Promise.resolve({ metadata: { id: "agt_1", org: "acme", slug: "support-agent" }, spec: { plugins: [{ org: "acme", slug: "github" }] } })
          : Promise.reject(new Error("no such version")),
      );
      renderOpenDialog(createMockStigmer({ getAgentByReference }), {
        agent: makeAgent({ plugins: false }),
        channel: makeChatLink({ enabled: true, agentVersion: "stable" }),
      });

      const toggle = screen.getByRole("button", { name: "Tool credentials", hidden: true });
      await waitFor(() => expect(toggle.getAttribute("aria-expanded")).toBe("true"));
      expect(screen.getByText(/this\s+chat\s+link names no vault/i)).toBeTruthy();
    });

    it("hides the section entirely for org-audience chat links", () => {
      renderOpenDialog(createMockStigmer(), {
        agent: makeAgent({ plugins: true }),
        channel: makeChatLink({ enabled: true, audience: ChannelAudience.org }),
      });

      expect(screen.queryByText("Tool credentials")).toBeNull();
    });
  });

  describe("Embed tab", () => {
    it("shows the one-line script snippet: loader from the app origin + <stigmer-agent> naming the chat link", () => {
      renderOpenDialog(createMockStigmer(), {
        channel: makeChatLink({ enabled: true }),
      });

      fireEvent.click(screen.getByRole("tab", { name: /Embed/, hidden: true }));
      // The loader must be served from the SAME origin as the chat link URL —
      // embed.js derives the chat-page origin from its own script URL.
      expect(
        screen.getByText(
          /<script src="https:\/\/app\.example\.com\/embed\.js" async><\/script>/,
        ),
      ).toBeTruthy();
      expect(
        screen.getByText(
          /<stigmer-agent channel="chn_1"><\/stigmer-agent>/,
        ),
      ).toBeTruthy();
    });

    it("keeps the iframe snippet available as the collapsed no-JavaScript alternative", () => {
      renderOpenDialog(createMockStigmer(), {
        channel: makeChatLink({ enabled: true }),
      });

      fireEvent.click(screen.getByRole("tab", { name: /Embed/, hidden: true }));
      // Collapsed by default — the script snippet is the primary path.
      expect(screen.queryByText(/<iframe/)).toBeNull();

      fireEvent.click(
        screen.getByRole("button", {
          name: /No-JavaScript alternative/,
          hidden: true,
        }),
      );
      expect(
        screen.getByText(
          /src="https:\/\/app\.example\.com\/chat\/chn_1"/,
        ),
      ).toBeTruthy();
    });

    it("rejects an invalid origin without calling the RPC", async () => {
      const update = vi.fn();
      renderOpenDialog(createMockStigmer({ update }), {
        channel: makeChatLink({ enabled: true }),
      });

      fireEvent.click(screen.getByRole("tab", { name: /Embed/, hidden: true }));
      const input = screen.getByLabelText("Add allowed origin");
      fireEvent.change(input, {
        target: { value: "https://example.com/path" },
      });
      fireEvent.click(screen.getByText("Add"));

      expect(await screen.findByRole("alert", { hidden: true })).toBeTruthy();
      expect(update).not.toHaveBeenCalled();
    });

    it("adds a valid origin by saving the appended list", async () => {
      const update = vi.fn().mockResolvedValue({});
      renderOpenDialog(createMockStigmer({ update }), {
        channel: makeChatLink({
          enabled: true,
          allowedOrigins: ["https://existing.example.com"],
        }),
      });

      fireEvent.click(screen.getByRole("tab", { name: /Embed/, hidden: true }));
      fireEvent.change(screen.getByLabelText("Add allowed origin"), {
        target: { value: "https://new.example.com" },
      });
      fireEvent.click(screen.getByText("Add"));

      await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
      const input = sentChatLink(update);
      expect(input.allowedOrigins).toEqual([
        "https://existing.example.com",
        "https://new.example.com",
      ]);
      // Enabled state rides along untouched.
      expect(input.enabled).toBe(true);
    });

    it("rejects a duplicate origin", async () => {
      const update = vi.fn();
      renderOpenDialog(createMockStigmer({ update }), {
        channel: makeChatLink({
          enabled: true,
          allowedOrigins: ["https://example.com"],
        }),
      });

      fireEvent.click(screen.getByRole("tab", { name: /Embed/, hidden: true }));
      fireEvent.change(screen.getByLabelText("Add allowed origin"), {
        target: { value: "https://example.com" },
      });
      fireEvent.click(screen.getByText("Add"));

      expect(await screen.findByRole("alert", { hidden: true })).toBeTruthy();
      expect(update).not.toHaveBeenCalled();
    });

    it("removes an origin by saving the filtered list", async () => {
      const update = vi.fn().mockResolvedValue({});
      renderOpenDialog(createMockStigmer({ update }), {
        channel: makeChatLink({
          enabled: true,
          allowedOrigins: ["https://a.example.com", "https://b.example.com"],
        }),
      });

      fireEvent.click(screen.getByRole("tab", { name: /Embed/, hidden: true }));
      fireEvent.click(screen.getByLabelText("Remove https://a.example.com"));

      await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
      const input = sentChatLink(update);
      expect(input.allowedOrigins).toEqual(["https://b.example.com"]);
    });
  });

  describe("visitor messages", () => {
    it("saves edited messages with the dialog's other fields", async () => {
      const update = vi.fn().mockResolvedValue({});
      renderOpenDialog(createMockStigmer({ update }), {
        channel: makeChatLink({
          enabled: true,
          allowedOrigins: ["https://example.com"],
        }),
      });

      fireEvent.click(screen.getByText("Customize visitor messages"));
      fireEvent.change(screen.getByLabelText(/Rate limited/), {
        target: { value: "Please slow down." },
      });
      fireEvent.click(screen.getByText("Save messages"));

      await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
      const input = sentChatLink(update);
      expect(input.messages?.rateLimited).toBe("Please slow down.");
      expect(input.enabled).toBe(true);
      expect(input.allowedOrigins).toEqual(["https://example.com"]);
    });

    it("Reset puts back the saved messages and saves nothing", () => {
      const update = vi.fn().mockResolvedValue({});
      renderOpenDialog(createMockStigmer({ update }), {
        channel: makeChatLink({
          enabled: true,
          messages: { rateLimited: "Too many messages." },
        }),
      });

      fireEvent.click(screen.getByText("Customize visitor messages"));
      const field = screen.getByLabelText(/Rate limited/) as HTMLTextAreaElement;
      fireEvent.change(field, { target: { value: "Please slow down." } });
      fireEvent.click(screen.getByRole("button", { name: "Reset", hidden: true }));

      expect((screen.getByLabelText(/Rate limited/) as HTMLTextAreaElement).value).toBe(
        "Too many messages.",
      );
      expect(screen.queryByText("Save messages")).toBeNull();
      expect(update).not.toHaveBeenCalled();
    });

    it("caps each message at 300 characters", () => {
      renderOpenDialog(createMockStigmer(), {
        channel: makeChatLink({ enabled: true }),
      });

      fireEvent.click(screen.getByText("Customize visitor messages"));
      const field = screen.getByLabelText(/Rate limited/) as HTMLTextAreaElement;
      fireEvent.change(field, { target: { value: "x".repeat(400) } });
      expect(field.value.length).toBe(300);
    });
  });

  describe("who pays", () => {
    it.each(["cloud", "local"] as const)(
      "names the organization whose own provider keys serve the chat, with no billing read (%s)",
      async (mode) => {
        const getOrCreateBillingAccount = vi.fn();
        renderOpenDialog(createMockStigmer({ getOrCreateBillingAccount }), {
          mode,
          channel: makeChatLink({ enabled: true }),
          orgs: [orgEntry("acme", "acme")],
        });

        expect((await screen.findByText(/Visitors chat on/)).textContent).toBe("Visitors chat on acme's own provider keys.");
        expect(getOrCreateBillingAccount).not.toHaveBeenCalled();
      },
    );

    it("names no organization the person has no tie to, in the payer's line and the members' line", async () => {
      renderOpenDialog(createMockStigmer(), {
        channel: makeChatLink({ enabled: true, audience: ChannelAudience.org }),
        orgs: ORGS,
      });

      expect((await screen.findByText(/^Members chat on/)).textContent).toBe(
        "Members chat on the provider keys of the organization that owns this link.",
      );
      expect(screen.getByText(/^Only signed-in members of/).textContent).toContain(
        "Only signed-in members of the organization that owns this link can chat.",
      );
    });
  });

  // stigmer/stigmer#2899: a snippet longer than the dialog scrolls, so a
  // keyboard user must reach it to scroll it: each block is a named region
  // in the tab order, with the kit's focus ring.
  describe("snippet blocks take the keyboard", () => {
    function expectScrollRegion(name: string) {
      const region = screen.getByRole("region", { name, hidden: true });
      expect(region.tabIndex).toBe(0);
      expect(region.className).toContain("stg:focus-visible:ring-2");
    }

    it("names the embed, iframe and SDK snippets as focusable regions", () => {
      renderOpenDialog(createMockStigmer(), {
        channel: makeChatLink({ enabled: true }),
      });

      fireEvent.click(screen.getByRole("tab", { name: /Embed/, hidden: true }));
      expectScrollRegion("Embed on your site");
      fireEvent.click(
        screen.getByRole("button", { name: /No-JavaScript alternative/, hidden: true }),
      );
      expectScrollRegion("Iframe embed");

      fireEvent.click(screen.getByRole("tab", { name: /Developer/, hidden: true }));
      expectScrollRegion("SDK integration");
    });
  });

  describe("Developer tab", () => {
    it("shows the user-token snippet and docs link", () => {
      renderOpenDialog(createMockStigmer(), {
        channel: makeChatLink({ enabled: true }),
      });

      fireEvent.click(screen.getByRole("tab", { name: /Developer/, hidden: true }));
      expect(screen.getByText(/mintUserToken/)).toBeTruthy();
      const link = screen.getByText(/guide to signing your users in/);
      expect(link.getAttribute("href")).toContain("product-users");
    });

    function openDeveloperSnippet(baseUrl?: string): string {
      renderOpenDialog(createMockStigmer({ baseUrl }), {
        channel: makeChatLink({ enabled: true }),
      });
      fireEvent.click(screen.getByRole("tab", { name: /Developer/, hidden: true }));
      return screen.getByText(/mintUserToken/).textContent ?? "";
    }

    it("hands over the token route for the link's agent, by its organization, from the writer every surface shares", () => {
      const snippet = openDeveloperSnippet(CLOUD_API_BASE_URL);

      expect(snippet).toContain('const ORG = "acme";');
      expect(snippet).toContain("GET /api/stigmer-token");
      expect(snippet).toContain("STIGMER_DEV_USER");
      expect(snippet).not.toContain("user-123");
      expect(snippet).not.toContain("help-desk");
      expect(screen.getByText(/under this agent's Where it runs → In your app/)).toBeTruthy();
    });

    it("targets the server the console is connected to, not Stigmer Cloud", () => {
      const snippet = openDeveloperSnippet("https://stigmer.acme.internal:8443/");

      expect(snippet).toContain(`baseUrl: "https://stigmer.acme.internal:8443",`);
      expect(snippet).not.toContain("api.stigmer.ai");
    });

    it("keeps the Stigmer Cloud snippet unchanged when connected to Cloud", () => {
      const snippet = openDeveloperSnippet(CLOUD_API_BASE_URL);

      expect(snippet).toContain(`baseUrl: "https://api.stigmer.ai",`);
    });

    // stigmer/stigmer#1335: a relative baseUrl (a same-origin proxy) is not
    // an address a backend can call, so the snippet is built only from an
    // absolute one the host named, and says so when there is none.
    it("says the code is unavailable for a relative baseUrl, instead of printing baseUrl: \"\"", () => {
      renderOpenDialog(createMockStigmer({ baseUrl: "/" }), {
        channel: makeChatLink({ enabled: true }),
      });
      fireEvent.click(screen.getByRole("tab", { name: /Developer/, hidden: true }));

      expect(screen.getByText("SDK integration")).toBeTruthy();
      expect(
        screen.getByText(/doesn't know your Stigmer server's public address/),
      ).toBeTruthy();
      expect(screen.queryByText(/mintUserToken/)).toBeNull();
    });

    it("builds the snippet from the host's public base URL behind a relative baseUrl", () => {
      renderOpenDialog(createMockStigmer({ baseUrl: "/" }), {
        channel: makeChatLink({ enabled: true }),
        publicBaseUrl: "https://api.acme.example/",
      });
      fireEvent.click(screen.getByRole("tab", { name: /Developer/, hidden: true }));

      expect(screen.getByText(/mintUserToken/).textContent).toContain(
        `baseUrl: "https://api.acme.example",`,
      );
    });
  });

  it("renders in-flow without showModal when modal is false", () => {
    const showModal = vi.spyOn(HTMLDialogElement.prototype, "showModal");
    renderOpenDialog(createMockStigmer(), {
      modal: false,
      channel: makeChatLink({ enabled: true }),
    });

    expect(screen.getByText("Chat link")).toBeTruthy();
    expect(showModal).not.toHaveBeenCalled();
    showModal.mockRestore();
  });

  it("requests close via Done and the close affordance", () => {
    const onOpenChange = vi.fn();
    renderOpenDialog(createMockStigmer(), {
      onOpenChange,
      channel: makeChatLink({ enabled: true }),
    });

    screen.getByText("Done").click();
    expect(onOpenChange).toHaveBeenCalledWith(false);

    onOpenChange.mockClear();
    screen.getByLabelText("Close").click();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  describe("Reset link (rotatable chat link token)", () => {
    it("appends the status token to the shown link and embed snippet", () => {
      renderOpenDialog(createMockStigmer(), {
        channel: makeChatLink({ enabled: true }, "tok123"),
      });

      expect(
        screen.getByText("https://app.example.com/chat/chn_1?k=tok123"),
      ).toBeTruthy();

      fireEvent.click(screen.getByRole("tab", { name: /Embed/, hidden: true }));
      expect(
        screen.getByText(/<stigmer-agent channel="chn_1" token="tok123"><\/stigmer-agent>/),
      ).toBeTruthy();
    });

    it("rotates on Reset link, adopts the fresh token, and notifies the host", async () => {
      const rotateLink = vi
        .fn()
        .mockResolvedValue(makeChatLink({ enabled: true }, "fresh-token"));
      const onChannelsChanged = vi.fn();
      renderOpenDialog(createMockStigmer({ rotateLink }), {
        onChannelsChanged,
        channel: makeChatLink({ enabled: true }),
      });

      // A plain link shows no token before the reset.
      expect(
        screen.getByText("https://app.example.com/chat/chn_1"),
      ).toBeTruthy();

      fireEvent.click(screen.getByRole("button", { name: "Reset link", hidden: true }));

      await waitFor(() =>
        expect(
          screen.getByText(
            "https://app.example.com/chat/chn_1?k=fresh-token",
          ),
        ).toBeTruthy(),
      );
      expect(rotateLink).toHaveBeenCalledTimes(1);
      // The rotation targets the given chat link by its own id.
      expect(
        (rotateLink.mock.calls[0][0] as { resourceId: string }).resourceId,
      ).toBe("chn_1");
      expect(onChannelsChanged).toHaveBeenCalled();
    });

    it("hides the Reset control and the token for org-members-only chat links", () => {
      renderOpenDialog(createMockStigmer(), {
        channel: makeChatLink(
          { enabled: true, audience: ChannelAudience.org },
          "tok123",
        ),
      });

      // Org access is gated by membership, not the link token: the member
      // link stays clean and the Reset lever is not offered.
      expect(
        screen.getByText("https://app.example.com/chat/chn_1"),
      ).toBeTruthy();
      expect(
        screen.queryByRole("button", { name: "Reset link", hidden: true }),
      ).toBeNull();
    });
  });
});
