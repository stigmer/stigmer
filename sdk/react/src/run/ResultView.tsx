"use client";

// Renders a normalized ToolResultView (from @stigmer/client) with a semantic view
// per result type — diffs, terminals, search lists, file content, MCP content
// blocks — instead of a raw JSON dump. The json/text variants are the graceful
// fallbacks, so unknown tools are still readable.

import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import type {
  ToolResultView,
  ToolSearchMatch,
  ToolContentBlock,
} from "@stigmer/client";
import { cn } from "@stigmer/design-tokens";
import { computeDiff } from "@stigmer/react-core";
import { DiffViewer } from "../version-history/DiffViewer.js";
import type { DiffHunk } from "../version-history/types.js";
import { CollapsibleCode, CollapsiblePre, formatJson } from "./tool-rendering-primitives.js";
import { FilePathLink } from "./FilePathLink.js";
import { EmptyChangeNotice } from "./EmptyChangeNotice.js";
import { TerminalSession } from "./TerminalSession.js";
import { runIdFromStorageKey } from "@stigmer/react-core/internal";
import { useArtifactDownloadUrl } from "@stigmer/react-core";
import { useArtifactDownload } from "./useArtifactDownload.js";
import { useToolOutputContent } from "./useToolOutputContent.js";
import { LoadingRegion } from "../internal/LoadingRegion.js";
import { CodeBlock } from "../internal/CodeBlock.js";

/** Props for {@link ResultView}. */
export interface ResultViewProps {
  /** The normalized result view to render. */
  readonly view: ToolResultView;
  /**
   * Whether the file/diff variants render the filename header. Defaults to
   * `true`. Set to `false` where an ancestor already names the file (a tool-call
   * row whose header shows the path) so the body is not captioned with a path
   * the user just read; the `+N -M` stats still render.
   */
  readonly showFileName?: boolean;
  /**
   * Whether the result body renders its headline summary stat — the diff's
   * `+N -M`, or a search/list's `N files` / `N matches` / `N items` count.
   * Defaults to `true`. Set to `false` where an ancestor row already shows the
   * summary (a tool-call row that renders `summarizeResultView`) so the body does
   * not repeat the count the user just read. A search/list still surfaces a
   * truncation note when suppressed, since that is information the row header does
   * not carry. Orthogonal to {@link showFileName}: the approval gate suppresses
   * the name but keeps the stats.
   */
  readonly showStats?: boolean;
  /**
   * The tool is still running and the view holds its output so far. A
   * terminal keeps its newest lines in view as they arrive
   * ({@link TerminalSession}'s `live`); every other view ignores it.
   */
  readonly live?: boolean;
  /** Additional CSS class names for the root container. */
  readonly className?: string;
}

/**
 * Renders a {@link ToolResultView} with a type-appropriate treatment.
 *
 * This is the presentation half of the tool-result pipeline: `@stigmer/client`'s
 * `normalizeToolResult` turns an opaque result string into a typed view, and
 * this component renders it. Importable on its own by platform builders who
 * compose custom tool UIs.
 */
export function ResultView({ view, showFileName = true, showStats = true, live = false, className }: ResultViewProps) {
  switch (view.type) {
    case "diff":
      return <DiffResultView view={view} showFileName={showFileName} showStats={showStats} className={className} />;
    case "terminal":
      return <TerminalResultView view={view} live={live} className={className} />;
    case "search":
      return <SearchResultView view={view} showCount={showStats} className={className} />;
    case "list":
      return <ListResultView entries={view.entries} count={view.count} showCount={showStats} className={className} />;
    case "file":
      return <FileResultView view={view} showFileName={showFileName} className={className} />;
    case "contentBlocks":
      return <ContentBlocksResultView blocks={view.blocks} className={className} />;
    case "outputRef":
      return <OutputRefResultView view={view} className={className} />;
    case "text":
      return view.text ? <CollapsiblePre content={view.text} className={cn("stg:text-foreground", className)} /> : null;
    case "json":
      return <CollapsibleCode label="Result" content={formatJson(view.value)} className={className} />;
    case "memoryProposal":
      // Fallback for consumers composing ResultView directly: the verbatim
      // proposed fact (never paraphrased). The consent chip
      // (Confirm/Reject, live lifecycle state) is the thread's primary
      // surface for this view and renders it in place of this.
      return <CollapsiblePre content={view.fact} className={cn("stg:text-foreground", className)} />;
    case "error":
      return <ErrorResultView message={view.message} className={className} />;
    case "empty":
      return null;
  }
}

