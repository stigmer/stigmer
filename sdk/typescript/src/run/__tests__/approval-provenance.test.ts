// Pins the provenance labels every surface shows for a tool call's approval
// source, which sources the approval card surfaces inline, the "approve all"
// label for a call a hook asked about, and the words after "all" for any
// waiting call (approveAllSubject), which must never name more than the
// server's grant leases. The phrases are shared by the React card, the ink
// prompt and the CLI's line question, so a change here is a user-visible
// change on each.
import { describe, it, expect } from "vitest";
import type { ToolUse } from "@stigmer/session-log";
import {
  approveAllSubject,
  describeApprovalPolicySource,
  hookApproveAllLabel,
  isInformativePolicySource,
} from "../approval-provenance";
import { toolUseOf } from "./tool-use";

describe("describeApprovalPolicySource", () => {
  it("maps each known source to a stable human phrase", () => {
    expect(describeApprovalPolicySource("builtin_category")).toBe(
      "required by built-in tool policy",
    );
    expect(
      describeApprovalPolicySource("annotation_destructive_tighten"),
    ).toBe("required: marked destructive by the server");
    expect(describeApprovalPolicySource("auto_approve_all")).toBe(
      "auto-approved by a run-wide bypass",
    );
    expect(describeApprovalPolicySource("approval_lease")).toBe(
      "auto-approved by a run lease",
    );
    expect(describeApprovalPolicySource("unattended_skip")).toBe(
      "skipped: approval not available on this surface",
    );
  });

  it("names the hook that decided, or the agent's own hooks", () => {
    expect(describeApprovalPolicySource("hook", "safety")).toBe(
      "decided by the safety plugin's hook",
    );
    expect(describeApprovalPolicySource("hook")).toBe("decided by the agent's hook");
    expect(isInformativePolicySource("hook")).toBe(true);
  });

  it("returns null for an empty source (a call that needed no approval)", () => {
    expect(describeApprovalPolicySource("")).toBeNull();
  });

  it("returns null for an unknown word", () => {
    for (const unknown of ["user_override", "BUILTIN_CATEGORY", "later_rule"]) {
      expect(describeApprovalPolicySource(unknown)).toBeNull();
    }
  });
});

describe("isInformativePolicySource", () => {
  it("suppresses the everyday default gating reason", () => {
    // These add nothing beyond "this tool needs approval" — noise at the gate.
    expect(isInformativePolicySource("builtin_category")).toBe(false);
    expect(isInformativePolicySource("")).toBe(false);
  });

  it("surfaces reasons that change the user's understanding of the gate", () => {
    expect(
      isInformativePolicySource("annotation_destructive_tighten"),
    ).toBe(true);
    expect(isInformativePolicySource("auto_approve_all")).toBe(true);
    expect(isInformativePolicySource("approval_lease")).toBe(true);
    expect(isInformativePolicySource("unattended_skip")).toBe(true);
  });

  it("only surfaces a reason that also has a phrase to show", () => {
    // The card renders `isInformative(source) && describe(source) != null`; the
    // two must never disagree for a surfaced source.
    for (const source of [
      "annotation_destructive_tighten",
      "auto_approve_all",
      "approval_lease",
      "unattended_skip",
    ]) {
      expect(describeApprovalPolicySource(source)).not.toBeNull();
    }
  });
});

describe("hookApproveAllLabel", () => {
  it("names what the lease covers and whose asks it is", () => {
    expect(hookApproveAllLabel("shell commands", "safety")).toBe(
      "Approve all shell commands the safety plugin asks about",
    );
    expect(hookApproveAllLabel("file writes", "")).toBe("Approve all file writes the agent's hooks ask about");
  });
});

// A waiting call of `name` (on `mcp`'s server, when given), asked about by
// `hook` when it is a string ("" for the agent's own hooks).
function waiting(name: string, opts: { mcp?: string; hook?: string; custom?: boolean } = {}): ToolUse {
  const tool = toolUseOf({ name, mcpServerSlug: opts.mcp });
  return {
    ...tool,
    state: "waiting",
    result: undefined,
    custom: opts.custom ?? false,
    ask: {
      id: `${tool.id}.ask`,
      message: "",
      argsPreview: "",
      policySource: opts.hook === undefined ? "builtin_category" : "hook",
      policyHook: opts.hook ?? "",
      processedAt: "",
    },
  };
}

describe("approveAllSubject", () => {
  it.each([
    { name: "execute", mcp: undefined, subject: "shell commands" },
    { name: "write_file", mcp: undefined, subject: "file edits" },
    { name: "edit_file", mcp: undefined, subject: "file edits" },
    { name: "delete_file", mcp: undefined, subject: "file deletions" },
    { name: "create_issue", mcp: "github", subject: "github tools" },
    { name: "web_fetch", mcp: undefined, subject: "of this kind" },
  ])("names the class a grant on $name leases", ({ name, mcp, subject }) => {
    expect(approveAllSubject(waiting(name, { mcp }))).toBe(subject);
  });

  it("never gives an app's own tool a built-in's class, even under a built-in's name", () => {
    expect(approveAllSubject(waiting("execute", { custom: true }))).toBe("of this kind");
  });

  it.each([
    { name: "execute", mcp: undefined, hook: "safety", subject: "shell commands the safety plugin asks about" },
    { name: "write_file", mcp: undefined, hook: "safety", subject: "file writes the safety plugin asks about" },
    { name: "edit_file", mcp: undefined, hook: "", subject: "file edits the agent's hooks ask about" },
    { name: "delete_file", mcp: undefined, hook: "", subject: "file deletions the agent's hooks ask about" },
    { name: "create_issue", mcp: "github", hook: "safety", subject: "create_issue calls the safety plugin asks about" },
    { name: "web_fetch", mcp: undefined, hook: "", subject: "web_fetch calls the agent's hooks ask about" },
  ])("names a hook's grant on $name by that one tool and that hook", ({ name, mcp, hook, subject }) => {
    expect(approveAllSubject(waiting(name, { mcp, hook }))).toBe(subject);
  });

  it("reads as the hook label's words after \"Approve all\"", () => {
    const tool = waiting("execute", { hook: "safety" });
    expect(`Approve all ${approveAllSubject(tool)}`).toBe(hookApproveAllLabel("shell commands", "safety"));
  });
});
