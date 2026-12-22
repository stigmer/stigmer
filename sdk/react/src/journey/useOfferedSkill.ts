"use client";

// The ready-made skill the journey offers an agent it made, "Spreadsheet
// export" from `@stigmer/examples`, and the one way it is added. An
// organization that has a skill of that name keeps it as it is (pushing
// over it would make a new version of their skill); one that has none gets
// it made from the shipped SKILL.md, by a person the server lets make
// skills (`can_create_skill`, asked fail closed); anyone else is told an
// admin adds skills. Then the reference is added to the agent through the
// page's own save. The Make it yours tab and the agent overview's Skills
// part both offer it through this hook, so the two never differ.

import { useCallback, useState } from "react";
import { create } from "@bufbuild/protobuf";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { PushSkillRequestSchema } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/io_pb";
import { isNotFound, type AgentInput } from "@stigmer/client";
import { skillById } from "@stigmer/examples";
import { useStigmer } from "@stigmer/react-core";
import { useFetch } from "@stigmer/react-core/internal";
import { useCheckPermission } from "../grant/useCheckPermission.js";
import { keptReference } from "../internal/kept-reference.js";
import { asSentence, serverSentence } from "../internal/server-words.js";

/** The ready-made skill the journey offers. */
export const OFFERED_SKILL_ID = "spreadsheet-export";

/** Its shipped SKILL.md; examples/scripts/generate.test.mjs holds this id in the catalogue. */
export const OFFERED_SKILL = skillById(OFFERED_SKILL_ID);

/** The page's own field save, so an add shows everywhere on the page at once. */
export type SaveAgentField = <K extends keyof AgentInput>(
  field: K,
  value: AgentInput[K],
) => Promise<boolean>;

/** What {@link useOfferedSkill} returns. */
export interface OfferedSkill {
  /** The agent already lists it. */
  readonly has: boolean;
  /** The organization has none and this person may not make one: an admin adds skills. */
  readonly refused: boolean;
  /** It can be added now. */
  readonly ready: boolean;
  readonly adding: boolean;
  /** Adds it: makes it first when the organization has none, then saves the agent's skills. */
  readonly add: () => Promise<void>;
  /** Asking whether the organization has it failed. */
  readonly readError: Error | null;
  /** Why the last add failed, as a sentence ending in "Try again." */
  readonly failure: string | null;
}

/** Whether the organization has the offered skill: `true`, `false`, or undefined while asking. */
function useSkillExists(
  org: string,
  ask: boolean,
): {
  readonly exists: boolean | undefined;
  readonly error: Error | null;
  readonly recheck: () => void;
} {
  const stigmer = useStigmer();
  const { data, error, refetch } = useFetch<boolean | undefined>(
    ask && org !== ""
      ? async () => {
          try {
            await stigmer.skill.getByReference({ org, slug: OFFERED_SKILL_ID });
            return true;
          } catch (err) {
            if (isNotFound(err)) return false;
            throw err;
          }
        }
      : null,
    [stigmer, org, ask],
    undefined,
  );
  return { exists: data, error, recheck: refetch };
}

/**
 * The offered skill's state for `agent`, and its add. `saveError` is the
 * page's last failed save; one of `skillRefs` is said as this add's failure.
 */
export function useOfferedSkill(
  agent: Agent,
  saveField: SaveAgentField,
  saveError: { readonly field: string; readonly message: string } | null,
  onAdded: () => void,
): OfferedSkill {
  const stigmer = useStigmer();
  const org = agent.metadata?.org ?? "";
  const refs = agent.spec?.skillRefs ?? [];
  const has = refs.some((ref) => ref.slug === OFFERED_SKILL_ID);
  const { exists, error: readError, recheck } = useSkillExists(org, !has);
  // Making a skill is an act: asked only while the organization has none.
  const createSkill = useCheckPermission(
    !has && exists === false ? { kind: "organization", id: org } : null,
    "can_create_skill",
    { fail: "closed" },
  );
  const [adding, setAdding] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const name = OFFERED_SKILL?.name ?? OFFERED_SKILL_ID;

  const add = useCallback(async () => {
    /* v8 ignore next -- @preserve: examples/scripts/generate.test.mjs holds the id spreadsheet-export in the shipped catalogue */
    if (OFFERED_SKILL === undefined) return;
    setAdding(true);
    setFailure(null);
    try {
      if (exists === false) {
        const { strToU8, zipSync } = await import("fflate");
        const artifact = zipSync({ "SKILL.md": strToU8(OFFERED_SKILL.text) });
        await stigmer.skill.push(
          create(PushSkillRequestSchema, { org, artifact }),
        );
        // Made now: a retry after a failed save adds it, never pushes again.
        recheck();
      }
      const kept = refs.map((ref) =>
        keptReference({
          org: ref.org || org,
          slug: ref.slug,
          ...(ref.id ? { id: ref.id } : {}),
          ...(ref.version ? { version: ref.version } : {}),
        }),
      );
      if (
        await saveField("skillRefs", [...kept, { org, slug: OFFERED_SKILL_ID }])
      )
        onAdded();
    } catch (err) {
      setFailure(`${name} wasn't added. ${serverSentence(err)} Try again.`);
    } finally {
      setAdding(false);
    }
  }, [exists, stigmer, org, refs, saveField, recheck, onAdded, name]);

  const saveFailed =
    saveError?.field === "skillRefs"
      ? `${name} wasn't added. ${asSentence(saveError.message)} Try again.`
      : null;
  return {
    has,
    refused: exists === false && !createSkill.isLoading && !createSkill.allowed,
    ready: has || exists === true || (exists === false && createSkill.allowed),
    adding,
    add,
    readError,
    failure: failure ?? saveFailed,
  };
}
