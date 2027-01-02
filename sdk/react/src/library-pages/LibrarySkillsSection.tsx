"use client";

// The Library's Skills list: the organization's own skills as rows, newest
// first until a search, each with the one line every agent that names it
// sees, and for someone the server lets upload one (an admin,
// `can_create_skill`) Upload skill. The page's line says what a skill is
// and how it reaches an agent; the skills that come with plugins are
// counted under the rows and pointed to, not listed. An empty list shows
// what a package holds and the command that pushes one. A row opens the
// skill; its acts copy its reference and, only on the server's yes for that
// skill, delete it: the confirmation names the agents that use it first
// and holds Delete until none does (`skill/useSkillDelete.tsx`).

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Plug, Plus } from "lucide-react";
import { create } from "@bufbuild/protobuf";
import type { ResourceRef } from "@stigmer/client";
import { ListAgentsBySkillRequestSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/io_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import type { SearchResult } from "@stigmer/apis/ai/stigmer/search/v1/io_pb";
import { createLibraryListFn, useStigmer } from "@stigmer/react-core";
import { LIST_PAGE_MAX, readEveryPage } from "@stigmer/react-core/internal";
import { cn } from "@stigmer/design-tokens";
import { cardClasses } from "../internal/surface/Card.js";
import { anchorLink, LinkButton, type RenderLink } from "../button/LinkButton.js";
import { ResourceWorkbench } from "../resource-workbench/components/ResourceWorkbench.js";
import { useActiveOrgId, useOptionalOrg } from "../organization/OrgProvider.js";
import { useOrgSlugForId } from "../organization/useOrgRefs.js";
import { useInstalledPluginSkills } from "../plugin/useInstalledPluginSkills.js";
import { PackageShape } from "../skill/internal/PackageShape.js";
import { SkillGlyph } from "../skill/internal/SkillGlyph.js";
import { skillUsersOf } from "../skill/skill-users.js";
import { useCanCreateSkill } from "../skill/useCanCreateSkill.js";
import { useSkillCount } from "../skill/useSkillCount.js";
import { useSkillDelete } from "../skill/useSkillDelete.js";
import { LIBRARY_HREFS, type LibrarySectionNavigation } from "./navigation.js";
import {
  LibraryRow,
  libraryNameLink,
  LibraryRowActions,
  LibrarySectionFrame,
  SEARCH_RESULT_COLUMNS,
  copyReference,
  useRefetchToken,
  visibilityTag,
} from "./LibrarySectionFrame.js";

/** Props for {@link LibrarySkillsSection}. */
export interface LibrarySkillsSectionProps extends LibrarySectionNavigation {
  /** Where Upload skill goes. @default "/library/skills/new" */
  readonly createHref?: string;
  /** Where the line about plugins' skills points. @default "/library/plugins" */
  readonly pluginsHref?: string;
  /**
   * An agent's page, for the Delete confirmation's links to the agents using
   * a skill. @default the Library's address, `/library/agents/<org slug>/<slug>`
   */
  readonly agentHref?: (ref: ResourceRef) => string;
}

/** The line under the page's title: what a skill is, and how one reaches an agent. */
export const SKILLS_LIST_LINE = "Know-how an agent reads when a task calls for it. A skill reaches an agent when the agent names it.";

const NO_MATCH = {
  title: (query: string) => `No skill matches \u201c${query}\u201d.`,
  description: "Search looks at each skill\u2019s name and line. Skills that come with plugins are on each plugin\u2019s page.",
};

/**
 * The Library's Skills page: the active organization's skills as rows, with
 * Upload skill for an admin.
 *
 * @example
 * ```tsx
 * <LibrarySkillsSection onOpen={({ kind, org, slug }) => window.location.assign(`/library/${kind}/${org}/${slug}`)} />
 * ```
 */
export function LibrarySkillsSection({
  onOpen,
  renderLink,
  createHref = LIBRARY_HREFS.newSkill,
  pluginsHref = LIBRARY_HREFS.plugins,
  agentHref,
}: LibrarySkillsSectionProps) {
  const org = useActiveOrgId();
  const { allowed: canUpload, isLoading: checkingUpload } = useCanCreateSkill(org || null);
  const slugForOrg = useOrgSlugForId();
  const orgName = useOptionalOrg()?.activeOrg?.metadata?.name || slugForOrg(org ?? "");
  const stigmer = useStigmer();
  const libraryAgentHref = useCallback(
    (ref: ResourceRef) =>
      `/library/agents/${encodeURIComponent(slugForOrg(ref.org ?? ""))}/${encodeURIComponent(ref.slug ?? "")}`,
    [slugForOrg],
  );
  const { remove, dialog } = useSkillDelete(agentHref ?? libraryAgentHref, renderLink);
  const [refetchToken, refreshList] = useRefetchToken();
  const { count: counted } = useSkillCount(org || null, { refetchToken });
  // The count last read stays over the rows while it is read again after a change.
  const [count, setCount] = useState<number | undefined>(undefined);
  useEffect(() => {
    if (counted !== undefined) setCount(counted);
  }, [counted]);
  const fromPlugins = useInstalledPluginSkills(org || null);

  const open = useCallback((item: SearchResult) => onOpen({ kind: "skills", org: item.org, slug: item.slug }), [onOpen]);

  // The confirmation names the agents that use the skill, so they're read
  // first; a read that fails leaves the server's refusal to name them.
  // One confirmation at a time: presses made while a skill's agents are read are dropped.
  const reading = useRef(false);
  const handleDeleteItem = useCallback(
    async (item: SearchResult) => {
      if (reading.current) return;
      reading.current = true;
      const users = await readEveryPage((pageToken) =>
        stigmer.agent.listBySkill(create(ListAgentsBySkillRequestSchema, { skillId: item.id, org: item.org, pageSize: LIST_PAGE_MAX, pageToken })),
      ).then(
        (agents) => skillUsersOf(agents, item.id),
        () => null,
      );
      reading.current = false;
      if (await remove({ id: item.id, name: item.name || item.slug, users })) refreshList();
    },
    [stigmer, remove, refreshList],
  );

  // The organization's skills, newest first, while the search box is
  // empty; search matches once it holds text.
  const listFn = useMemo(() => createLibraryListFn(stigmer, ApiResourceKind.skill), [stigmer]);

  const uploadSkill = (
    <LinkButton href={createHref} icon={<Plus className="stg:size-3.5" aria-hidden="true" />} renderLink={renderLink}>
      Upload skill
    </LinkButton>
  );

  return (
    <LibrarySectionFrame title="Skills" description={SKILLS_LIST_LINE} actions={canUpload ? uploadSkill : undefined}>
      <ResourceWorkbench
        refetchToken={refetchToken}
        listFn={listFn}
        org={org}
        columns={SEARCH_RESULT_COLUMNS}
        defaultViewMode="list"
        viewModes={["list"]}
        itemsLabel="skills"
        noMatch={NO_MATCH}
        searchPlaceholder="Search skills"
        caption={count !== undefined && count > 0 ? `${count === 1 ? "1 skill" : `${count} skills`} \u00b7 each line is what an agent that names the skill always sees` : undefined}
        emptyContent={
          <EmptySkills
            orgName={orgName}
            // The member's words only once the server has said no.
            admin={canUpload || checkingUpload}
            action={canUpload ? uploadSkill : undefined}
          />
        }
        footer={fromPlugins !== null && fromPlugins.skills > 0 ? <FromPlugins {...fromPlugins} href={pluginsHref} renderLink={renderLink} /> : undefined}
        onItemClick={open}
        renderRow={(item) => (
          <LibraryRow
            icon={<SkillGlyph />}
            name={libraryNameLink({ kind: "skills", org: slugForOrg(item.org), slug: item.slug }, item.name || item.slug, () => open(item), renderLink)}
            tags={visibilityTag(item.visibility)}
            description={item.description}
            changedAt={item.updatedAt}
          />
        )}
        renderItemAction={(item) => (
          <LibraryRowActions
            resource={{ kind: "skill", id: item.id }}
            name={item.name || item.slug}
            onCopySlug={() => copyReference(slugForOrg(item.org), item.slug, "skill")}
            onDelete={() => void handleDeleteItem(item)}
          />
        )}
        aria-label="Skill workbench"
      />
      {dialog}
    </LibrarySectionFrame>
  );
}

/** No skill yet: what uploading one does, what a package holds, and the command that pushes one. */
function EmptySkills({ orgName, admin, action }: { readonly orgName: string; readonly admin: boolean; readonly action: ReactNode }) {
  return (
    <div role="status" className={cn(cardClasses({ flush: true }), "stg:flex stg:flex-col stg:p-6")}>
      <div className="stg:flex stg:flex-wrap stg:items-start stg:gap-4">
        <span className="stg:grid stg:size-10 stg:shrink-0 stg:place-items-center stg:rounded-xl stg:bg-muted stg:text-foreground" aria-hidden="true">
          <SkillGlyph className="stg:size-5" />
        </span>
        <div className="stg:flex stg:min-w-60 stg:flex-1 stg:flex-col stg:gap-1">
          <p className="stg:m-0 stg:text-base stg:font-medium stg:text-foreground">No skills in {orgName} yet</p>
          <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">
            {admin
              ? "Package know-how once, then name it in an agent\u2019s Skills. An upload reaches no agent by itself."
              : `Admins of ${orgName} upload skills. An agent uses one only once someone adds it to the agent.`}
          </p>
        </div>
        {action}
      </div>
      <p className="stg:m-0 stg:mt-4 stg:mb-2 stg:text-xs stg:text-muted-foreground">What a skill package holds</p>
      <PackageShape compact />
      <p className="stg:m-0 stg:mt-3 stg:text-xs stg:text-muted-foreground">
        From a repository: <code className="stg:font-mono stg:text-foreground">stigmer push skill ./my-skill</code>
      </p>
    </div>
  );
}

/** The skills the installed plugins carry: counted here, listed on each plugin's page. */
function FromPlugins({
  skills,
  plugins,
  href,
  renderLink = anchorLink,
}: {
  readonly skills: number;
  readonly plugins: number;
  readonly href: string;
  readonly renderLink?: RenderLink;
}) {
  const words =
    skills === 1
      ? "1 more skill comes with a plugin; it\u2019s on the plugin\u2019s page."
      : plugins === 1
        ? `${skills} more skills come with a plugin; they\u2019re on the plugin\u2019s page.`
        : `${skills} more skills come with ${plugins} plugins; they\u2019re on each plugin\u2019s page.`;
  return (
    <p className="stg:m-0 stg:flex stg:items-start stg:gap-1.5">
      <Plug className="stg:mt-0.5 stg:size-3.5 stg:shrink-0" aria-hidden="true" />
      <span>
        {words}{" "}
        {renderLink({ href, className: "stg:text-foreground stg:underline stg:underline-offset-2", children: "Plugins" })}
      </span>
    </p>
  );
}
