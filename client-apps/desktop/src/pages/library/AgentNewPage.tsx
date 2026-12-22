import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { NewAgentPage, useActiveOrgId, useBreadcrumbOverride, useOrgSlugForId } from "@stigmer/react-sdk";
import type { ResourceRef } from "@stigmer/client";
import { renderJourneyLink } from "../../journey/journey-links";

const LIST_HREF = "/library/agents";

/**
 * The desktop app's New agent page: the kit's, the same as the web
 * console's, opening the agent once it is made (or once a file made exactly
 * one), and going back to the list on Cancel.
 */
export default function AgentNewPage() {
  const org = useActiveOrgId();
  const slugForOrg = useOrgSlugForId();
  const navigate = useNavigate();
  const { setLabel } = useBreadcrumbOverride();

  useEffect(() => {
    setLabel("New agent");
    return () => setLabel(null);
  }, [setLabel]);

  if (!org) return null;
  const agentHref = ({ org: owner, slug }: ResourceRef) => `${LIST_HREF}/${slugForOrg(owner ?? org)}/${slug}`;
  return (
    <NewAgentPage
      org={org}
      agentHref={agentHref}
      listHref={LIST_HREF}
      renderLink={renderJourneyLink}
      onComplete={({ org: owner, slug }) => navigate(agentHref({ org: owner, slug }))}
      onCancel={() => navigate(LIST_HREF)}
    />
  );
}
