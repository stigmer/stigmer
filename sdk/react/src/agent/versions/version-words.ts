// The words the Versions tab says about a version and the agent's last
// save: a version's name ("Version 8", or its short code where the history
// isn't numbered), who did something by name ("you" for the viewer), and
// when the agent was last saved, read from the agent itself, so a going
// back (which writes no version) still shows who did it and when.
//
// Pure, so the tab, its pop-ups and their tests read the same words.
// Pinned by `__tests__/version-words.test.ts`.

import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { versionAuthorName, type VersionEntry } from "@stigmer/react-core";
import { formatDate, formatDay } from "../../internal/format-date.js";

/** Under this, a save reads "just now". */
const JUST_NOW_MS = 60_000;

/** A version's name: "Version 8", or its short code where the history isn't numbered. */
export function versionName(entry: VersionEntry | undefined): string {
  if (entry === undefined) return "";
  return entry.number !== undefined ? `Version ${entry.number}` : entry.label;
}

/** Who saved a version: "you" for the viewer, else their name, email or id; "someone" when unknown. */
export function savedByWords(
  entry: VersionEntry,
  viewerId: string | undefined,
): string {
  if (viewerId !== undefined && viewerId !== "" && entry.actor?.id === viewerId)
    return "you";
  return versionAuthorName(entry) ?? "someone";
}

/** "just now", or the day ("Jul 14"; with the year when not this one). */
export function whenWords(at: Date, now: Date = new Date()): string {
  return now.getTime() - at.getTime() < JUST_NOW_MS
    ? "just now"
    : formatDay(at, { now });
}

/** When an opened version was saved, with its year: "just now", or "Jul 16, 2026". */
export function savedOnWords(at: Date, now: Date = new Date()): string {
  return now.getTime() - at.getTime() < JUST_NOW_MS ? "just now" : formatDate(at);
}

/** The agent's last save, read from the agent itself; absent when it carries none. */
export interface LastSave {
  readonly at: Date;
  /** "you", a name, an email or an id. */
  readonly by: string;
}

/** When the agent was last saved and by whom, from its own audit. */
export function lastSaveOf(
  agent: Agent,
  viewerId: string | undefined,
): LastSave | undefined {
  const audit = agent.status?.audit?.specAudit;
  if (audit?.updatedAt === undefined) return undefined;
  const actor = audit.updatedBy;
  const by =
    viewerId !== undefined && viewerId !== "" && actor?.id === viewerId
      ? "you"
      : actor?.displayName || actor?.email || actor?.id || "someone";
  return { at: timestampDate(audit.updatedAt), by };
}

/** "just now, by you" or "Jul 20, by Grace Hopper". */
export function lastSaveWords(save: LastSave, now: Date = new Date()): string {
  return `${whenWords(save.at, now)}, by ${save.by}`;
}
