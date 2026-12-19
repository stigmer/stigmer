"use client";

import { useMemo } from "react";
import { isSecretArgKey, redactSecretArgs } from "@stigmer/client";
import { cn } from "@stigmer/design-tokens";
import { resolveToolCategory } from "@stigmer/react-core";
import { extractWriteContentFromArgs } from "@stigmer/react-core/internal";
import type { ToolCategory, ToolCategoryInfo } from "@stigmer/react-core";
import { FilePathLink } from "./FilePathLink.js";
import { McpArgsView, McpMetadataRow, mcpArgsAreOneBox } from "./McpToolDetail.js";
import { TerminalSession } from "./TerminalSession.js";
import { BOX_ROOM_STACK, boxRoomOf } from "../internal/thread-card/index.js";
import {
  CollapsibleCode,
  FilePathIcon,
  formatJson,
} from "./tool-rendering-primitives.js";

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Props for {@link ToolArgsView}. */
export interface ToolArgsViewProps {
  /**
   * Raw tool name, as the tool use names it.
   * Used for category resolution and MCP metadata display.
   */
  readonly toolName: string;
  /**
   * Parsed tool arguments — either the tool use's `input`, or an ask's
   * `JSON.parse(argsPreview)`.
   */
  readonly args: Record<string, unknown> | null;
  /** MCP server slug for MCP tool classification and metadata. */
  readonly mcpServerSlug?: string;
  /**
   * Whether the file-tool view renders the path row. Defaults to `true`. Set to
   * `false` where an ancestor already names the file (the approval gate header),
   * so the write/edit content shows without restating the path.
   */
  readonly showFileName?: boolean;
  /** Additional CSS class names for the root container. */
  readonly className?: string;
}

/**
 * Unified tool-arguments renderer used by both {@link ApprovalCard}
 * (pre-execution) and {@link ToolCallDetail} (post-execution).
 *
 * Resolves the tool category from `toolName` + `mcpServerSlug`,
 * extracts the relevant primary argument, and dispatches to the
 * appropriate category-specific view:
 *
 * - **Shell** — terminal-style command block
 * - **File (read/write/edit/delete)** — file icon + path + optional content
 * - **Search / List** — pattern display
 * - **MCP** — metadata row + scalar key-value grid + collapsible JSON
 * - **Generic / Unknown** — formatted JSON args
 *
 * @example
 * ```tsx
 * import type { ToolUse } from "@stigmer/client";
 *
 * function ToolArgs({ toolUse }: { toolUse: ToolUse }) {
 *   return <ToolArgsView toolName={toolUse.name} args={toolUse.input} mcpServerSlug={toolUse.mcpServerName} />;
 * }
 * ```
 */
