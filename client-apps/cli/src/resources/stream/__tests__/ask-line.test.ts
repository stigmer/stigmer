// Tests for the line asker: the approval question a terminal that cannot draw
// the full view gets, over fake terminal streams with TERM=dumb (where Node's
// readline runs its dumb-terminal mode, as on the real path).
//
// Pins: each answer word and `n <reason>`; an empty, unclear or Ctrl-D answer
// denies, so nothing runs that the person did not approve; a line typed while
// no question is open never answers the next question, nor does text
// half-typed when it opens; Ctrl-C hands the run its interrupt and leaves the
// ask unanswered; an aborted question ends its line; Ctrl-Z suspends and the
// question is asked again on resume; a backspace edits the answer; the
// "[a]ll" words name what the grant covers; closing gives the terminal back.

import { PassThrough } from "node:stream";
import { foldSession, type ToolUse } from "@stigmer/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { asked, use, user } from "../../__test-utils__/session-events.js";
import { PERSON_DENY_REASON } from "../answer.js";
import { openLineAsker, type LineAsker } from "../ask-line.js";

const R = "run_a";

function shellAsk(): ToolUse {
  const fold = foldSession([user(R, "go"), use(R, "c1", "shell", { permission: "ask" }), asked(R, "c1")]);
  const ask = fold.turns[0]?.asks[0];
  if (ask === undefined) throw new Error("no ask folded");
  return ask;
}

interface Terminal {
  readonly asker: LineAsker;
  /** Everything written to the terminal. */
  text(): string;
  type(keys: string): Promise<void>;
  readonly raw: boolean[];
  readonly onInterrupt: ReturnType<typeof vi.fn>;
  resume(): void;
  suspended: number;
}

function terminal(): Terminal {
  const input = Object.assign(new PassThrough(), {
    isTTY: true,
    setRawMode(mode: boolean) {
      raw.push(mode);
      return input;
    },
  });
  const output = Object.assign(new PassThrough(), { isTTY: true, columns: 80 });
  let written = "";
  output.on("data", (chunk: Buffer) => {
    written += chunk.toString();
  });
  const raw: boolean[] = [];
  const onInterrupt = vi.fn();
  let resume = (): void => {};
  const t: Terminal = {
    asker: openLineAsker({
      input: input as unknown as NodeJS.ReadStream,
      output,
      onInterrupt,
      suspend: (onResume) => {
        t.suspended += 1;
        resume = onResume;
      },
    }),
    text: () => written,
    async type(keys: string) {
      input.write(keys);
      await settle();
    },
    raw,
    onInterrupt,
    resume: () => resume(),
    suspended: 0,
  };
  return t;
}

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

let open: Terminal | undefined;

beforeEach(() => {
  vi.stubEnv("TERM", "dumb");
});

afterEach(() => {
  open?.asker.close();
  open = undefined;
  vi.unstubAllEnvs();
});

function start(): Terminal {
  open = terminal();
  return open;
}

async function answer(keys: string): Promise<unknown> {
  const t = start();
  const pending = t.asker.ask(shellAsk(), new AbortController().signal);
  await settle();
  await t.type(keys);
  return pending;
}

