/**
 * The agent or plugin a link sent the person to the launcher with (an
 * agent page's Start session, `?agent=org/slug`; a plugin page's Start a
 * chat, `?plugin=org/slug`), kept on the history entry the link arrived on
 * once the launcher cleans the address (stigmer#3666).
 *
 * The launcher reads the link once and replaces the address with `/`. When
 * something above it mounts it again (a provider reloading behind its
 * loading screen, stigmer#3691), the address has nothing left to read, and
 * a launcher that held the link only in its own state opened a
 * conversation with the default assistant, with nothing on screen to say
 * so. The cleaning `replaceState` writes the link into that entry's state
 * instead, so a launcher mounted again on the same entry reads it back.
 *
 * Kept on the entry, it belongs to that one arrival: New session and every
 * other link push an entry of their own, which carries nothing or its own
 * link, so one link never leaks into the next; a launch link (`with=`),
 * which the kit reads on every arrival, writes an entry that keeps nothing.
 * Next's router keeps a state written this way for the entry it was written
 * on (its restore action preserves custom history state); a router update
 * that drops it leaves the launcher as it was before this file.
 */

/** The key under which the entry's state holds the link. */
export const LINKED_START_KEY = "stigmerLinkedStart";

/** What a link named, each as the link wrote it (`org/slug`), or null. */
export interface LinkedStart {
  readonly agent: string | null;
  readonly plugin: string | null;
}

const NOTHING: LinkedStart = { agent: null, plugin: null };

/**
 * The history state that cleans the address after a link naming an agent,
 * a plugin or both: what it named, kept for that entry.
 */
export function linkedStartState(
  start: LinkedStart,
): Record<string, LinkedStart> {
  return {
    [LINKED_START_KEY]: {
      agent: start.agent || null,
      plugin: start.plugin || null,
    },
  };
}

/**
 * What the link that arrived on the current history entry named, or nothing
 * when the entry keeps none or its state is not one this file wrote.
 */
export function readLinkedStart(state: unknown): LinkedStart {
  if (typeof state !== "object" || state === null) return NOTHING;
  const entry: unknown = (state as Record<string, unknown>)[LINKED_START_KEY];
  if (typeof entry !== "object" || entry === null) return NOTHING;
  const fields = entry as Record<string, unknown>;
  return { agent: refText(fields.agent), plugin: refText(fields.plugin) };
}

function refText(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}
