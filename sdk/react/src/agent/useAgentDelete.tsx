"use client";

/**
 * Deleting an agent, one flow for the agents list and the agent's own page:
 * one confirmation that does the act (`stigmer.agent.delete`), and a delete
 * the server refuses because other agents still list it as a subagent
 * (STILL_LISTED) answered in the dialog, naming each of them
 * (`../library-pages/agentStillInUse.tsx`), their names read once, only
 * after that refusal. The page adds what goes with the agent (`content`)
 * and, when an agent it can see lists this one, opens with the refusal
 * under the question and Delete held (`refused`), so Delete is never
 * offered only to be refused.
 *
 * Pinned by `library-pages/__tests__/LibrarySections.test.tsx` and
 * `agent/__tests__/AgentDetailView.where.test.tsx`.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */

import { useCallback, useRef, type ReactNode } from "react";
import { useStigmer } from "@stigmer/react-core";
import type { RenderLink } from "../button/LinkButton.js";
import { toast } from "../feedback/toast.js";
import { AGENT_DELETE_DESCRIPTION } from "../library-pages/agentDeleteDescription.js";
import { agentStillInUse, stillListedBy, type ListingAgent } from "../library-pages/agentStillInUse.js";
import { ConfirmDialog } from "../resource-detail/ConfirmDialog.js";
import type { ConfirmRefusal } from "../resource-detail/types.js";
import { useConfirmAction } from "../resource-detail/useConfirmAction.js";

/** The agent to delete, and what the confirmation shows with it. */
export interface AgentDeleteTarget {
  readonly id: string;
  /** Its display name, for the dialog's words. */
  readonly name: string;
  /** Drawn under the question: what goes with it. */
  readonly content?: ReactNode;
  /** Opens refused, with this answer, when the page already knows the server would refuse. */
  readonly refused?: ConfirmRefusal;
}

/** Return value of {@link useAgentDelete}. */
export interface UseAgentDeleteReturn {
  /** Opens the confirmation; resolves `true` once the agent is deleted. */
  readonly remove: (target: AgentDeleteTarget) => Promise<boolean>;
  /** The confirmation, to mount once beside the caller. */
  readonly dialog: ReactNode;
}

/**
 * @param hrefOf     A listing agent's page, for the refusal's links; its rows are plain names without it.
 * @param renderLink Draws those links.
 */
export function useAgentDelete(hrefOf?: (agent: ListingAgent) => string, renderLink?: RenderLink): UseAgentDeleteReturn {
  const stigmer = useStigmer();
  const { confirmState, confirm, handleConfirm, handleCancel } = useConfirmAction();
  // The names of the agents a refused delete names, read once after the refusal.
  const listers = useRef<readonly ListingAgent[]>([]);

  const remove = useCallback(
    async ({ id, name, content, refused }: AgentDeleteTarget) => {
      // The dialog deletes: it waits while the server answers and says a refusal in place.
      const deleted = await confirm({
        title: `Delete ${name}?`,
        description: AGENT_DELETE_DESCRIPTION,
        confirmLabel: "Delete",
        variant: "destructive",
        ...(content !== undefined ? { content } : {}),
        ...(refused !== undefined ? { refused } : {}),
        action: async () => {
          try {
            await stigmer.agent.delete(id);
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
        refusal: (error) => (stillListedBy(error) === null ? null : agentStillInUse(name, listers.current, hrefOf, renderLink)),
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
