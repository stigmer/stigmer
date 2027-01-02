"use client";

// Two versions of a package compared: the files that changed as a tree beside
// the one open, its diff drawn by its kind (one column or side by side, a CSV
// by rows, Markdown rendered), and counts the host's bar reads. It knows
// nothing of skills: a host hands it the two versions' file list (each file
// said added, removed, changed or unchanged), a reader for one side of one
// file, the notes that say what each folder is for, and its own bar. It reads
// only the files that differ, all at once while they fit the browser's limit
// and one at a time past it. The open file can be the host's address.

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ArrowLeft, Check, Download, Link, WrapText } from "lucide-react";
import { cn } from "@stigmer/design-tokens";
import { ErrorMessage } from "../../error/ErrorMessage.js";
import { IconButton } from "../../button/IconButton.js";
import { LoadingRegion } from "../LoadingRegion.js";
import { UNSTYLED_LIST } from "../element-resets.js";
import { downloadTextFile } from "../download.js";
import { useCopyFeedback } from "../useCopyFeedback.js";
import { useIsNarrowerThan } from "../useIsNarrowerThan.js";
import { FileTreeNode, type TreeNode, type TreeRowNote } from "../file-tree/index.js";
import { TextContentRenderer } from "../../run/TextContentRenderer.js";
import { getFileExtension, getTextRenderMode } from "../../run/text-content.js";
import { baseName, fileFacts } from "../package-viewer/package-words.js";
import { countFiles, findNode, Kbd, packageTree, treeOrder, type PackageFolder } from "../package-viewer/PackageViewer.js";
import { DiffViewer } from "../../version-history/DiffViewer.js";
import { CsvDiff, csvHeadersMatch, csvRows } from "../../version-history/CsvDiff.js";
import { MarkdownDiff } from "../../version-history/MarkdownDiff.js";
import { lineCounts } from "../../version-history/diff-rows.js";
import { changedFiles, COMPARE_LIMIT_BYTES, type CompareSide, type FileChange, type PackageCompareFile } from "./compare-files.js";
import { readRememberedLayout, rememberLayout, type DiffLayout } from "./remembered-layout.js";


/** What the host's bar says of the comparison. */
export interface CompareSummary {
  /** How many files changed, of how many in either version. */
  readonly changed: number;
  readonly total: number;
  /** Lines added and removed across the changed files; `null` until read, or when they are too large to read at once. */
  readonly counts: { readonly added: number; readonly removed: number } | null;
}

/** Props for {@link PackageCompare}. */
export interface PackageCompareProps {
  /** Names the comparison for assistive technology. */
  readonly label: string;
  /** The bar over the comparison: the versions, the counts, what changed. */
  readonly bar: (summary: CompareSummary) => ReactNode;
  /** Every file in either version with what became of it; `null` until listed. */
  readonly files: readonly PackageCompareFile[] | null;
  readonly isLoading: boolean;
  readonly error: Error | null;
  /** Lists the files again after `error`; a host whose list can't fail passes none. */
  readonly retry?: () => void;
  /** The failure's title: "Couldn't compare chart-of-accounts's versions". */
  readonly failedTitle: string;
  /** Reads one file's text from one version. */
  readonly read: (side: CompareSide, path: string) => Promise<string>;
  /** The first version's name, said over a file that didn't change: "Version 2". */
  readonly fromLabel: string;
  /** Folders and what each is for, in the tree's order. */
  readonly folders?: readonly PackageFolder[];
  /** The file that heads the tree. */
  readonly first?: string;
  /** A file's note or mark in the tree: SKILL.md's purpose, a script's mark. */
  readonly rowNote?: (path: string) => TreeRowNote | undefined;
  /** A note over a file's diff: what it is and when it is read. */
  readonly fileNote?: (path: string, change: FileChange) => ReactNode;
  /** The open file, when the host keeps it (in its address). */
  readonly open?: string;
  /** Called as the open file changes. */
  readonly onOpenChange?: (path: string) => void;
  /** A link to a file of the comparison, for Copy link; no link act without it. */
  readonly linkTo?: (path: string) => string;
  /**
   * Drawn in place of the first diff when the changed files are too large to
   * read at once; their size in bytes. A host that always opens a file (the
   * uploader's comparison) passes none: a file opened is read on its own.
   */
  readonly tooLarge?: (bytes: number) => ReactNode;
  /** How much text is read at once; past it, files are compared one at a time. */
  readonly limitBytes?: number;
  readonly className?: string;
}

type Texts = { readonly before: string; readonly after: string } | { readonly error: Error };

