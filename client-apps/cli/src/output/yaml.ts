// The one YAML writer for everything the CLI prints with `-o yaml`.
//
// What `get -o yaml` prints is a file people edit and apply again
// (docs/resources.mdx teaches exactly that), so long text comes out the way
// it was written: no line is broken at a width, and a multi-line string is a
// literal `|` block, each of its lines as the author typed it. With the yaml
// library's defaults a three-paragraph instruction comes back as a folded
// `>-` block, its long lines broken mid-sentence and every blank line
// doubled; it parses to the same value, but its first diff is the whole
// paragraph.
//
// The SDK's manifest writer (sdk/typescript/src/manifest/serialize.ts) makes
// the same choice for the same reason. The CLI's own config file is not
// output and keeps its own writer (config/config.ts).

import { stringify } from "yaml";

/** Never wrap, and print multi-line strings as literal blocks. */
const READABLE_YAML = { lineWidth: 0, blockQuote: "literal" } as const;

/** Render a value as YAML a person can edit and apply again. */
export function renderYaml(value: unknown): string {
  return stringify(value, READABLE_YAML);
}
