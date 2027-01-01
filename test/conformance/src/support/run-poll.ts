// Enum-agnostic execution polling core.
// Domain: conformance support (execution engine).
//
// A Run is a *running thing* whose phase advances asynchronously, and so
// is much else a suite waits on (a routine's fires, a billing request, a
// workspace link), so suites must poll-don't-sleep: fetch the resource on an
// interval until a predicate holds, never block on a fixed timer. This core
// owns that rhythm without knowing any resource or enum, so runs.ts and
// the other callers add only typed predicates and a diagnostic renderer over
// it.
import { setTimeout as delay } from "node:timers/promises";

export const DEFAULT_TIMEOUT_MS = 60_000;
export const DEFAULT_POLL_MS = 250;

export interface PollCoreOptions {
  timeoutMs?: number;
  pollMs?: number;
}

// Polls getFn() until `predicate` holds, returning the matching resource. On
// timeout it throws an Error whose message is built by `describeTimeout` from the
// last observed resource — keeping all phase/enum/id formatting in the typed
// caller, so diagnostics stay precise without the core knowing any enum.
// The first poll always runs before the deadline is checked: a timeout shorter
// than the first call's own round trip must still observe (and report) the
// resource it got, rather than an empty trace (stigmer/stigmer#4454).
export async function pollUntil<T>(
  getFn: () => Promise<T>,
  predicate: (resource: T) => boolean,
  describeTimeout: (last: T | undefined, timeoutMs: number) => string,
  opts: PollCoreOptions = {},
): Promise<T> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const pollMs = opts.pollMs ?? DEFAULT_POLL_MS;
  const deadline = Date.now() + timeoutMs;
  let last: T | undefined;
  do {
    last = await getFn();
    if (predicate(last)) {
      return last;
    }
    if (Date.now() >= deadline) {
      break;
    }
    await delay(pollMs);
  } while (Date.now() < deadline);
  throw new Error(describeTimeout(last, timeoutMs));
}
