/**
 * The New agent wizard makes a new agent and never replaces one:
 *
 *   - the hook and the wizard call `create`, never `apply`, which updates
 *     the agent that has the name;
 *   - a taken name takes the person back to the first step with everything
 *     they typed, says so under the name (under the slug when they wrote the
 *     slug themselves, since a new name would not change it), puts the focus
 *     there, and links to the agent that has it; step three never shows it;
 *   - editing the name or slug clears the sentence, and Create works again;
 *   - a wizard started from a template has the slug its name makes, so the
 *     first step, the review, the sentence and the link all name the agent;
 *   - any other refusal stays on step three.
 *
 * The second step stands in: it reads the plugin and skill lists, which none
 * of this is about.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { create } from "@bufbuild/protobuf";
import { Code } from "@connectrpc/connect";
import { StigmerError } from "@stigmer/client";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { StigmerContext } from "@stigmer/react-core";
import { FetchCacheContext } from "@stigmer/react-core/internal";
import { AgentCreationWizard, type AgentCreationWizardProps } from "../AgentCreationWizard";
import { agentInstructionsError, agentSlugError } from "../steps/IdentityStep";
import { useCreateAgent } from "../useCreateAgent";
import { AGENT_TEMPLATES } from "../../resource-creation/templates/agent-templates";

vi.mock("../steps/CapabilitiesStep.js", () => ({ CapabilitiesStep: () => <p>capabilities step</p> }));
// The person's organizations: org_acme reads "acme".
vi.mock("../../organization/useOrgRefs.js", () => ({ useOrgSlugForId: () => (id: string) => (id === "org_acme" ? "acme" : id) }));

const CREATED = create(AgentSchema, { metadata: { id: "agt_new", org: "org_acme", slug: "variance-reporter", name: "Variance Reporter" } });

/** The server's own refusal of a taken name, id and all. */
function taken(slug = "variance-reporter") {
  return new StigmerError("already-exists", `Agent already exists: slug '${slug}' in org 'acme' (id: agt_01example)`, Code.AlreadyExists);
}

