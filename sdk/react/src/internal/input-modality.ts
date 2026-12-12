/**
 * Whether the person is driving the page with a pointer or the keyboard, kept
 * as one attribute on the document element so the kit's focus ring follows
 * the keyboard and not every key (stigmer/stigmer#3766).
 *
 * The kit draws its focus ring under `:focus-visible`. A browser matches that
 * after a click too, the moment any key is pressed while the clicked control
 * holds focus: Shift, Cmd, Control, or the hotkey a dictation app listens for.
 * So clicking a switch and then pressing Cmd drew a ring around it that the
 * person never asked for. The rule here:
 *
 * - a `pointerdown` marks the document `data-stgm-input="pointer"`, unless
 *   focus is in a text field: a press inside the field (moving the caret,
 *   selecting text) or on a combobox's option keeps focus there, and the
 *   field keeps its ring for the whole press; if the press does move focus,
 *   to a control that is not a text field, the mark is set as focus lands;
 * - a navigation key (Tab, an arrow, Enter, Space, Escape, Home, End, Page Up,
 *   Page Down) clears it, so the ring is back the moment the keyboard moves
 *   or acts;
 * - a modifier alone, or a chord with Cmd, Control or Alt, changes nothing:
 *   it neither moves focus nor acts on the focused control;
 * - focus landing on a text field clears it, because a clicked text field
 *   shows its ring by design (the ring marks where the typing goes), and the
 *   kit's text fields draw their focus with the same variant;
 * - so does a press that ends with a text field still focused: a combobox's
 *   option, or any control that keeps focus where it was, is pressed without
 *   taking focus, and the field the person is typing in keeps its ring.
 *
 * The kit's stylesheet reads the mark (`styles.css`, the `focus-visible`
 * variant beside `dark`), and only inside `.stgm`: a host with no
 * `StigmerProvider` never gets the attribute, and the host's own elements
 * never read it.
 *
 * The listeners live on the document, outside React, in the capture phase
 * (so a handler that stops propagation cannot hide a key or a press from
 * them). They change one attribute and never React state, so a click
 * re-renders nothing. Several providers share one set of listeners: each
 * install is counted, and the last uninstall removes the listeners and the
 * mark. The code is kept small on purpose: it ships in the provider's entry,
 * which has a size budget (`test/bundle-budgets.json`).
 */

/** The document element's attribute the kit's stylesheet reads. */
export const INPUT_MODALITY_ATTRIBUTE = "data-stgm-input";

/** Keys that move focus or act on the focused control: the keyboard is in use. */
const NAVIGATION_KEY = /^(Tab|Arrow(Up|Down|Left|Right)|Enter| |Escape|Home|End|Page(Up|Down))$/;

/** Input types that are controls to press, not fields to type in. */
const PRESSED_INPUT = /^(checkbox|radio|button|submit|reset|image|range|color|file)$/;

const EVENTS = ["pointerdown", "pointerup", "keydown", "focusin"] as const;

/** True when the element takes typed text, so its ring shows even after a click. */
function isTextField(target: EventTarget | null): boolean {
  return target instanceof HTMLInputElement
    ? !PRESSED_INPUT.test(target.type)
    : target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        (target instanceof HTMLElement && target.isContentEditable);
}

/** Whether a pointer press is held: focus a press moves to a control marks the document. */
let pressing = false;

function onInput(event: Event): void {
  const root = document.documentElement;
  const type = event.type;
  // focusin: the element taking focus; a press: the element focused now.
  const text = isTextField(type === "focusin" ? event.target : document.activeElement);
  let pointer: boolean | undefined;
  if (event instanceof KeyboardEvent) {
    pressing = false;
    if (NAVIGATION_KEY.test(event.key) && !event.metaKey && !event.ctrlKey && !event.altKey) pointer = false;
  } else if (type === "pointerdown") {
    pressing = true;
    if (!text) pointer = true;
  } else if (type === "pointerup") {
    pressing = false;
    if (text) pointer = false;
  } else {
    // focusin: a text field clears the mark; a control a held press focuses sets it.
    pointer = text ? false : pressing || undefined;
  }
  if (pointer) root.setAttribute(INPUT_MODALITY_ATTRIBUTE, "pointer");
  else if (pointer === false) root.removeAttribute(INPUT_MODALITY_ATTRIBUTE);
}

let installs = 0;

/**
 * Starts tracking the input modality on the document and returns the
 * matching uninstall. Counted: the listeners go on at the first install and
 * come off, with the mark, at the last uninstall. Calling a returned
 * uninstall twice counts once.
 */
export function installInputModality(): () => void {
  if (installs++ === 0) for (const type of EVENTS) document.addEventListener(type, onInput, true);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    if (--installs === 0) {
      for (const type of EVENTS) document.removeEventListener(type, onInput, true);
      document.documentElement.removeAttribute(INPUT_MODALITY_ATTRIBUTE);
      pressing = false;
    }
  };
}
