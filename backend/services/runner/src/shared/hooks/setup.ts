/**
 * A turn's hooks, turned into the evaluator (`evaluate.ts`): the half of the
 * setup no engine owns. Each engine's adapter passes the runtime's resolved
 * sources (every plugin mounted and verified) with its own views of its
 * calls (`tool-view.ts` for the Stigmer harness, `execute-claude/
 * hook-views.ts` for Claude), and gets the evaluator back, or `null` when
 * the agent has no hook either engine runs.
 *
 * What a hook runs WITH is the agent shell's, on both engines: the runner's
 * process environment less its credentials, plus the agent's own run values
 * and, after them so it wins over a declared value of the same name, the
 * turn's `STIGMER_SESSION_ID` (`../shell-env.ts`), never a tool's. They are
 * built even in plan mode, where the agent has no shell, because hooks
 * still run there. A plugin's `${user_config.KEY}` resolves from that
 * plugin's own values (`RunValues.plugins`), never another plugin's or the
 * agent's; the agent's own block resolves from the agent's.
 *
 * A subagent's calls run the conversation's hooks, then the subagent's
 * own. A source of the subagent's carries its values (`shellValues`): its
 * own block resolves from them, and every command of the source runs in
 * the subagent's shell environment instead of the agent's, so a
 * subagent's hook never holds the agent's keys and the agent's never holds
 * the subagent's. One the run
 * does not have refuses the turn, naming the variable and the plugin, and
 * so does a shell-form handler (every Cursor-format handler is one) when no `bash`
 * is on the hook's `PATH`. A hook that cannot run as
 * written is a policy that vanished, and Stigmer has no enable-time prompt
 * to ask for the value instead; what a single run does with a missing
 * script or a failing exit stays its format's rule.
 */

import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import type { HookGroup } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/hooks_pb";

import type { ResolvedMcpServer } from "../mcp-resolver.js";
import type { MountedPlugin } from "../plugin-mount.js";
import { buildShellEnv, shellRunValues, withSessionId } from "../shell-env.js";
import { toolValuesKey, type RunValues } from "../run-values.js";
import { HookEvaluator, type HookPermissionMode } from "./evaluate.js";
import { HookSet, isRunEvent, userConfigKeys, type HookFormatName, type HookSourceGroups } from "./hook-set.js";
import { activityPulseFor, HOOK_SHELL } from "./run.js";
import type { HookToolViews } from "./tool-view.js";

/** The agent's hooks cannot run as written this turn; the message names what and why. */
export class HookSetupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HookSetupError";
  }
}

/** What the setup reads from the turn, as each adapter hands it over. */
export interface HookSetupInput {
  /** The runtime's resolved sources, in the agent's order. */
  readonly sources: readonly {
    readonly plugin: MountedPlugin | null;
    readonly format: HookFormatName;
    readonly groups: readonly HookGroup[];
    /** A subagent's source: that subagent's values, which its own block reads and its commands run with (the module header). */
    readonly shellValues?: Readonly<Record<string, string>>;
    /** A subagent's source: that subagent's name, which a refusal names. */
    readonly subagent?: string;
  }[];
  /** The run's values, per declarer (`TurnInput.values`). */
  readonly runValues: Pick<RunValues, "agent" | "tools" | "plugins">;
  readonly mcpServers: readonly ResolvedMcpServer[];
  /** The engine's views of its calls. */
  readonly views: HookToolViews;
  readonly sessionId: string;
  readonly executionId: string;
  readonly model: string;
  readonly workspaceRoot: string;
  readonly permissionMode: HookPermissionMode;
  /** The hook leases this run holds (`ActiveLeases.hooks`). */
  readonly leases: ReadonlySet<string>;
  readonly signal: AbortSignal;
  readonly onActivity: (detail: string) => void;
  /** The turn's stall timeout; a running hook pulses often enough to stay inside it. */
  readonly stallTimeoutMs: number;
}

