/**
 * Pins the web skill page's wiring around the SDK's SkillDetailView: the
 * view owns Delete (it names the agents that still use the skill and
 * offers the delete only on the server's yes), and the page says where to
 * go once it is gone, the skills list; the page's own menu holds only the
 * copies, which declare nothing (CON-01); each agent the view names links
 * to its page at its organization's slug; "Upload a new version" goes to
 * Upload skill (the view offers it only to who may upload to the
 * organization). The open file lives in the page's address (`?file=` and
 * `#L2-L3`): read from it, written back in place, and linked to. So does
 * the comparison (`?compare=1..2`): opening or closing it is a step in the
 * history and starts the file over; picking other versions replaces it. The view
 * is pinned in @stigmer/react-sdk; here it is stubbed to capture its props.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render } from "@testing-library/react";
import type { ResourceRef } from "@stigmer/client";
import type { DetailAction, SkillCompareAddress, SkillFileAddress } from "@stigmer/react-sdk";

interface ViewProps {
  org: string;
  slug: string;
  actions: DetailAction[];
  onUploadNewVersion?: () => void;
  onDeleted?: () => void;
  agentHref?: (ref: ResourceRef) => string;
  openFile?: SkillFileAddress;
  onOpenFileChange?: (address: SkillFileAddress) => void;
  fileHref?: (address: SkillFileAddress) => string;
  compare?: SkillCompareAddress | null;
  onCompareChange?: (compare: SkillCompareAddress | null) => void;
}

const page = vi.hoisted(() => ({
  view: [] as ViewProps[],
  pushed: [] as string[],
  replaced: [] as string[],
}));

vi.mock("@stigmer/react-sdk", async (importOriginal) => {
  const real = await importOriginal<typeof import("@stigmer/react-sdk")>();
  const noop = () => undefined;
  return {
    readSkillFileAddress: real.readSkillFileAddress,
    skillFileAddressHash: real.skillFileAddressHash,
    readSkillCompareAddress: real.readSkillCompareAddress,
    skillCompareParam: real.skillCompareParam,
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
  useRouter: () => ({ push: (url: string) => page.pushed.push(url), replace: (url: string) => page.replaced.push(url) }),
  useSearchParams: () => new URLSearchParams(window.location.search),
  usePathname: () => window.location.pathname,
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
  page.replaced.length = 0;
  window.history.replaceState(null, "", "/library/skills/acme/triage");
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

  it("opens the file and lines the address names, and keeps them there as they change", () => {
    // The entry as Next leaves it: its router's state, carrying its marker.
    window.history.replaceState({ __NA: true }, "", "/library/skills/acme/triage?file=references%2Faccounts.csv#L2-L3");
    render(<SkillDetailPageInner org="acme" slug="triage" />);

    expect(view().openFile).toEqual({ path: "references/accounts.csv", lines: { from: 2, to: 3 } });

    const replace = vi.spyOn(window.history, "replaceState");
    act(() => view().onOpenFileChange?.({ path: "SKILL.md", lines: { from: 7, to: 7 } }));
    // Written with no state: Next's history patch passes a state carrying its
    // own marker straight through, leaving useSearchParams on the old file.
    expect(replace.mock.calls.at(-1)?.[0]).toBeNull();
    replace.mockRestore();
    expect(window.location.search).toBe("?file=SKILL.md");
    expect(window.location.hash).toBe("#L7");
    expect(view().openFile).toEqual({ path: "SKILL.md", lines: { from: 7, to: 7 } });
    expect(view().fileHref?.({ path: "scripts/lookup_account.py" })).toBe(
      `${window.location.origin}/library/skills/acme/triage?file=scripts%2Flookup_account.py`,
    );
  });

  it("follows a hash changed from outside, as a link to other lines on the same page", () => {
    window.history.replaceState(null, "", "/library/skills/acme/triage?file=SKILL.md");
    render(<SkillDetailPageInner org="acme" slug="triage" />);
    expect(view().openFile).toEqual({ path: "SKILL.md" });

    act(() => {
      window.history.replaceState(null, "", "/library/skills/acme/triage?file=SKILL.md#L4-L5");
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(view().openFile).toEqual({ path: "SKILL.md", lines: { from: 4, to: 5 } });
  });

  it("opens the comparison the address names, and steps the history to open, change and close it", () => {
    window.history.replaceState(null, "", "/library/skills/acme/triage");
    render(<SkillDetailPageInner org="acme" slug="triage" />);
    expect(view().compare).toBeNull();

    window.history.replaceState(null, "", "/library/skills/acme/triage?file=SKILL.md");
    act(() => view().onCompareChange?.({ from: "1", to: "2" }));
    // Opening is a step in the history, and the file starts over.
    expect(page.pushed.at(-1)).toBe("/library/skills/acme/triage?compare=1..2");

    window.history.replaceState(null, "", "/library/skills/acme/triage?compare=1..2&file=SKILL.md");
    render(<SkillDetailPageInner org="acme" slug="triage" />);
    expect(view().compare).toEqual({ from: "1", to: "2" });
    act(() => view().onCompareChange?.({ from: "1", to: "3" }));
    // Other versions replace the step and keep the file.
    expect(page.replaced.at(-1)).toBe("/library/skills/acme/triage?compare=1..3&file=SKILL.md");
    act(() => view().onCompareChange?.(null));
    expect(page.pushed.at(-1)).toBe("/library/skills/acme/triage");
  });
});
