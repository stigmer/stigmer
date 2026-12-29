// Pins how `stigmer run` and `stigmer resume` hand the session to the
// terminal kit (ink.tsx): the view gets the CLI's composer (its commands, `@`
// over the session's folders, a history per directory) and the words for
// coming back and the opt-in bell, the host's decision of who answers
// (never Ink's own reading), and Ink neither exits on Ctrl+C (the view's key) nor goes
// without the kitty keyboard where the terminal offers it. How it ends
// (CLI-11): under `until: "turn"` it returns once the watched run's turn ends
// and the host's action for that turn has finished; a turn's action writes
// its lines as notes in the thread while the view is up and to stderr after;
// a failed action says so; and control returns only once every action has
// finished. Ink's `render` is replaced, so nothing draws.
import type React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Stigmer, Turn } from "@stigmer/client";

const rendered = vi.hoisted(() => ({
  element: undefined as unknown,
  options: undefined as unknown,
  // When set, the view stays up until unmounted; else it leaves at once.
  stayUp: false,
  unmounted: 0,
  teardown: [] as string[],
  flushing: undefined as Promise<void> | undefined,
}));

vi.mock("ink", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ink")>();
  return {
    ...actual,
    render: (element: unknown, options: unknown) => {
      rendered.element = element;
      rendered.options = options;
      let leave = (): void => undefined;
      const exited = rendered.stayUp ? new Promise<void>((resolve) => (leave = resolve)) : Promise.resolve();
      return {
        waitUntilExit: () => exited,
        rerender: (next: unknown) => {
          rendered.element = next;
          rendered.teardown.push("rerender");
        },
        waitUntilRenderFlush: async () => {
          rendered.teardown.push("flush");
          await rendered.flushing;
        },
        clear: () => {
          rendered.teardown.push("clear");
        },
        unmount: () => {
          rendered.teardown.push("unmount");
          rendered.unmounted += 1;
          leave();
        },
      };
    },
  };
});

import { comeBackHint, runInkSession } from "../ink.js";

/** Who answers, as the host decided it (answer.ts `whoAnswers`): a person here. */
const ANSWERING = { canAnswer: true, approveDefault: "deny", approveSetting: "--approve-default allow", denyReason: "nobody" } as const;

describe("the live session view", () => {
  it("gives the view the host's decision of who answers, never Ink's own reading (stigmer#4311)", async () => {
    await runInkSession({ client: {} as Stigmer, sessionId: "ses_1", org: "acme", mode: "agent", canAnswer: false, approveDefault: "approve", approveSetting: "--approve-default allow", denyReason: "Denied by the flag." });
    const provider = rendered.element as React.ReactElement<{ children: React.ReactElement<Record<string, unknown>> }>;
    expect(provider.props.children.props).toMatchObject({ canAnswer: false, approveDefault: "approve", approveSetting: "--approve-default allow", denyReason: "Denied by the flag." });
  });

  it("gives the view the requested bell setting", async () => {
    await runInkSession({ ...ANSWERING, client: {} as Stigmer, sessionId: "ses_1", org: "acme", mode: "agent", bell: true });
    const provider = rendered.element as React.ReactElement<{ children: React.ReactElement<Record<string, unknown>> }>;
    expect(provider.props.children.props).toMatchObject({ bell: true });
  });

  it("gives the view the CLI's composer and its way back, and leaves Ctrl+C to the view", async () => {
    await runInkSession({ ...ANSWERING, client: {} as Stigmer, sessionId: "ses_1", org: "acme", mode: "plan", workspaceRoots: [] });
    expect(rendered.options).toEqual({ exitOnCtrlC: false, kittyKeyboard: { mode: "auto" } });
    const provider = rendered.element as React.ReactElement<{ deploymentMode: string; children: React.ReactElement<Record<string, unknown>> }>;
    expect(provider.props.deploymentMode).toBe("cloud");
    const view = provider.props.children.props as { mode: string; leaveHint: string; composer: { commands: { name: string }[]; completions: unknown[] } };
    expect(view.mode).toBe("plan");
    expect(view).not.toMatchObject({ bell: true });
    expect(view.leaveHint).toBe("Come back with `stigmer resume ses_1`.");
    expect(view.composer.commands.map((command) => command.name)).toEqual(["help", "mode", "stop", "exit"]);
    expect(view.composer.completions).toEqual([]);
    expect(comeBackHint("ses_2")).toBe("Come back with `stigmer resume ses_2`.");
  });
});

/** The onTurnEnd the view was given. */
function viewOnTurnEnd(): (turn: Turn, context: { note: (text: string) => void; atLoad: boolean }) => void {
  const provider = rendered.element as React.ReactElement<{ children: React.ReactElement<Record<string, unknown>> }>;
  return provider.props.children.props.onTurnEnd as never;
}

function viewLeave(): () => void {
  const provider = rendered.element as React.ReactElement<{ children: React.ReactElement<{ onLeave: () => void }> }>;
  return provider.props.children.props.onLeave;
}

