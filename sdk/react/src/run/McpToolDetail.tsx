"use client";

import { useMemo, useState } from "react";
import { normalizeToolResult, redactSecretArgs, type ToolFullOutput, type ToolUse } from "@stigmer/client";
import { cn } from "@stigmer/design-tokens";
import { TruncatedText } from "../internal/truncated-text.js";
import { CodeBlock } from "../internal/CodeBlock.js";
import { humanizeToolName } from "@stigmer/react-core";
import {
  CollapsiblePre,
  CollapsibleJsonBlock,
  McpServerIcon,
  formatJson,
  isScalar,
} from "./tool-rendering-primitives.js";
import { runIdFromStorageKey } from "@stigmer/react-core/internal";
import { useArtifactDownloadUrl } from "@stigmer/react-core";
import { useArtifactDownload } from "./useArtifactDownload.js";
import { useToolOutputContent } from "./useToolOutputContent.js";
import { LoadingRegion } from "../internal/LoadingRegion.js";
import { STEP_INSET, boxRoomOf } from "../internal/thread-card/index.js";

/** Props for {@link McpToolDetail}. */
export interface McpToolDetailProps {
  /** The MCP tool use to render with structured formatting. */
  readonly toolUse: ToolUse;
  /** Additional CSS class names for the root container. */
  readonly className?: string;
}

/**
 * MCP-aware detail renderer for tool calls originating from an MCP
 * server.
 *
 * Replaces the generic "dump args + result as raw JSON" fallback
 * with structured formatting:
 *
 * - **Arguments** are rendered as a labelled key-value list.
 *   Scalars display inline; objects/arrays collapse into formatted
 *   JSON blocks.
 * - **Results** are parsed through {@link parseMcpResult} which
 *   handles MCP content-block arrays, embedded JSON, and Python
 *   repr artefacts before rendering.
 *
 * @example
 * ```tsx
 * import type { ToolUse } from "@stigmer/client";
 *
 * function McpCall({ toolUse }: { toolUse: ToolUse }) {
 *   return <McpToolDetail toolUse={toolUse} />;
 * }
 * ```
 */
