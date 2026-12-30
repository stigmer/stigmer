/**
 * Pins the session list both places draw: day groups against a frozen
 * instant, a row per session routed to `/sessions/<id>` with its entry, the
 * open session lit, the accessory inside its row, the loading rows, the
 * failure with Try again (never an empty list it cannot know), the empty
 * state that says what a session is, and the closing line when the server
 * listed only the newest. Both densities draw each state.
 */
import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import { render, screen, cleanup, within, fireEvent } from "@testing-library/react";
import { SessionList, type SessionListActivity } from "../SessionList";
import type { RecentActivityEntry } from "../../activity/types";
import type { RenderSidebarLink } from "../../sidebar/types";

beforeAll(() => {
  // happy-dom lacks ResizeObserver, which Base UI positioners observe.
  if (!("ResizeObserver" in globalThis)) {
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

afterEach(cleanup);

const NOW = new Date("2026-07-20T11:00:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

const ENTRIES: readonly RecentActivityEntry[] = [
  { id: "ses_today", subject: "Is the July rent accrual on the right account?", updatedAt: hoursAgo(2) },
  { id: "ses_yesterday", subject: "Vendor credits for July", updatedAt: hoursAgo(26) },
];

const anchor: RenderSidebarLink = ({ id, href, className, children, "aria-current": current }) => (
  <a href={href} data-row-id={id} aria-current={current} className={className}>
    {children}
  </a>
);

function draw(activity: SessionListActivity, extra: Partial<Parameters<typeof SessionList>[0]> = {}) {
  return render(<SessionList activity={activity} renderLink={anchor} now={NOW} {...extra} />);
}

describe.each(["regular", "compact"] as const)("SessionList (%s)", (density) => {
  it("groups the sessions by day against the frozen instant and stamps when each moved", () => {
    draw({ entries: ENTRIES }, { density });
    expect(screen.getByText("Today")).toBeTruthy();
    expect(screen.getByText("Yesterday")).toBeTruthy();
    expect(screen.getByText("2h")).toBeTruthy();
  });

  it("hands each row its entry and routes it to its session", () => {
    const seen: Record<string, string> = {};
    const spy: RenderSidebarLink = (props) => {
      if (props.entry) seen[props.entry.id] = props.href;
      return anchor(props);
    };
    draw({ entries: ENTRIES }, { density, renderLink: spy });
    expect(seen).toEqual({ ses_today: "/sessions/ses_today", ses_yesterday: "/sessions/ses_yesterday" });
  });

  it("lights only the open session", () => {
    const { container } = draw({ entries: ENTRIES }, { density, activeSessionId: "ses_today" });
    expect(container.querySelector('[data-row-id="ses_today"]')!.getAttribute("aria-current")).toBe("page");
    expect(container.querySelector('[data-row-id="ses_yesterday"]')!.getAttribute("aria-current")).toBeNull();
  });

  it("draws the accessory inside its row", () => {
    const { container } = draw(
      { entries: ENTRIES },
      { density, renderEntryAccessory: (e) => (e.id === "ses_today" ? <span data-testid="run-dot" /> : null) },
    );
    const row = container.querySelector('[data-row-id="ses_today"]') as HTMLElement;
    expect(within(row).getByTestId("run-dot")).toBeTruthy();
  });

  it("draws loading rows while the first read is out", () => {
    draw({ entries: [], isLoading: true }, { density });
    expect(screen.getByText("Loading sessions")).toBeTruthy();
  });

  it("says the sessions couldn't be loaded, offers Try again, and claims no empty list", () => {
    const refetch = vi.fn();
    draw({ entries: [], error: new Error("backend down"), refetch }, { density });
    expect(screen.getByText("Couldn't load your sessions.")).toBeTruthy();
    expect(screen.queryByText("No sessions yet")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it("says what a session is and how to start one when there are none", () => {
    draw({ entries: [] }, { density });
    expect(screen.getByText("No sessions yet")).toBeTruthy();
    expect(
      screen.getByText(
        "A session is you working with an agent: start one with New session, or press Start session on an agent's page.",
      ),
    ).toBeTruthy();
  });

  it("ends with a line when the server listed only the newest, and with none when the list is whole", () => {
    const { rerender } = draw({ entries: ENTRIES, limit: 30 }, { density });
    expect(screen.getByText("Your 30 newest sessions are listed; older ones are not shown.")).toBeTruthy();
    rerender(<SessionList activity={{ entries: ENTRIES, limit: null }} renderLink={anchor} now={NOW} density={density} />);
    expect(screen.queryByText(/newest sessions are listed/)).toBeNull();
  });
});

describe("SessionList densities", () => {
  it("draws regular rows on the page's tokens and compact rows on the sidebar's", () => {
    const { container, rerender } = draw({ entries: ENTRIES }, { activeSessionId: "ses_today" });
    expect(container.querySelector('[data-row-id="ses_today"]')!.className).toContain("stg:bg-primary-subtle");
    rerender(
      <SessionList activity={{ entries: ENTRIES }} renderLink={anchor} now={NOW} density="compact" activeSessionId="ses_today" />,
    );
    expect(container.querySelector('[data-row-id="ses_today"]')!.className).toContain("stg:bg-sidebar-accent");
  });

  it("offers no Try again when the host gives no way to read again", () => {
    draw({ entries: [], error: new Error("backend down") }, { density: "compact" });
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });
});
