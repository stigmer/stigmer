/**
 * Pins the top bar's status chip. At 1024px and up it says the state as a
 * live status beside its dot (in the status hues: pending before anything
 * runs, ready while it runs, failed when it stopped) with its one act, and a
 * reason opens from the words. Below 1024px it is the dot alone, named by
 * the state, opening the words, the reason and the act: the act stays
 * reachable at every width.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ConsoleStatusChip } from "../ConsoleStatusChip";

/** Whether the window is narrower than the bar's fold point. */
let narrow = false;

beforeEach(() => {
  narrow = false;
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query: string) =>
      ({
        matches: query.includes("max-width: 1023") ? narrow : false,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList,
  );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const REASON = "The agents' process exited: port 7466 is in use by another app.";

function dotIn(element: Element): string {
  return element.querySelector("[aria-hidden='true']")?.getAttribute("class") ?? "";
}

describe("ConsoleStatusChip at 1024px and up", () => {
  it("says the state as a live status, its dot in the pending hue before anything runs, with no act", () => {
    render(<ConsoleStatusChip tone="quiet" label="Agents start with a conversation" />);
    const status = screen.getByRole("status");
    expect(status.textContent).toBe("Agents start with a conversation");
    expect(dotIn(status.parentElement as Element)).toContain("stg:bg-status-pending");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("draws a running state's dot in the ready hue", () => {
    render(<ConsoleStatusChip tone="live" label="Agents working on 2 conversations" />);
    expect(dotIn(screen.getByRole("status").parentElement as Element)).toContain("stg:bg-status-ready");
  });

  it("offers its one act beside the words, and holds it while it runs", () => {
    const onClick = vi.fn();
    const { rerender } = render(
      <ConsoleStatusChip tone="alert" label="Agents stopped" action={{ label: "Restart", onClick }} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Restart" }));
    expect(onClick).toHaveBeenCalledTimes(1);
    rerender(
      <ConsoleStatusChip tone="alert" label="Agents stopped" action={{ label: "Restart", onClick, busy: true }} />,
    );
    const busy = screen.getByRole("button", { name: "Restart" }) as HTMLButtonElement;
    expect(busy.disabled).toBe(true);
    expect(busy.getAttribute("aria-busy")).toBe("true");
  });

  it("opens the reason from the words when there is one, the act beside them too", async () => {
    const onClick = vi.fn();
    render(
      <ConsoleStatusChip
        tone="alert"
        label="Agents couldn't start"
        detail={REASON}
        action={{ label: "Try again", onClick }}
      />,
    );
    expect(screen.getByRole("status").textContent).toBe("Agents couldn't start");
    expect(screen.queryByText(REASON)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Agents couldn't start" }));
    expect(await screen.findByText(REASON)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Try again" })).toHaveLength(2);
  });
});

describe("ConsoleStatusChip below 1024px", () => {
  it("is the dot alone, named by the state, which it still says as a live status", () => {
    narrow = true;
    render(<ConsoleStatusChip tone="live" label="Agents ready" />);
    const dot = screen.getByRole("button", { name: "Agents ready" });
    expect(dot.textContent).toBe("");
    expect(dotIn(dot)).toContain("stg:bg-status-ready");
    expect(screen.getByRole("status").textContent).toBe("Agents ready");
  });

  it("opens the words, the reason and the act from the dot", async () => {
    narrow = true;
    const onClick = vi.fn();
    render(
      <ConsoleStatusChip
        tone="alert"
        label="Agents stopped"
        detail={REASON}
        action={{ label: "Restart", onClick }}
      />,
    );
    expect(screen.queryByRole("button", { name: "Restart" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Agents stopped" }));
    expect(await screen.findByText(REASON)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Restart" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("draws no browser focus ring on the words it opens with no act, which take the focus themselves", async () => {
    narrow = true;
    render(<ConsoleStatusChip tone="live" label="Agents working on 1 conversation" />);
    fireEvent.click(screen.getByRole("button", { name: "Agents working on 1 conversation" }));
    const popup = await screen.findByRole("dialog");
    expect(popup.textContent).toContain("Agents working on 1 conversation");
    expect(popup.className).toContain("stg:outline-none");
  });
});
