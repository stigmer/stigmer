/**
 * Pins the domain's unfinished set (../phases.ts): `isActiveExecutionPhase`
 * answers true exactly for `ACTIVE_PHASES`, over every `RunPhase` value, so
 * the list a cancel or terminate writes over (run/lifecycle.ts) and the
 * predicate a session's delete and the idle reads ask can never drift
 * apart.
 */
import { describe, expect, it } from "vitest";

import { RunPhase } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";

import {
  ACTIVE_PHASES,
  isActiveExecutionPhase,
  isTerminalExecutionPhase,
} from "../phases.js";

const EVERY_PHASE = Object.values(RunPhase).filter(
  (value): value is RunPhase => typeof value === "number",
);

describe("ACTIVE_PHASES", () => {
  it("is the set isActiveExecutionPhase answers true for, over every phase", () => {
    const active = EVERY_PHASE.filter((phase) => isActiveExecutionPhase(phase));
    expect(active.map((phase) => RunPhase[phase]).sort()).toEqual(
      ACTIVE_PHASES.map((phase) => RunPhase[phase]).sort(),
    );
  });

  it("names the four unfinished phases, and no terminal one", () => {
    expect(ACTIVE_PHASES.map((phase) => RunPhase[phase])).toEqual([
      "RUN_PENDING",
      "RUN_IN_PROGRESS",
      "RUN_WAITING_FOR_APPROVAL",
      "RUN_PAUSED",
    ]);
    expect(
      ACTIVE_PHASES.filter((phase) => isTerminalExecutionPhase(phase)),
    ).toEqual([]);
  });
});
