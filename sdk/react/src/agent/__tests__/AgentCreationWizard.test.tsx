/**
 * New agent, one page, makes a new agent and never replaces one:
 *
 *   - the hook and the page call `create`, never `apply`, which updates the
 *     agent that has the name;
 *   - Create with something missing says so under each box and sends
 *     nothing: a brief under 10 characters, no name, or a name that makes no
 *     web address (its address field opens by itself, with the rule);
 *   - a written page sends the name, its address, the line its first
 *     sentence made, the brief and who can use it, then opens the agent;
 *   - an example fills the brief, the name and the line, keeps its rule (it
 *     never runs commands), shows that rule under What it starts with, and
 *     sends it; picked over something written it replaces it, and Undo
 *     brings it back; Clear it empties what it filled;
 *   - a taken name the person can see names that agent, who made it and
 *     when, links to it and offers the next name; one they can't see, or a
 *     name given up recently (with no read), is said only as taken;
 *   - an address the person wrote and found taken is said under it, and the
 *     next free name brings the address back to following the name;
 *   - a refusal says nothing was made; no answer, or any outcome it can't
 *     know, says it may have been, with the way to the agents list;
 *   - Cancel leaves at once when nothing was written, and asks first when
 *     something was;
 *   - the full editor opens on the brief and lists its sections;
 *   - parts an embedder starts the page with are listed under What it
 *     starts with, and sent.
 *
 * The brief's box stands in as a plain text box: its CodeMirror is pinned
 * beside it (brief/__tests__).
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError } from "@connectrpc/connect";
import { StigmerError } from "@stigmer/client";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { ApiResourceVisibility } from "@stigmer/apis/ai/stigmer/commons/apiresource/enum_pb";
import { ErrorInfoSchema } from "@stigmer/apis/google/rpc/error_details_pb";
import { StigmerContext } from "@stigmer/react-core";
import { FetchCacheContext } from "@stigmer/react-core/internal";
import { AgentCreationWizard, type AgentCreationWizardProps } from "../AgentCreationWizard";
import { useCreateAgent } from "../useCreateAgent";
import { TextArea } from "../../internal/form/index.js";

const toasts = vi.hoisted(() => [] as Array<{ message: string; undo?: () => void }>);

vi.mock("../brief/BriefEditor.js", () => ({
  BriefEditor: (props: { value: string; onChange: (value: string) => void; id?: string; placeholder?: string; invalid?: boolean; readOnly?: boolean }) => (
    <TextArea
      id={props.id}
      aria-label={props.id === undefined ? "Full editor" : undefined}
      value={props.value}
      onChange={(event) => props.onChange(event.target.value)}
      invalid={props.invalid}
      readOnly={props.readOnly}
    />
  ),
}));
vi.mock("../../feedback/toast.js", () => ({
  toast: (message: string, options?: { action?: { onClick: () => void } }) => toasts.push({ message, undo: options?.action?.onClick }),
}));
// The person's organizations: org_acme reads "acme", named Acme.
vi.mock("../../organization/useOrgRefs.js", () => ({ useOrgSlugForId: () => (id: string) => (id === "org_acme" ? "acme" : id) }));
vi.mock("../../organization/OrgProvider.js", async () => ({
  ...(await vi.importActual<typeof import("../../organization/OrgProvider.js")>("../../organization/OrgProvider.js")),
  useKnownOrgs: () => [{ metadata: { id: "org_acme", slug: "acme", name: "Acme" } }],
}));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close() {
    this.open = false;
  };
});

afterEach(() => {
  cleanup();
  toasts.length = 0;
});

const LEDGER = "Review each month's ledger and flag unusual expenses.\n\n## Rules\n- Never change an entry. Ask first.";
const CREATED = create(AgentSchema, { metadata: { id: "agt_new", org: "org_acme", slug: "month-end-reviewer", name: "Month-end reviewer" } });
const THREE_DAYS_AGO = new Date(Date.now() - 3 * 86_400_000 - 60_000);
const HOLDER = create(AgentSchema, {
  metadata: { id: "agt_old", org: "org_acme", slug: "ledger-reviewer", name: "Ledger reviewer" },
  status: { audit: { specAudit: { createdBy: { displayName: "Ada Lovelace" }, createdAt: timestampFromDate(THREE_DAYS_AGO) } } },
});

/** The server's own refusal of a taken name, id and all; `reserved` when the name was given up recently. */
function takenError(slug: string, reserved = false) {
  if (!reserved) return new StigmerError("already-exists", `Agent already exists: slug '${slug}' in org 'acme' (id: agt_01example)`, Code.AlreadyExists);
  return new StigmerError("already-exists", `Agent slug '${slug}' was recently another agent's, and still leads to it`, Code.AlreadyExists, {
    cause: new ConnectError("reserved", Code.AlreadyExists, undefined, [
      { desc: ErrorInfoSchema, value: { domain: "stigmer.ai", reason: "SLUG_RESERVED", metadata: { slug } } },
    ]),
  });
}

