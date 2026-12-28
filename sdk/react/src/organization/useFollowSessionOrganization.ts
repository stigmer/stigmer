"use client";

/**
 * useFollowSessionOrganization: a session page's shell follows the session
 * into its own organization (stigmer/stigmer#1580).
 *
 * Session URLs name no organization, so a link can open a conversation
 * that belongs to an organization other than the active one. The session
 * surface already acts in the session's organization (SessionViewer reads
 * `session.metadata.org`); this hook makes the rest of the shell agree
 * with it, by the rule every page that follows its thing keeps
 * (`useFollowResourceOrganization`): once per visit, members only, never
 * fighting the organization menu.
 */
import type { Session } from "@stigmer/apis/ai/stigmer/agentic/session/v1/api_pb";

import { useFollowResourceOrganization } from "./useFollowResourceOrganization.js";

/**
 * Makes the loaded session's organization the active one, once per visit
 * to the conversation, when the person belongs to it.
 *
 * @param session - The session the page shows, or null while it loads.
 */
export function useFollowSessionOrganization(session: Session | null): void {
  useFollowResourceOrganization(session?.metadata?.id ?? "", session?.metadata?.org ?? "");
}
