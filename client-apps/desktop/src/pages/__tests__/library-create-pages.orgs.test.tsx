/**
 * Pins how the desktop pages that create or install a resource name
 * organizations: the SDK creator (wizard, form, uploader, catalogue) is
 * handed the active organization's id, the page's own prose shows the active
 * organization's slug, and on completion the page opens the new resource at
 * a URL carrying the slug of the organization the server put it in; a name
 * that is taken links to the resource that has it at the same URL. The
 * creators are pinned in @stigmer/react-sdk, the uploader's own gate
 * included: the upload route, reached directly, draws no upload control of
 * its own (CON-01), so a person the server would refuse sees the kit's
 * notice that an admin installs plugins.
 */
import type { ComponentType, ReactNode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

const page = vi.hoisted(() => ({
  // The server's answer to "may this person create an agent here?".
  canCreate: { allowed: true, isLoading: false },
  canCreateSkill: { allowed: true, isLoading: false },
  props: {} as Record<string, Record<string, unknown>[]>,
}));

vi.mock("@stigmer/react-sdk", () => {
  const capture = (name: string) => (props: Record<string, unknown>) => {
    (page.props[name] ??= []).push(props);
    return null;
  };
  const noop = () => undefined;
  return {
    AgentCreationWizard: capture("AgentCreationWizard"),
    CreationPicker: capture("CreationPicker"),
    RoutineForm: capture("RoutineForm"),
    SkillUploader: capture("SkillUploader"),
    PluginUploader: capture("PluginUploader"),
    MarketplaceCatalog: capture("MarketplaceCatalog"),
    PageHeader: ({ title, description }: { title: string; description?: string }) => (
      <header>
        <h1>{title}</h1>
        <p>{description}</p>
      </header>
    ),
    ApplyManifestDialog: () => null,
    AGENT_TEMPLATES: [],
    toast: { success: noop, error: noop },
    useBreadcrumbOverride: () => ({ setLabel: noop }),
    useActiveOrgId: () => "org_acme",
    useCanCreateAgent: () => page.canCreate,
    useCanCreateSkill: () => page.canCreateSkill,
    SkillCreationDenied: () => <p>only admins upload skills</p>,
    AgentCreationDenied: () => <p>only admins create agents</p>,
    useActiveOrgSlug: () => "acme",
    // The person's organizations: the active one and a second one, so a
    // completion proves it resolves the created resource's own org.
    useOrgSlugForId: () => (id: string) =>
      ({ org_acme: "acme", org_shared: "shared-team" })[id] ?? id,
  };
});

import AgentNewPage from "../library/AgentNewPage";
import RoutineNewPage from "../library/RoutineNewPage";
import SkillNewPage from "../library/SkillNewPage";
import PluginUploadPage from "../library/PluginUploadPage";
import MarketplacePage from "../marketplace/MarketplacePage";

function LocationProbe() {
  return <span data-testid="location">{useLocation().pathname}</span>;
}

function renderPage(Page: ComponentType, entry = "/create") {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="*" element={<Page />} />
      </Routes>
      <LocationProbe />
    </MemoryRouter>,
  );
}

/** The latest props a captured SDK component rendered with. */
function last<T>(name: string): T {
  const calls = page.props[name] ?? [];
  expect(calls.length, `${name} was never rendered`).toBeGreaterThan(0);
  return calls.at(-1) as T;
}

function location(): string | null {
  return screen.getByTestId("location").textContent;
}

interface Creator<R> {
  org: string;
  onComplete: (result: R) => void;
}

/** What a form is given to send "Open it" somewhere when the name is taken. */
type TakenLink = { renderLink: (link: { href: string; className: string; children: ReactNode }) => ReactNode } & Record<
  string,
  (ref: { org: string; slug: string }) => string
>;

/** Follows "Open it" as the page draws it, and answers where the router lands. */
function follow(link: Pick<TakenLink, "renderLink">, href: string): string | null {
  const { unmount } = render(
    <MemoryRouter>
      {link.renderLink({ href, className: "", children: "Open it" })}
      <span data-testid="landed">
        <LocationProbe />
      </span>
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole("link", { name: "Open it" }));
  const landed = screen.getByTestId("landed").textContent;
  unmount();
  return landed;
}

type MetadataResult = { metadata?: { org?: string; slug?: string } };

const SHARED = { org: "org_shared", slug: "made" };

beforeEach(() => {
  page.canCreate = { allowed: true, isLoading: false };
  page.canCreateSkill = { allowed: true, isLoading: false };
  page.props = {};
});

describe("desktop AgentNewPage — organizations", () => {
  it("creates in the active org by id and opens the agent at its org's slug", () => {
    renderPage(AgentNewPage, "/library/agents/new");

    act(() => last<{ onSelect: (path: { kind: string }) => void }>("CreationPicker").onSelect({ kind: "scratch" }));
    const wizard = last<Creator<{ org: string; slug: string }>>("AgentCreationWizard");
    expect(wizard.org).toBe("org_acme");

    act(() => wizard.onComplete(SHARED));

    expect(location()).toBe("/library/agents/shared-team/made");
  });

  it("links a taken name to the agent that has it, at its org's slug", () => {
    renderPage(AgentNewPage, "/library/agents/new");
    act(() => last<{ onSelect: (path: { kind: string }) => void }>("CreationPicker").onSelect({ kind: "scratch" }));

    const wizard = last<TakenLink>("AgentCreationWizard");
    expect(follow(wizard, wizard.agentHref!(SHARED))).toBe("/library/agents/shared-team/made");
  });
});

