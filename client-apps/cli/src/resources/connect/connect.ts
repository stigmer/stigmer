// `connect plugin` orchestration: resolve the plugin, pick one of its MCP
// servers, and list that server's tools now, as the caller, storing nothing.
//
// The listing is the server's (`PluginCommandController.listTools`): a runner
// of the organization reaches the server with the caller's My vault values,
// so a key it lacks or a sign-in not yet made fails FAILED_PRECONDITION
// naming it. --dry-run lists from this machine instead (discover.ts), with
// the caller's shell environment, and needs no runner.
//
// Choosing the server: `--server` names it; without it a plugin with one
// server uses that one, and a plugin with several is refused with their
// names, because listing every server would start every program.
//
// Signing in: a server that takes a sign-in and finds no login at its
// address in My vault (nor, when it accepts a pasted key, its login key
// saved there) runs the browser sign-in (sign-in.ts) before listing,
// wherever it can finish: a browser that opens on this machine, as
// `stigmer auth login` decides (a coding agent's shell on the person's
// computer, which has no terminal of its own), or a person at a terminal who
// opens the printed address on any device (an SSH session). Where neither
// holds (CI, a pipe) it stops with the commands instead of waiting for a
// sign-in nobody can make. A server that accepts only a sign-in cannot be
// listed by --dry-run: its token lives in the caller's vault on the server,
// never on this machine.
//
// Signing in again: `--sign-in-again` runs the same sign-in even when My
// vault already holds a login for the address, and the vault's own rule
// replaces the saved login, so a login that expired or was revoked is
// renewed without removing it first. Whether My vault already serves the
// server is my-vault.ts's rule, the one `get plugin` reports with.
//
// A listing refused for its login is said in the server's words, ending with
// the command that signs in again. The server says which refusals those are
// with the reason LOGIN_REFUSED (the server at the address refused the login
// or key it was sent, or the sign-in expired and could not be renewed), never
// with a sentence the CLI would have to match: an unreachable server gets its
// reachability advice alone (stigmer/stigmer#3571). The reason is read here,
// not in errors/classify.ts, because the hint names the running command.

import { create } from "@bufbuild/protobuf";
import type { Plugin } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/api_pb";
import { ListPluginToolsInputSchema, type PluginTool } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/io_pb";
import type { McpServerEntry } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/status_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { getErrorReason, type Stigmer } from "@stigmer/client";
import { classify, CliExitError, ExitCode, UsageError } from "../../errors/index.js";
import { PlaceholderResolutionError } from "../mcp/placeholder-resolver.js";
import { idPrefixOf, parseReference } from "../reference.js";
import { toolAddress } from "./address.js";
import { localDiscover } from "./discover.js";
import { loginKeyOf, readMyVault, serverLogin } from "./my-vault.js";
import { runSignIn } from "./sign-in.js";

export interface ConnectOptions {
  /** The plugin, by id, org/slug or slug. */
  readonly reference: string;
  /** `--server`: the server's name in the plugin; unset picks the only one. */
  readonly server?: string;
  readonly org: string;
  /** Bounds --dry-run's local discovery. */
  readonly timeoutMs: number;
  readonly dryRun: boolean;
  /** Returns the web console origin, where a sign-in returns. Resolved only when a sign-in runs. */
  readonly consoleURL: () => string;
  /** Probe the console before opening the browser (local daemon only). */
  readonly probeLocalConsole: boolean;
  /**
   * Whether a sign-in can finish from here: a browser can open on this
   * machine (`canOpenBrowser`: `BROWSER`, or a desktop session not over
   * SSH, as `stigmer auth login` decides), or a person is at a terminal and
   * can open the printed address on any device (an SSH session). A coding
   * agent's shell on the person's own computer has no terminal but opens
   * their browser, so it signs in; CI has neither, and stops.
   */
  readonly canSignIn: boolean;
  /** `--sign-in-again`: sign in even when My vault holds a login, replacing it. */
  readonly signInAgain?: boolean;
}

/** What a sign-in before a listing reads of the command's options. */
export type SignInOptions = Pick<
  ConnectOptions,
  "org" | "consoleURL" | "probeLocalConsole" | "canSignIn" | "signInAgain"
>;

