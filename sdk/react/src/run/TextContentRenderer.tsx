"use client";

import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import Markdown from "react-markdown";
import { Virtuoso, type VirtuosoHandle } from "react-virtuoso";
import { cn } from "@stigmer/design-tokens";
import {
  MARKDOWN_COMPONENTS,
  REMARK_PLUGINS,
  stripFrontmatter,
  unwrapEnclosingMarkdownFence,
} from "../internal/markdown-components.js";
import { useRevealLine, type RevealTarget } from "../internal/useRevealLine.js";
import { CodeBlock } from "../internal/CodeBlock.js";
import { highlightLines } from "../internal/code-highlight.js";
import {
  getFileExtension,
  getTextRenderMode,
} from "./text-content.js";

/** A run of a file's lines, both ends included, counted from 1. */
export interface TextLineRange {
  readonly from: number;
  readonly to: number;
}

/**
 * Which face of a file a caller shows: `preview` is Markdown rendered or a
 * CSV as its table; `source` is the file as written, its lines numbered.
 */
export type TextContentFace = "preview" | "source";

/** How a numbered view draws its lines. */
interface LineOptions {
  readonly wrap?: boolean;
  readonly picked?: TextLineRange;
  readonly onPickLines?: (range: TextLineRange) => void;
  readonly windowed?: boolean;
  /** Names the lines' box, which scrolls sideways, for the keyboard and assistive technology. */
  readonly label?: string;
}

/** Rows a windowed file draws before its box is measured, so its first screen paints at once. */
const FIRST_ROWS = 30;

/** Height of a windowed file's box: the rest scrolls inside it. */
const WINDOW_HEIGHT = 480;

/** Props for {@link TextContentRenderer}. */
export interface TextContentRendererProps {
  /** The text content to render. */
  readonly content: string;
  /**
   * File name used to determine the rendering strategy
   * (e.g., `"README.md"` → markdown, `"config.yaml"` → YAML).
   */
  readonly fileName: string;
  /**
   * Optional MIME content type from the server. Used as a fallback
   * when the file extension is ambiguous or missing.
   */
  readonly contentType?: string | null;
  /** When `true`, shows a truncation warning below the content. */
  readonly isTruncated?: boolean;
  /**
   * Optional jump-to-line request. When set, the content is rendered
   * **line-faithfully** so the line number maps to the file's real rows —
   * Markdown defaults to its Source view (a line only exists in source) and
   * JSON renders raw rather than pretty-printed (reformatting would shift line
   * numbers) — and the target line is scrolled into view and highlighted. Absent
   * (the default), rendering is unchanged. See {@link RevealTarget}.
   */
  readonly reveal?: RevealTarget;
  /**
   * The face to show, for a caller that draws its own Preview and Source
   * switch (a file viewer's header). Set, the renderer draws Markdown
   * rendered or as source, and a CSV as its table or source, as told, and
   * no tabs of its own. Other kinds have one face and ignore it.
   */
  readonly view?: TextContentFace;
  /** Wraps long lines in numbered views instead of scrolling sideways. */
  readonly wrap?: boolean;
  /** Lines to mark as picked in a numbered view, as a link to them names. */
  readonly picked?: TextLineRange;
  /**
   * Makes a numbered view's line numbers pickable: a click picks that line,
   * a shift-click the run from the line already picked. Called with the run.
   */
  readonly onPickLines?: (range: TextLineRange) => void;
  /**
   * Draws a numbered view a screen at a time, for a long file: only the rows
   * in sight are in the page. Decide it when a file opens and keep it for
   * that file: switching while it is shown would jump the reader's place.
   */
  readonly windowed?: boolean;
  /** Leaves a Markdown file's front matter out of its rendered face (a caller that shows it apart). */
  readonly hideFrontmatter?: boolean;
  /** Additional CSS classes for the root element. */
  readonly className?: string;
}

