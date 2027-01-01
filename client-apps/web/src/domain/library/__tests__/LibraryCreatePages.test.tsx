/**
 * Pins the web library's create pages: each creates in the active
 * organization by its id, the way the server names every org, and on
 * completion opens the new resource at a URL whose org segment is the
 * org's slug, resolved from the id the created resource names its org by.
 * A name that is taken links to the resource that has it at the same URL.
 * The wizards, uploaders and forms themselves are pinned in @stigmer/react-sdk
 * (New agent's own gate included: whoever may not create one sees why),
 * the uploader's own gate included: the upload route, reached directly,
 * draws no upload control of its own (CON-01), so a person the server
 * would refuse sees the kit's notice that an admin installs plugins.
 */
import type { ReactNode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen } from "@testing-library/react";

type Props = Record<string, unknown>;

const page = vi.hoisted(() => ({
  org: "org_acme" as string | null,
  canCreateSkill: { allowed: true, isLoading: false },
  props: new Map<string, Props>(),
  pushed: [] as string[],
  toasts: [] as [string, string][],
}));

vi.mock("@stigmer/react-sdk", () => {
  const capture = (name: string) => (props: Props) => {
    page.props.set(name, props);
    return null;
  };
  return {
    NewAgentPage: capture("NewAgentPage"),
    CreationPicker: capture("CreationPicker"),
    ApplyManifestDialog: capture("ApplyManifestDialog"),
    PluginUploader: capture("PluginUploader"),
    RoutineForm: capture("RoutineForm"),
    SkillUploader: capture("SkillUploader"),
    // The kit's page heading, standing in with its title, words and acts.
    PageHeader: ({ title, description, actions }: { title: ReactNode; description?: ReactNode; actions?: ReactNode }) => (
      <header>
        <h1>{title}</h1>
        <p>{description}</p>
        {actions}
      </header>
    ),
    useActiveOrgId: () => page.org,
    useCanCreateSkill: () => page.canCreateSkill,
    SkillCreationDenied: () => <p>only admins upload skills</p>,
    useActiveOrgSlug: () => "acme",
    // The person's organizations: org_acme reads "acme" in a URL.
    useOrgSlugForId: () => (id: string) => (id === "org_acme" ? "acme" : id),
    useBreadcrumbOverride: () => ({ setLabel: () => undefined }),
    toast: { success: (title: string, options?: { description?: string }) => page.toasts.push([title, options?.description ?? ""]) },
  };
});

vi.mock("next/link", () => ({
  default: ({ children, href, className }: { children?: ReactNode; href: string; className?: string }) => (
    <a href={href} className={className} data-next-link>
      {children}
    </a>
  ),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: (url: string) => page.pushed.push(url) }),
  useSearchParams: () => new URLSearchParams(),
}));

import { AgentNewPage } from "../agents/AgentNewPage";
import { PluginUploadPage } from "../plugins/PluginUploadPage";
import { RoutineNewPage } from "../routines/RoutineNewPage";
import { SkillNewPage } from "../skills/SkillNewPage";

function propsOf(name: string): Props {
  const props = page.props.get(name);
  if (!props) throw new Error(`${name} was not rendered`);
  return props;
}

function call(name: string, prop: string, arg: unknown): void {
  const fn = propsOf(name)[prop] as (value: unknown) => void;
  act(() => fn(arg));
}

/** Where the page sends "Open it" when the name is taken, and the link it draws it with. */
function openIt(name: string, prop: string): HTMLElement {
  const props = propsOf(name);
  const href = (props[prop] as (ref: { org: string; slug: string }) => string)({ org: "org_acme", slug: "made" });
  const renderLink = props.renderLink as (link: { href: string; className: string; children: ReactNode }) => ReactNode;
  render(<>{renderLink({ href, className: "", children: "Open it" })}</>);
  return screen.getByRole("link", { name: "Open it" });
}

const CREATED = { metadata: { org: "org_acme", slug: "made" } };

beforeEach(() => {
  page.org = "org_acme";
  page.canCreateSkill = { allowed: true, isLoading: false };
  page.props.clear();
  page.pushed.length = 0;
  page.toasts.length = 0;
});

