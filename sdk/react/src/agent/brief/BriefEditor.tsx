"use client";

import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
  type RefObject,
} from "react";
import { cn } from "@stigmer/design-tokens";
import { TextArea } from "../../internal/form/controls.js";

/** Props for {@link BriefEditor}. */
export interface BriefEditorProps {
  /** The brief's text: plain text, a line that starts with "## " a heading. */
  readonly value: string;
  /** Called with the whole text on every edit. */
  readonly onChange: (value: string) => void;
  /** What the empty box says ("For example: Review each month's ledger…"). */
  readonly placeholder?: string;
  /** The text box's id, for a label's `htmlFor`. */
  readonly id?: string;
  /** The id of the element that names the box (its heading). */
  readonly labelledBy?: string;
  /** The ids of the elements that describe it (its help line, its problem). */
  readonly describedBy?: string;
  /** The box holds a problem the page says under it. @default false */
  readonly invalid?: boolean;
  /** The text can't be changed (the page is creating what it says). @default false */
  readonly readOnly?: boolean;
  /** Classes for the box (its height). */
  readonly className?: string;
  /**
   * A line to bring into view and put the cursor at (0 is the first line):
   * a section picked in an outline. `turn` changes on every pick, so the
   * same line can be picked twice.
   */
  readonly reveal?: { readonly line: number; readonly turn: number };
}

/** Where line `line` (0 is the first) starts in `text`. */
export function lineStart(text: string, line: number): number {
  let at = 0;
  for (let i = 0; i < line; i++) {
    const next = text.indexOf("\n", at);
    if (next === -1) return text.length;
    at = next + 1;
  }
  return at;
}

/** What the plain box held as the editor took its place. */
export interface PlainBoxState {
  /** Text the box held that it was not given: typed, and never reached `value`. */
  readonly typed?: string;
  /** Where the selection started, and where the cursor was. */
  readonly anchor: number;
  readonly head: number;
  readonly focused: boolean;
}

/** The editor's props: the box's own, and what it takes over from the plain box. */
export type EditorProps = BriefEditorProps & {
  /** Holds nothing when no plain box was drawn. */
  readonly plainBox?: RefObject<PlainBoxState | null>;
};

type EditorComponent = ComponentType<EditorProps>;

/** One import of the CodeMirror editor, shared by every brief; a failed import clears it, so the next mount tries again. */
let editorImport: Promise<EditorComponent> | null = null;

/** The editor once loaded, so a later mount draws it at once. */
let loadedEditor: EditorComponent | undefined;

function loadEditor(): Promise<EditorComponent> {
  editorImport ??= import("./CodeMirrorBriefEditor.js").then(
    (module) => (loadedEditor = module.CodeMirrorBriefEditor),
    (error: unknown) => {
      editorImport = null;
      throw error;
    },
  );
  return editorImport;
}

/**
 * The box an agent's brief is written in: New agent's "What should it do?"
 * and the agent's own instructions. A line that starts with "## " is drawn
 * as a heading while it is written, so the brief looks the same before and
 * after it is made; the text in and out is plain.
 *
 * Built on CodeMirror 6, loaded on first render. Until it arrives, and if
 * it can't load, the box is a plain text box holding the same text, so the
 * person can write at once and never meets a dead end. The editor takes over
 * the plain box's focus, cursor and text, so writing goes on across the swap.
 *
 * @internal
 */
export const BriefEditor = memo(function BriefEditor(props: BriefEditorProps) {
  const [editor, setEditor] = useState<EditorComponent | undefined>(
    () => loadedEditor,
  );

  const plainBox = useRef<PlainBoxState>(null);

  useEffect(() => {
    if (loadedEditor) return;
    let live = true;
    loadEditor().then(
      (loaded) => live && setEditor(() => loaded),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);

  if (editor) {
    const Editor = editor;
    return <Editor {...props} plainBox={plainBox} />;
  }
  return <FallbackBox {...props} plainBox={plainBox} />;
});

/** The plain text box drawn until CodeMirror loads, or when it can't. */
function FallbackBox(
  props: BriefEditorProps & {
    readonly plainBox: RefObject<PlainBoxState | null>;
  },
) {
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const givenRef = useRef(props.value);
  useLayoutEffect(() => {
    givenRef.current = props.value;
  });
  // A layout cleanup runs while the box is still on the page, so it can still be asked about focus.
  useLayoutEffect(() => {
    const box = boxRef.current;
    return () => {
      /* v8 ignore next -- @preserve: the ref is attached before layout effects run */
      if (!box) return;
      const backward = box.selectionDirection === "backward";
      // A text box and the editor hold every line ending as "\n"; that alone is not typing.
      const lines = (text: string) => text.replace(/\r\n?/g, "\n");
      const held = lines(box.value);
      const start = Math.min(box.selectionStart, held.length);
      const end = Math.min(box.selectionEnd, held.length);
      props.plainBox.current = {
        typed: held === lines(givenRef.current) ? undefined : held,
        anchor: backward ? end : start,
        head: backward ? start : end,
        focused: box.ownerDocument.activeElement === box,
      };
    };
  }, []);
  const turn = props.reveal?.turn;
  useEffect(() => {
    const box = boxRef.current;
    if (turn === undefined || !box || props.reveal === undefined) return;
    const at = lineStart(box.value, props.reveal.line);
    box.focus();
    box.setSelectionRange(at, at);
    // A pick starts it (`turn`), never a change of text.
  }, [turn]);
  return (
    <TextArea
      ref={boxRef}
      id={props.id}
      value={props.value}
      onChange={(event) => props.onChange(event.target.value)}
      placeholder={props.placeholder}
      aria-labelledby={props.labelledBy}
      aria-describedby={props.describedBy}
      invalid={props.invalid}
      readOnly={props.readOnly}
      className={cn("stg:resize-none stg:p-4", props.className)}
    />
  );
}
