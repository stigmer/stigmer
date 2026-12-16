/**
 * The pull request body a catalogue refresh opens: what the sync added,
 * updated and removed, the new plugins a person may add, and the decisions
 * the report asks for; pure over the report, the audit and the pin file
 * before and after.
 *
 * `npm run refresh-body -w @stigmer/plugins -- --audit <dir> --before <vendor.json> --run-url <url>`
 * prints it, reading `audit.md` and `audit.json` from the audit's output
 * directory and the pins after from the tree. The refresh lane runs this
 * after the audit and the sync, and hands the text to `gh pr create` or
 * `gh pr edit`.
 *
 * A body is for the maintainer who merges, and a merge that deletes a
 * plugin has to say so: the moves are read from the pin file's rows, where
 * a deletion is a row that is gone, not from a list of touched paths, where
 * it looks like an edit. Removals come first, each with the audit's reason.
 * A reason quotes what a vendor's server answered, and a new plugin's line
 * its vendor's description, so both are cut to a line and sit inside code,
 * where a mention notifies nobody and "fixes #1" closes nothing
 * (`../lib/vendor-text.ts`).
 *
 * Then the report's sections a person acts on (the summary and the
 * exclusions by rule, the rule-5 flags, the endpoints to author, the login
 * servers that refuse registration, the data-quality flags). It leaves out
 * the per-catalogue tables, which run to hundreds of rows and live in the
 * run's artifacts. GitHub caps a body at 65,536 characters; the new-plugins
 * list is the one part that grows with a vendor's catalogue, so it is the
 * one cut to fit, and says how many it left out.
 *
 * The section headings are the report's own (`audit/report.ts`); a heading
 * that is not found is not an error, because a run may have nothing under
 * it, and the body says which sections it found.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { comparePaths } from "@stigmer/plugin-package";

import type { AuditRun } from "../audit/report.js";
import { CATALOGUE_ROOT, pluginFolders } from "../lib/catalogue-tree.js";
import { readVendorPins, VENDOR_PINS_FILE, type VendorPins, type VendorPluginRow } from "../lib/vendor-pins.js";
import { codeSpan, oneLine } from "../lib/vendor-text.js";
import { type Candidate, pinsFromAudit, type SkippedEntry, whyNotVendored } from "./plan.js";

/** The report headings a body carries, in the order they appear in it. */
export const BODY_SECTIONS: readonly string[] = [
  "## Summary",
  "## Rule 5 flags: excluded on a word, for you to move",
  "## Endpoints to author",
  "## Login servers that refuse dynamic registration (rule 6)",
  "## Data-quality flags",
];

/** GitHub's cap on a pull request body, in characters. */
const BODY_LIMIT = 65_536;
/** How much of a vendor's description a line shows. */
const DESCRIPTION_LIMIT = 160;
/** How much of a removal's reason a line shows; the whole of it is in the run's `audit.md`. */
const REASON_LIMIT = 300;

export interface RefreshBodyInput {
  /** The audit report (`audit.md`) as text. */
  readonly report: string;
  /** The same audit as data (`audit.json`). */
  readonly audit: AuditRun;
  /** The pin file the sync started from. */
  readonly before: VendorPins;
  /** The pin file the sync wrote. */
  readonly after: VendorPins;
  /** The folders Stigmer authors. */
  readonly authored: ReadonlySet<string>;
  /** The workflow run's URL, where the full report is an artifact. */
  readonly runUrl: string;
}

export function renderRefreshBody({ report, audit, before, after, authored, runUrl }: RefreshBodyInput): string {
  const carriedBefore = new Map(before.plugins.map((row) => [row.name, row]));
  const carriedAfter = new Map(after.plugins.map((row) => [row.name, row]));
  const added = after.plugins.filter((row) => !carriedBefore.has(row.name));
  const updated = after.plugins.filter((row) => moved(carriedBefore.get(row.name), row));
  const removed = before.plugins.filter((row) => !carriedAfter.has(row.name));
  // Judged as the sync judged, over everything carried on either side: what is left is what nobody carries.
  const { candidates, skipped } = pinsFromAudit(audit, { ...before, plugins: [...before.plugins, ...added], struck: after.struck }, { authored });

  const head = [
    "Weekly catalogue refresh: the audit at the vendors' current commits, and the sync of the plugins we carry that still pass the rubric. Curation is this merge; the per-catalogue tables and every probe's evidence are the run's artifacts.",
    "",
    `Run: ${runUrl}`,
    "",
    "## What moved in the catalogue",
    "",
    ...renderMoves(added, updated, removed, (row) => whyRemoved(audit, after, skipped, row)),
  ].join("\n");

  const sections = splitSections(report);
  const decisions = BODY_SECTIONS.flatMap((heading) => {
    const body = sections.get(heading);
    return body === undefined ? [] : [`${heading}\n\n${body.trim()}`];
  });

  const fixed = [head, ...decisions].join("\n\n").length;
  return `${[head, renderCandidates(candidates, BODY_LIMIT - fixed), ...decisions].join("\n\n").trim()}\n`;
}

