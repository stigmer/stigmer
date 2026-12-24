"use client";

/**
 * Who is looking at an agent's Quality: someone in the agent's own
 * organization, or a guest (the active organization is another one the
 * agent is shared with), with both organizations' names for the words a
 * guest reads ("This agent's cases belong to Acme, so they aren't shown in
 * Globex."). The agent's cases and eval runs are its organization's, so a
 * guest's rooms read none of them; the answers and their counts are the
 * active organization's own. Read the way Versions reads it
 * (`../versions/useVersionResults.ts`).
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */

import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { useOrg } from "../../organization/OrgProvider.js";

/** Return value of {@link useQualityViewer}. */
export interface QualityViewer {
  /** The active organization is not the agent's: its cases and eval runs aren't read. */
  readonly guest: boolean;
  /** The active organization's name, for a guest's words. */
  readonly here?: string;
  /** The agent's organization's name, when the viewer's organizations hold it. */
  readonly owner?: string;
}

/** Who is looking at `agent`'s Quality. */
export function useQualityViewer(agent: Agent): QualityViewer {
  const { activeOrg, orgs } = useOrg();
  const agentOrg = agent.metadata?.org ?? "";
  const guest = activeOrg !== null && agentOrg !== "" && activeOrg.metadata?.id !== agentOrg;
  if (!guest) return { guest: false };
  const owner = orgs.find((org) => org.metadata?.id === agentOrg);
  const here = activeOrg.metadata?.name || activeOrg.metadata?.slug || undefined;
  const ownerName = owner?.metadata?.name || owner?.metadata?.slug || undefined;
  return {
    guest: true,
    ...(here !== undefined ? { here } : {}),
    ...(ownerName !== undefined ? { owner: ownerName } : {}),
  };
}
