"use client";

import { memo, useEffect, useLayoutEffect, useRef } from "react";
import { cn } from "@stigmer/design-tokens";
import {
  Annotation,
  Compartment,
  EditorState,
  RangeSetBuilder,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  drawSelection,
  keymap,
  placeholder as placeholderText,
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import type { BriefEditorProps, EditorProps } from "./BriefEditor.js";

/**
 * The CodeMirror editor behind {@link BriefEditor}: plain text in and out,
 * wrapped lines in the kit's sans type, and a line that starts with "## "
 * drawn as a heading. A heading's "## " is hidden except on the line the
 * cursor is on, so the brief reads as it will on the agent's page while the
 * mark stays one keystroke from editing. `BriefEditor` loads this module on
 * first render; nothing imports it statically.
 */
/** The editable element's own attributes: its id, its label, what describes it, and whether it holds a problem. */
function fieldAttributes({
  id,
  labelledBy,
  describedBy,
  invalid,
}: Pick<
  BriefEditorProps,
  "id" | "labelledBy" | "describedBy" | "invalid"
>): Record<string, string> {
  const attributes: Record<string, string> = { "aria-multiline": "true" };
  if (id !== undefined) attributes.id = id;
  if (labelledBy !== undefined) attributes["aria-labelledby"] = labelledBy;
  if (describedBy !== undefined) attributes["aria-describedby"] = describedBy;
  if (invalid) attributes["aria-invalid"] = "true";
  return attributes;
}

export const CodeMirrorBriefEditor = memo(function CodeMirrorBriefEditor({
  value,
  onChange,
  placeholder,
  id,
  labelledBy,
  describedBy,
  invalid = false,
  readOnly = false,
  className,
  reveal,
  plainBox,
}: EditorProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const readOnlyCompartment = useRef(new Compartment());
  const attributesCompartment = useRef(new Compartment());
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const pageValueRef = useRef(value);
  // A line picked in an outline that the focused plain box already went to: the person may have moved on from it.
  const answeredTurnRef = useRef<number | undefined>(undefined);

  // Made before the browser can take another key: a passive effect would
  // leave a moment with the plain box gone and nothing focused.
  useLayoutEffect(() => {
    /* v8 ignore next -- @preserve: effects run after the commit that attaches the ref, so the container is always there */
    if (!containerRef.current) return;
    const box = plainBox?.current;
    const doc = box?.typed ?? value;
    // The handover may be from an earlier mount whose text was longer than the page's value now.
    const clamp = (at: number) => Math.min(at, doc.length);
    const view = new EditorView({
      parent: containerRef.current,
      scrollTo: box?.focused
        ? EditorView.scrollIntoView(clamp(box.head))
        : undefined,
      state: EditorState.create({
        doc,
        selection: box
          ? { anchor: clamp(box.anchor), head: clamp(box.head) }
          : undefined,
        extensions: [
          history(),
          drawSelection(),
          EditorView.lineWrapping,
          keymap.of([...defaultKeymap, ...historyKeymap]),
          attributesCompartment.current.of(
            EditorView.contentAttributes.of(
              fieldAttributes({ id, labelledBy, describedBy, invalid }),
            ),
          ),
          readOnlyCompartment.current.of(EditorState.readOnly.of(readOnly)),
          ...(placeholder === undefined ? [] : [placeholderText(placeholder)]),
          headings,
          multiLineInput,
          briefTheme,
          EditorView.updateListener.of((update) => {
            // A person's edit is reported; the page's own replacement (below) is not said back to it.
            if (
              update.docChanged &&
              !update.transactions.some((tr) => tr.annotation(fromPage))
            ) {
              onChangeRef.current(update.state.doc.toString());
            }
          }),
        ],
      }),
    });
    viewRef.current = view;
    if (box?.focused) {
      answeredTurnRef.current = reveal?.turn;
      view.focus();
    }
    if (box?.typed !== undefined) onChangeRef.current(box.typed);
    return () => {
      // React runs this effect again when a shown tree suspends and comes back
      // (and StrictMode runs it twice): the next mount continues from what this
      // editor holds now, not from the plain box's text at the swap.
      if (plainBox) {
        const held = view.state.doc.toString();
        const { anchor, head } = view.state.selection.main;
        plainBox.current = {
          // The editor holds every line ending as "\n"; the page's own "\r\n" is not an edit.
          typed:
            held === pageValueRef.current.replace(/\r\n?/g, "\n")
              ? undefined
              : held,
          anchor,
          head,
          focused: view.hasFocus,
        };
      }
      view.destroy();
      viewRef.current = null;
    };
    // The editor is made once: value, the field's attributes and read-only follow below.
  }, []);

  // A value from outside (an example picked, Undo) replaces the text.
  useEffect(() => {
    const view = viewRef.current;
    /* v8 ignore next -- @preserve: the first effect creates the view before this one runs */
    if (!view) return;
    // Only a new value: the one the editor was made with may be older than what the plain box held.
    if (pageValueRef.current === value) return;
    pageValueRef.current = value;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
        annotations: fromPage.of(true),
      });
    }
  }, [value]);

  // The field's problem comes and goes after it mounts: say it to a screen reader as it changes.
  useEffect(() => {
    const view = viewRef.current;
    /* v8 ignore next -- @preserve: the first effect creates the view before this one runs */
    if (!view) return;
    view.dispatch({
      effects: attributesCompartment.current.reconfigure(
        EditorView.contentAttributes.of(
          fieldAttributes({ id, labelledBy, describedBy, invalid }),
        ),
      ),
    });
  }, [id, labelledBy, describedBy, invalid]);

  // A section picked in an outline: its line comes into view with the cursor on it.
  const revealTurn = reveal?.turn;
  useEffect(() => {
    const view = viewRef.current;
    if (!view || reveal === undefined) return;
    if (revealTurn === answeredTurnRef.current) return;
    const line = view.state.doc.line(
      Math.min(reveal.line + 1, view.state.doc.lines),
    );
    view.dispatch({
      selection: { anchor: line.from },
      effects: EditorView.scrollIntoView(line.from, {
        y: "start",
        yMargin: 16,
      }),
    });
    view.focus();
  }, [revealTurn]);

  useEffect(() => {
    const view = viewRef.current;
    /* v8 ignore next -- @preserve: the first effect creates the view before this one runs */
    if (!view) return;
    view.dispatch({
      effects: readOnlyCompartment.current.reconfigure(
        EditorState.readOnly.of(readOnly),
      ),
    });
  }, [readOnly]);

  return (
    <div
      ref={containerRef}
      className={cn(
        // The kit's multi-line field frame (internal/form/fieldClasses.ts), its focus ring on the box CodeMirror's text sits in.
        "stgm-brief-editor stg:block stg:w-full stg:min-w-0 stg:overflow-auto stg:rounded-lg stg:border stg:bg-input-bg stg:text-foreground",
        "stg:focus-within:ring-2 stg:focus-within:ring-ring",
        invalid ? "stg:border-status-failed" : "stg:border-input",
        readOnly && "stg:opacity-60",
        className,
      )}
    />
  );
});