describe("web library create pages", () => {
  it("AgentNewPage creates in the active org id, opens the agent under the org slug, and goes back to the list", () => {
    render(<AgentNewPage />);

    expect(propsOf("NewAgentPage").org).toBe("org_acme");
    expect(propsOf("NewAgentPage").listHref).toBe("/library/agents");
    call("NewAgentPage", "onComplete", { org: "org_acme", slug: "made" });
    call("NewAgentPage", "onCancel", undefined);
    expect(page.pushed).toEqual(["/library/agents/acme/made", "/library/agents"]);
  });

  it("AgentNewPage draws nothing until an organization is active", () => {
    page.org = null;
    render(<AgentNewPage />);

    expect(page.props.has("NewAgentPage")).toBe(false);
  });

  it("AgentNewPage links a taken name to the agent that has it, under the org slug", () => {
    render(<AgentNewPage />);

    const link = openIt("NewAgentPage", "agentHref");
    expect(link.getAttribute("href")).toBe("/library/agents/acme/made");
    expect(link.hasAttribute("data-next-link")).toBe(true);
  });

  it("PluginUploadPage uploads into the active org id, names the org by slug, and opens the plugin under it", () => {
    render(<PluginUploadPage />);

    expect(screen.getByText(/installed into acme\./)).toBeTruthy();
    expect(propsOf("PluginUploader").org).toBe("org_acme");
    call("PluginUploader", "onComplete", { plugin: CREATED });
    expect(page.pushed).toEqual(["/library/plugins/acme/made"]);
  });

  it("CON-01 PluginUploadPage offers no upload of its own: the kit's uploader, which asks the server, is its only way in", () => {
    const { container } = render(<PluginUploadPage />);

    expect(page.props.get("PluginUploader")?.org).toBe("org_acme");
    expect(container.querySelectorAll("input, button, a")).toHaveLength(0);
  });

  it("RoutineNewPage creates in the active org id and opens the routine under the org slug", () => {
    render(<RoutineNewPage />);

    expect(propsOf("RoutineForm").org).toBe("org_acme");
    call("RoutineForm", "onComplete", CREATED);
    expect(page.pushed).toEqual(["/library/routines/acme/made"]);
  });

  it("RoutineNewPage links a taken name to the routine that has it, under the org slug", () => {
    render(<RoutineNewPage />);

    const link = openIt("RoutineForm", "routineHref");
    expect(link.getAttribute("href")).toBe("/library/routines/acme/made");
    expect(link.hasAttribute("data-next-link")).toBe(true);
  });

  it("RoutineNewPage returns to the routine list on cancel", () => {
    render(<RoutineNewPage />);

    call("RoutineForm", "onCancel", undefined);
    expect(page.pushed).toEqual(["/library/routines"]);
  });

  it("SkillNewPage uploads into the active org id, opens the skill under the org slug and says what the upload did", () => {
    render(<SkillNewPage />);

    expect(propsOf("SkillUploader").org).toBe("org_acme");
    const onComplete = propsOf("SkillUploader").onComplete as (skill: unknown, outcome: { title: string; detail: string }) => void;
    act(() => onComplete(CREATED, { title: "made is up", detail: "It reaches an agent once the agent names it." }));
    expect(page.pushed).toEqual(["/library/skills/acme/made"]);
    expect(page.toasts).toEqual([["made is up", "It reaches an agent once the agent names it."]]);
  });

  it("SkillNewPage widens while a file's changes are open", () => {
    render(<SkillNewPage />);
    expect(propsOf("SkillUploader").className).toBe("max-w-[768px]");
    call("SkillUploader", "onComparingChange", true);
    expect(propsOf("SkillUploader").className).toBe("max-w-[1040px]");
  });

  it("SkillNewPage returns to the skill list on cancel", () => {
    render(<SkillNewPage />);

    call("SkillUploader", "onCancel", undefined);
    expect(page.pushed).toEqual(["/library/skills"]);
  });

  it("SkillNewPage tells a member who uploads skills instead of offering the upload", () => {
    page.canCreateSkill = { allowed: false, isLoading: false };
    render(<SkillNewPage />);

    expect(screen.getByText("only admins upload skills")).toBeTruthy();
    expect(page.props.has("SkillUploader")).toBe(false);
  });

  it("SkillNewPage shows nothing while it asks whether the caller may upload", () => {
    page.canCreateSkill = { allowed: false, isLoading: true };
    render(<SkillNewPage />);

    expect(screen.queryByText("only admins upload skills")).toBeNull();
    expect(page.props.has("SkillUploader")).toBe(false);
  });
});