/**
 * How much a step did, as the line beside its words shows it: the lines a
 * change added and removed, a command's non-zero exit, or how many matches
 * or items came back.
 */
export type ResultCounts =
  | { readonly kind: "lines"; readonly added: number; readonly removed: number }
  | { readonly kind: "exit"; readonly code: number }
  | { readonly kind: "count"; readonly text: string };

/**
 * The counts of a result view (see {@link ResultCounts}), or null when there
 * is nothing to count. A whole-file write counts the lines it wrote as added
 * (`written`), since its input holds the content and no before-image.
 */
export function resultCounts(view: ToolResultView, written = false): ResultCounts | null {
  switch (view.type) {
    case "diff": {
      const stats = diffStats(view);
      return stats ? { kind: "lines", ...stats } : null;
    }
    case "file":
      return written && view.content !== "" ? { kind: "lines", added: lineCount(view.content), removed: 0 } : null;
    case "terminal":
      return view.exitCode !== undefined && view.exitCode !== 0 ? { kind: "exit", code: view.exitCode } : null;
    case "search":
      return { kind: "count", text: searchCountLabel(view.count, view.kind) };
    case "list":
      // A folder's entries are files to the person reading ("6 files").
      return { kind: "count", text: `${view.count} ${view.count === 1 ? "file" : "files"}` };
    default:
      return null;
  }
}

/** The lines of `content`, a final newline ending the last line rather than starting another. */
function lineCount(content: string): number {
  const lines = content.split("\n").length;
  return content.endsWith("\n") ? lines - 1 : lines;
}

/**
 * Returns a compact one-line summary fragment for a result view, suitable for a
 * collapsed tool row (e.g. "+40 −0", "exit 1", "2 matches"), with a true minus
 * sign. Returns null when there is nothing useful to summarize.
 */
export function summarizeResultView(view: ToolResultView): string | null {
  const counts = resultCounts(view);
  if (counts === null) return null;
  switch (counts.kind) {
    case "lines":
      return `+${counts.added} \u2212${counts.removed}`;
    case "exit":
      return `exit ${counts.code}`;
    case "count":
      return counts.text;
  }
}

/**
 * Whether a step has anything to open to: a body beyond the line itself. An
 * edit with no text to diff, a read or write with no content, a delete with
 * no answer and a call that returned nothing have none, so their line has no
 * chevron and opens to nothing, never to an empty box.
 */
export function hasResultBody(view: ToolResultView): boolean {
  switch (view.type) {
    case "empty":
      return false;
    case "diff":
      return view.oldText !== undefined && view.newText !== undefined && (view.oldText !== "" || view.newText !== "");
    case "file":
      return view.content !== "";
    case "text":
      return view.text.trim() !== "";
    case "error":
      return view.message.trim() !== "";
    case "terminal":
      return (view.command ?? "") !== "" || view.stdout !== "" || view.stderr !== "";
    default:
      return true;
  }
}

// ---------------------------------------------------------------------------
// Diff
// ---------------------------------------------------------------------------

type DiffView = Extract<ToolResultView, { type: "diff" }>;

interface DiffStats {
  readonly added: number;
  readonly removed: number;
}

function countHunks(hunks: readonly DiffHunk[]): DiffStats {
  let added = 0;
  let removed = 0;
  for (const hunk of hunks) {
    for (const line of hunk.lines) {
      if (line.type === "added") added++;
      else if (line.type === "removed") removed++;
    }
  }
  return { added, removed };
}

