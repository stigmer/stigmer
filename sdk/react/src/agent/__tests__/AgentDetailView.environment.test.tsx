/**
 * AgentDetailView's "Environment" section: the Environment a conversation
 * on the agent runs in when the conversation names none.
 * - the read view names the agent's own with its description, or says
 *   the organization's default applies ("None · uses the organization's
 *   default, <name>"); with neither, an editor reads what an Environment is
 *   for and Choose one opens the editor;
 * - the editor's first row is the standard sandbox (the organization's
 *   default), then the organization's Environments with their lines; a
 *   save writes `spec.environment_ref` alone, with the picked Environment,
 *   or with none when the standard sandbox is chosen;
 * - a server refusal shows under the section; a list that can't be read
 *   says so with Try again, and New environment still works;
 * - New environment is a pop-up titled once; the one it makes is chosen
 *   and listed before the list is read again; Cancel makes nothing;
 * - on an agent with no computer the editor says an Environment needs one,
 *   holds its save, and gives the agent one;
 * - on a server whose conversations run in no sandbox it starts, the
 *   section says so.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor, within } from "@testing-library/react";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { AgentSpecSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { EnvironmentSchema } from "@stigmer/apis/ai/stigmer/agentic/environment/v1/api_pb";
import { EnvironmentListSchema } from "@stigmer/apis/ai/stigmer/agentic/environment/v1/io_pb";
import { Computer } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { samples } from "@stigmer/react-core/test";
import { AgentDetailView } from "../AgentDetailView";
import { sentUpdate } from "../../internal/__tests__/sent-update";
import { ACME_ID, orgWrapper } from "../../organization/__tests__/org-fixture";

afterEach(cleanup);
beforeEach(() => localStorage.clear());

const ENVIRONMENTS = create(EnvironmentListSchema, {
  entries: [
    create(EnvironmentSchema, { metadata: { id: "env_ds", org: ACME_ID, slug: "data-science", name: "Data science" }, spec: { description: "Python with pandas" } }),
    create(EnvironmentSchema, { metadata: { id: "env_bt", org: ACME_ID, slug: "base-tools", name: "Base tools" } }),
  ],
  nextPageToken: "",
});

function agentWith(spec: MessageInitShape<typeof AgentSpecSchema>): Agent {
  const agent = samples.agent({ name: "Analyst", org: ACME_ID });
  agent.spec = create(AgentSpecSchema, spec);
  return agent;
}

function renderAgent(
  agent: Agent,
  opts: {
    update?: (resource: Agent, paths: string[]) => Promise<Agent>;
    organizationDefault?: string;
    applies?: boolean;
    editable?: boolean;
    listFails?: boolean;
  } = {},
) {
  render(<AgentDetailView org="acme" slug="analyst" editable={opts.editable ?? true} />, {
    wrapper: orgWrapper(
      {
        agent: { getByReference: vi.fn(async () => agent), update: opts.update ?? vi.fn(async () => agent) },
        platform: {
          getServerInfo: vi.fn(async () => ({
            singleOrg: false,
            environments:
              opts.applies === undefined ? undefined : { applies: opts.applies, limitedNetworking: false, packages: true },
          })),
        },
        grant: { checkMyPermission: vi.fn(async (input: { relation: string }) => ({ isAuthorized: input.relation === "can_edit" })) },
        environment: {
          create: vi.fn(async (input: { name: string }) => ({
            metadata: { org: ACME_ID, slug: input.name, name: input.name },
            spec: { description: "" },
          })),
          list: vi.fn(async () => {
            if (opts.listFails) throw new Error("unavailable");
            return ENVIRONMENTS;
          }),
        },
        organization: {
          get: vi.fn(async () => ({
            metadata: { id: ACME_ID },
            spec: {
              preferences: opts.organizationDefault
                ? { defaultEnvironmentRef: { org: ACME_ID, slug: opts.organizationDefault } }
                : {},
            },
          })),
        },
      },
      undefined,
      true,
    ),
  });
}

describe("AgentDetailView environment", () => {
  it("names the agent's own Environment, with its description", async () => {
    renderAgent(agentWith({ environmentRef: { kind: ApiResourceKind.environment, org: ACME_ID, slug: "data-science" } }));
    expect(await screen.findByText("Data science")).toBeTruthy();
    expect(await screen.findByText("Python with pandas")).toBeTruthy();
  });

  it("keeps the agent's own Environment while it has no computer, saying it doesn't apply until it gets one", async () => {
    renderAgent(agentWith({ computer: Computer.NONE, environmentRef: { kind: ApiResourceKind.environment, org: ACME_ID, slug: "data-science" } }));
    expect(await screen.findByText("Data science")).toBeTruthy();
    expect(await screen.findByText("Doesn't apply while it has no computer: it is kept for when it gets one.")).toBeTruthy();
  });

  it("says the organization's default applies when the agent names none", async () => {
    renderAgent(agentWith({}), { organizationDefault: "base-tools" });
    expect(await screen.findByText("None · uses the organization's default, Base tools")).toBeTruthy();
  });

  it("tells an editor what an Environment is for when nothing applies", async () => {
    renderAgent(agentWith({}));
    expect(
      await screen.findByText("None: it runs in the standard sandbox. Pick an Environment to fix what is installed and the hosts it may reach."),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Choose one" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit environment" })).toBeNull();
  });

  it("saves the picked Environment as spec.environment_ref alone", async () => {
    const agent = agentWith({});
    const update = vi.fn(async (resource: Agent, paths: string[]) => {
      void resource;
      void paths;
      return agent;
    });
    renderAgent(agent, { update, organizationDefault: "base-tools" });

    fireEvent.click(await screen.findByRole("button", { name: "Edit environment" }));
    const list = await screen.findByRole("radiogroup", { name: "Environment" });
    expect(await within(list).findByText("What every agent gets when none is chosen: the organization's default, Base tools.")).toBeTruthy();
    expect(within(list).getByText("Python with pandas")).toBeTruthy();
    fireEvent.click(await within(list).findByRole("radio", { name: /Data science/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    const sent = sentUpdate<Agent>(update);
    expect(sent.paths).toEqual(["spec.environment_ref"]);
    expect(sent.resource.spec?.environmentRef).toMatchObject({ slug: "data-science", kind: ApiResourceKind.environment });
  });

  it("cancels without a save, back to the read view", async () => {
    const agent = agentWith({});
    const update = vi.fn(async () => agent);
    renderAgent(agent, { update });

    fireEvent.click(await screen.findByRole("button", { name: "Choose one" }));
    await screen.findByRole("radiogroup", { name: "Environment" });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("radiogroup", { name: "Environment" })).toBeNull();
    expect(await screen.findByRole("button", { name: "Choose one" })).toBeTruthy();
    expect(update).not.toHaveBeenCalled();
  });

  it("clears the agent's own when the inherited row is saved", async () => {
    const agent = agentWith({ environmentRef: { kind: ApiResourceKind.environment, org: ACME_ID, slug: "data-science" } });
    const update = vi.fn(async (resource: Agent, paths: string[]) => {
      void resource;
      void paths;
      return agent;
    });
    renderAgent(agent, { update });

    fireEvent.click(await screen.findByRole("button", { name: "Edit environment" }));
    const list = await screen.findByRole("radiogroup", { name: "Environment" });
    expect((await within(list).findByRole("radio", { name: /Data science/ })).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(within(list).getByRole("radio", { name: /Standard sandbox/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    const sent = sentUpdate<Agent>(update);
    expect(sent.paths).toEqual(["spec.environment_ref"]);
    expect(sent.resource.spec?.environmentRef).toBeUndefined();
  });

  it("shows the server's refusal under the section", async () => {
    const update = vi.fn(async (resource: Agent, paths: string[]): Promise<Agent> => {
      void resource;
      void paths;
      throw new Error("referenced environment(s) not found: 'data-science'");
    });
    renderAgent(agentWith({}), { update });

    fireEvent.click(await screen.findByRole("button", { name: "Choose one" }));
    const list = await screen.findByRole("radiogroup", { name: "Environment" });
    fireEvent.click(await within(list).findByRole("radio", { name: /Data science/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect((await screen.findByRole("alert")).textContent).toMatch(/not found: 'data-science'/);
  });

  it("says the organization's list can't be read, with Try again, while the standard sandbox and New environment still work", async () => {
    renderAgent(agentWith({}), { listFails: true });
    fireEvent.click(await screen.findByRole("button", { name: "Choose one" }));
    expect(await screen.findByText("Couldn't read your organization's environments.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.getByText("Making one still works while the list is down.")).toBeTruthy();
    expect(screen.getByRole("radio", { name: /Standard sandbox/ })).toBeTruthy();
    expect((screen.getByRole("button", { name: "New environment" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("makes a new one in a pop-up titled once, saying the agent gets it", async () => {
    renderAgent(agentWith({}));
    fireEvent.click(await screen.findByRole("button", { name: "Choose one" }));
    fireEvent.click(await screen.findByRole("button", { name: "New environment" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getAllByText("New environment", { selector: "h1, h2, h3" })).toHaveLength(1);
    expect(within(dialog).getByText(/Once created, it is chosen for/)).toBeTruthy();
    expect(await within(dialog).findByRole("textbox", { name: "Name" })).toBeTruthy();
  });

  it("chooses the one it made, listed before the list is read again, and saves it", async () => {
    const agent = agentWith({});
    const update = vi.fn(async (resource: Agent, paths: string[]) => {
      void paths;
      return resource;
    });
    renderAgent(agent, { update });
    fireEvent.click(await screen.findByRole("button", { name: "Choose one" }));
    fireEvent.click(await screen.findByRole("button", { name: "New environment" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(await within(dialog).findByRole("textbox", { name: "Name" }), { target: { value: "month-end" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create environment" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("radio", { name: /month-end/ }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(sentUpdate<Agent>(update).resource.spec?.environmentRef).toMatchObject({ slug: "month-end" });
  });

  it("closes New environment on Cancel, making nothing", async () => {
    renderAgent(agentWith({}));
    fireEvent.click(await screen.findByRole("button", { name: "Choose one" }));
    fireEvent.click(await screen.findByRole("button", { name: "New environment" }));
    const dialog = await screen.findByRole("dialog");
    // The dialog opens before its form: the form waits for the server's info.
    fireEvent.click(await within(dialog).findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByRole("radio", { name: /month-end/ })).toBeNull();
  });

  it("on an agent with no computer, says an Environment needs one, holds the save, and gives it one", async () => {
    const agent = agentWith({ computer: Computer.NONE });
    const update = vi.fn(async (resource: Agent, paths: string[]) => {
      void resource;
      void paths;
      return agent;
    });
    renderAgent(agent, { update });
    fireEvent.click(await screen.findByRole("button", { name: "Choose one" }));
    expect(await screen.findByText("An environment needs a computer, and this agent has none.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Give it a computer" }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    const sent = sentUpdate<Agent>(update);
    expect(sent.paths).toEqual(["spec.computer"]);
    expect(sent.resource.spec?.computer).toBe(Computer.REQUIRED);
  });

  it("says Environments don't apply on a server whose conversations run in no sandbox it starts", async () => {
    renderAgent(agentWith({ environmentRef: { kind: ApiResourceKind.environment, org: ACME_ID, slug: "data-science" } }), {
      applies: false,
      editable: false,
    });
    expect(
      await screen.findByText("Environments don't apply here: conversations on this server don't run in sandboxes it starts"),
    ).toBeTruthy();
  });
});
