"use client";

/**
 * A Markdown file's changes as a reader sees them: both versions' lines in
 * order, rendered as one document, each block that holds an added line tinted
 * with a bar beside it and each block made only of removed lines struck
 * through. The lines come from the same diff as the source view.
 */
import { createElement, useMemo, type ComponentType, type ReactNode } from "react";
import Markdown, { type Components } from "react-markdown";
import { cn } from "@stigmer/design-tokens";
import { MARKDOWN_COMPONENTS, REMARK_PLUGINS, stripFrontmatter } from "../internal/markdown-components.js";
import { lineRows } from "./diff-rows.js";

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
  const components: Record<string, unknown> = { ...MARKDOWN_COMPONENTS };
  for (const tag of MARKED) {
    const base = (MARKDOWN_COMPONENTS as Record<string, ComponentType<Record<string, unknown>> | undefined>)[tag];
    components[tag] = ({ node, ...props }: Positioned & Record<string, unknown>) => {
      const mark = blockMark(marks, node?.position?.start.line, node?.position?.end.line);
      const shown = { ...props, "data-diff": mark };
      return base !== undefined ? createElement(base, shown) : createElement(tag, shown);
    };
  }
  return components as Components;
}

/** A Markdown file's changes rendered: added blocks tinted with a bar, removed ones struck through. */
export function MarkdownDiff({ before, after, className }: MarkdownDiffProps) {
  const { text, marks } = useMemo(() => mergedMarkdown(before, after), [before, after]);
  const components = useMemo(() => markedComponents(marks), [marks]);
  return (
    <div
      className={cn(
        "stg:[&_[data-diff=ins]]:bg-diff-added-bg stg:[&_[data-diff=ins]]:shadow-[inset_2px_0_0_var(--stgm-diff-added-fg)] stg:[&_[data-diff=ins]]:pl-1.5",
        "stg:[&_[data-diff=del]]:bg-diff-removed-bg stg:[&_[data-diff=del]]:shadow-[inset_2px_0_0_var(--stgm-diff-removed-fg)] stg:[&_[data-diff=del]]:pl-1.5 stg:[&_[data-diff=del]]:line-through",
        className,
      )}
    >
      <Markdown remarkPlugins={REMARK_PLUGINS} components={components}>
        {text}
      </Markdown>
    </div>
  );
}
