// `stigmer connect plugin <plugin> [--server <name>]`: list the tools one of
// a plugin's MCP servers offers now, as the caller, after the sign-in it
// takes when My vault holds none; or, with --dry-run, list them from this
// machine without a runner. `stigmer connect agent <agent> [--server <name>]`
// does the same for an MCP server an agent writes itself, through a runner
// only. Nothing is stored either way, except the login a sign-in saves in My
// vault; --sign-in-again replaces a saved one.
//
// Thin handler: resolve the client/org, delegate to resources/connect, render.
// Heavy modules (backend client, MCP SDK) are lazy-imported so `--help` stays
// fast.

import type { Command } from "commander";
import {
  activeBackend,
  ensureAuthenticated,
  resolveConsoleURL,
  resolveOrganization,
} from "../config/index.js";
import { canOpenBrowser } from "../auth/browser.js";
import { UsageError } from "../errors/index.js";
import { renderValue } from "../output/command-result.js";
import type { OutputFlags } from "../output/format.js";
import { shouldColorize } from "../output/style.js";
import { addValueFlags, globalOrg, resultFormat } from "./shared.js";
import { omitsOrganization, requireOrganization } from "../client/single-org.js";

interface ConnectFlags extends OutputFlags {
  server?: string;
  timeout?: string;
  dryRun?: boolean;
  signInAgain?: boolean;
}

const DEFAULT_TIMEOUT_SECONDS = 30;

export function registerConnect(program: Command): void {
  const connect = program
    .command("connect")
    .description("connect to external services and discover capabilities");

  const plugin = connect
    .command("plugin <plugin>")
    .description("list the tools one of a plugin's MCP servers offers, signing in first when it needs one")
    .option("--server <name>", "the MCP server, by its name in the plugin (needed when the plugin carries several)")
    .option(
      "--timeout <seconds>",
      "bound --dry-run's local discovery",
      String(DEFAULT_TIMEOUT_SECONDS),
    )
    .option(
      "--dry-run",
      "list the tools from this machine, with your shell's environment, without a runner",
    )
    .option(
      "--sign-in-again",
      "sign in even when My vault holds a login for the server, replacing it (for a login that expired or was revoked)",
    )
    .action((reference: string, options: ConnectFlags, command: Command) =>
      runConnect(reference, options, command),
    );
  addValueFlags(plugin);

  const agent = connect
    .command("agent <agent>")
    .description("list the tools one of an agent's own MCP servers offers, signing in first when it asked for one")
    .option("--server <name>", "the MCP server, by its name in the agent (needed when the agent writes several)")
    .option(
      "--sign-in-again",
      "sign in even when My vault holds a login for the server, replacing it (for a login that expired or was revoked)",
    )
    .action((reference: string, options: ConnectFlags, command: Command) =>
      runConnectAgent(reference, options, command),
    );
  addValueFlags(agent);
}

async function runConnectAgent(
  reference: string,
  options: ConnectFlags,
  command: Command,
): Promise<void> {
  const format = resultFormat(options);
  const [{ connectBackend }, { connectAgent }, { renderAgentConnectResult }] =
    await Promise.all([
      import("../backend.js"),
      import("../resources/connect/connect-agent.js"),
      import("../resources/connect/display.js"),
    ]);

  const client = connectBackend();
  ensureAuthenticated(client.config);
  const org = resolveOrganization(client.config, globalOrg(command));
  await requireOrganization(client.stigmer, org, [
    "stigmer config context set --org <org>",
    "stigmer connect agent <agent> --org <org>",
  ]);

  const result = await connectAgent(client.stigmer, {
    reference,
    ...(options.server !== undefined && { server: options.server }),
    org,
    consoleURL: () => resolveConsoleURL(client.config),
    probeLocalConsole: activeBackend(client.config).entry === undefined,
    canSignIn: signInCanFinishHere(),
    signInAgain: options.signInAgain === true,
  });

  if (format === "json") {
    renderValue(
      "",
      {
        agent: {
          org: result.agent.metadata?.org ?? "",
          slug: result.agent.metadata?.slug ?? "",
          id: result.agent.metadata?.id ?? "",
        },
        server: result.server.name,
        tools: result.tools.map((tool) => ({ name: tool.name, description: tool.description, destructive: tool.destructive })),
      },
      format,
    );
    return;
  }
  const { organizationLabel } = await import("../client/organizations.js");
  renderAgentConnectResult(
    result,
    (line) => process.stdout.write(`${line}\n`),
    shouldColorize(process.stdout),
    (await omitsOrganization(client.stigmer))
      ? undefined
      : await organizationLabel(client.stigmer, result.agent.metadata?.org ?? ""),
  );
}

