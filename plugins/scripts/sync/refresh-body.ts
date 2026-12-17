/**
 * The pull request body a catalogue refresh opens: what the sync added,
 * updated and removed, the added plugins that run code, and the decisions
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
 * A reason quotes what a vendor's server answered, so it is cut to a line
 * and sits inside code,
 * where a mention notifies nobody and "fixes #1" closes nothing
 * (`../lib/vendor-text.ts`).
 *
 * A plugin joins with nobody asked, and its hooks run on users' tool calls
 * and its scripts in their sandboxes, so the added ones that carry either
 * are listed apart with what they carry: the part of a refresh a person
 * reads before the merge.
 *
 * Then the report's sections a person acts on (the summary and the
 * exclusions by rule, the rule-5 flags, the endpoints to author, the login
 * servers that refuse registration, the data-quality flags). It leaves out
 * the per-catalogue tables, which run to hundreds of rows and live in the
 * run's artifacts. GitHub caps a body at 65,536 characters; the list of
 * added plugins is the part that grows with a vendor's catalogue, so it is
 * the one cut to fit, and says how many it left out (the pin file's diff
 * has them all).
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
import { listTree } from "./tree.js";
import { readVendorPins, VENDOR_PINS_FILE, type VendorPins, type VendorPluginRow } from "../lib/vendor-pins.js";
import { codeSpan } from "../lib/vendor-text.js";
import { pinsFromAudit, type SkippedEntry, whyNotVendored } from "./plan.js";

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
/** How much of a removal's reason a line shows; the whole of it is in the run's `audit.md`. */
const REASON_LIMIT = 300;
/** How many of an added plugin's scripts its line names. */
const SCRIPTS_SHOWN = 3;
/** How many added plugins that run code the body lists; each line is at most a few hundred characters, so this many stays well under the cap. */
const CODE_LINES_SHOWN = 100;
/** Files a plugin runs, by extension, beside any file marked executable. */
const SCRIPT_EXTENSIONS: ReadonlySet<string> = new Set([
  "sh", "bash", "zsh", "fish", "py", "ipynb", "r", "js", "mjs", "cjs", "jsx", "ts", "mts", "cts", "tsx", "rb", "pl", "php", "lua", "go", "ps", "ps1", "bat", "cmd",
]);

/** A file of an added plugin's folder, as the tree lister gives it. */
export interface AddedFile {
  readonly path: string;
  readonly executable: boolean;
}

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
  /** The files of each added plugin's folder, by name; a plugin with none listed carries none. */
  readonly addedFiles?: ReadonlyMap<string, readonly AddedFile[]>;
}

export function renderRefreshBody({ report, audit, before, after, authored, runUrl, addedFiles = new Map() }: RefreshBodyInput): string {
  const carriedBefore = new Map(before.plugins.map((row) => [row.name, row]));
  const carriedAfter = new Map(after.plugins.map((row) => [row.name, row]));
  const added = after.plugins.filter((row) => !carriedBefore.has(row.name));
  const updated = after.plugins.filter((row) => moved(carriedBefore.get(row.name), row));
  const removed = before.plugins.filter((row) => !carriedAfter.has(row.name));
  // Judged as the sync judged, for why a removed row left.
  const { skipped } = pinsFromAudit(audit, { ...before, struck: after.struck }, { authored });

  const head = [
    "Weekly catalogue refresh: the audit at the vendors' current commits, and the sync of every plugin that passes the rubric, the ones new to the vendors' catalogues included. The per-catalogue tables and every probe's evidence are the run's artifacts.",
    "",
    `Run: ${runUrl}`,
    "",
    "## What moved in the catalogue",
    "",
  ].join("\n");

  const sections = splitSections(report);
  const decisions = BODY_SECTIONS.flatMap((heading) => {
    const body = sections.get(heading);
    return body === undefined ? [] : [`${heading}\n\n${body.trim()}`];
  });

  const code = renderRunsCode(added, audit, addedFiles);
  const fixed = [head, code, ...decisions].join("\n\n").length;
  const moves = renderMoves(added, updated, removed, (row) => whyRemoved(audit, after, skipped, row), BODY_LIMIT - fixed);
  return `${[`${head}\n${moves}`, code, ...decisions].join("\n\n").trim()}\n`;
}

