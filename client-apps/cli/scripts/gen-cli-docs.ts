// gen-cli-docs generates MDX reference documentation for every stigmer CLI
// command by walking the commander command tree. Output is committed to
// docs/cli/commands/ and
// verified for freshness in CI via `make gen-cli-docs-check`.
//
// Each command has a hand-written enrichment template (client-apps/cli/docs/
// commands/<name>.mdx) that controls the page layout and prose. The generator
// injects auto-generated sections (usage syntax, flag tables, subcommands) at
// marked insertion points so flags stay in lockstep with the source. Commands
// without an enrichment fall back to a generated default page.
//
// Template prose is pasted verbatim and then prose-wrapped by Prettier, so
// every inline code span in a template must open and close on one line: a
// span wrapped across lines is read by Prettier's MDX mode as block syntax,
// the paragraph splits, and the site build fails on an unclosed span or a
// bare <placeholder>. checkEnrichment refuses such a template before any
// page is written.
//
// Enrichment markers:
//
//   {/* AUTO_USAGE */}        — replaced with ## Usage + syntax code block
//   {/* AUTO_FLAGS */}        — replaced with ## Options + flags table
//   {/* AUTO_GLOBAL_FLAGS */} — replaced with ## Global Flags + flags table
//   {/* AUTO_SUBCOMMANDS */}  — replaced with ## Subcommands + inline docs
//
// Usage:
//
//   tsx scripts/gen-cli-docs.ts --output ../../docs/cli/commands/
//
// Run via `make gen-cli-docs`, which also formats the output with prettier.

import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Command, Option } from "commander";
import { buildProgram } from "../src/program.js";
import {
  commandPath,
  documentedCommands,
  helpExamples,
  helpGroupOf,
  registeredArguments,
  visibleSubcommands,
} from "../src/command-tree.js";
import { HELP_GROUPS, type HelpGroup } from "../src/commands/help.js";
import { flagDescription } from "../src/flag-description.js";

// ---------------------------------------------------------------------------
// Command grouping
// ---------------------------------------------------------------------------
//
// A top-level command's group is its help group (`helpGroup`, declared in
// src/commands/help.ts), so the reference and `stigmer --help` cannot
// disagree. HELP_GROUPS orders the sidebar and the index page. A visible
// command with no group fails generation loudly (see resolveGroup) rather than
// dropping out of the docs.

type GroupId = HelpGroup;
const groupOrder = HELP_GROUPS;

// The command pages' address on the site. Links between them are written
// whole: the index page is the folder's own page, served at this address, so
// a relative `./auth` written there resolves one folder up, to
// /docs/cli/auth, which serves nothing.
const COMMANDS_URL = "/docs/cli/commands";

// sectionHeaderRe matches terminal-style UPPERCASE section headers found in
// command descriptions (e.g. "USAGE FORMS:", "ENVIRONMENT VARIABLES:").
const sectionHeaderRe = /^([A-Z][A-Z0-9]+(?: [A-Za-z0-9]+)*):\s*$/;

// angleBracketRe matches bare CLI placeholder tokens like <id>, <agent-ref>,
// <name-or-id> that MDX would otherwise parse as JSX elements.
const angleBracketRe = /<([a-zA-Z][a-zA-Z0-9_-]*)>/g;

interface FlagDoc {
  name: string;
  shorthand: string;
  type: string;
  defaultValue: string;
  usage: string;
}

// ---------------------------------------------------------------------------
// Command-tree introspection (the walker itself is src/command-tree.ts)
// ---------------------------------------------------------------------------

function shortDescription(cmd: Command): string {
  return cmd.summary() || cmd.description();
}

function resolveGroup(cmd: Command): GroupId {
  const group = HELP_GROUPS.find((name) => name === helpGroupOf(cmd));
  if (group === undefined) {
    throw new Error(
      `command "${cmd.name()}" has no help group. Give it one in src/commands/help.ts COMMAND_GROUPS ` +
        `(or mark the command hidden) so it is documented intentionally.`,
    );
  }
  return group;
}

/**
 * Refuses a page that leaves out one of its commands' help examples: each
 * example's line (src/commands/help.ts) must be a whole line of the page's
 * template (a line continued with a backslash counts up to it),
 * whose hand-written Examples section explains it, so help and the page
 * cannot drift.
 */
