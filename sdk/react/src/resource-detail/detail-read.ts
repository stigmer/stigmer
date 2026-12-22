/**
 * Which state a detail page draws while it holds no resource: the outline
 * while the first read is in flight, the failed read, or nothing at that
 * address.
 *
 * The resource wins over the error, so a view asks this only when it holds
 * none (`if (agent === null)`). A read hook keeps the resource it last held
 * while it reads again (`useFetch` is stale-while-revalidate), and after an
 * edit or a rename the page refetches and may fail on that second read.
 * Checking the error first replaced a page the person was working on with a
 * full-page error, and the edit they had just saved went out of view
 * (stigmer#3799). With a resource held, an error is that failed second read:
 * the page keeps the resource and says so under its header.
 *
 * Not here is one state for a resource that was deleted and one the reader
 * may not see: the read hooks turn NOT_FOUND into `null`, and the server
 * answers NOT_FOUND for both, so the page never says whether a hidden
 * resource exists.
 */

/** What a detail page draws while it holds no resource. */
export type DetailUnreadState =
  | { readonly state: "loading" }
  | { readonly state: "failed"; readonly error: Error }
  | { readonly state: "missing" };

/** What a detail view's read hook answers, when it holds no resource. */
export interface DetailUnreadInput {
  readonly isLoading: boolean;
  readonly error: Error | null;
}

/** Loading while the first read is in flight, then the error, then not here. */
export function detailUnreadState({ isLoading, error }: DetailUnreadInput): DetailUnreadState {
  if (isLoading) return { state: "loading" };
  if (error !== null) return { state: "failed", error };
  return { state: "missing" };
}
