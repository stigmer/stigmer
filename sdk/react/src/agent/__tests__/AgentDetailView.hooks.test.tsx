/**
 * AgentDetailView's Hooks and Plugins parts. The Hooks part shows each rule
 * written in the agent in plain words, with the command it runs and its
 * event and tool as Claude Code names them; an agent with none says, to an
 * editor, what a rule is for, with Add a rule. The Plugins part lists the plugins the agent
 * uses, each a link through `onPluginClick`. Its editor is the
 * organization's plugins, each with Add or "On this agent" and Remove, and
 * each pick saves `spec.plugins` at once: removing one keeps the rest and
 * every other field (the inline hooks and the env included), adding one
 * appends it, and a refused save shows the server's sentence under the
 * list. A save refused because the agent changed reads it again and asks
 * for the pick again; one that met another save offers Try again; a list
 * that can't be read says so, with Upload still there for an admin.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { ErrorInfoSchema } from "@stigmer/apis/google/rpc/error_details_pb";
import { AgentSpecSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { HookFormat, HookConfigSchema } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/hooks_pb";
import { samples } from "@stigmer/react-core/test";
import { AgentDetailView } from "../AgentDetailView";
import { sentRefs, sentUpdate } from "../../internal/__tests__/sent-update";
import { ACME_ID, orgWrapper } from "../../organization/__tests__/org-fixture";

afterEach(cleanup);
beforeEach(() => localStorage.clear());

const INLINE_HOOKS = create(HookConfigSchema, {
  format: HookFormat.CLAUDE_CODE,
  groups: [{ event: "PreToolUse", matcher: "Bash", handlers: [{ command: "./deny-push.sh" }] }],
});

function agentWith(spec: MessageInitShape<typeof AgentSpecSchema>): Agent {
  const agent = samples.agent({ name: "Support Bot", org: ACME_ID });
  agent.spec = create(AgentSpecSchema, spec);
  return agent;
}

const inlineSource = { source: { case: "inline" as const, value: INLINE_HOOKS } };

/** The organization's plugins, as the Plugins editor's list reads them. */
const ORG_PLUGINS = ["guard", "linear", "extra"].map((name, index) =>
  samples.plugin({ name, org: ACME_ID, id: `plg_${index}`, description: `${name} for tickets` }),
);

function renderView(
  agent: Agent,
  props: {
    editable?: boolean;
    refuseUpdate?: boolean;
    refusal?: ConnectError;
    refusals?: ConnectError[];
    listFails?: boolean;
    admin?: boolean;
    marketplaceHref?: string;
  } = {},
) {
  const refusals = [...(props.refusals ?? [])];
  const update = vi.fn(async (resource: Agent, paths: string[]) => {
    if (props.refuseUpdate) throw new ConnectError("plugin 'acme/extra' is not installed", Code.InvalidArgument);
    if (props.refusal) throw props.refusal;
    const next = refusals.shift();
    if (next) throw next;
    void resource;
    void paths;
    return agent;
  });
  const getByReference = vi.fn(async () => agent);
  const list = vi.fn(async () => {
    if (props.listFails) throw new ConnectError("unavailable", Code.Unavailable);
    return { entries: ORG_PLUGINS, nextPageToken: "" };
  });
  const onPluginClick = vi.fn();
  render(<AgentDetailView org="acme" slug="support-bot" editable={props.editable} onPluginClick={onPluginClick} marketplaceHref={props.marketplaceHref} />, {
    wrapper: orgWrapper(
      {
        agent: { getByReference, update },
        plugin: { list },
        platform: { getServerInfo: vi.fn(async () => ({ singleOrg: false })) },
        grant: {
          checkMyPermission: vi.fn(async (input: { relation: string }) => ({
            isAuthorized: input.relation === "can_edit" || (props.admin === true && input.relation === "can_create_plugin"),
          })),
        },
      },
      undefined,
      true,
    ),
  });
  return { update, onPluginClick, getByReference, list };
}

function refusalWith(reason: string, message: string): ConnectError {
  return new ConnectError(message, Code.Aborted, undefined, [
    { desc: ErrorInfoSchema, value: { domain: "stigmer.ai", reason, metadata: {} } },
  ]);
}

