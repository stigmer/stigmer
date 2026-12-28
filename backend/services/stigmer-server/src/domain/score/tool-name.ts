/**
 * A tool's name as a person reads it in a check's reason. Claude Code names
 * an MCP server's tool `mcp__<server>__<tool>`; a reader knows the tool by
 * its own name, so a reason says `post_adjustment`, not
 * `mcp__ledger__post_adjustment`. The server stays only where it tells two
 * tools of the same run apart: when another name in the run is the same
 * tool on a different server, each reads `<tool> (<server>)`. Every other
 * name (Claude Code's own tools, a name that is not an MCP tool's) reads as
 * written.
 *
 * The run-health checks (checks/checks.ts) and the eval graders over tool
 * calls (../eval-run/graders/tools.ts) both write reasons through it, so a
 * tool reads the same in every reason a run gets.
 *
 * Proven by __tests__/tool-name.test.ts.
 */

const MCP_TOOL = /^mcp__(.+?)__(.+)$/;

interface McpTool {
  readonly server: string;
  readonly tool: string;
}

function mcpToolOf(name: string): McpTool | undefined {
  const match = MCP_TOOL.exec(name);
  if (match === null) {
    return undefined;
  }
  const [, server, tool] = match;
  return server === undefined || tool === undefined
    ? undefined
    : { server, tool };
}

/**
 * `name` as a person reads it, given every tool name the run (and the check)
 * mentions, `name` itself included or not.
 */
export function toolNameAsRead(
  name: string,
  namesInRun: Iterable<string>,
): string {
  const own = mcpToolOf(name);
  if (own === undefined) {
    return name;
  }
  for (const other of namesInRun) {
    if (other === name) {
      continue;
    }
    const theirs = mcpToolOf(other);
    if (theirs !== undefined && theirs.tool === own.tool) {
      return `${own.tool} (${own.server})`;
    }
    if (theirs === undefined && other === own.tool) {
      return `${own.tool} (${own.server})`;
    }
  }
  return own.tool;
}
