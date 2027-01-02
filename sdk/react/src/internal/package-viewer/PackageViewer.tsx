"use client";

// The package viewer: a package's files as a tree beside the one file open,
// read a file at a time. It knows nothing of skills or plugins: a host hands
// it a lister's files, a reader for one file, the notes that say what each
// folder and file is for, and its own bar. It owns the file header (its facts,
// Preview or Source, wrap, copy, link, download), picking lines and their
// link, go to file, find in this file and search all files, and the keys
// line that names them. The address (which file, which lines) can be the
// host's, so a link to lines opens where it points.

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Link,
  Search,
  WrapText,
  X,
} from "lucide-react";
import { cn } from "@stigmer/design-tokens";
import { TextInput } from "../form/controls.js";
import { ErrorMessage } from "../../error/ErrorMessage.js";
import { IconButton } from "../../button/IconButton.js";
import { Button } from "../../button/Button.js";
import { LoadingRegion } from "../LoadingRegion.js";
import { UNSTYLED_LIST } from "../element-resets.js";
import { downloadTextFile } from "../download.js";
import { useCopyFeedback } from "../useCopyFeedback.js";
import type { RevealTarget } from "../useRevealLine.js";
import {
  buildFileTree,
  FileTreeNode,
  type TreeNode,
  type TreeRowNote,
} from "../file-tree/index.js";
import {
  TextContentRenderer,
  type TextContentFace,
  type TextLineRange,
} from "../../run/TextContentRenderer.js";
import { getTextRenderMode } from "../../run/text-content.js";
import {
  baseName,
  fileFacts,
  findMatches,
  headingsOf,
  lineCount,
  linesWords,
  type MatchRule,
  type PackageFile,
  type TextMatch,
} from "./package-words.js";

/** A folder a package keeps by convention, said even when it is empty. */
export interface PackageFolder {
  /** Its path, with the trailing slash: `references/`. */
  readonly path: string;
  /** What it is for, beside it in the tree while it holds files. */
  readonly note: string;
  /** What it is for while it holds nothing ("none: …"). */
  readonly emptyNote: string;
  /** What an empty one holds and how to fill it, when it is opened. */
  readonly emptyBody: string;
}

/** Which file is open, and which of its lines are picked. */
export interface PackageFileAddress {
  readonly path: string;
  readonly lines?: TextLineRange;
}

/** What a host's bar can ask of the viewer. */
export interface PackageViewerActs {
  /** Opens search all files, when the host gave a way to read them all. */
  readonly openSearch?: () => void;
}

/** Props for {@link PackageViewer}. */
export interface PackageViewerProps {
  /** Names the viewer for assistive technology: "chart-of-accounts's files". */
  readonly label: string;
  /** The bar over the viewer: the package's name, version, facts and acts. */
  readonly bar: (acts: PackageViewerActs) => ReactNode;
  /** The package's files; `null` until listed. */
  readonly files: readonly PackageFile[] | null;
  readonly isLoading: boolean;
  readonly error: Error | null;
  readonly retry: () => void;
  /** The failure's title: "Couldn't read chart-of-accounts's package". */
  readonly failedTitle: string;
  /** A line of comfort under a failure: what still works. */
  readonly failedNote?: string;
  /** Reads one file's text. */
  readonly read: (path: string) => Promise<string>;
  /** Folders said in the tree whether or not they hold files, in this order. */
  readonly folders?: readonly PackageFolder[];
  /** The file that heads the tree and opens first. */
  readonly first?: string;
  /** A file's note in the tree: a script's mark. */
  readonly rowNote?: (path: string) => TreeRowNote | undefined;
  /** A note over a file's body: what it is and when it is read. */
  readonly fileNote?: (path: string, face: TextContentFace) => ReactNode;
  /** Drawn over a file's preview in place of its front matter. */
  readonly front?: (path: string, text: string) => ReactNode;
  /** The open file, when the host keeps it (in its address). */
  readonly open?: PackageFileAddress;
  /** Called as the open file or its picked lines change. */
  readonly onOpenChange?: (address: PackageFileAddress) => void;
  /** A link to a file or its lines, for Copy link; no link act without it. */
  readonly linkTo?: (address: PackageFileAddress) => string;
  /** Reads every file's text at once, for search all files; no search without it. */
  readonly searchAll?: () => Promise<ReadonlyMap<string, string>>;
  readonly className?: string;
}

/** Past this many lines a file is drawn a screen at a time. */
const WINDOWED_LINES = 3000;

type Panel = "goto" | "find" | "search" | null;

type Read = { readonly text: string } | { readonly error: Error };

const KBD =
  "stg:rounded stg:border stg:border-border stg:bg-muted stg:px-1 stg:font-mono stg:text-2xs stg:leading-4 stg:text-foreground";
const MARK = "stg:rounded-sm stg:bg-foreground stg:text-background";

export function Kbd({ children }: { readonly children: ReactNode }) {
  return <kbd className={KBD}>{children}</kbd>;
}

export function isFolderPath(path: string): boolean {
  return path.endsWith("/");
}