describe("desktop RoutineNewPage — organizations", () => {
  it("creates in the active org by id and opens the routine at its org's slug", () => {
    renderPage(RoutineNewPage);

    const form = last<Creator<MetadataResult>>("RoutineForm");
    expect(form.org).toBe("org_acme");

    act(() => form.onComplete({ metadata: SHARED }));

    expect(location()).toBe("/library/routines/shared-team/made");
  });

  it("links a taken name to the routine that has it, at its org's slug", () => {
    renderPage(RoutineNewPage);

    const form = last<TakenLink>("RoutineForm");
    expect(follow(form, form.routineHref!(SHARED))).toBe("/library/routines/shared-team/made");
  });

  it("returns to the routine list on cancel", () => {
    renderPage(RoutineNewPage);
    act(() => last<{ onCancel: () => void }>("RoutineForm").onCancel());
    expect(location()).toBe("/library/routines");
  });
});

describe("desktop SkillNewPage — organizations", () => {
  it("uploads into the active org by id and opens the skill at its org's slug", () => {
    renderPage(SkillNewPage);

    const uploader = last<Creator<MetadataResult>>("SkillUploader");
    expect(uploader.org).toBe("org_acme");

    act(() => uploader.onComplete({ metadata: SHARED }));

    expect(location()).toBe("/library/skills/shared-team/made");
  });

  it("returns to the skill list on cancel", () => {
    renderPage(SkillNewPage);
    act(() => last<{ onCancel: () => void }>("SkillUploader").onCancel());
    expect(location()).toBe("/library/skills");
  });

  it("tells a member who uploads skills instead of offering the upload", () => {
    page.canCreateSkill = { allowed: false, isLoading: false };
    renderPage(SkillNewPage);

    expect(screen.getByText("only admins upload skills")).toBeTruthy();
  });

  it("shows nothing while it asks whether the caller may upload", () => {
    page.canCreateSkill = { allowed: false, isLoading: true };
    renderPage(SkillNewPage);

    expect(screen.queryByText("only admins upload skills")).toBeNull();
    expect(page.props.SkillUploader).toBeUndefined();
  });
});

describe("desktop PluginUploadPage — organizations", () => {
  it("names the active org by slug, uploads by id and opens the plugin at its org's slug", () => {
    renderPage(PluginUploadPage);

    expect(screen.getByText(/installed into acme\./)).toBeTruthy();
    const uploader = last<Creator<{ plugin: MetadataResult }>>("PluginUploader");
    expect(uploader.org).toBe("org_acme");

    act(() => uploader.onComplete({ plugin: { metadata: SHARED } }));

    expect(location()).toBe("/library/plugins/shared-team/made");
  });
});

describe("desktop PluginUploadPage — who may upload", () => {
  it("CON-01 offers no upload of its own: the kit's uploader, which asks the server, is its only way in", () => {
    const { container } = renderPage(PluginUploadPage);

    expect(page.props.PluginUploader).toHaveLength(1);
    expect(container.querySelectorAll("input, button, a")).toHaveLength(0);
  });
});

describe("desktop MarketplacePage — organizations", () => {
  it("names the active org by slug, installs by id and opens the plugin at its org's slug", () => {
    renderPage(MarketplacePage);

    expect(screen.getByRole("heading", { level: 1, name: "Marketplace" })).toBeTruthy();
    expect(screen.getByText(/^Plugins for acme's agents:/)).toBeTruthy();
    const catalog = last<{ org: string; onInstalled: (r: { plugin: MetadataResult }) => void }>("MarketplaceCatalog");
    expect(catalog.org).toBe("org_acme");

    act(() => catalog.onInstalled({ plugin: { metadata: SHARED } }));

    expect(location()).toBe("/library/plugins/shared-team/made");
  });
});

describe("desktop AgentNewPage — who may create agents", () => {
  it("shows who can create agents instead of the wizard to someone the server would refuse", () => {
    page.canCreate = { allowed: false, isLoading: false };
    renderPage(AgentNewPage, "/library/agents/new");

    expect(screen.getByText("only admins create agents")).toBeTruthy();
    expect(page.props.AgentCreationWizard).toBeUndefined();
    expect(page.props.CreationPicker).toBeUndefined();
  });

  it("shows nothing while the answer is pending", () => {
    page.canCreate = { allowed: false, isLoading: true };
    renderPage(AgentNewPage, "/library/agents/new");

    expect(screen.queryByText("only admins create agents")).toBeNull();
    expect(page.props.AgentCreationWizard).toBeUndefined();
  });
});
