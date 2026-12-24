/**
 * The desktop app's Agents list: the kit's section, opened at the resource's
 * address and linked with the router. A row's Start session goes where the
 * agent page's own does: the new session screen with that agent chosen.
 */

import { useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { useOrgSlugForId } from "@stigmer/react-sdk";
import { LibraryAgentsSection, type LibraryResourceRef } from "@stigmer/react-sdk/console";
import { agentSessionUrl, renderJourneyLink } from "../../journey/journey-links";
import { useLibraryOpen } from "./library-open";

export default function AgentListPage() {
  const onOpen = useLibraryOpen();
  const navigate = useNavigate();
  const slugForOrg = useOrgSlugForId();
  const onStartSession = useCallback(
    (agent: LibraryResourceRef) => navigate(agentSessionUrl(slugForOrg(agent.org), agent.slug)),
    [navigate, slugForOrg],
  );
  return <LibraryAgentsSection onOpen={onOpen} onStartSession={onStartSession} renderLink={renderJourneyLink} />;
}