/** The tree: the first file, then root files, then folders in the host's order, then the rest. */
export function packageTree(
  files: readonly PackageFile[],
  folders: readonly PackageFolder[],
  first: string | undefined,
): TreeNode[] {
  const nodes = buildFileTree(files);
  for (const folder of folders) {
    if (!nodes.some((node) => node.path === folder.path)) {
      nodes.push({
        name: folder.path.replace(/\/$/, ""),
        path: folder.path,
        children: [],
      });
    }
  }
  const rank = (node: TreeNode) => {
    if (node.path === first) return -1;
    if (node.children === undefined) return 0;
    const at = folders.findIndex((folder) => folder.path === node.path);
    return at === -1 ? folders.length + 1 : at + 1;
  };
  return nodes
    .map((node, index) => ({ node, index }))
    .sort((a, b) => rank(a.node) - rank(b.node) || a.index - b.index)
    .map(({ node }) => node);
}

export function countFiles(node: TreeNode): number {
  return node.children === undefined
    ? 1
    : node.children.reduce((total, child) => total + countFiles(child), 0);
}

export function findNode(
  nodes: readonly TreeNode[],
  path: string,
): TreeNode | undefined {
  for (const node of nodes) {
    if (node.path === path) return node;
    const inner = node.children ? findNode(node.children, path) : undefined;
    if (inner) return inner;
  }
  return undefined;
}

/** Every file's path in the tree's order, top to bottom. */
export function treeOrder(nodes: readonly TreeNode[]): string[] {
  return nodes.flatMap((node) =>
    node.children === undefined ? [node.path] : treeOrder(node.children),
  );
}

function firstFile(nodes: readonly TreeNode[]): string | undefined {
  for (const node of nodes) {
    if (node.children === undefined) return node.path;
    const inner = firstFile(node.children);
    if (inner) return inner;
  }
  return undefined;
}

/** A face switch drawn as the file header's plain text tabs. */
function FaceSwitch({
  labels,
  face,
  onFace,
}: {
  readonly labels: readonly [string, string];
  readonly face: TextContentFace;
  readonly onFace: (face: TextContentFace) => void;
}) {
  return (
    <div
      className="stg:inline-flex stg:gap-3"
      role="tablist"
      aria-label="View mode"
    >
      {(["preview", "source"] as const).map((one, index) => (
        <button
          key={one}
          type="button"
          role="tab"
          aria-selected={face === one}
          onClick={() => onFace(one)}
          className={cn(
            // Both faces at one weight: the open one is told by its ink.
            "stg:rounded-sm stg:py-1 stg:text-xs stg:font-medium stg:transition-colors",
            "stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring",
            face === one
              ? "stg:text-foreground"
              : "stg:text-muted-foreground stg:hover:text-foreground",
          )}
        >
          {labels[index]}
        </button>
      ))}
    </div>
  );
}

/** Marks every match of a pattern in the text drawn under `root`, through the CSS highlight registry where the browser has one. */
function useFindMarks(
  root: HTMLElement | null,
  query: string,
  active: boolean,
  redraw: unknown,
) {
  useEffect(() => {
    const registry = typeof CSS !== "undefined" ? CSS.highlights : undefined;
    if (registry === undefined || typeof Highlight === "undefined") return;
    if (!active || root === null || query === "") {
      registry.delete("stg-find");
      return;
    }
    const needle = query.toLowerCase();
    // Drawn again as the rows change: a windowed file draws a screen at a
    // time, and its body arrives after the find bar opens.
    const draw = () => {
      const ranges: Range[] = [];
      // The line numbers are not the file's text.
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode: (node) =>
          node.parentElement?.closest("[data-gutter]")
            ? NodeFilter.FILTER_REJECT
            : NodeFilter.FILTER_ACCEPT,
      });
      for (
        let node = walker.nextNode();
        node !== null;
        node = walker.nextNode()
      ) {
        const text = (node.textContent ?? "").toLowerCase();
        for (
          let at = text.indexOf(needle);
          at !== -1;
          at = text.indexOf(needle, at + needle.length)
        ) {
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + needle.length);
          ranges.push(range);
        }
      }
      registry.set("stg-find", new Highlight(...ranges));
    };
    draw();
    const rows = new MutationObserver(draw);
    rows.observe(root, { childList: true, subtree: true, characterData: true });
    return () => {
      rows.disconnect();
      registry.delete("stg-find");
    };
  }, [root, query, active, redraw]);
}

/** One line of a match, the match marked. */
function MatchLine({ match }: { readonly match: TextMatch }) {
  return (
    <>
      {match.text.slice(0, match.start)}
      <mark className={MARK}>{match.text.slice(match.start, match.end)}</mark>
      {match.text.slice(match.end)}
    </>
  );
}

/**
 * A package's files: a tree that says what each folder is for beside the one
 * file open, drawn by its kind, with go to file, find, search all files and
 * links to lines. Internal: hosts put their own words on it (see
 * `SkillPackageViewer`).
 */
