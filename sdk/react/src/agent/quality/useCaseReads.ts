"use client";

/**
 * The reads Quality's Cases makes beyond the agent's evals: one case of
 * the agent's own, read from its files when it is opened, and the cases
 * each attached plugin brings.
 *
 * A case's files come in the evals' archive (`download-archive.ts`, checked
 * against its digest), read with the format's own reader
 * (`readEvalFolder`), so what the case asks, how each try is checked, what
 * it may use and the files it brings read as the server runs them. A
 * plugin's cases are the plugin's install record (`status.evals`), read
 * for every plugin the agent attaches; a plugin that can't be read is
 * left out, never an error for the room.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */

import { unzipSync } from "fflate";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { PluginEvalSuiteCase } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/status_pb";
import { inMemoryPluginFiles, readEvalFolder, type EvalCase } from "@stigmer/plugin-package";
import { useStigmer } from "@stigmer/react-core";
import { useFetch } from "@stigmer/react-core/internal";
import { readAgentEvalsArchive } from "../../eval/download-archive.js";

/** Return value of {@link useCaseDetail}. */
export interface UseCaseDetailReturn {
  /** The case as its files say; `null` while read, or when it failed. */
  readonly evalCase: EvalCase | null;
  readonly isLoading: boolean;
  readonly error: Error | null;
  readonly refetch: () => void;
}

/** One case of the agent's own, read from its files. An empty agent id or case name asks nothing. */
export function useCaseDetail(agentId: string, caseName: string): UseCaseDetailReturn {
  const stigmer = useStigmer();
  const { data, isLoading, error, refetch } = useFetch(
    agentId !== "" && caseName !== ""
      ? async (): Promise<EvalCase | null> => {
          const archive = await readAgentEvalsArchive(stigmer, agentId, "");
          const entries = new Map(Object.entries(unzipSync(archive.bytes)).filter(([path]) => !path.endsWith("/")));
          const found = readEvalFolder(inMemoryPluginFiles(entries)).cases.find((evalCase) => evalCase.name === caseName);
          if (found === undefined) throw new Error(`The agent's evals hold no case named ${caseName}.`);
          return found;
        }
      : null,
    [agentId, caseName, stigmer],
    null,
  );
  return { evalCase: data, isLoading, error, refetch };
}

/** One attached plugin and the cases it brings. */
export interface PluginCases {
  readonly pluginId: string;
  readonly slug: string;
  readonly cases: readonly PluginEvalSuiteCase[];
}

/** Return value of {@link usePluginCases}. */
export interface UsePluginCasesReturn {
  readonly plugins: readonly PluginCases[];
  readonly isLoading: boolean;
}

const NONE: readonly PluginCases[] = [];

/** The cases every plugin `agent` attaches brings; none for a guest (`skip`). */
export function usePluginCases(agent: Agent, skip: boolean): UsePluginCasesReturn {
  const stigmer = useStigmer();
  const refs = (agent.spec?.plugins ?? []).filter((ref) => ref.slug !== "");
  const key = refs.map((ref) => `${ref.org}/${ref.slug}`).join(",");
  const { data, isLoading } = useFetch(
    !skip && refs.length > 0
      ? async (): Promise<readonly PluginCases[]> => {
          const read = await Promise.all(
            refs.map(async (ref): Promise<PluginCases | null> => {
              try {
                const plugin = await stigmer.plugin.getByReference({ org: ref.org || (agent.metadata?.org ?? ""), slug: ref.slug });
                return {
                  pluginId: plugin.metadata?.id ?? "",
                  slug: plugin.metadata?.slug || ref.slug,
                  cases: plugin.status?.evals?.cases ?? [],
                };
              } catch {
                return null;
              }
            }),
          );
          return read.filter((entry): entry is PluginCases => entry !== null && entry.cases.length > 0);
        }
      : null,
    [key, skip, stigmer],
    NONE,
  );
  return { plugins: data, isLoading };
}
