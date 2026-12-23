"use client";

/**
 * The line on top of an editor whose save needs the agent's computer, shown
 * while it has none: a rule (every hook runs a command) and an Environment
 * (the sandbox it sets up is the computer's). The server refuses either on an
 * agent without one (`domain/run/computer.ts`, `whyAgentNeedsComputer`), so
 * the editor says so, offers to give it one, and its Save waits until then.
 * Giving it one is its own save, a new version of the agent, as the
 * Computer switch's is.
 *
 * Pinned by `__tests__/HooksEditor.test.tsx`, `__tests__/ToolsEditor.test.tsx`
 * and `../__tests__/AgentDetailView.environment.test.tsx`.
 */

import { Notice } from "../../internal/surface/Notice.js";

/** Props for {@link ComputerNeeded}. */
export interface ComputerNeededProps {
  /** What needs it, as the line starts: "A rule", "An environment". */
  readonly what: string;
  /** Turns the computer on: one save. */
  readonly onGive: () => void;
  readonly busy: boolean;
}

/** Says the editor's save needs a computer, with the act that gives the agent one. */
export function ComputerNeeded({ what, onGive, busy }: ComputerNeededProps) {
  return (
    <Notice
      tone="plain"
      role="note"
      headline={`${what} needs a computer, and this agent has none.`}
      act={{ label: "Give it a computer", onClick: onGive, busy }}
      actSize="xs"
    >
      <p className="stg:m-0">Give it one and this can be saved.</p>
    </Notice>
  );
}
