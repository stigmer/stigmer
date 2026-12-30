import { lazy, Suspense } from "react";
import {
  createHashRouter,
  matchRoutes,
  Navigate,
  type RouteObject,
} from "react-router-dom";
import { RouteFailure, RouteNotFound } from "./shell/RouteStates";
import {
  AccessHistorySection,
  AccountPreferencesSection,
  ApiKeysSection,
  ChannelAppsSection,
  VaultsSection,
  FederationIssuersSection,
  MembersSection,
  MemorySection,
  OAuthAppsSection,
  OrgPreferencesSection,
  OrgEmbeddingSection,
  ServiceAccountsSection,
  SettingsSkeleton,
  TeamsSection,
  UsageSection,
} from "@stigmer/react-sdk/console";
import { DesktopBringOthersIn, DesktopInvitationsSection } from "./journey/web-console";
import { AppShell } from "./shell/AppShell";
import { requestDesktopNotificationPermission } from "./hooks/useDesktopAttentionNotifications";
import { SessionLauncher } from "./pages/SessionLauncher";
import { ConversationsArea } from "./pages/conversations/ConversationsArea";

const SessionPage = lazy(() => import("./pages/SessionPage"));
const ChannelConversationsRoute = lazy(() => import("./pages/conversations/ChannelConversations"));

const LibraryLayout = lazy(() => import("./pages/library/LibraryLayout"));
const LibraryLanding = lazy(() => import("./pages/library/LibraryLanding"));
const AgentListPage = lazy(() => import("./pages/library/AgentListPage"));
const AgentDetailPage = lazy(() => import("./pages/library/AgentDetailPage"));
const SkillListPage = lazy(() => import("./pages/library/SkillListPage"));
const SkillDetailPage = lazy(() => import("./pages/library/SkillDetailPage"));
const RoutineListPage = lazy(() => import("./pages/library/RoutineListPage"));
const RoutineDetailPage = lazy(() => import("./pages/library/RoutineDetailPage"));
const AgentNewPage = lazy(() => import("./pages/library/AgentNewPage"));
const SkillNewPage = lazy(() => import("./pages/library/SkillNewPage"));
const RoutineNewPage = lazy(() => import("./pages/library/RoutineNewPage"));
const EnvironmentListPage = lazy(() => import("./pages/library/EnvironmentListPage"));
const FileListPage = lazy(() => import("./pages/library/FileListPage"));
const EnvironmentNewPage = lazy(() => import("./pages/library/EnvironmentNewPage"));
const EnvironmentDetailPage = lazy(() => import("./pages/library/EnvironmentDetailPage"));
const PluginListPage = lazy(() => import("./pages/library/PluginListPage"));
const PluginDetailPage = lazy(() => import("./pages/library/PluginDetailPage"));
const PluginUploadPage = lazy(() => import("./pages/library/PluginUploadPage"));
const MarketplacePage = lazy(() => import("./pages/marketplace/MarketplacePage"));
const ModelsPage = lazy(() => import("./pages/models/ModelsPage"));
const DashboardPage = lazy(() => import("./pages/dashboard/DashboardPage"));
const RunPage = lazy(() => import("./pages/runs/RunPage"));
const SettingsLayout = lazy(() => import("./pages/settings/SettingsLayout"));
const SettingsLanding = lazy(() => import("./pages/settings/SettingsLanding"));
const BillingPage = lazy(() => import("./pages/settings/BillingPage"));
const OrgProfilePage = lazy(() => import("./pages/settings/OrgProfilePage"));
const ModelCatalogPage = lazy(() => import("./pages/settings/ModelCatalogPage"));
const LicensesPage = lazy(() => import("./pages/settings/LicensesPage"));
const PlansPage = lazy(() => import("./pages/settings/PlansPage"));

/**
 * A settings page's lazy chunk: while it loads, the skeleton every settings
 * page draws while it reads, as the web console's settings `loading.tsx`
 * does, so moving between settings pages has one look.
 */
function SettingsLazyPage({ children }: { children: React.ReactNode }) {
  return <Suspense fallback={<SettingsSkeleton label="Loading settings" />}>{children}</Suspense>;
}

function LazyPage({ children }: { children: React.ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className="flex h-full items-center justify-center">
          <div className="size-5 animate-spin rounded-full border-2 border-muted border-t-primary" />
        </div>
      }
    >
      {children}
    </Suspense>
  );
}

