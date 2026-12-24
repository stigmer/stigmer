/**
 * Pins the rooms part: a `nav` named by its label whose open room is
 * `aria-current="page"`; a press opens a room, kept by the part or handed
 * to the caller when it owns `room`; an unknown room opens the first; the
 * arrow keys, Home and End move focus between rooms without opening one;
 * group headings are for the eye only; every mark carries its spoken
 * words after the room's name; and a tally is drawn muted, where a count
 * (something that needs the person) is red.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DetailRooms, type DetailRoomGroup } from "../DetailRooms";

afterEach(cleanup);

const GROUPS: readonly DetailRoomGroup[] = [
  { rooms: [{ id: "overview", label: "Overview" }] },
  {
    label: "Real answers",
    rooms: [
      { id: "look", label: "Needs a look", mark: { kind: "count", text: "3", say: "3 answers need a look" } },
      { id: "how", label: "Checks", mark: { kind: "warning", say: "The AI judge has no key for its model" } },
    ],
  },
  {
    label: "Evals",
    rooms: [
      { id: "cases", label: "Cases", mark: { kind: "running", say: "running now" } },
      { id: "runs", label: "Runs" },
    ],
  },
];

function body(room: string) {
  return <p>Room: {room}</p>;
}

describe("DetailRooms", () => {
  it("opens the first room in a nav named by its label, and a press opens another", async () => {
    render(<DetailRooms label="Quality" groups={GROUPS}>{body}</DetailRooms>);
    const nav = screen.getByRole("navigation", { name: "Quality" });
    expect(nav).toBeTruthy();
    expect(screen.getByText("Room: overview")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Overview" }).getAttribute("aria-current")).toBe("page");
    await userEvent.click(screen.getByRole("button", { name: /^Runs/ }));
    expect(screen.getByText("Room: runs")).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Runs/ }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("button", { name: "Overview" }).getAttribute("aria-current")).toBeNull();
  });

  it("starts at defaultRoom, and opens the first room for one that isn't there", () => {
    const { unmount } = render(
      <DetailRooms label="Quality" groups={GROUPS} defaultRoom="cases">{body}</DetailRooms>,
    );
    expect(screen.getByText("Room: cases")).toBeTruthy();
    unmount();
    render(<DetailRooms label="Quality" groups={GROUPS} room="gone" onRoomChange={() => {}}>{body}</DetailRooms>);
    expect(screen.getByText("Room: overview")).toBeTruthy();
  });

  it("hands a press to the caller when it owns the room, and shows the room it says", async () => {
    const onRoomChange = vi.fn();
    render(
      <DetailRooms label="Quality" groups={GROUPS} room="how" onRoomChange={onRoomChange}>{body}</DetailRooms>,
    );
    expect(screen.getByText("Room: how")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /^Cases/ }));
    expect(onRoomChange).toHaveBeenCalledWith("cases");
    expect(screen.getByText("Room: how")).toBeTruthy();
  });

  it("moves focus with the arrow keys, Home and End, without opening a room", () => {
    render(<DetailRooms label="Quality" groups={GROUPS}>{body}</DetailRooms>);
    const overview = screen.getByRole("button", { name: "Overview" });
    overview.focus();
    fireEvent.keyDown(overview, { key: "ArrowDown" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /^Needs a look/ }));
    fireEvent.keyDown(document.activeElement as Element, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(overview);
    fireEvent.keyDown(overview, { key: "ArrowUp" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /^Runs/ }));
    fireEvent.keyDown(document.activeElement as Element, { key: "Home" });
    expect(document.activeElement).toBe(overview);
    fireEvent.keyDown(overview, { key: "End" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /^Runs/ }));
    fireEvent.keyDown(document.activeElement as Element, { key: "ArrowRight" });
    expect(document.activeElement).toBe(overview);
    fireEvent.keyDown(overview, { key: "a" });
    expect(document.activeElement).toBe(overview);
    expect(screen.getByText("Room: overview")).toBeTruthy();
  });

  it("leaves focus alone when an arrow key reaches the menu while no room has focus", () => {
    render(<DetailRooms label="Quality" groups={GROUPS}>{body}</DetailRooms>);
    const nav = screen.getByRole("navigation", { name: "Quality" });
    const before = document.activeElement;
    fireEvent.keyDown(nav, { key: "ArrowDown" });
    expect(document.activeElement).toBe(before);
    expect(screen.getByText("Room: overview")).toBeTruthy();
  });

  it("says each mark after the room's name, and keeps group headings from a screen reader", () => {
    render(<DetailRooms label="Quality" groups={GROUPS}>{body}</DetailRooms>);
    expect(screen.getByRole("button", { name: "Needs a look , 3 answers need a look" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Checks , The AI judge has no key for its model" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cases , running now" })).toBeTruthy();
    expect(screen.getByText("Real answers").getAttribute("aria-hidden")).toBe("true");
  });

  it("draws a tally muted, where a count is red", () => {
    render(
      <DetailRooms
        label="Where it runs"
        groups={[
          {
            rooms: [
              { id: "channels", label: "Channels", mark: { kind: "tally", text: "2", say: "2 channels" } },
              { id: "look", label: "Needs a look", mark: { kind: "count", text: "3", say: "3 answers need a look" } },
            ],
          },
        ]}
      >
        {body}
      </DetailRooms>,
    );
    const tally = screen.getByRole("button", { name: "Channels , 2 channels" });
    const tallyMark = tally.querySelector("span[aria-hidden]")!.parentElement!;
    expect(tallyMark.className).toContain("stg:text-muted-foreground");
    expect(tallyMark.className).not.toContain("status-failed");
    const countMark = screen.getByRole("button", { name: "Needs a look , 3 answers need a look" }).querySelector("span[aria-hidden]")!.parentElement!;
    expect(countMark.className).toContain("stg:text-status-failed");
  });
});
