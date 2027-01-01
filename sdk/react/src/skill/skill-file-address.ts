// A skill file's place in an address: `?file=<path>` names the file and
// `#L12-L20` (or `#L12`) its picked lines, so a link to lines opens where it
// points on the console's page, the desktop app's and any host's alike. Pure:
// each host reads and writes its own address with these. `?compare=2..3`
// names two versions compared, each by its number or the start of its hash.

import type { SkillFileAddress } from "./SkillPackageViewer.js";

const LINES = /^#L(\d+)(?:-L(\d+))?$/;

/**
 * The file and lines an address names: its `file` query value and its hash.
 * `undefined` when it names no file; lines out of order are put in order.
 */
export function readSkillFileAddress(file: string | null, hash: string): SkillFileAddress | undefined {
  if (file === null || file === "") return undefined;
  const match = LINES.exec(hash);
  if (match === null) return { path: file };
  const a = Number(match[1]);
  const b = match[2] !== undefined ? Number(match[2]) : a;
  if (a < 1 || b < 1) return { path: file };
  return { path: file, lines: { from: Math.min(a, b), to: Math.max(a, b) } };
}

/** The hash that names an address's lines: `#L12-L20`, `#L12`, or `""` for none. */
export function skillFileAddressHash(address: SkillFileAddress): string {
  const lines = address.lines;
  if (lines === undefined) return "";
  return lines.from === lines.to ? `#L${lines.from}` : `#L${lines.from}-L${lines.to}`;
}

/** Two versions compared, as an address names them: each a version's number, or the start of its hash where it has none. */
export interface SkillCompareAddress {
  readonly from: string;
  readonly to: string;
}

const COMPARE = /^([0-9a-f]+)\.\.([0-9a-f]+)$/i;

/** The versions a `compare` query value names (`2..3`); `null` when it names none. */
export function readSkillCompareAddress(value: string | null): SkillCompareAddress | null {
  const match = value === null ? null : COMPARE.exec(value);
  return match === null ? null : { from: match[1]!.toLowerCase(), to: match[2]!.toLowerCase() };
}

/** The `compare` query value that names two versions: `2..3`. */
export function skillCompareParam(address: SkillCompareAddress): string {
  return `${address.from}..${address.to}`;
}