describe("the line asker", () => {
  it("asks under the call, naming what all would allow, and defaults to no", async () => {
    const t = start();
    void t.asker.ask(shellAsk(), new AbortController().signal);
    await settle();
    expect(t.text()).toBe("    Allow? [y]es  [n]o  [a]ll shell commands this turn  (default no): ");
  });

  it.each(["y", "Y", "yes", " yes "])("allows on %j", async (word) => {
    expect(await answer(`${word}\r`)).toEqual({ kind: "allow" });
  });

  it.each(["a", "all", "ALL"])("grants on %j", async (word) => {
    expect(await answer(`${word}\r`)).toEqual({ kind: "grant" });
  });

  it.each(["n", "no", "NO"])("denies on %j with the neutral reason", async (word) => {
    expect(await answer(`${word}\r`)).toEqual({ kind: "deny", reason: PERSON_DENY_REASON });
  });

  it("denies with the reason typed after n, for the agent to read", async () => {
    expect(await answer("n use the staging database instead\r")).toEqual({
      kind: "deny",
      reason: "use the staging database instead",
    });
  });

  it.each(["", "maybe", "y please", "yy"])("denies on %j: an empty or unclear answer is no", async (line) => {
    expect(await answer(`${line}\r`)).toEqual({ kind: "deny", reason: PERSON_DENY_REASON });
  });

  it("reads a backspace as an edit of the answer", async () => {
    expect(await answer("n\x7fy\r")).toEqual({ kind: "allow" });
  });

  it("drops a line typed while no question is open: it never answers the next one", async () => {
    const t = start();
    await t.type("y\r");
    const pending = t.asker.ask(shellAsk(), new AbortController().signal);
    await settle();
    await t.type("n\r");
    expect(await pending).toEqual({ kind: "deny", reason: PERSON_DENY_REASON });
  });

  it("never takes text half-typed before the question as its answer, and asks again", async () => {
    const t = start();
    await t.type("y");
    const pending = t.asker.ask(shellAsk(), new AbortController().signal);
    await settle();
    await t.type("\r");
    expect(t.text()).toContain("(typed before the question; answer again)");
    await t.type("n\r");
    expect(await pending).toEqual({ kind: "deny", reason: PERSON_DENY_REASON });
  });

  it("denies an open question on Ctrl-D and stays closed", async () => {
    const t = start();
    const pending = t.asker.ask(shellAsk(), new AbortController().signal);
    await settle();
    await t.type("\x04");
    expect(await pending).toEqual({ kind: "deny", reason: PERSON_DENY_REASON });
    expect(t.asker.closed).toBe(true);
  });

  it("is closed after Ctrl-D between questions, and a later ask denies without asking", async () => {
    const t = start();
    await t.type("\x04");
    expect(t.asker.closed).toBe(true);
    expect(await t.asker.ask(shellAsk(), new AbortController().signal)).toEqual({ kind: "deny", reason: PERSON_DENY_REASON });
    expect(t.text()).not.toContain("Allow?");
  });

  it("hands Ctrl-C to the run and leaves the open question unanswered", async () => {
    const t = start();
    const pending = t.asker.ask(shellAsk(), new AbortController().signal);
    await settle();
    await t.type("\x03");
    expect(await pending).toBeUndefined();
    expect(t.onInterrupt).toHaveBeenCalledTimes(1);
  });

  it("hands Ctrl-C to the run between questions too", async () => {
    const t = start();
    await t.type("\x03");
    expect(t.onInterrupt).toHaveBeenCalledTimes(1);
  });

  it("ends the question's line and answers nothing when its signal aborts", async () => {
    const t = start();
    const controller = new AbortController();
    const pending = t.asker.ask(shellAsk(), controller.signal);
    await settle();
    controller.abort();
    expect(await pending).toBeUndefined();
    expect(t.text().endsWith("(default no): \n")).toBe(true);
    await t.type("y\r");
    expect(t.onInterrupt).not.toHaveBeenCalled();
  });

  it("suspends on Ctrl-Z, giving the terminal back, and asks again on resume", async () => {
    const t = start();
    const pending = t.asker.ask(shellAsk(), new AbortController().signal);
    await settle();
    await t.type("\x1a");
    expect(t.suspended).toBe(1);
    expect(t.raw.at(-1)).toBe(false);
    t.resume();
    expect(t.raw.at(-1)).toBe(true);
    expect(t.text().match(/Allow\?/g)).toHaveLength(2);
    await t.type("y\r");
    expect(await pending).toEqual({ kind: "allow" });
  });

  it.each([
    { what: "an MCP tool", tool: (base: ToolUse) => ({ ...base, name: "create_issue", mcpServerName: "github" }), words: "[a]ll github tools this turn" },
    {
      what: "a hook's ask",
      tool: (base: ToolUse) => ({ ...base, ask: base.ask && { ...base.ask, policySource: "hook", policyHook: "safety" } }),
      words: "[a]ll shell commands the safety plugin asks about this turn",
    },
  ])("names what all covers for $what", async ({ tool, words }) => {
    const t = start();
    void t.asker.ask(tool(shellAsk()), new AbortController().signal);
    await settle();
    expect(t.text()).toContain(words);
  });

  it("gives the terminal back when closed", async () => {
    const t = start();
    expect(t.raw.at(-1)).toBe(true);
    t.asker.close();
    expect(t.raw.at(-1)).toBe(false);
    expect(t.onInterrupt).not.toHaveBeenCalled();
  });
});
