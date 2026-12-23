"use client";

// Two reads about the agents an agent hands work to, for its versions:
//   - each subagent's pin as a number ("version 2"): a pin is the version's
//     hash, and `agent.getVersion` answers its number. A pin the viewer
//     can't read, or one from before versions were numbered, keeps its tag
//     or short code;
//   - whether the viewer may run each subagent (`can_execute`), which a save
//     asks of every pin it moves, so Go back can say so before it is
//     pressed. A check that fails answers yes: the save still judges it.
// Pinned by `__tests__/AgentVersionsTab.test.tsx`.

import { useCallback } from "react";
import { create } from "@bufbuild/protobuf";
import { GetAgentVersionInputSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/version_pb";
import type { ApiResourceReference } from "@stigmer/apis/ai/stigmer/commons/apiresource/io_pb";
import { ApiResourceRefSchema } from "@stigmer/apis/ai/stigmer/iam/grant/v1/spec_pb";
import { CheckMyPermissionInputSchema } from "@stigmer/apis/ai/stigmer/iam/grant/v1/io_pb";
import { useStigmer } from "@stigmer/react-core";
import { useFetch } from "@stigmer/react-core/internal";

const HASH = /^[a-f0-9]{64}$/;

/** A pin's key: the subagent and the version it names. */
function pinKey(ref: ApiResourceReference): string {
  return `${ref.id}@${ref.version.trim()}`;
}

/** A pin in words when its number isn't known: its tag, its short code, or "latest". */
export function pinFallback(ref: ApiResourceReference): string {
  const version = ref.version.trim();
  if (version === "" || version === "latest") return "latest";
  return HASH.test(version) ? version.slice(0, 12) : version;
}

const NO_NUMBERS: ReadonlyMap<string, number> = new Map();

/**
 * How each pin among `refs` reads: "version 2" where its number is known,
 * else its tag or short code. One `getVersion` per distinct hash pin.
 */
export function usePinWords(
  refs: readonly ApiResourceReference[],
): (ref: ApiResourceReference) => string {
  const stigmer = useStigmer();
  const pins = [
    ...new Set(
      refs
        .filter((ref) => ref.id !== "" && HASH.test(ref.version.trim()))
        .map(pinKey),
    ),
  ].sort();
  const { data: numbers } = useFetch(
    pins.length > 0
      ? async (): Promise<ReadonlyMap<string, number>> => {
          const answers = await Promise.all(
            pins.map(async (key) => {
              const [agentId = "", versionHash = ""] = key.split("@");
              try {
                const entry = await stigmer.agent.getVersion(
                  create(GetAgentVersionInputSchema, { agentId, versionHash }),
                );
                return [key, entry.number] as const;
              } catch {
                return [key, 0] as const;
              }
            }),
          );
          return new Map(answers.filter(([, number]) => number > 0));
        }
      : null,
    [pins.join("\n"), stigmer],
    NO_NUMBERS,
  );
  return useCallback(
    (ref: ApiResourceReference) => {
      const number = numbers.get(pinKey(ref));
      return number !== undefined ? `version ${number}` : pinFallback(ref);
    },
    [numbers],
  );
}

const NO_ANSWERS: ReadonlyMap<string, boolean> = new Map();

/** Return value of {@link useRunnableAgents}. */
export interface RunnableAgents {
  /** `false` only for a clear no; an id whose check failed isn't in the map. */
  readonly runnable: ReadonlyMap<string, boolean>;
  /** The checks for the ids now asked haven't all answered. */
  readonly isLoading: boolean;
}

/**
 * Which of the agents `ids` the viewer may run, and whether the checks
 * for those ids are still out.
 */
export function useRunnableAgents(ids: readonly string[]): RunnableAgents {
  const stigmer = useStigmer();
  const asked = [...new Set(ids.filter((id) => id !== ""))].sort();
  const { data, isLoading, isRefetching } = useFetch(
    asked.length > 0
      ? async (): Promise<ReadonlyMap<string, boolean>> => {
          const answers = await Promise.all(
            asked.map(async (id) => {
              try {
                const result = await stigmer.grant.checkMyPermission(
                  create(CheckMyPermissionInputSchema, {
                    resource: create(ApiResourceRefSchema, {
                      kind: "agent",
                      id,
                    }),
                    relation: "can_execute",
                  }),
                );
                return [id, result.isAuthorized] as const;
              } catch {
                return null;
              }
            }),
          );
          return new Map(answers.filter((answer) => answer !== null));
        }
      : null,
    [asked.join("\n"), stigmer],
    NO_ANSWERS,
  );
  // A read again for other ids still shows the last ids' answers.
  return { runnable: data, isLoading: isLoading || isRefetching };
}
