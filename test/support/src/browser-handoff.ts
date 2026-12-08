// The stand-in `BROWSER` a test hands the CLI when a real browser must answer
// what the CLI opens: it appends every address it is asked to open to a file,
// one per line, and exits at once, as `open` does. The test reads the file
// and opens each address in a browser context of its own, where the person
// it signed in has their session, so a login page sees that session and the
// machine's own browser never opens.
//
// The first-hour journey's CLI helper (test/e2e/helpers/cli.ts) and the
// coding-agent door walk on a deployed Stigmer (test/install/coding-agent-door.mjs)
// both use it. Imports only node:*, so bare node loads it.

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** The stand-in's own source: its arguments are the file to append to and the address. */
export const BROWSER_HANDOFF_SCRIPT = `import { appendFileSync } from "node:fs";
const [file, url] = process.argv.slice(2);
appendFileSync(file, url + "\\n");
`;

export interface BrowserHandoff {
  /** The value for `BROWSER`: this Node running the stand-in, with the file it appends to. */
  readonly browser: string;
  /** Every address the CLI has opened so far, in order. */
  opened(): string[];
}

/**
 * Writes the stand-in (`browser-handoff.mjs`) and its empty list
 * (`browser-opened.txt`) into `dir`. No path may hold a double quote, since
 * `BROWSER` is a shell word list.
 */
export function browserHandoff(dir: string, node: string = process.execPath): BrowserHandoff {
  const script = join(dir, "browser-handoff.mjs");
  const list = join(dir, "browser-opened.txt");
  for (const path of [node, script, list]) {
    if (path.includes('"')) throw new Error(`the browser hand-off cannot quote a path holding a double quote: ${path}`);
  }
  writeFileSync(script, BROWSER_HANDOFF_SCRIPT);
  writeFileSync(list, "");
  return {
    browser: `"${node}" "${script}" "${list}"`,
    opened: () =>
      readFileSync(list, "utf8")
        .split("\n")
        .filter((url) => url !== ""),
  };
}
