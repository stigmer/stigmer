"use client";

/**
 * OrgSlugText: an organization's slug as text, given the id a stored
 * resource names it by. For places that render an org per row (a table
 * column, a card) and cannot call a hook in a plain render callback.
 */
import { useKnownOrgSlug } from "./useOrgRefs.js";

/** Props for {@link OrgSlugText}. */
export interface OrgSlugTextProps {
  /** The organization's id, as a stored `metadata.org` carries it. */
  readonly orgId: string;
  /** Additional CSS class names for the text span. */
  readonly className?: string;
}

/**
 * Renders the slug of the organization `orgId` names when the person can
 * name it (one of theirs, the one they have open, or a parent of one of
 * theirs), and nothing otherwise: an id is never text a person reads.
 *
 * @example
 * ```tsx
 * // A stored `metadata.org` is an id; the cell reads the organization's slug.
 * <OrgSlugText orgId="org_01jabc" />
 * ```
 */
export function OrgSlugText({ orgId, className }: OrgSlugTextProps) {
  const slug = useKnownOrgSlug()(orgId);
  return slug === undefined ? null : <span className={className}>{slug}</span>;
}
