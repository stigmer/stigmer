"use client";

/**
 * The web console's Agents list: the kit's section, opened through the
 * Library overlay's client-side navigation and linked with Next's `Link`.
 * A row's Start session goes where the agent page's own does: the new
 * session screen with that agent chosen.
 */

import { useCallback } from "react";
import { useRouter } from "next/navigation";
import { useOrgSlugForId } from "@stigmer/react-sdk";
import { LibraryAgentsSection, type LibraryResourceRef } from "@stigmer/react-sdk/console";
import { useLibraryOpen } from "@/domain/library/library-navigation";
import { renderJourneyLink } from "@/domain/journey/journey-links";
import { getAgentSessionUrl } from "@/domain/session/session-url";

export function AgentListPage() {
  const onOpen = useLibraryOpen();
  const router = useRouter();
  const slugForOrg = useOrgSlugForId();
  const onStartSession = useCallback(
    (agent: LibraryResourceRef) => router.push(getAgentSessionUrl(slugForOrg(agent.org), agent.slug)),
    [router, slugForOrg],
  );
  return <LibraryAgentsSection onOpen={onOpen} onStartSession={onStartSession} renderLink={renderJourneyLink} />;
}
