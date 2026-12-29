"use client";

/**
 * Who is looking at an agent's page: someone in the agent's own
 * organization, or a guest (none of the person's organizations owns the
 * agent; it reached them shared), with both organizations' ids and names for the
 * words a guest reads ("This agent's cases belong to Acme, so they aren't
 * shown in Globex."). Quality reads none of the agent's cases and eval runs
 * for a guest, whose answers and counts are the active organization's own;
 * Where it runs lists the guest's own organization's agents that use it,
 * and says the agent's channels and routines are its organization's. Read
 * the way Versions reads it (`versions/useVersionResults.ts`). A host with
 * no `OrgProvider` has no active organization, so its viewer is in the
 * agent's own, as the page treated everyone before it knew of guests.
 *
 * A member is a member whichever of their organizations is active: a link
 * into another of them reads the agent's organization from the first
 * render, and the page then moves the shell there
 * (`useFollowResourceOrganization`). A guest's owner name comes from the
 * parent their organizations name (a child organization's read carries
 * it, `org-parents.ts`); an organization neither theirs nor a parent of
 * theirs stays unnamed, and the words fall back to "the organization that
 * owns it".
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */

import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { useOptionalOrg } from "../organization/OrgProvider.js";
import { parentOf } from "../organization/org-parents.js";

/** Return value of {@link useAgentViewer}. */
export interface AgentViewer {
  /** None of the person's organizations owns the agent. */
  readonly guest: boolean;
  /**
   * The organization whose own things the page lists for this viewer, as
   * the agent's `metadata.org` names one: the agent's, or a guest's active
   * one. Empty while no organization is known.
   */
  readonly orgId: string;
  /** The active organization's name, for a guest's words. */
  readonly here?: string;
  /** The agent's organization's name, when it is the parent of one of the viewer's organizations. */
  readonly owner?: string;
}

/** Who the viewer is, without the organization the page lists from: what Quality's rooms read. */
export type AgentViewerNames = Omit<AgentViewer, "orgId">;

/** Who is looking at `agent`'s page; a viewer of nothing in particular while it is `null`. */
export function useAgentViewer(agent: Agent | null): AgentViewer {
  const context = useOptionalOrg();
  const activeOrg = context?.activeOrg ?? null;
  const orgs = context?.orgs ?? [];
  const agentOrg = agent?.metadata?.org ?? "";
  // The person's organizations and the one they have open (a child
  // organization its parent's admin opened is not in the list).
  const known = activeOrg !== null && !orgs.some((org) => org.metadata?.id === activeOrg.metadata?.id) ? [...orgs, activeOrg] : orgs;
  const guest = activeOrg !== null && agentOrg !== "" && !known.some((org) => org.metadata?.id === agentOrg);
  if (!guest) return { guest: false, orgId: agentOrg };
  const owner = parentOf(known, agentOrg);
  const here = activeOrg.metadata?.name || activeOrg.metadata?.slug || undefined;
  const ownerName = owner !== undefined ? owner.name || owner.slug : undefined;
  return {
    guest: true,
    orgId: activeOrg.metadata?.id ?? "",
    ...(here !== undefined ? { here } : {}),
    ...(ownerName !== undefined ? { owner: ownerName } : {}),
  };
}
