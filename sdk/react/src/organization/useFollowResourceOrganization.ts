"use client";

/**
 * useFollowResourceOrganization: a page's shell follows the thing it shows
 * into that thing's own organization, when the person belongs to it.
 *
 * A link can open a conversation, or an agent, that belongs to an
 * organization other than the active one: a conversation's URL names no
 * organization, and an agent's link is shared across a person's
 * organizations. The page already acts in the thing's organization; this
 * hook makes the rest of the shell agree with it: when the loaded thing's
 * organization is one of the person's and is not the active one, it
 * becomes the active one, so the organization menu, the sidebar and every
 * host control keyed on the active organization name the thing's.
 *
 * It aligns once per visit to a thing, when the thing and the
 * organization list have both loaded. A choice the person makes while the
 * page stays open stands, so the hook never fights the organization menu;
 * opening the thing again is a new visit, and it follows that thing again,
 * as a link to it would. A thing in an organization the person does not
 * belong to (a guest's view of a share) switches nothing. The switch goes
 * through OrgProvider's `setActiveOrg`, the programmatic path: it persists
 * the choice and clears the fetch cache like any switch, and it fires no
 * host `onOrgChanged` navigation. A host with no `OrgProvider` has no
 * active organization to move, so the hook does nothing there.
 */
import { useEffect, useRef } from "react";

import { useOptionalOrg } from "./OrgProvider.js";

/**
 * Makes the loaded thing's organization the active one, once per visit to
 * the thing, when the person belongs to it.
 *
 * @param resourceId  - The thing's id; empty while it loads.
 * @param resourceOrg - The id of the organization that owns it, as its
 *   `metadata.org` names it; empty while it loads.
 */
export function useFollowResourceOrganization(resourceId: string, resourceOrg: string): void {
  const context = useOptionalOrg();
  const orgs = context?.orgs;
  const setActiveOrg = context?.setActiveOrg;
  const isLoading = context?.isLoading ?? true;
  const followedRef = useRef<string | null>(null);
  // A stored resource names its organization by id, so the id is what it
  // is compared with.
  const activeId = context?.activeOrg?.metadata?.id ?? "";

  useEffect(() => {
    if (orgs === undefined || setActiveOrg === undefined) return;
    if (resourceId === "" || resourceOrg === "" || isLoading || activeId === "") return;
    if (followedRef.current === resourceId) return;
    followedRef.current = resourceId;
    if (resourceOrg === activeId) return;
    const target = orgs.find((org) => org.metadata?.id === resourceOrg);
    if (target !== undefined) setActiveOrg(target);
  }, [resourceId, resourceOrg, activeId, isLoading, orgs, setActiveOrg]);
}
