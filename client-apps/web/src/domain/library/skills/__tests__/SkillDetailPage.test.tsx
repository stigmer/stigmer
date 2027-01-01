/**
 * Pins the web skill page's wiring around the SDK's SkillDetailView: the
 * view owns Delete (it names the agents that still use the skill and
 * offers the delete only on the server's yes), and the page says where to
 * go once it is gone, the skills list; the page's own menu holds only the
 * copies, which declare nothing (CON-01); each agent the view names links
 * to its page at its organization's slug; "Upload a new version" goes to
 * Upload skill (the view offers it only to who may upload to the
 * organization). The view is pinned in @stigmer/react-sdk; here it is
 * stubbed to capture its props.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render } from "@testing-library/react";
import type { ResourceRef } from "@stigmer/client";
import type { DetailAction } from "@stigmer/react-sdk";

interface ViewProps {
  org: string;
  slug: string;
  actions: DetailAction[];
  onUploadNewVersion?: () => void;
  onDeleted?: () => void;
  agentHref?: (ref: ResourceRef) => string;
}

const page = vi.hoisted(() => ({
  view: [] as ViewProps[],
  pushed: [] as string[],
}));

vi.mock("@stigmer/react-sdk", () => {
  const noop = () => undefined;
  return {
    SkillDetailView: (props: ViewProps) => {
      page.view.push(props);
      return null;
    },
    useCopyResource: () => ({ copyId: noop, copyQualifiedSlug: noop }),
    useBreadcrumbOverride: () => ({ setLabel: noop }),
    useOrgSlugForId: () => (id: string) => ({ org_acme: "acme", org_shared: "shared-team" })[id] ?? id,
  };
});

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: (url: string) => page.pushed.push(url) }),
}));

vi.mock("@/domain/library/library-navigation", () => ({
  useLibraryNavigation: () => ({ navigateToDetail: () => undefined }),
  useRouteDetailYieldsToOverlay: () => false,
}));

import { SkillDetailPageInner } from "../SkillDetailPage";

function view(): ViewProps {
  const props = page.view.at(-1);
  expect(props, "SkillDetailView was never rendered").toBeDefined();
  return props!;
}

beforeEach(() => {
  page.view.length = 0;
  page.pushed.length = 0;
});

describe("web SkillDetailPageInner", () => {
  it("sends Upload a new version to the Upload skill page", () => {
    render(<SkillDetailPageInner org="acme" slug="triage" />);

    act(() => view().onUploadNewVersion?.());
    expect(page.pushed).toEqual(["/library/skills/new"]);
  });

  it("CON-01 leaves Delete to the view, and its own copies declare nothing", () => {
    render(<SkillDetailPageInner org="acme" slug="triage" />);

    const declared = Object.fromEntries(view().actions.map((action) => [action.id, action.requires ?? null]));
    expect(declared).toEqual({ "copy-id": null, "copy-slug": null });
    expect(view().onDeleted).toBeTypeOf("function");
  });

  it("returns to the skills list once the view has deleted the skill", () => {
    render(<SkillDetailPageInner org="acme" slug="triage" />);

    act(() => view().onDeleted?.());
    expect(page.pushed).toEqual(["/library/skills"]);
  });

  it("links each agent the view names at its organization's slug", () => {
    render(<SkillDetailPageInner org="acme" slug="triage" />);

    expect(view().agentHref?.({ org: "org_shared", slug: "variance-reporter" } as ResourceRef)).toBe(
      "/library/agents/shared-team/variance-reporter",
    );
    expect(view().agentHref?.({ slug: "ledger-reviewer" } as ResourceRef)).toBe("/library/agents/acme/ledger-reviewer");
  });
});
