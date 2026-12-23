// Holds every `stigmer …` line in the docs' shell examples to the commands the
// CLI really builds (buildProgram), so a command, a kind or a flag that leaves
// the CLI cannot stay taught on a page. The docs' code check compiles their
// TypeScript, Go, Python and Java examples, and reads no shell.
//
// What is held: the words up to the first argument name commands, each flag is
// declared by the command it follows, and a verb's first argument named
// `type` is a kind the registry knows and the verb supports. Names, ids, paths
// and flag values are the reader's own and are not checked, and nor is a
// placeholder (`<agent>`, `[flags]`) or a shell variable.
//
// There is no list of exceptions: a page that must show a command that fails
// puts it in a block tagged `text`. turbo.json lists `docs/**` among this
// suite's inputs, so a pull request that changes only a page runs it.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { Command, Option } from "commander";
import { describe, expect, it } from "vitest";
import { commandPath, registeredArguments } from "../command-tree.js";
import { buildProgram } from "../program.js";
import { defaultRegistry } from "../registry/registry.js";
import { ALL_VERBS } from "../registry/verbs.js";
import { isRunAlias } from "../resources/runs.js";

const REPO_ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const DOCS = fileURLToPath(new URL("../../../../docs/", import.meta.url));

const SHELL_TAGS: ReadonlySet<string> = new Set(["bash", "sh", "shell", "console"]);

/** The verbs that route a run before they read the registry (resources/runs.ts). */
const RUN_VERBS: ReadonlySet<string> = new Set(["get", "list", "delete", "download"]);

/** A `stigmer` line of a page: the number it starts on, and its text with continuations joined. */
interface ShellLine {
  readonly line: number;
  readonly text: string;
}

/** Every `stigmer` line in a page's shell code blocks. */
function stigmerLines(markdown: string): ShellLine[] {
  const found: ShellLine[] = [];
  const lines = markdown.split(/\r?\n/);
  let fence: { readonly marker: string; readonly shell: boolean } | undefined;
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i]!.trim();
    if (fence === undefined) {
      const opening = /^(`{3,}|~{3,})\s*([^\s`{]*)/.exec(text);
      if (opening !== null) fence = { marker: opening[1]!, shell: SHELL_TAGS.has(opening[2]!) };
      continue;
    }
    if (closes(text, fence.marker)) {
      fence = undefined;
      continue;
    }
    if (!fence.shell) continue;
    const start = i;
    let command = text.replace(/^\$ /, "");
    while (command.endsWith("\\") && i + 1 < lines.length && !closes(lines[i + 1]!.trim(), fence.marker)) {
      i += 1;
      command = `${command.slice(0, -1)} ${lines[i]!.trim()}`;
    }
    if (command.startsWith("stigmer ")) found.push({ line: start + 1, text: command });
  }
  return found;
}

/** Whether a line closes the code block `marker` opened: the same character alone, at least as many times. */
function closes(line: string, marker: string): boolean {
  return line.length >= marker.length && line === marker[0]!.repeat(line.length);
}

/** One piece of a word: a quoted string, a `$(…)`, an escaped character, a `<placeholder>`, or a plain character. */
const PIECE = /"(?:\\.|[^"\\])*"|'[^']*'|\$\([^)]*\)|\\.|<[A-Za-z][^<>]*>|[^\s|&;<>]/y;

