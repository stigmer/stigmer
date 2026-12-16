/**
 * Talks to GitHub's review system: reads a pull request's reviews, threads and
 * files, says where on the change a comment can sit, and posts one review with
 * its threads and replies in one step.
 *
 * It knows nothing about verdicts. What a review says, which findings it
 * carries and what a thread's text means belong to its caller,
 * `scripts/review-verdict.mjs`, so the file that decides whether a pull request
 * may merge does not also carry a GitHub client.
 *
 * One step matters to the person reading it. A review opens as a draft only its
 * author sees, gains its threads and replies, and is submitted once: one
 * email, and never half a review. When anything fails before the submit, the
 * draft is deleted and nothing was posted.
 *
 * Four things GitHub does that its documentation does not say, each seen on a
 * pull request (2026-12-16) and handled here:
 *   - a thread it will not place (a line outside the diff's hunks, a file the
 *     pull request does not change) is answered with `thread: null` and no
 *     error, so every answer is read, never assumed;
 *   - an account has at most one draft review on a pull request, and a second is
 *     refused, so a draft left behind blocks the next review until it is dealt
 *     with;
 *   - a range that starts in one hunk and ends in another is accepted, though
 *     nobody could read it as one edit, so the range is judged here;
 *   - a draft needs no text, but a review submitted as a comment with neither
 *     text nor a comment in it is refused.
 *
 * Every function takes the `gh` call it makes as its last parameter, which the
 * tests replace.
 */

import { execFileSync } from "node:child_process";

/** Runs a command and returns its output as text; throws with its stderr when it fails. */
export function run(command, args, { cwd, input } = {}) {
  return execFileSync(command, args, { cwd, input, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["pipe", "pipe", "pipe"] });
}

export const gh = (args, input) => run("gh", args, { input });

/** What a failed command said: the first line of its stderr, else its message. */
export function errorText(error) {
  const stderr = String(error?.stderr ?? "").split("\n").map((line) => line.trim()).find(Boolean);
  return stderr ?? String(error?.message ?? error).split("\n")[0].trim();
}

// ─── Where a comment can sit ────────────────────────────────────────────

const HUNK = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/;

/**
 * The line ranges of the new file a patch shows, one per hunk: the lines a
 * thread can sit on. Empty for a patch GitHub leaves out (a binary or a very
 * large file) and for a deleted file, whose hunks show no new line.
 */
export function shownRanges(patch) {
  const ranges = [];
  for (const line of (patch ?? "").split("\n")) {
    const hunk = HUNK.exec(line);
    if (!hunk) continue;
    const start = Number(hunk[1]);
    const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
    if (count > 0) ranges.push({ start, end: start + count - 1 });
  }
  return ranges;
}

/**
 * The closest place to `path` and its lines that GitHub allows a thread:
 *   { on: "line", path, start, line }  the line, or the range when one hunk
 *                                      holds all of it (`start` is `line` for
 *                                      a single line)
 *   { on: "file", path }               the file, when the pull request changes
 *                                      it and the line is not shown
 *   { on: "nothing" }                  a file the pull request does not change
 */
export function placeFor(files, { path, start, line }) {
  const file = files.find((candidate) => candidate.path === path);
  if (!file) return { on: "nothing" };
  if (line === undefined) return { on: "file", path };
  const range = shownRanges(file.patch).find(({ start: from, end }) => line >= from && line <= end);
  if (!range) return { on: "file", path };
  return { on: "line", path, start: start !== undefined && start >= range.start && start < line ? start : line, line };
}

// ─── Reading ────────────────────────────────────────────────────────────

const jsonLines = (out) => out.split("\n").filter(Boolean).map((line) => JSON.parse(line));

/** The account `gh` is signed in as. */
export function viewer(api = gh) {
  return api(["api", "user", "--jq", ".login"]).trim();
}

/**
 * The pull request's reviews, oldest first by when each was submitted:
 * `{ id, author, body, url, state, at }`. A draft is listed only to its own
 * author, with the state `PENDING`, and comes last.
 */
export function readReviews(repo, number, api = gh) {
  const out = api(["api", "--paginate", `repos/${repo}/pulls/${number}/reviews`, "--jq", ".[] | {id: .node_id, author: .user.login, body, url: .html_url, state, at: .submitted_at}"]);
  const time = (review) => (review.at ? Date.parse(review.at) : Number.POSITIVE_INFINITY);
  // Array.sort is stable, so two reviews submitted in one second keep GitHub's order.
  return jsonLines(out).sort((a, b) => (time(a) === time(b) ? 0 : time(a) - time(b)));
}

/** The files the pull request changes, each with the patch GitHub shows for it. */
export function readFiles(repo, number, api = gh) {
  return jsonLines(api(["api", "--paginate", `repos/${repo}/pulls/${number}/files`, "--jq", ".[] | {path: .filename, patch}"]));
}

