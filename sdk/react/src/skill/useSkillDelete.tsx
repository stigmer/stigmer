"use client";

/**
 * Deleting a skill, from its own page: one confirmation that does the act
 * (`stigmer.skill.delete`). The server refuses while an agent of the
 * skill's organization names it (STILL_LISTED), so the page, which already
 * read those agents (`useSkillUsers.ts`), opens the dialog refused, naming
 * each with a link and Delete held until none is left; a refusal the page
 * didn't foresee (an agent added since) is answered in the dialog the same
 * way, naming the agents the server named. With no agent, the dialog says
 * so, and that every version goes with the skill.
 *
 * Pinned by `__tests__/SkillDetailView.anatomy.test.tsx`.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */

import { useCallback, useRef, type ReactNode } from "react";
import type { ResourceRef } from "@stigmer/client";
import { useStigmer } from "@stigmer/react-core";
import type { RenderLink } from "../button/LinkButton.js";
import { toast } from "../feedback/toast.js";
import { ListingAgentRows, stillListedBy, type ListingAgent } from "../library-pages/agentStillInUse.js";
import { ConfirmDialog } from "../resource-detail/ConfirmDialog.js";
import type { ConfirmRefusal } from "../resource-detail/types.js";
import { useConfirmAction } from "../resource-detail/useConfirmAction.js";
import type { SkillUser } from "./skill-users.js";

/** The words under the Delete question: every version goes, and it can't be undone. */
export const SKILL_DELETE_DESCRIPTION = "Every version goes with it, and it can't be undone.";

/** The skill to delete, and who the page knows uses it. */
export interface SkillDeleteTarget {
  readonly id: string;
  /** Its name, for the dialog's words. */
  readonly name: string;
  /** The agents of its organization that name it, as the page read them; `null` when the page couldn't tell. */
  readonly users: readonly SkillUser[] | null;
}

/** Return value of {@link useSkillDelete}. */
export interface UseSkillDeleteReturn {
  /** Opens the confirmation; resolves `true` once the skill is deleted. */
  readonly remove: (target: SkillDeleteTarget) => Promise<boolean>;
  /** The confirmation, to mount once beside the caller. */
  readonly dialog: ReactNode;
}

/** "Variance Reporter", "Variance Reporter and Month-end close", "A, B and C". */
function namesOf(agents: readonly ListingAgent[]): string {
  const names = agents.map((agent) => agent.name || agent.slug);
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** The refusal for deleting `name` while `agents` name it; `tried` when the server refused it. */
export function skillStillInUse(
  name: string,
  agents: readonly ListingAgent[],
  tried: boolean,
  hrefOf?: (agent: ListingAgent) => string,
  renderLink?: RenderLink,
): ConfirmRefusal {
  const one = agents.length === 1;
  const where = one ? "Remove it from this agent first, under its Skills" : "Remove it from these agents first, under each one's Skills";
  return {
    title: tried ? `${name} is still in use.` : `Can\u2019t delete it yet: ${namesOf(agents)} ${one ? "uses" : "use"} it.`,
    description: tried ? `${where}, then delete it here. Nothing was deleted.` : `${where}.`,
    content: <ListingAgentRows agents={agents} hrefOf={hrefOf} renderLink={renderLink} />,
  };
}

/**
 * @param agentHref  An agent's page, for the rows' links; plain names without it.
 * @param renderLink Draws those links.
 */
export function useSkillDelete(agentHref?: (ref: ResourceRef) => string, renderLink?: RenderLink): UseSkillDeleteReturn {
  const stigmer = useStigmer();
  const { confirmState, confirm, handleConfirm, handleCancel } = useConfirmAction();
  // The agents a refused delete names, read once after the refusal.
  const named = useRef<readonly ListingAgent[]>([]);
  const hrefOf = agentHref !== undefined ? (agent: ListingAgent) => agentHref({ org: agent.org, slug: agent.slug }) : undefined;

  const remove = useCallback(
    async ({ id, name, users }: SkillDeleteTarget) => {
      const agents: readonly ListingAgent[] = (users ?? []).map((user) => ({ org: user.org, slug: user.slug, name: user.name }));
      const deleted = await confirm({
        title: `Delete ${name}?`,
        description: SKILL_DELETE_DESCRIPTION,
        confirmLabel: `Delete ${name}`,
        variant: "destructive",
        ...(users !== null && users.length === 0
          ? { content: <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">No agent in its organization uses {name}.</p> }
          : {}),
        ...(agents.length > 0 ? { refused: skillStillInUse(name, agents, false, hrefOf, renderLink) } : {}),
        action: async () => {
          try {
            await stigmer.skill.delete(id);
          } catch (error) {
            const listed = stillListedBy(error);
            if (listed !== null) {
              named.current = await Promise.all(
                listed.map(async (agent) => {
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
        refusal: (error) => (stillListedBy(error) === null ? null : skillStillInUse(name, named.current, true, hrefOf, renderLink)),
      });
      if (deleted) toast.success(`${name} deleted`);
      return deleted;
    },
    [confirm, stigmer, hrefOf, renderLink],
  );

  return {
    remove,
    dialog: <ConfirmDialog state={confirmState} onConfirm={handleConfirm} onCancel={handleCancel} />,
  };
}