export function ToolArgsView({
  toolName,
  args,
  mcpServerSlug,
  showFileName = true,
  className,
}: ToolArgsViewProps) {
  const categoryInfo = useMemo(
    () => resolveToolCategory(toolName, mcpServerSlug),
    [toolName, mcpServerSlug],
  );

  const primaryArg = useMemo(
    () => extractPrimaryArgValue(args, categoryInfo),
    [args, categoryInfo],
  );

  // A command, or a connected app's fields box, keeps the browser's 12px
  // margin it had as this root's own: a host's block parent collapses it as
  // before, and the kit's stacks read it from `data-box-room`.
  const command = categoryInfo.category === "shell" && primaryArg !== null;
  const fields = categoryInfo.category === "mcp" && args !== null && Object.keys(args).length > 0 && mcpArgsAreOneBox(args);
  return (
    <div
      {...boxRoomOf(command, command || fields)}
      className={cn("stg:text-xs", command && "stg:my-3", fields && "stg:mb-3", className)}
    >
      <CategoryArgsDispatch
        category={categoryInfo.category}
        toolName={toolName}
        args={args}
        primaryArg={primaryArg}
        mcpServerSlug={mcpServerSlug}
        showFileName={showFileName}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

function CategoryArgsDispatch({
  category,
  toolName,
  args,
  primaryArg,
  mcpServerSlug,
  showFileName,
}: {
  category: ToolCategory;
  toolName: string;
  args: Record<string, unknown> | null;
  primaryArg: string | null;
  mcpServerSlug?: string;
  showFileName: boolean;
}) {
  switch (category) {
    case "shell":
      return primaryArg ? <ShellArgsView command={primaryArg} /> : null;

    case "read":
    case "write":
    case "edit":
    case "delete":
      return primaryArg ? (
        <FileArgsView
          path={primaryArg}
          category={category}
          args={args}
          showFileName={showFileName}
        />
      ) : null;

    case "search":
    case "list":
      return primaryArg ? <SearchArgsView pattern={primaryArg} /> : null;

    case "mcp":
      return (
        <McpArgsPreview
          toolName={toolName}
          args={args}
          mcpServerSlug={mcpServerSlug ?? ""}
        />
      );

    default:
      return args && Object.keys(args).length > 0 ? (
        <GenericArgsView args={args} />
      ) : null;
  }
}

// ---------------------------------------------------------------------------
// Category-specific views
// ---------------------------------------------------------------------------

// Pre-execution (approval gate) shell view: the command only, in the same
// terminal chrome the completed call uses — there is no output yet.
function ShellArgsView({ command }: { command: string }) {
  // The command's room is the view's root's, not the session's own.
  return <TerminalSession command={command} className="stg:my-0" />;
}

function FileArgsView({
  path,
  category,
  args,
  showFileName = true,
}: {
  path: string;
  category: string;
  args: Record<string, unknown> | null;
  showFileName?: boolean;
}) {
  const writeContent = useMemo(() => {
    if (category !== "write" && category !== "edit") return null;
    if (!args) return null;
    return extractWriteContentFromArgs(args);
  }, [category, args]);

  return (
    <div className="stg:flex stg:flex-col stg:gap-1.5">
      {showFileName && (
        <div className="stg:flex stg:items-center stg:gap-1.5 stg:text-xs">
          <FilePathIcon />
          <FilePathLink path={path} className="stg:text-xs" />
        </div>
      )}
      {writeContent && (
        <CollapsibleCode label="Content" content={writeContent} />
      )}
    </div>
  );
}

function SearchArgsView({ pattern }: { pattern: string }) {
  return (
    <div className="stg:flex stg:items-center stg:gap-1.5 stg:text-xs">
      <span className="stg:text-muted-foreground">Pattern:</span>
      <code className="stg:rounded stg:bg-muted stg:px-1.5 stg:py-0.5 stg:font-mono stg:text-foreground">
        {pattern}
      </code>
    </div>
  );
}

function McpArgsPreview({
  toolName,
  args,
  mcpServerSlug,
}: {
  toolName: string;
  args: Record<string, unknown> | null;
  mcpServerSlug: string;
}) {
  return (
    // The fields box sits 12px under the line; its room below is the view's
    // root's (ToolArgsView).
    <div className={cn("stg:flex stg:flex-col stg:gap-2", BOX_ROOM_STACK)}>
      <McpMetadataRow
        mcpServerSlug={mcpServerSlug}
        toolName={toolName}
        duration={null}
      />
      {args && Object.keys(args).length > 0 && <McpArgsView args={args} />}
    </div>
  );
}

// Secret-keyed values are hidden here, at the sink: a row persisted before the
// runner redacted `args` (stigmer#1119) still carries them.
function GenericArgsView({ args }: { args: Record<string, unknown> }) {
  return (
    <CollapsibleCode label="Arguments" content={formatJson(redactSecretArgs(args))} />
  );
}

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------

function extractPrimaryArgValue(
  args: Record<string, unknown> | null,
  info: ToolCategoryInfo,
): string | null {
  if (!args) return null;

  const tryField = (field: string): string | null => {
    const val = args[field];
    if (typeof val === "string" && val.length > 0) return val;
    return null;
  };

  if (info.primaryArgField) {
    const v = tryField(info.primaryArgField);
    if (v) return v;
  }

  for (const fb of info.fallbackArgFields) {
    const v = tryField(fb);
    if (v) return v;
  }

  // The first argument that is not a secret: a secret is never a title
  // (stigmer#1119), and `[REDACTED]` would read as content.
  if (info.category === "unknown" || info.category === "mcp") {
    const first = Object.keys(args).find((key) => !isSecretArgKey(key));
    if (first !== undefined) {
      const val = args[first];
      if (typeof val === "string") return val;
    }
  }

  return null;
}