/**
 * File-type-aware renderer for text content: a File's, or any other text
 * with a file name.
 *
 * Determines the rendering strategy from the file name (via
 * {@link getTextRenderMode}) and dispatches to the appropriate
 * view:
 *
 * - **Markdown** (`.md`, `.mdx`) — rendered HTML via `react-markdown`
 *   with themed {@link MARKDOWN_COMPONENTS}, plus a source/rendered
 *   toggle so developers can inspect the raw markup.
 * - **Code, YAML and JSON** (`.py`, `.ts`, `.yaml`, `.json`, …) — line
 *   numbers and the kit's one highlighter, in greys and weights (the same
 *   highlighting as code in chat); JSON is pretty-printed first.
 * - **CSV** (`.csv`) — a table with row numbers, plus a Table/Source
 *   toggle; a long file shows its first rows and offers the rest.
 * - **Plain text** (all other extensions) — monospace display with
 *   line numbers.
 *
 * All visual properties flow through `--stgm-*` tokens. The component
 * is self-contained and works identically in the Stigmer Console and
 * in a third-party host application.
 *
 * Platform builders who want to render file content outside of
 * {@link FilePreviewModal} can import this component directly:
 *
 * @example
 * ```tsx
 * import { TextContentRenderer, useFileContent } from "@stigmer/react-sdk";
 *
 * function FilePanel({ fileId, fileName }: { fileId: string; fileName: string }) {
 *   const { content } = useFileContent(fileId);
 *   if (!content) return null;
 *   return <TextContentRenderer content={content} fileName={fileName} />;
 * }
 * ```
 *
 * @see {@link getTextRenderMode} — pure utility for mode detection
 * @see {@link FilePreviewModal} — full modal that composes this component
 * @see {@link useFileContent} — headless hook that reads a File's text
 */
