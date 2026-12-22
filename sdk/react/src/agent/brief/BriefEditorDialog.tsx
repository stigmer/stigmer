"use client";

// The pop-up for a brief that needs room: the same writing surface as the
// page's box (BriefEditor), its headings listed beside it as sections, and
// how long it is under it. Done brings the text back; the text is the
// page's all along, so closing never loses a word. New agent's "Open the
// full editor" opens it; the agent page's instructions editor builds on it.

import { useId, useMemo } from "react";
import { Button } from "../../button/Button.js";
import {
  DialogBody,
  DialogHeader,
  DialogShell,
} from "../../internal/DialogShell.js";
import { BriefEditor } from "./BriefEditor.js";

/** Props for {@link BriefEditorDialog}. */
export interface BriefEditorDialogProps {
  readonly open: boolean;
  /** Called with `false` on Done, Escape or the backdrop. */
  readonly onOpenChange: (open: boolean) => void;
  /** The brief, as the page holds it. */
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** Where the brief belongs, over the title ("New agent"). */
  readonly context: string;
  /** The question the brief answers ("What should it do?"). */
  readonly title: string;
  /** Where the brief stands, before its length ("Not created yet"). */
  readonly status: string;
  readonly placeholder?: string;
}

/** The brief's "## " headings, in order: its sections. */
export function briefSections(brief: string): string[] {
  return brief
    .split("\n")
    .filter((line) => /^## \S/.test(line))
    .map((line) => line.slice(3).trim());
}

/**
 * A brief written at full size: the page's own writing surface, its
 * sections listed beside it, and its length under it.
 *
 * @internal
 */
export function BriefEditorDialog({
  open,
  onOpenChange,
  value,
  onChange,
  context,
  title,
  status,
  placeholder,
}: BriefEditorDialogProps) {
  const titleId = useId();
  const sections = useMemo(() => briefSections(value), [value]);
  const length = value.length;
  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      width="4xl"
      aria-labelledby={titleId}
      className="stg:max-w-5xl"
    >
      <DialogHeader
        id={titleId}
        title={
          <>
            <span className="stg:block stg:text-xs stg:font-normal stg:text-muted-foreground">
              {context}
            </span>
            {title}
          </>
        }
        hideClose
        actions={
          <Button size="xs" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        }
        className="stg:border-b stg:border-border stg:pb-4"
      />
      {/* Mounted only while open, so a closed dialog loads no second editor. */}
      {open && (
        <DialogBody className="stg:flex-row stg:gap-6 stg:pb-6">
          <nav
            aria-label="Sections"
            className="stg:hidden stg:w-44 stg:shrink-0 stg:flex-col stg:gap-2 stg:sm:flex"
          >
            <span className="stg:text-xs stg:text-muted-foreground">
              Sections
            </span>
            {sections.length === 0 ? (
              <span className="stg:text-xs stg:text-muted-foreground">
                A line that starts with ## makes one.
              </span>
            ) : (
              <ul className="stg:m-0 stg:flex stg:list-none stg:flex-col stg:gap-1.5 stg:p-0 stg:text-sm stg:text-foreground">
                {sections.map((section, index) => (
                  <li key={`${index}-${section}`}>{section}</li>
                ))}
              </ul>
            )}
          </nav>
          <div className="stg:flex stg:min-w-0 stg:flex-1 stg:flex-col stg:gap-2">
            <BriefEditor
              value={value}
              onChange={onChange}
              labelledBy={titleId}
              placeholder={placeholder}
              className="stg:h-[50vh] stg:min-h-60"
            />
            <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">
              {status} ·{" "}
              {length === 1
                ? "1 character"
                : `${length.toLocaleString()} characters`}
            </p>
          </div>
        </DialogBody>
      )}
    </DialogShell>
  );
}
