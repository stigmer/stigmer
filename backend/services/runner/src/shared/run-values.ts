/**
 * A run's values, fetched from their vaults when the turn's work starts and
 * delivered per declarer.
 *
 * The server keeps no copy of a run's values: the run records only where
 * each one lives (its source manifest), and `fetchValues` opens those
 * vaults for a runner credential bound to the live execution, as they are
 * now. The answer is grouped by who declared each value, and each group
 * reaches only its declarer:
 *
 *   - `agent`: the agent's own keys, for its shell and its own hooks. Never
 *     a tool's or a plugin's key, a login or a repository's token: the
 *     server plans none of those for the agent.
 *   - `tools`: each MCP server's keys, by its home (the plugin it is part
 *     of, or the agent that writes it) and its name there
 *     (`toolValuesKey`), with the URL whose address the server checked
 *     against each login it hands over. A server is filled only from its own
 *     group, and only while it still dials that URL (shared/mcp-resolver.ts).
 *   - `plugins`: each plugin's keys, by plugin id, for that plugin's hooks
 *     only (shared/hooks/setup.ts).
 *   - `subagents`: each subagent's own keys, by its name in the turn, for
 *     its shell and its own hooks only: what `agent` is for the agent.
 *   - `repositories`: each cloned repository's token, by entry name and
 *     URL, for the runner's own git for that clone and its pull request
 *     only (shared/workspace/runner-git.ts).
 *
 * Nothing is re-read within a turn, and nothing is cached across turns: each
 * activity fetches once, so a key rotated in its vault reaches the next turn.
 *
 * A fetch the server refuses with FAILED_PRECONDITION (an entry gone since
 * the run was planned, a vault the run may no longer use, a tool moved to
 * another address, a sign-in that cannot be renewed) is the person's to fix:
 * its message names the key, its declarer and the vault, and the turn ends
 * with it (`RunValuesRefusedError`). A sign-in that cannot be renewed also
 * carries the reason {@link SIGN_IN_NOT_RENEWED_REASON}, which a tools
 * listing answers as a refused login. Any other failure is the platform's and
 * propagates as it is. There is no fallback to a read without a credential:
 * the server answers only a credential bound to the execution.
 */

import { Code, ConnectError } from "@connectrpc/connect";
import { ErrorInfoSchema } from "@stigmer/apis/google/rpc/error_details_pb";
import type { ExecutionValues } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/values_pb";

import type { StigmerClient } from "../client/stigmer-client.js";

/** One tool's values, and the URL they may be sent to ("" for a local program). */
export interface ToolValueGroup {
  readonly url: string;
  readonly values: Readonly<Record<string, string>>;
}

/** One cloned repository's token. */
export interface RepositoryToken {
  /** The repository resource's name, as the session carries it. */
  readonly name: string;
  readonly url: string;
  readonly token: string;
}

/** A run's values, per declarer. */
export interface RunValues {
  /** The agent's own keys: its shell and its own hooks. */
  readonly agent: Readonly<Record<string, string>>;
  /** Each tool's values, by {@link toolValuesKey}. */
  readonly tools: ReadonlyMap<string, ToolValueGroup>;
  /** Each plugin's keys, by plugin id: its hooks' only. */
  readonly plugins: ReadonlyMap<string, Readonly<Record<string, string>>>;
  /** Each subagent's own keys, by its name in the turn: its shell and its own hooks. */
  readonly subagents: ReadonlyMap<string, Readonly<Record<string, string>>>;
  readonly repositories: readonly RepositoryToken[];
}

/** A run with no values: nothing declared anything, or nothing was found for an optional key. */
export const NO_RUN_VALUES: RunValues = { agent: {}, tools: new Map(), plugins: new Map(), subagents: new Map(), repositories: [] };

/** Which kind of saved resource holds a tool: a plugin, or an agent that writes the server itself. */
export type ToolHolderKind = "plugin" | "agent";