export function PackageViewer(props: PackageViewerProps) {
  const {
    label,
    bar,
    files,
    isLoading,
    error,
    retry,
    failedTitle,
    failedNote,
    className,
  } = props;
  const frame = (content: ReactNode, keys: ReactNode = null) => (
    <section
      aria-label={label}
      className={cn(
        "stg:overflow-hidden stg:rounded-lg stg:border stg:border-border",
        className,
      )}
    >
      <div className="stg:flex stg:flex-wrap stg:items-center stg:gap-2 stg:border-b stg:border-border stg:px-3 stg:py-2">
        {bar({})}
      </div>
      {content}
      {keys}
    </section>
  );

  if (isLoading || (files === null && error === null)) {
    return frame(
      <LoadingRegion label="Reading the package">
        <div className="stg:grid stg:grid-cols-1 stg:md:grid-cols-[260px_minmax(0,1fr)]">
          <div className="stg:flex stg:flex-col stg:gap-2 stg:border-b stg:border-border stg:p-3 stg:md:border-b-0 stg:md:border-r">
            <div className="stg:h-6 stg:w-3/4 stg:animate-pulse stg:rounded stg:bg-muted" />
            {[1, 2, 3].map((row) => (
              <div
                key={row}
                className="stg:h-4 stg:w-full stg:animate-pulse stg:rounded stg:bg-muted"
              />
            ))}
            <p className="stg:m-0 stg:text-2xs stg:text-muted-foreground">
              Reading the package…
            </p>
          </div>
          <div className="stg:flex stg:flex-col stg:gap-2.5 stg:p-4">
            <div className="stg:h-3 stg:w-2/5 stg:animate-pulse stg:rounded stg:bg-muted" />
            <div className="stg:h-3 stg:w-4/5 stg:animate-pulse stg:rounded stg:bg-muted" />
            <div className="stg:h-3 stg:w-3/5 stg:animate-pulse stg:rounded stg:bg-muted" />
          </div>
        </div>
      </LoadingRegion>,
    );
  }
  if (error !== null || files === null) {
    return frame(
      <div className="stg:p-4">
        <ErrorMessage
          error={error}
          title={failedTitle}
          comfort={
            // The notice sits on its host's raised card, where the failed
            // tint comes out lighter and muted grey falls under AA in dark:
            // the line takes the notice's own ink.
            failedNote !== undefined ? (
              <span className="stg:text-foreground">{failedNote}</span>
            ) : undefined
          }
          retry={retry}
        />
      </div>,
    );
  }
  return <LoadedViewer {...props} files={files} />;
}

