/**
 * A vendor's or a server's own words, made safe to print in markdown that
 * GitHub renders: one line, cut to a length, and inert.
 *
 * The audit's report and the refresh's pull request body quote text this
 * repository did not write: a marketplace's description, a server's name
 * and URL, the error a server answers a handshake with, the issuer its
 * metadata names. Printed as it came, any of them could mention a person,
 * close an issue, open a comment that hides what follows, or run past
 * GitHub's limit on a body. So nothing of theirs is printed but through
 * here: GitHub reads no mention, reference or HTML inside code.
 */

/** `text` on one line, cut to `limit` characters with an ellipsis. */
export function oneLine(text: string, limit: number): string {
  const words = text.replace(/\s+/g, " ").trim();
  return words.length > limit ? `${words.slice(0, limit - 1)}…` : words;
}

/** `text` as one code span nothing in it can close, fit for a table cell. */
export function codeSpan(text: string, limit: number): string {
  return `\`${oneLine(text, limit).replaceAll("`", "'").replaceAll("|", "\\|")}\``;
}