/**
 * Several lines put in as one input (dictation, a text expander, an input
 * method's commit, Playwright's `fill`) replace the selection here, as a
 * paste does, and never reach the browser's own edit: in the empty box,
 * after CodeMirror has placed its cursor ahead of the placeholder, that
 * edit leaves the placeholder line's break behind the text, read back as
 * one more, empty line (stigmer#3980). One line, a composition still being
 * written and a read-only box take CodeMirror's own way.
 */
const multiLineInput = EditorView.domEventHandlers({
  beforeinput(event, view) {
    const text = event.data;
    if (
      event.inputType !== "insertText" ||
      event.isComposing ||
      text === null ||
      !/[\r\n]/.test(text) ||
      view.state.readOnly
    )
      return false;
    event.preventDefault();
    // CodeMirror reads what the page has selected when the browser says
    // `selectionchange`. For text put in right behind the selection, a busy
    // machine says it too late (stigmer#4248). Said here, CodeMirror reads it
    // first, as it does itself for a paste.
    view.contentDOM.ownerDocument.dispatchEvent(new Event("selectionchange"));
    view.dispatch(view.state.replaceSelection(text), {
      userEvent: "input.type",
      scrollIntoView: true,
    });
    return true;
  },
});

/** Marks a change the page made (a new value), so it is not reported back as the person's edit. */
const fromPage = Annotation.define<boolean>();

/** A heading line: "## " then its words. */
const HEADING = /^## \S/;

const headingLine = Decoration.line({ class: "stgm-brief-heading" });
const hiddenMark = Decoration.replace({});

/** Each heading line drawn as a heading, its "## " hidden unless the cursor is on that line. */
function headingDecorations(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const cursorLine = view.state.doc.lineAt(
    view.state.selection.main.head,
  ).number;
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to; ) {
      const line = view.state.doc.lineAt(pos);
      if (HEADING.test(line.text)) {
        builder.add(line.from, line.from, headingLine);
        if (line.number !== cursorLine || !view.hasFocus)
          builder.add(line.from, line.from + 3, hiddenMark);
      }
      pos = line.to + 1;
    }
  }
  return builder.finish();
}

const headings = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = headingDecorations(view);
    }
    update(update: ViewUpdate) {
      if (
        update.docChanged ||
        update.selectionSet ||
        update.viewportChanged ||
        update.focusChanged
      ) {
        this.decorations = headingDecorations(update.view);
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

/** The kit's sans type on its scale, a heading a step up and set apart, and the tokens' caret and selection. */
const briefTheme = EditorView.theme({
  "&": {
    backgroundColor: "transparent",
    color: "var(--stgm-foreground)",
    fontSize: "var(--stgm-text-sm)",
    height: "100%",
  },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": {
    fontFamily: "var(--stgm-font-sans)",
    lineHeight: "var(--stgm-leading-sm)",
  },
  // A writing surface's room, as drawn (16px all round): wider than a
  // one-line field's, and clear of the kit's text-placement inset.
  ".cm-content": { padding: "16px", caretColor: "var(--stgm-foreground)" },
  ".cm-line": { padding: "0" },
  ".cm-placeholder": { color: "var(--stgm-muted-foreground)" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--stgm-foreground)" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
    {
      backgroundColor: "var(--stgm-accent)",
    },
  ".stgm-brief-heading": {
    fontSize: "var(--stgm-text-base)",
    lineHeight: "var(--stgm-leading-base)",
    fontWeight: "600",
    paddingTop: "8px",
  },
  ".stgm-brief-heading:first-child": { paddingTop: "0" },
});