// Used by the collapsed-row summary, where no precomputed hunks are available:
// the counts come from diffing the call's own old/new text.
function diffStats(view: DiffView): DiffStats | null {
  if (view.oldText !== undefined && view.newText !== undefined) {
    return countHunks(computeDiff(view.oldText, view.newText));
  }
  return null;
}

function DiffResultView({
  view,
  showFileName = true,
  showStats = true,
  className,
}: {
  view: DiffView;
  showFileName?: boolean;
  showStats?: boolean;
  className?: string;
}) {
  // The engines return no diff, so we compute hunks from args (old/new).
  const hunks = useMemo<readonly DiffHunk[]>(() => {
    if (view.oldText !== undefined && view.newText !== undefined) {
      return computeDiff(view.oldText, view.newText);
    }
    return [];
  }, [view.oldText, view.newText]);

  // Derive stats from the already-computed hunks instead of re-running the diff.
  const stats = useMemo<DiffStats | null>(
    () => (hunks.length > 0 ? countHunks(hunks) : null),
    [hunks],
  );

  const showPath = showFileName && Boolean(view.path);
  const showStatsRow = showStats && stats != null;

  // One diff family across every surface: computed hunks render through the
  // canonical, accessible DiffViewer (line numbers + --stgm-diff-* tokens). The
  // header (path + ± stats) is this view's own, so the DiffViewer is used
  // without its filePath header to avoid a duplicate path.
  return (
    <div className={cn("stg:flex stg:flex-col stg:gap-1", className)} data-cursor-target="file-diff">
      {(showPath || showStatsRow) && (
        <div className="stg:flex stg:items-center stg:gap-2 stg:text-muted-foreground">
          {showPath && (
            <FilePathLink path={view.path} dirDisplay="dim" className="stg:text-xs" />
          )}
          {showStatsRow && stats && (
            <span className="stg:shrink-0 stg:tabular-nums stg:text-xs">
              <span className="stg:text-diff-added-fg">+{stats.added}</span>{" "}
              <span className="stg:text-diff-removed-fg">{"\u2212"}{stats.removed}</span>
            </span>
          )}
        </div>
      )}

      {hunks.length > 0 ? (
        <DiffViewer hunks={hunks} />
      ) : (
        <EmptyChangeNotice kind="no-preview" />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Terminal
// ---------------------------------------------------------------------------

type TerminalView = Extract<ToolResultView, { type: "terminal" }>;

// A shell result is its output in the session's grey box. The command is
// not echoed above it: the step's own line already says it (the approval's
// preview, where the command is the content, still shows it).
function TerminalResultView({ view, live, className }: { view: TerminalView; live: boolean; className?: string }) {
  // A command that has printed nothing yet shows nothing, not an empty box.
  if (view.stdout === "" && view.stderr === "" && (view.exitCode === undefined || view.exitCode === 0)) return null;
  return (
    <TerminalSession
      framed
      stdout={view.stdout}
      stderr={view.stderr}
      exitCode={view.exitCode}
      live={live}
      className={className}
    />
  );
}

// ---------------------------------------------------------------------------
// Search / List
// ---------------------------------------------------------------------------

type SearchView = Extract<ToolResultView, { type: "search" }>;

/** "N files" / "N matches" — the noun follows the search subtype. */
function searchCountLabel(count: number, kind: SearchView["kind"]): string {
  if (kind === "files") {
    return `${count} ${count === 1 ? "file" : "files"}`;
  }
  return `${count} ${count === 1 ? "match" : "matches"}`;
}

/**
 * Renders a search result with a subtype-aware treatment.
 *
 * - **File-name search** (`kind: "files"` — glob / file_search): the matches are
 *   paths, rendered as a clickable {@link FilePathLink} list (filename-first,
 *   full path on hover, opens on GitHub or copies locally).
 * - **Content search** (`kind: "content"` — grep): the matches are lines,
 *   grouped under their file with `line: text` rows; matches with no file
 *   association (the Stigmer harness's grep shape) render as a flat
 *   monospace list.
 *
 * The count header uses the engine's authoritative `count` (which can exceed the
 * returned matches when `truncated`), and a "showing first N" note makes a
 * capped result honest instead of silently partial. Empty results name the
 * subtype ("No files found" vs "No matches") — the query lives in the owning row
 * header, so it is not restated here.
 */
function SearchResultView({
  view,
  showCount = true,
  className,
}: {
  view: SearchView;
  showCount?: boolean;
  className?: string;
}) {
  const { matches, count, kind, truncated } = view;

  if (count === 0 && matches.length === 0) {
    return (
      <p className={cn("stg:text-xs stg:text-muted-foreground", className)}>
        {kind === "files" ? "No files found" : "No matches"}
      </p>
    );
  }

  // The owning row header already shows the count (summarizeResultView), so when
  // suppressed the body shows only the truncation note — the one fact the header
  // does not carry. When standalone (showCount), it leads with the full count.
  const header = showCount
    ? `${searchCountLabel(count, kind)}${truncated ? ` \u00b7 showing first ${matches.length}` : ""}`
    : truncated
      ? `Showing first ${matches.length} of ${count}`
      : null;

  return (
    <div className={cn("stg:flex stg:flex-col stg:gap-1", className)}>
      {header && <span className="stg:self-start stg:font-medium stg:text-muted-foreground">{header}</span>}
      {kind === "files" ? (
        <SearchFileList matches={matches} />
      ) : (
        <SearchContentMatches matches={matches} />
      )}
    </div>
  );
}

/** Bounded, scrollable shell shared by both search result treatments. */
function SearchResultBox({ children }: { children: ReactNode }) {
  return (
    <div className="stg:max-h-80 stg:overflow-auto stg:rounded-md stg:border stg:border-border stg:bg-muted-subtle stg:text-xs">
      {children}
    </div>
  );
}

/** A clickable list of file-name search hits. */
function SearchFileList({ matches }: { matches: readonly ToolSearchMatch[] }) {
  return (
    <SearchResultBox>
      {matches.map((m, i) => (
        <div
          key={i}
          className="stg:border-b stg:border-border-muted stg:px-2 stg:py-0.5 stg:last:border-b-0"
        >
          <FilePathLink path={m.file ?? m.text} dirDisplay="dim" className="stg:text-xs" />
        </div>
      ))}
    </SearchResultBox>
  );
}

/** Content (grep) matches, grouped under their file when one is provided. */
function SearchContentMatches({ matches }: { matches: readonly ToolSearchMatch[] }) {
  const groups = useMemo(() => groupMatchesByFile(matches), [matches]);
  return (
    <SearchResultBox>
      {groups.map((group, gi) => (
        <div key={gi} className="stg:border-b stg:border-border-muted stg:last:border-b-0">
          {group.file && (
            <div className="stg:bg-muted-faint stg:px-2 stg:py-0.5">
              <FilePathLink path={group.file} dirDisplay="dim" className="stg:text-xs" />
            </div>
          )}
          {group.matches.map((m, i) => (
            <div
              key={i}
              className="stg:whitespace-pre-wrap stg:break-words stg:px-2 stg:py-0.5 stg:font-mono stg:text-foreground"
            >
              {m.line !== undefined && (
                // A line number is read, so it takes the readable muted tone.
                <span className="stg:select-none stg:text-muted-foreground">{m.line}: </span>
              )}
              {m.text}
            </div>
          ))}
        </div>
      ))}
    </SearchResultBox>
  );
}

interface MatchGroup {
  readonly file?: string;
  readonly matches: ToolSearchMatch[];
}

/**
 * Groups consecutive matches that share a file into one group, preserving order.
 * Matches with no file association fall into their own file-less group so the
 * Stigmer harness's grep shape (line text only) still renders as a flat list.
 */
function groupMatchesByFile(matches: readonly ToolSearchMatch[]): MatchGroup[] {
  const groups: MatchGroup[] = [];
  for (const m of matches) {
    const last = groups[groups.length - 1];
    if (last && last.file === m.file) {
      last.matches.push(m);
    } else {
      groups.push({ file: m.file, matches: [m] });
    }
  }
  return groups;
}

function ListResultView({
  entries,
  count,
  showCount = true,
  className,
}: {
  entries: readonly string[];
  count: number;
  showCount?: boolean;
  className?: string;
}) {
  if (count === 0) {
    return <p className={cn("stg:text-xs stg:text-muted-foreground", className)}>Empty</p>;
  }
  return (
    <div className={cn("stg:flex stg:flex-col stg:gap-1", className)}>
      {showCount && (
        <span className="stg:self-start stg:font-medium stg:text-muted-foreground">
          {count} {count === 1 ? "file" : "files"}
        </span>
      )}
      <div className="stg:max-h-80 stg:overflow-auto stg:rounded-md stg:border stg:border-border stg:bg-muted-subtle stg:font-mono stg:text-xs">
        {entries.map((e, i) => (
          <div key={i} className="stg:truncate stg:px-2 stg:py-0.5 stg:text-foreground">
            {e}
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// File / content blocks / error
// ---------------------------------------------------------------------------

type FileView = Extract<ToolResultView, { type: "file" }>;

function FileResultView({
  view,
  showFileName = true,
  className,
}: {
  view: FileView;
  showFileName?: boolean;
  className?: string;
}) {
  if (!view.content) {
    // No body. When the filename is shown elsewhere (showFileName=false), an
    // empty write fallback degrades honestly to a neutral notice rather than a
    // bare, redundant path; otherwise the path itself is the information (a read).
    if (showFileName && view.path) {
      return (
        <div className={cn("stg:flex stg:items-center stg:gap-1.5 stg:text-xs", className)}>
          <FilePathLink path={view.path} className="stg:text-xs" />
        </div>
      );
    }
    return showFileName ? null : (
      <EmptyChangeNotice kind="no-preview" className={className} />
    );
  }
  return (
    <div className={cn("stg:flex stg:flex-col stg:gap-1", className)}>
      {/* A block around the link keeps it at its own width, on its line, as before. */}
      {showFileName && view.path && (
        <div>
          <FilePathLink path={view.path} className="stg:text-xs" />
        </div>
      )}
      <CollapsibleCode label={view.truncated ? "Content (truncated)" : "Content"} content={view.content} />
    </div>
  );
}

function ContentBlocksResultView({
  blocks,
  className,
}: {
  blocks: readonly ToolContentBlock[];
  className?: string;
}) {
  const text = useMemo(
    () =>
      blocks
        .map((b) => (b.type === "text" && b.text ? b.text : `[${b.type}]`))
        .join("\n"),
    [blocks],
  );
  return <CollapsiblePre content={text} className={cn("stg:text-foreground", className)} />;
}

// ---------------------------------------------------------------------------
// Offloaded output (ToolCallOutputRef)
// ---------------------------------------------------------------------------

type OutputRefView = Extract<ToolResultView, { type: "outputRef" }>;

function formatBytes(n: number): string {
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${n} B`;
}

/**
 * Renders a tool result whose bytes were offloaded to the run's storage. The
 * bytes are resolved on demand from the stable `storageKey` at view time — the
 * URL once baked into the persisted status expired after an hour, so it is no
 * longer trusted. Images (e.g. computer-use screenshots) render inline via a
 * freshly minted URL; other large output expands its full text in-app, with a
 * download fallback when the server truncates it.
 */
function OutputRefResultView({ view, className }: { view: OutputRefView; className?: string }) {
  if (view.isImage) {
    return <OutputRefImage storageKey={view.storageKey} className={className} />;
  }
  return <OutputRefText view={view} className={className} />;
}

/** Offloaded image output, rendered from an always-fresh presigned URL. */
function OutputRefImage({ storageKey, className }: { storageKey: string; className?: string }) {
  const executionId = useMemo(() => runIdFromStorageKey(storageKey), [storageKey]);
  const { url, error } = useArtifactDownloadUrl(executionId, storageKey);

  if (error) {
    return <p className={cn("stg:text-xs stg:text-destructive", className)}>Couldn&apos;t load image output.</p>;
  }
  if (!url) {
    return (
      <LoadingRegion
        className={cn("stg:h-40 stg:w-64 stg:animate-pulse stg:rounded-md stg:border stg:border-border stg:bg-muted", className)}
        label="Loading image output"
      />
    );
  }
  return (
    <div className={cn("stg:flex stg:flex-col stg:gap-1", className)}>
      {/* A block around the link keeps the image on its line, as before. */}
      <div>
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
      </div>
    </div>
  );
}

/**
 * Offloaded text output. Shows a preview head with a "View full output" toggle
 * that lazily fetches the full content in-app (CORS-safe). If the server
 * truncates it, offers a full download via a freshly minted URL.
 */
function OutputRefText({ view, className }: { view: OutputRefView; className?: string }) {
  const [expanded, setExpanded] = useState(false);
  const executionId = useMemo(() => runIdFromStorageKey(view.storageKey), [view.storageKey]);
  const { content, isLoading, isTruncated, error } = useToolOutputContent(
    { storageKey: view.storageKey, contentHash: view.contentHash },
    expanded,
  );
  const { download, isDownloading } = useArtifactDownload(executionId);

  const sizeSuffix = view.sizeBytes ? ` (${formatBytes(view.sizeBytes)})` : "";

  return (
    <div className={cn("stg:flex stg:flex-col stg:gap-1", className)}>
      {!expanded ? (
        <>
          {view.preview && (
            <CollapsiblePre content={view.preview} className="stg:text-foreground" toggleClassName="stg:mt-0" />
          )}
          <button
            type="button"
            onClick={() => setExpanded(true)}
            // eslint-disable-next-line stigmer/no-handrolled-button -- the session viewer's own output controls, which passed as built; their redraw is #3251
            className="stg:inline-block stg:self-start stg:text-xs stg:font-medium stg:text-primary stg:underline-offset-2 stg:hover:underline stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring"
          >
            View full output{sizeSuffix}
          </button>
        </>
      ) : isLoading ? (
        <p className="stg:text-xs stg:text-muted-foreground">Loading full output…</p>
      ) : error ? (
        <p className="stg:text-xs stg:text-destructive">Couldn&apos;t load full output. Try again.</p>
      ) : content !== null ? (
        <div className="stg:flex stg:flex-col stg:gap-1">
          <CollapsiblePre content={content} className="stg:text-foreground" toggleClassName="stg:mt-0" />
          {isTruncated && (
            <button
              type="button"
              onClick={() => download(view.storageKey)}
              disabled={isDownloading}
              // eslint-disable-next-line stigmer/no-handrolled-button -- the session viewer's own output controls, which passed as built; their redraw is #3251
              className="stg:inline-block stg:self-start stg:text-xs stg:font-medium stg:text-primary stg:underline-offset-2 stg:hover:underline stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring stg:disabled:opacity-50"
            >
              {isDownloading ? "Preparing download…" : `Output truncated — download full file${sizeSuffix}`}
            </button>
          )}
        </div>
      ) : null}
    </div>
  );
}

function ErrorResultView({ message, className }: { message: string; className?: string }) {
  return (
    <div className={cn("stg:flex stg:flex-col stg:gap-1", className)}>
      <span className="stg:self-start stg:font-medium stg:text-destructive">Error</span>
      <CodeBlock
        wrap
        className="stg:rounded-md stg:border stg:border-destructive/20 stg:bg-destructive-subtle stg:p-2 stg:text-destructive"
      >
        {message}
      </CodeBlock>
    </div>
  );
}