/** Whether a row carried before is not the same row now; a row that was not there is an addition, not an update. */
function moved(before: VendorPluginRow | undefined, after: VendorPluginRow): boolean {
  if (before === undefined) return false;
  return before.digest !== after.digest || before.source !== after.source || before.path !== after.path || before.licence !== after.licence;
}

function renderMoves(added: readonly VendorPluginRow[], updated: readonly VendorPluginRow[], removed: readonly VendorPluginRow[], why: (row: VendorPluginRow) => string): readonly string[] {
  const group = (title: string, rows: readonly VendorPluginRow[], line: (row: VendorPluginRow) => string): readonly string[] =>
    rows.length === 0 ? [] : [`### ${title} (${rows.length})\n\n${[...rows].sort((a, b) => comparePaths(a.name, b.name)).map(line).join("\n")}`];
  const name = (row: VendorPluginRow): string => `- \`${row.name}\` (\`${row.source}\`)`;
  const groups = [...group("Removed", removed, (row) => `${name(row)}: ${codeSpan(why(row), REASON_LIMIT)}`), ...group("Updated", updated, name), ...group("Added", added, name)];
  return groups.length === 0 ? ["No vendored plugin moved."] : [groups.join("\n\n")];
}

/** A strike's own reason when a person struck it, else what the audit found. */
function whyRemoved(audit: AuditRun, after: VendorPins, skipped: readonly SkippedEntry[], row: VendorPluginRow): string {
  const strike = after.struck.find((candidate) => candidate.source === row.source && candidate.name === row.name);
  return strike === undefined ? whyNotVendored(audit, skipped, row.source, row.name) : `struck: ${strike.reason}`;
}

/** The candidates one per line in a fenced block, as many as `budget` characters hold. */
function renderCandidates(candidates: readonly Candidate[], budget: number): string {
  const heading = `## New plugins that pass, not added (${candidates.length})`;
  if (candidates.length === 0) return `${heading}\n\nNone.`;
  const intro = 'To carry one, sync from this run\'s `audit.json` with `--add <source>/<name>` in a pull request of its own (`plugins/README.md`, "How a plugin joins the catalogue").';
  const render = (lines: readonly string[]): string => {
    const left = candidates.length - lines.length;
    return [heading, "", intro, "", "```text", ...lines, "```", ...(left > 0 ? ["", `${left} more are in the run's \`audit.md\`.`] : [])].join("\n");
  };
  // What joins the parts and ends the body, on top of the parts themselves.
  const separators = 8;
  const lines = candidates.map(renderCandidate);
  while (lines.length > 0 && render(lines).length + separators > budget) lines.pop();
  return render(lines);
}

/** `source/name  description` on one line; it starts with a name, so no vendor text can close the fence. */
function renderCandidate({ source, name, description }: Candidate): string {
  return `${source}/${name}  ${oneLine(description, DESCRIPTION_LIMIT)}`.trimEnd();
}

/** The report cut at its `##` headings: heading to the text under it. */
function splitSections(report: string): ReadonlyMap<string, string> {
  const sections = new Map<string, string>();
  let heading: string | undefined;
  let lines: string[] = [];
  const flush = (): void => {
    if (heading !== undefined) sections.set(heading, lines.join("\n"));
  };
  for (const line of report.split("\n")) {
    if (line.startsWith("## ")) {
      flush();
      heading = line.trimEnd();
      lines = [];
    } else if (heading !== undefined) {
      lines.push(line);
    }
  }
  flush();
  return sections;
}

if (process.argv[1] !== undefined && import.meta.url === new URL(process.argv[1], "file://").href) {
  const { values } = parseArgs({
    options: { audit: { type: "string" }, before: { type: "string" }, "run-url": { type: "string", default: "" } },
    strict: true,
  });
  if (values.audit === undefined || values.before === undefined) throw new Error("--audit <dir> and --before <vendor.json> are required");
  const after = readVendorPins(join(CATALOGUE_ROOT, VENDOR_PINS_FILE));
  const vendored = new Set(after.plugins.map((row) => row.name));
  process.stdout.write(
    renderRefreshBody({
      report: readFileSync(join(values.audit, "audit.md"), "utf8"),
      audit: JSON.parse(readFileSync(join(values.audit, "audit.json"), "utf8")) as AuditRun,
      before: readVendorPins(values.before),
      after,
      authored: new Set(pluginFolders(CATALOGUE_ROOT).filter((name) => !vendored.has(name))),
      runUrl: values["run-url"],
    }),
  );
}