function LoadedViewer({
  label,
  bar,
  files,
  read,
  folders = [],
  first,
  rowNote,
  fileNote,
  front,
  open,
  onOpenChange,
  linkTo,
  searchAll,
  className,
}: PackageViewerProps & { readonly files: readonly PackageFile[] }) {
  const tree = useMemo(
    () => packageTree(files, folders, first),
    [files, folders, first],
  );
  const order = useMemo(() => treeOrder(tree), [tree]);
  const defaultPath =
    first !== undefined && files.some((file) => file.path === first)
      ? first
      : (firstFile(tree) ?? folders[0]?.path ?? "");
  const [ownAddress, setOwnAddress] = useState<PackageFileAddress | undefined>(
    undefined,
  );
  const wanted = open ?? ownAddress;
  const wantedNode =
    wanted === undefined ? undefined : findNode(tree, wanted.path);
  // A link to a file this version doesn't hold, or to a folder that holds
  // files (only an empty folder opens as itself), opens the first file.
  const address: PackageFileAddress =
    wanted !== undefined &&
    wantedNode !== undefined &&
    (wantedNode.children === undefined || wantedNode.children.length === 0)
      ? wanted
      : { path: defaultPath };
  const path = address.path;
  const isFolder = isFolderPath(path);

  const go = useCallback(
    (next: PackageFileAddress) => {
      onOpenChange?.(next);
      if (open === undefined) setOwnAddress(next);
    },
    [onOpenChange, open],
  );

  // What each file read answered, kept while the viewer is open.
  const [reads, setReads] = useState<ReadonlyMap<string, Read>>(new Map());
  const [attempt, setAttempt] = useState(0);
  const current = isFolder ? undefined : reads.get(path);
  useEffect(() => {
    if (isFolder || reads.get(path) !== undefined) return;
    let live = true;
    read(path).then(
      (text) => live && setReads((was) => new Map(was).set(path, { text })),
      (reason: unknown) =>
        live &&
        setReads((was) =>
          new Map(was).set(path, {
            error: reason instanceof Error ? reason : new Error(String(reason)),
          }),
        ),
    );
    return () => {
      live = false;
    };
  }, [path, isFolder, read, reads, attempt]);
  const text =
    current !== undefined && "text" in current ? current.text : undefined;

  const mode = getTextRenderMode(path, null);
  const hasFaces = mode === "markdown" || mode === "csv";
  const [faceFor, setFaceFor] = useState<{
    readonly path: string;
    readonly face: TextContentFace;
  } | null>(null);
  const face: TextContentFace =
    faceFor?.path === path
      ? faceFor.face
      : !hasFaces || address.lines !== undefined
        ? "source"
        : "preview";
  const setFace = (next: TextContentFace) => setFaceFor({ path, face: next });

  const [wrap, setWrap] = useState(false);
  const [panel, setPanel] = useState<Panel>(null);
  const [showList, setShowList] = useState(false);
  // A reveal belongs to the file it was made in: when the host moves the
  // address to another file, the old line is not marked in the new one.
  const [revealed, setReveal] = useState<
    (RevealTarget & { readonly path: string }) | undefined
  >(undefined);
  const reveal = revealed?.path === path ? revealed : undefined;
  const nonce = useRef(0);
  const revealLine = (line: number, at: string = path) => {
    nonce.current += 1;
    setReveal({ path: at, line, nonce: nonce.current });
  };
  const { copy, copied } = useCopyFeedback();
  // Which copy the feedback belongs to, so only the pressed control says
  // so; `copied` alone clears it after the hook's window.
  const [lastCopy, setLastCopy] = useState<"file" | "link" | "lines" | null>(
    null,
  );
  const shown = copied ? lastCopy : null;
  const copyAs = (what: "file" | "link" | "lines", value: string) => {
    setLastCopy(what);
    void copy(value);
  };

  const openFile = (next: string, line?: number) => {
    go({ path: next });
    setShowList(false);
    setPanel(null);
    if (line !== undefined) {
      setFaceFor({ path: next, face: "source" });
      revealLine(line, next);
    } else {
      setReveal(undefined);
    }
  };

  // A link to lines (the host's address, a same-page link) scrolls to them;
  // a run picked here by hand is already in view, so it doesn't move.
  const pickedHere = useRef<string | undefined>(undefined);
  const linesFrom = address.lines?.from;
  const linesKey =
    address.lines === undefined
      ? undefined
      : `${path}#${address.lines.from}-${address.lines.to}`;
  useEffect(() => {
    if (linesFrom === undefined || linesKey === pickedHere.current) return;
    revealLine(linesFrom);
  }, [linesKey]);

  // Find in this file.
  const [findQuery, setFindQuery] = useState("");
  const [findAt, setFindAt] = useState(0);
  const findHits = useMemo(
    () =>
      text !== undefined && panel === "find"
        ? findMatches(text, findQuery)
        : [],
    [text, findQuery, panel],
  );
  // Offered only while a file's text is shown: its key button is disabled and ⌘F checks first.
  const openFind = () => {
    if (hasFaces) setFace("source");
    setPanel("find");
  };
  const stepFind = (by: number) => {
    if (findHits.length === 0) return;
    const next = (findAt + by + findHits.length) % findHits.length;
    setFindAt(next);
    revealLine(findHits[next]!.line);
  };
  const [body, setBody] = useState<HTMLDivElement | null>(null);
  useFindMarks(
    body,
    findQuery,
    panel === "find",
    `${path}:${face}:${wrap}:${text?.length ?? 0}`,
  );

  const openSearch =
    searchAll !== undefined ? () => setPanel("search") : undefined;

  const copyLink = (lines?: TextLineRange) => {
    if (linkTo !== undefined)
      copyAs("link", linkTo(lines === undefined ? { path } : { path, lines }));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const command = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();
    const typing =
      event.target instanceof HTMLInputElement ||
      event.target instanceof HTMLTextAreaElement;
    if (command && key === "p" && !event.shiftKey) {
      event.preventDefault();
      setPanel("goto");
    } else if (command && key === "f" && event.shiftKey) {
      if (openSearch === undefined) return;
      event.preventDefault();
      openSearch();
    } else if (command && key === "f") {
      if (text === undefined) return;
      event.preventDefault();
      openFind();
    } else if (
      !command &&
      !typing &&
      key === "l" &&
      address.lines !== undefined
    ) {
      event.preventDefault();
      copyLink(address.lines);
    } else if (event.key === "Escape" && panel !== null) {
      event.preventDefault();
      setPanel(null);
    }
  };

  const noteFor = useCallback(
    (node: TreeNode): TreeRowNote | undefined => {
      if (node.children !== undefined) {
        const folder = folders.find((one) => one.path === node.path);
        const count = countFiles(node);
        const mark = (
          <span className="stg:ml-auto stg:text-2xs stg:font-normal stg:text-muted-foreground">
            {count}
          </span>
        );
        if (folder === undefined) return count > 0 ? { mark } : undefined;
        return count > 0
          ? { text: folder.note, mark }
          : { text: folder.emptyNote };
      }
      return rowNote?.(node.path);
    },
    [folders, rowNote],
  );

  const crumbs = path.replace(/\/$/, "").split("/");
  const openedFolder = isFolder
    ? folders.find((folder) => folder.path === path)
    : undefined;
  const windowed = text !== undefined && lineCount(text) > WINDOWED_LINES;
  const canPick = text !== undefined && (face === "source" || !hasFaces);
  const note = isFolder || text === undefined ? null : fileNote?.(path, face);

  const treePane = (
    <div
      className={cn(
        "stg:flex stg:min-w-0 stg:flex-col stg:border-border stg:md:border-r",
        !showList && "stg:hidden stg:md:flex",
      )}
    >
      <div className="stg:p-2">
        <button
          type="button"
          onClick={() => setPanel("goto")}
          className="stg:flex stg:w-full stg:items-center stg:gap-2 stg:rounded-md stg:border stg:border-border stg:px-2 stg:py-1 stg:text-left stg:text-xs stg:text-muted-foreground stg:hover:bg-muted stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring"
        >
          <Search className="stg:size-3.5" aria-hidden="true" />
          <span className="stg:flex-1">Go to file</span>
          <Kbd>⌘P</Kbd>
        </button>
      </div>
      <ul
        role="tree"
        aria-label="Files"
        className={cn(UNSTYLED_LIST, "stg:pb-2")}
      >
        {tree.map((node) => (
          <FileTreeNode
            key={node.path}
            node={node}
            selectedPath={path}
            onSelect={(next) => openFile(next)}
            depth={0}
            noteFor={noteFor}
            followFocus
            showIcons
          />
        ))}
      </ul>
    </div>
  );

  const header = (
    <div className="stg:flex stg:flex-wrap stg:items-center stg:gap-x-3 stg:gap-y-1 stg:border-b stg:border-border stg:px-3 stg:py-1.5">
      <IconButton
        label="Back to the files"
        icon={<ArrowLeft className="stg:size-4" />}
        onClick={() => setShowList(true)}
        className="stg:md:hidden"
      />
      <span className="stg:min-w-0 stg:truncate stg:font-mono stg:text-xs">
        {crumbs.map((part, index) => (
          <span
            key={index}
            className={
              index === crumbs.length - 1
                ? "stg:font-medium stg:text-foreground"
                : "stg:text-muted-foreground"
            }
          >
            {part}
            {index < crumbs.length - 1 || isFolder ? (
              <span className="stg:text-muted-foreground">/</span>
            ) : null}
          </span>
        ))}
      </span>
      <span className="stg:text-xs stg:text-muted-foreground">
        {isFolder
          ? "empty folder"
          : text !== undefined
            ? fileFacts(path, text)
            : ""}
      </span>
      <span className="stg:flex-1" />
      {hasFaces && text !== undefined && (
        <FaceSwitch
          labels={mode === "csv" ? ["Table", "Source"] : ["Preview", "Source"]}
          face={face}
          onFace={setFace}
        />
      )}
      {!isFolder && (
        <span className="stg:inline-flex stg:items-center">
          <span role="status" className="stg:sr-only">
            {shown === "link" ? "Link copied" : shown !== null ? "Copied" : ""}
          </span>
          <IconButton
            label="Wrap lines"
            size="xs"
            icon={<WrapText className="stg:size-3.5" />}
            aria-pressed={wrap}
            onClick={() => setWrap((was) => !was)}
            disabled={text === undefined}
          />
          <IconButton
            label={shown === "file" ? "Copied" : "Copy the file"}
            size="xs"
            icon={
              shown === "file" ? (
                <Check className="stg:size-3.5" />
              ) : (
                <Copy className="stg:size-3.5" />
              )
            }
            onClick={() => text !== undefined && copyAs("file", text)}
            disabled={text === undefined}
          />
          {linkTo !== undefined && (
            <IconButton
              label={
                shown === "link" ? "Link copied" : "Copy a link to this file"
              }
              size="xs"
              icon={
                shown === "link" ? (
                  <Check className="stg:size-3.5" />
                ) : (
                  <Link className="stg:size-3.5" />
                )
              }
              onClick={() => copyLink()}
            />
          )}
          <IconButton
            label="Download the file"
            size="xs"
            icon={<Download className="stg:size-3.5" />}
            onClick={() =>
              text !== undefined &&
              downloadTextFile(text, baseName(path), "text/plain")
            }
            disabled={text === undefined}
          />
        </span>
      )}
    </div>
  );

  let content: ReactNode;
  if (isFolder) {
    content = (
      <div className="stg:flex stg:flex-col stg:gap-1 stg:p-6 stg:text-sm">
        <span className="stg:font-medium stg:text-foreground">
          {path} holds nothing in this version
        </span>
        {openedFolder !== undefined && (
          <span className="stg:text-muted-foreground">
            {openedFolder.emptyBody}
          </span>
        )}
      </div>
    );
  } else if (current !== undefined && "error" in current) {
    content = (
      <div className="stg:p-4">
        <ErrorMessage
          error={current.error}
          title={`Couldn\u2019t read ${path}`}
          retry={() => {
            setReads((was) => {
              const next = new Map(was);
              next.delete(path);
              return next;
            });
            setAttempt((n) => n + 1);
          }}
        />
      </div>
    );
  } else if (text === undefined) {
    content = (
      <LoadingRegion label={`Reading ${path}`}>
        <div className="stg:flex stg:flex-col stg:gap-2.5 stg:p-4">
          <div className="stg:h-3 stg:w-3/5 stg:animate-pulse stg:rounded stg:bg-muted" />
          <div className="stg:h-3 stg:w-4/5 stg:animate-pulse stg:rounded stg:bg-muted" />
        </div>
      </LoadingRegion>
    );
  } else {
    content = (
      <>
        {face === "preview" && front?.(path, text)}
        <TextContentRenderer
          content={text}
          fileName={path}
          view={hasFaces ? face : undefined}
          wrap={wrap}
          picked={address.lines}
          onPickLines={
            canPick
              ? (lines) => {
                  pickedHere.current = `${path}#${lines.from}-${lines.to}`;
                  go({ path, lines });
                }
              : undefined
          }
          windowed={windowed}
          hideFrontmatter
          dense
          reveal={reveal}
        />
      </>
    );
  }

  const picked = address.lines;
  const filePane = (
    <div
      className={cn(
        "stg:relative stg:flex stg:min-w-0 stg:flex-col",
        showList && "stg:hidden stg:md:flex",
      )}
    >
      {panel === "search" && searchAll !== undefined ? (
        <SearchAll
          searchAll={searchAll}
          order={order}
          onOpen={openFile}
          onClose={() => setPanel(null)}
        />
      ) : (
        <>
          {header}
          {note !== null && note !== undefined && (
            <div className="stg:flex stg:items-start stg:gap-2 stg:border-b stg:border-border stg:bg-muted-subtle stg:px-3 stg:py-2 stg:text-xs stg:text-muted-foreground">
              {note}
            </div>
          )}
          {/* The body, and the find bar and picked lines' bar floating over its top corner. */}
          <div className="stg:relative stg:min-w-0">
            <div
              ref={setBody}
              role="region"
              aria-label={path}
              tabIndex={0}
              className={cn(
                // A phone scrolls the page, not a box inside it.
                "stg:overflow-x-auto stg:md:max-h-[560px] stg:md:overflow-auto",
                "stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-inset stg:focus-visible:ring-ring",
                // Numbered lines sit off the box's edges; a preview pads itself.
                text !== undefined &&
                  (face === "source" || !hasFaces) &&
                  "stg:px-3 stg:py-2",
              )}
            >
              {content}
            </div>
            {panel === "find" && text !== undefined && (
              <FloatingCorner>
                <div
                  role="search"
                  className="stg:flex stg:flex-wrap stg:items-center stg:gap-1 stg:rounded-md stg:border stg:border-border stg:bg-background stg:py-1 stg:pl-2.5 stg:pr-1 stg:shadow-md"
                >
                  <Search
                    className="stg:size-3.5 stg:text-muted-foreground"
                    aria-hidden="true"
                  />
                  <TextInput
                    appearance="bare"
                    autoFocus
                    aria-label="Find in this file"
                    value={findQuery}
                    onChange={(event) => {
                      setFindQuery(event.target.value);
                      setFindAt(0);
                      const first =
                        text !== undefined
                          ? findMatches(text, event.target.value)[0]
                          : undefined;
                      if (first !== undefined) revealLine(first.line);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        stepFind(event.shiftKey ? -1 : 1);
                      }
                    }}
                    className="stg:w-40 stg:bg-transparent stg:text-base stg:outline-none stg:md:text-xs"
                  />
                  <span
                    className="stg:whitespace-nowrap stg:text-2xs stg:text-muted-foreground"
                    aria-live="polite"
                  >
                    {findQuery === ""
                      ? ""
                      : findHits.length === 0
                        ? "No matches"
                        : `${findAt + 1} of ${findHits.length}`}
                  </span>
                  <IconButton
                    label="Previous match"
                    icon={<ChevronUp className="stg:size-4" />}
                    size="xs"
                    onClick={() => stepFind(-1)}
                    disabled={findHits.length === 0}
                  />
                  <IconButton
                    label="Next match"
                    icon={<ChevronDown className="stg:size-4" />}
                    size="xs"
                    onClick={() => stepFind(1)}
                    disabled={findHits.length === 0}
                  />
                  <IconButton
                    label="Close find"
                    icon={<X className="stg:size-4" />}
                    size="xs"
                    onClick={() => setPanel(null)}
                  />
                </div>
              </FloatingCorner>
            )}
            {picked !== undefined && canPick && panel !== "find" && (
              <FloatingCorner>
                <div className="stg:flex stg:flex-wrap stg:items-center stg:gap-2 stg:rounded-md stg:border stg:border-border stg:bg-background stg:py-2 stg:pl-3 stg:pr-2 stg:shadow-md">
                  <span className="stg:text-xs">
                    <span className="stg:font-medium">
                      {linesWords(picked.from, picked.to)}
                    </span>{" "}
                    picked
                  </span>
                  {linkTo !== undefined && (
                    <Button
                      size="xs"
                      variant="outline"
                      icon={
                        shown === "link" ? (
                          <Check className="stg:size-3.5" />
                        ) : (
                          <Link className="stg:size-3.5" />
                        )
                      }
                      onClick={() => copyLink(picked)}
                    >
                      {shown === "link" ? "Link copied" : "Copy link"}
                    </Button>
                  )}
                  <Button
                    size="xs"
                    variant="ghost"
                    icon={
                      shown === "lines" ? (
                        <Check className="stg:size-3.5" />
                      ) : (
                        <Copy className="stg:size-3.5" />
                      )
                    }
                    onClick={() =>
                      text !== undefined &&
                      copyAs(
                        "lines",
                        text
                          .split("\n")
                          .slice(picked.from - 1, picked.to)
                          .join("\n"),
                      )
                    }
                  >
                    {shown === "lines" ? "Copied" : "Copy lines"}
                  </Button>
                  <IconButton
                    label="Clear the picked lines"
                    icon={<X className="stg:size-4" />}
                    size="xs"
                    onClick={() => go({ path })}
                  />
                </div>
              </FloatingCorner>
            )}
          </div>
        </>
      )}
    </div>
  );

  const keys = (
    <div className="stg:hidden stg:flex-wrap stg:items-center stg:gap-x-4 stg:gap-y-1 stg:border-t stg:border-border stg:px-3 stg:py-2 stg:text-2xs stg:text-muted-foreground stg:md:flex">
      <span className="stg:inline-flex stg:items-center stg:gap-1">
        <Kbd>↑</Kbd>
        <Kbd>↓</Kbd> files
      </span>
      <KeyButton
        keys="⌘P"
        words="go to file"
        onClick={() => setPanel("goto")}
      />
      <KeyButton
        keys="⌘F"
        words="find in this file"
        onClick={openFind}
        disabled={text === undefined}
      />
      {openSearch !== undefined && (
        <KeyButton keys="⇧⌘F" words="search all files" onClick={openSearch} />
      )}
      <span className="stg:inline-flex stg:items-center stg:gap-1">
        <Kbd>L</Kbd> link to the lines picked
      </span>
    </div>
  );

  return (
    <section
      aria-label={label}
      onKeyDown={onKeyDown}
      className={cn(
        "stg:relative stg:overflow-hidden stg:rounded-lg stg:border stg:border-border",
        className,
      )}
    >
      <div className="stg:flex stg:flex-wrap stg:items-center stg:gap-2 stg:border-b stg:border-border stg:px-3 stg:py-2">
        {bar({ openSearch })}
      </div>
      <div className="stg:grid stg:grid-cols-1 stg:md:grid-cols-[240px_minmax(0,1fr)]">
        {treePane}
        {filePane}
      </div>
      {keys}
      {panel === "goto" && (
        <GoToFile
          files={files}
          reads={reads}
          onOpen={(next, line) => openFile(next, line)}
          onClose={() => setPanel(null)}
        />
      )}
    </section>
  );
}