/** The words of a command, quotes dropped, up to its first shell operator or comment. */
function shellWords(text: string): string[] {
  const words: string[] = [];
  let word: string | undefined;
  let at = 0;
  while (at < text.length) {
    if (word === undefined && text[at] === "#") break;
    PIECE.lastIndex = at;
    const piece = PIECE.exec(text)?.[0];
    if (piece !== undefined) {
      word = (word ?? "") + (/^["']./.test(piece) ? piece.slice(1, -1) : piece);
      at += piece.length;
      continue;
    }
    if (!/\s/.test(text[at]!)) {
      // An operator ends the command; the digits in `2>` are part of it.
      if (text[at] === ">" && word !== undefined && /^\d+$/.test(word)) word = undefined;
      break;
    }
    if (word !== undefined) words.push(word);
    word = undefined;
    at += 1;
  }
  if (word !== undefined) words.push(word);
  return words;
}

/** Whether a word stands for one the reader fills in: `<agent>`, `[flags]`, `$AGENT`. */
function isPlaceholder(word: string): boolean {
  return /^[<[$]/.test(word);
}

/**
 * The option a flag names on `cmd` itself. A command above it is not asked:
 * the root takes positional options (global-options.ts), so a flag is read by
 * the command it follows, and the globals that may follow any command are
 * declared on each.
 */
function findOption(cmd: Command, flag: string): Option | undefined {
  return cmd.options.find((option) => option.long === flag || option.short === flag);
}

/** Why `cmd` does not take the kind `word`; undefined when it does. */
function kindProblem(cmd: Command, word: string): string | undefined {
  if (RUN_VERBS.has(cmd.name()) && isRunAlias(word)) return undefined;
  if (cmd.name() === "list" && word === "types") return undefined;
  const info = defaultRegistry().getByAlias(word);
  if (info === undefined) return `unknown kind '${word}' for '${commandPath(cmd)}'`;
  const verb = ALL_VERBS.find((candidate) => candidate === cmd.name());
  if (verb === undefined || defaultRegistry().supportsVerb(info.kind, verb)) return undefined;
  return `'${commandPath(cmd)}' does not support kind '${word}'`;
}

/** What the CLI does not know in a `stigmer` line, the first such word; undefined when it knows them all. */
function problemIn(program: Command, text: string): string | undefined {
  const words = shellWords(text).slice(1);
  let cmd = program;
  let readingCommands = true;
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!;
    if (word === "--") return undefined;
    if (/^--?[A-Za-z]/.test(word)) {
      const flag = word.startsWith("--") ? word.split("=", 1)[0]! : word.slice(0, 2);
      if (flag === "--help" || flag === "-h") continue;
      const option = findOption(cmd, flag);
      if (option === undefined) return `unknown flag ${flag} on '${commandPath(cmd)}'`;
      const valueFollows = (): boolean => words[i + 1] !== undefined && !words[i + 1]!.startsWith("-");
      // `--flag=value` and `-fvalue` carry their value with them.
      if (word === flag && (option.required || (option.optional && valueFollows()))) i += 1;
      // `--allow-tools Skill Agent`: a variadic flag takes every word up to the next flag.
      while (option.variadic && valueFollows()) i += 1;
      continue;
    }
    if (!readingCommands) continue;
    if (!isPlaceholder(word)) {
      const sub = cmd.commands.find((candidate) => candidate.name() === word || candidate.aliases().includes(word));
      if (sub !== undefined) {
        cmd = sub;
        continue;
      }
      // Commander's own command, which it keeps out of `commands` (commands/help.ts).
      if (word === "help" && cmd.commands.length > 0) return undefined;
    }
    // Not a command, so the first argument, if this command takes one.
    const [first] = registeredArguments(cmd);
    if (isPlaceholder(word)) {
      // `stigmer agent <command> …`: which command's flags follow is not said.
      if (first === undefined && cmd.commands.length > 0) return undefined;
    } else if (first === undefined) {
      return `unknown command '${word}' for '${commandPath(cmd)}'`;
    } else if (first.name() === "type" && cmd.parent === program) {
      // Under a group the word means something else: `config backend set <type>` takes a backend.
      const problem = kindProblem(cmd, word);
      if (problem !== undefined) return problem;
    }
    readingCommands = false;
  }
  return undefined;
}

/** Every `stigmer` line in the docs' shell examples, with the page it is on. */
function docsLines(): (ShellLine & { readonly page: string })[] {
  return readdirSync(DOCS, { recursive: true, encoding: "utf8" })
    .filter((path) => /\.mdx?$/.test(path))
    .sort()
    .flatMap((path) => {
      const file = join(DOCS, path);
      const page = relative(REPO_ROOT, file).split(sep).join("/");
      return stigmerLines(readFileSync(file, "utf8")).map((line) => ({ page, ...line }));
    });
}

describe("the docs' stigmer commands", () => {
  it("names only commands, kinds and flags the CLI has", () => {
    const lines = docsLines();
    // A reader that lost the pages would pass vacuously.
    expect(lines.length).toBeGreaterThanOrEqual(500);
    const program = buildProgram();
    const bad = lines.flatMap(({ page, line, text }) => {
      const problem = problemIn(program, text);
      return problem === undefined ? [] : [`${page}:${line}: ${problem}`];
    });
    expect(bad, "fix the page; a command shown because it fails goes in a block tagged `text`").toEqual([]);
  });

  it.each([
    ["stigmer bogus", "unknown command 'bogus' for 'stigmer'"],
    ["stigmer config bogus", "unknown command 'bogus' for 'stigmer config'"],
    ["stigmer list evals", "'stigmer list' does not support kind 'evals'"],
    ["stigmer list bogus", "unknown kind 'bogus' for 'stigmer list'"],
    ["stigmer push run ./folder", "unknown kind 'run' for 'stigmer push'"],
    ["stigmer run my-agent --eval x", "unknown flag --eval on 'stigmer run'"],
    ["stigmer run my-agent --eval=x", "unknown flag --eval on 'stigmer run'"],
    ["stigmer run my-agent --api-key x", "unknown flag --api-key on 'stigmer run'"],
    ["stigmer config --debug context", "unknown flag --debug on 'stigmer config'"],
    ["stigmer --org acme get agent my-agent -Z", "unknown flag -Z on 'stigmer get'"],
  ])("refuses %s", (text, reason) => {
    expect(problemIn(buildProgram(), text)).toBe(reason);
  });

  it.each([
    "stigmer --org acme get agent my-agent -o json",
    "stigmer --org=acme get agent my-agent -ojson",
    "stigmer list runs --agent invoice-checker",
    "stigmer list types",
    "stigmer config backend set cloud",
    "stigmer eval run --agent my-agent --allow-tools Skill Agent --no-wait",
    "stigmer up [flags]",
    "stigmer up --help",
    "stigmer help get",
    "stigmer --api-key x run my-agent --org acme",
    "stigmer get <type> <name>",
    "stigmer get $KIND my-agent",
    'stigmer run my-agent -m "a | b --eval # c"',
    "stigmer get agent my-agent -o json | jq --bogus .",
    "stigmer get agent my-agent > agent.yaml",
    "stigmer get agent my-agent 2>/dev/null",
    "stigmer get agent my-agent   # --bogus is not read",
  ])("accepts %s", (text) => {
    expect(problemIn(buildProgram(), text)).toBeUndefined();
  });

  it("reads the stigmer lines of shell blocks alone, prompts and continuations included", () => {
    const page = [
      "stigmer in prose",
      '```bash title="Terminal"',
      "$ stigmer run my-agent \\",
      "    --bogus",
      "npm install stigmer",
      "```",
      "```text",
      "stigmer bogus",
      "```",
      "  ```console",
      "  stigmer up",
      "  ```",
    ].join("\n");
    const lines = stigmerLines(page);
    expect(lines.map(({ line }) => line)).toEqual([3, 11]);
    expect(problemIn(buildProgram(), lines[0]!.text)).toBe("unknown flag --bogus on 'stigmer run'");
  });
});
