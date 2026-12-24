"use client";

// Go back to a version (or make a newer one current): one save of the
// version's whole definition as the agent's, with the etag the page read,
// so the server points the agent back at that version and writes no new
// one. Before it is pressed, the pop-up shows what changes against the
// current version and what doesn't, and says why it can't go ahead where
// the save would be refused:
//   - it brings back or changes an MCP server and the viewer isn't an
//     admin (adding or changing one is an admin's);
//   - it moves a subagent's pin, or brings one back, that the viewer may
//     not run.
// A version that names a skill, plugin or agent deleted since is saved
// without it ("Save version 2 without it"): the server refuses a save that
// names one. That definition is new, so the save writes the next version
// (version 5) rather than making the old one current again, and the
// pop-up's words say so. A teammate's save while it was open is refused by the etag;
// the page reads the agent again and the pop-up redraws against it.
// Pinned by `__tests__/AgentVersionsTab.test.tsx`.

import { useState, type ReactNode } from "react";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { AgentSpec } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import type { ApiResourceReference } from "@stigmer/apis/ai/stigmer/commons/apiresource/io_pb";
import { getUserMessage, isDeletedReference } from "@stigmer/client";
import type { VersionEntry } from "@stigmer/react-core";
import { saveRefusalOf } from "@stigmer/react-core/internal";
import { Button } from "../../button/Button.js";
import {
  DialogBody,
  DialogFooter,
  DialogHeader,
  DialogShell,
} from "../../internal/DialogShell.js";
import { Notice } from "../../internal/surface/Notice.js";
import { useCanCreatePlugin } from "../../plugin/useCanCreatePlugin.js";
import { useUpdateAgent } from "../useUpdateAgent.js";
import {
  compareAgentSpecs,
  deletedParts,
  withoutDeleted,
  subagentPinWords,
  type CompareWords,
} from "../agent-spec-diff.js";
import { plural, type AnatomyPart } from "../overview/anatomy-words.js";
import { PartChanges } from "./PartChanges.js";
import { useRunnableAgents } from "./useSubagentReads.js";
import { lastSaveOf, versionName } from "./version-words.js";
import type { AgentPlaces } from "../where/useAgentPlaces.js";
import { BackMoves, BackStays } from "../where/VersionReach.js";

/** Props for {@link GoBackDialog}. */
export interface GoBackDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  /** The agent as the page holds it: its definition is the current version's. */
  readonly agent: Agent;
  /** The version to go back to. */
  readonly version: VersionEntry;
  /** The current version, when the loaded history holds it. */
  readonly current: VersionEntry | undefined;
  /** The loaded versions, for the tags anything may name. */
  readonly versions: readonly VersionEntry[];
  readonly spec: AgentSpec;
  readonly words?: CompareWords;
  /** The viewer's account id, for "by you". */
  readonly viewerId?: string;
  /** Called with the agent as saved. */
  readonly onSaved: (agent: Agent) => void;
  /** Called when the save was refused as stale: the page reads the agent again. */
  readonly onStale: () => void;
  /** Every place that runs the agent, so the dialog names the places it reaches; today's words without it. */
  readonly places?: AgentPlaces;
  /** Opens Where it runs, linked where only some places are named. */
  readonly onOpenWhere?: () => void;
}

/** "skill", "plugin", "agent": a deleted part's kind, for its note. */
const DELETED_NOUN: Readonly<
  Record<"skills" | "plugins" | "subagents", string>
> = {
  skills: "skill",
  plugins: "plugin",
  subagents: "agent",
};

/** The overview's words for parts a version names that were deleted since. */
export function deletedNote(
  part: "skills" | "plugins" | "subagents",
  count: number,
): string {
  const noun = DELETED_NOUN[part];
  const names = part === "subagents" ? "hands work to" : "names";
  return count === 1
    ? `${noun === "agent" ? "An" : "A"} ${noun} this version ${names} was deleted since. Conversations on it run without it.`
    : `${plural(count, noun)} this version ${names} were deleted since. Conversations on it run without them.`;
}

/** A reference's key for comparing pins: the agent and the version it names. */
function pinOf(ref: ApiResourceReference): string {
  const version = ref.version.trim();
  return version === "" ? "latest" : version;
}

