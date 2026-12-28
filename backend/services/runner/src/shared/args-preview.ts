/**
 * Harness-agnostic sanitization of tool arguments for the `args_preview` field.
 *
 * `args_preview` is the human-readable, UI-facing projection of a tool call's
 * arguments. It is surfaced on the approval card, the CLI, and the web console.
 * So it must always be SMALL and VALID JSON: the per-tool offload does not touch it, and the aggregate size backstop
 * would replace an oversized preview with an unparseable marker.
 *
 * ONE preview rule for every row (since #1097): the transcript builder
 * stamps every tool row's preview through {@link buildElidedArgsPreview} over
 * {@link SALIENT_ARG_FIELDS}, as `message.proto` promises — sanitized,
 * redacted, at creation, for inline visibility. Until then there were two
 * rules: Stigmer stamped a whole-string-truncating `sanitizeArgsPreview` on
 * gated rows only (a preview that could truncate to invalid JSON, acceptable
 * only because the Stigmer harness's resume never re-parsed it), and another stream path
 * stamped `JSON.stringify(args)` unredacted. Both are
 * gone; this module holds the one builder and the one salient list.
 *
 * THE PREVIEW NEVER CARRIES A VALUE IT CANNOT CARRY WHOLE. A non-salient
 * string over the per-value cap is left out of the preview — not replaced by
 * an in-band marker. The marker this module wrote until #1097 (`"[381
 * chars]"`) was a string no reader could tell from content: the approval gate
 * rendered it as the file the user was asked to approve (stigmer#1107). An
 * absent key is the out-of-band signal every reader already handles — a
 * surface that needs the whole value reads the row's `args`, the way the
 * gate does now; the codebase's precedent for "content not included" is a
 * typed fact on the wire (file review's `FileReviewBlockReason`), never a
 * display string, and the approval projection gaining such a fact is a
 * follow-up of its own. The cost, named: the CLI's and ink's one-line preview
 * loses the value's size.
 */

import { SECRET_ARG_KEYS, isSecretArgKey } from "@stigmer/tool-vocabulary";

/**
 * The exact argument names whose values are secrets and must never appear
 * in a preview, on a row's `args`, or in an approval message
 * (stigmer#1119); {@link isSecretArgKey} is the rule actually applied,
 * which also matches compound secret names (`api_token`, `accessToken`).
 * The table is `@stigmer/tool-vocabulary`'s, whose custom-tool check
 * refuses a host tool whose input declares a secret name (its host would
 * read the marker where the agent wrote a value). Clients mirror it
 * to hide the values on rows persisted before the runner redacted `args`
 * (`@stigmer/client`'s `isSecretArgKey`); the shared, machine-checked
 * contract is `test/fixtures/tool-view/secret-args.json`.
 */
export const SENSITIVE_ARG_KEYS: ReadonlySet<string> = SECRET_ARG_KEYS;

/**
 * Top-level tool-argument fields, in priority order, that identify the specific
 * resource a built-in tool acts on — the values a preview must carry
 * VERBATIM, however long, because a person approves the resource they read
 * there. The list spans both taxonomies' arg shapes: deepagents' and
 * Claude's file tools send `file_path` (some `path`), and both name a shell
 * command `command`.
 */
export const SALIENT_ARG_FIELDS = ["file_path", "path", "command"] as const;

/**
 * Redact secret-keyed values (see {@link SENSITIVE_ARG_KEYS}), preserving every
 * other entry verbatim. The first step of the preview builder, and the shape
 * stamped as `args` on every row: by the transcript builder on every row with
 * args (since stigmer#1119), and on a proposed row the harness recovered from
 * its engine's state (issue #754's header fix). Full enough for the UI's
 * path/primary-arg extraction, never carrying a secret value.
 */
export function redactSensitiveArgs(
  args: Record<string, unknown>,
): Record<string, unknown> {
  const redacted: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    redacted[key] = isSecretArgKey(key) ? "[REDACTED]" : value;
  }
  return redacted;
}

/** Per-string-value cap for {@link buildElidedArgsPreview}. */
const MAX_PREVIEW_VALUE_LENGTH = 200;

/**
 * Build a compact, ALWAYS-VALID `args_preview` from a tool call's full,
 * authoritative arguments.
 *
 * Leaves oversized string *values* out — every other key and the JSON
 * structure kept — rather than truncating the whole string. Two invariants
 * make it safe to show at a gate:
 *  - It NEVER elides a salient field (the file path or shell command a
 *    person approves must survive verbatim).
 *  - It redacts secret keys.
 *
 * For short, secret-free args the output is exactly `JSON.stringify(args)`.
 * The heavy content (a whole-file body, a large diff) lives on `file_changes`
 * (offloaded to a ref when large) and `args` (bounded by the size backstop), so
 * the preview itself stays small even for a multi-MB write. Unserializable
 * args (a cycle) yield `""`, never a thrown row.
 *
 * @param args the full tool arguments
 * @param salientFields keys whose values must be preserved verbatim (identity)
 */
export function buildElidedArgsPreview(
  args: Record<string, unknown>,
  salientFields: readonly string[],
): string {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    if (isSecretArgKey(key)) {
      out[key] = "[REDACTED]";
      continue;
    }
    const oversized = typeof value === "string" && value.length > MAX_PREVIEW_VALUE_LENGTH;
    // An oversized non-salient value is left out, never marked (see the header).
    if (oversized && !salientFields.includes(key)) continue;
    out[key] = value;
  }
  try {
    return JSON.stringify(out);
  } catch {
    return "";
  }
}