export interface ConnectResult {
  readonly plugin: Plugin;
  readonly server: McpServerEntry;
  readonly tools: readonly PluginTool[];
  /** True when the tools were listed from this machine (--dry-run). */
  readonly dryRun: boolean;
}

/** List one of a plugin's MCP servers' tools, through a runner or (--dry-run) locally. */
export async function connectPlugin(client: Stigmer, opts: ConnectOptions): Promise<ConnectResult> {
  const plugin = await resolvePlugin(client, opts.reference, opts.org);
  const name = pluginName(plugin, opts.reference);
  const server = pickServer(plugin, name, opts.server);

  if (opts.dryRun) {
    if (opts.signInAgain === true) {
      throw new UsageError("--sign-in-again signs in through the server, so it cannot run with --dry-run");
    }
    if (server.signIn?.oauthOnly === true) throw signInOnlyDryRunError(name, server);
    try {
      const tools = await localDiscover(server, plugin.status?.env ?? {}, opts.timeoutMs);
      return { plugin, server, tools, dryRun: true };
    } catch (err) {
      // A ${VAR} placeholder that could not be resolved is a configuration
      // problem, not a discovery failure: say which variable to export.
      if (err instanceof PlaceholderResolutionError) throw unresolvedEnvError(name, server, err);
      throw err;
    }
  }

  const rerun = connectCommand(name, server, plugin.status?.mcpServers.length ?? 1);
  await ensureSignedIn(client, `plugin '${name}'`, server, rerun, opts);
  try {
    const listed = await client.plugin.listTools(
      create(ListPluginToolsInputSchema, {
        pluginId: plugin.metadata?.id ?? "",
        server: server.name,
        org: opts.org,
      }),
    );
    return { plugin, server, tools: listed.tools, dryRun: false };
  } catch (err) {
    if (server.signIn !== undefined && isLoginRefusal(err)) throw loginRefusedError(err, `${rerun} --sign-in-again`);
    throw err;
  }
}

// The reason a tools listing refuses a login with (PluginCommandController.
// listTools, AgentCommandController.listServerTools).
const REASON_LOGIN_REFUSED = "LOGIN_REFUSED";

/** Whether a listing was refused for its login, by the reason the server attached. */
export function isLoginRefusal(err: unknown): err is Error {
  return err instanceof Error && getErrorReason(err)?.reason === REASON_LOGIN_REFUSED;
}

/** The command's last line when a listing was refused for its login. */
export function signInAgainHint(command: string): string {
  return `If your login has expired or was revoked, run ${command}.`;
}

// The refusal as the CLI prints any refusal of its status (its words, its
// exit code, its hints), with the way to a fresh login after it.
export function loginRefusedError(err: Error, command: string): CliExitError {
  const classified = classify(err);
  return new CliExitError(
    classified?.message ?? err.message,
    classified?.exitCode ?? ExitCode.General,
    [...(classified?.hints ?? []), signInAgainHint(command)],
    { cause: err },
  );
}

/** The command that connects this server again, for guidance. */
function connectCommand(plugin: string, server: McpServerEntry, serverCount: number): string {
  return `stigmer connect plugin ${plugin}${serverCount > 1 ? ` --server ${server.name}` : ""}`;
}

// Resolve a reference (id, org/slug, or bare slug) to the plugin.
async function resolvePlugin(client: Stigmer, reference: string, org: string): Promise<Plugin> {
  const parsed = parseReference(reference, org, idPrefixOf(ApiResourceKind.plugin));
  if (parsed.kind === "id") return client.plugin.get(parsed.id);
  return client.plugin.getByReference({ org: parsed.org, slug: parsed.slug });
}

function pluginName(plugin: Plugin, reference: string): string {
  return plugin.metadata?.slug || plugin.spec?.name || reference;
}

