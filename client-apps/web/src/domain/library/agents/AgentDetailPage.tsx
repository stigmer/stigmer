"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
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

/**
 * Read the `?tab=` deep-link target once, at mount.
 *
 * Lets external surfaces (the desktop app's Connect action, docs links)
 * land directly on a specific tab — e.g. `?tab=channels`. Read from
 * `window.location` instead of `useSearchParams()` because tab state is
 * deliberately local after landing and the static-export prerender has no
 * URL to read (the `useStaticRouteParam` idiom).
 */
function initialTabFromUrl(): string | undefined {
  if (typeof window === "undefined") return undefined;
  return new URLSearchParams(window.location.search).get("tab") ?? undefined;
}

/**
 * The `?evalRun=` deep-link target, beside `?tab=`: the eval run the
 * Quality tab opens at Runs, as a conversation's case links to its run
 * (`?tab=quality&evalRun=<id>`; the Evals tab's old `?tab=evals&evalRun=`
 * lands the same). Read on every render, as `?tab=` is.
 */
function initialEvalRunFromUrl(): string | undefined {
  // The static-export prerender has no address to read: no run named.
  return new URLSearchParams(typeof window === "undefined" ? "" : window.location.search).get("evalRun") ?? undefined;
}

interface AgentDetailPageInnerProps {
  readonly org: string;
  readonly slug: string;
}

export function AgentDetailPageInner({ org, slug }: AgentDetailPageInnerProps) {
  const router = useRouter();
  const { setLabel } = useBreadcrumbOverride();
  const { navigateToDetail, canonicalSlug } = useLibraryNavigation();
  const { navigateToRun } = useRunNavigation();
  const [resourceId, setResourceId] = useState<string | null>(null);
  const { copyId, copyQualifiedSlug } = useCopyResource();
  const { tryAgent } = useConsoleSidePanel();

  // Controlled tab state, seeded from the ?tab= deep link so cross-surface
  // handoffs land on the right tab.
  const [activeTab, setActiveTab] = useState<string>(
    () => initialTabFromUrl() ?? "overview",
  );
  // A client-side arrival (the journey's "Make it yours" links) can first
  // render before the address holds its `?tab=`; the next render reads it,
  // and a `?tab=` not seen before moves the tab (set during render, as React
  // allows for a component's own state). A tab the person picks later stays.
  const linkedTab = initialTabFromUrl();
  const [seenLinkedTab, setSeenLinkedTab] = useState(linkedTab);
  if (linkedTab !== seenLinkedTab) {
    setSeenLinkedTab(linkedTab);
    if (linkedTab !== undefined) setActiveTab(linkedTab);
  }
  const journeyLinks = useJourneyLinks();
  // The eval run a `?evalRun=` link names, read as `?tab=` is: a
  // client-side arrival (a conversation's "See the run") first renders
  // before the address holds it, so each render reads it again, and one not
  // seen before is the run the Quality tab opens at Runs.
  const linkedEvalRun = initialEvalRunFromUrl();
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
      onTabChange={setActiveTab}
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