export function McpToolDetail({ toolUse, className }: McpToolDetailProps) {
  const view = useMemo(() => normalizeToolResult(toolUse), [toolUse]);
  const result = toolUse.result?.text ?? "";
  // A one-line plain answer ("Created BILL-219") reads as a field of the
  // call; a longer or structured one keeps its own block.
  const parsedResult = result === "" ? "" : parseMcpResult(result);
  const shortResult =
    toolUse.result?.isError !== true && toolUse.fullOutput === undefined && parsedResult !== "" && !parsedResult.includes("\n") && parsedResult.length <= 120
      ? parsedResult
      : null;

  const fields = Object.keys(toolUse.input).length > 0 || shortResult !== null;
  const fieldsBox = fields && mcpArgsAreOneBox(toolUse.input, shortResult ?? undefined);
  const offloaded = toolUse.fullOutput !== undefined && toolUse.fullOutput.storageKey !== "";
  const failed = !offloaded && toolUse.result?.isError === true && result !== "";
  const answer = !offloaded && !failed && result !== "" && shortResult === null;
  // A box first or last keeps the browser's 12px margin as the root's own,
  // where a block parent collapses it as before; between parts the 12px gap
  // is that room, so a part's own goes.
  const roomTop = fieldsBox || (!fields && failed);
  const roomBottom = failed || (fieldsBox && !offloaded && !answer);

  return (
    <div
      {...boxRoomOf(roomTop, roomBottom)}
      className={cn(
        "stg:flex stg:flex-col stg:gap-3 stg:text-xs stg:[&>[data-box-room]]:my-0",
        roomTop && "stg:mt-3",
        roomBottom && "stg:mb-3",
        className,
      )}
    >
      {/* The app, the tool and the time are on the step's own line; the body
          is the call's fields, and a short answer as the last of them. */}
      {fields && <McpArgsView args={toolUse.input} result={shortResult ?? undefined} />}

      {offloaded ? (
        <McpOffloadedOutputView
          fullOutput={toolUse.fullOutput}
          preview={view.type === "outputRef" ? view.preview : ""}
        />
      ) : failed ? (
        // A failed call's answer is an error, said as one, never laid out as
        // the tool's fields.
        // The step's line already says it couldn't; the box says why. Its
        // room is the root's.
        <pre role="alert" className={cn(STEP_INSET, "stg:m-0 stg:whitespace-pre-wrap stg:break-words")}>
          {result}
        </pre>
      ) : (
        answer && <McpResultView result={result} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Offloaded output (ToolFullOutput)
// ---------------------------------------------------------------------------

function formatBytes(n: number): string {
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${n} B`;
}

/**
 * Renders an MCP result whose bytes were offloaded to the run's storage (e.g. a
 * computer-use screenshot). The bytes are resolved on demand from the stable
 * `storageKey` — never from a baked URL, which expires. Images render inline via
 * a freshly minted URL; other large output expands in-app. Mirrors ResultView's
 * outputRef treatment so MCP and non-MCP offloads look consistent.
 */
function McpOffloadedOutputView({
  fullOutput,
  preview,
}: {
  readonly fullOutput: ToolFullOutput;
  /** The output's inline head (the result's text without the offload marker). */
  readonly preview: string;
}) {
  return (
    <div className="stg:flex stg:flex-col stg:gap-1">
      <span className="stg:self-start stg:font-medium stg:text-muted-foreground">Result</span>
      {fullOutput.isImage ? (
        // A block around the link keeps the image on its line, as before.
        <div>
          <McpOffloadedImage storageKey={fullOutput.storageKey} />
        </div>
      ) : (
        <McpOffloadedText fullOutput={fullOutput} preview={preview} />
      )}
    </div>
  );
}

/** Offloaded MCP image output, rendered from an always-fresh presigned URL. */
function McpOffloadedImage({ storageKey }: { readonly storageKey: string }) {
  const executionId = useMemo(() => runIdFromStorageKey(storageKey), [storageKey]);
  const { url, error } = useArtifactDownloadUrl(executionId, storageKey);

  if (error) {
    return <p className="stg:text-xs stg:text-destructive">Couldn&apos;t load image output.</p>;
  }
  if (!url) {
    return (
      <LoadingRegion
        className="stg:h-40 stg:w-64 stg:animate-pulse stg:rounded-md stg:border stg:border-border stg:bg-muted"
        label="Loading image output"
      />
    );
  }
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="stg:inline-block stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring"
    >
      <img
        src={url}
        alt="Tool output screenshot"
        loading="lazy"
        className="stg:max-h-96 stg:w-auto stg:rounded-md stg:border stg:border-border"
      />
    </a>
  );
}

/**
 * Offloaded MCP text output. Preview head + a "View full output" toggle that
 * lazily fetches the full content in-app, with a download fallback when the
 * server truncates it.
 */
function McpOffloadedText({
  fullOutput,
  preview,
}: {
  readonly fullOutput: ToolFullOutput;
  readonly preview: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const executionId = useMemo(() => runIdFromStorageKey(fullOutput.storageKey), [fullOutput.storageKey]);
  const { content, isLoading, isTruncated, error } = useToolOutputContent(fullOutput, expanded);
  const { download, isDownloading } = useArtifactDownload(executionId);

  const size = Number(fullOutput.sizeBytes);
  const sizeSuffix = size ? ` (${formatBytes(size)})` : "";
  const previewClass = "stg:max-h-80 stg:overflow-auto stg:rounded-md stg:border stg:border-border stg:bg-muted-subtle stg:p-2 stg:text-foreground";
  const linkClass = "stg:inline-block stg:self-start stg:text-xs stg:font-medium stg:text-primary stg:underline-offset-2 stg:hover:underline stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring";

  return (
    <div className="stg:flex stg:flex-col stg:gap-1">
      {!expanded ? (
        <>
          {preview && (
            <CollapsiblePre content={preview} className={previewClass} toggleClassName="stg:mt-0" />
          )}
          {/* eslint-disable-next-line stigmer/no-handrolled-button -- the session viewer's own output controls, which passed as built; their redraw is #3251 */}
          <button type="button" onClick={() => setExpanded(true)} className={linkClass}>
            View full output{sizeSuffix}
          </button>
        </>
      ) : isLoading ? (
        <p className="stg:text-xs stg:text-muted-foreground">Loading full output…</p>
      ) : error ? (
        <p className="stg:text-xs stg:text-destructive">Couldn&apos;t load full output. Try again.</p>
      ) : content !== null ? (
        <div className="stg:flex stg:flex-col stg:gap-1">
          <CollapsiblePre content={content} className={previewClass} toggleClassName="stg:mt-0" />
          {isTruncated && (
            <button
              type="button"
              onClick={() => download(fullOutput.storageKey)}
              disabled={isDownloading}
              // eslint-disable-next-line stigmer/no-handrolled-button -- the session viewer's own output controls, which passed as built; their redraw is #3251
              className={cn(linkClass, "stg:disabled:opacity-50")}
            >
              {isDownloading ? "Preparing download…" : `Output truncated — download full file${sizeSuffix}`}
            </button>
          )}
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Metadata
// ---------------------------------------------------------------------------

/** Props for {@link McpMetadataRow}. */
export interface McpMetadataRowProps {
  /** Slug of the MCP server that owns the tool. */
  readonly mcpServerSlug: string;
  /** Name of the tool that was invoked. */
  readonly toolName: string;
  /** Human-readable run duration, or `null` if still running. */
  readonly duration: string | null;
}

/**
 * Displays MCP server slug, tool name, and optional duration as a
 * compact metadata row above tool arguments.
 */
export function McpMetadataRow({
  mcpServerSlug,
  toolName,
  duration,
}: McpMetadataRowProps) {
  const hasMetadata = mcpServerSlug || duration;
  if (!hasMetadata) return null;

  return (
    <div className="stg:flex stg:flex-wrap stg:items-center stg:gap-x-3 stg:gap-y-1 stg:text-muted-foreground">
      {mcpServerSlug && (
        <span className="stg:inline-flex stg:items-center stg:gap-1.5 stg:rounded stg:bg-muted stg:px-1.5 stg:py-0.5 stg:font-mono">
          <McpServerIcon />
          {mcpServerSlug}
          <span className="stg:text-muted-foreground-subtle">/</span>
          <span className="stg:text-foreground">{humanizeToolName(toolName)}</span>
        </span>
      )}
      {duration && <span>{duration}</span>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Arguments — structured key-value rendering
// ---------------------------------------------------------------------------

/** Props for {@link McpArgsView}. */
export interface McpArgsViewProps {
  /** Tool argument map to render as a key-value list. */
  readonly args: Record<string, unknown>;
  /** A short plain answer, shown as the list's last field, `result`. */
  readonly result?: string;
}

/**
 * Renders MCP tool arguments as a structured key-value list.
 *
 * Scalars display inline; objects and arrays collapse into
 * formatted JSON blocks via {@link CollapsibleJsonBlock}. A secret-keyed
 * value renders as `[REDACTED]` (`redactSecretArgs`): the runner redacts a
 * row's `args` at creation, but a row persisted before it did (stigmer#1119)
 * still carries the value, and this is where it would become visible.
 */
export function McpArgsView({ args, result }: McpArgsViewProps) {
  const entries = Object.entries(redactSecretArgs(args));
  if (entries.length === 0 && result === undefined) return null;
  const { scalars, complex } = splitArgs(entries);

  return (
    // The box alone keeps the browser's 12px <dl> margin as the root's: a
    // block parent collapses it as before, the kit's stacks read it from
    // `data-box-room`.
    <div {...boxRoomOf(complex.length === 0, complex.length === 0)} className={cn("stg:flex stg:flex-col stg:gap-2", complex.length === 0 && "stg:my-3")}>
      {(scalars.length > 0 || result !== undefined) && (
        // The step's one box, in the sans: the app's keys muted, their
        // values at the foreground (the drawing's `.kv`).
        <dl className="stg:m-0 stg:grid stg:grid-cols-[auto_minmax(0,1fr)] stg:gap-x-3 stg:gap-y-1 stg:rounded-lg stg:border stg:border-border-muted stg:bg-muted-faint stg:px-3 stg:py-2 stg:text-xs">
          {scalars.map(([key, value]) => (
            <ScalarRow key={key} label={key} value={value} />
          ))}
          {result !== undefined && <ScalarRow label="result" value={result} />}
        </dl>
      )}

      {complex.map(([key, value]) => (
        <CollapsibleJsonBlock
          key={key}
          label={key}
          content={formatJson(value)}
        />
      ))}
    </div>
  );
}

/** The fields that read as one line (scalars, lists of words) and those that keep a JSON block. */
function splitArgs(entries: readonly [string, unknown][]): { scalars: [string, string][]; complex: [string, unknown][] } {
  const scalars: [string, string][] = [];
  const complex: [string, unknown][] = [];
  for (const [key, value] of entries) {
    if (isScalar(value)) {
      scalars.push([key, String(value)]);
    } else if (Array.isArray(value) && value.every(isScalar)) {
      // A list of words reads as one line ("bug, rounding").
      scalars.push([key, value.map(String).join(", ")]);
    } else {
      complex.push([key, value]);
    }
  }
  return { scalars, complex };
}

/**
 * Whether {@link McpArgsView} draws `args` (and `result`) as its one fields
 * box and nothing else, the box whose room its root keeps.
 *
 * @internal Not part of the public API.
 */
export function mcpArgsAreOneBox(args: Record<string, unknown>, result?: string): boolean {
  const entries = Object.entries(redactSecretArgs(args));
  if (entries.length === 0 && result === undefined) return false;
  return splitArgs(entries).complex.length === 0;
}

function ScalarRow({ label, value }: { label: string; value: string }) {
  const isMultiline = value.includes("\n");

  return (
    <>
      {/* The key as the app names it: these are its fields, not the kit's words. */}
      <dt className="stg:whitespace-nowrap stg:text-muted-foreground">{label}</dt>
      {isMultiline ? (
        <dd className="stg:min-w-0">
          <CodeBlock box wrap>{value}</CodeBlock>
        </dd>
      ) : (
        <dd className="stg:min-w-0">
          <TruncatedText text={value} className="stg:block stg:text-foreground" />
        </dd>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Result — intelligent parsing
// ---------------------------------------------------------------------------

function McpResultView({ result }: { result: string }) {
  const parsed = parseMcpResult(result);

  return (
    <div className="stg:flex stg:flex-col stg:gap-1">
      <span className="stg:self-start stg:text-muted-foreground">result</span>
      <CollapsiblePre content={parsed} className={cn(STEP_INSET, "stg:max-h-80 stg:overflow-auto stg:whitespace-pre-wrap stg:break-words")} toggleClassName="stg:mt-0" />
    </div>
  );
}

/**
 * Extracts human-readable content from an MCP tool result string.
 *
 * Handles three common formats that arrive from the backend:
 *
 * 1. **MCP content-block array** — `[{"type":"text","text":"..."}]`.
 *    Text parts are extracted and, if they are themselves valid
 *    JSON, pretty-printed.
 * 2. **Python repr** — `[{'type': 'text', 'text': '...'}]`. Single
 *    quotes are normalised to double quotes before parsing.
 * 3. **Plain JSON / text** — returned formatted when valid JSON,
 *    or as-is otherwise.
 */
export function parseMcpResult(result: string): string {
  const trimmed = result.trim();

  // Fast path: try standard JSON parse first.
  const jsonParsed = tryParseJson(trimmed);
  if (jsonParsed !== undefined) {
    const extracted = tryExtractContentBlocks(jsonParsed);
    if (extracted !== null) return extracted;
    return JSON.stringify(jsonParsed, null, 2);
  }

  // Attempt to fix Python repr (single-quoted dicts/lists).
  const fixed = tryFixPythonRepr(trimmed);
  if (fixed !== undefined) {
    const extracted = tryExtractContentBlocks(fixed);
    if (extracted !== null) return extracted;
    return JSON.stringify(fixed, null, 2);
  }

  return trimmed;
}

// ---------------------------------------------------------------------------
// Content-block extraction
// ---------------------------------------------------------------------------

interface McpContentBlock {
  type: string;
  text?: string;
}

function isMcpContentBlockArray(val: unknown): val is McpContentBlock[] {
  if (!Array.isArray(val)) return false;
  if (val.length === 0) return false;
  return val.every(
    (item) =>
      typeof item === "object" &&
      item !== null &&
      "type" in item &&
      typeof (item as Record<string, unknown>).type === "string",
  );
}

function tryExtractContentBlocks(parsed: unknown): string | null {
  if (!isMcpContentBlockArray(parsed)) return null;

  const textParts: string[] = [];
  for (const block of parsed) {
    if (block.type === "text" && typeof block.text === "string") {
      const innerJson = tryParseJson(block.text.trim());
      if (innerJson !== undefined) {
        textParts.push(JSON.stringify(innerJson, null, 2));
      } else {
        textParts.push(block.text);
      }
    }
  }

  return textParts.length > 0 ? textParts.join("\n\n") : null;
}

// ---------------------------------------------------------------------------
// JSON / Python repr helpers
// ---------------------------------------------------------------------------

function tryParseJson(str: string): unknown | undefined {
  try {
    return JSON.parse(str);
  } catch {
    return undefined;
  }
}

/**
 * Attempts to convert a Python repr string (single-quoted
 * dicts/lists with True/False/None) into a parsed JS value.
 *
 * This is intentionally conservative: it only handles the
 * most common patterns and bails on ambiguity.
 */
function tryFixPythonRepr(str: string): unknown | undefined {
  if (!str.startsWith("[") && !str.startsWith("{")) return undefined;

  let fixed = str
    .replace(/'/g, '"')
    .replace(/\bTrue\b/g, "true")
    .replace(/\bFalse\b/g, "false")
    .replace(/\bNone\b/g, "null");

  // Handle trailing commas before ] or } (common in Python repr).
  fixed = fixed.replace(/,\s*([}\]])/g, "$1");

  return tryParseJson(fixed);
}