async function runConnect(
  reference: string,
  options: ConnectFlags,
  command: Command,
): Promise<void> {
  const timeoutMs = parseTimeout(options.timeout);
  const format = resultFormat(options);
  const [{ connectBackend }, { connectPlugin }, { renderConnectResult }] =
    await Promise.all([
      import("../backend.js"),
      import("../resources/connect/connect.js"),
      import("../resources/connect/display.js"),
    ]);

  const client = connectBackend();
  ensureAuthenticated(client.config);
  const org = resolveOrganization(client.config, globalOrg(command));

  // Listing through a runner reads the caller's My vault in an organization,
  // which a server holding several needs named: fail with actionable
  // guidance instead of the backend's validation error. Dry-run lists
  // locally and needs no org for an id reference, so it is exempt.
  if (options.dryRun !== true) {
    await requireOrganization(client.stigmer, org, [
      "stigmer config context set --org <org>",
      "stigmer connect plugin <plugin> --org <org>",
    ]);
  }

  const result = await connectPlugin(client.stigmer, {
    reference,
    ...(options.server !== undefined && { server: options.server }),
    org,
    timeoutMs,
    dryRun: options.dryRun === true,
    consoleURL: () => resolveConsoleURL(client.config),
    probeLocalConsole: activeBackend(client.config).entry === undefined,
    canSignIn: signInCanFinishHere(),
    signInAgain: options.signInAgain === true,
  });

  if (format === "json") {
    renderValue("", connectResultData(result), format);
    return;
  }
  const colorize = shouldColorize(process.stdout);
  const { organizationLabel } = await import("../client/organizations.js");
  const pluginOrg = result.plugin.metadata?.org ?? "";
  renderConnectResult(
    result,
    (line) => process.stdout.write(`${line}\n`),
    colorize,
    (await omitsOrganization(client.stigmer))
      ? undefined
      : await organizationLabel(client.stigmer, pluginOrg),
  );
}

// `-o json`: the plugin, the server and the tools it lists.
function connectResultData(result: import("../resources/connect/connect.js").ConnectResult): unknown {
  return {
    plugin: { org: result.plugin.metadata?.org ?? "", slug: result.plugin.metadata?.slug ?? "", id: result.plugin.metadata?.id ?? "" },
    server: result.server.name,
    dryRun: result.dryRun,
    tools: result.tools.map((tool) => ({ name: tool.name, description: tool.description, destructive: tool.destructive })),
  };
}

// Whether a sign-in can finish from here, for both `connect` commands: a
// person at a terminal, who opens the login page in their browser or the
// printed address on any device (an SSH session), as before; or, with no
// terminal, a browser that opens on this machine (a coding agent's shell on
// the person's computer has no terminal but opens their browser). The second
// never holds in CI (`CI` set, as every CI service sets it): a Mac or Windows
// runner reads as a desktop to the browser check, and a sign-in there would
// wait for a person who is not there.
export function signInCanFinishHere(env: NodeJS.ProcessEnv = process.env): boolean {
  if (process.stderr.isTTY === true) return true;
  const inCi = (env.CI ?? "") !== "" && env.CI !== "false" && env.CI !== "0";
  return !inCi && canOpenBrowser(env);
}

// Parse --timeout seconds into milliseconds.
function parseTimeout(raw: string | undefined): number {
  if (raw === undefined || raw === "") return DEFAULT_TIMEOUT_SECONDS * 1000;
  const seconds = Number(raw);
  if (!Number.isFinite(seconds) || seconds < 0) {
    throw new UsageError(
      `invalid --timeout '${raw}': expected a number of seconds`,
    );
  }
  return Math.round(seconds * 1000);
}
