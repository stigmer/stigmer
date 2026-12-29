/**
 * The two graders over the run's tool calls, in Claude Code's names
 * (../../score/eval/trace.ts):
 *
 *   - `tool_used`: the number of calls to `tool` whose JSON-encoded input
 *     matches the optional `input_match` regex is between `min` (default 1)
 *     and `max` (default unlimited); `min: 0, max: 0` asserts the tool was
 *     never called;
 *   - `tool_order`: both tools were called, and the first call matching
 *     `before` precedes the first call matching `after`.
 *
 * A reason is a sentence a person reads ("used post_adjustment at step 3,
 * where it must not be used"), each tool named as a person reads it
 * (../../score/tool-name.ts). A `tool_used` reason lists the first
 * STEPS_LISTED matching steps and counts the rest, so it stays short
 * however often the tool was called.
 *
 * A tool name compares exactly, except Claude Code's older `Task`, which
 * names `Agent` as it does there. Input patterns run in the pattern pool,
 * each under its own deadline from when a worker takes it (patterns.ts),
 * so a `tool_order`'s second pattern is never cut short by the first's
 * wait or run.
 *
 * Proven by __tests__/graders.test.ts.
 */
import type { EvalGraderCheck, EvalToolRef } from "@stigmer/plugin-package";
import { CLAUDE_TOOL_ALIASES } from "@stigmer/tool-vocabulary";

import type { EvalToolCall, EvalTrace } from "../../score/eval/trace.js";
import { toolNameAsRead } from "../../score/tool-name.js";
import type { PatternRunner } from "./patterns.js";
import { PATTERN_DEADLINE_MS } from "./patterns.js";
import type { GraderVerdict } from "./verdict.js";
import {
  PATTERN_POOL_BUSY_REASON,
  PATTERN_TIME_LIMIT_REASON,
  invalidPatternReason,
  patternFailedReason,
} from "./verdict.js";

type ToolUsedCheck = Extract<EvalGraderCheck, { type: "tool_used" }>;
type ToolOrderCheck = Extract<EvalGraderCheck, { type: "tool_order" }>;

function sameTool(wanted: string, called: string): boolean {
  const canonical = (name: string): string =>
    CLAUDE_TOOL_ALIASES.get(name) ?? name;
  return canonical(wanted) === canonical(called);
}

/**
 * The positions (into `calls`) of the calls to `ref.tool` whose input
 * matches `ref.inputMatch`, or the verdict when the pattern could not run.
 */
async function matchingCalls(
  ref: EvalToolRef,
  calls: ReadonlyArray<EvalToolCall>,
  patterns: PatternRunner,
  budgetMs: number,
): Promise<{ readonly positions: ReadonlyArray<number> } | GraderVerdict> {
  const named: number[] = [];
  calls.forEach((call, position) => {
    if (sameTool(ref.tool, call.name)) {
      named.push(position);
    }
  });
  if (ref.inputMatch === undefined || named.length === 0) {
    return { positions: named };
  }
  const answer = await patterns.count({
    pattern: ref.inputMatch,
    flags: "",
    texts: named.map((position) => calls[position]?.input ?? ""),
    limit: 1,
    budgetMs,
  });
  switch (answer.kind) {
    case "timeout":
      return { notGraded: PATTERN_TIME_LIMIT_REASON };
    case "busy":
      return { notGraded: PATTERN_POOL_BUSY_REASON };
    case "invalid":
      return { notGraded: invalidPatternReason(answer.message) };
    case "failed":
      return { notGraded: patternFailedReason(answer.name) };
    case "counts":
      return {
        positions: named.filter((_, index) => (answer.counts[index] ?? 0) > 0),
      };
    /* v8 ignore next -- @preserve: the exhaustiveness guard over a closed union; no value reaches it */
    default: {
      const exhausted: never = answer;
      return exhausted;
    }
  }
}

/** The most steps a `tool_used` reason lists; the rest are counted. */
const STEPS_LISTED = 20;

