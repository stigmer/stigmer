/**
 * Skill version resolution — the skill binding of the shared
 * content-addressed version steps (pipeline/steps/version-history.ts): the
 * getByReference version ladder and the paginated version history. The
 * ladder, the is_current rule and the pagination live in the shared module,
 * shared with plugins; what
 * is a skill's is here: the schema, the noun in sentences, the head hash in
 * status.version_hash, the live tag in spec.tag (which a fetched version
 * carries from the audit column), the SkillVersionEntry
 * mapping (pushed_at/pushed_by prefer the spec-audit updated stamps and fall
 * back to created, because first pushes only carry created), and each
 * entry's number, its place in the history counted at read.
 *
 * Proven by __tests__/skill.test.ts's ladder and pagination blocks and
 * the conformance suite's getByReference/listVersions blocks.
 */
import { create } from "@bufbuild/protobuf";

import { SkillSchema } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/api_pb";
import type { Skill } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/api_pb";
import { SkillQueryController } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/query_pb";
import {
  ListSkillVersionsResponseSchema,
  SkillVersionEntrySchema,
} from "@stigmer/apis/ai/stigmer/agentic/skill/v1/io_pb";
import type {
  ListSkillVersionsResponse,
  SkillVersionEntry,
} from "@stigmer/apis/ai/stigmer/agentic/skill/v1/io_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import type { ApiResourceReference } from "@stigmer/apis/ai/stigmer/commons/apiresource/io_pb";

import type { PipelineStep } from "../../pipeline/pipeline.js";
import type { Store } from "../../store/interface.js";
import {
  LIST_VERSIONS_HEAD_HASH_KEY,
  LIST_VERSIONS_RESOURCE_ID_KEY,
  LIST_VERSIONS_RESPONSE_KEY,
  loadByReferenceWithVersion,
  newLoadAndMapVersionsStep as newSharedLoadAndMapVersionsStep,
  newLoadByReferenceWithVersionStep,
  newResolveBySlugForVersionsStep,
} from "../../pipeline/steps/version-history.js";
import type { VersionHistoryBinding } from "../../pipeline/steps/version-history.js";

/** The context keys the controller's mid-chain authorize step reads. */
export const LIST_VERSIONS_SKILL_ID_KEY = LIST_VERSIONS_RESOURCE_ID_KEY;
export { LIST_VERSIONS_HEAD_HASH_KEY, LIST_VERSIONS_RESPONSE_KEY };

type GetByReferenceDesc =
  typeof SkillQueryController.method.getByReference.input;
type ListVersionsDesc = typeof SkillQueryController.method.listVersions.input;

/** Where a skill keeps its hash and its tag, and how its history renders. */
const skillVersionBinding: VersionHistoryBinding<
  typeof SkillSchema,
  ListVersionsDesc,
  SkillVersionEntry,
  ListSkillVersionsResponse
> = {
  kind: ApiResourceKind.skill,
  schema: SkillSchema,
  noun: "skill",
  headHashOf: (skill) => skill.status?.versionHash ?? "",
  liveTagOf: (skill) => skill.spec?.tag ?? "",
  // A fetched version reports the tag it holds now (the audit column), not
  // the one it was pushed with.
  overlayTag: (skill, tag) => {
    if (skill.spec !== undefined) {
      skill.spec.tag = tag;
    }
  },
  input: (req) => req,
  mapEntry: mapSkillToVersionEntry,
  response: (entries, nextPageToken) =>
    create(ListSkillVersionsResponseSchema, { entries, nextPageToken }),
  numberEntry: (entry, number) => {
    entry.number = number;
  },
};

/**
 * The skill a reference names, at its version (the head when it names
 * none), in the reference's organization or `org` when it names none.
 * NotFound names the skill or the version; asks no authorization.
 */
export function loadSkillByReference(
  store: Store,
  ref: ApiResourceReference,
  org: string,
): Promise<Skill> {
  return loadByReferenceWithVersion(store, skillVersionBinding, {
    ...ref,
    org: ref.org === "" ? org : ref.org,
  });
}

/** LoadSkillByReference — the reference + version ladder. */
export function newLoadSkillByReferenceStep(
  store: Store,
): PipelineStep<GetByReferenceDesc> {
  return newLoadByReferenceWithVersionStep(
    store,
    skillVersionBinding,
    "LoadSkillByReference",
  );
}

/** ResolveSkillBySlug — resolves the skill and captures the head hash. */
export function newResolveSkillBySlugStep(
  store: Store,
): PipelineStep<ListVersionsDesc> {
  return newResolveBySlugForVersionsStep(
    store,
    skillVersionBinding,
    "ResolveSkillBySlug",
  );
}

/** LoadAndMapVersions — audit records → entries → one page. */
export function newLoadAndMapVersionsStep(
  store: Store,
): PipelineStep<ListVersionsDesc> {
  return newSharedLoadAndMapVersionsStep(
    store,
    skillVersionBinding,
    "LoadAndMapVersions",
  );
}

/**
 * Maps an archived Skill snapshot to a version entry.
 */
function mapSkillToVersionEntry(
  skill: Skill,
  isCurrent: boolean,
  tag: string,
): SkillVersionEntry {
  const entry = create(SkillVersionEntrySchema, { isCurrent, tag });

  if (skill.status !== undefined) {
    entry.versionHash = skill.status.versionHash;
    entry.artifactStorageKey = skill.status.artifactStorageKey;
    entry.gitProvenance = skill.status.gitProvenance;

    const specAudit = skill.status.audit?.specAudit;
    if (specAudit !== undefined) {
      entry.pushedAt = specAudit.updatedAt ?? specAudit.createdAt;
      entry.pushedBy = specAudit.updatedBy ?? specAudit.createdBy;
    }
  }

  if (skill.metadata?.version !== undefined) {
    entry.message = skill.metadata.version.message;
  }

  return entry;
}
