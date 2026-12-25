/**
 * Where it runs' own words: its rooms' names and lines, and how a place's
 * version is said. One place for them, so the rooms, the dialogs, the
 * Versions tab's lines and the tests read the same sentences.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */

import { timestampDate } from "@bufbuild/protobuf/wkt";
import type { Routine } from "@stigmer/apis/ai/stigmer/agentic/routine/v1/api_pb";
import { cronToCadence, describeCadence, describeNextFire } from "../../routine/cadence.js";
import { deriveRoutineState } from "../../routine/routineState.js";
import type { WhereRoom } from "../agent-tabs.js";
import { plural } from "../quality/quality-words.js";
import type { ChannelKind, PlaceRoom, WherePlace } from "./places.js";

export { plural };

/** Each room's name in the menu. */
export const WHERE_ROOM_LABELS: Readonly<Record<WhereRoom, string>> = {
  everywhere: "Everywhere",
  "in-app": "In your app",
  channels: "Channels",
  routines: "Routines",
  agents: "Other agents",
};

/** The room each kind of place lives in. */
export const ROOM_OF_PLACE: Readonly<Record<PlaceRoom, WhereRoom>> = {
  channels: "channels",
  routines: "routines",
  agents: "agents",
};

/** A channel's kind as its card names it. */
export const CHANNEL_KIND_WORDS: Readonly<Record<ChannelKind, string>> = {
  chat: "Chat link",
  slack: "Slack",
  whatsapp: "WhatsApp",
};

/** A place's kind, as a row under Everywhere names it. */
export function kindWordOf(place: WherePlace): string {
  if (place.room === "channels") return CHANNEL_KIND_WORDS[place.kind];
  return place.room === "routines" ? "Routine" : "Agent";
}

/** "2 channels, 1 routine, 1 agent": the counts of the rooms that were read. */
export function seenWords(counts: {
  readonly channels: number | null;
  readonly routines: number | null;
  readonly agents: number | null;
}): string {
  const parts = [
    counts.channels !== null ? plural(counts.channels, "channel") : null,
    counts.routines !== null ? plural(counts.routines, "routine") : null,
    counts.agents !== null ? plural(counts.agents, "agent") : null,
  ].filter((part): part is string => part !== null);
  return parts.join(", ");
}

/** What a server without the listers' read says in Other agents. */
export const LISTERS_UNSUPPORTED = "This Stigmer can\u2019t list the agents that use it yet; it needs an update.";

/** Everywhere's line about what a save does. */
export const SAVE_MOVES =
  "Saving a new version moves everything that follows the current version at once; the rest stay until someone changes them. Conversations already under way keep theirs.";

/** A routine's schedule in words: its cadence, or "By hand only" when nothing fires it. */
export function scheduleWords(routine: Routine): string {
  const cron = routine.spec?.cron ?? "";
  return cron !== "" ? describeCadence(cronToCadence(cron), routine.spec?.timeZone || undefined) : "By hand only";
}

/**
 * When a routine runs next, on its schedule's clock and in its zone
 * ("tonight, 02:00", "Jul 28, 07:00"), or `undefined` when it is off or
 * nothing fires it.
 */
export function nextRunWords(routine: Routine, now: Date): string | undefined {
  const next = routine.status?.nextFireAt;
  if (deriveRoutineState(routine.spec, routine.status).state !== "active" || next === undefined) return undefined;
  return describeNextFire(timestampDate(next), now, routine.spec?.timeZone || "UTC");
}

/** Whether a routine is on: enabled and not paused. */
export function routineIsOn(routine: Routine): boolean {
  return deriveRoutineState(routine.spec, routine.status).state === "active";
}
