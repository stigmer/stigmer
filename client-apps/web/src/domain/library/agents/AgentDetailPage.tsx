"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AgentDetailView,
  useCopyResource,
  useBreadcrumbOverride,
  type DetailAction,
} from "@stigmer/react-sdk";
import { useConsoleSidePanel } from "@stigmer/react-sdk/console";
import {
  useLibraryNavigation,
  useRouteDetailYieldsToOverlay,
} from "@/domain/library/library-navigation";
import { useStaticRouteParam } from "@/domain/_shared/hooks/useStaticRouteParam";
import { useRunNavigation } from "@/domain/runs/run-navigation";
import { chatLinkUrlFor } from "@/domain/chat-link/chat-link-url";
import { useJourneyLinks, renderJourneyLink } from "@/domain/journey/journey-links";

interface AgentDetailPageInnerProps {
  readonly org: string;
  readonly slug: string;
}

/**
 * Thin shell around the page body: `useSearchParams()` suspends the
 * static-export prerender, where there is no URL to read, so the body sits
 * inside a `Suspense` boundary, as the OAuth callback page's does.
 */
export function AgentDetailPageInner(props: AgentDetailPageInnerProps) {
  return (
    <Suspense fallback={null}>
      <AgentDetailPageContent {...props} />
    </Suspense>
  );
}

/** The page body, which reads its `?tab=` and `?evalRun=` deep links from the router's query. */
function AgentDetailPageContent({ org, slug }: AgentDetailPageInnerProps) {
  const router = useRouter();
  const { setLabel } = useBreadcrumbOverride();
  const { navigateToDetail, canonicalSlug } = useLibraryNavigation();
  const { navigateToRun } = useRunNavigation();
  const [resourceId, setResourceId] = useState<string | null>(null);
  const { copyId, copyQualifiedSlug } = useCopyResource();
  const { tryAgent } = useConsoleSidePanel();

  // The `?tab=` deep link, e.g. `?tab=channels` from the desktop app's
  // Connect action or `?tab=in-app` from the journey's "Put it in your
  // app". Read through `useSearchParams()` rather than `window.location`:
  // a same-page link that changes only the query (the journey's, on the
  // page the person is already on) moves the address without a remount,
  // and only the router's query re-renders the page when it moves. Tab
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
  const journeyLinks = useJourneyLinks();
  // The eval run a `?evalRun=` link names, beside `?tab=`: the run the
  // Quality tab opens at Runs, as a conversation's case links to its run
  // (`?tab=quality&evalRun=<id>`; the Evals tab's old `?tab=evals&evalRun=`
  // lands the same). Read as `?tab=` is: one not seen before is the run the
  // Quality tab opens at Runs.
  const linkedEvalRun = searchParams.get("evalRun") ?? undefined;
  const [seenEvalRun, setSeenEvalRun] = useState(linkedEvalRun);
  const [evalRunId, setEvalRunId] = useState(linkedEvalRun);
  if (linkedEvalRun !== seenEvalRun) {
    setSeenEvalRun(linkedEvalRun);
    if (linkedEvalRun !== undefined) setEvalRunId(linkedEvalRun);
  }

  useEffect(() => () => setLabel(null), [setLabel]);

  // The view holds the one copy of the agent (its Edit YAML and exports
  // read it too) and reports each load. The read answers the agent's
  // current slug, so a URL naming one it was renamed away from (which still
  // leads to it), or a YAML apply that renamed it, moves the address in place.
  const handleResourceLoad = useCallback(
    ({ name, id, slug: loadedSlug }: { name: string; id: string; slug: string }) => {
      setLabel(name);
      setResourceId(id);
      if (loadedSlug !== "" && loadedSlug !== slug) canonicalSlug(loadedSlug);
    },
    [setLabel, slug, canonicalSlug],
  );

  // Start session tries the agent beside its page, in the side panel, for
  // as long as the person stays on the agent's page.
  const primaryAction: DetailAction = useMemo(
    () => ({
      id: "start-session",
      label: "Start session",
      onAction: () => tryAgent({ org, slug }, { scope: `/library/agents/${org}/${slug}` }),
    }),
    [tryAgent, org, slug],
  );

  const actions: DetailAction[] = useMemo(
    () => [
      {
        id: "copy-id",
        label: "Copy ID",
        group: "clipboard",
        onAction: () => { if (resourceId) copyId(resourceId); },
        disabled: !resourceId,
      },
      {
        id: "copy-slug",
        label: "Copy slug",
        group: "clipboard",
        onAction: () => copyQualifiedSlug(org, slug),
      },
    ],
    [resourceId, copyId, copyQualifiedSlug, org, slug],
  );

  return (
    <AgentDetailView headingLevel={1}
      listHref="/library/agents"
      renderLink={renderJourneyLink}
      org={org}
      slug={slug}
      onResourceLoad={handleResourceLoad}
      onSkillClick={({ org: o, slug: s }) =>
        navigateToDetail("skills", o, s)
      }
      onPluginClick={({ org: o, slug: s }) =>
        navigateToDetail("plugins", o, s)
      }
      onAgentClick={({ org: o, slug: s }) =>
        navigateToDetail("agents", o, s)
      }
      onNavigateToRun={navigateToRun}
      onRenamed={(renamed) => {
        if (renamed.metadata?.slug) canonicalSlug(renamed.metadata.slug);
      }}
      editable
      primaryAction={primaryAction}
      actions={actions}
      // The view's own Delete names what goes with the agent; then the list.
      onDeleted={() => router.push("/library/agents")}
      yamlActions
      buildChatLinkUrl={chatLinkUrlFor}
      channelAppsHref="/settings/channel-apps"
      marketplaceHref="/marketplace"
      // Channel conversations open in the standard session route;
      // SessionViewer renders them read-only (observer audience).
      sessionHref={(id) => `/sessions/${id}`}
      activeTab={activeTab}
      onTabChange={handleTabChange}
      initialEvalRunId={evalRunId}
      // The journey's tab, for an agent the journey made.
      makeItYours={journeyLinks}
      inApp={journeyLinks}
    />
  );
}

export function AgentDetailPage() {
  // The zone overlay owns detail rendering while it is active (oss#621).
  const yieldsToOverlay = useRouteDetailYieldsToOverlay();
  const org = useStaticRouteParam("org", 2);
  const slug = useStaticRouteParam("slug");

  if (yieldsToOverlay || !org || !slug) return null;

  return <AgentDetailPageInner org={org} slug={slug} />;
}

