"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { NewAgentPage, useActiveOrgId, useBreadcrumbOverride, useOrgSlugForId } from "@stigmer/react-sdk";
import type { ResourceRef } from "@stigmer/client";
import { renderJourneyLink } from "@/domain/journey/journey-links";

const LIST_HREF = "/library/agents";

/**
 * Console page for creating a new agent, mounted at `/library/agents/new`:
 * the kit's New agent page, one page that asks what the agent should do and
 * its name, opening the agent once it is made (or once a file made exactly
 * one), and going back to the list on Cancel.
 */
export function AgentNewPage() {
  const org = useActiveOrgId();
  const slugForOrg = useOrgSlugForId();
  const router = useRouter();
  const { setLabel } = useBreadcrumbOverride();

  useEffect(() => {
    setLabel("New agent");
  }, [setLabel]);

  if (!org) return null;
  const agentHref = ({ org: owner, slug }: ResourceRef) => `${LIST_HREF}/${slugForOrg(owner ?? org)}/${slug}`;
  return (
    <NewAgentPage
      org={org}
      agentHref={agentHref}
      listHref={LIST_HREF}
      renderLink={renderJourneyLink}
      onComplete={({ org: owner, slug }) => router.push(agentHref({ org: owner, slug }))}
      onCancel={() => router.push(LIST_HREF)}
    />
  );
}
