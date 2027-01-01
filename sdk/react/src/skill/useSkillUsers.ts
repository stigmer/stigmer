"use client";

/**
 * The agents of a skill's own organization that name it
 * (`agent.listBySkill`), read to the end once for the skill's page, each
 * with how it follows the skill (`skill-users.ts`). The page's Used by,
 * its facts, its Versions marks and its Delete read this one set, so they
 * agree. Only the agents the viewer may see come back, and never another
 * organization's.
 *
 * A server older than the read answers it UNIMPLEMENTED: `unsupported`
 * says so and the page says it can't tell who uses the skill, rather than
 * saying no agent does.
 *
 * Pinned by `__tests__/SkillDetailView.anatomy.test.tsx`.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */

import { useMemo } from "react";
import { create } from "@bufbuild/protobuf";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { ListAgentsBySkillRequestSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/io_pb";
import { useStigmer } from "@stigmer/react-core";
import { LIST_PAGE_MAX, readEveryPage, useFetch } from "@stigmer/react-core/internal";
import { isUnimplemented } from "../internal/isUnimplemented.js";
import { skillUsersOf, type SkillUser } from "./skill-users.js";

/** Return value of {@link useSkillUsers}. */
export interface SkillUsers {
  /** The agents, newest first; `null` while the read is in flight, failed, or unsupported. */
  readonly users: readonly SkillUser[] | null;
  readonly isLoading: boolean;
  /** Why the read failed; `null` while it hasn't, and for an older server. */
  readonly error: Error | null;
  /** The server doesn't have this read yet. */
  readonly unsupported: boolean;
  readonly refetch: () => void;
}

const NO_AGENTS: Agent[] = [];

/**
 * @param skillId The skill's id; nothing is read while it is empty.
 * @param org     The skill's own organization (its `metadata.org`).
 */
export function useSkillUsers(skillId: string, org: string): SkillUsers {
  const stigmer = useStigmer();
  const read = useFetch(
    skillId !== "" && org !== ""
      ? () =>
          readEveryPage((pageToken) =>
            stigmer.agent.listBySkill(
              create(ListAgentsBySkillRequestSchema, { skillId, org, pageSize: LIST_PAGE_MAX, pageToken }),
            ),
          )
      : null,
    [skillId, org, stigmer],
    NO_AGENTS,
  );
  const unsupported = read.error !== null && isUnimplemented(read.error);
  const users = useMemo(() => skillUsersOf(read.data, skillId), [read.data, skillId]);
  return {
    users: read.isLoading || read.error !== null ? null : users,
    isLoading: read.isLoading,
    error: unsupported ? null : read.error,
    unsupported,
    refetch: read.refetch,
  };
}