export function checkPageExamples(cmd: Command, page: string, path: string): void {
  const lines = new Set(page.split("\n").map((line) => line.trim().replace(/\s*\\$/, "")));
  const missing = [cmd, ...descendants(cmd)]
    .flatMap((command) => helpExamples(command))
    .filter((example) => !lines.has(example.run))
    .map((example) => example.run);
  if (missing.length > 0) {
    throw new Error(`page ${path} is missing help examples of \`${commandPath(cmd)}\`; add each line to its Examples:\n  ${missing.join("\n  ")}`);
  }
}

function descendants(cmd: Command): Command[] {
  return visibleSubcommands(cmd).flatMap((sub) => [sub, ...descendants(sub)]);
}

function groupCommands(program: Command): Map<GroupId, Command[]> {
  const grouped = new Map<GroupId, Command[]>();
  for (const cmd of documentedCommands(program)) {
    const group = resolveGroup(cmd);
    const bucket = grouped.get(group) ?? [];
    bucket.push(cmd);
    grouped.set(group, bucket);
  }
  for (const bucket of grouped.values()) {
    bucket.sort((a, b) => a.name().localeCompare(b.name()));
  }
  return grouped;
}

// ---------------------------------------------------------------------------
// Flag collection
// ---------------------------------------------------------------------------

// The user-facing long flag name without dashes (e.g. "file", "no-web"). For a
// negated option (--no-web) commander reports `long` as "--no-web", which is the
// flag a user actually types, so we render it verbatim.
function flagLongName(option: Option): string {
  if (option.long) return option.long.replace(/^--/, "");
  if (option.short) return option.short.replace(/^-/, "");
  return option.name();
}

function flagType(option: Option): string {
  if (option.negate) return "bool";
  const takesValue = option.required || option.optional;
  if (!takesValue) return "bool";
  if (option.variadic) return "stringArray";
  return "string";
}

function flagDefault(option: Option): string {
  const value = option.defaultValue;
  if (value === undefined || value === null) return "";
  if (typeof value === "boolean") return value ? "true" : "";
  if (Array.isArray(value)) return value.length > 0 ? value.join(",") : "";
  if (typeof value === "number") return value === 0 ? "" : String(value);
  const str = String(value);
  return str === "" || str === "[]" ? "" : str;
}

function isDocumentedOption(option: Option): boolean {
  if (option.hidden) return false;
  const long = option.long ?? "";
  return long !== "--help" && long !== "--version";
}

function toFlagDoc(option: Option): FlagDoc {
  return {
    name: flagLongName(option),
    shorthand: option.short ?? "",
    type: flagType(option),
    defaultValue: flagDefault(option),
    usage: flagDescription(option),
  };
}

function collectGlobalFlags(program: Command): FlagDoc[] {
  return sortFlags(program.options.filter(isDocumentedOption).map(toFlagDoc));
}

function collectLocalFlags(cmd: Command): FlagDoc[] {
  return sortFlags(cmd.options.filter(isDocumentedOption).map(toFlagDoc));
}

