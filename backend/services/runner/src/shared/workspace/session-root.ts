/**
 * Session workspace-root resolution — shared by every harness so their
 * placement rules can never drift.
 *
 * A session with no repository or folder among its resources works in an
 * empty workspace directory of its own. Handing every such session the shared
 * `config.workspaceRootDir` broke that contract twice over: a "new" session
 * started amid every prior session's leftovers, and — under the per-workspace
 * turn lock (workspace-lock.ts) — unrelated no-entry sessions would falsely
 * serialize against each other. A per-session directory honors the contract,
 * isolates the default quickstart case, and removes the false contention.
 *
 * Sessions WITH entries keep the shared root, and inside it each entry is
 * placed by its source: a localPath IS the user's directory, and a
 * repository has a folder of its own, named from its URL
 * ({@link repositoryDirOf}). So a URL clones idempotently (the same URL finds
 * its clone again) and two repositories never share a folder (stigmer#4479).
 * Cross-session sharing of one repository's clone is intentional — that
 * sharing is exactly what the turn lock serializes.
 *
 * The layout under the root:
 * - `sessions/<session id>`: a session with no entries.
 * - `repositories/<folder>`: the clone of a session's only entry.
 * - `named-repositories/<folder>/<name>`: a clone in a session with several
 *   entries, whose contract gives each entry a directory of its `name`.
 *
 * A clone an older runner left at the root, or at `<root>/<name>`, stays
 * where it is and is never read: the next turn clones into the new folder.
 */

import { createHash } from "node:crypto";
import { join } from "node:path";
import { agentFs } from "../agent-fs.js";

/**
 * Resolve (and create) the working-tree root for a session.
 *
 * - No repository or folder → `{workspaceRootDir}/sessions/{sessionId}`, created
 *   on demand. Deterministic from sessionId alone, so it is stable across
 *   turns, HITL reinvocations, and Temporal retries with no persisted state.
 * - One or more → the shared `workspaceRootDir`, where the
 *   provisioner places each entry (the layout above).
 *
 * The `sessions/` namespace lives under the configured workspace root (the
 * volume operators size and mount for workspace content), not under $HOME,
 * beside the repositories' folders and never inside one.
 */
export async function resolveSessionWorkspaceRoot(
  workspaceRootDir: string,
  workspaceResources: readonly unknown[],
  sessionId: string,
): Promise<string> {
  if (workspaceResources.length > 0) {
    return workspaceRootDir;
  }
  if (!sessionId) {
    // Same invariant as resolvePlatformOptions: an empty sessionId would
    // collapse every no-entry session onto one directory — the exact leakage
    // this function exists to prevent.
    throw new Error(
      "resolveSessionWorkspaceRoot: sessionId is required for a session with " +
      "no workspace entries; an empty value would collapse every such session " +
      "onto one shared directory.",
    );
  }
  const sessionRoot = join(workspaceRootDir, "sessions", sessionId);
  await agentFs().mkdir(sessionRoot, { recursive: true });
  return sessionRoot;
}

/** The most characters of a URL a repository's folder name shows before its digest. */
const MAX_READABLE_CHARS = 80;

/**
 * Where a repository is cloned, relative to the workspace root: a folder
 * named from its URL, and inside it the entry's `name` when the session has
 * several entries (the layout above).
 */
export function repositoryDirOf(url: string, entryName?: string): string {
  const folder = repositoryFolderOf(url);
  return entryName === undefined ? join("repositories", folder) : join("named-repositories", folder, entryName);
}

/**
 * A repository's folder name: its host, owner and name for a person to read,
 * then a digest of the whole URL, as in `github.com-acme-books-<16 hex>`.
 * The readable part alone is not unique (`a-b/c` and `a/b-c` read the same,
 * and some file systems ignore case), so the digest tells two URLs apart.
 * Only letters, digits, `.`, `_` and `-` are kept, which every file system
 * and a shell command take as they are. Credentials in the URL are left out
 * of both parts: they are no part of which repository it is.
 */
function repositoryFolderOf(url: string): string {
  let identity = url;
  let readable = url;
  if (URL.canParse(url)) {
    const parsed = new URL(url);
    parsed.username = "";
    parsed.password = "";
    identity = parsed.href;
    readable = parsed.host + parsed.pathname;
  }
  const name = readable
    .replace(/\/+$/, "")
    .replace(/\.git$/, "")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[-.]+/, "")
    .slice(0, MAX_READABLE_CHARS);
  const digest = createHash("sha256").update(identity).digest("hex").slice(0, 16);
  return `${name || "repository"}-${digest}`;
}
