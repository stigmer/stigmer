"use client";

// The Library's Agents list: the organization's agents as rows, newest first
// until a search, with New agent in the header. New agent shows only to
// someone the server lets create one (admins, and members while the
// organization lets members create agents). YAML is applied from the
// Library home and New agent's "Have it as a file?", and an agent's own is
// edited on its page. A row shows the agent's own picture (the robot when
// it has none), "Private" when only its owner can see it, and who made it
// and when, by the maker rule the agent page's header keeps; the same row
// while searching, so nothing moves as you type. A row opens the agent;
// Start session, at the row's end when it is pointed at (always on a phone)
// and first in its menu, opens a new session with that agent chosen, where
// the host offers it; its other acts copy its reference and, only on the
// server's yes for that agent, delete it after a confirmation in the agent
// page's words. A
// delete refused because other agents list it as a subagent names each of
// them with a link (agentStillInUse.tsx), reading their names once, only
// after that refusal.

import { useCallback, useMemo, useRef } from "react";
import { Bot, Plus } from "lucide-react";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import type { SearchResult } from "@stigmer/apis/ai/stigmer/search/v1/io_pb";
import { createLibraryListFn, useStigmer } from "@stigmer/react-core";
import { Button } from "../button/Button.js";
import { LinkButton } from "../button/LinkButton.js";
import { makerName } from "../internal/maker-name.js";
import { ROW_ACT_REVEAL } from "../internal/quiet-reveal.js";
import { ResourceWorkbench } from "../resource-workbench/components/ResourceWorkbench.js";
import { useActiveOrgId, useOptionalOrg } from "../organization/OrgProvider.js";
import { useOrgSlugForId } from "../organization/useOrgRefs.js";
import { useCanCreateAgent } from "../agent/useCanCreateAgent.js";
import { useConfirmAction } from "../resource-detail/useConfirmAction.js";
import { ConfirmDialog } from "../resource-detail/ConfirmDialog.js";
import { AGENT_DELETE_DESCRIPTION } from "./agentDeleteDescription.js";
import { agentStillInUse, stillListedBy, type ListingAgent } from "./agentStillInUse.js";
import { toast } from "../feedback/toast.js";
import { LIBRARY_HREFS, type LibraryResourceRef, type LibrarySectionNavigation } from "./navigation.js";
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

/** Props for {@link LibraryAgentsSection}. */
export interface LibraryAgentsSectionProps extends LibrarySectionNavigation {
  /** Where New agent goes. @default "/library/agents/new" */
  readonly createHref?: string;
  /**
   * Opens a new session with the row's agent chosen, as the agent page's own
   * Start session does. It gets the ref `onOpen` gets (the organization as
   * the agent names it). Without it, no row offers Start session.
   */
  readonly onStartSession?: (agent: LibraryResourceRef) => void;
}

/** A search that matches no agent, in the drawn words. */
const NO_MATCH = {
  title: (query: string) => `No agent matches \u201c${query}\u201d.`,
  description: "Search looks in names and in what each agent does. Check the spelling, or see them all.",
};

/**
 * The Library's Agents page: the active organization's agents as rows,
 * newest first, with New agent for someone the server lets create one.
 *
 * @example
 * ```tsx
 * <LibraryAgentsSection
 *   onOpen={({ kind, org, slug }) => window.location.assign(`/library/${kind}/${org}/${slug}`)}
 *   onStartSession={({ org, slug }) => window.location.assign(`/?agent=${encodeURIComponent(`${org}/${slug}`)}`)}
 * />
 * ```
 */
