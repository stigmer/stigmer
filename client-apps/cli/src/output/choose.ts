// One numbered question on a terminal: a heading, the options, and a number
// typed in answer. It asks again until the answer is one of the numbers; the
// input ending (Ctrl-D, Ctrl-C) is "no answer", for the caller to refuse in
// its own words. Written to stderr like every prompt, and only ever called on
// a terminal: the caller decides what happens when nobody is there to answer.

import { createInterface } from "node:readline";

export interface ChooseStreams {
  readonly input: NodeJS.ReadableStream;
  readonly output: NodeJS.WritableStream;
}

/** The index of the option picked, or `undefined` when the input ended first. */
export async function chooseNumber(
  heading: string,
  options: readonly string[],
  { input, output }: ChooseStreams,
): Promise<number | undefined> {
  const rl = createInterface({ input, output });
  const ended = new Promise<undefined>((resolve) => rl.once("close", () => resolve(undefined)));
  try {
    output.write(`${heading}\n\n${options.map((option, index) => `  ${index + 1}. ${option}`).join("\n")}\n\n`);
    for (;;) {
      const answer = await Promise.race([
        new Promise<string>((resolve) => rl.question(`Which one? [1-${options.length}] `, resolve)),
        ended,
      ]);
      if (answer === undefined) {
        output.write("\n");
        return undefined;
      }
      const typed = answer.trim();
      if (/^\d+$/.test(typed)) {
        const picked = Number(typed) - 1;
        if (picked >= 0 && picked < options.length) return picked;
      }
    }
  } finally {
    rl.close();
  }
}
