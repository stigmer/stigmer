/**
 * What a push of an evals/ folder changes in the agent's evals it
 * replaces, for every client that says so before it pushes: the CLI's
 * `push eval` and its dry run, and the console's upload, which shows the
 * same change before it sends a byte.
 *
 * A push replaces the agent's cases whole, so a case the evals hold that
 * the folder lacks is removed. The evals' status lists at most 200 case
 * names beside their count (`EvalHead`), so past that list only a count
 * short of theirs is a sure removal: a case the folder holds that the list
 * does not name may be one the evals hold already, so it is not called
 * added, and the cases removed past the list are "at least" that many.
 *
 * Pure: the head the client read and the suite it prepared in, the change
 * out. Each client says it in its own voice. Pinned by
 * `__tests__/client-eval-change.test.ts`.
 */

/** The current version of an agent's evals as a push meets it: the cases its status lists, how many it holds, and its digest. */
export interface EvalHead {
  /** The case names the status lists: every case, or the first 200 when it holds more. */
  readonly caseNames: readonly string[];
  readonly caseCount: number;
  /** The version's digest, which a push names as the version it replaces. */
  readonly digest: string;
}

/** What a push changes in the agent's cases. */
export interface EvalPushChange {
  /** False for the agent's first push, which changes nothing it holds. */
  readonly exists: boolean;
  /** How many cases the evals hold now. */
  readonly held: number;
  /** How many cases the folder holds. */
  readonly holds: number;
  /** The listed cases the folder lacks. */
  readonly removed: readonly string[];
  /** Cases removed past the names the evals list, at least this many. */
  readonly removedUnlisted: number;
  /** The folder's cases the evals do not hold; empty when their list is cut short, since an unlisted case may be one of them. */
  readonly added: readonly string[];
}

/**
 * The change a push of `suite` (the prepared folder's reading, an
 * `EvalSuite`) makes to `head`, the agent's evals as read (a first push
 * when there are none).
 */
export function evalPushChange(
  head: EvalHead | undefined,
  suite: { readonly cases: ReadonlyArray<{ readonly name: string }> },
): EvalPushChange {
  const names = suite.cases.map((evalCase) => evalCase.name);
  if (head === undefined) {
    return { exists: false, held: 0, holds: names.length, removed: [], removedUnlisted: 0, added: names };
  }
  const listed = new Set(head.caseNames);
  const next = new Set(names);
  const complete = head.caseNames.length >= head.caseCount;
  const notListed = names.filter((name) => !listed.has(name));
  const unseen = head.caseCount - head.caseNames.length;
  return {
    exists: true,
    held: head.caseCount,
    holds: names.length,
    removed: head.caseNames.filter((name) => !next.has(name)),
    removedUnlisted: complete ? 0 : Math.max(0, unseen - notListed.length),
    added: complete ? notListed : [],
  };
}

/** Whether the push removes a case the evals hold. */
export function removesCases(change: EvalPushChange): boolean {
  return change.removed.length > 0 || change.removedUnlisted > 0;
}
