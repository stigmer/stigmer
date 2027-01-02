"use client";

/**
 * The skills that come with an organization's installed plugins, counted
 * for the Skills list's line pointing to them: a plugin's skills ride in
 * its archive and are listed on the plugin's page, never as skill rows.
 * It walks every page of the plugin list, as the marketplace's Installed
 * marks do (`useInstalledPluginSlugs.ts`).
 *
 * Internal to the kit.
 */
import { create } from "@bufbuild/protobuf";
import { ListPluginsRequestSchema } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/io_pb";
import { useStigmer } from "@stigmer/react-core";
import { LIST_PAGE_MAX, readEveryPage, useFetch } from "@stigmer/react-core/internal";

/** How many skills the installed plugins carry, and how many plugins carry one. */
export interface InstalledPluginSkills {
  readonly skills: number;
  readonly plugins: number;
}

/** The count; `null` while it loads, when it couldn't be read, or with no `org`. */
export function useInstalledPluginSkills(org: string | null): InstalledPluginSkills | null {
  const stigmer = useStigmer();
  const { data, isLoading, error } = useFetch(
    org
      ? async (): Promise<InstalledPluginSkills> => {
          const plugins = await readEveryPage((pageToken) =>
            stigmer.plugin.list(create(ListPluginsRequestSchema, { org, pageSize: LIST_PAGE_MAX, pageToken })),
          );
          const carrying = plugins.map((plugin) => plugin.status?.skills.length ?? 0).filter((count) => count > 0);
          return { skills: carrying.reduce((sum, count) => sum + count, 0), plugins: carrying.length };
        }
      : null,
    [org, stigmer],
    null,
  );
  return isLoading || error !== null ? null : data;
}
