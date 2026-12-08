/**
 * Pins the bound on how long one turn may grow (../turn-length.ts): a turn
 * goes on while its history is under both limits and stops at either; a
 * history with no size (a Temporal server before 1.20) is bounded by its
 * events alone; the ending's sentence names no number, because no count the
 * workflow keeps is the turn's (stigmer#3663); and the wire constants are
 * the bytes clients read.
 */
import { describe, expect, it } from "vitest";

import {
  TURN_HISTORY_BYTES_LIMIT,
  TURN_HISTORY_EVENT_LIMIT,
  TURN_LENGTH_STOP_CAUSE,
  TURN_LENGTH_STOP_KIND,
  TURN_TOO_LONG_COPY,
  TurnTooLong,
  turnHistoryFull,
} from "../turn-length.js";

describe("the bound on one turn's length", () => {
  it("goes on under both limits", () => {
    expect(
      turnHistoryFull({ historyLength: 1_400, historySize: 2 * 1024 * 1024 }),
    ).toBe(false);
    expect(
      turnHistoryFull({
        historyLength: TURN_HISTORY_EVENT_LIMIT - 1,
        historySize: TURN_HISTORY_BYTES_LIMIT - 1,
      }),
    ).toBe(false);
  });

  it("stops at the event limit", () => {
    expect(
      turnHistoryFull({
        historyLength: TURN_HISTORY_EVENT_LIMIT,
        historySize: 1024,
      }),
    ).toBe(true);
  });

  it("stops at the size limit", () => {
    expect(
      turnHistoryFull({
        historyLength: 1_000,
        historySize: TURN_HISTORY_BYTES_LIMIT,
      }),
    ).toBe(true);
  });

  it("bounds a history with no size (a server before 1.20) by its events alone", () => {
    expect(
      turnHistoryFull({
        historyLength: TURN_HISTORY_EVENT_LIMIT - 1,
        historySize: 0,
      }),
    ).toBe(false);
    expect(
      turnHistoryFull({
        historyLength: TURN_HISTORY_EVENT_LIMIT,
        historySize: 0,
      }),
    ).toBe(true);
  });

  it("stops below Temporal's default termination limits", () => {
    expect(TURN_HISTORY_EVENT_LIMIT).toBeLessThan(51_200);
    expect(TURN_HISTORY_BYTES_LIMIT).toBeLessThan(50 * 1024 * 1024);
  });

  it("ends the turn with a sentence that names no number and says how to carry on", () => {
    const ending = new TurnTooLong();
    expect(ending.message).toBe(TURN_TOO_LONG_COPY);
    expect(ending.name).toBe("TurnTooLong");
    expect(TURN_TOO_LONG_COPY).not.toMatch(/\d/);
    expect(TURN_TOO_LONG_COPY).toContain("Send a message to carry on");
  });

  it("is a deliberate limit on the wire: budget_reached / turn_length", () => {
    expect(TURN_LENGTH_STOP_CAUSE).toBe("budget_reached");
    expect(TURN_LENGTH_STOP_KIND).toBe("turn_length");
  });
});
