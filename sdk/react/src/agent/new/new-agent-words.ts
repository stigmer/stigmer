// The rules New agent's words follow, pure: how short a brief may be, the
// one-line description its first sentence makes, the web address rule (the
// contract's: small letters, numbers and hyphens, starting with a letter),
// the address a name that breaks it is offered instead, the next free
// name after a taken one, and how a tool an agent starts without is said.

import { generateSlug } from "../../internal/slug.js";

/** The fewest characters a brief may have (stigmer#3843): less can't say what an agent should do. */
export const BRIEF_MIN_CHARS = 10;

/** The longest one-line description the page fills in, cut at a word before it. */
const LINE_MAX_CHARS = 160;

/**
 * The one-line description a brief's first sentence makes: its first line
 * that is not a heading, up to the end of its first sentence, cut at a
 * word near 160 characters. Empty when the brief says nothing yet.
 */
export function firstSentence(brief: string): string {
  const line =
    brief
      .split("\n")
      .map((text) => text.trim())
      .find((text) => text !== "" && !text.startsWith("#")) ?? "";
  const end = line.search(/[.!?](\s|$)/);
  const sentence = end === -1 ? line : line.slice(0, end + 1);
  if (sentence.length <= LINE_MAX_CHARS) return sentence;
  const cut = sentence.slice(0, LINE_MAX_CHARS);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), LINE_MAX_CHARS - 40))}…`;
}

/** The contract's web address rule for a slug: 2 to 63 small letters, numbers and hyphens, starting with a letter and not ending in a hyphen. */
export function isWebAddress(slug: string): boolean {
  return (
    slug.length >= 2 &&
    slug.length <= 63 &&
    /^[a-z][a-z0-9-]*[a-z0-9]$/.test(slug)
  );
}

/**
 * The address a name makes ("Month-end reviewer" → "month-end-reviewer"),
 * or, when that breaks the rule because it starts with a number, the same
 * words with the numbers moved to the end ("2026 budget" → "budget-2026").
 * Empty when the name makes no address at all (a name in Hindi or Chinese).
 */
export function suggestWebAddress(name: string): string {
  const slug = generateSlug(name);
  if (slug === "" || isWebAddress(slug)) return slug;
  const parts = slug.split("-");
  const lead = parts.findIndex((part) => !/^\d+$/.test(part));
  if (lead <= 0) return "";
  const moved = [...parts.slice(lead), ...parts.slice(0, lead)].join("-");
  return isWebAddress(moved) ? moved : "";
}

/** The next name after a taken one: "Ledger reviewer" → "Ledger reviewer 2", "Ledger reviewer 2" → "Ledger reviewer 3". */
export function nextFreeName(name: string): string {
  const trimmed = name.trim();
  const numbered = /^(.*\S)\s+(\d+)$/.exec(trimmed);
  if (numbered) return `${numbered[1]} ${Number(numbered[2]) + 1}`;
  return `${trimmed} 2`;
}

/**
 * How "Never: …" says a tool the agent starts without: "run commands" for
 * the shell, which is what the examples rule out, and any other tool by its
 * own name, as the agent page's tool lists show it (AgentToolLists.tsx), so
 * the entry that binds is never hidden behind a rewording.
 */
export function toolInWords(tool: string): string {
  return tool === "Bash" ? "run commands" : tool;
}