function clientWith(createAgent: ReturnType<typeof vi.fn>, getByReference: ReturnType<typeof vi.fn> = vi.fn().mockRejectedValue(new Error("not found"))) {
  return {
    agent: { create: createAgent, apply: vi.fn(), getByReference },
    grant: { checkMyPermission: vi.fn(async () => ({ isAuthorized: true })) },
  };
}

function wrapper(client: unknown) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <FetchCacheContext.Provider value={null}>
        <StigmerContext.Provider value={client as never}>{children}</StigmerContext.Provider>
      </FetchCacheContext.Provider>
    );
  };
}

const box = (name: string) => screen.getByLabelText(name) as HTMLInputElement;
const type = (name: string, value: string) => fireEvent.change(box(name), { target: { value } });
const press = (name: RegExp | string) => fireEvent.click(screen.getByRole("button", { name }));

/** Opens New agent once the server lets the viewer create one. */
async function open(createAgent: ReturnType<typeof vi.fn>, props: Partial<AgentCreationWizardProps> = {}, getByReference?: ReturnType<typeof vi.fn>) {
  const client = clientWith(createAgent, getByReference);
  const onComplete = vi.fn();
  const onCancel = vi.fn();
  render(<AgentCreationWizard org="org_acme" onComplete={onComplete} onCancel={onCancel} {...props} />, { wrapper: wrapper(client) });
  await screen.findByLabelText("Name");
  return { client, onComplete, onCancel };
}

/** Writes the ledger brief and the name. */
function write(name = "Month-end reviewer") {
  type("What should it do?", LEDGER);
  type("Name", name);
}

describe("useCreateAgent", () => {
  it("creates, never applies, and returns the agent made", async () => {
    const createAgent = vi.fn().mockResolvedValue(CREATED);
    const client = clientWith(createAgent);
    const { result } = renderHook(() => useCreateAgent(), { wrapper: wrapper(client) });

    const input = { name: "Month-end reviewer", org: "org_acme" };
    let returned: unknown;
    await act(async () => {
      returned = await result.current.create(input);
    });

    expect(createAgent).toHaveBeenCalledWith(input);
    expect(client.agent.apply).not.toHaveBeenCalled();
    expect(returned).toBe(CREATED);
  });

  it("hands a taken name back as the refusal it is", async () => {
    const refusal = takenError("month-end-reviewer");
    const client = clientWith(vi.fn().mockRejectedValue(refusal));
    const { result } = renderHook(() => useCreateAgent(), { wrapper: wrapper(client) });

    await act(async () => {
      await expect(result.current.create({ name: "Month-end reviewer", org: "org_acme" })).rejects.toBe(refusal);
    });
    expect(result.current.error).toBe(refusal);
    expect(client.agent.apply).not.toHaveBeenCalled();
  });
});

describe("New agent — something missing", () => {
  it("says under each box what Create is missing, and sends nothing", async () => {
    const createAgent = vi.fn();
    await open(createAgent);

    type("What should it do?", "Ledger");
    press("Create agent");

    expect(await screen.findByText("Say what it should do, in a sentence or more.")).toBeTruthy();
    expect(screen.getByText("Give it a name.")).toBeTruthy();
    expect(createAgent).not.toHaveBeenCalled();

    type("Name", "Month-end reviewer");
    expect(screen.queryByText("Give it a name.")).toBeNull();
  });

  it("keeps the address it opened by itself open while the person writes in it", async () => {
    await open(vi.fn());

    type("Name", "2026 budget");
    type("Web address", "b");

    expect(box("Web address").value).toBe("b");
  });

  it("opens the address by itself for a name that makes none, keeps the name, and sends the address written", async () => {
    const createAgent = vi.fn().mockResolvedValue(CREATED);
    await open(createAgent);

    type("What should it do?", LEDGER);
    type("Name", "2026 budget");

    expect(box("Name").value).toBe("2026 budget");
    expect(box("Web address").placeholder).toBe("budget-2026");
    expect(screen.getByText("Give it a web address: small letters, numbers and hyphens, starting with a letter.")).toBeTruthy();
    press("Create agent");
    expect(createAgent).not.toHaveBeenCalled();

    type("Web address", "budget-2026");
    press("Create agent");
    await waitFor(() => expect(createAgent).toHaveBeenCalledTimes(1));
    expect(createAgent.mock.calls[0]![0]).toMatchObject({ name: "2026 budget", slug: "budget-2026" });
  });
});

