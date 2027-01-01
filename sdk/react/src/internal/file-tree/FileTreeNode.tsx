"use client";

import { useCallback, useState, type DragEvent, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@stigmer/design-tokens";
import { UNSTYLED_LIST } from "../element-resets.js";
import { FileTypeIcon, FolderTypeIcon } from "../file-icons/index.js";
import type { TreeNode } from "./tree-node.js";

/**
 * MIME type used to transfer workspace file-reference data during
 * drag-and-drop. The payload is `JSON.stringify({ path })` where
 * `path` is the workspace-relative file path.
 */
export const FILE_REF_MIME = "application/x-stigmer-file-ref";

/** A row's note: what a folder or file is for, drawn after its name. */
export interface TreeRowNote {
  /** The words, quiet, after the name. */
  readonly text?: string;
  /** A mark after the name (a file count, a kind's mark). */
  readonly mark?: ReactNode;
}

export interface FileTreeNodeProps {
  readonly node: TreeNode;
  readonly selectedPath: string;
  readonly onSelect: (path: string) => void;
  /**
   * Optional double-click handler for file nodes. When set, a double-click on a
   * file calls `onActivate(path)` (used by the workspace surface to pin a
   * previewed tab); the single click still fires `onSelect`. Folders ignore it.
   */
  readonly onActivate?: (path: string) => void;
  readonly depth: number;
  /**
   * When `true`, file nodes (not folders) become draggable and emit
   * the `application/x-stigmer-file-ref` MIME type on drag start.
   *
   * Defaults to `false` to avoid unintended drag behavior in contexts
   * where file referencing is not applicable (e.g., SkillFileBrowser).
   */
  readonly enableDrag?: boolean;
  /**
   * When `true`, render monochrome file-type / folder icons before each name
   * (VS Code explorer feel). Opt-in so drag/skill contexts stay icon-free.
   */
  readonly showIcons?: boolean;
  /**
   * When `true`, draw vertical indent guides down each nested group and indent
   * via nested margins rather than per-row left padding. Opt-in; the default
   * padding-based indentation is preserved for existing consumers.
   */
  readonly indentGuides?: boolean;
  /**
   * Maximum depth at which folders start collapsed instead of expanded.
   * Folders at depth >= maxInitialDepth render collapsed by default,
   * reducing DOM node count for large trees. Users can still expand
   * them manually.
   *
   * When `undefined`, all folders start expanded (original behavior).
   */
  readonly maxInitialDepth?: number;
  /**
   * A note for a row: a folder's purpose, a script's mark. Rows it answers
   * `undefined` for draw as before. A folder with no children can then be
   * picked like a file (its note says why it is empty).
   */
  readonly noteFor?: (node: TreeNode) => TreeRowNote | undefined;
  /**
   * When `true`, moving through the rows with the arrow keys also picks each
   * file reached, as a file browser does. Without it the arrows only move
   * focus and Enter picks.
   */
  readonly followFocus?: boolean;
}

/**
 * Moves focus between a tree's rows with the arrow keys, Home and End; Left
 * and Right close and open a folder. The rows are the visible buttons of the
 * nearest `role="tree"`.
 */
function moveInTree(event: KeyboardEvent<HTMLButtonElement>, toggle: (open: boolean) => void, isFolder: boolean, expanded: boolean): HTMLButtonElement | null {
  const tree = event.currentTarget.closest('[role="tree"]');
  if (tree === null) return null;
  const rows = [...tree.querySelectorAll<HTMLButtonElement>("button[data-tree-row]")];
  const at = rows.indexOf(event.currentTarget);
  let next: HTMLButtonElement | undefined;
  switch (event.key) {
    case "ArrowDown":
      next = rows[at + 1];
      break;
    case "ArrowUp":
      next = rows[at - 1];
      break;
    case "Home":
      next = rows[0];
      break;
    case "End":
      next = rows[rows.length - 1];
      break;
    case "ArrowRight":
      if (isFolder && !expanded) toggle(true);
      else next = isFolder ? rows[at + 1] : undefined;
      break;
    case "ArrowLeft":
      if (isFolder && expanded) toggle(false);
      break;
    default:
      return null;
  }
  event.preventDefault();
  if (next === undefined) return null;
  next.focus();
  return next;
}

/**
 * Recursive tree-node renderer for a {@link TreeNode} hierarchy.
 *
 * Renders folders as expandable disclosure rows and files as selectable
 * leaf rows. When `enableDrag` is `true`, file rows are draggable and
 * emit a custom MIME type for the SessionComposer drop target.
 *
 * Uses `role="treeitem"` / `role="group"` for a11y and `--stgm-*`
 * theme tokens for all visual properties.
 */
export function FileTreeNode({
  node,
  selectedPath,
  onSelect,
  onActivate,
  depth,
  enableDrag = false,
  showIcons = false,
  indentGuides = false,
  maxInitialDepth,
  noteFor,
  followFocus = false,
}: FileTreeNodeProps) {
  const [expanded, setExpanded] = useState(
    maxInitialDepth === undefined ? true : depth < maxInitialDepth,
  );
  const isFolder = !!node.children;
  const note = noteFor?.(node);
  // An empty folder with a note is picked like a file: its note says why.
  const pickable = !isFolder || (note !== undefined && node.children?.length === 0);
  const isSelected = node.path === selectedPath;
  const isDraggable = enableDrag && !isFolder;

  const handleClick = useCallback(() => {
    if (pickable) {
      onSelect(node.path);
    } else {
      setExpanded((prev) => !prev);
    }
  }, [pickable, node.path, onSelect]);

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>) => {
      const reached = moveInTree(event, setExpanded, isFolder && !pickable, expanded);
      if (followFocus && reached?.dataset.treePick !== undefined) reached.click();
    },
    [isFolder, pickable, expanded, followFocus],
  );

  const handleDoubleClick = useCallback(() => {
    if (!isFolder) onActivate?.(node.path);
  }, [isFolder, node.path, onActivate]);

  const handleDragStart = useCallback(
    (e: DragEvent) => {
      e.dataTransfer.setData(FILE_REF_MIME, JSON.stringify({ path: node.path }));
      e.dataTransfer.effectAllowed = "link";
    },
    [node.path],
  );

  return (
    <li
      role="treeitem"
      // Depth conveys tree nesting to assistive tech (indentation is visual
      // only). aria-level is 1-based; `depth` is 0-based. aria-expanded stays on
      // the treeitem (the <li>) — its child group is nested here, so this is the
      // element a tree-aware screen reader reads expandability from.
      aria-level={depth + 1}
      aria-expanded={isFolder ? expanded : undefined}
    >
      <button
        type="button"
        data-tree-row=""
        data-tree-pick={pickable ? "" : undefined}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
        onDoubleClick={onActivate ? handleDoubleClick : undefined}
        draggable={isDraggable}
        onDragStart={isDraggable ? handleDragStart : undefined}
        className={cn(
          "stg:flex stg:w-full stg:gap-1.5 stg:py-1 stg:text-left stg:text-xs stg:transition-colors",
          note?.text !== undefined ? "stg:items-start" : "stg:items-center",
          "stg:hover:bg-muted",
          "stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-inset stg:focus-visible:ring-ring",
          isSelected && pickable && "stg:bg-muted stg:text-foreground stg:font-medium",
          !isSelected && "stg:text-muted-foreground",
          isDraggable && "stg:cursor-grab stg:active:cursor-grabbing",
        )}
        // Indent-guide mode indents via the nested group's margin, so rows need
        // only a small constant inset; padding mode keeps the per-depth inset.
        style={{ paddingLeft: indentGuides ? "8px" : `${12 + depth * 12}px`, paddingRight: "8px" }}
        aria-current={isSelected ? "true" : undefined}
      >
        {isFolder && !pickable && (
          <span
            aria-hidden="true"
            className="stg:text-2xs stg:text-muted-foreground-subtle"
          >
            {expanded ? "▼" : "▶"}
          </span>
        )}
        {showIcons &&
          (isFolder ? (
            <FolderTypeIcon open={expanded} />
          ) : (
            <FileTypeIcon fileName={node.name} />
          ))}
        {note === undefined ? (
          <span className={cn("stg:truncate", isFolder && "stg:font-medium stg:text-foreground")}>{node.name}</span>
        ) : (
          // A noted row: its name (a folder's with its slash) and mark, and
          // under them what it is for, wrapping rather than cut.
          <span className="stg:flex stg:min-w-0 stg:flex-1 stg:flex-col">
            <span className="stg:flex stg:min-w-0 stg:items-center stg:gap-1.5">
              <span className={cn("stg:truncate", isFolder ? "stg:font-medium" : "stg:font-normal", isFolder && !pickable && "stg:text-foreground")}>{isFolder ? `${node.name}/` : node.name}</span>
              {note.mark}
            </span>
            {note.text !== undefined && <span className="stg:text-2xs stg:font-normal stg:text-muted-foreground">{note.text}</span>}
          </span>
        )}
      </button>
      {isFolder && expanded && node.children && (
        <ul
          role="group"
          className={cn(UNSTYLED_LIST, indentGuides && "stg:ml-3 stg:border-l stg:border-border")}
        >
          {node.children.map((child) => (
            <FileTreeNode
              key={child.path}
              node={child}
              selectedPath={selectedPath}
              onSelect={onSelect}
              onActivate={onActivate}
              depth={depth + 1}
              enableDrag={enableDrag}
              showIcons={showIcons}
              indentGuides={indentGuides}
              maxInitialDepth={maxInitialDepth}
              noteFor={noteFor}
              followFocus={followFocus}
            />
          ))}
        </ul>
      )}
    </li>
  );
}
