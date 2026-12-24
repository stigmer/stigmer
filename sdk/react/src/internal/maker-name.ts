/**
 * How the kit names who made a resource: their name, else their email, else
 * nothing, never their account id. One rule, so the agents list's row and
 * the pages it leads to (the agent page's header, New agent's taken line, Tag
 * it) never name one maker two ways. Nothing means the account is gone or
 * was never stamped, and each caller then leaves the maker out of its
 * sentence ("Made 3 days ago").
 *
 * Versions keeps the account id as its last resort on purpose
 * (`versionAuthorName` in react-core), so a pushed version always names
 * someone.
 *
 * @internal Not part of the public API.
 */
import type { ApiResourceAuditActor } from "@stigmer/apis/ai/stigmer/commons/apiresource/status_pb";

/** The maker's name, else their email, else "". */
export function makerName(actor: ApiResourceAuditActor | undefined): string {
  return actor?.displayName || actor?.email || "";
}
