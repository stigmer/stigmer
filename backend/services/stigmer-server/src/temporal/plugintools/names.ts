/**
 * The tools listing's workflow wire identifiers: the connect workflow
 * type (the server's own since 2026-11, workflows/list-plugin-tools.ts),
 * kept under its original name because a workflow type is a
 * pinned wire identifier, the workflow id a listing starts under, and the
 * connect sandbox's task queue (stigmer/stigmer#1474), which a sandboxed
 * runner polls. Renaming one is a wire protocol break.
 */

/** The connect workflow type: lists one plugin server's tools. */
export const CONNECT_WORKFLOW_NAME = "stigmer/mcp-server/connect";

/**
 * The workflow id of one listing: its attempt's id, unique per listing, so
 * two people listing one server never share a run (each run reads its own
 * person's vault, and its answer is that person's).
 */
export function listingWorkflowIdFor(attemptId: string): string {
  return `${CONNECT_WORKFLOW_NAME}/${attemptId}`;
}

/**
 * The task queue one connect sandbox serves: its runner polls exactly this
 * queue (STIGMER_TASK_QUEUE) and the listing workflow is started on it. The
 * colon form of every per-sandbox queue name (sandbox/naming.ts
 * `SANDBOX_QUEUE_PREFIXES`); the id is
 * the listing's attempt id (domain/server-tools/execution-id.ts), unique
 * per listing, so two listings never share a sandbox.
 */
export function connectTaskQueueFor(connectExecutionId: string): string {
  return `mcpconnect:${connectExecutionId}`;
}

/**
 * The failure type the runner's listing activity fails with when a login
 * was refused: the server's endpoint refused the login or key it was sent,
 * or the person's sign-in expired and could not be renewed. Pinned by value
 * on the runner (`runner/src/shared/task-queues.ts`); the listing answers
 * it with the refusal reason LOGIN_REFUSED (domain/server-tools/list.ts).
 */
export const LISTING_LOGIN_REFUSED_FAILURE_TYPE = "ListingLoginRefused";

/**
 * The failure type a runner released before stigmer/stigmer#3571 sends for
 * an OAuth challenge: the runner error's class name, which Temporal takes
 * as an application failure's type. Read as a refused login too, so a
 * runner one release behind the server (the shared runner, a self-hosted
 * one) still yields the reason.
 */
export const LEGACY_OAUTH_REQUIRED_FAILURE_TYPE = "OAuthRequiredError";
