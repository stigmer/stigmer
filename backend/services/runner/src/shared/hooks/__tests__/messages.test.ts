/**
 * Pins the sentence a person's skip or refusal reaches the model as, on both
 * engines: their comment, trimmed, then exactly one sentence stop before the
 * runner's instruction. A comment that already ends in ".", "!" or "?" keeps
 * its own stop and gets no second one, so the CLI's deny reasons (which end
 * in a period) never read "..", and a question never reads "?.". A comment of
 * only whitespace counts as no comment. The text is the function's own,
 * deterministic output, so whole sentences are compared.
 */

import { describe, expect, it } from "vitest";
import { personDecisionSentence } from "../messages.js";

const TOOL = "run_shell";

it("asks the model to disclose the unattended refusal without attributing it to a person", () => {
  const reason = "No one could answer: the session ran without a terminal.";
  expect(personDecisionSentence(TOOL, "reject", reason)).toBe(
    `Tool '${TOOL}' was denied. ${reason} Do not retry it. Tell the user which command or tool you could not run and why.`,
  );
});

const ACTIONS = [
  {
    action: "reject",
    withComment: (said: string) =>
      `Tool '${TOOL}' was rejected by the user: ${said} Do not retry it; proceed by taking their objection into account.`,
    bare: `Tool '${TOOL}' was rejected by the user. Do not retry it; proceed by taking their objection into account.`,
  },
  {
    action: "skip",
    withComment: (said: string) => `Tool '${TOOL}' was skipped by user: ${said} Please proceed without this operation.`,
    bare: `Tool '${TOOL}' was skipped by user. Please proceed without this operation.`,
  },
] as const;

describe.each(ACTIONS)("personDecisionSentence, $action", ({ action, withComment, bare }) => {
  it("ends a comment with no stop with one period", () => {
    expect(personDecisionSentence(TOOL, action, "use make clean instead")).toBe(withComment("use make clean instead."));
  });

  it("adds no second period after a comment that ends in one", () => {
    const said = "Denied at the terminal: carry on without this call.";
    expect(personDecisionSentence(TOOL, action, said)).toBe(withComment(said));
  });

  it.each(["not on main!", "did you mean the staging branch?"])("keeps %j's own stop and adds none", (said) => {
    expect(personDecisionSentence(TOOL, action, said)).toBe(withComment(said));
  });

  it("trims the comment before it looks for a stop", () => {
    expect(personDecisionSentence(TOOL, action, "  wrong repo.\n")).toBe(withComment("wrong repo."));
    expect(personDecisionSentence(TOOL, action, "\twrong repo ")).toBe(withComment("wrong repo."));
  });

  it.each(["", "   ", "\n\t "])("treats %j as no comment", (said) => {
    expect(personDecisionSentence(TOOL, action, said)).toBe(bare);
  });
});
