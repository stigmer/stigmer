// Holds every install and key line we print to two rules, so a copy cannot
// drift into one that fails or leaks. Run via `npm run test:scripts`.
//
// 1. Every Homebrew command for Stigmer is scripts/homebrew-lines.mjs's: the
//    upgrade line; a line of the install block, inside a run of consecutive
//    lines that holds the whole block in order; or the install block's
//    one-line form, verbatim inside prose or code. Homebrew's own rules
//    decide what those lines must be (a short name gets no tap trust, and a
//    Homebrew release once broke the line we printed with nothing to see it),
//    and test/install/smoke-homebrew.mjs runs exactly the module's lines on a
//    clean macOS runner (ci.homebrew-install.yaml). Every tracked file is
//    read (`git ls-files`), except tests, which hold their own copies against
//    what they test and include deliberately wrong lines; dated works (blog
//    posts, rendered films), which record what was true on their date; and
//    the module itself.
// 2. No page, the installer, the formula, the CLI's help or anything under
//    deploy/ puts a model key, a Stigmer API key or a Secret the self-hosting
//    pages have the reader write, on a command line, where it stays in the
//    shell's history and in a coding agent's transcript: `stigmer up` asks
//    for the Anthropic key at a hidden prompt, and a key that must be in the
//    shell is read with `read -rs`, which ends its block, so lines pasted
//    after it cannot arrive as the key. A key given from a variable
//    (`"$ANTHROPIC_API_KEY"`) is fine; so is a placeholder the system
//    resolves at run time (`Bearer ${ACME_TOKEN}`) or the usage syntax
//    (`<raw-key>`).
//
// Each failure names the file and line.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  HOMEBREW_INSTALL,
  HOMEBREW_INSTALL_INLINE,
  HOMEBREW_UPGRADE,
} from "../../scripts/homebrew-lines.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

/** Files that keep their own copies, record their date, or are the lines' home. */
const SKIPPED = [
  /(^|\/)__tests__\//,
  /^test\//,
  /\.test\.[^/]+$/,
  /^blog\//,
  /^marketing\/src\/films\//,
  /^scripts\/homebrew-lines\.mjs$/,
];

/** Where the key rule holds: the docs, and what prints an install's first steps. */
const KEY_SURFACES = [
  /^docs\//,
  /^deploy\//,
  /^README\.md$/,
  /^site\//,
  /^coding-agents\//,
  /^client-apps\/cli\/src\/commands\/help\.ts$/,
  /^client-apps\/cli\/docs\//,
  /^scripts\/homebrew-formula\.mjs$/,
];

const HOMEBREW_COMMAND = /\bbrew +(?:install|upgrade|reinstall|trust|tap)\b.*\bstigmer\b/;
/**
 * A key assigned a literal or a placeholder, not a variable: any provider's
 * `*_API_KEY` (ANTHROPIC_FOUNDRY_API_KEY included), so the next provider's
 * name is held too, and STIGMER_API_KEY, a Stigmer server key.
 */
