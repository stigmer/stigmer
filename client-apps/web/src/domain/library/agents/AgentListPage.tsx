"use client";

/**
 * The web console's Agents list: the kit's section, opened through the
 * Library overlay's client-side navigation and linked with Next's `Link`.
 * A row's Start session does what the agent page's own does: it tries the
 * agent in the side panel beside the list, open while the person stays in
 * Agents.
 */

import { useCallback } from "react";
import { useOrgSlugForId } from "@stigmer/react-sdk";
import {
  LibraryAgentsSection,
  useConsoleSidePanel,
  type LibraryResourceRef,
} from "@stigmer/react-sdk/console";
import { useLibraryOpen } from "@/domain/library/library-navigation";
import { renderJourneyLink } from "@/domain/journey/journey-links";

export function AgentListPage() {
  const onOpen = useLibraryOpen();
  const slugForOrg = useOrgSlugForId();
  const { tryAgent } = useConsoleSidePanel();
  const onStartSession = useCallback(
    (agent: LibraryResourceRef) =>
      tryAgent({ org: slugForOrg(agent.org), slug: agent.slug }, { scope: "/library/agents" }),
    [tryAgent, slugForOrg],
  );
  return <LibraryAgentsSection onOpen={onOpen} onStartSession={onStartSession} renderLink={renderJourneyLink} />;
}
