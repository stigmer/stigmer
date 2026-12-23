/**
 * AgentDetailView's Variables part, under "What it needs from you": each
 * variable the agent declares is listed by name, sorted, saying whether it
 * is a secret found in a vault or a setting with its value, and its
 * description when it has one. A viewer who may not edit sees this list,
 * not the editor; an editor opens the editor from the part's pencil and
 * closes it with Cancel. An agent with none says what a variable is for.
 * The Add form adds a secret through My vault or a setting on the agent,
 * Edit changes one in the same form, Remove saves at once, and a refused
 * removal says why once, above the form, never in its foot.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { AgentSpecSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { samples } from "@stigmer/react-core/test";
import { AgentDetailView } from "../AgentDetailView";
import { ACME_ID, orgWrapper } from "../../organization/__tests__/org-fixture";
import { sentUpdate } from "../../internal/__tests__/sent-update";

afterEach(cleanup);
beforeEach(() => localStorage.clear());

function agentWith(spec: MessageInitShape<typeof AgentSpecSchema>): Agent {
  const agent = samples.agent({ name: "Support Bot", org: ACME_ID });
  agent.spec = create(AgentSpecSchema, spec);
  return agent;
}

function renderView(agent: Agent, editable: boolean, opts: { vaultFails?: boolean } = {}) {
  const update = vi.fn(async (resource: Agent, paths: string[]) => {
    void resource;
    void paths;
    return agent;
  });
  const setSecrets = vi.fn(async (input: { secrets: Record<string, { value: string }> }) => {
    void input;
    if (opts.vaultFails) throw new Error("the vault store is down");
    return { metadata: { id: "vlt_mine" }, spec: {} };
  });
  render(<AgentDetailView org="acme" slug="support-bot" editable={editable} />, {
    wrapper: orgWrapper(
      {
        agent: { getByReference: vi.fn(async () => agent), update },
        vault: { getMine: vi.fn(async () => ({ metadata: { id: "vlt_mine" }, spec: { secrets: {} } })), setSecrets },
        platform: { getServerInfo: vi.fn(async () => ({ singleOrg: false })) },
        grant: { checkMyPermission: vi.fn(async (input: { relation: string }) => ({ isAuthorized: input.relation === "can_edit" })) },
      },
      undefined,
      true,
    ),
  });
  return { update, setSecrets };
}

describe("AgentDetailView environment variables (read-only)", () => {
  it("lists each variable by name, secrets first and each group sorted, marked secret or config, with its description", async () => {
    renderView(
      agentWith({
        instructions: "Answer tickets.",
        env: {
          ZENDESK_TOKEN: { isSecret: true, description: "API token for the help desk" },
          LOG_LEVEL: { isSecret: false },
          AUDIT_KEY: { isSecret: true },
        },
      }),
      false,
    );

    const section = await screen.findByRole("list", { name: "Variables" });

    const names = within(section)
      .getAllByText(/^(AUDIT_KEY|LOG_LEVEL|ZENDESK_TOKEN)$/)
      .map((el) => el.textContent);
    expect(names).toEqual(["AUDIT_KEY", "ZENDESK_TOKEN", "LOG_LEVEL"]);

    const logRow = within(section).getByText("LOG_LEVEL").closest("li") as HTMLElement;
    expect(within(logRow).getByText("Setting")).toBeTruthy();
    const tokenRow = within(section).getByText("ZENDESK_TOKEN").closest("li") as HTMLElement;
    expect(within(tokenRow).getByText("Secret, from a vault")).toBeTruthy();
    expect(within(tokenRow).getByText("API token for the help desk")).toBeTruthy();
    expect(screen.getByText("Whether each secret is in your vault is checked when a run starts; this page shows what it asks for.")).toBeTruthy();
    // The index counts them.
    expect(within(screen.getByRole("navigation", { name: "What it is made of" })).getByText("2 secrets · 1 setting")).toBeTruthy();

    expect(screen.queryByRole("button", { name: "Edit variables" })).toBeNull();
  });
});

describe("AgentDetailView environment variables (an editor)", () => {
  it("opens the editor from the part's pencil and closes it with Cancel", async () => {
    renderView(agentWith({ instructions: "Answer tickets.", env: { LOG_LEVEL: { isSecret: false, value: "info" } } }), true);

    expect(await screen.findByText("Setting · info")).toBeTruthy();
    // The pencil waits for the server's yes to editing, which may land after the row.
    const pencil = await screen.findByRole("button", { name: "Edit variables" });
    expect(screen.queryByRole("button", { name: "Add variable" })).toBeNull();
    fireEvent.click(pencil);
    expect(await screen.findByRole("button", { name: "Add variable" })).toBeTruthy();
    expect(screen.getByText("1 variable above stay as they are.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("button", { name: "Add variable" })).toBeNull();
    expect(screen.getByRole("button", { name: "Edit variables" })).toBeTruthy();
  });

  it("says what a variable is for when the agent asks for none, and opens the editor from Add", async () => {
    renderView(agentWith({ instructions: "Answer tickets." }), true);

    expect(
      await screen.findByText(
        "Nothing to fill in. When it needs a key or a setting, name it here: a secret is found in a vault when a run starts, never kept on the agent.",
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add a variable" }));
    expect(await screen.findByRole("button", { name: "Add variable" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("button", { name: "Add a variable" })).toBeTruthy();
  });

  it("adds a secret: its value goes to My vault first, and the agent keeps every other variable whole", async () => {
    const { update, setSecrets } = renderView(
      agentWith({ instructions: "Answer tickets.", env: { REPORT_FORMAT: { isSecret: false, value: "csv", description: "How it hands back" } } }),
      true,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Edit variables" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "SLACK_WEBHOOK_URL" } });
    fireEvent.change(screen.getByRole("textbox", { name: "What it's for" }), { target: { value: "Posts the summary." } });
    fireEvent.change(screen.getByLabelText(/^Your value/), { target: { value: "https://hooks.example/abc" } });
    fireEvent.click(screen.getByRole("button", { name: "Add variable" }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(setSecrets.mock.calls[0]![0].secrets).toMatchObject({ SLACK_WEBHOOK_URL: { value: "https://hooks.example/abc" } });
    const sent = sentUpdate<Agent>(update);
    expect(sent.paths).toEqual(["spec.env"]);
    const env = sent.resource.spec?.env ?? {};
    expect(env.REPORT_FORMAT).toMatchObject({ value: "csv", description: "How it hands back", isSecret: false });
    expect(env.SLACK_WEBHOOK_URL).toMatchObject({ isSecret: true, value: "", description: "Posts the summary." });
  });

  it("saves nothing when My vault refuses the value", async () => {
    const { update } = renderView(agentWith({ instructions: "Answer tickets." }), true, { vaultFails: true });
    fireEvent.click(await screen.findByRole("button", { name: "Add a variable" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "API_KEY" } });
    fireEvent.change(screen.getByLabelText(/^Your value/), { target: { value: "k" } });
    fireEvent.click(screen.getByRole("button", { name: "Add variable" }));
    expect(await screen.findByText(/^Couldn't save it in your My vault\. .* Nothing was saved\.$/)).toBeTruthy();
    expect(update).not.toHaveBeenCalled();
  });

  it("refuses a name a program can't read, or one the agent already has", async () => {
    const { update } = renderView(agentWith({ instructions: "Answer tickets.", env: { LOG_LEVEL: { isSecret: false } } }), true);
    fireEvent.click(await screen.findByRole("button", { name: "Edit variables" }));
    const name = screen.getByRole("textbox", { name: "Name" });
    fireEvent.change(name, { target: { value: "log-level" } });
    fireEvent.click(screen.getByRole("button", { name: "Add variable" }));
    expect(await screen.findByText("Use capitals, digits and underscores, starting with a capital or an underscore.")).toBeTruthy();
    fireEvent.change(name, { target: { value: "LOG_LEVEL" } });
    expect(screen.getByText("This agent already has a variable named LOG_LEVEL.")).toBeTruthy();
    expect(update).not.toHaveBeenCalled();
  });

  it("changes one variable in the same form, a setting's value written on the agent", async () => {
    const { update } = renderView(agentWith({ instructions: "Answer tickets.", env: { REPORT_FORMAT: { isSecret: false, value: "csv" }, TOKEN: { isSecret: true } } }), true);
    fireEvent.click(await screen.findByRole("button", { name: "Edit variables" }));
    fireEvent.click(screen.getByRole("button", { name: "Edit REPORT_FORMAT" }));
    const value = screen.getByRole("textbox", { name: /^Value/ }) as HTMLInputElement;
    expect(value.value).toBe("csv");
    fireEvent.change(value, { target: { value: "xlsx" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "It can run without this" }));
    fireEvent.click(screen.getByRole("button", { name: "Save variable" }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    const env = sentUpdate<Agent>(update).resource.spec?.env ?? {};
    expect(env.REPORT_FORMAT).toMatchObject({ value: "xlsx", optional: true });
    expect(env.TOKEN).toMatchObject({ isSecret: true });
  });

  it("adds a setting once Kind is switched, its value written on the agent and none sent to My vault", async () => {
    const { update, setSecrets } = renderView(agentWith({ instructions: "Answer tickets." }), true);
    fireEvent.click(await screen.findByRole("button", { name: "Add a variable" }));
    fireEvent.click(screen.getByRole("radio", { name: "Setting" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "REPORT_FORMAT" } });
    fireEvent.change(screen.getByRole("textbox", { name: /^Value/ }), { target: { value: "csv" } });
    fireEvent.click(screen.getByRole("button", { name: "Add variable" }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(setSecrets).not.toHaveBeenCalled();
    expect(sentUpdate<Agent>(update).resource.spec?.env?.REPORT_FORMAT).toMatchObject({ isSecret: false, value: "csv" });
  });

  it("says a refused removal above the Add form", async () => {
    const { update } = renderView(agentWith({ instructions: "Answer tickets.", env: { TOKEN: { isSecret: true } } }), true);
    update.mockRejectedValueOnce(new Error("The agent is locked for edits."));
    fireEvent.click(await screen.findByRole("button", { name: "Edit variables" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove TOKEN" }));
    expect(await screen.findByText("The agent is locked for edits.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add variable" })).toBeTruthy();
  });

  it("removes one variable at once", async () => {
    const { update } = renderView(agentWith({ instructions: "Answer tickets.", env: { REPORT_FORMAT: { isSecret: false, value: "csv" }, TOKEN: { isSecret: true } } }), true);
    fireEvent.click(await screen.findByRole("button", { name: "Edit variables" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove TOKEN" }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    const env = sentUpdate<Agent>(update).resource.spec?.env ?? {};
    expect(Object.keys(env)).toEqual(["REPORT_FORMAT"]);
    expect(env.REPORT_FORMAT).toMatchObject({ value: "csv" });
  });
});