const KEY_ON_COMMAND_LINE = /\b[A-Z][A-Z0-9_]*_API_KEY=(?!["']?\$)\S/;
/** A Secret a self-hosted install is given, written from a literal or a placeholder, not a variable. */
const SECRET_ON_COMMAND_LINE = /--from-literal=(?:SECRET_ACCESS_KEY|STIGMER_LICENSE_KEY|password)=(?!["']?\$)\S/;
/**
 * A line that waits at a hidden prompt, in a page or a YAML file's comment:
 * anything pasted after it in the same block would arrive as the key.
 */
const HIDDEN_PROMPT = /^\s*(?:#\s*)?read -rs\b/;
const FENCE_LINE = /^\s*`{3,}/;
/** What ends a block outside Markdown, where there are no fences: a blank line, or a comment with no text. */
const BLANK_LINE = /^\s*#?\s*$/;
const API_KEY_FLAG_LITERAL = /--api-key[ =]+["']?(?:sk-|stk_)/;
/**
 * A key inside a header on a command line: a `--header` argument spelling out
 * the Bearer token (`--header "Authorization: Bearer <key>"`), or the JSON
 * form on an `add-json` line. A variable (`"$STIGMER_API_KEY"`) or a
 * placeholder resolved at run time (`Bearer ${ACME_TOKEN}`) is fine.
 */
const HEADER_KEY_ON_COMMAND_LINE = /(?:--header\b.*\bBearer\b|\badd-json\b.*\bBearer\b)\s+(?!["']?\$)\S/;
/**
 * A key given as a plain argument: the token `stigmer apikey fingerprint`
 * takes. A variable (`"$STIGMER_API_KEY"`, or `\"$STIGMER_API_KEY\"` in a
 * TypeScript string) or the usage placeholder (`<raw-key>`) is fine.
 */
const API_KEY_ARGUMENT = /\bapikey\s+fingerprint\s+(?!\\?["']?\$|<)\S/;

const scanned = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
  .split("\0")
  .filter((path) => path !== "" && !SKIPPED.some((pattern) => pattern.test(path)))
  .flatMap((path) => {
    let text;
    try {
      text = readFileSync(`${ROOT}${path}`, "utf8");
    } catch {
      return []; // a tracked file deleted in the working tree
    }
    return text.includes("\0") ? [] : [{ path, lines: text.split("\n") }];
  });

/** A code line as the reader copies it: no indent, quotes, trailing comma or shell prompt. */
function asCommand(line) {
  return line
    .trim()
    .replace(/^\$\s+/, "")
    .replace(/,$/, "")
    .replace(/^(["'`])(.*)\1$/, "$2")
    .trim();
}

/** Whether `lines[index]` sits inside a run holding the whole install block, in order. */
function inInstallRun(lines, index) {
  const position = HOMEBREW_INSTALL.indexOf(asCommand(lines[index]));
  if (position === -1) return false;
  const start = index - position;
  return HOMEBREW_INSTALL.every((line, offset) => start + offset >= 0 && asCommand(lines[start + offset] ?? "") === line);
}

test("the lines module is self-consistent", () => {
  assert.ok(HOMEBREW_INSTALL.length > 0);
  assert.equal(HOMEBREW_INSTALL_INLINE, HOMEBREW_INSTALL.join(" && "));
  for (const line of [...HOMEBREW_INSTALL, HOMEBREW_UPGRADE]) assert.match(line, HOMEBREW_COMMAND, line);
});

/** One of the module's forms, whole: not the start of a longer name (`stigmer` inside `stigmer/tap/stigmer`). */
const whole = (text) => new RegExp(`${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w/-])`, "g");
const ALLOWED_IN_A_LINE = [whole(HOMEBREW_INSTALL_INLINE), whole(HOMEBREW_UPGRADE)];

/** Whether `lines[index]` prints a Homebrew command that is not one of the module's forms. */
function stray(lines, index) {
  if (inInstallRun(lines, index)) return false;
  const rest = ALLOWED_IN_A_LINE.reduce((text, form) => text.replace(form, " "), lines[index]);
  return HOMEBREW_COMMAND.test(rest);
}

test("every Homebrew line we print is scripts/homebrew-lines.mjs's", () => {
  const stale = [];
  let held = 0;
  for (const { path, lines } of scanned) {
    lines.forEach((text, index) => {
      if (!HOMEBREW_COMMAND.test(text)) return;
      held += 1;
      if (stray(lines, index)) stale.push(`${path}:${index + 1}: ${text.trim()}`);
    });
  }
  assert.ok(held > 0, "no Homebrew line found: the matcher or the scan is broken");
  // The quickstart's Homebrew tab is the first copy a newcomer meets: the scan must see it whole.
  assert.ok(
    scanned.some(({ path, lines }) => path === "docs/getting-started/quickstart.mdx" && lines.some((_, i) => inInstallRun(lines, i))),
    "the quickstart prints the install block",
  );
  assert.deepEqual(
    stale,
    [],
    `print Homebrew lines exactly as scripts/homebrew-lines.mjs holds them:\n  ${stale.join("\n  ")}`,
  );
});

/** Whether the block of `lines[index]` ends there: at its fence in Markdown, else at a blank line. */
function endsItsBlock(path, lines, index) {
  if (!/\.mdx?$/.test(path)) return BLANK_LINE.test(lines[index + 1] ?? "");
  const next = lines.slice(index + 1).find((line) => line.trim() !== "");
  return next !== undefined && FENCE_LINE.test(next);
}

test("no page, the installer, the formula, the CLI's help or deploy/ puts a key on a command line", () => {
  const leaks = [];
  for (const { path, lines } of scanned) {
    if (!KEY_SURFACES.some((pattern) => pattern.test(path))) continue;
    lines.forEach((text, index) => {
      if (
        [
          KEY_ON_COMMAND_LINE,
          SECRET_ON_COMMAND_LINE,
          API_KEY_FLAG_LITERAL,
          HEADER_KEY_ON_COMMAND_LINE,
          API_KEY_ARGUMENT,
        ].some((pattern) => pattern.test(text))
      ) {
        leaks.push(`${path}:${index + 1}: ${text.trim()}`);
      }
      if (HIDDEN_PROMPT.test(text) && !endsItsBlock(path, lines, index)) {
        leaks.push(`${path}:${index + 1}: ${text.trim()}   (end its block here: a pasted line after it arrives as the key)`);
      }
    });
  }
  assert.deepEqual(
    leaks,
    [],
    "a key typed on a command line stays in the shell's history: let `stigmer up` ask for it, or read it with " +
      `\`read -rs NAME && export NAME\`:\n  ${leaks.join("\n  ")}`,
  );
});