function clientWith(createAgent: ReturnType<typeof vi.fn>) {
  return {
    agent: { create: createAgent, apply: vi.fn() },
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

/** Opens the wizard on its first step. */
async function open(createAgent: ReturnType<typeof vi.fn>, props: Partial<AgentCreationWizardProps> = {}) {
  const client = clientWith(createAgent);
  const onComplete = vi.fn();
  render(<AgentCreationWizard org="org_acme" onComplete={onComplete} {...props} />, { wrapper: wrapper(client) });
  await screen.findByLabelText("Name");
  return { client, onComplete };
}

const VALID_INSTRUCTIONS = "Report each account against its budget.";

/** From the first step to the review, then Create agent. */
async function pressThrough() {
  press("Next");
  await screen.findByText("capabilities step");
  press("Next");
  await screen.findByText("Check what you made, then create it.");
  press("Create agent");
}

afterEach(cleanup);

describe("useCreateAgent", () => {
  it("creates, never applies, and returns the agent made", async () => {
    const createAgent = vi.fn().mockResolvedValue(CREATED);
    const client = clientWith(createAgent);
    const { result } = renderHook(() => useCreateAgent(), { wrapper: wrapper(client) });

    const input = { name: "Variance Reporter", org: "org_acme" };
    let returned: unknown;
    await act(async () => {
      returned = await result.current.create(input);
    });

    expect(createAgent).toHaveBeenCalledWith(input);
    expect(client.agent.apply).not.toHaveBeenCalled();
    expect(returned).toBe(CREATED);
  });

  it("hands a taken name back as the refusal it is", async () => {
    const refusal = taken();
    const client = clientWith(vi.fn().mockRejectedValue(refusal));
    const { result } = renderHook(() => useCreateAgent(), { wrapper: wrapper(client) });

    await act(async () => {
      await expect(result.current.create({ name: "Variance Reporter", org: "org_acme" })).rejects.toBe(refusal);
    });
    expect(result.current.error).toBe(refusal);
    expect(client.agent.apply).not.toHaveBeenCalled();
  });
});

describe("AgentCreationWizard — a name that is taken", () => {
  it("returns to the name with everything kept, says it there, and puts the focus on it", async () => {
    const { client, onComplete } = await open(vi.fn().mockRejectedValue(taken()));
    type("Name", "Variance Reporter");
    type("Description", "Reads the ledger");
    type("Instructions", "Report each account against its budget.");
    await pressThrough();

    const said = await screen.findByText("acme already has an agent named variance-reporter.");
    const name = box("Name");
    expect(name.getAttribute("aria-describedby")).toBe(said.id);
    expect(name.getAttribute("aria-invalid")).toBe("true");
    expect(box("Slug").getAttribute("aria-invalid")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(name));

    expect(name.value).toBe("Variance Reporter");
    expect(box("Description").value).toBe("Reads the ledger");
    expect(box("Instructions").value).toBe("Report each account against its budget.");

    expect(client.agent.apply).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
  });

  it("says it under the slug when the person wrote the slug, since a new name would not change it", async () => {
    await open(vi.fn().mockRejectedValue(taken("ledger-watch")));
    type("Name", "Variance Reporter");
    type("Slug", "ledger-watch");
    type("Instructions", VALID_INSTRUCTIONS);
    await pressThrough();

    const said = await screen.findByText("acme already has an agent named ledger-watch.");
    expect(box("Slug").getAttribute("aria-describedby")).toBe(said.id);
    expect(box("Slug").getAttribute("aria-invalid")).toBe("true");
    expect(box("Name").getAttribute("aria-invalid")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(box("Slug")));
  });

  it("says it under the name when the person emptied the slug, since the name then makes it", async () => {
    await open(vi.fn().mockRejectedValue(taken()));
    type("Name", "Variance Reporter");
    type("Slug", "");
    type("Instructions", VALID_INSTRUCTIONS);
    await pressThrough();

    const said = await screen.findByText("acme already has an agent named variance-reporter.");
    expect(box("Name").getAttribute("aria-describedby")).toBe(said.id);
  });

  it("clears once the name changes, and Create then makes the agent", async () => {
    const createAgent = vi.fn().mockRejectedValueOnce(taken()).mockResolvedValue(CREATED);
    const { onComplete } = await open(createAgent);
    type("Name", "Variance Reporter");
    type("Instructions", VALID_INSTRUCTIONS);
    await pressThrough();
    await screen.findByText(/already has an agent named/);

    type("Name", "Variance Reporter 2");
    expect(screen.queryByText(/already has an agent named/)).toBeNull();
    expect(box("Name").getAttribute("aria-invalid")).toBeNull();

    await pressThrough();
    await waitFor(() => expect(onComplete).toHaveBeenCalled());
    expect(createAgent.mock.calls[1]![0]).toMatchObject({ name: "Variance Reporter 2", slug: "variance-reporter-2" });
  });

  it("keeps the sentence while another field changes", async () => {
    await open(vi.fn().mockRejectedValue(taken()));
    type("Name", "Variance Reporter");
    type("Instructions", VALID_INSTRUCTIONS);
    await pressThrough();
    await screen.findByText(/already has an agent named/);

    type("Description", "Reads the ledger");
    expect(screen.getByText(/already has an agent named/)).toBeTruthy();
  });

  it("links to the agent that has the name, by the host's address for it", async () => {
    const agentHref = vi.fn(({ org, slug }) => `/agents/${org}/${slug}`);
    await open(vi.fn().mockRejectedValue(taken()), { agentHref });
    type("Name", "Variance Reporter");
    type("Instructions", VALID_INSTRUCTIONS);
    await pressThrough();

    expect((await screen.findByRole("link", { name: "Open it" })).getAttribute("href")).toBe("/agents/org_acme/variance-reporter");
  });

  it("offers no link without an address", async () => {
    await open(vi.fn().mockRejectedValue(taken()));
    type("Name", "Variance Reporter");
    type("Instructions", VALID_INSTRUCTIONS);
    await pressThrough();

    await screen.findByText(/already has an agent named/);
    expect(screen.queryByRole("link", { name: "Open it" })).toBeNull();
  });
});

describe("AgentCreationWizard — started from a template", () => {
  const template = AGENT_TEMPLATES.find((each) => each.data.name === "Variance Reporter");

  it("has the slug its name makes, on the first step and in the review", async () => {
    const createAgent = vi.fn().mockResolvedValue(CREATED);
    const { onComplete } = await open(createAgent, { initialData: template?.data });
    expect(box("Slug").value).toBe("variance-reporter");
    press("Next");
    press("Next");
    await screen.findByText("Check what you made, then create it.");
    expect(screen.getByText("variance-reporter")).toBeTruthy();
    press("Create agent");
    await waitFor(() => expect(onComplete).toHaveBeenCalled());
  });

  it("names the agent that has the template's name, and links to it", async () => {
    await open(vi.fn().mockRejectedValue(taken()), {
      initialData: template?.data,
      agentHref: ({ org, slug }) => `/agents/${org}/${slug}`,
    });
    await pressThrough();

    await screen.findByText("acme already has an agent named variance-reporter.");
    expect(screen.getByRole("link", { name: "Open it" }).getAttribute("href")).toBe("/agents/org_acme/variance-reporter");
  });

  it("keeps a slug the starting data gives", async () => {
    await open(vi.fn(), { initialData: { name: "Variance Reporter", slug: "ledger-watch", slugTouched: true } });
    expect(box("Slug").value).toBe("ledger-watch");
  });
});

describe("AgentCreationWizard — any other refusal", () => {
  it("stays on the review, above Create", async () => {
    await open(vi.fn().mockRejectedValue(new StigmerError("unavailable", "the agent store did not answer", Code.Unavailable)));
    type("Name", "Variance Reporter");
    type("Instructions", VALID_INSTRUCTIONS);
    await pressThrough();

    expect(await screen.findByText("Couldn't create the agent.")).toBeTruthy();
    expect(screen.getByText("Check what you made, then create it.")).toBeTruthy();
  });
});

describe("AgentCreationWizard — identity validation", () => {
  const nextButton = () => screen.getByRole("button", { name: "Next" }) as HTMLButtonElement;

  it("blocks empty instructions and explains under Instructions", async () => {
    await open(vi.fn());
    expect(nextButton().disabled).toBe(true);
    expect(screen.queryByText("Write at least 10 characters.")).toBeNull();

    type("Name", "Ledger reviewer");
    const err = screen.getByText("Write at least 10 characters.");
    const instructions = box("Instructions");
    expect(instructions.getAttribute("aria-invalid")).toBe("true");
    expect(instructions.getAttribute("aria-describedby")).toBe(err.id);
    expect(nextButton().disabled).toBe(true);
  });

  it("blocks instructions shorter than 10 characters and allows 10 or more", async () => {
    await open(vi.fn());
    type("Name", "Ledger reviewer");
    type("Instructions", "123456789");

    const err = screen.getByText("Write at least 10 characters.");
    expect(box("Instructions").getAttribute("aria-invalid")).toBe("true");
    expect(box("Instructions").getAttribute("aria-describedby")).toBe(err.id);
    expect(nextButton().disabled).toBe(true);

    type("Instructions", "1234567890");
    expect(screen.queryByText("Write at least 10 characters.")).toBeNull();
    expect(box("Instructions").getAttribute("aria-invalid")).toBeNull();
    expect(nextButton().disabled).toBe(false);

    press("Next");
    expect(await screen.findByText("capabilities step")).toBeTruthy();
  });

  it.each([
    { name: "2026 budget", fixedSlug: "budget-2026" },
    { name: "A", fixedSlug: "agent-a" },
    { name: "सहायक", fixedSlug: "hindi-helper" },
  ])("flags $name under Slug and lets the person fix the slug while keeping the name", async ({ name, fixedSlug }) => {
    const createAgent = vi.fn().mockResolvedValue(CREATED);
    const { onComplete } = await open(createAgent);
    type("Name", name);
    type("Instructions", VALID_INSTRUCTIONS);

    const err = screen.getByText(/starts with a letter; small letters, numbers and hyphens/i);
    const slug = box("Slug");
    expect(slug.getAttribute("aria-invalid")).toBe("true");
    expect(slug.getAttribute("aria-describedby")).toBe(err.id);
    expect(nextButton().disabled).toBe(true);

    type("Slug", fixedSlug);
    expect(box("Name").value).toBe(name);
    expect(box("Slug").getAttribute("aria-invalid")).toBeNull();
    expect(nextButton().disabled).toBe(false);

    await pressThrough();
    await waitFor(() => expect(onComplete).toHaveBeenCalled());
    expect(createAgent.mock.calls[0]![0]).toMatchObject({ name, slug: fixedSlug });
  });

  it("matches the contract slug length and edge rules", () => {
    expect(agentSlugError({ name: "", slug: "" })).toBeNull();
    expect(agentSlugError({ name: "AB", slug: "ab" })).toBeNull();
    expect(agentSlugError({ name: "Long", slug: "a".repeat(63) })).toBeNull();
    expect(agentSlugError({ name: "Too long", slug: "a".repeat(64) })).toMatch(/starts with a letter/);
    expect(agentSlugError({ name: "Bad end", slug: "ab-" })).toMatch(/starts with a letter/);
    expect(agentSlugError({ name: "Leading digit", slug: "2ab" })).toMatch(/starts with a letter/);
    expect(agentInstructionsError("123456789")).toBe("Write at least 10 characters.");
    expect(agentInstructionsError("1234567890")).toBeNull();
  });
});
