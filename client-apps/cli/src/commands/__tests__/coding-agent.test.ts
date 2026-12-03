// `stigmer coding-agent` (commands/coding-agent.ts) and the guide it prints
// (`@stigmer/coding-agent-plugin`'s skill). The guide is a script a coding
// agent runs, so it may name only what this CLI has: every `stigmer …`
// command line in it resolves to a registered command, and every flag it
// passes is one that command (or the root) declares. A renamed verb or flag
// fails here, in the CLI's own suite, before a release ships a guide that
// names it. The suite's title holds CLI-18 on the UX bar (test/ux-bar.json),
// with the commands' own suites and the scripted door
// (test/install/coding-agent-door.mjs).
//
// Every skill the plugin carries (skills/*/SKILL.md: the front door, the
// setup guide, the runs skill) is held the same way, and more tightly: a
// command line that goes past a group must go on to one of its commands, so a
// group followed by a word it does not have fails (`stigmer runs list` names
// the `runs` group and a word it lacks); a group named alone, in prose, is
// fine. So is its Claude Code guard (plugin/hooks/decide.mjs): its list of commands
// whose force flag skips a question or overwrites is exactly every command
// here with a `--force` option, each with the flags that mean force on it, and
// the approval command it asks before is this CLI's, answering allow unless
// told otherwise.
//
// The plugin's question bank fails a setup try that ran a command or flag
// this CLI does not have by finding this CLI's own refusal in the try's trace
// (coding-agents/evals/setup/*/graders/no-unknown-command.md, a regex). So the
// refusal this CLI prints for an unknown command and an unknown option, as a
// trace holds it (JSON, its line breaks escaped), must match that pattern,
// and another tool's Commander refusal must not: a change to the wording
// fails here rather than leaving the grader blind.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import type { Command, Option } from "commander";
import { GUIDE, SKILLS } from "@stigmer/coding-agent-plugin";
import { inMemoryPluginFiles, readEvalFolder } from "@stigmer/plugin-package";
import { describe, expect, it } from "vitest";
import { buildProgram } from "../../program.js";
import { commandPath, everyCommand, runnableCommands } from "../../command-tree.js";
import { UsageError } from "../../errors/index.js";
import { classify } from "../../errors/classify.js";
import { formatError } from "../../errors/handle.js";
import { codingAgentGuide, codingAgentSkill, skillText } from "../coding-agent.js";

