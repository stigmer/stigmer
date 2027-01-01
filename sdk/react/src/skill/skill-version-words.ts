// The words a skill's page says about one of its versions: its name
// ("Version 3", else its tag, else the day it was pushed, so a version never
// reads as a hash where a person can be told anything better) and the short
// hash its row shows beside the name.
//
// Pure, so the Versions tab, its Compare and their tests read the same words.
// Pinned by `__tests__/skill-version-words.test.ts`.

import type { VersionEntry } from "@stigmer/react-core";
import { formatDay } from "../internal/format-date.js";

/** How many hex characters of a version hash show when nothing better is known. */
const SHORT_HASH_LENGTH = 12;

/**
 * A skill version's name: "Version 3" when the history numbers it, else its
 * tag, else "pushed Dec 28", else (no time recorded) its short hash.
 */
export function skillVersionName(entry: VersionEntry, now: Date = new Date()): string {
  if (entry.number !== undefined) return `Version ${entry.number}`;
  if (entry.tag !== undefined && entry.tag !== "") return entry.tag;
  if (entry.timestamp.getTime() > 0) return `pushed ${formatDay(entry.timestamp, { now })}`;
  return entry.id.slice(0, SHORT_HASH_LENGTH);
}

/** A version's short hash, as its row shows it beside its name. */
export function skillVersionShortHash(entry: VersionEntry): string {
  return entry.id.slice(0, SHORT_HASH_LENGTH);
}
