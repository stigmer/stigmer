/**
 * Whether a key press belongs to an input method (the tool that turns keys
 * into 日本語 or 中文) and not to the field. While a word is being composed,
 * Enter accepts it and Escape drops it, so a field that acts on either key
 * asks this first and leaves the press alone.
 *
 * `isComposing` covers Chrome and Firefox. Safari ends the composition before
 * it reports the Enter that accepted the word, so that press says
 * `isComposing: false`; its legacy key code is still 229, "handled by an
 * input method", which is why the deprecated field is read.
 */

import type { KeyboardEvent } from "react";

/** True when an input method is using this key press. */
export function isComposingKey(event: KeyboardEvent): boolean {
  return event.nativeEvent.isComposing || event.keyCode === 229;
}