/** The turn's hook evaluator, or `null` when the agent has no hook this runner runs. Throws {@link HookSetupError}. */
export async function buildHookEvaluator(input: HookSetupInput): Promise<HookEvaluator | null> {
  if (input.sources.length === 0) return null;
  const values = shellRunValues(input.runValues, input.sessionId);

  const sources: HookSourceGroups[] = input.sources.map(({ plugin, format, groups, shellValues, subagent }) => {
    const owner = subagent === undefined ? "the agent" : `the subagent '${subagent}'`;
    const who = plugin === null
      ? subagent === undefined ? "A hook in the agent's own hooks block" : `A hook in ${owner}'s own hooks block`
      : `A hook of the plugin '${plugin.slug}'`;
    const handlers = groups.filter((group) => isRunEvent(group.event, format)).flatMap((group) => group.handlers);
    if (format === "claude-code" && handlers.some((handler) => handler.args.length === 0 && handler.command.includes("${user_config."))) {
      throw new HookSetupError(
        `${who} reads \${user_config.*} in a command that runs in ${HOOK_SHELL}, where the value is not substituted. ` +
          "Pass it in args (exec form), then run again.",
      );
    }
    const options = new Map<string, string>();
    const shellValuesWithSessionId = shellValues === undefined ? undefined : withSessionId(shellValues, input.sessionId);
    const own = plugin === null ? (shellValuesWithSessionId ?? values) : (input.runValues.plugins.get(plugin.id) ?? {});
    for (const key of format === "claude-code" ? handlers.flatMap(userConfigKeys) : []) {
      // Own keys only: `constructor` or `toString` would otherwise read a
      // function every plain object inherits.
      const value = Object.hasOwn(own, key) ? own[key] : undefined;
      if (value === undefined) {
        const claimant = toolHolding(input, key);
        throw new HookSetupError(
          claimant === undefined
            ? plugin === null
              ? `${who} reads the variable ${key}, which this run does not give ${owner}. ` +
                `Declare ${key} in ${owner}'s env and set its value, then run again.`
              : `${who} reads the variable ${key}, which none of this conversation's vaults holds. ` +
                `Save ${key} in one of them, then run again.`
            : `${who} reads the variable ${key}, which this run keeps for its MCP server '${claimant}' ` +
                "and gives neither the agent's shell nor its hooks. Give the hook a variable of its own, then run again.",
        );
      }
      options.set(key, value);
    }
    const env = shellValuesWithSessionId === undefined ? {} : { env: buildShellEnv(shellValuesWithSessionId) };
    return {
      source: plugin === null
        ? { plugin: "", root: "", data: "", options, ...env }
        : { plugin: plugin.slug, root: plugin.root, data: plugin.data, options, beforeRun: plugin.verify, ...env },
      format,
      groups,
    };
  });
  const set = HookSet.of(sources);
  if (set.isEmpty) return null;

  const baseEnv = buildShellEnv(values);
  if (set.needsShell && !(await onPath(HOOK_SHELL, baseEnv["PATH"] ?? ""))) {
    throw new HookSetupError(
      `The agent's hooks include a command that runs in ${HOOK_SHELL}, and no ${HOOK_SHELL} is on this runner's PATH. ` +
        `Install ${HOOK_SHELL}, or write the hook in exec form (with args).`,
    );
  }

  return new HookEvaluator({
    set,
    views: input.views,
    sessionId: input.sessionId,
    executionId: input.executionId,
    model: input.model,
    workspaceRoot: input.workspaceRoot,
    permissionMode: input.permissionMode,
    baseEnv,
    homeDir: homedir(),
    leases: input.leases,
    signal: input.signal,
    onActivity: input.onActivity,
    activityPulseMs: activityPulseFor(input.stallTimeoutMs),
  });
}

/** The key a resolved server's values are grouped by; none for the platform's, which the fetch never answers. */
function valuesKeyOf(server: ResolvedMcpServer): string | undefined {
  switch (server.home.kind) {
    case "plugin":
      return toolValuesKey("plugin", server.home.pluginId, server.home.server);
    case "agent":
      return toolValuesKey("agent", server.home.agentId, server.home.server);
    case "platform":
      return undefined;
    /* v8 ignore next -- @preserve: the exhaustiveness guard over a closed union; no value reaches it */
    default: {
      const exhaustive: never = server.home;
      return exhaustive;
    }
  }
}

/**
 * The MCP server a run value belongs to, by its group in the run's values:
 * the name of the resolved server of that home and key, or the server's own
 * name in its home for a server that did not resolve this turn (the last
 * part of the group key; the parts before it name the home's kind and id,
 * never shown). `undefined` when no tool holds it.
 */
function toolHolding(input: Pick<HookSetupInput, "runValues" | "mcpServers">, key: string): string | undefined {
  for (const [groupKey, group] of input.runValues.tools) {
    if (!Object.hasOwn(group.values, key)) continue;
    const server = input.mcpServers.find((candidate) => valuesKeyOf(candidate) === groupKey);
    return server?.slug ?? groupKey.slice(groupKey.lastIndexOf("\u0000") + 1);
  }
  return undefined;
}

/** Claude Code's `permission_mode` for a turn: `plan` in plan mode, `bypassPermissions` under the pre-armed bypass. */
export function hookPermissionMode(planMode: boolean, globalBypass: boolean): HookPermissionMode {
  if (planMode) return "plan";
  if (globalBypass) return "bypassPermissions";
  return "default";
}

/** Whether an executable named `name` is on `path`. */
async function onPath(name: string, path: string): Promise<boolean> {
  for (const dir of path.split(delimiter)) {
    if (dir === "") continue;
    try {
      await access(join(dir, name), constants.X_OK);
      return true;
    } catch {
      // Not here.
    }
  }
  return false;
}
