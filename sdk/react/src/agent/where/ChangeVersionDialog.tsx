"use client";

/**
 * Which version a channel or a routine runs, changed in place. A channel's
 * change is one update naming its agent reference, with the etag it was
 * read at (`useSaveChannel().update`), offered on the card's own `can_edit`
 * answer; a routine's names only `spec.agent` (`useUpdateRoutineSpec`),
 * offered to its owner alone. The reference keeps the agent's id, so only
 * the version moves; the server refuses a tag or hash the agent doesn't
 * hold, and the refusal is shown here.
 *
 * Pinned by `../__tests__/AgentDetailView.where.test.tsx`.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */

import { useState } from "react";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { saveErrorMessage } from "@stigmer/react-core/internal";
import { Button } from "../../button/Button.js";
import { useSaveChannel } from "../../channel/useSaveChannel.js";
import { DialogBody, DialogFooter, DialogHeader, DialogShell } from "../../internal/DialogShell.js";
import { keptReference } from "../../internal/kept-reference.js";
import { useUpdateRoutineSpec } from "../../routine/useUpdateRoutineSpec.js";
import { AgentVersionPicker } from "./AgentVersionPicker.js";
import type { VersionedPlace } from "./places.js";
import type { NamedVersions } from "./useNamedVersions.js";

/** Props for {@link ChangeVersionDialog}. */
export interface ChangeVersionDialogProps {
  readonly agent: Agent;
  readonly place: VersionedPlace;
  readonly named: NamedVersions;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}

/** The stored version a place names, as the picker takes it. */
function storedVersion(place: VersionedPlace): string {
  const ref = place.room === "channels" ? place.channel.spec?.agentRef : place.routine.spec?.agent?.agentRef;
  const version = (ref?.version ?? "").trim();
  return version === "latest" ? "" : version;
}

/** The Change version dialog (the module header). */
export function ChangeVersionDialog({ agent, place, named, onClose, onSaved }: ChangeVersionDialogProps) {
  const [value, setValue] = useState(() => storedVersion(place));
  const [error, setError] = useState<string | null>(null);
  const channelSave = useSaveChannel();
  const routineSave = useUpdateRoutineSpec();
  const busy = channelSave.isPending || routineSave.isUpdating;
  const routine = place.room === "routines";
  const run = routine ? "Each run starts on the version you pick." : `Each new conversation in ${place.name} starts on the version you pick.`;

  const save = async () => {
    setError(null);
    try {
      if (place.room === "channels") {
        const ref = place.channel.spec?.agentRef;
        await channelSave.update(place.channel, {
          agentRef: {
            ...keptReference({ org: ref?.org ?? agent.metadata?.org ?? "", slug: ref?.slug ?? "", id: ref?.id ?? agent.metadata?.id ?? "" }),
            version: value,
          },
        });
      } else {
        await routineSave.updateSpec(place.routine, (spec) => {
          if (spec.agent?.agentRef !== undefined) spec.agent.agentRef.version = value;
        });
      }
      onSaved();
    } catch (err) {
      setError(saveErrorMessage(err, routine ? "routine" : "channel"));
    }
  };

  return (
    <DialogShell open onOpenChange={(open) => !open && onClose()} width="md">
      <DialogHeader title={`Which version ${place.name} runs`} description={run} onClose={onClose} />
      <DialogBody className="stg:flex stg:flex-col stg:gap-3 stg:text-sm">
        <AgentVersionPicker named={named} value={value} onChange={setValue} disabled={busy} />
        <p className="stg:m-0 stg:text-muted-foreground">
          {routine ? "A run already going keeps its version." : "Conversations already under way keep the version they\u2019re on."}
        </p>
        {error !== null && (
          <p role="alert" className="stg:m-0 stg:text-destructive">
            {error}
          </p>
        )}
      </DialogBody>
      <DialogFooter>
        <Button variant="outline" size="sm" onClick={onClose}>
          Cancel
        </Button>
        <Button size="sm" onClick={() => void save()} disabled={busy || value === storedVersion(place)}>
          {busy ? "Saving…" : "Save"}
        </Button>
      </DialogFooter>
    </DialogShell>
  );
}