export function LibraryAgentsSection({ onOpen, onStartSession, renderLink, createHref = LIBRARY_HREFS.newAgent }: LibraryAgentsSectionProps) {
  const org = useActiveOrgId();
  const { allowed: canCreateAgent } = useCanCreateAgent(org || null);
  const slugForOrg = useOrgSlugForId();
  const orgName = useOptionalOrg()?.activeOrg?.metadata?.name || slugForOrg(org ?? "");
  const stigmer = useStigmer();
  const { confirmState, confirm, handleConfirm, handleCancel } = useConfirmAction();
  const [refetchToken, refreshList] = useRefetchToken();

  const open = useCallback((item: SearchResult) => onOpen({ kind: "agents", org: item.org, slug: item.slug }), [onOpen]);
  const startSession = useMemo(
    () => (onStartSession ? (item: SearchResult) => onStartSession({ kind: "agents", org: item.org, slug: item.slug }) : undefined),
    [onStartSession],
  );
  // The names of the agents a refused delete names, read once after the refusal.
  const listers = useRef<readonly ListingAgent[]>([]);
  const agentHref = useCallback(
    (agent: ListingAgent) => `${LIBRARY_HREFS.agents}/${encodeURIComponent(slugForOrg(agent.org))}/${encodeURIComponent(agent.slug)}`,
    [slugForOrg],
  );

  const handleDeleteItem = useCallback(
    async (item: SearchResult) => {
      const name = item.name || item.slug;
      // The dialog deletes: it waits while the server answers and says a refusal in place.
      const deleted = await confirm({
        title: `Delete ${name}?`,
        description: AGENT_DELETE_DESCRIPTION,
        confirmLabel: "Delete",
        variant: "destructive",
        action: async () => {
          try {
            await stigmer.agent.delete(item.id);
          } catch (error) {
            const named = stillListedBy(error);
            if (named !== null) {
              // Each agent by its name where it can be read; by its slug where it can't.
              listers.current = await Promise.all(
                named.map(async (agent) => {
                  try {
                    const found = await stigmer.agent.getByReference({ org: agent.org, slug: agent.slug });
                    return { ...agent, name: found.metadata?.name };
                  } catch {
                    return agent;
                  }
                }),
              );
            }
            throw error;
          }
        },
        failureTitle: `Couldn't delete ${name}.`,
        refusal: (error) =>
          stillListedBy(error) === null ? null : agentStillInUse(name, listers.current, agentHref, renderLink),
      });
      if (!deleted) return;
      toast.success(`${name} deleted`);
      refreshList();
    },
    [confirm, stigmer, refreshList, agentHref, renderLink],
  );

  // The organization's agents, newest first, while the search box is
  // empty; search matches once it holds text.
  const listFn = useMemo(() => createLibraryListFn(stigmer, ApiResourceKind.agent), [stigmer]);

  const createAgent = (
    <LinkButton href={createHref} icon={<Plus className="stg:size-3.5" aria-hidden="true" />} renderLink={renderLink}>
      New agent
    </LinkButton>
  );

  return (
    <LibrarySectionFrame
      title="Agents"
      description="Each agent is a job you hand off: what it should do, the model it uses, and the skills and tools it can reach."
      actions={canCreateAgent ? createAgent : undefined}
    >
      <ResourceWorkbench
        refetchToken={refetchToken}
        listFn={listFn}
        org={org}
        columns={SEARCH_RESULT_COLUMNS}
        defaultViewMode="list"
        viewModes={["list"]}
        itemsLabel="agents"
        orderLabel="Newest first"
        noMatch={NO_MATCH}
        searchPlaceholder="Search agents"
        emptyIcon={<Bot className="stg:size-10" aria-hidden="true" />}
        emptyTitle="No agents yet"
        emptyDescription={
          canCreateAgent
            ? "Write what it should do, and it starts working. It can talk, read files and use online tools; give it a computer later if it needs to run commands."
            : `Admins of ${orgName} make agents. Once one does, it shows here and you can start a session with it.`
        }
        emptyAction={canCreateAgent ? createAgent : undefined}
        onItemClick={open}
        renderRow={(item) => {
          const name = item.name || item.slug;
          return (
            <LibraryRow
              icon={item.iconUrl ? <img src={item.iconUrl} alt="" className="stg:size-full stg:object-cover" /> : <Bot />}
              name={libraryNameLink({ kind: "agents", org: slugForOrg(item.org), slug: item.slug }, name, () => open(item), renderLink)}
              tags={visibilityTag(item.visibility)}
              description={item.description}
              made={{ by: makerName(item.createdBy), at: item.createdAt }}
              act={
                startSession && (
                  <Button
                    variant="outline"
                    size="xs"
                    aria-label={`Start session with ${name}`}
                    className={ROW_ACT_REVEAL}
                    onClick={(e) => {
                      e.stopPropagation();
                      startSession(item);
                    }}
                  >
                    Start session
                  </Button>
                )
              }
              menu={
                <LibraryRowActions
                  resource={{ kind: "agent", id: item.id }}
                  name={name}
                  onStartSession={startSession && (() => startSession(item))}
                  onCopySlug={() => copyReference(slugForOrg(item.org), item.slug, "agent")}
                  onDelete={() => void handleDeleteItem(item)}
                />
              }
            />
          );
        }}
        aria-label="Agent workbench"
      />

      <ConfirmDialog state={confirmState} onConfirm={handleConfirm} onCancel={handleCancel} />
    </LibrarySectionFrame>
  );
}