function graphql(query, variables, api) {
  return JSON.parse(api(["api", "graphql", "--input", "-"], JSON.stringify({ query, variables }))).data;
}

const THREADS = `query($owner: String!, $name: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $name) { pullRequest(number: $number) { reviewThreads(first: 100, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes { id isResolved comments(first: 1) { nodes { body url pullRequestReview { id } } } newest: comments(last: 1) { nodes { pullRequestReview { id } } } }
  } } }
}`;

/**
 * The pull request's review threads: `{ id, resolved, review, body, url, last }`.
 * `review`, `body` and `url` are the comment's that opened each, and `last` is the
 * review its newest comment was posted with, which says who spoke last.
 */
export function readThreads(repo, number, api = gh) {
  const [owner, name] = repo.split("/");
  const threads = [];
  let after = null;
  do {
    const page = graphql(THREADS, { owner, name, number, after }, api).repository.pullRequest.reviewThreads;
    for (const { id, isResolved, comments, newest } of page.nodes) {
      const first = comments.nodes[0];
      threads.push({ id, resolved: isResolved, review: first?.pullRequestReview?.id, body: first?.body ?? "", url: first?.url, last: newest.nodes[0]?.pullRequestReview?.id });
    }
    after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
  } while (after);
  return threads;
}

// ─── Writing ────────────────────────────────────────────────────────────

const mutation = (name, type, returns) => `mutation($input: ${type}!) { ${name}(input: $input) { ${returns} } }`;
const OPEN = mutation("addPullRequestReview", "AddPullRequestReviewInput", "pullRequestReview { id }");
const THREAD = mutation("addPullRequestReviewThread", "AddPullRequestReviewThreadInput", "thread { id }");
const REPLY = mutation("addPullRequestReviewThreadReply", "AddPullRequestReviewThreadReplyInput", "comment { id }");
const SUBMIT = mutation("submitPullRequestReview", "SubmitPullRequestReviewInput", "pullRequestReview { id url state }");
const DELETE = mutation("deletePullRequestReview", "DeletePullRequestReviewInput", "pullRequestReview { id }");
const RESOLVE = mutation("resolveReviewThread", "ResolveReviewThreadInput", "thread { id }");
const REOPEN = mutation("unresolveReviewThread", "UnresolveReviewThreadInput", "thread { id }");
const DISMISS = mutation("dismissPullRequestReview", "DismissPullRequestReviewInput", "pullRequestReview { id }");

export const deleteDraft = (id, api = gh) => graphql(DELETE, { input: { pullRequestReviewId: id } }, api);
export const resolveThread = (id, api = gh) => graphql(RESOLVE, { input: { threadId: id } }, api);
export const reopenThread = (id, api = gh) => graphql(REOPEN, { input: { threadId: id } }, api);
export const dismissReview = (id, message, api = gh) => graphql(DISMISS, { input: { pullRequestReviewId: id, message } }, api);

/** A thread's place as GitHub's input names it. */
function threadInput({ place, body }) {
  if (place.on === "file") return { path: place.path, subjectType: "FILE", body };
  const range = place.start < place.line ? { startLine: place.start, startSide: "RIGHT" } : {};
  return { path: place.path, line: place.line, side: "RIGHT", ...range, body };
}

/**
 * Posts one review: opens it as a draft at `commit`, adds each of `threads`
 * (`{ place, body }`, the place from `placeFor`) and each of `replies`
 * (`{ thread, body }`, the thread's id), and submits it as `event` (`APPROVE`,
 * `REQUEST_CHANGES` or `COMMENT`). Returns `{ id, url, state }`. When a step fails it
 * deletes the draft it opened, and no other, and throws with what failed.
 */
export function postReview({ pullRequest, commit, body, event, threads = [], replies = [] }, api = gh) {
  const { id } = graphql(OPEN, { input: { pullRequestId: pullRequest, commitOID: commit, body } }, api).addPullRequestReview.pullRequestReview;
  try {
    for (const thread of threads) {
      const placed = graphql(THREAD, { input: { pullRequestReviewId: id, ...threadInput(thread) } }, api).addPullRequestReviewThread.thread;
      if (!placed) throw new Error(`GitHub took no thread on ${thread.place.path}${thread.place.line ? `:${thread.place.line}` : ""}`);
    }
    for (const { thread, body: reply } of replies) graphql(REPLY, { input: { pullRequestReviewId: id, pullRequestReviewThreadId: thread, body: reply } }, api);
    return graphql(SUBMIT, { input: { pullRequestReviewId: id, event } }, api).submitPullRequestReview.pullRequestReview;
  } catch (error) {
    try {
      deleteDraft(id, api);
    } catch (failed) {
      throw new Error(`${errorText(error)}; its draft review was not deleted either (${errorText(failed)}), so look at the pull request before running this again`);
    }
    throw new Error(`nothing was posted: ${errorText(error)}`);
  }
}