const turn = (runId: string) => ({ runId }) as unknown as Turn;
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("CLI-11 the live session ends the way its mode promises", () => {
  afterEach(() => {
    rendered.stayUp = false;
    rendered.unmounted = 0;
    rendered.teardown.length = 0;
    rendered.flushing = undefined;
    vi.restoreAllMocks();
  });

  it("returns under --until turn once the watched turn ends and its outputs are saved, telling the thread", async () => {
    rendered.stayUp = true;
    const notes: string[] = [];
    let release = (): void => undefined;
    const saving = new Promise<void>((resolve) => (release = resolve));
    const afterTurn = vi.fn(async (seen: Turn, _atLoad: boolean, say: (line: string) => void) => {
      await saving;
      if (seen.runId === "run_1") say("  Downloaded variance-report.md (4.2 KB)");
    });
    const done = runInkSession({ ...ANSWERING, client: {} as Stigmer, sessionId: "ses_1", org: "acme", mode: "agent", until: "turn", watchRunId: "run_1", afterTurn });
    let returned = false;
    void done.then(() => (returned = true));

    viewOnTurnEnd()(turn("run_0"), { note: (text) => void notes.push(text), atLoad: true });
    viewOnTurnEnd()(turn("run_1"), { note: (text) => void notes.push(text), atLoad: false });
    await tick();
    expect(returned, "it waits for the turn's outputs").toBe(false);
    release();
    expect(await done).toEqual({ actionFailed: false });
    expect(notes).toEqual(["Downloaded variance-report.md (4.2 KB)"]);
    expect(afterTurn.mock.calls.map(([seen, atLoad]) => [seen.runId, atLoad])).toEqual([
      ["run_0", true],
      ["run_1", false],
    ]);
    expect(rendered.teardown).toEqual(["rerender", "flush", "clear", "unmount"]);
  });

  it.each([undefined, "turn"] as const)("writes late turn output to stderr after the frame is gone (%s)", async (until) => {
    rendered.stayUp = true;
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    let release = (): void => undefined;
    const saving = new Promise<void>((resolve) => (release = resolve));
    let flush = (): void => undefined;
    rendered.flushing = new Promise<void>((resolve) => (flush = resolve));
    const afterTurn = async (_turn: Turn, _atLoad: boolean, say: (line: string) => void): Promise<void> => {
      await saving;
      say("  Downloaded q3.md (1 KB)");
    };
    const done = runInkSession({ ...ANSWERING, client: {} as Stigmer, sessionId: "ses_1", org: "acme", mode: "agent", until, watchRunId: "run_1", afterTurn });
    const note = vi.fn();
    viewOnTurnEnd()(turn("run_1"), { note, atLoad: false });
    await tick();
    expect(rendered.unmounted, "the turn's end does not leave").toBe(0);
    process.emit("SIGINT");
    await tick();
    if (until === "turn") {
      release();
      await tick();
      expect(stderr).not.toHaveBeenCalled();
      flush();
    } else {
      flush();
      await tick();
      expect(rendered.unmounted).toBe(1);
      release();
    }
    await done;
    expect(note).not.toHaveBeenCalled();
    expect(stderr).toHaveBeenCalledWith("  Downloaded q3.md (1 KB)\n");
    expect(rendered.teardown).toEqual(["rerender", "flush", "clear", "unmount"]);
    expect(rendered.unmounted).toBe(1);
  });

  it("says when a turn's outputs could not be saved", async () => {
    rendered.stayUp = true;
    const notes: string[] = [];
    const done = runInkSession({ ...ANSWERING,
      client: {} as Stigmer,
      sessionId: "ses_1",
      org: "acme",
      mode: "agent",
      until: "turn",
      watchRunId: "run_1",
      afterTurn: async () => {
        throw new Error("disk full");
      },
    });
    viewOnTurnEnd()(turn("run_1"), { note: (text) => void notes.push(text), atLoad: false });
    expect(await done).toEqual({ actionFailed: true });
    expect(notes).toEqual(["Could not save this turn's outputs: disk full"]);
  });

  it.each(["view", "SIGINT", "SIGTERM"] as const)("flushes once if leave requests overlap (%s first)", async (first) => {
    rendered.stayUp = true;
    let flush = (): void => undefined;
    rendered.flushing = new Promise<void>((resolve) => (flush = resolve));
    const done = runInkSession({ ...ANSWERING, client: {} as Stigmer, sessionId: "ses_1", org: "acme", mode: "agent" });
    const leave = viewLeave();
    if (first === "view") leave();
    else process.emit(first);
    leave?.();
    process.emit("SIGINT");
    process.emit("SIGTERM");
    const inProgress = [...rendered.teardown];
    flush();
    await done;
    expect(inProgress).toEqual(["rerender", "flush"]);
    expect(rendered.teardown).toEqual(["rerender", "flush", "clear", "unmount"]);
  });

  it("does not clear or unmount if Ink exits while the final frame is flushing", async () => {
    let flush = (): void => undefined;
    rendered.flushing = new Promise<void>((resolve) => (flush = resolve));
    const done = runInkSession({ ...ANSWERING, client: {} as Stigmer, sessionId: "ses_1", org: "acme", mode: "agent" });
    viewLeave()();
    expect(await done).toEqual({ actionFailed: false });

    flush();
    await tick();
    expect(rendered.teardown).toEqual(["rerender", "flush"]);
  });

  it("unmounts and reports a failure to flush", async () => {
    rendered.stayUp = true;
    const error = new Error("could not write the terminal frame");
    const done = runInkSession({ ...ANSWERING, client: {} as Stigmer, sessionId: "ses_1", org: "acme", mode: "agent" });
    rendered.flushing = Promise.reject(error);
    viewLeave()();
    await expect(done).rejects.toBe(error);
    expect(rendered.teardown).toEqual(["rerender", "flush", "unmount"]);
  });
});
