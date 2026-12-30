// `stigmer run [agent]` — run an agent and stream it. Thin handler: parse
// flags, resolve the reference (0/1-arg dispatch), then delegate to the shared run stack. Heavy modules
// (backend client, Ink, the session stream) load lazily inside the action so `--help`
// stays fast.
//
// No reference at all is the built-in assistant: `stigmer run -m "..."` runs
// it at once (the person said what to say, so there is nothing to pick), and
// a bare `stigmer run` on a terminal opens the agent picker with the
// assistant as its first row. Off a terminal with no message there is
// nothing to run and the guidance names both forms.
//
// Bare text is looked up as an agent's slug. Only the server's answer that
// the text names no agent opens the picker or prints "No agent found"; every
// other failure of the lookup (an unreachable server, an expired sign-in, an
// agent that is not the caller's) is the command's error.

import type { Command } from "commander";
import { Code } from "@connectrpc/connect";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { ensureAuthenticated, resolveOrganization } from "../config/index.js";
import { classify, UsageError } from "../errors/index.js";
import { interactiveBrowseEnabled } from "../resources/picker/tty.js";
import {
  addAgentExecFlags,
  type AgentExecOptions,
} from "./agent-exec-flags.js";
import type { OutputFlags } from "../output/format.js";
import { addStreamFlags, globalOrg, streamFormat, untilOf } from "./shared.js";
import { requireOrganization } from "../client/single-org.js";
import { BELL_HELP, SESSION_HELP, UNTIL_HELP } from "./session-help.js";

interface RunFlags extends AgentExecOptions, OutputFlags {
  /** The `--json-schema` object, read before connecting; set by runRun, never by commander. */
  structuredOutputSchema?: import("@bufbuild/protobuf").JsonObject;
  download?: string;
  until?: string;
  bell?: boolean;
}

export function registerRun(program: Command): void {
  // One argument: the agent. A second is refused rather than ignored, so the
  // old `run <type> <reference>` form fails loudly instead of resolving an
  // agent named by its first word.
  const run = program
    .command("run [agent]")
    .description("run an agent by reference")
    .allowExcessArguments(false)
    .addHelpText("after", SESSION_HELP);
  addStreamFlags(addAgentExecFlags(run))
    .option("--download <dir>", "save each turn's outputs to directory as the turn ends")
    .option("--until <turn|exit>", "on a terminal, return when the turn ends (turn) or when you leave (exit, the default)")
    .option("--bell", BELL_HELP)
    .addHelpText("after", UNTIL_HELP)
    .action(
      (agent: string | undefined, options: RunFlags, command: Command) =>
        runRun(agent, options, command),
    );
}

async function runRun(
  reference: string | undefined,
  options: RunFlags,
  command: Command,
): Promise<void> {
  // The schema is read and checked before connecting: a bad --json-schema
  // file refuses the command with nothing sent to the server.
  if ((options.jsonSchema ?? "") !== "") {
    const { readJsonSchema } = await import("../resources/run/prepare.js");
    options.structuredOutputSchema = await readJsonSchema(options.jsonSchema ?? "");
  }
  const { connectBackend } = await import("../backend.js");
  const client = connectBackend();
  ensureAuthenticated(client.config);
  const org = resolveOrganization(client.config, globalOrg(command));
  await requireOrganization(client.stigmer, org, [
    "stigmer config context set --org <org>",
    "stigmer run --org <org> ...",
  ]);

  const outputMode = streamFormat(options) === "ndjson" ? "json" : "inline";
  untilOf(options.until);
  if (options.detach === true && (options.download ?? "") !== "") {
    throw new UsageError("--download waits for the turn; --detach does not");
  }
  // A detached run is followed by nobody, so nothing would apply the default:
  // its asks wait for the run's owner, as every CLI turn's do.
  if (options.detach === true && (options.approveDefault ?? "") !== "") {
    throw new UsageError(
      "--approve-default answers asks while the CLI follows the turn; --detach does not\n\n" +
        "A detached run's asks wait for you: answer them by re-attaching with stigmer resume <session-id>, " +
        "or start the run with --auto-approve to approve every call.",
    );
  }

  // 0 args → the built-in assistant when a message was given; else the
  // interactive agent picker on a TTY; otherwise actionable guidance.
  if (reference === undefined) {
    if ((options.message ?? "") !== "") {
      await runResolvedAgent(undefined, options, org, outputMode, client);
      return;
    }
    if (interactiveBrowseEnabled(outputMode)) {
      await browseAndRunAgent("", options, org, outputMode, client);
      return;
    }
    throw browseUnavailableError("");
  }
  await runSmart(reference, options, org, outputMode, client);
}

