// Framework-agnostic authorization-provenance labels for every Stigmer surface.
//
// describeApprovalPolicySource maps the rule that decided a tool call's
// approval requirement (`stigmer.permission.asked`'s `policy_source`, one word
// such as `builtin_category` or `hook`; the fold's `ToolAsk.policySource`) to
// a short human phrase. It is shared by @stigmer/react-sdk (the ApprovalCard
// "why-gated" line and the tool-call detail view) and @stigmer/ink-ui (the
// terminal approval prompt). The phrasing is intrinsic to the source's
// semantics so the same label reads correctly whether the call is still
// waiting (a gating source -> "required by ...") or already cleared (a bypass
// source -> "auto-approved ...").
//
// approveAllSubject is the one rule for what an "approve all" answer names:
// the words after "all" ("shell commands", "github tools"), truthful to the
// class the server's grant leases, so no surface's label implies a broader
// bypass than the grant makes. The terminal prompt and the CLI's line
// question read it; the React card keeps its own copy in "Allow" words.

import type { ToolUse } from "@stigmer/session-log";
import { resolveToolKind } from "./tool-view.js";

/**
 * Returns a short human phrase describing a tool call's authorization
 * provenance, or `null` for an empty or unknown source (a call that needed no
 * approval: a read-only built-in, or an MCP tool its server does not mark
 * destructive), so callers render nothing rather than a misleading default.
 *
 * `source` is the ask's `policy_source` word. `hook` is the ask's
 * `policy_hook`: the plugin whose hook decided it, empty when the agent's own
 * hooks did. It is read only for `hook`.
 */
export function describeApprovalPolicySource(
  source: string,
  hook = "",
): string | null {
  switch (source) {
    case "hook":
      return hook === "" ? "decided by the agent's hook" : `decided by the ${hook} plugin's hook`;
    case "builtin_category":
      return "required by built-in tool policy";
    case "annotation_destructive_tighten":
      return "required: marked destructive by the server";
    case "auto_approve_all":
      return "auto-approved by a run-wide bypass";
    case "approval_lease":
      return "auto-approved by a run lease";
    case "unattended_skip":
      return "skipped: approval not available on this surface";
    default:
      return null;
  }
}

/**
 * Returns whether a policy source carries information worth surfacing inline at
 * the approval gate, versus the everyday default ("this tool category just
 * requires approval") that is noise next to the action it is already gating.
 *
 * The default gating reason for a built-in, `builtin_category`, explains nothing the user does
 * not already infer from the tool itself, so it is suppressed from the card (the
 * full phrase stays available on hover where a surface chooses to show a chip).
 * The remaining sources each change the user's understanding of *why* this
 * particular call is held — a server marking the tool destructive, or
 * (post-execution) a bypass/lease that cleared it — and so are worth showing.
 * An empty source is never informative (an ungated call).
 *
 * This is the headless policy behind the gate's "smart-suppress" provenance
 * chip; rendering lives in the consuming surface.
 */
export function isInformativePolicySource(source: string): boolean {
  switch (source) {
    case "annotation_destructive_tighten":
    case "auto_approve_all":
    case "approval_lease":
    // An unattended skip is a platform RESOLUTION, not an everyday gating
    // default: an org admin reviewing a channel conversation (a read-only
    // observer) needs to see why the tool did not run — and that no human
    // declined it.
    case "unattended_skip":
    // A hook is a policy someone installed on purpose: the person deciding
    // should see whose it is.
    case "hook":
      return true;
    default:
      return false;
  }
}

/**
 * The "approve all" label for a call a hook asked about. Approving all of it
 * leases exactly that hook's asks on that tool, so the label names both:
 * "Approve all shell commands the safety plugin asks about". `subject` is the
 * surface's name for the tool's calls ("shell commands", "file edits").
 */
export function hookApproveAllLabel(subject: string, hook: string): string {
  return `Approve all ${subject} ${hookAskers(hook)}`;
}

/**
 * The words after "Approve all" for a waiting call: the class its grant
 * leases for the rest of the turn, never more.
 *
 * When a hook asked, the grant leases that hook's asks on that one tool, so
 * the words name both ("shell commands the safety plugin asks about") and a
 * file write and a file edit stay apart. Otherwise the grant leases the call's
 * MCP server ("github tools") or its approval category, where a file write
 * and a file edit are one class ("file edits") exactly as the runner's
 * approval category collapses them; a call of no class reads "of this kind".
 */
export function approveAllSubject(toolUse: ToolUse): string {
  if (toolUse.ask?.policySource === "hook") {
    return `${hookLeaseSubject(toolUse)} ${hookAskers(toolUse.ask.policyHook)}`;
  }
  if (toolUse.mcpServerName !== "") return `${toolUse.mcpServerName} tools`;
  switch (resolveToolKind(toolUse)) {
    case "shell":
      return "shell commands";
    case "file_delete":
      return "file deletions";
    case "file_write":
    case "file_edit":
      return "file edits";
    default:
      return "of this kind";
  }
}

// Whose asks a hook grant leases: the named plugin's, or the agent's own hooks'.
function hookAskers(hook: string): string {
  return hook === "" ? "the agent's hooks ask about" : `the ${hook} plugin asks about`;
}

// What a hook grant covers: one tool's calls, so a write and an edit stay apart.
function hookLeaseSubject(toolUse: ToolUse): string {
  if (toolUse.mcpServerName !== "") return `${toolUse.name} calls`;
  switch (resolveToolKind(toolUse)) {
    case "shell":
      return "shell commands";
    case "file_delete":
      return "file deletions";
    case "file_write":
      return "file writes";
    case "file_edit":
      return "file edits";
    default:
      return `${toolUse.name} calls`;
  }
}
