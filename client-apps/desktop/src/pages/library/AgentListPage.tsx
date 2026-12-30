/**
 * The desktop app's Agents list: the kit's section, opened at the resource's
 * address and linked with the router. A row's Start session does what the
 * agent page's own does: it tries the agent in the side panel beside the
 * list, open while the person stays in Agents.
 */

import { useCallback } from "react";
import { useOrgSlugForId } from "@stigmer/react-sdk";
import {
  LibraryAgentsSection,
  useConsoleSidePanel,
  type LibraryResourceRef,
} from "@stigmer/react-sdk/console";
import { renderJourneyLink } from "../../journey/journey-links";
import { useLibraryOpen } from "./library-open";

export default function AgentListPage() {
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