const LETTER: Record<Exclude<FileChange, "unchanged">, { readonly letter: string; readonly words: string; readonly ink: string }> = {
  modified: { letter: "M", words: "changed", ink: "stg:text-diff-hunk-header-fg" },
  added: { letter: "A", words: "added", ink: "stg:text-diff-added-fg" },
  removed: { letter: "D", words: "removed", ink: "stg:text-diff-removed-fg" },
};

function counted(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Whether a file's changes are drawn as a CSV's rows: a CSV whose header stayed the same. */
export function byRows(path: string, texts: { readonly before: string; readonly after: string }): boolean {
  return getTextRenderMode(path, null) === "csv" && csvHeadersMatch(texts.before, texts.after);
}

/** A file's lines (or a CSV's rows) added and removed. */
export function fileCounts(path: string, texts: { readonly before: string; readonly after: string }) {
  if (byRows(path, texts)) {
    const { rows } = csvRows(texts.before, texts.after);
    return { added: rows.filter((row) => row.kind === "added").length, removed: rows.filter((row) => row.kind === "removed").length };
  }
  return lineCounts(texts.before, texts.after);
}

/** A pill switch: one of a few choices, the chosen one raised. */
function Segmented<T extends string>({
  label,
  choices,
  value,
  onChange,
}: {
  readonly label: string;
  readonly choices: readonly (readonly [T, string])[];
  readonly value: T;
  readonly onChange: (value: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="stg:inline-flex stg:rounded-md stg:bg-muted stg:p-0.5">
      {choices.map(([id, words]) => (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={value === id}
          onClick={() => onChange(id)}
          className={cn(
            "stg:flex-1 stg:whitespace-nowrap stg:rounded stg:px-2.5 stg:py-1 stg:text-xs stg:font-medium stg:transition-colors",
            "stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring",
            value === id ? "stg:bg-background stg:text-foreground stg:shadow-sm" : "stg:text-muted-foreground stg:hover:text-foreground",
          )}
        >
          {words}
        </button>
      ))}
    </div>
  );
}

/**
 * Two versions of a package compared, a file at a time, reading only the
 * files that differ.
 */
export function PackageCompare(props: PackageCompareProps) {
  const { files, isLoading, error, retry, failedTitle, label, className } = props;
  if (error !== null) {
    return (
      <section aria-label={label} className={cn("stg:rounded-lg stg:border stg:border-border stg:p-4", className)}>
        <ErrorMessage error={error} title={failedTitle} retry={retry} />
      </section>
    );
  }
  if (files === null || isLoading) {
    return (
      <section aria-label={label} className={cn("stg:rounded-lg stg:border stg:border-border", className)}>
        <LoadingRegion label="Comparing the versions" className="stg:flex stg:flex-col stg:gap-3 stg:p-4">
          <div className="stg:h-4 stg:w-64 stg:animate-pulse stg:rounded stg:bg-muted" />
          {[1, 2, 3, 4, 5].map((n) => (
            <div key={n} className="stg:h-4 stg:w-full stg:animate-pulse stg:rounded stg:bg-muted" />
          ))}
        </LoadingRegion>
      </section>
    );
  }
  return <LoadedCompare {...props} files={files} />;
}

function LoadedCompare({
  label,
  bar,
  files,
  read,
  fromLabel,
  folders = [],
  first,
  rowNote,
  fileNote,
  open,
  onOpenChange,
  linkTo,
  tooLarge,
  limitBytes = COMPARE_LIMIT_BYTES,
  className,
}: PackageCompareProps & { readonly files: readonly PackageCompareFile[] }) {
  const changed = useMemo(() => changedFiles(files), [files]);
  const overLimit = changed.bytes > limitBytes;
  const byPath = useMemo(() => new Map(files.map((file) => [file.path, file])), [files]);

  // What each file's two sides read, kept while the comparison is open.
  const [texts, setTexts] = useState<ReadonlyMap<string, Texts>>(new Map());
  // The files being read, so a file asked for twice is read once.
  const reading = useRef(new Set<string>());
  const load = useCallback(
    (file: PackageCompareFile) => {
      if (reading.current.has(file.path)) return Promise.resolve();
      reading.current.add(file.path);
      const side = (which: CompareSide) =>
        (which === "before" && file.change === "added") || (which === "after" && file.change === "removed")
          ? Promise.resolve("")
          : read(which, file.path);
      const sides =
        file.change === "unchanged"
          ? side("after").then((text) => ({ before: text, after: text }))
          : Promise.all([side("before"), side("after")]).then(([before, after]) => ({ before, after }));
      return sides
        .then(
          (pair) => setTexts((was) => new Map(was).set(file.path, pair)),
          (reason: unknown) =>
            setTexts((was) => new Map(was).set(file.path, { error: reason instanceof Error ? reason : new Error(String(reason)) })),
        )
        .finally(() => reading.current.delete(file.path));
    },
    [read],
  );
  useEffect(() => {
    if (overLimit) return;
    for (const file of changed.files) void load(file);
  }, [changed, overLimit, load]);

  const counts = useMemo(() => {
    const each = new Map<string, { readonly added: number; readonly removed: number }>();
    for (const file of changed.files) {
      const pair = texts.get(file.path);
      if (pair !== undefined && !("error" in pair)) each.set(file.path, fileCounts(file.path, pair));
    }
    return each;
  }, [changed, texts]);
  const summary: CompareSummary = {
    changed: changed.files.length,
    total: files.length,
    counts:
      !overLimit && counts.size === changed.files.length
        ? [...counts.values()].reduce((sum, one) => ({ added: sum.added + one.added, removed: sum.removed + one.removed }), { added: 0, removed: 0 })
        : null,
  };

  // Changed only, unless nothing changed.
  const [filter, setFilter] = useState<"changed" | "all">(changed.files.length > 0 && !overLimit ? "changed" : "all");
  const present = useMemo(() => folders.filter((folder) => files.some((file) => file.path.startsWith(folder.path))), [folders, files]);
  const allTree = useMemo(() => packageTree(files, present, first), [files, present, first]);
  const order = useMemo(() => treeOrder(allTree), [allTree]);
  const defaultPath = order.find((path) => byPath.get(path)?.change !== "unchanged") ?? order[0] ?? "";

  const [own, setOwn] = useState<string | undefined>(undefined);
  const wanted = open ?? own;
  const path = wanted !== undefined && byPath.has(wanted) ? wanted : defaultPath;
  const file = byPath.get(path);
  const picked = wanted !== undefined && byPath.has(wanted);
  const shownFiles = useMemo(
    () => (filter === "all" ? files : files.filter((one) => one.change !== "unchanged" || one.path === path)),
    [filter, files, path],
  );
  const tree = useMemo(() => packageTree(shownFiles, present, first), [shownFiles, present, first]);
  const hidden = files.length - shownFiles.length;

  const [showList, setShowList] = useState(false);
  const go = (next: string) => {
    onOpenChange?.(next);
    if (open === undefined) setOwn(next);
    setShowList(false);
  };

  // A file past the limit is read when it is opened.
  const pair = texts.get(path);
  useEffect(() => {
    const opened = byPath.get(path);
    if (opened === undefined || texts.has(path)) return;
    if (overLimit ? picked : opened.change === "unchanged") void load(opened);
  }, [path, byPath, texts, overLimit, picked, load]);

  const frame = useRef<HTMLElement | null>(null);
  const narrow = useIsNarrowerThan(frame, 768);
  const [layoutChoice, setLayoutChoice] = useState<DiffLayout | "rendered">(readRememberedLayout);
  const [wrap, setWrap] = useState(true);
  const { copy, copied } = useCopyFeedback();
  const kind = getTextRenderMode(path, null);
  const pairNow = texts.get(path);
  // A CSV whose header changed is compared as lines, so the header's change shows.
  const mode = kind === "csv" && pairNow !== undefined && !("error" in pairNow) && !byRows(path, pairNow) ? "text" : kind;
  const isMarkdown = mode === "markdown";
  const layouts: (readonly ["unified" | "split" | "rendered", string])[] =
    file?.change !== "modified" || mode === "csv" || (overLimit && !picked)
      ? []
      : [["unified", "One column"], ...(narrow ? [] : [["split", "Side by side"] as const]), ...(isMarkdown ? [["rendered", "Rendered"] as const] : [])];
  const layout = layouts.some(([id]) => id === layoutChoice) ? layoutChoice : "unified";
  const chooseLayout = (next: "unified" | "split" | "rendered") => {
    setLayoutChoice(next);
    if (next !== "rendered") rememberLayout(next);
  };

  const noteFor = useCallback(
    (node: TreeNode): TreeRowNote | undefined => {
      if (node.children !== undefined) {
        const folder = present.find((one) => one.path === node.path);
        // A folder counts every file it holds in either version, shown or not.
        const whole = findNode(allTree, node.path);
        const mark = <span className="stg:ml-auto stg:text-2xs stg:font-normal stg:text-muted-foreground">{countFiles(whole ?? node)}</span>;
        return folder === undefined ? { mark } : { text: folder.note, mark };
      }
      const change = byPath.get(node.path)?.change;
      const own = rowNote?.(node.path);
      if (change === undefined || change === "unchanged") return own === undefined ? undefined : { text: own.text };
      const { letter, words, ink } = LETTER[change];
      return {
        text: own?.text,
        mark: (
          <span className={cn("stg:ml-auto stg:font-mono stg:text-2xs stg:font-medium", ink)}>
            <span aria-hidden="true">{letter}</span>
            <span className="stg:sr-only">, {words}</span>
          </span>
        ),
      };
    },
    [present, byPath, allTree, rowNote],
  );

  const changedOrder = order.filter((one) => byPath.get(one)?.change !== "unchanged");
  const step = (by: number) => {
    if (changedOrder.length === 0) return;
    const at = changedOrder.indexOf(path);
    const next = at === -1 ? (by > 0 ? 0 : changedOrder.length - 1) : (at + by + changedOrder.length) % changedOrder.length;
    go(changedOrder[next]!);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    if (event.metaKey || event.ctrlKey || event.altKey || target.closest("input, textarea, select") !== null) return;
    if (event.key === "n" || event.key === "p") {
      event.preventDefault();
      step(event.key === "n" ? 1 : -1);
    }
  };

  const texted = pair !== undefined && !("error" in pair) ? pair : undefined;
  const shownText = texted === undefined ? undefined : file?.change === "removed" ? texted.before : texted.after;
  const fileCount = counts.get(path);

  const treePane = (
    <div className={cn("stg:flex stg:min-w-0 stg:flex-col stg:border-border stg:md:border-r", !showList && "stg:hidden stg:md:flex")}>
      <div className="stg:flex stg:px-3 stg:py-2 stg:[&>*]:flex-1">
        <Segmented
          label="Which files"
          choices={[
            ["all", `All ${files.length}`],
            ["changed", `Changed ${changed.files.length}`],
          ]}
          value={filter}
          onChange={setFilter}
        />
      </div>
      <ul role="tree" aria-label="Files" className={cn(UNSTYLED_LIST, "stg:pb-2")}>
        {tree.map((node) => (
          <FileTreeNode key={node.path} node={node} selectedPath={path} onSelect={go} depth={0} noteFor={noteFor} followFocus showIcons />
        ))}
      </ul>
      {filter === "changed" && hidden > 0 && (
        <p className="stg:m-0 stg:mt-auto stg:border-t stg:border-border stg:px-3 stg:py-2 stg:text-2xs stg:text-muted-foreground">
          Changed only. {counted(hidden, "unchanged file", "unchanged files")} hidden.
        </p>
      )}
    </div>
  );

  const crumbs = path.split("/");
  const header = (
    <div className="stg:flex stg:flex-wrap stg:items-center stg:gap-x-3 stg:gap-y-1 stg:border-b stg:border-border stg:px-3 stg:py-1.5">
      <IconButton label="Back to the files" icon={<ArrowLeft className="stg:size-4" />} onClick={() => setShowList(true)} className="stg:md:hidden" />
      <span className="stg:min-w-0 stg:truncate stg:font-mono stg:text-xs">
        {crumbs.map((part, index) => (
          <span key={index} className={index === crumbs.length - 1 ? "stg:font-medium stg:text-foreground" : "stg:text-muted-foreground"}>
            {part}
            {index < crumbs.length - 1 ? " / " : null}
          </span>
        ))}
      </span>
      <span className="stg:text-xs stg:text-muted-foreground">
        {file === undefined ? null : file.change === "modified" ? (
          fileCount === undefined ? null : (
            <>
              <span className="stg:text-diff-added-fg">+{fileCount.added}</span>{" "}
              <span className="stg:text-diff-removed-fg">−{fileCount.removed}</span> {mode === "csv" ? "rows" : "lines"}
            </>
          )
        ) : shownText === undefined ? (
          LETTER_WORD[file.change]
        ) : (
          `${LETTER_WORD[file.change]} · ${fileFacts(path, shownText)}`
        )}
      </span>
      <span className="stg:flex-1" />
      {layouts.length > 0 && <Segmented label="How the changes are drawn" choices={layouts} value={layout} onChange={chooseLayout} />}
      <span className="stg:inline-flex stg:items-center">
        <IconButton label="Wrap lines" size="xs" icon={<WrapText className="stg:size-3.5" />} aria-pressed={wrap} onClick={() => setWrap((was) => !was)} />
        {linkTo !== undefined && (
          <IconButton label={copied ? "Link copied" : "Copy a link to this file's changes"} size="xs" icon={copied ? <Check className="stg:size-3.5" /> : <Link className="stg:size-3.5" />} onClick={() => void copy(linkTo(path))} />
        )}
        <IconButton
          label="Download the file"
          size="xs"
          icon={<Download className="stg:size-3.5" />}
          disabled={shownText === undefined}
          onClick={() => shownText !== undefined && downloadTextFile(shownText, baseName(path), "text/plain")}
        />
      </span>
    </div>
  );

  let body: ReactNode;
  if (overLimit && !picked) {
    body = tooLarge?.(changed.bytes);
  } else if (pair !== undefined && "error" in pair) {
    body = (
      <div className="stg:p-4">
        <ErrorMessage
          error={pair.error}
          title={`Couldn\u2019t read ${path}`}
          retry={() => {
            setTexts((was) => {
              const next = new Map(was);
              next.delete(path);
              return next;
            });
            if (file !== undefined) void load(file);
          }}
        />
      </div>
    );
  } else if (texted === undefined || file === undefined) {
    body = (
      <LoadingRegion label={`Reading ${path}`} className="stg:flex stg:flex-col stg:gap-2 stg:p-4">
        {[1, 2, 3, 4].map((n) => (
          <div key={n} className="stg:h-4 stg:w-full stg:animate-pulse stg:rounded stg:bg-muted" />
        ))}
      </LoadingRegion>
    );
  } else if (file.change === "unchanged") {
    body = (
      <>
        <p className="stg:m-0 stg:flex stg:items-center stg:gap-2 stg:px-4 stg:py-2 stg:text-xs stg:text-muted-foreground">
          <Check className="stg:size-3.5" aria-hidden="true" />
          No change from {fromLabel}. Shown whole below.
        </p>
        <TextContentRenderer content={texted.after} fileName={path} wrap={wrap} hideFrontmatter />
      </>
    );
  } else if (mode === "csv" && file.change === "modified") {
    body = <CsvDiff key={path} before={texted.before} after={texted.after} className="stg:pb-2" />;
  } else if (layout === "rendered") {
    body = <MarkdownDiff key={path} before={texted.before} after={texted.after} className="stg:px-4.5 stg:py-3.5" />;
  } else {
    body = (
      <DiffViewer
        key={path}
        source={texted}
        layout={layout === "split" ? "split" : "unified"}
        language={mode === "markdown" ? "md" : (getFileExtension(path) ?? undefined)}
        wrap={wrap}
        className="stg:rounded-none stg:border-0 stg:py-2"
      />
    );
  }

  const note = file === undefined || texted === undefined ? null : fileNote?.(path, file.change);
  const filePane = (
    <div className={cn("stg:flex stg:min-w-0 stg:flex-col", showList && "stg:hidden stg:md:flex")}>
      {header}
      {note !== null && note !== undefined && (
        <div className="stg:flex stg:items-start stg:gap-2 stg:border-b stg:border-border stg:bg-muted-subtle stg:px-3 stg:py-2 stg:text-xs stg:text-muted-foreground">
          {note}
        </div>
      )}
      <div role="region" aria-label={`${path}, its changes`} tabIndex={0} className="stg:overflow-x-auto stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-inset stg:focus-visible:ring-ring">
        {body}
      </div>
    </div>
  );

  return (
    <section
      ref={frame}
      aria-label={label}
      onKeyDown={onKeyDown}
      className={cn("stg:relative stg:overflow-hidden stg:rounded-lg stg:border stg:border-border", className)}
    >
      <div className="stg:flex stg:flex-wrap stg:items-center stg:gap-2 stg:border-b stg:border-border stg:px-3 stg:py-2">{bar(summary)}</div>
      <div className="stg:grid stg:grid-cols-1 stg:md:grid-cols-[240px_minmax(0,1fr)]">
        {treePane}
        {filePane}
      </div>
      <div className="stg:hidden stg:flex-wrap stg:items-center stg:gap-x-4 stg:gap-y-1 stg:border-t stg:border-border stg:px-3 stg:py-2 stg:text-2xs stg:text-muted-foreground stg:md:flex">
        <span className="stg:inline-flex stg:items-center stg:gap-1">
          <Kbd>↑</Kbd>
          <Kbd>↓</Kbd> files
        </span>
        <span className="stg:inline-flex stg:items-center stg:gap-1">
          <Kbd>N</Kbd>
          <Kbd>P</Kbd> next and previous changed file
        </span>
      </div>
    </section>
  );
}

const LETTER_WORD: Record<FileChange, string> = {
  added: "added",
  removed: "removed",
  modified: "changed",
  unchanged: "unchanged",
};
