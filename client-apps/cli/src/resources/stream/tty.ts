// Terminal-capability gates for renderer selection and for asking a person.
//
// Deliberately free of any React/Ink imports so the command can decide whether
// to take the interactive path *before* paying the dynamic-import cost of
// ink.tsx. That is why `canAskByLine` reads CI the way the terminal kit does
// (sdk/ink/src/terminal-mode.ts) with its own copy rather than importing it.
//
// Two questions, decided apart:
//   - `isInkSupported`: can the full view draw here? Not on a pipe, and not
//     on a dumb terminal (TERM=dumb), which cannot show its redraws.
//   - `canAskByLine`: can a person see a question and type its answer? A
//     dumb terminal can, though it cannot draw the view; a pipe on either
//     side or a CI run cannot. It asks no live screen, which is the point.

/**
 * Whether the terminal can host the interactive Ink renderer: stdout must be a
 * TTY and TERM must not be "dumb". When false, the command uses plaintext.
 */
export function isInkSupported(stream: { isTTY?: boolean } = process.stdout): boolean {
  if (stream.isTTY !== true) return false;
  return process.env.TERM !== "dumb";
}

/** The parts of the process the line-question decision reads. */
export interface LineAskStreams {
  readonly stdin: { readonly isTTY?: boolean };
  readonly stdout: { readonly isTTY?: boolean };
  /** `CI` and `CONTINUOUS_INTEGRATION` are read. */
  readonly env: Readonly<Record<string, string | undefined>>;
}

/**
 * Whether a person can be asked an approval on a plain line: stdin and stdout
 * are both terminals (so someone sees the question and types the answer) and
 * no CI flag is set. The plaintext path asks only when this holds; otherwise
 * `--approve-default` answers.
 */
export function canAskByLine(
  streams: LineAskStreams = { stdin: process.stdin, stdout: process.stdout, env: process.env },
): boolean {
  return streams.stdin.isTTY === true && streams.stdout.isTTY === true && !inCi(streams.env);
}

// A CI flag set to anything but `0` or `false`, as `is-in-ci` (and so Ink) reads it.
function inCi(env: LineAskStreams["env"]): boolean {
  const set = (key: string): boolean => key in env && env[key] !== "0" && env[key] !== "false";
  return set("CI") || set("CONTINUOUS_INTEGRATION");
}