export function TextContentRenderer({
  content,
  fileName,
  contentType,
  isTruncated = false,
  reveal,
  view,
  wrap,
  picked,
  onPickLines,
  windowed,
  hideFrontmatter,
  className,
}: TextContentRendererProps) {
  const mode = getTextRenderMode(fileName, contentType);
  const lineOptions: LineOptions = { wrap, picked, onPickLines, windowed, label: `${fileName}, its lines` };
  // A reveal or a picked run names source lines, so JSON stays as written:
  // pretty-printing would shift a line off its real row.
  const asWritten = reveal !== undefined || picked !== undefined || onPickLines !== undefined;

  return (
    <div className={cn(className)}>
      {mode === "markdown" ? (
        <MarkdownView content={content} reveal={reveal} view={view} hideFrontmatter={hideFrontmatter} lines={lineOptions} />
      ) : mode === "json" ? (
        <LineNumberedPre content={asWritten ? content : prettyJson(content)} language="json" reveal={reveal} {...lineOptions} />
      ) : mode === "yaml" ? (
        <LineNumberedPre content={content} language="yaml" reveal={reveal} {...lineOptions} />
      ) : mode === "code" ? (
        <LineNumberedPre content={content} language={getFileExtension(fileName) ?? undefined} reveal={reveal} {...lineOptions} />
      ) : mode === "csv" ? (
        <CsvView content={content} reveal={reveal} view={view} lines={lineOptions} />
      ) : (
        <LineNumberedPre content={content} reveal={reveal} {...lineOptions} />
      )}

      {isTruncated && <TruncationWarning />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Markdown view with source/rendered toggle
// ---------------------------------------------------------------------------

type MarkdownTab = "rendered" | "source";

function MarkdownView({
  content,
  reveal,
  view,
  hideFrontmatter,
  lines,
}: {
  readonly content: string;
  readonly reveal?: RevealTarget;
  readonly view?: TextContentFace;
  readonly hideFrontmatter?: boolean;
  readonly lines: LineOptions;
}) {
  // A reveal targets a source line (the rendered HTML has no line concept), so
  // default to — and, on every new reveal, return to — the Source view. A
  // caller that names the face decides it instead.
  const [ownTab, setTab] = useState<MarkdownTab>(reveal ? "source" : "rendered");
  // Keyed on the reveal nonce: each fresh jump-to-line returns to Source (where
  // the line exists); switching to Rendered afterward sticks until the next hit.
  useEffect(() => {
    if (reveal) setTab("source");
  }, [reveal?.nonce]);
  const tab: MarkdownTab = view === undefined ? ownTab : view === "preview" ? "rendered" : "source";

  // A `.md` whose entire body is one ```markdown fence (e.g. a model-wrapped
  // plan) would render flat. Unwrap for the Rendered view only — Source stays
  // byte-faithful to the stored file.
  const rendered = useMemo(
    () => unwrapEnclosingMarkdownFence(hideFrontmatter ? stripFrontmatter(content) : content),
    [content, hideFrontmatter],
  );

  return (
    <div>
      {/* Rendered and Source as plain text tabs, the open one bright, with
          no rule under them (the file window's drawing, S50). A caller
          that draws its own switch names the face instead. */}
      {view === undefined && <div className="stg:flex stg:items-center stg:px-4 stg:py-1.5">
        <div className="stg:inline-flex stg:gap-3" role="tablist" aria-label="View mode">
          <TabButton
            active={tab === "rendered"}
            onClick={() => setTab("rendered")}
            label="Rendered"
          />
          <TabButton
            active={tab === "source"}
            onClick={() => setTab("source")}
            label="Source"
          />
        </div>
      </div>}

      {tab === "rendered" ? (
        <div className="stg:p-5">
          <Markdown
            remarkPlugins={REMARK_PLUGINS}
            components={MARKDOWN_COMPONENTS}
          >
            {rendered}
          </Markdown>
        </div>
      ) : (
        <LineNumberedPre content={content} reveal={reveal} {...lines} />
      )}
    </div>
  );
}

function TabButton({
  active,
  onClick,
  label,
}: {
  readonly active: boolean;
  readonly onClick: () => void;
  readonly label: string;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(
        "stg:rounded-sm stg:py-1 stg:text-xs stg:transition-colors",
        "stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring",
        active ? "stg:font-medium stg:text-foreground" : "stg:text-muted-foreground stg:hover:text-foreground",
      )}
    >
      {label}
    </button>
  );
}

// ---------------------------------------------------------------------------
// JSON, pretty-printed (left as it is when it doesn't parse)
// ---------------------------------------------------------------------------

function prettyJson(content: string): string {
  try {
    return JSON.stringify(JSON.parse(content), null, 2);
  } catch {
    return content;
  }
}

// ---------------------------------------------------------------------------
// CSV as a table, with a Table/Source toggle
// ---------------------------------------------------------------------------

/** How many rows a table shows before it offers the rest. */
const CSV_FIRST_ROWS = 50;

/**
 * Splits CSV text into rows of cells: commas inside double quotes stay in
 * their cell, a doubled quote is one quote, and a trailing newline adds no
 * row.
 *
 * @internal Exported for its test; not part of the public API.
 */
export function parseCsv(content: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < content.length; i += 1) {
    const ch = content[i];
    if (quoted) {
      if (ch === '"' && content[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        quoted = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && content[i + 1] === "\n") i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

type CsvTab = "table" | "source";

function CsvView({
  content,
  reveal,
  view,
  lines,
}: {
  readonly content: string;
  readonly reveal?: RevealTarget;
  readonly view?: TextContentFace;
  readonly lines: LineOptions;
}) {
  // A reveal targets a source line, so it opens (and returns to) Source.
  const [ownTab, setTab] = useState<CsvTab>(reveal ? "source" : "table");
  useEffect(() => {
    if (reveal) setTab("source");
  }, [reveal?.nonce]);
  const tab: CsvTab = view === undefined ? ownTab : view === "preview" ? "table" : "source";
  const [showAll, setShowAll] = useState(false);
  const rows = useMemo(() => parseCsv(content), [content]);
  const [head = [], ...body] = rows;
  const shown = showAll ? body : body.slice(0, CSV_FIRST_ROWS);

  return (
    <div>
      {view === undefined && (
        <div className="stg:flex stg:items-center stg:px-4 stg:py-1.5">
          <div className="stg:inline-flex stg:gap-3" role="tablist" aria-label="View mode">
            <TabButton active={tab === "table"} onClick={() => setTab("table")} label="Table" />
            <TabButton active={tab === "source"} onClick={() => setTab("source")} label="Source" />
          </div>
        </div>
      )}
      {tab === "table" ? (
        <div className="stg:overflow-x-auto stg:px-4 stg:pb-4">
          <table className="stg:w-full stg:border-collapse stg:text-xs">
            <thead>
              <tr className="stg:border-b stg:border-border">
                <th scope="col" className="stg:w-px stg:py-1.5 stg:pr-3 stg:text-right stg:font-normal stg:text-muted-foreground">
                  <span className="stg:sr-only">Row</span>
                </th>
                {head.map((name, i) => (
                  <th key={i} scope="col" className="stg:py-1.5 stg:pr-4 stg:text-left stg:font-medium stg:text-foreground">
                    {name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((cells, r) => (
                <tr key={r} className="stg:border-b stg:border-border-muted">
                  <td className="stg:py-1 stg:pr-3 stg:text-right stg:font-mono stg:text-muted-foreground">{r + 1}</td>
                  {head.map((_, c) => (
                    <td key={c} className="stg:py-1 stg:pr-4 stg:text-foreground">
                      {cells[c] ?? ""}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {body.length > shown.length && (
            <div className="stg:mt-2 stg:flex stg:items-center stg:gap-3 stg:text-xs stg:text-muted-foreground">
              <span>
                Showing {shown.length} of {body.length} rows
              </span>
              <button
                type="button"
                onClick={() => setShowAll(true)}
                className="stg:rounded-sm stg:font-medium stg:text-foreground stg:underline stg:underline-offset-2 stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring"
              >
                Show all {body.length}
              </button>
            </div>
          )}
        </div>
      ) : (
        <LineNumberedPre content={content} reveal={reveal} />
      )}
    </div>
  );
}

/**
 * Line-numbered monospace view. The single line-faithful primitive behind
 * plain text, code, YAML, JSON, Markdown Source and CSV Source: every row is
 * addressable (`data-line`), so a {@link RevealTarget} can scroll to and
 * highlight a line (via {@link useRevealLine}). With a `language` the kit's
 * highlighter has a grammar for, each line is highlighted; otherwise flat.
 */
function LineNumberedPre({
  content,
  language,
  reveal,
  wrap = false,
  picked,
  onPickLines,
  windowed = false,
  label,
}: {
  readonly content: string;
  readonly language?: string;
  readonly reveal?: RevealTarget;
} & LineOptions) {
  const { containerRef, isRevealed } = useRevealLine(reveal);
  const lines = content.split("\n");
  const highlighted = useMemo(() => (language ? highlightLines(content, language) : null), [content, language]);
  const gutterWidth = String(lines.length).length;
  const isPicked = (n: number) => picked !== undefined && n >= picked.from && n <= picked.to;

  const pick = (choose: (range: TextLineRange) => void, n: number, event: MouseEvent) => {
    if (event.shiftKey && picked !== undefined) choose({ from: Math.min(picked.from, n), to: Math.max(picked.to, n) });
    else choose({ from: n, to: n });
  };

  const row = (i: number) => (
    <span
      key={i}
      data-line={i + 1}
      className={cn(
        // Transparent left border by default so a reveal only recolors the
        // row — never shifts its text (no layout jump).
        "stg:flex stg:border-l-2 stg:border-transparent",
        (isRevealed(i + 1) || isPicked(i + 1)) && "stg:border-primary stg:bg-primary-subtle",
      )}
    >
      {onPickLines !== undefined ? (
        // Picking is for the pointer; the keyboard reaches lines through find.
        <button
          type="button"
          tabIndex={-1}
          aria-label={`Line ${i + 1}`}
          onClick={(event) => pick(onPickLines, i + 1, event)}
          className="stg:sticky stg:left-0 stg:shrink-0 stg:cursor-pointer stg:select-none stg:bg-background stg:pr-4 stg:text-right stg:font-mono stg:text-muted-foreground stg:hover:text-foreground"
          style={{ minWidth: `${gutterWidth + 2}ch` }}
        >
          {i + 1}
        </button>
      ) : (
        <span
          className="stg:sticky stg:left-0 stg:select-none stg:bg-background stg:pr-4 stg:text-right stg:text-muted-foreground"
          style={{ minWidth: `${gutterWidth + 2}ch` }}
          aria-hidden="true"
        >
          {i + 1}
        </span>
      )}
      <span className={cn("stg:flex-1 stg:pl-2", wrap ? "stg:whitespace-pre-wrap stg:break-words" : "stg:whitespace-pre")}>
        {lines[i] ? (highlighted?.[i] ?? lines[i]) : "\n"}
      </span>
    </span>
  );

  if (windowed) return <WindowedLines count={lines.length} row={row} label={label} target={reveal?.line ?? picked?.from} targetKey={reveal?.nonce ?? picked?.from} />;

  return (
    <CodeBlock wrap={wrap} label={label}>
      <code ref={containerRef}>{lines.map((_, i) => row(i))}</code>
    </CodeBlock>
  );
}

/**
 * A long file's rows, drawn a screen at a time in a box of its own height;
 * a reveal or a picked run scrolls its line into the middle.
 */
function WindowedLines({
  count,
  row,
  label,
  target,
  targetKey,
}: {
  readonly count: number;
  readonly label?: string;
  readonly row: (index: number) => ReactNode;
  readonly target?: number;
  readonly targetKey?: number;
}) {
  const handle = useRef<VirtuosoHandle>(null);
  useEffect(() => {
    if (target !== undefined) handle.current?.scrollToIndex({ index: target - 1, align: "center" });
  }, [targetKey]);
  return (
    <div className="stg:font-mono stg:text-xs stg:text-foreground">
      <Virtuoso ref={handle} style={{ height: WINDOW_HEIGHT }} totalCount={count} initialItemCount={Math.min(count, FIRST_ROWS)} itemContent={(index) => row(index)} tabIndex={0} aria-label={label} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Shared
// ---------------------------------------------------------------------------

function TruncationWarning() {
  return (
    <div className="stg:border-t stg:border-border stg:bg-status-degraded-subtle stg:px-4 stg:py-2 stg:text-xs stg:text-status-degraded">
      Content was truncated. Download the full file for complete content.
    </div>
  );
}
