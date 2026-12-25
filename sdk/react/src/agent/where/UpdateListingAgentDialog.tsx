"use client";

/**
 * Update on an agent that lists this one: the listing agent is saved again
 * with its pin on this agent cleared, so the server pins it to this
 * agent's current version, the same save its own page's Subagents offers
 * (`withPinCleared`, `../../internal/kept-reference.ts`). It names what the
 * newer version changed against the one it keeps, and what doesn't change.
 * Offered to someone who may edit the listing agent; the server still asks.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */

import { useState } from "react";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { buildAgentProto } from "@stigmer/client";
import { maskedEdit, saveErrorMessage } from "@stigmer/react-core/internal";
import { Button } from "../../button/Button.js";
import { DialogBody, DialogFooter, DialogHeader, DialogShell } from "../../internal/DialogShell.js";
import { withPinCleared } from "../../internal/kept-reference.js";
import { changeSummary, compareAgentSpecs } from "../agent-spec-diff.js";
import { useUpdateAgent } from "../useUpdateAgent.js";
import { useCompareWords } from "../versions/useCompareWords.js";
import type { NamedVersions } from "./useNamedVersions.js";
import { versionPhrase } from "./WhereParts.js";

/** Props for {@link UpdateListingAgentDialog}. */
export interface UpdateListingAgentDialogProps {
  /** The agent whose Where it runs this is. */
  readonly agent: Agent;
  /** The agent that lists it, as `listBySubagent` read it. */
  readonly lister: Agent;
  /** The version the lister keeps today. */
  readonly pinned: string;
  readonly named: NamedVersions;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}

/** The Update dialog (the module header). */
export function UpdateListingAgentDialog({ agent, lister, pinned, named, onClose, onSaved }: UpdateListingAgentDialogProps) {
  const { update, isUpdating } = useUpdateAgent();
  const [error, setError] = useState<string | null>(null);
  const name = lister.metadata?.name || lister.metadata?.slug || "this agent";
  const agentName = agent.metadata?.name || agent.metadata?.slug || "this agent";
  const current = named.current;
  const to = versionPhrase(named, current);
  const from = versionPhrase(named, pinned);
  // Versions' words, so a subagent's pin reads "its version 2", not a code.
  const words = useCompareWords(agent, named.versions, named.getSpec);
  const changes = compareAgentSpecs(named.getSpec(pinned) ?? undefined, named.getSpec(current) ?? undefined, words);

  const save = async () => {
    const refs = lister.spec?.subagents ?? [];
    const index = refs.findIndex((ref) => ref.id === agent.metadata?.id);
    // A list that no longer names this agent by id has no pin to clear:
    // saving it unchanged would be a new version that updates nothing.
    if (index === -1) {
      setError(`${name} doesn\u2019t list ${agentName} as a subagent any more, so there is nothing to update.`);
      return;
    }
    setError(null);
    try {
      const { resource, paths } = maskedEdit(lister, buildAgentProto, { subagents: withPinCleared(refs, index) });
      await update(resource, paths);
      onSaved();
    } catch (err) {
      setError(saveErrorMessage(err, "agent"));
    }
  };

  return (
    <DialogShell open onOpenChange={(open) => !open && onClose()} width="md">
      <DialogHeader
        title={`Update ${name} to ${to}?`}
        description={`${name} is saved again, handing work to ${to} of ${agentName}. That save is a new version of ${name}.`}
        onClose={onClose}
      />
      <DialogBody className="stg:flex stg:flex-col stg:gap-3 stg:text-sm">
        <div className="stg:flex stg:flex-col stg:gap-1">
          <p className="stg:m-0 stg:font-medium">
            What {to} changed, against {from}
          </p>
          <p className="stg:m-0">{changeSummary(changes, 4)}</p>
        </div>
        <div className="stg:flex stg:flex-col stg:gap-1 stg:rounded-md stg:bg-muted stg:px-3 stg:py-2.5">
          <p className="stg:m-0 stg:text-xs stg:font-medium stg:text-muted-foreground">What it doesn&apos;t change</p>
          <p className="stg:m-0">
            Conversations {name} already started keep {from}.
          </p>
          <p className="stg:m-0">Nothing else on {name} changes.</p>
        </div>
        <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">
          Saving {name} again on its own page keeps {from}: only Update moves it.
        </p>
        {error !== null && (
          <p role="alert" className="stg:m-0 stg:text-sm stg:text-destructive">
            {error}
          </p>
        )}
      </DialogBody>
      <DialogFooter>
        <Button variant="outline" size="sm" onClick={onClose}>
          Cancel
        </Button>
        <Button size="sm" onClick={() => void save()} disabled={isUpdating}>
          {isUpdating ? "Updating…" : "Update"}
        </Button>
      </DialogFooter>
    </DialogShell>
  );
}
