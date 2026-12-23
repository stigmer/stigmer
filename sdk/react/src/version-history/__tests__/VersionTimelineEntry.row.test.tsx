/**
 * The shared version row: "Version N" where the history numbers versions,
 * else the short code; Current (or the page's word for it) and the tag;
 * when it was saved ("Just now" under a minute, else the day) and who
 * saved it, by name, else email, else id; the note unless the page hides
 * it; and the lines the page adds, in order.
 */
import { describe, it, expect, afterEach } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import {
  VersionTimelineEntry,
  versionSavedWhen,
} from "../VersionTimelineEntry";
import type { VersionEntry } from "../types";

afterEach(cleanup);

const BASE: VersionEntry = {
  id: "f".repeat(64),
  label: "ffffffffffff",
  timestamp: new Date("2026-07-14T10:00:00Z"),
};

describe("VersionTimelineEntry's row", () => {
  it("names a numbered version by its number, with Current, its tag, its note and who saved it", () => {
    render(
      <VersionTimelineEntry
        entry={{
          ...BASE,
          number: 8,
          isCurrent: true,
          tag: "stable",
          sublabel: "tighter review",
          actor: {
            id: "ida_grace",
            displayName: "Grace Hopper",
            email: "grace@example.com",
          },
        }}
        lines={[
          "Instructions: 2 lines changed",
          "12 answers, 3 with a problem",
        ]}
      />,
    );
    const row = screen.getByRole("button");
    expect(within(row).getByText("Version 8")).toBeTruthy();
    expect(within(row).getByText("Current")).toBeTruthy();
    expect(within(row).getByText("stable")).toBeTruthy();
    expect(within(row).getByText("tighter review")).toBeTruthy();
    expect(row.textContent).toContain(" · Grace Hopper");
    expect(row.textContent).not.toContain("ffffffffffff");
    const text = row.textContent ?? "";
    expect(text.indexOf("Instructions: 2 lines changed")).toBeLessThan(
      text.indexOf("12 answers, 3 with a problem"),
    );
  });

  it("shows the code where the history isn't numbered, the page's word for Current, and hides the note when asked", () => {
    render(
      <VersionTimelineEntry
        entry={{
          ...BASE,
          isCurrent: true,
          sublabel: "tighter review",
          actor: { id: "ida_ada", email: "ada@example.com" },
        }}
        currentLabel="Current again"
        showNote={false}
      />,
    );
    const row = screen.getByRole("button");
    expect(within(row).getByText("ffffffffffff")).toBeTruthy();
    expect(within(row).getByText("Current again")).toBeTruthy();
    expect(within(row).queryByText("tighter review")).toBeNull();
    expect(row.textContent).toContain(" · ada@example.com");
  });

  it("falls back to the saver's id, and names no one when there is no saver", () => {
    render(
      <VersionTimelineEntry
        entry={{ ...BASE, number: 1, actor: { id: "ida_ada" } }}
      />,
    );
    expect(screen.getByRole("button").textContent).toContain(" · ida_ada");
    cleanup();
    render(<VersionTimelineEntry entry={{ ...BASE, number: 1 }} />);
    expect(screen.getByRole("button").textContent).not.toContain(" · ");
  });

  it("says Just now for a save under a minute old, else the day", () => {
    const now = new Date("2026-07-14T10:00:30Z");
    expect(versionSavedWhen(new Date("2026-07-14T10:00:00Z"), now)).toBe(
      "Just now",
    );
    expect(versionSavedWhen(new Date("2026-07-14T09:58:00Z"), now)).not.toBe(
      "Just now",
    );
    expect(versionSavedWhen(new Date("2026-07-01T10:00:00Z"), now)).toMatch(
      /Jul\s*1|1\s*Jul/,
    );
  });
});
