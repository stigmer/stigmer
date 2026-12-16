// `stigmer resume [session-id-or-text]` — re-open an existing session. Thin
// handler: classify the argument, then delegate to the
// resume orchestrator. Resource IDs that aren't sessions are redirected to `run`;
// text/0-arg would open the session picker (a separate, not-yet-wired task).

import type { Command } from "commander";
import { ensureAuthenticated } from "../config/index.js";
import { UsageError } from "../errors/index.js";
import { interactiveBrowseEnabled } from "../resources/picker/tty.js";
import type { OutputFlags } from "../output/format.js";
import { BELL_HELP, SESSION_HELP, UNTIL_HELP } from "./session-help.js";
import { addStreamFlags, streamFormat, untilOf } from "./shared.js";

interface ResumeFlags extends OutputFlags {
  verbose?: boolean;
  mode?: string;
  until?: string;
  bell?: boolean;
}

export function registerResume(program: Command): void {
  const resume = program
    .command("resume [reference]")
    .description("resume an existing session by ID")
    .option("-v, --verbose", "show all run events")
    .option("--mode <mode>", 'follow-up interaction mode: "agent" (default) or "plan" (read-only)')
    .option("--until <turn|exit>", "on a terminal, return when the working turn ends, or at once when none works (turn), or when you leave (exit, the default)")
    .option("--bell", BELL_HELP)
    .addHelpText("after", UNTIL_HELP)
    .addHelpText("after", SESSION_HELP)
    .action((reference: string | undefined, options: ResumeFlags) => runResume(reference, options));
  addStreamFlags(resume);
}

async function runResume(reference: string | undefined, options: ResumeFlags): Promise<void> {
  const outputMode = streamFormat(options) === "ndjson" ? "json" : "inline";
  const until = untilOf(options.until);
  const { validateMode } = await import("../resources/run/prepare.js");
  // Call through a plain signature: TS forbids assertion functions reached via a
  // destructured dynamic-import binding (TS2775); we only need the throw-on-invalid
  // side effect here, not the narrowing.
  (validateMode as (mode: string) => void)(options.mode ?? "");

  const { connectBackend } = await import("../backend.js");
  const client = connectBackend();
  ensureAuthenticated(client.config);
  // No organization is resolved here: a session names its own, and every
  // turn resumed in it is filed there (stigmer/stigmer#1580), whatever the
  // context organization is. The picker lists the caller's sessions across
  // organizations.

  const mode = (options.mode ?? "") as import("../resources/run/prepare.js").RunMode;

  if (reference === undefined) {
    if (interactiveBrowseEnabled(outputMode)) {
      await browseAndResumeSession("", client, mode, outputMode, until, options.bell);
      return;
    }
    throw browseUnavailableError();
  }

  const { isSessionId, isAgentId, isRoutineId, hasResourceIdPrefix, validateResourceId } = await import(
    "../resources/reference.js"
  );

  // Agent IDs belong to `run`.
  if (isAgentId(reference)) {
    throw new UsageError(`Resource IDs like "${reference}" are not sessions\n\nTo run a resource:\n  stigmer run ${reference}`);
  }

  // Routine IDs (rtn_) belong to `routine resume` (clearing a platform
  // pause).
  if (isRoutineId(reference)) {
    throw new UsageError(
      `Resource IDs like "${reference}" are not sessions\n\nTo resume a paused routine:\n  stigmer routine resume ${reference}`,
    );
  }

  if (isSessionId(reference)) {
    if (validateResourceId(reference) !== null) {
      throw new UsageError(
        `Incomplete session ID: ${reference}\n\nProvide the full session ID (e.g. ses_01abc123xyz456789012345678)`,
      );
    }
    const { openSession } = await import("../resources/run/resume.js");
    await openSession({ client, sessionId: reference, mode, outputMode, until, bell: options.bell });
    return;
  }

  // Any other resource-ID prefix is not a session.
  if (hasResourceIdPrefix(reference)) {
    throw new UsageError(
      `Resource IDs like "${reference}" are not sessions\n\n` +
        "To resume a session, provide a session ID (ses_…) or search text:\n" +
        "  stigmer resume <session-id>",
    );
  }

  // Bare text → interactive session picker (pre-filtered by the text) on a TTY;
  // otherwise actionable guidance.
  if (interactiveBrowseEnabled(outputMode)) {
    await browseAndResumeSession(reference, client, mode, outputMode, until, options.bell);
    return;
  }
  throw browseUnavailableError(reference);
}

// Mount the session picker; on selection, re-open the chosen session through the
// existing resume orchestrator. Cancel (Esc/Ctrl+C → undefined) returns cleanly
// so the command exits 0. Loaded lazily, so React/Ink load only on this path.
async function browseAndResumeSession(
  initialQuery: string,
  client: import("../client/index.js").BackendClient,
  mode: import("../resources/run/prepare.js").RunMode,
  outputMode: "inline" | "json",
  until: "turn" | "exit",
  bell: boolean | undefined,
): Promise<void> {
  const { pickSession } = await import("../resources/picker/ink.js");
  const selected = await pickSession({ client: client.stigmer, initialQuery });
  if (selected === undefined) return;
  const sessionId = selected.metadata?.id ?? "";
  if (sessionId === "") return;
  const { openSession } = await import("../resources/run/resume.js");
  await openSession({ client, sessionId, mode, outputMode, until, bell });
}

function browseUnavailableError(query?: string): UsageError {
  const head =
    query === undefined || query === ""
      ? "Interactive session browsing requires an interactive terminal"
      : `Searching sessions for "${query}" requires an interactive terminal`;
  return new UsageError(`${head}\n\nSpecify a full session ID:\n  stigmer resume <session-id>`);
}