export function GoBackDialog({
  open,
  onClose,
  agent,
  version,
  current,
  versions,
  spec,
  words,
  viewerId,
  onSaved,
  onStale,
  places,
  onOpenWhere,
}: GoBackDialogProps) {
  const { update, isUpdating } = useUpdateAgent();
  const org = agent.metadata?.org ?? "";
  const admin = useCanCreatePlugin(org);
  const [failure, setFailure] = useState<string | null>(null);
  // The etag the stale refusal came back against: once the page holds a
  // newer one, the pop-up names whose save it now compares with.
  const [staleAt, setStaleAt] = useState<string | null>(null);

  const now = agent.spec;
  const deleted = deletedParts(spec);
  const target = deleted.length > 0 ? withoutDeleted(spec) : spec;
  const changes = compareAgentSpecs(now, target, words);

  // The servers the save adds or changes, by the server's own rule.
  const stored = new Map(
    (now?.mcpServers ?? []).map((server) => [server.name, server]),
  );
  const serverChanges = target.mcpServers
    .filter((server) => {
      const was = stored.get(server.name);
      return (
        was === undefined ||
        was.url !== server.url ||
        JSON.stringify(Object.entries(was.headers).sort()) !==
          JSON.stringify(Object.entries(server.headers).sort())
      );
    })
    .map((server) => server.name)
    .sort();
  const serversRefused =
    serverChanges.length > 0 && !admin.isLoading && !admin.allowed;

  // The subagents whose pin the save introduces or moves.
  const held = new Map(
    (now?.subagents ?? []).map((ref) => [ref.id, pinOf(ref)]),
  );
  const moved = target.subagents.filter(
    (ref) => !isDeletedReference(ref) && held.get(ref.id) !== pinOf(ref),
  );
  const { runnable, isLoading: checkingRunnable } = useRunnableAgents(
    moved.map((ref) => ref.id),
  );
  const notRunnable = moved.filter((ref) => runnable.get(ref.id) === false);

  const notes: Partial<Record<AnatomyPart, ReactNode>> = {};
  if (serversRefused) {
    notes.servers = (
      <p className="stg:text-xs">
        <span className="stg:font-medium stg:text-destructive">{`Only an admin can bring back ${serverChanges.join(", ")}.`}</span>{" "}
        <span className="stg:text-muted-foreground">
          You may edit this agent, but adding an MCP server, or changing one's
          address, is an admin's. Ask an admin to do this.
        </span>
      </p>
    );
  }
  if (notRunnable.length > 0) {
    const names = notRunnable.map((ref) => ref.slug || ref.id).join(", ");
    const one = notRunnable.length === 1 ? notRunnable[0] : undefined;
    notes.subagents = (
      <p className="stg:text-xs">
        <span className="stg:font-medium stg:text-destructive">{`You can't run ${names} any more.`}</span>{" "}
        <span className="stg:text-muted-foreground">
          {one !== undefined
            ? `Going back would pin it to ${subagentPinWords(one, words ?? {})}, and only someone who may run it can set that. Ask its owner to share it, or to go back from their own account.`
            : "Going back would pin them, and only someone who may run each can set that. Ask their owners to share them, or to go back from their own accounts."}
        </span>
      </p>
    );
  }
  for (const { part, count } of deleted) {
    const key: AnatomyPart =
      part === "skills"
        ? "skills"
        : part === "plugins"
          ? "plugins"
          : "subagents";
    notes[key] = (
      <>
        {notes[key]}
        <p className="stg:text-xs">
          <span className="stg:font-medium">{deletedNote(part, count)}</span>{" "}
          <span className="stg:text-muted-foreground">{`Going back saves ${versionName(version).toLowerCase()} without ${count === 1 ? "it" : "them"}.`}</span>
        </p>
      </>
    );
  }

  const why = [
    ...(serversRefused ? ["Ask an admin: it brings back an MCP server"] : []),
    ...(notRunnable.length > 0
      ? [
          `You can't run ${notRunnable.map((ref) => ref.slug || ref.id).join(", ")}`,
        ]
      : []),
  ];
  const label = versionName(version);
  const older =
    current?.number !== undefined && version.number !== undefined
      ? version.number < current.number
      : true;
  const verb = older
    ? `Go back to ${label.toLowerCase()}`
    : `Make ${label.toLowerCase()} current`;
  // Saved without a deleted part, the definition is new: the server writes
  // the next version. Its number is one past the newest loaded (the first
  // page always holds the newest); unknown from a server that doesn't number.
  const savesNew = deleted.length > 0;
  const newest = versions.reduce<number | undefined>(
    (max, entry) =>
      entry.number !== undefined && (max === undefined || entry.number > max)
        ? entry.number
        : max,
    undefined,
  );
  const newName =
    newest !== undefined ? `version ${newest + 1}` : "a new version";
  const act =
    deleted.length > 0
      ? `Save ${label.toLowerCase()} without ${deleted.reduce((n, d) => n + d.count, 0) === 1 ? "it" : "them"}`
      : verb;
  const tagsNow = versions.filter((entry) => entry.tag !== undefined);
  const etag = agent.metadata?.etag ?? "";
  const redrawn = staleAt !== null && etag !== staleAt;
  const lastSave = lastSaveOf(agent, viewerId);

  const save = async () => {
    setFailure(null);
    try {
      const updated = await update({ metadata: agent.metadata, spec: target }, [
        "spec",
      ]);
      onSaved(updated);
      onClose();
    } catch (err) {
      if (saveRefusalOf(err) === "stale") {
        setStaleAt(etag);
        onStale();
        return;
      }
      setFailure(getUserMessage(err).replace(/\.+$/, ""));
    }
  };

  return (
    <DialogShell
      open={open}
      onOpenChange={(next) => !next && !isUpdating && onClose()}
      width="2xl"
    >
      {/* The buttons stay in view: only the body scrolls when it is taller than the window, as the kit's long pop-ups do. */}
      <div className="stg:flex stg:max-h-[85vh] stg:flex-col">
        <DialogHeader
          title={`${verb}?`}
          description={
            savesNew
              ? `It saves ${label.toLowerCase()} without what was deleted since, as ${newName}. Nothing is deleted.`
              : "It becomes the current version. Nothing is deleted."
          }
        />
        {/* Focusable and named, so a keyboard can scroll it too. */}
        <div
          role="region"
          aria-label="What going back changes"
          tabIndex={0}
          className="stg:min-h-0 stg:flex-1 stg:overflow-y-auto stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-inset stg:focus-visible:ring-ring"
        >
          <DialogBody>
            {staleAt !== null && (
              <Notice
                tone="failed"
                role="alert"
                headline={
                  redrawn && lastSave !== undefined
                    ? `${lastSave.by === "you" ? "You" : lastSave.by} saved ${current !== undefined ? versionName(current).toLowerCase() : "the agent"} while this was open.`
                    : "Someone saved this agent while this was open."
                }
              >
                {`Nothing was changed. Below is what going back would change now${redrawn && current !== undefined ? `, against ${versionName(current).toLowerCase()}` : ""}. Go back again if you still want ${label.toLowerCase()}.`}
              </Notice>
            )}
            {failure !== null && (
              <Notice
                tone="failed"
                role="alert"
                headline={`Not saved: ${failure}.`}
              >
                Nothing was changed.
              </Notice>
            )}
            <p className="stg:text-sm stg:font-medium">
              {`What changes, against ${current !== undefined ? versionName(current).toLowerCase() : "the current version"}${staleAt === null ? " (current)" : ""}`}
            </p>
            <PartChanges
              before={now}
              after={target}
              changes={changes}
              notes={notes}
            />
            <div className="stg:flex stg:flex-col stg:gap-1 stg:rounded-lg stg:border stg:border-border stg:p-3">
              <p className="stg:text-xs stg:font-medium stg:text-muted-foreground">{`Moves to ${savesNew ? newName : label.toLowerCase()} at once`}</p>
              <p className="stg:text-sm">
                {places !== undefined ? (
                  <BackMoves places={places} onOpenWhere={onOpenWhere} />
                ) : (
                  "New conversations, and code that asks for the current version."
                )}
              </p>
            </div>
            <div className="stg:flex stg:flex-col stg:gap-1 stg:rounded-lg stg:border stg:border-border stg:p-3">
              <p className="stg:text-xs stg:font-medium stg:text-muted-foreground">
                What it doesn't change
              </p>
              <p className="stg:text-sm">
                Conversations already under way stay on the version they're on.
              </p>
              {places !== undefined && places.all.some((place) => place.pick.how !== "current") ? (
                <BackStays places={places} onOpenWhere={onOpenWhere} />
              ) : (
              <p className="stg:text-sm">
                {"Anything that names a tag or a version keeps it"}
                {tagsNow.length > 0 && ": "}
                {tagsNow.map((entry, index) => (
                  <span key={entry.id}>
                    {index > 0 && ", "}
                    <span className="stg:font-mono">{entry.tag}</span>
                    {` is on ${versionName(entry).toLowerCase()}`}
                  </span>
                ))}
                .
              </p>
              )}
              <p className="stg:text-sm stg:text-muted-foreground">
                {`Every version stays in this list. ${label} keeps its number and its date${version.sublabel !== undefined ? ", and its note" : ""}.${savesNew && newest !== undefined ? ` The new one is ${newName}.` : ""}`}
              </p>
            </div>
            {why.length > 0 ? (
              <p className="stg:text-sm">
                <span className="stg:font-medium stg:text-destructive">
                  Can't go ahead:
                </span>{" "}
                <span className="stg:text-muted-foreground">{`${why.join("; ")}. The parts concerned say why.`}</span>
              </p>
            ) : isUpdating ? (
              <p
                className="stg:text-sm stg:text-muted-foreground"
                role="status"
              >
                {`Saving ${label.toLowerCase()}'s definition as the agent's. You can keep reading.`}
              </p>
            ) : null}
          </DialogBody>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={isUpdating}>
            Cancel
          </Button>
          <Button
            onClick={save}
            disabled={
              why.length > 0 ||
              isUpdating ||
              admin.isLoading ||
              checkingRunnable
            }
          >
            {isUpdating ? (older ? "Going back…" : "Making it current…") : act}
          </Button>
        </DialogFooter>
      </div>
    </DialogShell>
  );
}
