/**
 * The name a case gets from words: a conversation's title, a request, or
 * the question a person typed, much as `claude plugin eval init` names a
 * case after its prompt. Its first sentence only (one ends at ".", "!" or
 * "?" followed by a space, so "v1.2" or "3.5 hours" don't end it),
 * apostrophes folded into their word and a possessive "'s" dropped
 * ("July's" reads "july"), in lower-case words joined by dashes, at most
 * {@link MAX_SUGGESTED_CASE_NAME} characters, cut at a word (a first word
 * longer than that is cut itself). "Accrue July's electricity. The bill
 * hasn't come yet." names `accrue-july-electricity`, which reads well as
 * the case's title in words too. A name a suite's root keeps for itself
 * ({@link RESERVED_CASE_NAMES}) gains "-case", so the case is never read as
 * the suite's mocks or run output.
 *
 * Every surface that names a case names it here: the server's case from a
 * run and its written case, and the console's Make a test case, which
 * names the case it sends so it can run exactly that case afterwards. One
 * rule, so a case one surface names is the case another expects.
 *
 * Pinned by `__tests__/case-name.test.ts`.
 */

/** The longest name {@link suggestCaseName} returns. */
export const MAX_SUGGESTED_CASE_NAME = 48;

/**
 * Names a suite's root keeps for itself (the reader skips them as cases): a
 * case so named would be read as the suite's mocks or run output.
 */
export const RESERVED_CASE_NAMES: ReadonlySet<string> = new Set(["mocks", "results"]);

/**
 * A case name from `text`; `fallback` when the text holds no letter or
 * digit. The fallback is the caller's, since only it knows what the case
 * was made from ("case-from-run" for a run's turn, "written-case" for a
 * case a person typed), and is returned as given.
 */
export function suggestCaseName(text: string, fallback: string): string {
  const firstSentence = text.trim().split(/(?<=[.!?])\s+/u, 1)[0] ?? "";
  // A stop after an abbreviation ("Mr.", "vs.", "e.g.") ends no sentence:
  // a first sentence of fewer than three words names the case from the whole text.
  const sentenceWords = wordsOf(firstSentence);
  const words = sentenceWords.length >= MIN_SENTENCE_WORDS ? sentenceWords : wordsOf(text);
  let name = "";
  for (const word of words) {
    const next = name === "" ? word : `${name}-${word}`;
    if (next.length > MAX_SUGGESTED_CASE_NAME) break;
    name = next;
  }
  const suggested = name !== "" ? name : words[0]?.slice(0, MAX_SUGGESTED_CASE_NAME);
  if (suggested === undefined) return fallback;
  return RESERVED_CASE_NAMES.has(suggested) ? `${suggested}-case` : suggested;
}

/** The fewest words a first sentence names a case by; a shorter one is taken to end at an abbreviation. */
const MIN_SENTENCE_WORDS = 3;

/** Lower-case words of letters and digits, a possessive's "'s" and every apostrophe folded away. */
function wordsOf(text: string): string[] {
  return text
    .replace(/['\u2019]s\b/giu, "")
    .replace(/['\u2019]/gu, "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter((word) => word !== "");
}
