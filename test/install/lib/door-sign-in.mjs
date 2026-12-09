/**
 * The CLI's sign-in, answered in the person's browser while the coding agent
 * works, for the coding-agent door on a deployed Stigmer
 * (test/install/coding-agent-door.mjs). A coding agent signs the CLI in one
 * of two ways, by its own choice, and the walk answers each as a person
 * would:
 *   - the CLI opens a page: each address test/support's browser hand-off
 *     received is opened in the person's signed-in context, answered by the
 *     target's `consentToCli`, and left once it hands the CLI its sign-in at
 *     the CLI's own loopback address;
 *   - `stigmer auth login --device` prints a code and opens nothing: each code
 *     the CLI printed back to the coding agent (lib/door-target.mjs
 *     `deviceSignIns`: what its commands printed, never the model's words) is
 *     opened at its complete address in that context and answered by the
 *     target's `approveDevice`, and counts once the CLI's config holds the
 *     sign-in, since a device page ends on the issuer, not at the CLI
 *     (stigmer/stigmer#3720).
 *
 * The stream is read as it grows, by a byte offset, whole lines only: a
 * walk's stream reaches hundreds of kilobytes, and is polled twice a second.
 * A page that does not get there is logged, never thrown: the CLI's config,
 * read after the coding agent stops, says whether a sign-in was saved, and
 * `unanswered()` says why a printed code was not.
 *
 * `settled()` is the walk's hold at a turn's end (lib/coding-agent-door.mjs
 * `runClaude`, `holdBeforeKill`): it reads the stream once more, for a code
 * printed in the turn's last lines, and resolves once every code is answered
 * or has failed, at once when none is waiting. The coding agent's
 * backgrounded `stigmer auth login --device` is still waiting for its code
 * until then.
 *
 * Plain node, no dependencies, like its neighbours.
 */

import { closeSync, existsSync, openSync, readSync, statSync } from "node:fs";
import { cliSignInProblem, deviceSignIns } from "./door-target.mjs";

/** How long the CLI may take to save its sign-in once its device page is answered. */
export const DEVICE_SAVED_MS = 60_000;

/** The first line of what went wrong. */
function firstLine(error) {
  return (error instanceof Error ? error.message : String(error)).split(
    "\n",
  )[0];
}

/** `uri` as a person reads it: its host and path. */
function shown(uri) {
  try {
    const at = new URL(uri);
    return `${at.host}${at.pathname === "/" ? "" : at.pathname}`;
  } catch {
    return uri;
  }
}

/**
 * A reader of `path`'s complete lines added since its last call, by byte
 * offset; a line still being written waits for its newline. "" when nothing
 * new is whole, or no file yet.
 */
export function newLinesReader(path) {
  let offset = 0;
  let pending = Buffer.alloc(0);
  return () => {
    if (!existsSync(path)) return "";
    const size = statSync(path).size;
    if (size > offset) {
      const fresh = Buffer.alloc(size - offset);
      const fd = openSync(path, "r");
      try {
        offset += readSync(fd, fresh, 0, fresh.length, offset);
      } finally {
        closeSync(fd);
      }
      pending = Buffer.concat([pending, fresh]);
    }
    // A newline byte is never inside a multi-byte character, so the cut keeps every character whole.
    const cut = pending.lastIndexOf(0x0a);
    if (cut === -1) return "";
    const whole = pending.subarray(0, cut + 1).toString("utf8");
    pending = pending.subarray(cut + 1);
    return whole;
  };
}

/**
 * Starts answering the CLI's sign-ins in `context` (the person's signed-in
 * browser context): the addresses `handoff` received, and the codes printed
 * in the stream at `streamPath`. `cliConfig()` is the CLI's config text ("" when
 * none), `expected` what lib/door-target.mjs `cliSignInProblem` reads it
 * against, `log` the walk's.
 * @returns {{ settled(): Promise<void>, stop(): Promise<void>, codes(): string[], unanswered(): { code: string, reason: string }[] }}
 */
export function answerSignIns({
  context,
  handoff,
  streamPath,
  cliConfig,
  expected,
  target,
  log,
  pollMs = 500,
  savedMs = DEVICE_SAVED_MS,
}) {
  const newLines = newLinesReader(streamPath);
  const printed = new Map();
  const failed = new Map();
  let answered = 0;
  let stopped = false;
  let wake;
  // One device page at a time, in the order the codes were printed.
  let devices = Promise.resolve();

  const signedIn = async () => {
    const until = Date.now() + savedMs;
    for (;;) {
      if (cliSignInProblem(cliConfig(), expected) === undefined) return true;
      if (Date.now() >= until) return false;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  };

  const answerCode = async ({ uri, code, complete }) => {
    if (typeof target.approveDevice !== "function") {
      failed.set(code, "this target does not answer a code");
      log(
        `the CLI printed a code (${code} at ${shown(uri)}), which this target does not answer`,
      );
      return;
    }
    const page = await context.newPage();
    try {
      await page.goto(complete);
      await target.approveDevice(page, code);
      if (!(await signedIn()))
        throw new Error(
          `the device page was answered, and the CLI saved no sign-in within ${savedMs / 1000} s`,
        );
      failed.delete(code);
      log(
        `the coding agent signed in with a code (${code} at ${shown(uri)}); answered in ${target.name}'s browser; the CLI saved its sign-in`,
      );
    } catch (error) {
      failed.set(code, firstLine(error));
      log(
        `the CLI printed a code (${code} at ${shown(uri)}), which was not answered: ${firstLine(error)}`,
      );
    } finally {
      await page.close().catch(() => undefined);
    }
  };

  /** The codes printed since the last read, each queued once. */
  const readCodes = () => {
    for (const signIn of deviceSignIns(newLines())) {
      if (printed.has(signIn.code)) continue;
      printed.set(signIn.code, signIn);
      devices = devices.then(() => answerCode(signIn));
    }
  };

  const answerPage = async (url) => {
    const page = await context.newPage();
    try {
      await page.goto(url);
      await target.consentToCli?.(page);
      await page.waitForURL(
        (at) => at.hostname === "127.0.0.1" || at.hostname === "localhost",
        { timeout: 60_000 },
      );
      log(
        `the CLI opened ${new URL(url).host}; answered in ${target.name}'s browser, back at the CLI's own page`,
      );
    } catch (error) {
      log(
        `the CLI opened ${url}, which did not hand the CLI a sign-in: ${firstLine(error)}`,
      );
    } finally {
      await page.close().catch(() => undefined);
    }
  };

  const loop = (async () => {
    while (!stopped) {
      for (const url of handoff.opened().slice(answered)) {
        answered += 1;
        await answerPage(url);
      }
      readCodes();
      await new Promise((resolve) => {
        wake = resolve;
        setTimeout(resolve, pollMs);
      });
    }
  })();

  return {
    settled: async () => {
      readCodes();
      await devices;
    },
    stop: async () => {
      stopped = true;
      wake?.();
      await loop;
      readCodes();
      await devices;
    },
    codes: () => [...printed.keys()],
    unanswered: () => [...failed].map(([code, reason]) => ({ code, reason })),
  };
}
