import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useNavigate, useSearchParams } from "react-router-dom";
import { invoke } from "@tauri-apps/api/core";
import {
  AgentDetailView,
  useCopyResource,
  useBreadcrumbOverride,
  type DetailAction,
  useOrgSlugForId,
  useResolveRunSession,
} from "@stigmer/react-sdk";
import { buildChatUrl } from "@stigmer/client";
import { useConsoleSidePanel } from "@stigmer/react-sdk/console";
import { useCanonicalDetailSlug } from "./canonical-slug";
import { useJourneyLinks, renderJourneyLink } from "../../journey/journey-links";
import { useWebConsoleUrl } from "../../journey/web-console";

export default function AgentDetailPage() {
  const { org, slug } = useParams<{ org: string; slug: string }>();
  const navigate = useNavigate();
  const slugForOrg = useOrgSlugForId();
  const { setLabel } = useBreadcrumbOverride();
  const [resourceId, setResourceId] = useState<string | null>(null);
  const { copyId, copyQualifiedSlug } = useCopyResource();
  const { tryAgent } = useConsoleSidePanel();
  // An eval's try is a run (run_…); on desktop it is viewed through its
  // parent session, the resolve-then-navigate pattern of the plugin page.
  const [pendingRunId, setPendingRunId] = useState<string | null>(null);
  const { sessionId } = useResolveRunSession(pendingRunId);

  useEffect(() => {
    if (sessionId) {
      navigate(`/sessions/${sessionId}`);
    }
  }, [sessionId, navigate]);

  // Controlled tab state, wired identically to the web app: seeded from
  // the `?tab=` a link names (the journey's "Make it yours", say), and moved
  // when a later link names another.
  const [searchParams] = useSearchParams();
  const tabParam = searchParams.get("tab");
  const [activeTab, setActiveTab] = useState<string>(() => tabParam ?? "overview");
  const [seenTabParam, setSeenTabParam] = useState(tabParam);
  if (tabParam !== seenTabParam) {
    setSeenTabParam(tabParam);
    if (tabParam !== null) setActiveTab(tabParam);
  }
  const journeyLinks = useJourneyLinks();

  // Chat links must be reachable by anyone, so they point at the public web
  // console, never the desktop app's own Tauri origin; `null` when the app
  // knows no web console for the chosen server.
  const consoleUrl = useWebConsoleUrl();
  const buildChatLinkUrl = useMemo(
    () => (consoleUrl === null ? null : (channelId: string) => buildChatUrl(consoleUrl, channelId)),
    [consoleUrl],
  );

  // Tauri's Wry webview blocks window.open(), so the OAuth popup flow
  // cannot run in-app (the same posture as MCP OAuth, which is web-only).
  // Redirect-style connects (Slack) hand off to the web console in the
  // system browser, landing on this agent's Where it runs → Channels via the ?tab=
  // deep link. Direct-install providers (WhatsApp) never invoke this —
  // the panel runs their flow in-app, popup-free. With no web console known
  // for the chosen server there is nowhere to hand off to: `null`.
  const handleConnectExternal = useMemo(
    () =>
      consoleUrl === null
        ? null
        : () => {
            void invoke("open_auth_in_browser", {
              authUrl: `${consoleUrl}/library/agents/${org}/${slug}?tab=channels`,
            });
          },
    [consoleUrl, org, slug],
  );

  useEffect(() => () => setLabel(null), [setLabel]);

  // The view holds the one copy of the agent (its Edit YAML and exports
  // read it too) and reports each load; the slug it loaded at moves the
  // route, after a YAML apply that renamed it too, as on the routine page.
  const [loadedSlug, setLoadedSlug] = useState<string | undefined>(undefined);
  const moveToSlug = useCanonicalDetailSlug("agents", org, slug, loadedSlug);

  const handleResourceLoad = useCallback(
    ({ name, id, slug: loaded }: { name: string; id: string; slug: string }) => {
      setLabel(name);
      setResourceId(id);
      setLoadedSlug(loaded);
    },
    [setLabel],
  );

  // Start session tries the agent beside its page, in the side panel, for
  // as long as the person stays on the agent's page.
  const primaryAction: DetailAction = useMemo(
    () => ({
      id: "start-session",
      label: "Start session",
      onAction: () =>
        tryAgent({ org: org ?? "", slug: slug ?? "" }, { scope: `/library/agents/${org ?? ""}/${slug ?? ""}` }),
    }),
    [tryAgent, org, slug],
  );

  const actions: DetailAction[] = useMemo(
    () => [
      {
        id: "copy-id",
        label: "Copy ID",
        group: "clipboard",
        onAction: () => {
          if (resourceId) copyId(resourceId);
        },
        disabled: !resourceId,
      },
      {
        id: "copy-slug",
        label: "Copy slug",
        group: "clipboard",
        onAction: () => copyQualifiedSlug(org ?? "", slug ?? ""),
      },
    ],
    [resourceId, copyId, copyQualifiedSlug, org, slug],
  );

  if (!org || !slug) return null;

  return (
    <AgentDetailView headingLevel={1}
      listHref="/library/agents"
      renderLink={renderJourneyLink}
      org={org}
      slug={slug}
      editable
      onResourceLoad={handleResourceLoad}
      onSkillClick={(ref) =>
        navigate(`/library/skills/${slugForOrg(ref.org)}/${ref.slug}`)
      }
      onPluginClick={(ref) =>
        navigate(`/library/plugins/${slugForOrg(ref.org)}/${ref.slug}`)
      }
      onAgentClick={(ref) =>
        navigate(`/library/agents/${slugForOrg(ref.org)}/${ref.slug}`)
      }
      onNavigateToRun={setPendingRunId}
      onRenamed={(renamed) => moveToSlug(renamed.metadata?.slug ?? "")}
      primaryAction={primaryAction}
      actions={actions}
      // The view's own Delete names what goes with the agent; then the list.
      onDeleted={() => navigate("/library/agents")}
      yamlActions
      buildChatLinkUrl={buildChatLinkUrl}
      onConnectExternal={handleConnectExternal}
      // A plain-anchor hash URL: the in-app WhatsApp connect dialog links
      // here, and the hash router picks it up without a reload (parity
      // with the web's /settings/channel-apps).
      channelAppsHref="#/settings/channel-apps"
      marketplaceHref="#/marketplace"
      // Channel conversations open in the standard session route;
      // SessionViewer renders them read-only (observer audience).
      sessionHref={(id) => `#/sessions/${id}`}
      // The journey's tab, for an agent the journey made.
      makeItYours={journeyLinks}
      inApp={journeyLinks}
      activeTab={activeTab}
      onTabChange={setActiveTab}
    />
  );
}