// The server `--server` names, or the plugin's only one.
function pickServer(plugin: Plugin, name: string, wanted: string | undefined): McpServerEntry {
  const servers = plugin.status?.mcpServers ?? [];
  const [only, ...more] = servers;
  if (only === undefined) {
    throw new UsageError(`plugin '${name}' carries no MCP server, so it has no tools to list`);
  }
  const names = servers.map((s) => s.name).join(", ");
  if (wanted !== undefined && wanted !== "") {
    const found = servers.find((s) => s.name === wanted);
    if (found === undefined) {
      throw new UsageError(`plugin '${name}' has no MCP server '${wanted}'; its servers are: ${names}`);
    }
    return found;
  }
  if (more.length > 0) {
    throw new UsageError(
      `plugin '${name}' carries ${servers.length} MCP servers: ${names}\n` +
        `Name one with --server: stigmer connect plugin ${name} --server <name>`,
    );
  }
  return only;
}

// Make sure a server that takes a sign-in has a login in My vault before
// listing: run the browser sign-in on a terminal, or stop with guidance.
// `holder` names the server's home in the messages ("plugin 'linear'",
// "agent 'support'").
export async function ensureSignedIn(
  client: Stigmer,
  holder: string,
  server: McpServerEntry,
  rerun: string,
  opts: SignInOptions,
): Promise<void> {
  const again = opts.signInAgain === true;
  if (server.signIn === undefined || server.transport.case !== "http") {
    if (again) throw new UsageError(`MCP server '${server.name}' of ${holder} does not sign in, so there is no login to replace`);
    return;
  }
  const address = toolAddress(server.transport.value.url);
  if (address === undefined) {
    if (again) throw new UsageError(`MCP server '${server.name}' of ${holder} names no address a login is saved at`);
    return;
  }

  const oauthOnly = server.signIn.oauthOnly;
  const loginKey = oauthOnly ? undefined : loginKeyOf(server);
  // A server that also accepts a pasted key is satisfied by one saved under
  // its login key; one that accepts only a sign-in refuses static keys.
  if (!again && serverLogin(await readMyVault(client, opts.org), server).signedIn) return;

  if (!opts.canSignIn) throw signInGuidanceError(holder, server, again ? `${rerun} --sign-in-again` : rerun, loginKey);

  await runSignIn({
    client,
    address,
    serverName: server.name,
    rerun: again ? `${rerun} --sign-in-again` : rerun,
    org: opts.org,
    consoleURL: opts.consoleURL,
    probeLocalConsole: opts.probeLocalConsole,
    ...(loginKey !== undefined && { loginKey }),
  });
}

function signInGuidanceError(
  holder: string,
  server: McpServerEntry,
  rerun: string,
  loginKey: string | undefined,
): UsageError {
  const choices = ["  - Run this command again in a terminal, or where a browser can open, to sign in with your browser"];
  // Only offer the pasted key to a server that accepts one: suggesting it for
  // a sign-in-only server would send the user down a dead end.
  if (loginKey !== undefined) {
    choices.push(`  - Save a key in your vault: stigmer vault set-secret ${loginKey} --mine, then run ${rerun}`);
  }
  return new UsageError(
    `MCP server '${server.name}' of ${holder} needs a sign-in, which needs a browser here or a terminal.\n\n` +
      `To connect it${loginKey === undefined ? "" : ", choose one of"}:\n` +
      choices.join("\n"),
  );
}

function signInOnlyDryRunError(plugin: string, server: McpServerEntry): UsageError {
  return new UsageError(
    `MCP server '${server.name}' accepts only a sign-in, so --dry-run cannot list it from this machine: its token lives in your vault on the server.\n` +
      `Run it without --dry-run and sign in when asked: stigmer connect plugin ${plugin} --server ${server.name}`,
  );
}

// Turn a strict-resolution failure into the variable to export. A variable
// the server reads is the user's to provide; one it does not read is a
// problem with the plugin.
function unresolvedEnvError(plugin: string, server: McpServerEntry, err: PlaceholderResolutionError): UsageError {
  if (server.env.includes(err.variableName)) {
    return new UsageError(
      `MCP server '${server.name}' of plugin '${plugin}' needs ${err.variableName}, but it is not set.\n` +
        "Export it in your shell before running --dry-run.",
    );
  }
  const where = err.context !== undefined ? ` in its ${err.context}` : "";
  return new UsageError(
    `MCP server '${server.name}' of plugin '${plugin}' references \${${err.variableName}}${where} but does not read ${err.variableName}.\n` +
      "This is a problem with the plugin: declare the variable, or remove the placeholder.",
  );
}