function sortFlags(flags: FlagDoc[]): FlagDoc[] {
  return [...flags].sort((a, b) => a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------------------
// Usage line
// ---------------------------------------------------------------------------

function usageLine(cmd: Command): string {
  let line = commandPath(cmd);
  for (const arg of registeredArguments(cmd)) {
    const name = arg.variadic ? `${arg.name()}...` : arg.name();
    line += arg.required ? ` <${name}>` : ` [${name}]`;
  }
  if (collectLocalFlags(cmd).length > 0) {
    line += " [flags]";
  }
  return line;
}

// ---------------------------------------------------------------------------
// Auto-generated section renderers (for enrichment marker replacement)
// ---------------------------------------------------------------------------

function renderAutoUsage(cmd: Command): string {
  return `## Usage\n\n\`\`\`bash\n${usageLine(cmd)}\n\`\`\``;
}

function renderAutoFlags(cmd: Command): string {
  const flags = collectLocalFlags(cmd);
  if (flags.length === 0) return "";
  return `## Options\n\n${flagsTable(flags)}`.trimEnd();
}

function renderAutoGlobalFlags(globalFlags: FlagDoc[]): string {
  if (globalFlags.length === 0) return "";
  return `## Global Flags\n\n${flagsTable(globalFlags)}`.trimEnd();
}

function renderAutoSubcommands(cmd: Command): string {
  const subs = visibleSubcommands(cmd);
  if (subs.length === 0) return "";
  let out = "## Subcommands\n\n";
  for (const sub of subs) {
    out += renderSubcommand(sub);
  }
  return out.trimEnd();
}

function renderSubcommand(sub: Command): string {
  let out = `### ${commandPath(sub)}\n\n`;
  // An older name a script may still type (`routine fires` for `routine
  // history`) is named under the heading, as help names it beside the command.
  for (const alias of sub.aliases()) out += `Also: \`${commandPath(sub).replace(/\S+$/, alias)}\`\n\n`;
  const description = sub.description() || sub.summary();
  if (description !== "") {
    out += `${formatLongDescription(description)}\n\n`;
  }
  out += `\`\`\`bash\n${usageLine(sub)}\n\`\`\`\n\n`;
  const flags = collectLocalFlags(sub);
  if (flags.length > 0) {
    out += `${flagsTable(flags)}\n`;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Page rendering — individual command pages
// ---------------------------------------------------------------------------

export function renderEnrichedPage(cmd: Command, globalFlags: FlagDoc[], enrichment: string): string {
  const replaced = enrichment
    .split("{/* AUTO_USAGE */}")
    .join(renderAutoUsage(cmd))
    .split("{/* AUTO_FLAGS */}")
    .join(renderAutoFlags(cmd))
    .split("{/* AUTO_GLOBAL_FLAGS */}")
    .join(renderAutoGlobalFlags(globalFlags))
    .split("{/* AUTO_SUBCOMMANDS */}")
    .join(renderAutoSubcommands(cmd));
  return frontmatter(commandPath(cmd), shortDescription(cmd)) + replaced.trim() + "\n";
}

export function renderDefaultPage(cmd: Command, globalFlags: FlagDoc[]): string {
  let out = frontmatter(commandPath(cmd), shortDescription(cmd));

  const description = cmd.description() || cmd.summary();
  if (description !== "") {
    out += `${formatLongDescription(description)}\n\n`;
  }

  out += `## Usage\n\n\`\`\`bash\n${usageLine(cmd)}\n\`\`\`\n\n`;

  const localFlags = collectLocalFlags(cmd);
  if (localFlags.length > 0) {
    out += `## Options\n\n${flagsTable(localFlags)}\n`;
  }
  if (globalFlags.length > 0) {
    out += `## Global Flags\n\n${flagsTable(globalFlags)}\n`;
  }

  const subs = visibleSubcommands(cmd);
  if (subs.length > 0) {
    out += "## Subcommands\n\n";
    for (const sub of subs) {
      out += renderSubcommand(sub);
    }
  }

  out += `## See also\n\n- [Command Reference](${COMMANDS_URL}) — all available commands\n`;
  return out;
}

// ---------------------------------------------------------------------------
// Page rendering — commands index page
// ---------------------------------------------------------------------------

export function renderIndexPage(grouped: Map<GroupId, Command[]>, globalFlags: FlagDoc[]): string {
  let out = frontmatter("Command Reference", "Complete reference for all stigmer CLI commands.");
  out += "Complete reference for all `stigmer` CLI commands, organized by category.\n\n";

  for (const gid of groupOrder) {
    const cmds = grouped.get(gid);
    if (cmds === undefined || cmds.length === 0) continue;
    out += `## ${gid}\n\n`;
    out += "| Command | Description |\n";
    out += "|---------|-------------|\n";
    for (const cmd of cmds) {
      out += `| [\`${commandPath(cmd)}\`](${COMMANDS_URL}/${cmd.name()}) | ${escapeTable(shortDescription(cmd))} |\n`;
    }
    out += "\n";
  }

  if (globalFlags.length > 0) {
    out += "## Global Flags\n\n";
    out += "These flags are available on every command. `--org`, `--debug` and `--standalone` may be written before or after the command; `--api-key` goes before it.\n\n";
    out += `${flagsTable(globalFlags)}\n`;
  }

  return out;
}

// ---------------------------------------------------------------------------
// Section writers
// ---------------------------------------------------------------------------

function frontmatter(title: string, description: string): string {
  return (
    "---\n" +
    `title: ${escapeYAML(title)}\n` +
    `description: ${escapeYAML(description)}\n` +
    "---\n\n" +
    "{/* Auto-generated by gen-cli-docs. Do not edit manually. */}\n" +
    "{/* To enrich this page, edit the template in client-apps/cli/docs/commands/ */}\n\n"
  );
}

function flagsTable(flags: FlagDoc[]): string {
  let out = "| Flag | Type | Default | Description |\n";
  out += "|------|------|---------|-------------|\n";
  for (const flag of flags) {
    out += `| ${formatFlagName(flag)} | \`${flag.type}\` | ${formatDefault(flag)} | ${escapeTable(flag.usage)} |\n`;
  }
  return out;
}

function formatFlagName(flag: FlagDoc): string {
  let name = `\`--${flag.name}\``;
  if (flag.shorthand !== "") {
    name += `, \`${flag.shorthand}\``;
  }
  return name;
}

function formatDefault(flag: FlagDoc): string {
  if (flag.defaultValue === "") return "";
  if (flag.type === "bool" && flag.defaultValue === "false") return "";
  return `\`${flag.defaultValue}\``;
}

// ---------------------------------------------------------------------------
// Text formatting
// ---------------------------------------------------------------------------

// formatLongDescription converts terminal-formatted descriptions to web-friendly
// markdown: UPPERCASE SECTION: headers become ### headings, two-space leading
// indentation is stripped, and the result is MDX-escaped.
function formatLongDescription(input: string): string {
  const trimmed = input.trim();
  if (trimmed === "") return "";

  const result: string[] = [];
  for (const rawLine of trimmed.split("\n")) {
    const header = sectionHeaderRe.exec(rawLine)?.[1];
    if (header !== undefined) {
      result.push("", `### ${toTitleCase(header)}`, "");
      continue;
    }
    const line = rawLine.startsWith("  ") ? rawLine.slice(2) : rawLine;
    result.push(line);
  }

  return escapeMDX(collapseBlankLines(result.join("\n").trim()));
}

function collapseBlankLines(input: string): string {
  const out: string[] = [];
  let prevBlank = false;
  for (const line of input.split("\n")) {
    const blank = line.trim() === "";
    if (blank && prevBlank) continue;
    out.push(line);
    prevBlank = blank;
  }
  return out.join("\n");
}

function toTitleCase(input: string): string {
  return input
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word.length > 0)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

// ---------------------------------------------------------------------------
// Escaping
// ---------------------------------------------------------------------------

function escapeYAML(value: string): string {
  if (/[:#{}[\]&*!|>'"@`]/.test(value)) {
    return `"${value.replace(/"/g, '\\"')}"`;
  }
  return value;
}

function escapeTable(value: string): string {
  return escapeMDX(value.replace(/\|/g, "\\|"));
}

// escapeMDX makes prose safe for MDX by escaping characters the compiler would
// otherwise parse as JSX or markdown would parse as formatting. Bare
// <placeholder> tokens are wrapped in backticks; outside backtick spans, angle
// brackets and curly braces are backslash-escaped, and underscores are escaped
// so identifiers like `run_`/`agt_` do not form accidental emphasis spans.
function escapeMDX(value: string): string {
  const wrapped = value.replace(angleBracketRe, "`<$1>`");

  let out = "";
  let inCode = false;
  for (const char of wrapped) {
    if (char === "`") {
      inCode = !inCode;
      out += "`";
    } else if (!inCode && char === "<") {
      out += "\\<";
    } else if (!inCode && char === "{") {
      out += "\\{";
    } else if (!inCode && char === "}") {
      out += "\\}";
    } else if (!inCode && char === "_") {
      out += "\\_";
    } else {
      out += char;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// meta.json (Fumadocs sidebar)
// ---------------------------------------------------------------------------

export function renderMetaJSON(grouped: Map<GroupId, Command[]>): string {
  const pages: string[] = ["index"];
  for (const gid of groupOrder) {
    const cmds = grouped.get(gid);
    if (cmds === undefined || cmds.length === 0) continue;
    pages.push(`---${gid}---`);
    for (const cmd of cmds) {
      pages.push(cmd.name());
    }
  }
  return `${JSON.stringify({ title: "Commands", pages }, null, 2)}\n`;
}

// ---------------------------------------------------------------------------
// Generation entry point
// ---------------------------------------------------------------------------

export interface GenerateResult {
  enriched: number;
  defaulted: number;
}

export function generate(outputDir: string, enrichmentsDir: string, program: Command = buildProgram()): GenerateResult {
  mkdirSync(outputDir, { recursive: true });

  const globalFlags = collectGlobalFlags(program);
  const grouped = groupCommands(program);

  let enriched = 0;
  let defaulted = 0;
  for (const cmd of documentedCommands(program)) {
    const enrichment = readEnrichment(enrichmentsDir, cmd.name());
    if (enrichment !== undefined) checkPageExamples(cmd, enrichment, join(enrichmentsDir, `${cmd.name()}.mdx`));
    const content =
      enrichment !== undefined ? renderEnrichedPage(cmd, globalFlags, enrichment) : renderDefaultPage(cmd, globalFlags);
    writeFileSync(join(outputDir, `${cmd.name()}.mdx`), content);
    if (enrichment !== undefined) enriched++;
    else defaulted++;
  }

  writeFileSync(join(outputDir, "index.mdx"), renderIndexPage(grouped, globalFlags));
  writeFileSync(join(outputDir, "meta.json"), renderMetaJSON(grouped));

  return { enriched, defaulted };
}

function readEnrichment(enrichmentsDir: string, name: string): string | undefined {
  const path = join(enrichmentsDir, `${name}.mdx`);
  let content: string;
  try {
    content = readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
  if (content.length === 0) return undefined;
  // Outside the try: a refusal must surface, not fall through to the default page.
  checkEnrichment(path, content);
  return content;
}

// ---------------------------------------------------------------------------
// Template guard
// ---------------------------------------------------------------------------

// fenceOpenRe matches a CommonMark fence opener: up to three spaces of indent,
// then a run of three or more backticks or tildes.
const fenceOpenRe = /^ {0,3}(`{3,}|~{3,})/;

// checkEnrichment refuses a template whose inline code span does not close on
// the line that opens it. Backtick runs pair the CommonMark way (a run of
// length n opens a span the next run of the same length closes); a span still
// open at a line's end is the shape Prettier's MDX mode splits into a broken
// paragraph. Fenced blocks are skipped: their body is not prose.
export function checkEnrichment(path: string, content: string): void {
  let fence: { char: string; length: number } | undefined;
  const lines = content.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (fence !== undefined) {
      const closing = new RegExp(`^ {0,3}${fence.char === "`" ? "`" : "~"}{${fence.length},}\\s*$`);
      if (closing.test(line)) fence = undefined;
      continue;
    }
    const open = fenceOpenRe.exec(line);
    if (open !== null) {
      const run = open[1] ?? "";
      fence = { char: run.charAt(0), length: run.length };
      continue;
    }
    if (hasUnclosedSpan(line)) {
      throw new Error(
        `enrichment ${path} line ${i + 1}: an inline code span opens here and does not close on this line. ` +
          "Prettier and MDX read a span wrapped across lines as a broken paragraph. Keep each backtick span on one line.",
      );
    }
  }
}

function hasUnclosedSpan(line: string): boolean {
  let openLength = 0;
  let i = 0;
  while (i < line.length) {
    if (line.charAt(i) !== "`") {
      i++;
      continue;
    }
    let run = 0;
    while (line.charAt(i) === "`") {
      run++;
      i++;
    }
    if (openLength === 0) openLength = run;
    else if (run === openLength) openLength = 0;
  }
  return openLength !== 0;
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function main(argv: string[]): void {
  const args = parseArgs(argv);
  if (args.output === "") {
    process.stderr.write("error: --output is required\n");
    process.exit(1);
  }
  const scriptDir = dirname(fileURLToPath(import.meta.url));
  const enrichmentsDir = args.enrichmentsDir !== "" ? resolve(args.enrichmentsDir) : resolve(scriptDir, "../docs/commands");
  const result = generate(resolve(args.output), enrichmentsDir);
  process.stdout.write(
    `generated ${result.enriched + result.defaulted} command pages ` +
      `(${result.enriched} enriched, ${result.defaulted} default) + index in ${args.output}\n`,
  );
}

function parseArgs(argv: string[]): { output: string; enrichmentsDir: string } {
  let output = "";
  let enrichmentsDir = "";
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--output") output = argv[++i] ?? "";
    else if (argv[i] === "--enrichments-dir") enrichmentsDir = argv[++i] ?? "";
  }
  return { output, enrichmentsDir };
}

// Node resolves the module's symlinks but keeps the typed entry path in argv.
// A non-file entry such as stdin (`-`) can still import the generator.
const entryPath = process.argv[1];
if (
  entryPath &&
  existsSync(entryPath) &&
  realpathSync(fileURLToPath(import.meta.url)) === realpathSync(entryPath)
) {
  main(process.argv.slice(2));
}
