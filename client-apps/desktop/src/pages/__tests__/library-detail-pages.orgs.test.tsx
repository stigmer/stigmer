/**
 * Pins how the desktop detail pages for plugins and routines name
 * organizations, and which acts the skill page offers. A resource a page
 * links to (the agent a plugin was added to, a routine's agent) names its
 * organization by id; the page opens it at a URL carrying that
 * organization's slug. A plugin's "Start a chat" opens the launcher with
 * the plugin named. A skill's "Upload a new version" goes to Upload
 * skill; its Delete is the view's own, and the page returns to the skills
 * list once the skill is gone; the agents it names link at their
 * organization's slug. The views are pinned in @stigmer/react-sdk.
 */
import type { ComponentType } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

interface Ref {
  org: string;
  slug: string;
}

const page = vi.hoisted(() => ({
  props: {} as Record<string, Record<string, unknown>[]>,
}));

vi.mock("@stigmer/react-sdk", async (importOriginal) => {
  const real = await importOriginal<typeof import("@stigmer/react-sdk")>();
  const capture = (name: string) => (props: Record<string, unknown>) => {
    (page.props[name] ??= []).push(props);
    return null;
  };
  const noop = () => undefined;
  return {
    readSkillFileAddress: real.readSkillFileAddress,
    skillFileAddressHash: real.skillFileAddressHash,
    readSkillCompareAddress: real.readSkillCompareAddress,
    skillCompareParam: real.skillCompareParam,
    PluginDetailView: capture("PluginDetailView"),
    SkillDetailView: capture("SkillDetailView"),
    RoutineDetailView: capture("RoutineDetailView"),
    EditResourceYamlDialog: () => null,
    ConfirmDialog: () => null,
    useCopyResource: () => ({ copyId: noop, copyQualifiedSlug: noop }),
    useConfirmAction: () => ({ confirmState: null, confirm: noop, handleConfirm: noop, handleCancel: noop }),
    useDeleteResource: () => ({ deleteResource: noop, isDeleting: false }),
    useExportResource: () => ({ copyYaml: noop, copyJson: noop, downloadYaml: noop }),
    useBreadcrumbOverride: () => ({ setLabel: noop }),
    useResolveRunSession: () => ({ sessionId: null }),
    useActiveOrgId: () => "org_acme",
    // The person's organizations: the active one and a second one, so a
    // link proves it resolves the linked resource's own org.
    useOrgSlugForId: () => (id: string) =>
      ({ org_acme: "acme", org_shared: "shared-team" })[id] ?? id,
  };
});

import PluginDetailPage from "../library/PluginDetailPage";
import SkillDetailPage from "../library/SkillDetailPage";
import RoutineDetailPage from "../library/RoutineDetailPage";

function LocationProbe() {
  const { pathname, search } = useLocation();
  return (
    <>
      <span data-testid="location">{pathname}</span>
      <span data-testid="search">{search}</span>
    </>
  );
}

function renderDetail(Page: ComponentType) {
  return render(
    <MemoryRouter initialEntries={["/library/thing/acme/current"]}>
      <Routes>
        <Route path="/library/thing/:org/:slug" element={<Page />} />
        <Route path="*" element={null} />
      </Routes>
      <LocationProbe />
    </MemoryRouter>,
  );
}

/** The latest props a captured SDK view rendered with. */
function last<T>(name: string): T {
  const calls = page.props[name] ?? [];
  expect(calls.length, `${name} was never rendered`).toBeGreaterThan(0);
  return calls.at(-1) as T;
}

function location(): string | null {
  return screen.getByTestId("location").textContent;
}

const SHARED: Ref = { org: "org_shared", slug: "linked" };

beforeEach(() => {
  page.props = {};
});

describe("desktop PluginDetailPage — organizations", () => {
  type PluginView = Record<"onAgentClick" | "onStartChat", (ref: Ref) => void>;

  it("opens the agent the plugin was added to at its org's slug", () => {
    renderDetail(PluginDetailPage);

    act(() => last<PluginView>("PluginDetailView").onAgentClick(SHARED));

    expect(location()).toBe("/library/agents/shared-team/linked");
  });

  it("starts a chat on the launcher with the plugin named", () => {
    renderDetail(PluginDetailPage);

    act(() => last<PluginView>("PluginDetailView").onStartChat(SHARED));

    expect(location()).toBe("/");
    expect(new URLSearchParams(screen.getByTestId("search").textContent ?? "").get("plugin")).toBe("org_shared/linked");
  });
});

describe("desktop SkillDetailPage — who is offered each act", () => {
  it("CON-01 leaves Delete to the view, and its own copies declare nothing", () => {
    renderDetail(SkillDetailPage);

    const view = last<{ actions: Array<{ id: string; requires?: string }>; onDeleted?: () => void }>("SkillDetailView");
    expect(Object.fromEntries(view.actions.map((action) => [action.id, action.requires ?? null]))).toEqual({
      "copy-id": null,
      "copy-slug": null,
    });
    expect(view.onDeleted).toBeTypeOf("function");
  });

  it("returns to the skills list once the view has deleted the skill", () => {
    renderDetail(SkillDetailPage);

    act(() => last<{ onDeleted: () => void }>("SkillDetailView").onDeleted());

    expect(location()).toBe("/library/skills");
  });
});

describe("desktop SkillDetailPage — organizations", () => {
  it("sends Upload a new version to the Upload skill page", () => {
    renderDetail(SkillDetailPage);

    act(() => last<{ onUploadNewVersion: () => void }>("SkillDetailView").onUploadNewVersion());

    expect(location()).toBe("/library/skills/new");
  });

  it("links each agent the skill names at its organization's slug", () => {
    renderDetail(SkillDetailPage);

    const agentHref = last<{ agentHref: (ref: Ref) => string }>("SkillDetailView").agentHref;
    expect(agentHref({ org: "org_shared", slug: "variance-reporter" })).toBe("/library/agents/shared-team/variance-reporter");
  });
});

describe("desktop RoutineDetailPage — organizations", () => {
  it("opens the routine's agent at its org's slug", () => {
    renderDetail(RoutineDetailPage);

    act(() =>
      last<{ onNavigateToAgent: (org: string, slug: string) => void }>("RoutineDetailView").onNavigateToAgent(
        "org_shared",
        "linked",
      ),
    );

    expect(location()).toBe("/library/agents/shared-team/linked");
  });
});

describe("desktop RoutineDetailPage — its own slug", () => {
  type RoutineView = {
    onResourceLoad: (routine: { metadata: { name: string; slug: string } }) => void;
    onRenamed: (routine: { metadata?: { slug: string } }) => void;
  };

  it("moves the route to the slug the loaded routine answers to now, and to the one a rename gave it", () => {
    renderDetail(RoutineDetailPage);

    act(() => last<RoutineView>("RoutineDetailView").onResourceLoad({ metadata: { name: "Nightly", slug: "nightly" } }));
    expect(location()).toBe("/library/routines/acme/nightly");

    act(() => last<RoutineView>("RoutineDetailView").onRenamed({ metadata: { slug: "nightly-digest" } }));
    expect(location()).toBe("/library/routines/acme/nightly-digest");
  });

  it("lands on the routine list after a delete", () => {
    renderDetail(RoutineDetailPage);
    act(() => last<{ onDeleted: () => void }>("RoutineDetailView").onDeleted());
    expect(location()).toBe("/library/routines");
  });
});
