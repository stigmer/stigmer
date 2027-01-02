// Input-method (IME) key checks shared by the Enter-to-send/save fields.
// Domain: internal (keyboard).

/**
 * The parts of a key event an input-method check reads. React's
 * `KeyboardEvent` satisfies it (its `nativeEvent` is the DOM event); a bare
 * DOM `KeyboardEvent` does too, and so does a hand-written test event.
 */
export interface ImeKeyLike {
  readonly keyCode?: number;
  readonly isComposing?: boolean;
  readonly nativeEvent?: { readonly isComposing?: boolean; readonly keyCode?: number };
}

/**
 * Whether this key press belongs to an input-method composition — the Enter
 * that accepts a Japanese or Chinese candidate, or confirms a conversion.
 * Enter-to-send/save fields must leave it to the input method instead.
 *
 * Chromium and Firefox mark the press `isComposing`; Safari ends the
 * composition first, so its accept key says `isComposing: false` with key
 * code 229. Either means "not a send" (stigmer/stigmer#4478).
 */
export function isImeComposition(event: ImeKeyLike): boolean {
  return (
    event.isComposing === true ||
    event.nativeEvent?.isComposing === true ||
    event.keyCode === 229 ||
    event.nativeEvent?.keyCode === 229
  );
}