export function KeyButton({
  keys,
  words,
  onClick,
  disabled,
}: {
  readonly keys: string;
  readonly words: string;
  readonly onClick: () => void;
  readonly disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="stg:inline-flex stg:items-center stg:gap-1 stg:rounded-sm stg:hover:text-foreground stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring stg:disabled:opacity-50"
    >
      <Kbd>{keys}</Kbd> {words}
    </button>
  );
}

interface GoToItem {
  readonly path: string;
  readonly hint: string;
  readonly line?: number;
}

/** Go to file: files whose path holds what is typed, then headings inside the files already read. */
function GoToFile({
  files,
  reads,
  onOpen,
  onClose,
}: {
  readonly files: readonly PackageFile[];
  readonly reads: ReadonlyMap<string, Read>;
  readonly onOpen: (path: string, line?: number) => void;
  readonly onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const items = useMemo<GoToItem[]>(() => {
    const needle = query.toLowerCase();
    const byPath = files
      .filter((file) => file.path.toLowerCase().includes(needle))
      .map((file) => {
        const read = reads.get(file.path);
        return {
          path: file.path,
          hint:
            read !== undefined && "text" in read
              ? fileFacts(file.path, read.text)
              : fileKindSize(file),
        };
      });
    const headings: GoToItem[] = [];
    if (needle !== "") {
      for (const [path, read] of reads) {
        if (!("text" in read) || getTextRenderMode(path, null) !== "markdown")
          continue;
        for (const heading of headingsOf(read.text)) {
          if (heading.text.toLowerCase().includes(needle))
            headings.push({ path, hint: heading.text, line: heading.line });
        }
      }
    }
    return [...byPath, ...headings];
  }, [files, reads, query]);
  const choose = (item: GoToItem | undefined) => {
    if (item !== undefined) onOpen(item.path, item.line);
  };

  return (
    // Floats over the viewer from a holder that takes no room, as a popup does.
    <div className="stg:absolute stg:left-1/2 stg:top-14 stg:z-20 stg:size-0">
      <div
        role="group"
        aria-label="Go to a file or a heading"
        className="stg:absolute stg:left-0 stg:top-0 stg:w-[min(480px,calc(100vw-48px))] stg:-translate-x-1/2 stg:overflow-hidden stg:rounded-lg stg:border stg:border-border stg:bg-background stg:shadow-lg"
      >
        <div className="stg:flex stg:items-center stg:gap-2 stg:border-b stg:border-border stg:px-3 stg:py-2">
          <Search
            className="stg:size-4 stg:text-muted-foreground"
            aria-hidden="true"
          />
          <TextInput
            appearance="bare"
            autoFocus
            aria-label="Go to file"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                setActive((at) => Math.min(at + 1, items.length - 1));
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                setActive((at) => Math.max(at - 1, 0));
              } else if (event.key === "Enter") {
                event.preventDefault();
                choose(items[active]);
              } else if (event.key === "Escape") {
                event.preventDefault();
                onClose();
              }
            }}
            className="stg:flex-1 stg:bg-transparent stg:text-base stg:outline-none stg:md:text-sm"
          />
          <Kbd>esc</Kbd>
        </div>
        <ul
          className={cn(
            UNSTYLED_LIST,
            "stg:max-h-72 stg:overflow-auto stg:py-1",
          )}
        >
          {items.length === 0 && (
            <li className="stg:px-3 stg:py-2 stg:text-xs stg:text-muted-foreground">
              No file or heading holds “{query}”.
            </li>
          )}
          {items.map((item, index) => (
            <li key={`${item.path}:${item.line ?? 0}`}>
              <button
                type="button"
                onClick={() => choose(item)}
                onMouseEnter={() => setActive(index)}
                aria-current={index === active ? "true" : undefined}
                className={cn(
                  "stg:flex stg:w-full stg:items-baseline stg:justify-between stg:gap-3 stg:px-3 stg:py-1.5 stg:text-left",
                  index === active ? "stg:bg-muted" : "stg:hover:bg-muted",
                )}
              >
                <span className="stg:min-w-0 stg:truncate stg:font-mono stg:text-xs stg:text-foreground">
                  {item.path}
                </span>
                <span className="stg:shrink-0 stg:text-2xs stg:text-muted-foreground">
                  {item.hint}
                </span>
              </button>
            </li>
          ))}
        </ul>
        <p className="stg:m-0 stg:border-t stg:border-border stg:px-3 stg:py-1.5 stg:text-2xs stg:text-muted-foreground">
          Files first, then headings inside them · ↵ open
        </p>
      </div>
    </div>
  );
}

