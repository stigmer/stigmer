"use client";

// Tag it: puts a name on one version that channels, routines and
// conversations can use in place of the version. A tag the agent already
// has moves here (a tag names one version at a time); there is no call that
// removes one, so the pop-up says so. A refusal (someone took the viewer's
// edit right away while it was open) says so and changes nothing.
// Pinned by `__tests__/AgentVersionsTab.test.tsx`.

import { useState } from "react";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { getUserMessage, isPermissionDenied } from "@stigmer/client";
import type { VersionEntry } from "@stigmer/react-core";
import { Button } from "../../button/Button.js";
import {
  DialogBody,
  DialogFooter,
  DialogHeader,
  DialogShell,
} from "../../internal/DialogShell.js";
import { Field, TextInput } from "../../internal/form/index.js";
import { Notice } from "../../internal/surface/Notice.js";
import { makerName } from "../../internal/maker-name.js";
import { useTagAgentVersion } from "./useTagAgentVersion.js";
import { versionName } from "./version-words.js";
import type { AgentPlaces } from "../where/useAgentPlaces.js";
import { TagReach } from "../where/VersionReach.js";

/** A tag the server takes: letters, digits, dots, dashes and underscores. */
const TAG = /^[a-zA-Z0-9._-]+$/;

/** Props for {@link TagVersionDialog}. */
export interface TagVersionDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly agent: Agent;
  /** The version to tag. */
  readonly version: VersionEntry;
  /** The loaded versions, for the tags the agent already has. */
  readonly versions: readonly VersionEntry[];
  /** Called with the agent as tagged. */
  readonly onTagged: (agent: Agent) => void;
  /** Every place that runs the agent, so the dialog names the places it reaches; today's words without it. */
  readonly places?: AgentPlaces;
  /** Opens Where it runs, linked where only some places are named. */
  readonly onOpenWhere?: () => void;
}

export function TagVersionDialog({
  open,
  onClose,
  agent,
  version,
  versions,
  onTagged,
  places,
  onOpenWhere,
}: TagVersionDialogProps) {
  const [name, setName] = useState(version.tag ?? "");
  const [failure, setFailure] = useState<{
    readonly refused: boolean;
    readonly message: string;
  } | null>(null);
  const { tag, isTagging } = useTagAgentVersion();
  const taken = versions.filter((entry) => entry.tag !== undefined);
  const trimmed = name.trim();
  const held = taken.find((entry) => entry.tag === trimmed);
  const valid = TAG.test(trimmed);
  const label = versionName(version);
  // Who made the agent, as the page's header names its maker.
  const owner = makerName(agent.status?.audit?.specAudit?.createdBy);

  const submit = async () => {
    setFailure(null);
    try {
      onTagged(await tag(agent.metadata?.id ?? "", version.id, trimmed));
      onClose();
    } catch (err) {
      const refused = isPermissionDenied(err);
      setFailure({ refused, message: getUserMessage(err).replace(/\.+$/, "") });
    }
  };

  return (
    <DialogShell
      open={open}
      onOpenChange={(next) => !next && !isTagging && onClose()}
    >
      <DialogHeader
        title={`Tag ${label.toLowerCase().startsWith("version") ? label.toLowerCase() : label}`}
        description="A name that channels, routines and conversations can use in place of a version."
      />
      <DialogBody>
        {failure !== null &&
          (failure.refused ? (
            <Notice
              tone="failed"
              role="alert"
              headline="Not tagged: you may no longer edit this agent."
            >
              {`Someone changed who can edit it while this was open. Nothing changed.${owner !== "" ? ` Ask its owner, ${owner}.` : ""}`}
            </Notice>
          ) : (
            <Notice
              tone="failed"
              role="alert"
              headline={`Not tagged: ${failure.message}.`}
            >
              Nothing changed.
            </Notice>
          ))}
        <Field
          label="Tag"
          error={
            trimmed !== "" && !valid
              ? "A tag is letters, digits, dots, dashes and underscores, with no spaces."
              : undefined
          }
          hint={
            <>
              {"Taken by this agent: "}
              {taken.length === 0
                ? "none yet"
                : taken.map((entry, index) => (
                    <span key={entry.id}>
                      {index > 0 && ", "}
                      <span className="stg:font-mono">{entry.tag}</span>
                      {` (${versionName(entry).toLowerCase()})`}
                    </span>
                  ))}
              .
            </>
          }
        >
          <TextInput
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="stable"
            className="stg:font-mono"
            autoFocus
          />
        </Field>
        {valid &&
          (held !== undefined && held.id !== version.id ? (
            <p className="stg:text-sm">
              <span className="stg:font-mono">{trimmed}</span>
              {` is on ${versionName(held).toLowerCase()}. `}
              <span className="stg:text-muted-foreground">
                It moves here: a tag names one version at a time.
              </span>
            </p>
          ) : held === undefined ? (
            <p className="stg:text-sm stg:text-muted-foreground">
              A new tag. It names this version until it's moved.
            </p>
          ) : null)}
        {valid && places !== undefined && (
          <TagReach places={places} tag={trimmed} targetHash={version.id} onOpenWhere={onOpenWhere} />
        )}
        <p className="stg:text-xs stg:text-muted-foreground">
          Subagents never follow a tag: an agent that hands work to this one
          keeps the version it was saved with.
        </p>
        <p className="stg:text-xs stg:text-muted-foreground">
          A tag can be moved to another version. It can't be removed.
        </p>
      </DialogBody>
      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={isTagging}>
          Cancel
        </Button>
        <Button
          onClick={submit}
          disabled={!valid || held?.id === version.id || isTagging}
        >
          {failure !== null
            ? "Try again"
            : `Tag ${label.toLowerCase().startsWith("version") ? label.toLowerCase() : label}`}
        </Button>
      </DialogFooter>
    </DialogShell>
  );
}
