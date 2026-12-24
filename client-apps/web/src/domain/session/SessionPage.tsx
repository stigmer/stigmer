"use client";

import { useCallback } from "react";
import { useRouter } from "next/navigation";
import {
  SessionInspector,
  SessionViewer,
  useOrgSlugForId,
  useAccountExecutionDefaults,
  useGitHubConnection,
  useGitHubTreeLister,
  useGitHubFileReader,
  useWorkspaceSources,
  useActiveOrgId,
  useFollowSessionOrganization,
  useSession,
  useDeploymentMode,
  ManageAccessButton,
  JourneyNextLine,
} from "@stigmer/react-sdk";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { useStaticRouteParam } from "@/domain/_shared/hooks/useStaticRouteParam";
import { useJourneyLinks } from "@/domain/journey/journey-links";
import { useRunNavigation } from "@/domain/runs/run-navigation";
import { ThreadSkeleton } from "@stigmer/react-sdk";

export default function SessionPage() {
  const id = useStaticRouteParam("id");
  if (!id) return <SessionSkeleton />;
  return <SessionPageInner id={id} />;
}

export function SessionPageInner({ id }: { id: string }) {
  // A link can open a conversation from an organization other than the
  // active one: the shell follows it there, so the org menu, the sidebar,
  // the share dialog and the viewer all name the conversation's organization
  // (stigmer/stigmer#1580).
  const { session } = useSession(id);
  useFollowSessionOrganization(session);
  const orgId = useActiveOrgId();
  const gitHubConnection = useGitHubConnection(orgId);
  const { enableGitHub, enableLocal } = useWorkspaceSources();
  const workspaceFileLister = useGitHubTreeLister(gitHubConnection.readOrg);
  const workspaceFileReader = useGitHubFileReader(gitHubConnection.readOrg);
  // Seeds session-scoped auto-approve from the account's
  // default_auto_approve preference (same seam as the launcher's seed).
  const accountDefaults = useAccountExecutionDefaults();
  const slugForOrg = useOrgSlugForId();
  const deploymentMode = useDeploymentMode();
  const journeyLinks = useJourneyLinks();
  const router = useRouter();
  const { navigateToRun } = useRunNavigation();
  // A case made from an answer runs on the conversation's agent, so "See
  // the run" opens that agent's Quality tab at Runs, on the eval run.
  const agentRef = session?.spec?.agentRef;
  const agentPath =
    agentRef !== undefined && agentRef.slug !== ""
      ? `/library/agents/${slugForOrg(agentRef.org)}/${agentRef.slug}`
      : null;
  const openEvalRun = useCallback(
    (_agentId: string, evalRunId: string) => {
      if (agentPath !== null) router.push(`${agentPath}?tab=quality&evalRun=${encodeURIComponent(evalRunId)}`);
    },
    [agentPath, router],
  );

  return (
    <div className="flex h-full w-full flex-col">
      <SessionViewer
        sessionId={id}
        org={orgId}
        accountDefaults={accountDefaults}
        gitHubConnection={enableGitHub ? gitHubConnection : undefined}
        enableGitHub={enableGitHub}
        enableLocal={enableLocal}
        inspector={<SessionInspector workspaceFileLister={workspaceFileLister} workspaceFileReader={workspaceFileReader} />}
        // After a journey agent's first job, the line that leads to making
        // it the person's own.
        nextStep={({ agentRef }) => <JourneyNextLine org={orgId} agentRef={agentRef} links={journeyLinks} />}
        routineHref={(routine) =>
          `/library/routines/${slugForOrg(routine.metadata?.org ?? "")}/${routine.metadata?.slug ?? ""}`
        }
        agentHref={(agent) => `/library/agents/${slugForOrg(agent.org)}/${agent.slug}`}
        onOpenEvalRun={agentPath !== null ? openEvalRun : undefined}
        onNavigateToRun={navigateToRun}
        // The open-source edition shares a session with no one (its grants
        // are on organizations only), so it offers no Manage access.
        accessSlot={
          deploymentMode === "local" ? undefined : (
            <ManageAccessButton
              resource={{
                kind: ApiResourceKind.session,
                kindString: "session",
                id,
                org: orgId,
              }}
            />
          )
        }
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Local sub-components (loading states stay in client app for Link routing)
// ---------------------------------------------------------------------------

export function SessionSkeleton() {
  return (
    <div className="flex h-full w-full flex-col">
      <ThreadSkeleton className="flex-1 px-0" />
    </div>
  );
}
