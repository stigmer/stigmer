// How the agent's overview names a reference it lists, and how a list of
// them goes back to the server: shared by every part that lists skills,
// plugins or agents, so the names and the saved references never differ
// between parts.

import type { ApiResourceReference } from "@stigmer/apis/ai/stigmer/commons/apiresource/io_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import {
  deletedReferenceLabel,
  isDeletedReference,
  type ResourceRef,
} from "@stigmer/client";
import { keptReference } from "../../internal/kept-reference.js";
import type { ResourceRefRow } from "../../inline-edit/types.js";

/**
 * A reference as a row reads it: its slug, prefixed by its organization's
 * slug when it is another organization's; "deleted <kind>" for a target
 * deleted since it was attached, which comes back with no slug.
 */
export function referenceLabel(
  kind: ApiResourceKind,
  ref: { readonly org: string; readonly slug: string; readonly id?: string },
  agentOrg: string,
  slugForOrg: (org: string) => string,
): string {
  if (isDeletedReference(ref)) return deletedReferenceLabel(kind);
  return ref.org && ref.org !== agentOrg
    ? `${slugForOrg(ref.org)}/${ref.slug}`
    : ref.slug;
}

/** Whether a reference names another organization's resource than the agent's. */
export function isFromOtherOrg(
  ref: ApiResourceReference,
  agentOrg: string,
): boolean {
  return ref.org !== "" && ref.org !== agentOrg;
}

/** The rows today's list editor edits, each named as its row reads. */
export function referenceRows(
  kind: ApiResourceKind.plugin | ApiResourceKind.skill,
  refs: readonly ApiResourceReference[],
  agentOrg: string,
  slugForOrg: (org: string) => string,
): ResourceRefRow[] {
  return refs.map((ref) => ({
    org: ref.org || agentOrg,
    slug: ref.slug,
    ...(ref.id ? { id: ref.id } : {}),
    label: referenceLabel(kind, ref, agentOrg, slugForOrg),
  }));
}

/** How many of `refs` a count says: each one listed, a deleted one aside (it is listed, said gone, never counted). */
export function countedReferences(
  refs: readonly ApiResourceReference[],
): number {
  return refs.filter((ref) => !isDeletedReference(ref)).length;
}

/** The list sent back without the reference at `index`: every other one kept as stored, by its id. */
export function withoutReference(
  refs: readonly ApiResourceReference[],
  index: number,
): ResourceRef[] {
  return refs.filter((_, i) => i !== index).map((ref) => keptReference(ref));
}