/** "step 3", "steps 2 and 4", "steps 1, 2, …, 20 and 280 more". */
function describeSteps(positions: ReadonlyArray<number>): string {
  const listed = positions
    .slice(0, STEPS_LISTED)
    .map((position) => String(position + 1));
  if (positions.length > STEPS_LISTED) {
    return `steps ${listed.join(", ")} and ${positions.length - STEPS_LISTED} more`;
  }
  if (listed.length === 1) {
    return `step ${listed[0]}`;
  }
  return `steps ${listed.slice(0, -1).join(", ")} and ${listed[listed.length - 1]}`;
}

function times(count: number): string {
  return count === 1 ? "once" : `${count} times`;
}

/** Every tool name the run and the check mention, for toolNameAsRead. */
function namesIn(
  trace: EvalTrace,
  refs: ReadonlyArray<EvalToolRef>,
): ReadonlyArray<string> {
  return [
    ...trace.toolCalls.map((call) => call.name),
    ...refs.map((ref) => ref.tool),
  ];
}

function describeRef(ref: EvalToolRef, names: ReadonlyArray<string>): string {
  const tool = toolNameAsRead(ref.tool, names);
  return ref.inputMatch === undefined ? tool : `${tool} with matching input`;
}

function describeRange(min: number, max: number | undefined): string {
  if (max === undefined) {
    return min === 0 ? "any number of times" : `at least ${times(min)}`;
  }
  return min === max ? `exactly ${times(min)}` : `${min} to ${max} times`;
}

export async function gradeToolUsed(
  check: ToolUsedCheck,
  trace: EvalTrace,
  patterns: PatternRunner,
): Promise<GraderVerdict> {
  const ref: EvalToolRef =
    check.inputMatch === undefined
      ? { tool: check.tool }
      : { tool: check.tool, inputMatch: check.inputMatch };
  const matched = await matchingCalls(
    ref,
    trace.toolCalls,
    patterns,
    PATTERN_DEADLINE_MS,
  );
  if (!("positions" in matched)) {
    return matched;
  }
  const count = matched.positions.length;
  const within =
    count >= check.min && (check.max === undefined || count <= check.max);
  const tool = describeRef(ref, namesIn(trace, [ref]));
  if (check.max === 0) {
    return {
      passed: within,
      reason:
        count === 0
          ? `never used ${tool}, as it must not be`
          : `used ${tool} at ${describeSteps(matched.positions)}, where it must not be used`,
    };
  }
  // The usual check, "must use it": its plain fact alone, never the range's arithmetic.
  if (count === 0 && check.min === 1 && check.max === undefined) {
    return { passed: false, reason: `never used ${tool}, which it must use` };
  }
  const used =
    count === 0
      ? `never used ${tool}`
      : `used ${tool} ${times(count)}, at ${describeSteps(matched.positions)}`;
  return {
    passed: within,
    reason: `${used}; it must be used ${describeRange(check.min, check.max)}`,
  };
}

export async function gradeToolOrder(
  check: ToolOrderCheck,
  trace: EvalTrace,
  patterns: PatternRunner,
): Promise<GraderVerdict> {
  const before = await matchingCalls(
    check.before,
    trace.toolCalls,
    patterns,
    PATTERN_DEADLINE_MS,
  );
  if (!("positions" in before)) {
    return before;
  }
  const after = await matchingCalls(
    check.after,
    trace.toolCalls,
    patterns,
    PATTERN_DEADLINE_MS,
  );
  if (!("positions" in after)) {
    return after;
  }
  const firstBefore = before.positions[0];
  const firstAfter = after.positions[0];
  const names = namesIn(trace, [check.before, check.after]);
  const first = describeRef(check.before, names);
  const second = describeRef(check.after, names);
  if (firstBefore === undefined || firstAfter === undefined) {
    const missing = [
      ...(firstBefore === undefined ? [first] : []),
      ...(firstAfter === undefined ? [second] : []),
    ];
    return { passed: false, reason: `never used ${missing.join(" or ")}` };
  }
  return firstBefore < firstAfter
    ? {
        passed: true,
        reason: `used ${first} at step ${firstBefore + 1}, before ${second} at step ${firstAfter + 1}`,
      }
    : {
        passed: false,
        reason: `used ${second} at step ${firstAfter + 1}, before ${first} at step ${firstBefore + 1}; ${second} must come after ${first}`,
      };
}
