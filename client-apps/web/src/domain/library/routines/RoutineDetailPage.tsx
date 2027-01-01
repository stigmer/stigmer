"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { Routine } from "@stigmer/apis/ai/stigmer/agentic/routine/v1/api_pb";
import { RoutineDetailView, useBreadcrumbOverride } from "@stigmer/react-sdk";
import {
  useLibraryNavigation,
  useRouteDetailYieldsToOverlay,
} from "@/domain/library/library-navigation";
import { useRunNavigation } from "@/domain/runs/run-navigation";
import { useStaticRouteParam } from "@/domain/_shared/hooks/useStaticRouteParam";
import { renderJourneyLink } from "@/domain/journey/journey-links";

interface RoutineDetailPageInnerProps {
  readonly org: string;
  readonly slug: string;
}

/**
 * Thin shell for the static-export prerender: `useSearchParams()` suspends
 * where there is no URL to read, so the page body sits inside a `Suspense`
 * boundary, as the agent page and the OAuth callback page do.
 */
export function RoutineDetailPageInner(props: RoutineDetailPageInnerProps) {
  return (
    <Suspense fallback={null}>
      <RoutineDetailPageContent {...props} />
    </Suspense>
  );
}

/**
 * Thin shell around the SDK's `RoutineDetailView` (which owns the full
 * action set — trigger, resume, enable/disable, inline editing, YAML,
 * delete): the page contributes only breadcrumb label sync, tab
 * deep-linking, and the navigation seams.
 */
function RoutineDetailPageContent({
  org,
  slug,
}: RoutineDetailPageInnerProps) {
  const router = useRouter();
  const { setLabel } = useBreadcrumbOverride();
  const { navigateToDetail, canonicalSlug } = useLibraryNavigation();
  const { navigateToRun } = useRunNavigation();

  // The `?tab=` deep link (e.g. `?tab=history` from a cross-surface link),
  // read through `useSearchParams()` as the agent page reads its own: the
  // router's query re-renders the page when a same-page link changes only
  // the query, where `window.location` during render never saw it. Tab
  // state stays local after landing: a `?tab=` not seen before moves the
  // tab (set during render, as React allows for a component's own state),
  // and a tab the person picks later stays.
  const searchParams = useSearchParams();
  const linkedTab = searchParams.get("tab") ?? undefined;
  const [activeTab, setActiveTab] = useState<string>(
    () => linkedTab ?? "overview",
  );
  const [seenLinkedTab, setSeenLinkedTab] = useState(linkedTab);
  if (linkedTab !== seenLinkedTab) {
    setSeenLinkedTab(linkedTab);
    setActiveTab(linkedTab ?? "overview");
  }
  const handleTabChange = useCallback(
    (tab: string) => {
      setActiveTab(tab);
      setSeenLinkedTab(tab === "overview" ? undefined : tab);
      const next = new URLSearchParams(searchParams.toString());
      if (tab === "overview") next.delete("tab");
      else next.set("tab", tab);
      const qs = next.toString();
      router.replace(qs ? `${window.location.pathname}?${qs}` : window.location.pathname, {
        scroll: false,
      });
    },
    [router, searchParams],
  );

  useEffect(() => () => setLabel(null), [setLabel]);

  const handleResourceLoad = useCallback(
    (loaded: Routine) => {
      setLabel(loaded.metadata?.name || loaded.metadata?.slug || "Routine");
      // The read answers the routine's current slug: a URL naming one it
      // was renamed away from (which still leads to it) moves to it in place.
      if (loaded.metadata?.slug) canonicalSlug(loaded.metadata.slug);
    },
    [setLabel, canonicalSlug],
  );

  return (
    <RoutineDetailView headingLevel={1}
      listHref="/library/routines"
      renderLink={renderJourneyLink}
      org={org}
      slug={slug}
      editable
      activeTab={activeTab}
      onTabChange={handleTabChange}
      onResourceLoad={handleResourceLoad}
      onNavigateToAgent={(agentOrg, agentSlug) =>
        navigateToDetail("agents", agentOrg, agentSlug)
      }
      onNavigateToRun={navigateToRun}
      onDeleted={() => router.push("/library/routines")}
      onRenamed={(renamed) => {
        if (renamed.metadata?.slug) canonicalSlug(renamed.metadata.slug);
      }}
    />
  );
}

export function RoutineDetailPage() {
  // The zone overlay owns detail rendering while it is active (oss#621).
  const yieldsToOverlay = useRouteDetailYieldsToOverlay();
  const org = useStaticRouteParam("org", 2);
  const slug = useStaticRouteParam("slug");

  if (yieldsToOverlay || !org || !slug) return null;

  return <RoutineDetailPageInner org={org} slug={slug} />;
}
