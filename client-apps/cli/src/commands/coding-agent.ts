// `stigmer coding-agent [skill]` — the guide a coding agent follows to set
// Stigmer up for the project it is in, or one of the other skills that guide
// hands off to.
//
// The door for people who work in Claude Code, Codex or Cursor: they paste one
// prompt that installs this CLI and runs this command, and their coding agent
// follows what it prints, from the plugin and signing in to the agent calling
// one of their app's own tools. The text is the skill of Stigmer's plugin for
// coding agents (`@stigmer/coding-agent-plugin`), a dependency released with
// this CLI, so the guide a person's coding agent reads always names the
// commands and flags of the CLI they installed. The same files are the
// plugin's skills, installed from its own repository for next time.
//
// Why a skill argument. The guide installs the plugin first, but a plugin a
// coding agent installs in the middle of its session serves its skills only
// from the next session (measured on Claude Code 2.1.334), so wherever the
// guide hands off to another skill it names `stigmer coding-agent <skill>`,
// which prints that skill from the same release: the plugin's skills drive
// this session whether or not the tool loaded the plugin.

import type { Command } from "commander";
import { UsageError } from "../errors/index.js";
import { type OutputFlags, renderValue } from "../output/index.js";
import { VERSION } from "../version.js";
import { addValueFlags, resultFormat } from "./shared.js";

export function registerCodingAgent(program: Command): void {
  const command = program
    .command("coding-agent [skill]")
    .description(
      "print the guide a coding agent follows to set Stigmer up for your project, or one of the skills it hands off to (integrate, build, run, operate, stigmer)",
    )
    .action(async (skill: string | undefined, options: OutputFlags) => {
      const { GUIDE, SKILLS } = await import("@stigmer/coding-agent-plugin");
      if (skill === undefined) {
        renderValue(codingAgentGuide(GUIDE, VERSION), { version: VERSION, guide: GUIDE }, resultFormat(options));
        return;
      }
      const text = skillText(SKILLS, skill);
      renderValue(codingAgentSkill(skill, text, VERSION), { version: VERSION, skill, text }, resultFormat(options));
    });
  addValueFlags(command);
}

/** The printed guide: one line that says what it is, then the guide. Pure. */
export function codingAgentGuide(guide: string, version: string): string {
  const header = `Stigmer CLI ${version}: the guide for a coding agent. Follow it step by step, asking the person where it says to.`;
  return `${header}\n\n${guide.trimEnd()}\n`;
}

/** A printed skill: one line that says which and from which release, then the skill. Pure. */
export function codingAgentSkill(name: string, text: string, version: string): string {
  const header = `Stigmer CLI ${version}: the ${name} skill for a coding agent. Follow it for what the person asked, then go back to where you were.`;
  return `${header}\n\n${text.trimEnd()}\n`;
}

/** The skill named `name`, or a usage error that lists the names there are. Pure. */
export function skillText(skills: Readonly<Record<string, string>>, name: string): string {
  const text = Object.hasOwn(skills, name) ? skills[name] : undefined;
  if (text !== undefined) {
    return text;
  }
  const names = Object.keys(skills).sort().join(", ");
  throw new UsageError(
    `no skill named '${name}'. The skills are: ${names}\nWith no skill, stigmer coding-agent prints the setup guide.`,
  );
}