describe("AgentDetailView hooks", () => {
  it("lists the hooks written in the agent with every command they run", async () => {
    renderView(agentWith({ instructions: "Answer tickets.", hooks: [inlineSource] }));

    const rules = await screen.findByRole("list", { name: "Hooks written in this agent" });
    expect(within(rules).getByText("Before it runs a command: runs your command")).toBeTruthy();
    expect(within(rules).getByText("./deny-push.sh")).toBeTruthy();
    expect(within(rules).getByText("PreToolUse · Bash")).toBeTruthy();
  });

  it("tells an editor what a rule is for when the agent has none, and offers Add a rule", async () => {
    renderView(agentWith({ instructions: "Answer tickets." }), { editable: true });

    expect(
      await screen.findByText(
        "No rules. A rule can stop a step, ask a person first, or run a command of yours, such as asking before it pushes code or checking each file it writes.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Hooks written in this agent" })).toBeNull();
    expect(await screen.findByRole("button", { name: "Add a rule" })).toBeTruthy();
  });

  it("tells a reader that no rules watch it, in its group's line", async () => {
    renderView(agentWith({ instructions: "Answer tickets." }));

    expect(await screen.findByText("No rules watch its steps.")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Hooks" })).toBeNull();
  });
});

describe("AgentDetailView plugins", () => {
  it("lists the plugins the agent uses, each a link to its page", async () => {
    const { onPluginClick } = renderView(agentWith({ instructions: "Answer tickets.", plugins: [{ org: ACME_ID, slug: "linear" }] }));

    fireEvent.click(await screen.findByRole("button", { name: /linear/ }));
    expect(onPluginClick).toHaveBeenCalledWith({ org: ACME_ID, slug: "linear" });
  });

  it("removes a plugin from the list, naming the plugins alone", async () => {
    const { update } = renderView(
      agentWith({
        instructions: "Answer tickets.",
        hooks: [inlineSource],
        env: { API_TOKEN: { isSecret: true } },
        plugins: [
          { org: ACME_ID, slug: "guard" },
          { org: ACME_ID, slug: "linear" },
        ],
      }),
      { editable: true },
    );

    fireEvent.click(await screen.findByRole("button", { name: "Edit plugins" }));
    const list = await screen.findByRole("list", { name: "Your organization's plugins" });
    expect(within(list).getAllByText("On this agent")).toHaveLength(2);
    fireEvent.click(within(list).getByRole("button", { name: "Remove guard" }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    // The save names the plugins alone: the hooks and the env keep their
    // stored values without being sent back.
    const sent = sentUpdate<Agent>(update);
    expect(sent.paths).toEqual(["spec.plugins"]);
    expect(sent.resource.spec?.plugins.map((ref) => ref.slug)).toEqual(["linear"]);
  });

  it("adds a plugin picked from the list, after the ones listed, by its id", async () => {
    const { update } = renderView(
      agentWith({ instructions: "Answer tickets.", plugins: [{ org: ACME_ID, slug: "guard" }] }),
      { editable: true },
    );

    fireEvent.click(await screen.findByRole("button", { name: "Edit plugins" }));
    expect(await screen.findByText("linear for tickets")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add linear" }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(sentRefs(sentUpdate<Agent>(update).resource.spec?.plugins)).toEqual([
      { org: ACME_ID, slug: "guard" },
      { org: ACME_ID, slug: "", id: "plg_1" },
    ]);
    // The list stays open for the next pick; Done closes it.
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("list", { name: "Your organization's plugins" })).toBeNull();
  });

  it("shows the server's refusal under the list, the list open", async () => {
    renderView(agentWith({ instructions: "Answer tickets." }), { editable: true, refuseUpdate: true });

    fireEvent.click(await screen.findByRole("button", { name: "Add a plugin" }));
    fireEvent.click(await screen.findByRole("button", { name: "Add extra" }));

    expect(await screen.findByText(/is not installed/)).toBeTruthy();
    expect(screen.getByRole("list", { name: "Your organization's plugins" })).toBeTruthy();
  });

  it("sends the agent's id and the etag it was loaded at", async () => {
    const agent = agentWith({ instructions: "Answer tickets.", plugins: [{ org: ACME_ID, slug: "guard" }] });
    agent.metadata!.etag = "etag-at-load";
    const { update } = renderView(agent, { editable: true });

    fireEvent.click(await screen.findByRole("button", { name: "Edit plugins" }));
    fireEvent.click(await screen.findByRole("button", { name: "Remove guard" }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    const sent = sentUpdate<Agent>(update);
    expect(sent.id).toBe(agent.metadata?.id);
    expect(sent.etag).toBe("etag-at-load");
  });

  it("reads the agent again when it changed since it was opened, and asks for the pick again", async () => {
    const { getByReference } = renderView(agentWith({ instructions: "Answer tickets." }), {
      editable: true,
      refusal: refusalWith("ETAG_MISMATCH", "Agent 'acme/support-bot' changed since you read it"),
    });

    fireEvent.click(await screen.findByRole("button", { name: "Add a plugin" }));
    const reads = getByReference.mock.calls.length;
    fireEvent.click(await screen.findByRole("button", { name: "Add extra" }));

    expect(await screen.findByText("Not saved: this agent changed since you opened it.")).toBeTruthy();
    expect(screen.getByText("It has been read again. Pick again.")).toBeTruthy();
    await waitFor(() => expect(getByReference.mock.calls.length).toBeGreaterThan(reads));
    expect(screen.getByRole("list", { name: "Your organization's plugins" })).toBeTruthy();
  });

  it("offers Try again for a save that met another, and saves the same pick", async () => {
    const { update } = renderView(agentWith({ instructions: "Answer tickets." }), {
      editable: true,
      refusals: [refusalWith("WRITE_CONFLICT", "Agent 'acme/support-bot' kept changing")],
    });

    fireEvent.click(await screen.findByRole("button", { name: "Add a plugin" }));
    fireEvent.click(await screen.findByRole("button", { name: "Add extra" }));

    expect(await screen.findByText("Not saved: this agent kept changing while your edit was saved.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    expect(sentRefs(sentUpdate<Agent>(update, 1).resource.spec?.plugins)).toEqual([{ org: ACME_ID, slug: "", id: "plg_2" }]);
  });

  it("says the organization's plugins couldn't be read, with Try again and Upload still there for an admin", async () => {
    const { list } = renderView(agentWith({ instructions: "Answer tickets." }), { editable: true, listFails: true, admin: true });

    fireEvent.click(await screen.findByRole("button", { name: "Add a plugin" }));

    expect(await screen.findByText("Couldn't read your organization's plugins.")).toBeTruthy();
    expect(screen.getByText("Stigmer didn't answer. What this agent already has is unchanged.")).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Upload a plugin" })).toBeTruthy();
    const before = list.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(list.mock.calls.length).toBeGreaterThan(before));
  });

  it("shows Upload only to whoever may install a plugin", async () => {
    renderView(agentWith({ instructions: "Answer tickets." }), { editable: true });

    fireEvent.click(await screen.findByRole("button", { name: "Add a plugin" }));
    expect(await screen.findByRole("button", { name: "Add guard" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Upload a plugin" })).toBeNull();
  });

  it("offers an admin the Marketplace beside Upload, and Upload opens in a pop-up naming where the plugin goes", async () => {
    renderView(agentWith({ instructions: "Answer tickets." }), { editable: true, admin: true, marketplaceHref: "/marketplace" });

    fireEvent.click(await screen.findByRole("button", { name: "Add a plugin" }));
    expect((await screen.findByRole("link", { name: "Marketplace" })).getAttribute("href")).toBe("/marketplace");
    expect(screen.getByText(/or find one in the Marketplace\. It joins your organization's plugins\. Only admins see these\./)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Upload a plugin" }));
    const dialog = await screen.findByRole("dialog", { name: "Upload a plugin" });
    expect(within(dialog).getByText(/then is added to Support Bot\.$/)).toBeTruthy();
  });

  it("offers no Marketplace when the host names none", async () => {
    renderView(agentWith({ instructions: "Answer tickets." }), { editable: true, admin: true });
    fireEvent.click(await screen.findByRole("button", { name: "Add a plugin" }));
    expect(await screen.findByRole("button", { name: "Upload a plugin" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Marketplace" })).toBeNull();
  });
});
