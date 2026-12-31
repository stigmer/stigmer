// The desktop's mark on your sessions in Conversations' Yours: the row
// accessory marks a session the embedded runner is still running in the
// background (any session but the one on screen) with the background-run dot,
// and every other row with nothing.

import { render, renderHook, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useBackgroundRunAccessory } from "../background-run";

const runner = vi.hoisted(() => ({ activeSessions: [] as string[] }));

vi.mock("../../hooks/EmbeddedRunnerContext", () => ({
  useRunner: () => ({ activeSessions: runner.activeSessions }),
}));

/** Draws the accessory for one session's row, with `viewed` the session on screen. */
function renderAccessory(id: string, viewed: string | null): void {
  const { result } = renderHook(() => useBackgroundRunAccessory(viewed));
  render(<>{result.current({ id, subject: id, updatedAt: new Date(0) })}</>);
}

beforeEach(() => {
  runner.activeSessions = ["ses_background", "ses_viewed"];
});

describe("desktop background-run accessory", () => {
  it("marks a session running in the background with the background-run dot", () => {
    renderAccessory("ses_background", "ses_viewed");
    expect(screen.getByRole("status", { name: "Running in background" })).toBeTruthy();
  });

  it("marks nothing on the session on screen or on a session with no live run", () => {
    renderAccessory("ses_viewed", "ses_viewed");
    renderAccessory("ses_idle", "ses_viewed");
    expect(screen.queryByRole("status")).toBeNull();
  });
});