/** Every route the app's shell frames. */
const shellRoutes: RouteObject[] = [
  {
    // Conversations draws around a new session, a session and every
    // conversation address: one area, never remounted between them.
    element: <ConversationsArea />,
    children: [
      {
        index: true,
        element: <SessionLauncher />,
      },
      {
        path: "sessions/:id",
        element: (
          <LazyPage>
            <SessionPage />
          </LazyPage>
        ),
      },
      {
        path: "conversations",
        element: (
          <LazyPage>
            <ChannelConversationsRoute />
          </LazyPage>
        ),
      },
      {
        path: "conversations/:channelId/:key",
        element: (
          <LazyPage>
            <ChannelConversationsRoute />
          </LazyPage>
        ),
      },
    ],
  },
  {
    path: "dashboard",
    element: (
      <LazyPage>
        <DashboardPage />
      </LazyPage>
    ),
  },
  {
    path: "marketplace",
    element: (
      <LazyPage>
        <MarketplacePage />
      </LazyPage>
    ),
  },
  {
    path: "models",
    element: (
      <LazyPage>
        <ModelsPage />
      </LazyPage>
    ),
  },
  {
    path: "library",
    element: (
      <LazyPage>
        <LibraryLayout />
      </LazyPage>
    ),
    children: [
      {
        index: true,
        element: (
          <LazyPage>
            <LibraryLanding />
          </LazyPage>
        ),
      },
      {
        path: "agents",
        element: (
          <LazyPage>
            <AgentListPage />
          </LazyPage>
        ),
      },
      {
        path: "agents/new",
        element: (
          <LazyPage>
            <AgentNewPage />
          </LazyPage>
        ),
      },
      {
        path: "agents/:org/:slug",
        element: (
          <LazyPage>
            <AgentDetailPage />
          </LazyPage>
        ),
      },
      {
        path: "skills",
        element: (
          <LazyPage>
            <SkillListPage />
          </LazyPage>
        ),
      },
      {
        path: "skills/new",
        element: (
          <LazyPage>
            <SkillNewPage />
          </LazyPage>
        ),
      },
      {
        path: "skills/:org/:slug",
        element: (
          <LazyPage>
            <SkillDetailPage />
          </LazyPage>
        ),
      },
      {
        path: "plugins",
        element: (
          <LazyPage>
            <PluginListPage />
          </LazyPage>
        ),
      },
      {
        path: "plugins/upload",
        element: (
          <LazyPage>
            <PluginUploadPage />
          </LazyPage>
        ),
      },
      {
        path: "plugins/:org/:slug",
        element: (
          <LazyPage>
            <PluginDetailPage />
          </LazyPage>
        ),
      },
      {
        path: "routines",
        element: (
          <LazyPage>
            <RoutineListPage />
          </LazyPage>
        ),
      },
      {
        path: "routines/new",
        element: (
          <LazyPage>
            <RoutineNewPage />
          </LazyPage>
        ),
      },
      {
        path: "routines/:org/:slug",
        element: (
          <LazyPage>
            <RoutineDetailPage />
          </LazyPage>
        ),
      },
      {
        path: "environments",
        element: (
          <LazyPage>
            <EnvironmentListPage />
          </LazyPage>
        ),
      },
      {
        path: "environments/new",
        element: (
          <LazyPage>
            <EnvironmentNewPage />
          </LazyPage>
        ),
      },
      {
        path: "environments/:org/:slug",
        element: (
          <LazyPage>
            <EnvironmentDetailPage />
          </LazyPage>
        ),
      },
      {
        // A File has no detail route: a row opens its preview.
        path: "files",
        element: (
          <LazyPage>
            <FileListPage />
          </LazyPage>
        ),
      },
    ],
  },
  {
    path: "runs/:id",
    element: (
      <LazyPage>
        <RunPage />
      </LazyPage>
    ),
  },
  {
    path: "settings",
    children: [
      {
        element: (
          <LazyPage>
            <SettingsLayout />
          </LazyPage>
        ),
        children: [
          {
            index: true,
            element: (
              <SettingsLazyPage>
                <SettingsLanding />
              </SettingsLazyPage>
            ),
          },
          { path: "api-keys", element: <ApiKeysSection /> },
          { path: "vaults", element: <VaultsSection /> },
          {
            path: "members",
            element: <MembersSection serviceAccountsHref="#/settings/service-accounts" />,
          },
          { path: "teams", element: <TeamsSection /> },
          {
            path: "org-profile",
            element: (
              <SettingsLazyPage>
                <OrgProfilePage />
              </SettingsLazyPage>
            ),
          },
          { path: "org-preferences", element: <OrgPreferencesSection /> },
          // Policies and Notifications are sections of the two preferences
          // pages now; their old addresses forward, so no link breaks.
          { path: "org-policies", element: <Navigate to="/settings/org-preferences" replace /> },
          {
            path: "org-embedding",
            element: <OrgEmbeddingSection serviceAccountsHref="#/settings/service-accounts" />,
          },
          {
            path: "account-preferences",
            element: (
              <AccountPreferencesSection
                modelsHubHref="#/models"
                requestPermission={requestDesktopNotificationPermission}
              />
            ),
          },
          { path: "notifications", element: <Navigate to="/settings/account-preferences" replace /> },
          { path: "memory", element: <MemorySection /> },
          { path: "invitations", element: <DesktopInvitationsSection /> },
          { path: "bring-others-in", element: <DesktopBringOthersIn /> },
          { path: "federation-issuers", element: <FederationIssuersSection /> },
          { path: "service-accounts", element: <ServiceAccountsSection /> },
          { path: "access-history", element: <AccessHistorySection /> },
          { path: "oauth-apps", element: <OAuthAppsSection /> },
          { path: "channel-apps", element: <ChannelAppsSection /> },
          { path: "usage", element: <UsageSection /> },
          {
            path: "billing",
            element: (
              <SettingsLazyPage>
                <BillingPage />
              </SettingsLazyPage>
            ),
          },
          {
            path: "model-catalog",
            element: (
              <SettingsLazyPage>
                <ModelCatalogPage />
              </SettingsLazyPage>
            ),
          },
          {
            path: "licenses",
            element: (
              <SettingsLazyPage>
                <LicensesPage />
              </SettingsLazyPage>
            ),
          },
          {
            path: "plans",
            element: (
              <SettingsLazyPage>
                <PlansPage />
              </SettingsLazyPage>
            ),
          },
        ],
      },
    ],
  },
];