// stigmer run <value>: classify the argument and dispatch. Session IDs belong to `resume`; complete agent IDs resolve
// directly; other resource IDs are not runnable; bare text is resolved as an
// agent slug.
async function runSmart(
  value: string,
  options: RunFlags,
  org: string,
  outputMode: "inline" | "json",
  client: import("../client/index.js").BackendClient,
): Promise<void> {
  const { isSessionId, hasResourceIdPrefix, isAgentId, validateResourceId } =
    await import("../resources/reference.js");

  if (isSessionId(value)) {
    throw new UsageError(
      `Session IDs are handled by the resume command\n\nTo resume a session:\n  stigmer resume ${value}`,
    );
  }

  if (hasResourceIdPrefix(value)) {
    if (isAgentId(value)) {
      if (validateResourceId(value) !== null) {
        throw new UsageError(
          `Incomplete agent ID: ${value}\n\nProvide the full agent ID (e.g. agt_01abc123xyz456789012345678)`,
        );
      }
      await runAgent(value, options, org, outputMode, client);
      return;
    }
    throw new UsageError(
      `Cannot run resource ID "${value}": only agents run\n\nTo run an agent:\n  stigmer run <agent-id>`,
    );
  }

  // Bare text: try to resolve as an agent reference; when the server answers
  // that the text names no agent, fall back to the interactive picker
  // (pre-filled with the typed text) on a TTY, otherwise guide the user.
  const { resolveAgentRef } = await import("../resources/run/resolve.js");
  let agent: import("@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb").Agent;
  try {
    agent = await resolveAgentRef(client.stigmer, value, org);
  } catch (err) {
    if (!namesNoAgent(err)) throw err;
    if (interactiveBrowseEnabled(outputMode)) {
      await browseAndRunAgent(value, options, org, outputMode, client);
      return;
    }
    throw browseUnavailableError(value);
  }
  await runResolvedAgent(agent, options, org, outputMode, client);
}

/** Whether a failed lookup says the text names no agent: no agent has that slug (NotFound), or it is not a slug and so a search (InvalidArgument). */
function namesNoAgent(err: unknown): boolean {
  const code = classify(err)?.code;
  return code === Code.NotFound || code === Code.InvalidArgument;
}

// Resolve a complete agent ID, then run.
async function runAgent(
  agentId: string,
  options: RunFlags,
  org: string,
  outputMode: "inline" | "json",
  client: import("../client/index.js").BackendClient,
): Promise<void> {
  const { resolveAgentRef } = await import("../resources/run/resolve.js");
  const agent = await resolveAgentRef(client.stigmer, agentId, org);
  await runResolvedAgent(agent, options, org, outputMode, client);
}

// `agent` undefined is the built-in assistant: the run names no agent
// and the backend creates a session that names none.
async function runResolvedAgent(
  agent: import("@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb").Agent | undefined,
  options: RunFlags,
  org: string,
  outputMode: "inline" | "json",
  client: import("../client/index.js").BackendClient,
): Promise<void> {
  const { prepareAgentExec } = await import("../resources/run/prepare.js");
  const { executeResolvedAgent } =
    await import("../resources/run/agent-exec.js");
  const { toAgentExecFlags } = await import("./agent-exec-flags.js");

  const prepared = await prepareAgentExec(
    toAgentExecFlags(options),
    client.stigmer,
    stderrProgress(),
    {
      // The kind's tier against the server's reported edition — the same
      // question the console asks — never the config's backend type.
      accountPreferencesAvailable: await client.isResourceAvailable(
        ApiResourceKind.identity_account,
      ),
      agentSpec: agent?.spec,
      org,
      ...(options.structuredOutputSchema === undefined
        ? {}
        : { structuredOutputSchema: options.structuredOutputSchema }),
    },
  );
  await executeResolvedAgent({
    agent,
    prepared,
    org,
    downloadDir: options.download ?? "",
    outputMode,
    until: untilOf(options.until),
    bell: options.bell,
    client,
  });
}

function stderrProgress(): (line: string) => void {
  if (process.stderr.isTTY !== true) return () => {};
  return (line) => void process.stderr.write(`${line}\n`);
}

// Mount the agent picker; on selection, run the chosen agent through the
// existing resolved-agent stack. Cancel (Esc/Ctrl+C → undefined) returns
// cleanly so the command exits 0. Loaded lazily, so React/Ink load only on
// this path.
async function browseAndRunAgent(
  initialQuery: string,
  options: RunFlags,
  org: string,
  outputMode: "inline" | "json",
  client: import("../client/index.js").BackendClient,
): Promise<void> {
  const { pickAgent } = await import("../resources/picker/ink.js");
  const selected = await pickAgent({
    client: client.stigmer,
    org,
    initialQuery,
  });
  if (selected === undefined) return;
  if (selected.kind === "built-in-assistant") {
    await runResolvedAgent(undefined, options, org, outputMode, client);
    return;
  }
  await runAgent(selected.agent.id, options, org, outputMode, client);
}

// Off a TTY (pipes, CI, --json), the interactive picker can't run, so 0-arg and
// unresolved references produce actionable guidance instead of a browse UI.
function browseUnavailableError(query: string): UsageError {
  const head =
    query === ""
      ? "Interactive agent browsing requires an interactive terminal"
      : `No agent found for "${query}"`;
  const assistantHint =
    query === "" ? "  stigmer run -m <message>      (the built-in assistant, no agent)\n" : "";
  return new UsageError(
    `${head}\n\n` +
      "Specify a full agent reference:\n" +
      "  stigmer run <org/slug>\n" +
      "  stigmer run <agent-id>\n" +
      assistantHint,
  );
}