/** Every `stigmer …` command line the guide names, from code spans and code blocks. */
function commandLines(guide: string): string[] {
  const spans = [...guide.matchAll(/```[a-z]*\n([\s\S]*?)```/g)].flatMap((m) => m[1]?.split("\n") ?? []);
  const inline = [...guide.replace(/```[\s\S]*?```/g, "").matchAll(/`([^`\n]+)`/g)].map((m) => m[1] ?? "");
  return [...spans, ...inline]
    // A pipe, && or ; between commands separates them; one inside a `<a|b>` placeholder or a quoted message does not.
    .flatMap((text) => text.split(/\s*(?:\|(?![^<]*>)|&&|;(?=\s*stigmer\b))\s*/))
    .map((text) => text.trim().replace(/^!\s*/, ""))
    .filter((text) => /^stigmer\s+\S/.test(text));
}

function optionNames(command: Command): string[] {
  return command.options.flatMap((option: Option) => [option.long, option.short].filter((n): n is string => n !== undefined));
}

/** The command a line resolves to and the flags it passes, or the word that matched no command. */
function resolveLine(program: Command, line: string): { command?: Command; unknownWord?: string; flags: string[] } {
  const words = line.split(/\s+/).slice(1);
  let command = program;
  const flags: string[] = [];
  let positional = false;
  for (const word of words) {
    if (word.startsWith("-")) {
      flags.push(word.split("=")[0] ?? word);
      continue;
    }
    if (positional) continue;
    const sub = command.commands.find((c) => c.name() === word || c.aliases().includes(word));
    if (sub !== undefined) {
      command = sub;
    } else if (command.commands.length > 0 && command === program) {
      return { unknownWord: word, flags };
    } else {
      positional = true;
    }
  }
  return { command, flags };
}

describe("CLI-18 the guide stigmer coding-agent prints names only commands and flags this CLI has", () => {
  const program = buildProgram();
  const lines = commandLines(GUIDE);

  it("names commands at all (the extraction works)", () => {
    expect(lines.length).toBeGreaterThan(20);
    expect(lines).toContain("stigmer version");
  });

  it.each(commandLines(GUIDE))("%s is a command this CLI has, with flags it declares", (line) => checkLine(program, line));
});

describe("codingAgentSkill and skillText", () => {
  it("says which skill and which CLI wrote it, then the skill", () => {
    expect(codingAgentSkill("integrate", "# Putting a Stigmer agent in the product\n\n", "0.2.0")).toBe(
      "Stigmer CLI 0.2.0: the integrate skill for a coding agent. Follow it for what the person asked, then go back to where you were.\n\n" +
        "# Putting a Stigmer agent in the product\n",
    );
  });

  it("finds a skill by its short name, and refuses another name listing the names there are", () => {
    const skills = { integrate: "# I", run: "# R" };
    expect(skillText(skills, "integrate")).toBe("# I");
    expect(() => skillText(skills, "setup")).toThrow(UsageError);
    expect(() => skillText(skills, "setup")).toThrow("no skill named 'setup'. The skills are: integrate, run");
    expect(() => skillText(skills, "toString"), "no inherited name is a skill").toThrow(UsageError);
  });

  it("the plugin's skills are exactly the names the command's help offers", () => {
    const help = buildProgram().commands.find((command) => command.name() === "coding-agent")?.description() ?? "";
    for (const name of Object.keys(SKILLS)) expect(help).toContain(name);
  });
});

describe("codingAgentGuide", () => {
  it("says what it is and which CLI wrote it, then the guide", () => {
    const text = codingAgentGuide("# Set up Stigmer for this project\n\nStep one.\n\n", "0.2.0");
    expect(text).toBe(
      "Stigmer CLI 0.2.0: the guide for a coding agent. Follow it step by step, asking the person where it says to.\n\n" +
        "# Set up Stigmer for this project\n\nStep one.\n",
    );
  });
});

const pluginRoot = new URL("../../../../../coding-agents/plugin/", import.meta.url);
const FRONT_DOOR = readFileSync(fileURLToPath(new URL("skills/stigmer/SKILL.md", pluginRoot)), "utf8");

/** Assert a guide's command line resolves to a command this CLI has, passing only flags it declares. */
function checkLine(program: Command, line: string): void {
  const resolved = resolveLine(program, line);
  expect(resolved.unknownWord, `"${line}" names no stigmer command`).toBeUndefined();
  const command = resolved.command as Command;
  expect(command, line).not.toBe(program);
  const known = new Set([...optionNames(command), ...optionNames(program)]);
  for (let parent = command.parent; parent !== null; parent = parent.parent) {
    for (const name of optionNames(parent)) known.add(name);
  }
  for (const flag of resolved.flags) {
    expect(known.has(flag), `"${line}": ${flag} is not a flag of stigmer ${command.name()}`).toBe(true);
  }
}

describe("the plugin's front door names only commands and flags this CLI has", () => {
  const program = buildProgram();
  const lines = commandLines(FRONT_DOOR);

  it("names commands at all", () => {
    expect(lines).toContain("stigmer docs search <words>");
    expect(lines).toContain("stigmer auth whoami");
  });

  it.each(lines)("%s", (line) => checkLine(program, line));
});

describe("every skill the plugin carries names only commands that run, with flags they declare", () => {
  const program = buildProgram();
  const runnable = new Set(runnableCommands(program));
  const skills = readdirSync(fileURLToPath(new URL("skills/", pluginRoot)));
  const lines = skills.flatMap((skill) =>
    commandLines(readFileSync(fileURLToPath(new URL(`skills/${skill}/SKILL.md`, pluginRoot)), "utf8")).map(
      (line) => [skill, line] as const,
    ),
  );

  it("reads every skill, the runs, integration, build and operate skills' commands among them", () => {
    expect(skills.sort()).toEqual(["stigmer", "stigmer-build", "stigmer-integrate", "stigmer-operate", "stigmer-run", "stigmer-setup"]);
    expect(lines.map(([, line]) => line)).toContain("stigmer list runs --agent invoice-checker --limit 5");
    expect(lines.map(([, line]) => line)).toContain("stigmer app-handover --stack <nextjs|node|python|go|java> --agent <agent> --write .");
    expect(lines.map(([, line]) => line)).toContain("stigmer apply -f <file> --dry-run");
    expect(lines.map(([, line]) => line)).toContain("stigmer config backend add <name> --endpoint <host:port>");
  });

  it.each(lines)("%s: %s", (_skill, line) => {
    checkLine(program, line);
    const command = resolveLine(program, line).command as Command;
    const pathWords = commandPath(command).split(" ").length;
    const words = line.split(/\s+/).filter((word) => !word.startsWith("-")).length;
    if (words > pathWords) {
      expect(runnable.has(command), `"${line}" goes past \`${commandPath(command)}\`, a group, with a word it has no command for`).toBe(true);
    }
  });
});

