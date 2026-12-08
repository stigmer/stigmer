/**
 * The agent or plugin a link sent the person to the launcher with (an
 * agent page's Start session, `?agent=org/slug`; a plugin page's Start a
 * chat, `?plugin=org/slug`), kept for this tab after the launcher cleans
 * the address (stigmer#3666).
 *
 * The launcher reads the link once and replaces the address with `/`. When
 * something above it mounts it again (a provider reloading behind its
 * loading screen), the address has nothing left to read, and a launcher
 * that held the link only in its own state opened a conversation with the
 * default assistant, with nothing on screen to say so. The link rides
 * `sessionStorage` instead: this tab's alone and gone with the tab, held
 * until the person starts a conversation (`forgetLinkedStart`), the moment
 * the link has done its job. A launch link (`with=`) is never kept: the kit
 * reads it on every arrival. Every storage access is guarded: storage that
 * is unavailable (private browsing, a blocked origin, a server render)
 * keeps nothing, and the launcher behaves as it did before.
 */

/** The `sessionStorage` key the launcher writes and reads. */
export const LINKED_START_KEY = "stigmer:launcher:linked";

/** What a link named, each as the link wrote it (`org/slug`), or null. */
export interface LinkedStart {
  readonly agent: string | null;
  readonly plugin: string | null;
}

const NOTHING: LinkedStart = { agent: null, plugin: null };

/** Keep what a link named for this tab's launcher; a link naming nothing keeps nothing. */
export function rememberLinkedStart(start: LinkedStart): void {
  if (!start.agent && !start.plugin) return;
  try {
    sessionStorage.setItem(
      LINKED_START_KEY,
      JSON.stringify({
        agent: start.agent || null,
        plugin: start.plugin || null,
      }),
    );
  } catch {
    // No storage: the launcher keeps the link in its own state alone.
  }
}

/**
 * What the last link into this tab's launcher named, or nothing when none
 * is kept, the entry is unreadable, or storage is unavailable.
 */
export function readLinkedStart(): LinkedStart {
  let raw: string | null;
  try {
    raw = sessionStorage.getItem(LINKED_START_KEY);
  } catch {
    return NOTHING;
  }
  return raw === null ? NOTHING : linkedStartOf(raw);
}

/** Forget the link: the conversation it was for has started. */
export function forgetLinkedStart(): void {
  try {
    sessionStorage.removeItem(LINKED_START_KEY);
  } catch {
    // Unremovable storage: nothing more to do.
  }
}

/** The link a stored entry names, or nothing for anything else. */
function linkedStartOf(raw: string): LinkedStart {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return NOTHING;
  }
  if (typeof parsed !== "object" || parsed === null) return NOTHING;
  const entry = parsed as Record<string, unknown>;
  return { agent: refText(entry.agent), plugin: refText(entry.plugin) };
}

function refText(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}