describe("New agent — written, then created", () => {
  it("fills the address and the line from the name and the first sentence, sends them, and opens the agent", async () => {
    const createAgent = vi.fn().mockResolvedValue(CREATED);
    const { client, onComplete } = await open(createAgent);

    write();

    expect(screen.getByText("acme/month-end-reviewer")).toBeTruthy();
    expect(box("In one line").value).toBe("Review each month's ledger and flag unusual expenses.");
    expect(screen.getByText("Filled from your first sentence. It's what people see in the agents list.")).toBeTruthy();
    press("Create agent");

    await waitFor(() => expect(onComplete).toHaveBeenCalledWith({ org: "org_acme", slug: "month-end-reviewer", name: "Month-end reviewer" }));
    expect(createAgent).toHaveBeenCalledWith({
      name: "Month-end reviewer",
      org: "org_acme",
      slug: "month-end-reviewer",
      description: "Review each month's ledger and flag unusual expenses.",
      instructions: LEDGER,
      visibility: ApiResourceVisibility.visibility_org,
    });
    expect(client.agent.apply).not.toHaveBeenCalled();
  });

  it("sends Only you as a private agent, and a line the person wrote over the first sentence", async () => {
    const createAgent = vi.fn().mockResolvedValue(CREATED);
    await open(createAgent);

    write();
    fireEvent.click(screen.getByRole("radio", { name: /Only you, until you share it/ }));
    type("In one line", "Flags odd expenses.");
    expect(screen.getByText("It's what people see in the agents list.")).toBeTruthy();
    press("Create agent");

    await waitFor(() => expect(createAgent).toHaveBeenCalledTimes(1));
    expect(createAgent.mock.calls[0]![0]).toMatchObject({ description: "Flags odd expenses.", visibility: ApiResourceVisibility.visibility_private });
  });

  it("names everyone in the organization by its name, and waits while it creates", async () => {
    let finish: (agent: unknown) => void = () => undefined;
    const createAgent = vi.fn(() => new Promise((resolve) => (finish = resolve)));
    await open(createAgent);

    expect(screen.getByRole("radio", { name: /Everyone in Acme/ })).toBeTruthy();
    write();
    press("Create agent");

    const creating = await screen.findByRole("button", { name: "Creating…" });
    expect((creating as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(true);
    expect(box("What should it do?").readOnly).toBe(true);
    await act(async () => finish(CREATED));
  });
});

describe("New agent — an example", () => {
  it("fills the brief, the name and the line, shows and sends its rule, and Clear it empties them", async () => {
    const createAgent = vi.fn().mockResolvedValue(CREATED);
    await open(createAgent);

    fireEvent.click(screen.getByRole("button", { name: /^Variance report/ }));

    expect(box("Name").value).toBe("Variance Reporter");
    expect(box("What should it do?").value).toMatch(/^You review a customer's quarterly ledger/);
    expect(box("In one line").value).toBe("Turns a customer's ledger into a variance report.");
    expect(screen.getByText("The example's own line. It's what people see in the agents list.")).toBeTruthy();
    expect(screen.getByText("Never: run commands.")).toBeTruthy();
    expect(screen.getByText("Every tool it has, except one the example rules out.")).toBeTruthy();
    expect(toasts).toEqual([]);

    press("Create agent");
    await waitFor(() => expect(createAgent).toHaveBeenCalledTimes(1));
    expect(createAgent.mock.calls[0]![0]).toMatchObject({ slug: "variance-reporter", disallowedTools: ["Bash"] });

    press("Clear it");
    expect(box("Name").value).toBe("");
    expect(box("What should it do?").value).toBe("");
    expect(screen.queryByText("Never: run commands.")).toBeNull();
  });

  it("replaces what was written, says so, and Undo brings it back", async () => {
    await open(vi.fn());

    write();
    expect(screen.getByText(/It replaces what you wrote, and Undo brings it back\./)).toBeTruthy();
    press("Ticket replies");

    expect(box("Name").value).toBe("Ticket Replier");
    expect(toasts.map((entry) => entry.message)).toEqual(["Ticket replies replaced what you wrote."]);
    act(() => toasts[0]!.undo?.());

    expect(box("Name").value).toBe("Month-end reviewer");
    expect(box("What should it do?").value).toBe(LEDGER);
    expect(screen.queryByText(/From the example/)).toBeNull();
  });
});

describe("New agent — a taken name", () => {
  it("names the agent that has it, who made it and when, links to it, and offers the next name", async () => {
    const createAgent = vi.fn().mockRejectedValueOnce(takenError("ledger-reviewer")).mockResolvedValueOnce(CREATED);
    const getByReference = vi.fn().mockResolvedValue(HOLDER);
    await open(createAgent, { agentHref: ({ slug }) => `/library/agents/acme/${slug}` }, getByReference);

    write("Ledger reviewer");
    press("Create agent");

    const panel = await screen.findByRole("alert");
    expect(panel.textContent).toBe("Acme already has Ledger reviewer. Ada Lovelace made it 3 days ago. Nothing about it changed.Open itUse Ledger reviewer 2");
    expect(getByReference).toHaveBeenCalledWith({ org: "org_acme", slug: "ledger-reviewer" });
    expect(within(panel).getByRole("link", { name: "Open it" }).getAttribute("href")).toBe("/library/agents/acme/ledger-reviewer");
    await waitFor(() => expect(document.activeElement).toBe(box("Name")));

    press("Use Ledger reviewer 2");
    expect(box("Name").value).toBe("Ledger reviewer 2");
    expect(screen.queryByRole("alert")).toBeNull();
    press("Create agent");
    await waitFor(() => expect(createAgent).toHaveBeenCalledTimes(2));
    expect(createAgent.mock.calls[1]![0]).toMatchObject({ slug: "ledger-reviewer-2" });
  });

  it("says only that the address is taken when the person can't see the agent that has it", async () => {
    await open(vi.fn().mockRejectedValue(takenError("board-notes")));

    write("Board notes");
    press("Create agent");

    expect(await screen.findByText("acme/board-notes is taken. Choose another name.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Open it" })).toBeNull();
  });

  it("offers no Open it when the host gives no address for the agent", async () => {
    await open(vi.fn().mockRejectedValue(takenError("ledger-reviewer")), {}, vi.fn().mockResolvedValue(HOLDER));

    write("Ledger reviewer");
    press("Create agent");

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Open it" })).toBeNull();
    expect(screen.getByRole("button", { name: "Use Ledger reviewer 2" })).toBeTruthy();
  });

  it("says a taken address the person wrote under it, and puts the focus there, since a new name can't free it", async () => {
    await open(vi.fn().mockRejectedValue(takenError("ledger")));

    write("Ledger reviewer");
    press("Change");
    type("Web address", "ledger");
    press("Create agent");

    expect(await screen.findByText("acme/ledger is taken. Choose another address.")).toBeTruthy();
    expect(screen.queryByText(/Choose another name/)).toBeNull();
    expect(box("Web address").getAttribute("aria-invalid")).toBe("true");
    expect(box("Name").getAttribute("aria-invalid")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(box("Web address")));
  });

  it("lets the address follow the next name when the taken one was the person's own", async () => {
    const createAgent = vi.fn().mockRejectedValueOnce(takenError("ledger")).mockResolvedValueOnce(CREATED);
    await open(createAgent, {}, vi.fn().mockResolvedValue(HOLDER));

    write("Ledger reviewer");
    press("Change");
    type("Web address", "ledger");
    press("Create agent");
    await screen.findByRole("button", { name: "Use Ledger reviewer 2" });
    press("Use Ledger reviewer 2");

    expect(box("Name").value).toBe("Ledger reviewer 2");
    press("Create agent");
    await waitFor(() => expect(createAgent).toHaveBeenCalledTimes(2));
    expect(createAgent.mock.calls[1]![0]).toMatchObject({ name: "Ledger reviewer 2", slug: "ledger-reviewer-2" });
  });

  it("reads nothing and names no one for a name given up recently", async () => {
    const getByReference = vi.fn();
    await open(vi.fn().mockRejectedValue(takenError("board-notes", true)), {}, getByReference);

    write("Board notes");
    press("Create agent");

    expect(await screen.findByText("acme/board-notes is taken. Choose another name.")).toBeTruthy();
    expect(getByReference).not.toHaveBeenCalled();
  });
});

describe("New agent — refused, or no answer", () => {
  it("says a refusal in its own words, and that nothing was made", async () => {
    await open(vi.fn().mockRejectedValue(new ConnectError("unauthorized to create agent in this organization", Code.PermissionDenied)));

    write();
    press("Create agent");

    expect(await screen.findByText("Couldn't create the agent.")).toBeTruthy();
    expect(screen.getByText("Nothing was made. What you wrote is still here.")).toBeTruthy();
    expect(box("Name").value).toBe("Month-end reviewer");
  });

  it("says it may have been made when Stigmer didn't answer, with the way to the agents list", async () => {
    await open(vi.fn().mockRejectedValue(new ConnectError("the agent service did not answer", Code.Unavailable)), { listHref: "/library/agents" });

    write();
    press("Create agent");

    expect(await screen.findByText("Stigmer didn't answer, so this may have been made.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "your agents" }).getAttribute("href")).toBe("/library/agents");
    expect(screen.getByText(/It can't make a second one: if this one was made, you'll see that the name is taken\./)).toBeTruthy();
  });
});

describe("New agent — an outcome it can't know", () => {
  it.each([
    ["the connection dropped after the request went out", new ConnectError("Failed to fetch", Code.Unknown)],
    ["the client gave up waiting", new ConnectError("deadline exceeded", Code.DeadlineExceeded)],
    ["the server failed after the request reached it", new ConnectError("internal error", Code.Internal)],
  ])("says it may have been made when %s, never that nothing was", async (_, failure) => {
    await open(vi.fn().mockRejectedValue(failure), { listHref: "/library/agents" });

    write();
    press("Create agent");

    expect(await screen.findByText("Stigmer didn't answer, so this may have been made.")).toBeTruthy();
    expect(screen.queryByText("Nothing was made. What you wrote is still here.")).toBeNull();
  });
});

describe("New agent — leaving, the full editor, and what it starts with", () => {
  it("leaves at once with nothing written, and asks first once something is", async () => {
    const { onCancel } = await open(vi.fn());

    press("Cancel");
    expect(onCancel).toHaveBeenCalledTimes(1);

    type("Name", "Month-end reviewer");
    press("Cancel");
    expect(await screen.findByText("Leave without creating?")).toBeTruthy();
    expect(screen.getByText("What you wrote isn't saved anywhere, so leaving loses it.")).toBeTruthy();
    const leave = screen.getByText("Leave without creating?").closest("dialog")!;
    expect(leave.open).toBe(true);
    press("Keep writing");
    expect(leave.open).toBe(false);
    expect(onCancel).toHaveBeenCalledTimes(1);

    press("Cancel");
    press("Leave");
    expect(onCancel).toHaveBeenCalledTimes(2);
  });

  it("opens the full editor on the brief, lists its sections, and Done brings it back", async () => {
    await open(vi.fn());

    type("What should it do?", LEDGER);
    press("Open the full editor");

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Rules")).toBeTruthy();
    expect(within(dialog).getByText(`Not created yet · ${LEDGER.length} characters`)).toBeTruthy();
    within(dialog).getAllByRole("button", { name: "Done" })[0]!.click();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("opens on an address an embedder starts it with, and sends it whatever the name", async () => {
    const createAgent = vi.fn().mockResolvedValue(CREATED);
    await open(createAgent, { initialData: { slug: "ledger-close", slugTouched: true } });

    expect(box("Web address").value).toBe("ledger-close");
    write("Month-end reviewer");
    press("Create agent");
    await waitFor(() => expect(createAgent).toHaveBeenCalledTimes(1));
    expect(createAgent.mock.calls[0]![0]).toMatchObject({ name: "Month-end reviewer", slug: "ledger-close" });
  });

  it("lists and sends the parts an embedder starts it with", async () => {
    const createAgent = vi.fn().mockResolvedValue(CREATED);
    await open(createAgent, {
      examples: [],
      initialData: {
        skillRefs: [{ org: "acme", slug: "ledger-rules" }],
        plugins: [{ org: "acme", slug: "quickbooks" }],
        mcpServers: [{ name: "ledger-api", url: "https://ledger.example.com/mcp" }],
        // A variable with no name yet is left out of what's sent.
        env: [
          { key: "LEDGER_URL", isSecret: false, description: "", optional: false },
          { key: "", isSecret: false, description: "", optional: false },
        ],
      },
    });

    expect(screen.queryByText("Or start from an example")).toBeNull();
    expect(screen.getByText("Skills: ledger-rules.")).toBeTruthy();
    expect(screen.getByText("Plugins: quickbooks.")).toBeTruthy();
    expect(screen.getByText("MCP servers: ledger-api.")).toBeTruthy();
    expect(screen.getByText("Variables: LEDGER_URL.")).toBeTruthy();

    write();
    press("Create agent");
    await waitFor(() => expect(createAgent).toHaveBeenCalledTimes(1));
    expect(createAgent.mock.calls[0]![0]).toMatchObject({
      skillRefs: [{ org: "acme", slug: "ledger-rules" }],
      plugins: [{ org: "acme", slug: "quickbooks" }],
      mcpServers: [{ name: "ledger-api", url: "https://ledger.example.com/mcp" }],
      env: { LEDGER_URL: {} },
    });
  });
});
