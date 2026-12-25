/**
 * YAML frontmatter extraction for `SKILL.md` and sub-agent files, and the
 * skill name rule.
 *
 * The delimiter discipline is the server's skill push gate's: the file must
 * open with `---` on its first line and close with `---` on a line of its
 * own, both compared after trimming whitespace. Extraction and parsing are
 * separate steps because the two callers differ on what a missing block
 * means: a `SKILL.md` without frontmatter is refused (the Agent Skills
 * format requires it), while a sub-agent file without frontmatter is a
 * prompt named after its file (the Claude Code posture).
 *
 * One thing strict YAML refuses is read anyway: a line such as
 * `description: Run the full pass: score, then report`, whose value holds a
 * colon and a space without quotes. YAML takes `pass: score` for a second
 * mapping and refuses the whole block, but Claude Code and Cursor read the
 * line as plain text, and vendors publish plugins written that way. So when
 * the YAML read fails, those lines alone are read as the text they hold; if
 * the block still can't be read, it is refused with the first error. Only
 * `SKILL.md` and agent files are read so (`parseVendorFrontmatter`): an eval
 * file is the eval format's own document and stays strict YAML
 * (`parseFrontmatter`).
 *
 * `SKILL_NAME_PATTERN` is the server's rule for a skill name (kebab-case,
 * optionally dot-scoped), a strict superset of the Agent Skills rule
 * (lowercase alphanumerics and hyphens), so no skill valid under the open
 * format is refused here. This module is meant to become the pattern's one
 * home; the server's `frontmatter.ts` carries the same regex today. Vendors
 * also publish skills named like titles (`X MCP guide`), which
 * `deriveSkillName` turns into a name the rule accepts.
 */

import { parse as parseYaml } from "yaml";

import { isJsonObject, type JsonObject } from "./documents.js";

/**
 * Kebab-case, optionally scoped with dot-separated namespaces. Every
 * segment between separators is alphanumeric, so a name cannot start or end
 * with a separator or contain consecutive separators. The derived slug
 * renders dots as hyphens.
 */
export const SKILL_NAME_PATTERN = /^[a-z0-9]+([.-][a-z0-9]+)*$/;

/**
 * The name for a skill whose written name does not fit the pattern: every
 * run of characters other than ASCII letters and digits becomes one hyphen,
 * hyphens at either end are dropped, and the rest is lowercased. Lowercasing
 * comes last because it can turn another letter into an ASCII one (the
 * Kelvin sign into `k`). `undefined` when no ASCII letter or digit is left.
 */
export function deriveSkillName(written: string): string | undefined {
  const derived = written
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase();
  return derived === "" ? undefined : derived;
}

export type FrontmatterExtraction =
  | { readonly ok: true; readonly yaml: string; readonly body: string }
  | { readonly ok: false; readonly reason: "missing" | "unclosed" };

/** Split a document into its frontmatter YAML and its body. */
export function extractFrontmatter(content: string): FrontmatterExtraction {
  const lines = content.split(/\r?\n/);
  if (lines.length === 0 || lines[0]?.trim() !== "---") {
    return { ok: false, reason: "missing" };
  }
  for (let i = 1; i < lines.length; i++) {
    if (lines[i]?.trim() === "---") {
      return { ok: true, yaml: lines.slice(1, i).join("\n"), body: lines.slice(i + 1).join("\n") };
    }
  }
  return { ok: false, reason: "unclosed" };
}

export type FrontmatterParse =
  | { readonly ok: true; readonly fields: JsonObject }
  | { readonly ok: false; readonly detail: string };

/**
 * A `key: value` line at the left edge whose value starts like plain text, not
 * like a quoted string, a list, a map, a block, an anchor, an alias, a tag or a
 * comment. The value is matched once, with nothing to backtrack over: the line
 * comes from an uploaded plugin and can be as long as the file.
 */
const PLAIN_LINE = /^([A-Za-z_][\w.-]*):[ \t]+([^\s"'[{|>&*!#][^]*)$/;

/** Whether the value holds `: ` before any trailing comment, which is what YAML refuses. */
function hasPlainColon(value: string): boolean {
  const colon = value.indexOf(": ");
  if (colon === -1) return false;
  const comment = value.indexOf(" #");
  return comment === -1 || colon < comment;
}

/** The block with each such line's value quoted; the block itself when it has none. */
function quotePlainColons(yaml: string): string {
  return yaml
    .split("\n")
    .map((line) => {
      const match = PLAIN_LINE.exec(line);
      return match === null || !hasPlainColon(match[2]!) ? line : `${match[1]}: ${JSON.stringify(match[2]!.trim())}`;
    })
    .join("\n");
}

/**
 * Parse frontmatter YAML into a field map. An empty block is an empty map
 * (the caller decides whether required fields are missing); a scalar or a
 * list where a map was expected is a parse failure with its own detail.
 * `yaml`'s defaults are the safe ones: no custom tags, aliases capped.
 */
export function parseFrontmatter(yaml: string): FrontmatterParse {
  let value: unknown;
  try {
    value = parseYaml(yaml);
  } catch (error) {
    return { ok: false, detail: error instanceof Error ? error.message : String(error) };
  }
  if (value === null || value === undefined) return { ok: true, fields: {} };
  if (!isJsonObject(value)) return { ok: false, detail: "the frontmatter is not a mapping" };
  return { ok: true, fields: value };
}

/**
 * `parseFrontmatter` for a `SKILL.md` or an agent file: a block that is not
 * YAML is read once more with its plain colons as text (module header).
 */
export function parseVendorFrontmatter(yaml: string): FrontmatterParse {
  const strict = parseFrontmatter(yaml);
  if (strict.ok) return strict;
  const quoted = quotePlainColons(yaml);
  if (quoted === yaml) return strict;
  const loose = parseFrontmatter(quoted);
  return loose.ok ? loose : strict;
}
