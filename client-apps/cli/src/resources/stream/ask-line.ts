// The line asker: an approval asked on a plain line, for a terminal that
// cannot draw the full view (TERM=dumb: Emacs's shell, some IDE consoles)
// but has a person at its keyboard.
//
//     Allow? [y]es  [n]o  [a]ll shell commands this turn  (default no):
//
// `y` allows, `a` grants the call's class for the rest of the turn (the words
// after "all" are `approveAllSubject`'s, truthful to what the grant leases),
// `n` denies, and `n <reason>` denies with the reason the agent reads. An
// empty line, anything unclear, or Ctrl-D denies: nothing runs that the
// person did not approve, and nothing times out into an allow.
//
// One readline interface for the whole drive, not one per question: a
// question opened fresh takes keys typed before it appeared, so a `y` typed
// while the agent worked would approve a call nobody saw. Here a line that
// arrives while no question is open is dropped, and a question opened while
// text is half-typed says so and asks again, so an answer is always a line
// begun after the question was shown.
//
// The interface keeps stdin in raw mode for its life, so the keys a terminal
// driver would act on reach it instead: Ctrl-C is the run's interrupt
// (`onInterrupt`) and leaves an open question unanswered; Ctrl-D closes the
// input, and the drive answers later asks as an unattended run does. Under
// TERM=dumb Node's readline runs a dumb-terminal mode (no cursor codes, no
// line editing, no Ctrl-Z), so this module does what that mode leaves out:
// a backspace edits the answer, and Ctrl-Z gives the terminal back and
// suspends the process as the terminal would, asking the open question again
// on resume. On a terminal readline drives fully, readline does both itself.
//
// The question and the echo of the answer go to `output` (stderr): stdout
// carries data only.

import { createInterface } from "node:readline";
import { approveAllSubject, type ToolUse } from "@stigmer/client";
import { PERSON_DENY_REASON, type AskAnswer } from "./answer.js";

/** Asks a person, one question at a time, over the input it holds open. */
export interface LineAsker {
  /**
   * Ask about one waiting call. Resolves with the person's answer, or
   * `undefined` when there is none: Ctrl-C, or `signal` aborted (the question
   * withdrawn or the drive over). Once the input is closed every ask denies.
   */
  ask(toolUse: ToolUse, signal: AbortSignal): Promise<AskAnswer | undefined>;
  /** Whether the input is closed (Ctrl-D, or `close`): no question can be asked. */
  readonly closed: boolean;
  /** Give the terminal back. */
  close(): void;
}

/** What {@link openLineAsker} reads from and writes to. */
export interface LineAskerOptions {
  /** The keyboard: a terminal stdin. */
  readonly input: NodeJS.ReadStream;
  /** Where the question is written (stderr). */
  readonly output: NodeJS.WritableStream;
  /** Ctrl-C: the run's own interrupt. */
  readonly onInterrupt: () => void;
  /** Suspend the process, calling `onResume` when it continues; SIGTSTP to the process group by default. */
  readonly suspend?: (onResume: () => void) => void;
}

type Reply = { readonly kind: "line"; readonly text: string } | { readonly kind: "closed" } | { readonly kind: "gone" };

/** Open the asker over a terminal's input; the caller closes it when the drive ends. */
export function openLineAsker(options: LineAskerOptions): LineAsker {
  const { input, output, onInterrupt } = options;
  const suspend = options.suspend ?? suspendProcess;
  // Read the way readline reads it when it picks its dumb-terminal mode.
  const dumb = process.env.TERM === "dumb";
  const rl = createInterface({ input, output, terminal: true });
  let waiting: ((reply: Reply) => void) | undefined;
  let closed = false;
  let ending = false;

  // Settle the open question, ending its line when it got no answer line.
  const settle = (reply: Reply): void => {
    const resolve = waiting;
    if (resolve === undefined) return;
    waiting = undefined;
    if (reply.kind !== "line") output.write("\n");
    resolve(reply);
  };

  const onKey = (_text: string | undefined, key: { readonly ctrl?: boolean; readonly name?: string } | undefined): void => {
    if (key?.ctrl !== true || key.name !== "z") return;
    input.setRawMode(false);
    suspend(() => {
      if (closed) return;
      input.setRawMode(true);
      if (waiting !== undefined) rl.prompt();
    });
  };
  if (dumb && process.platform !== "win32") input.on("keypress", onKey);

  // A line with no question open is dropped: it was typed before anything asked.
  rl.on("line", (text: string) => settle({ kind: "line", text }));
  rl.on("SIGINT", () => {
    settle({ kind: "gone" });
    onInterrupt();
  });
  rl.on("close", () => {
    closed = true;
    input.off("keypress", onKey);
    settle(ending ? { kind: "gone" } : { kind: "closed" });
  });

  return {
    get closed() {
      return closed;
    },
    close() {
      if (closed) return;
      ending = true;
      rl.close();
    },
    async ask(toolUse, signal) {
      if (closed) return { kind: "deny", reason: PERSON_DENY_REASON };
      if (signal.aborted) return undefined;
      rl.setPrompt(`    Allow? [y]es  [n]o  [a]ll ${approveAllSubject(toolUse)} this turn  (default no): `);
      try {
        for (;;) {
          const typedBefore = clean(rl.line) !== "";
          const reply = await question(signal);
          if (reply.kind === "gone") return undefined;
          if (reply.kind === "closed") return { kind: "deny", reason: PERSON_DENY_REASON };
          if (!typedBefore) return answerOf(reply.text);
          output.write("    (typed before the question; answer again)\n");
        }
      } finally {
        rl.setPrompt("");
      }
    },
  };

  // Show the question and wait for its reply; an abort ends it unanswered.
  function question(signal: AbortSignal): Promise<Reply> {
    return new Promise<Reply>((resolve) => {
      const onAbort = (): void => {
        if (waiting === done) settle({ kind: "gone" });
      };
      const done = (reply: Reply): void => {
        signal.removeEventListener("abort", onAbort);
        resolve(reply);
      };
      waiting = done;
      signal.addEventListener("abort", onAbort, { once: true });
      rl.prompt();
    });
  }
}

// The answer a line gives (module header).
function answerOf(line: string): AskAnswer {
  const text = clean(line).trim();
  const word = text.split(/\s+/, 1)[0] ?? "";
  const rest = text.slice(word.length).trim();
  switch (word.toLowerCase()) {
    case "y":
    case "yes":
      if (rest === "") return { kind: "allow" };
      break;
    case "a":
    case "all":
      if (rest === "") return { kind: "grant" };
      break;
    case "n":
    case "no":
      return { kind: "deny", reason: rest === "" ? PERSON_DENY_REASON : rest };
  }
  return { kind: "deny", reason: PERSON_DENY_REASON };
}

// The line as typed: a backspace removes the character before it, and every
// other control character (a Ctrl-Z typed into the line) is dropped.
function clean(line: string): string {
  const chars: string[] = [];
  for (const ch of line) {
    if (ch === "\x7f" || ch === "\b") chars.pop();
    else if (ch >= " ") chars.push(ch);
  }
  return chars.join("");
}

// Suspend as the terminal's own Ctrl-Z would: SIGTSTP to the whole process
// group (pid 0), so a launcher or `tsx` wrapping this process stops with it
// and the shell sees the job stop; call back on `fg`.
function suspendProcess(onResume: () => void): void {
  process.once("SIGCONT", onResume);
  process.kill(0, "SIGTSTP");
}
