/**
 * The parents a person's organizations name: a child organization's read
 * carries its parent's slug and name (filled by the server on read), so a
 * child organization's people can name the organization above theirs
 * without being able to read it. The lookups that turn an organization's
 * id into words (`useOrgRefs.ts`, the agent page's viewer) fall back to
 * these after the person's own organizations, and an organization neither
 * theirs nor a parent of theirs stays unnamed.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */
import type { Organization } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/api_pb";

/** An organization known only as the parent of one of the person's. */
export interface OrgParent {
  /** The parent's id, as a stored `metadata.org` names it. */
  readonly id: string;
  /** Its slug, for URLs and display. */
  readonly slug: string;
  /** Its display name; empty when it has none. */
  readonly name: string;
}

/**
 * The parent the organizations name with the id `orgId`, or `undefined`
 * when none of them is its child or the server sent no parent (a server
 * from before the parent was read, for one).
 */
export function parentOf(orgs: readonly Organization[] | undefined, orgId: string): OrgParent | undefined {
  if (orgs === undefined || orgId === "") return undefined;
  for (const org of orgs) {
    const parent = org.status?.parent;
    if (org.spec?.parentOrg !== orgId || parent === undefined || parent.slug === "") continue;
    return { id: orgId, slug: parent.slug, name: parent.name };
  }
  return undefined;
}

/** The parent the organizations name by `slug`, or `undefined` when none does. */
export function parentBySlug(orgs: readonly Organization[] | undefined, slug: string): OrgParent | undefined {
  if (orgs === undefined || slug === "") return undefined;
  for (const org of orgs) {
    const parent = org.status?.parent;
    const id = org.spec?.parentOrg ?? "";
    if (parent === undefined || id === "" || parent.slug !== slug) continue;
    return { id, slug: parent.slug, name: parent.name };
  }
  return undefined;
}