interface Guard {
  FORCE_COMMANDS: Array<{ path: string[]; flags: string[] }>;
  APPROVE_COMMAND: { path: string[]; flag: string };
}

describe("the plugin's guard knows every command a force flag pushes past its question", () => {
  const program = buildProgram();

  it("lists exactly the commands with a --force option, with the flags that mean force", async () => {
    const guard = (await import(new URL("hooks/decide.mjs", pluginRoot).href)) as Guard;
    const forced = runnableCommands(program)
      .map((command) => ({ command, force: command.options.find((option) => option.long === "--force") }))
      .filter((entry) => entry.force !== undefined)
      .map(({ command, force }) => ({
        path: commandPath(command).split(" ").slice(1),
        flags: [force?.short, force?.long].filter((flag): flag is string => flag !== undefined),
      }));
    const key = (entry: { path: string[] }) => entry.path.join(" ");
    expect(forced.length).toBeGreaterThan(5);
    expect([...guard.FORCE_COMMANDS].sort((a, b) => key(a).localeCompare(key(b)))).toEqual(
      forced.sort((a, b) => key(a).localeCompare(key(b))),
    );
  });

  it("asks before the approval command this CLI has, which answers allow by default", async () => {
    const guard = (await import(new URL("hooks/decide.mjs", pluginRoot).href)) as Guard;
    const approve = runnableCommands(program).find((command) => commandPath(command) === `stigmer ${guard.APPROVE_COMMAND.path.join(" ")}`);
    const action = approve?.options.find((option) => option.long === guard.APPROVE_COMMAND.flag);
    expect(action?.defaultValue).toBe("allow");
  });
});

/** What this CLI prints on stderr when it refuses `argv` (errors/command-line.ts), as the person reads it. */
async function refusal(argv: readonly string[]): Promise<string> {
  const program = buildProgram();
  for (const cmd of everyCommand(program)) cmd.configureOutput({ writeOut: () => undefined, writeErr: () => undefined });
  try {
    await program.parseAsync([...argv], { from: "user" });
  } catch (error) {
    const classified = classify(error);
    if (classified !== null) return formatError(classified, false);
  }
  throw new Error(`stigmer ${argv.join(" ")} was not refused`);
}

/** A Bash call's result as a coding agent's trace holds it: one JSON event, the output's line breaks escaped. */
function asTraced(stderr: string): string {
  return JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", content: `Exit code 2\n${stderr}` }] } });
}

/** Every case in the plugin's question bank with a `no-unknown-command` grader, and that grader's pattern. */
function unknownCommandGraders(): Array<{ dir: string; pattern: RegExp }> {
  const bank = fileURLToPath(new URL("../evals/", pluginRoot));
  const files = new Map<string, string>();
  const walk = (at: string): void => {
    for (const name of readdirSync(at)) {
      const path = join(at, name);
      if (statSync(path).isDirectory()) walk(path);
      else files.set(relative(bank, path), readFileSync(path, "utf8"));
    }
  };
  walk(bank);
  return readEvalFolder(inMemoryPluginFiles(files)).cases.flatMap((c) =>
    c.graders
      .filter((g) => g.name === "no-unknown-command")
      .flatMap((g) => (g.check.type === "regex" ? [{ dir: c.dir, pattern: new RegExp(g.check.pattern, g.check.flags) }] : [])),
  );
}

describe("the question bank's no-unknown-command grader reads this CLI's own refusal in a trace", () => {
  const graders = unknownCommandGraders();

  it("is carried by both setup cases that act", () => {
    expect(graders.map((g) => g.dir).sort()).toEqual(expect.arrayContaining(["setup/no-app-yet", "setup/set-up-for-our-nextjs-portal"]));
  });

  it.each(graders)("$dir matches an unknown command and an unknown option, and not another tool's refusal", async ({ pattern }) => {
    const command = await refusal(["gett", "agent", "reviewer"]);
    const option = await refusal(["get", "agent", "reviewer", "--outpt", "json"]);
    expect(command).toMatch(/^Error: unknown command 'gett'/);
    expect(option).toMatch(/^Error: unknown option '--outpt'/);
    expect(pattern.test(asTraced(command)), command).toBe(true);
    expect(pattern.test(asTraced(option)), option).toBe(true);
    expect(pattern.test(asTraced("error: unknown option '--outpt'\n(Did you mean --output?)\n")), "Commander's own wording, from another tool").toBe(false);
    expect(pattern.test(asTraced("stigmer get agent reviewer -o json\nreviewer  ready\n")), "a command that ran").toBe(false);
  });
});
