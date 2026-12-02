// Renders a `connect plugin` or `connect agent` result to the terminal: the
// plugin or the agent and the server, how the server is reached, each tool with its description and a
// mark on the ones the server calls destructive (a turn asks a person before
// calling those), and a line saying where the list came from. Nothing is
// stored either way, so the last line says so.

import { styler } from "../../output/style.js";
import { serverTransport } from "../plugin.js";
import type { PluginTool } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/io_pb";
import type { McpServerEntry } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/status_pb";
import type { ConnectAgentResult } from "./connect-agent.js";
import type { ConnectResult } from "./connect.js";

/** A sink for one display line (no trailing newline). */
export type ConnectSink = (line: string) => void;

const NAME_COLUMN = 30;
const DESTRUCTIVE_MARK = "[destructive]";

/**
 * `orgLabel` names the plugin's organization (its slug, in place of the id
 * the plugin carries); undefined leaves it out, as on a server that holds
 * one organization, which never names it.
 */
export function renderConnectResult(
  result: ConnectResult,
  sink: ConnectSink,
  colorize: boolean,
  orgLabel?: string,
): void {
  const name = result.plugin.metadata?.slug || result.plugin.spec?.name || "";
  renderListing({ holder: "Plugin", name, orgLabel, ...result }, sink, colorize);
}

/** A `connect agent` result, as a plugin's is shown; `orgLabel` as above. */
export function renderAgentConnectResult(
  result: ConnectAgentResult,
  sink: ConnectSink,
  colorize: boolean,
  orgLabel?: string,
): void {
  const name = result.agent.metadata?.slug ?? "";
  renderListing({ holder: "Agent", name, orgLabel, server: result.server, tools: result.tools, dryRun: false }, sink, colorize);
}

interface Listing {
  readonly holder: "Plugin" | "Agent";
  readonly name: string;
  readonly orgLabel: string | undefined;
  readonly server: McpServerEntry;
  readonly tools: readonly PluginTool[];
  readonly dryRun: boolean;
}

function renderListing(listing: Listing, sink: ConnectSink, colorize: boolean): void {
  const style = styler(colorize);
  const holder = `${listing.holder}:`.padEnd(12);

  sink("");
  sink(style.cyan(`${holder}${listing.orgLabel === undefined ? listing.name : `${listing.orgLabel}/${listing.name}`}`));
  sink(`MCP server: ${listing.server.name} (${reachedBy(listing.server)})`);
  sink("");

  sink(`Tools (${listing.tools.length}):`);
  if (listing.tools.length === 0) sink("  (none)");
  for (const tool of listing.tools) {
    const mark = tool.destructive ? `${style.yellow(DESTRUCTIVE_MARK)} ` : "";
    sink(mark === "" && tool.description === "" ? `  ${tool.name}` : `  ${pad(tool.name)} ${mark}${tool.description}`.trimEnd());
  }
  sink("");

  sink(
    listing.dryRun
      ? style.yellow("⚠ Dry run: listed from this machine; nothing stored")
      : style.green("✓ Listed as you; nothing stored"),
  );
  sink("");
}

function reachedBy(server: McpServerEntry): string {
  const transport = server.transport;
  switch (transport.case) {
    case "stdio":
      return `${serverTransport(server)}: ${[transport.value.command, ...transport.value.args].join(" ")}`;
    case "http":
      return `${serverTransport(server)}: ${transport.value.url}`;
    case undefined:
      return serverTransport(server);
  }
}

// Left-justify a name to the fixed column width.
function pad(name: string): string {
  return name.length >= NAME_COLUMN ? name : name + " ".repeat(NAME_COLUMN - name.length);
}
