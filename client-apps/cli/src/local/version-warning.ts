// The version-mismatch line for a local stack that outlived a CLI upgrade
// (stigmer#3919).
//
// The installer upgrades the CLI and never stops a running stack, so the
// stack keeps serving the server it started with. Nothing said so, and the
// first sign was a command behaving like the old version. This module is
// the one place that decides the line: the backend client's server-info
// probe warns with it once per process, and `stigmer up`'s refusal of a
// running stack names it in place of the bare "already running".
//
// The line is local-only and release-only. A remote server or Stigmer
// Cloud is somebody else's version to manage, a development build on
// either side (`dev`, `0.0.0-dev`, `<version>-dev.<stamp>`) differs by
// construction and a restart would bring the same server back, and a
// server that reports no version has said nothing to compare. In each of those
// cases, and whenever the version cannot be read at all, behaviour is
// exactly what it was before: no line, no new error, no new wait. The
// probe below races a one-second timer for that reason; it cannot cancel
// the underlying request, but the CLI exits right after the refusal, so
// the dangling call is moot (the same trade client.ts's connect timeout
// makes).
//
// Tests pin both sides: the line for a different version, and silence
// for the same version, a dev build, an empty server version, a remote
// address, and a server that does not answer.

import { Stigmer } from "@stigmer/client";
import { createNodeTransport } from "@stigmer/client/node";
import { isReleaseVersion } from "@stigmer/plugin-package/client";
import { printableCell } from "../output/printable.js";
import { VERSION } from "../version.js";
import { SERVER_PORT } from "./constants.js";

/** How long asking the running server its version may take, at most. */
export const VERSION_PROBE_TIMEOUT_MS = 1_000;

// The local stack's own address, as the resolver names it or as an
// override may spell it; an override naming it is still the local stack.
// `stigmer status` judges the backend in use by this same test
// (status.ts), so the warning and the status card never disagree about
// which server is the local one.
const LOCAL_ADDRESSES = new Set([`localhost:${SERVER_PORT}`, `127.0.0.1:${SERVER_PORT}`]);

/** Whether `address`, from `source`, is the local stack's own. */
export function isLocalStackAddress(address: string, source?: string): boolean {
  return source === "local" || LOCAL_ADDRESSES.has(address);
}

/**
 * The one line naming a version mismatch, or null when there is nothing
 * to say: the versions match, either side is not a release version (the
 * shared `isReleaseVersion` rule, so a bare `dev` server and a
 * `-dev.<stamp>` build on either side stay silent), or the server
 * reported no version. Any difference counts; which side is newer is
 * not judged, because either way the running server is not the one this
 * CLI shipped with. The server's version is text from whatever answers
 * on the local port, so it is printed through `printableCell` like other
 * server text, even though the release pattern already admits no
 * control characters.
 */
export function versionMismatchLine(
  serverVersion: string | null,
  cliVersion: string = VERSION,
): string | null {
  if (serverVersion === null || !isReleaseVersion(serverVersion)) return null;
  if (!isReleaseVersion(cliVersion)) return null;
  if (serverVersion === cliVersion) return null;
  return (
    `The local Stigmer server is ${printableCell(serverVersion)} and this CLI is ${cliVersion}. ` +
    "Restart it to upgrade: stigmer down && stigmer up"
  );
}

/**
 * The running local server's version, or null when it cannot be read
 * within `timeoutMs`: the server does not answer, answers slowly, or
 * refuses. Never throws, so a caller falling back to its old message
 * needs no error handling of its own.
 */
export async function probeLocalServerVersion(
  timeoutMs: number = VERSION_PROBE_TIMEOUT_MS,
  port: number = SERVER_PORT,
): Promise<string | null> {
  const stigmer = new Stigmer({
    baseUrl: `http://localhost:${port}`,
    customTransport: createNodeTransport({ baseUrl: `http://localhost:${port}` }),
  });
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
  });
  try {
    const info = await Promise.race([
      stigmer.platform.getServerInfo().catch(() => null),
      timeout,
    ]);
    return info?.version ?? null;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