/**
 * The shell, and inside it a pathless route that holds every page: its
 * `errorElement` draws a page that broke inside the shell, so the frame
 * stays (on the shell's own route the shell would go with it), and `*`
 * says an address leads nowhere, where react-router's developer page
 * stood before.
 */
const routes: RouteObject[] = [
  {
    element: <AppShell />,
    children: [
      {
        errorElement: <RouteFailure />,
        children: [...shellRoutes, { path: "*", element: <RouteNotFound /> }],
      },
    ],
  },
];

export const router = createHashRouter(routes);

const ROUTE_STORAGE_KEY = "stigmer:lastRoute";

/**
 * Where the app opens when there is no place to return to: Home, the place
 * a team manages its agents from (the web console's sign-in lands there
 * too). A new session is one press away (New session, Cmd+N).
 */
const HOME = "/dashboard";

router.subscribe((state) => {
  const path = state.location.pathname;
  if (path && path !== "/") {
    localStorage.setItem(ROUTE_STORAGE_KEY, path);
  }
});

/**
 * The route to open at launch: the saved one, when it still names a screen,
 * and Home otherwise. A path the app no longer routes (a screen removed or
 * moved, such as a run's page before runs lived at /runs) opens Home instead
 * of the not-found page.
 */
export function restorableRoute(saved: string | null): string {
  if (!saved || saved === "/") return HOME;
  // `*` matches anything; only a page of the app counts.
  const matched = matchRoutes(routes, saved);
  return matched === null || matched[matched.length - 1]?.route.path === "*" ? HOME : saved;
}

/**
 * The person moved to another server: the screen they were on, and the one
 * saved for the next launch, name the old server's things, so the app forgets
 * the saved route and opens Home.
 */
export async function startOnAnotherServer(): Promise<void> {
  await router.navigate(HOME, { replace: true });
  localStorage.removeItem(ROUTE_STORAGE_KEY);
}

router.navigate(restorableRoute(localStorage.getItem(ROUTE_STORAGE_KEY)), { replace: true });