/**
 * A popup's place over the file body's top right corner: a holder as wide as
 * the body and no height, so what it holds floats over the lines rather than
 * pushing them, and wraps within the body rather than spilling past it.
 */
function FloatingCorner({ children }: { readonly children: ReactNode }) {
  return (
    <div className="stg:absolute stg:inset-x-4 stg:top-2 stg:z-10 stg:h-0">
      <div className="stg:absolute stg:right-0 stg:top-0 stg:w-max stg:max-w-full">
        {children}
      </div>
    </div>
  );
}

function fileKindSize(file: PackageFile): string {
  return fileFacts(file.path, "").replace(/^0 (lines|rows) · /, "");
}

/** Search all files: every file's text read once, each match with its line. */
function SearchAll({
  searchAll,
  order,
  onOpen,
  onClose,
}: {
  readonly searchAll: () => Promise<ReadonlyMap<string, string>>;
  /** The files' paths in the tree's order: the matches are listed in it. */
  readonly order: readonly string[];
  readonly onOpen: (path: string, line: number) => void;
  readonly onClose: () => void;
}) {
  const [texts, setTexts] = useState<ReadonlyMap<string, string> | null>(null);
  const [failed, setFailed] = useState<Error | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");
  const [rule, setRule] = useState<MatchRule>({});
  useEffect(() => {
    let live = true;
    setFailed(null);
    searchAll().then(
      (all) => live && setTexts(all),
      (reason: unknown) =>
        live &&
        setFailed(reason instanceof Error ? reason : new Error(String(reason))),
    );
    return () => {
      live = false;
    };
  }, [searchAll, attempt]);

  const groups = useMemo(() => {
    if (texts === null || query === "") return [];
    // In the tree's order; a path the tree doesn't hold goes last.
    const rank = (path: string) => {
      const at = order.indexOf(path);
      return at === -1 ? order.length : at;
    };
    return [...texts.entries()]
      .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
      .map(([path, text]) => ({
        path,
        matches: findMatches(text, query, rule),
      }))
      .filter((group) => group.matches.length > 0);
  }, [texts, query, rule, order]);
  const total = groups.reduce((sum, group) => sum + group.matches.length, 0);

  return (
    <div role="search" className="stg:flex stg:min-w-0 stg:flex-col">
      <div className="stg:flex stg:flex-wrap stg:items-center stg:gap-2 stg:border-b stg:border-border stg:px-3 stg:py-1.5">
        <Search
          className="stg:size-4 stg:text-muted-foreground"
          aria-hidden="true"
        />
        <TextInput
          appearance="bare"
          autoFocus
          aria-label="Search all files"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              onClose();
            }
          }}
          className="stg:min-w-24 stg:flex-1 stg:bg-transparent stg:text-base stg:outline-none stg:md:text-sm"
        />
        <span
          className="stg:text-2xs stg:text-muted-foreground"
          aria-live="polite"
        >
          {texts === null || query === ""
            ? ""
            : total === 0
              ? "No matches"
              : `${total} ${total === 1 ? "match" : "matches"} in ${groups.length} ${groups.length === 1 ? "file" : "files"}`}
        </span>
        <span className="stg:ml-auto stg:inline-flex stg:items-center stg:gap-1">
          <button
            type="button"
            aria-pressed={rule.matchCase === true}
            onClick={() =>
              setRule((was) => ({ ...was, matchCase: !was.matchCase }))
            }
            className={cn(
              "stg:rounded-sm stg:px-1.5 stg:py-0.5 stg:text-2xs",
              rule.matchCase
                ? "stg:bg-muted stg:font-medium stg:text-foreground"
                : "stg:text-muted-foreground",
            )}
            aria-label="Match case"
          >
            Aa
          </button>
          <button
            type="button"
            aria-pressed={rule.wholeWord === true}
            onClick={() =>
              setRule((was) => ({ ...was, wholeWord: !was.wholeWord }))
            }
            className={cn(
              "stg:rounded-sm stg:px-1.5 stg:py-0.5 stg:text-2xs",
              rule.wholeWord
                ? "stg:bg-muted stg:font-medium stg:text-foreground"
                : "stg:text-muted-foreground",
            )}
          >
            Whole word
          </button>
          <IconButton
            label="Close search"
            icon={<X className="stg:size-4" />}
            size="xs"
            onClick={onClose}
          />
        </span>
      </div>
      <div className="stg:max-h-[560px] stg:overflow-auto stg:px-3 stg:py-2">
        {failed !== null ? (
          <ErrorMessage
            error={failed}
            title="Couldn’t read every file to search them"
            retry={() => setAttempt((n) => n + 1)}
          />
        ) : texts === null ? (
          <LoadingRegion label="Reading every file">
            <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">
              Reading every file…
            </p>
          </LoadingRegion>
        ) : (
          groups.map((group) => (
            <div key={group.path} className="stg:mb-3">
              <p className="stg:m-0 stg:mb-1 stg:font-mono stg:text-xs stg:font-medium stg:text-foreground">
                {group.path}
              </p>
              <ul className={UNSTYLED_LIST}>
                {group.matches.map((match, index) => (
                  <li key={index}>
                    <button
                      type="button"
                      onClick={() => onOpen(group.path, match.line)}
                      className="stg:flex stg:w-full stg:gap-3 stg:rounded-sm stg:px-1 stg:py-0.5 stg:text-left stg:hover:bg-muted stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring"
                    >
                      <span className="stg:w-8 stg:shrink-0 stg:text-right stg:font-mono stg:text-2xs stg:text-muted-foreground">
                        {match.line}
                      </span>
                      <span className="stg:min-w-0 stg:truncate stg:font-mono stg:text-xs stg:text-foreground">
                        <MatchLine match={match} />
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
