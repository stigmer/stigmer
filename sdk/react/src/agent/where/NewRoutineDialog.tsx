"use client";

/**
 * New routine, from an agent's Where it runs: the routines page's own form
 * ({@link RoutineForm}), opened with this agent already picked and still
 * changeable, so the two places can't drift. A routine made here lists in
 * the room at once.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */

import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { RenderLink } from "../../button/LinkButton.js";
import { DialogBody, DialogHeader, DialogShell } from "../../internal/DialogShell.js";
import { RoutineForm } from "../../routine/RoutineForm.js";

/** Props for {@link NewRoutineDialog}. */
export interface NewRoutineDialogProps {
  readonly agent: Agent;
  readonly onClose: () => void;
  /** Called after the routine is made. */
  readonly onCreated: () => void;
  readonly renderLink?: RenderLink;
}

/** The New routine dialog (the module header). */
export function NewRoutineDialog({ agent, onClose, onCreated, renderLink }: NewRoutineDialogProps) {
  const org = agent.metadata?.org ?? "";
  const slug = agent.metadata?.slug ?? "";
  const name = agent.metadata?.name || undefined;
  return (
    <DialogShell open onOpenChange={(open) => !open && onClose()} width="2xl">
      <DialogHeader
        title="New routine"
        description="A routine starts this agent on a schedule with the same message each time."
        onClose={onClose}
      />
      <DialogBody>
        <RoutineForm
          org={org}
          agent={{ org, slug, ...(name !== undefined ? { name } : {}) }}
          onComplete={() => {
            onCreated();
            onClose();
          }}
          onCancel={onClose}
          renderLink={renderLink}
        />
      </DialogBody>
    </DialogShell>
  );
}