/** Each added plugin with hooks or scripts, and what it carries; the reader's hook events come from the audit, the scripts from the folder. */
function renderRunsCode(added: readonly VendorPluginRow[], audit: AuditRun, addedFiles: ReadonlyMap<string, readonly AddedFile[]>): string {
  const heading = "## Added plugins that run code";
  const lines: string[] = [];
  for (const row of [...added].sort((a, b) => comparePaths(a.name, b.name))) {
    const judged = audit.verdicts.entries.find((entry) => entry.entry.source.name === row.source && entry.entry.name === row.name);
    const hooks = judged?.entry.read.ok === true ? judged.entry.read.hookEvents : [];
    const scripts = (addedFiles.get(row.name) ?? []).filter(isScript).map((file) => file.path).sort(comparePaths);
    if (hooks.length === 0 && scripts.length === 0) continue;
    const parts = [
      ...(hooks.length > 0 ? [`hooks on ${hooks.join(", ")}`] : []),
      ...(scripts.length > 0 ? [`scripts ${scripts.slice(0, SCRIPTS_SHOWN).join(", ")}${scripts.length > SCRIPTS_SHOWN ? ` and ${scripts.length - SCRIPTS_SHOWN} more` : ""}`] : []),
    ];
    lines.push(`- \`${row.name}\` (\`${row.source}\`): ${codeSpan(parts.join("; "), REASON_LIMIT)}`);
  }
  if (lines.length === 0) return `${heading}\n\nNone: no added plugin carries a hook or a script.`;
  const left = lines.length - CODE_LINES_SHOWN;
  const more = left > 0 ? `\n\n${left} more are not listed here; read their folders in the diff.` : "";
  return `${heading} (${lines.length})\n\nRead these before the merge: a hook runs on users' tool calls, a script in their sandboxes.\n\n${lines.slice(0, CODE_LINES_SHOWN).join("\n")}${more}`;
}

function isScript(file: AddedFile): boolean {
  const name = file.path.split("/").pop() ?? "";
  const dot = name.lastIndexOf(".");
  return file.executable || (dot > 0 && SCRIPT_EXTENSIONS.has(name.slice(dot + 1).toLowerCase()));
}

/** Whether a row carried before is not the same row now; a row that was not there is an addition, not an update. */
function moved(before: VendorPluginRow | undefined, after: VendorPluginRow): boolean {
  if (before === undefined) return false;
  return before.digest !== after.digest || before.source !== after.source || before.path !== after.path || before.licence !== after.licence;
}

/** The three groups, the added list cut to what `budget` characters hold. */
function renderMoves(added: readonly VendorPluginRow[], updated: readonly VendorPluginRow[], removed: readonly VendorPluginRow[], why: (row: VendorPluginRow) => string, budget: number): string {
  const byName = (rows: readonly VendorPluginRow[]): readonly VendorPluginRow[] => [...rows].sort((a, b) => comparePaths(a.name, b.name));
  const group = (title: string, count: number, lines: readonly string[], more = ""): readonly string[] =>
    count === 0 ? [] : [`### ${title} (${count})\n\n${lines.join("\n")}${more}`];
  const name = (row: VendorPluginRow): string => `- \`${row.name}\` (\`${row.source}\`)`;
  const fixed = [...group("Removed", removed.length, byName(removed).map((row) => `${name(row)}: ${codeSpan(why(row), REASON_LIMIT)}`)), ...group("Updated", updated.length, byName(updated).map(name))];
  const addedLines = byName(added).map(name);
  const render = (lines: readonly string[]): string => {
    const left = added.length - lines.length;
    const groups = [...fixed, ...group("Added", added.length, lines, left > 0 ? `\n\n${left} more are in \`plugins/vendor.json\`'s diff.` : "")];
    return groups.length === 0 ? "No vendored plugin moved." : groups.join("\n\n");
  };
  // What joins the parts and ends the body, on top of the parts themselves.
  const separators = 8;
  while (addedLines.length > 0 && render(addedLines).length + separators > budget) addedLines.pop();
  return render(addedLines);
}

/** A strike's own reason when a person struck it, else what the audit found. */
function whyRemoved(audit: AuditRun, after: VendorPins, skipped: readonly SkippedEntry[], row: VendorPluginRow): string {
  const strike = after.struck.find((candidate) => candidate.source === row.source && candidate.name === row.name);
  return strike === undefined ? whyNotVendored(audit, skipped, row.source, row.name) : `struck: ${strike.reason}`;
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
  const before = readVendorPins(values.before);
  const vendored = new Set(after.plugins.map((row) => row.name));
  const carriedBefore = new Set(before.plugins.map((row) => row.name));
  const addedFiles = new Map(after.plugins.filter((row) => !carriedBefore.has(row.name)).map((row) => [row.name, listTree(join(CATALOGUE_ROOT, row.name))]));
  process.stdout.write(
    renderRefreshBody({
      report: readFileSync(join(values.audit, "audit.md"), "utf8"),
      audit: JSON.parse(readFileSync(join(values.audit, "audit.json"), "utf8")) as AuditRun,
      before,
      after,
      authored: new Set(pluginFolders(CATALOGUE_ROOT).filter((name) => !vendored.has(name))),
      runUrl: values["run-url"],
      addedFiles,
    }),
  );
}
