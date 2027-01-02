"use client";

/**
 * A Markdown file's changes as a reader sees them: both versions' lines in
 * order, rendered as one document, each block that holds an added line tinted
 * with a bar beside it and each block made only of removed lines struck
 * through. The lines come from the same diff as the source view.
 */
import { createElement, useMemo, useState, type ComponentType, type ReactNode } from "react";
import Markdown, { type Components } from "react-markdown";
import { FILE_MARKDOWN_COMPONENTS, REMARK_PLUGINS, stripFrontmatter } from "../internal/markdown-components.js";
import { FIRST_CHANGES, LONG_CHANGES, lineRows } from "./diff-rows.js";
import { MoreChanges } from "./MoreChanges.js";

/** Props for {@link MarkdownDiff}. */
export interface MarkdownDiffProps {
  /** The first version's text. */
  readonly before: string;
  /** The second version's text. */
  readonly after: string;
  /** Additional CSS classes for the root. */
  readonly className?: string;
}

type Mark = "ins" | "del";

/** The blocks a mark lands on: a paragraph, a list item, a heading, a table row, a quote, a code block. */
const MARKED = ["p", "li", "h1", "h2", "h3", "h4", "h5", "h6", "tr", "blockquote", "pre"] as const;

/** Both versions' lines in one document, and the mark of each line that changed, by its line number in that document. */
export function mergedMarkdown(before: string, after: string): { readonly text: string; readonly marks: ReadonlyMap<number, Mark> } {
  const rows = lineRows(stripFrontmatter(before), stripFrontmatter(after));
  const marks = new Map<number, Mark>();
  rows.forEach((row, index) => {
    if (row.kind !== "context") marks.set(index + 1, row.kind === "added" ? "ins" : "del");
  });
  return { text: rows.map((row) => row.text).join("\n"), marks };
}

/** A block's mark: added when it holds an added line, removed only when every changed line in it was removed. */
export function blockMark(marks: ReadonlyMap<number, Mark>, from: number | undefined, to: number | undefined): Mark | undefined {
  if (from === undefined) return undefined;
  const found = new Set<Mark>();
  for (let line = from; line <= (to ?? from); line++) {
    const mark = marks.get(line);
    if (mark !== undefined) found.add(mark);
  }
  return found.has("ins") ? "ins" : found.has("del") ? "del" : undefined;
}

interface Positioned {
  readonly node?: { readonly position?: { readonly start: { readonly line: number }; readonly end: { readonly line: number } } };
  readonly children?: ReactNode;
}

function markedComponents(marks: ReadonlyMap<number, Mark>): Components {
  const components: Record<string, unknown> = { ...FILE_MARKDOWN_COMPONENTS };
  for (const tag of MARKED) {
    const base = (FILE_MARKDOWN_COMPONENTS as Record<string, ComponentType<Record<string, unknown>> | undefined>)[tag];
    components[tag] = ({ node, ...props }: Positioned & Record<string, unknown>) => {
      const mark = blockMark(marks, node?.position?.start.line, node?.position?.end.line);
      const shown = { ...props, "data-diff": mark };
      return base !== undefined ? createElement(base, shown) : createElement(tag, shown);
    };
  }
  return components as Components;
}

/**
 * A long document's first changes: its lines up to the end of the block that
 * holds its {@link FIRST_CHANGES}th changed line (the next blank line), and
 * how many changed lines that drew. The whole text when it has
 * {@link LONG_CHANGES} changed lines or fewer.
 */
export function firstMarkdownChanges(text: string, marks: ReadonlyMap<number, Mark>): { readonly text: string; readonly shown: number; readonly rest: number } {
  const changed = [...marks.keys()].sort((one, other) => one - other);
  if (changed.length <= LONG_CHANGES) return { text, shown: changed.length, rest: 0 };
  const lines = text.split("\n");
  let end = changed[FIRST_CHANGES - 1]!;
  while (end < lines.length && lines[end]!.trim() !== "") end += 1;
  const shown = changed.filter((line) => line <= end).length;
  return { text: lines.slice(0, end).join("\n"), shown, rest: changed.length - shown };
}

/**
 * A Markdown file's changes rendered: added blocks tinted with a bar,
 * removed ones struck through; a long file's opened at its first changes.
 */
export function MarkdownDiff({ before, after, className }: MarkdownDiffProps) {
  const { text, marks } = useMemo(() => mergedMarkdown(before, after), [before, after]);
  const components = useMemo(() => markedComponents(marks), [marks]);
  const [whole, setWhole] = useState(false);
  const first = useMemo(() => firstMarkdownChanges(text, marks), [text, marks]);
  const cut = !whole && first.rest > 0;
  return (
    <>
      {/* The blocks' marks are drawn by the kit's stylesheet (`[data-diff]` in styles.css). */}
      <div className={className}>
        <Markdown remarkPlugins={REMARK_PLUGINS} components={components}>
          {cut ? first.text : text}
        </Markdown>
      </div>
      {cut && <MoreChanges shown={first.shown} rest={first.rest} noun="line" onShow={() => setWhole(true)} />}
    </>
  );
}