/** The key a tool's values are grouped by: its holder's kind and id, and its server's name there. */
export function toolValuesKey(holder: ToolHolderKind, holderId: string, server: string): string {
  return `${holder}\u0000${holderId}\u0000${server}`;
}

/**
 * The reason the server's refusal carries when a sign-in could not be
 * renewed (`VaultValueController.fetchValues`): no refresh token, the
 * provider refused the renewal, or its login was removed meanwhile.
 * Signing in again fixes each.
 */
export const SIGN_IN_NOT_RENEWED_REASON = "SIGN_IN_NOT_RENEWED";

/** The domain of every reason the Stigmer server attaches to a refusal. */
const STIGMER_REASON_DOMAIN = "stigmer.ai";

/**
 * The server refused the fetch for a reason the person fixes; `message` is
 * the server's, naming what and where, and `reason` the machine-readable
 * reason it carried, when it carried one.
 */
export class RunValuesRefusedError extends Error {
  constructor(
    message: string,
    public readonly reason?: string,
  ) {
    super(message);
    this.name = "RunValuesRefusedError";
  }
}

/** The Stigmer reason a refusal carries, or undefined when it carries none. */
function stigmerReasonOf(err: ConnectError): string | undefined {
  const info = err.findDetails(ErrorInfoSchema).find((detail) => detail.domain === STIGMER_REASON_DOMAIN);
  return info === undefined || info.reason === "" ? undefined : info.reason;
}

/** The fetch's answer as the runner keeps it. */
export function runValuesOf(answer: ExecutionValues): RunValues {
  const tools = new Map<string, ToolValueGroup>();
  for (const tool of answer.tools) {
    const key =
      tool.agentId !== "" ? toolValuesKey("agent", tool.agentId, tool.server) : toolValuesKey("plugin", tool.pluginId, tool.server);
    tools.set(key, { url: tool.url, values: { ...tool.values } });
  }
  return {
    agent: { ...answer.agent },
    tools,
    plugins: new Map(answer.plugins.map((plugin) => [plugin.pluginId, { ...plugin.values }])),
    subagents: new Map(answer.subagents.map((subagent) => [subagent.name, { ...subagent.values }])),
    repositories: answer.repositories.map(({ name, url, token }) => ({ name, url, token })),
  };
}

/** The token of the repository a session resource clones, matched by its name and URL together. */
export function repositoryTokenFor(
  repositories: readonly RepositoryToken[],
  name: string,
  url: string,
): string | undefined {
  return repositories.find((repository) => repository.name === name && repository.url === url)?.token;
}

/**
 * Fetches an execution's values (a run's, or a tools listing's with the
 * token its workflow input carries). A FAILED_PRECONDITION becomes
 * {@link RunValuesRefusedError}, keeping its reason; every other failure
 * propagates.
 */
export async function fetchRunValues(
  client: StigmerClient,
  executionId: string,
  token?: string,
): Promise<RunValues> {
  let answer: ExecutionValues;
  try {
    answer = await client.fetchExecutionValues(executionId, token);
  } catch (err) {
    if (err instanceof ConnectError && err.code === Code.FailedPrecondition) {
      throw new RunValuesRefusedError(err.rawMessage, stigmerReasonOf(err));
    }
    throw err;
  }
  const values = runValuesOf(answer);
  console.log(
    `Fetched values for execution ${executionId}: ` +
      `agent=[${Object.keys(values.agent).sort().join(", ")}], ` +
      `tools=${values.tools.size}, plugins=${values.plugins.size}, repositories=${values.repositories.length}`,
  );
  return values;
}

/**
 * Fetches a run's values for its turn: the activity's run credential, or a
 * desktop runner's exchanged token (issue #156), is the authority.
 */
export async function fetchTurnValues(
  client: StigmerClient,
  executionId: string,
): Promise<RunValues> {
  const scopedToken = await client.acquireScopedRunnerToken({ agentExecutionId: executionId });
  return fetchRunValues(client, executionId, scopedToken);
}
