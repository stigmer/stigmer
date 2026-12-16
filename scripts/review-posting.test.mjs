// Tests for scripts/review-posting.mjs: GitHub's side of posting a review.
// Run via `node --test scripts/review-posting.test.mjs` (wired into root `npm test`).
//
// What these guard: which lines of a patch a thread can sit on, and the closest
// place to a finding when its own line cannot take one; that reviews are read
// oldest first with a draft last, and threads to the last page; and that a
// review is posted in one step: opened as a draft, filled, submitted once, and
// on any failure, GitHub's silent refusal of a thread included, deleted by the
// id it was opened with and nothing else. The `gh` call is replaced by a fake
// that answers as GitHub did on a real pull request.

import assert from "node:assert/strict";
import { test } from "node:test";

import { deleteDraft, dismissReview, errorText, placeFor, postReview, readFiles, readReviews, readThreads, reopenThread, resolveThread, shownRanges, viewer } from "./review-posting.mjs";

// ─── Where a comment can sit ────────────────────────────────────────────

const PATCH = ["@@ -1,6 +1,7 @@ function a() {", " one", "-@@ -9,9 +900,9 @@ not a header", "+two", "@@ -43 +44 @@", "-old", "+new", "@@ -60,4 +61,0 @@", "-gone"].join("\n");

test("a thread can sit on the new lines each hunk shows, and nowhere in a patch that shows none", () => {
  assert.deepEqual(shownRanges(PATCH), [{ start: 1, end: 7 }, { start: 44, end: 44 }]);
  assert.deepEqual(shownRanges("@@ -1,37 +0,0 @@\n-all of it"), [], "a deleted file");
  assert.deepEqual(shownRanges(undefined), [], "a file too large to show");
});

test("a finding goes to its line, then its file, then nowhere", () => {
  const files = [{ path: "a.ts", patch: PATCH }, { path: "big.json" }];
  const cases = [
    [{ path: "a.ts", line: 7 }, { on: "line", path: "a.ts", start: 7, line: 7 }],
    [{ path: "a.ts", line: 8 }, { on: "file", path: "a.ts" }],
    [{ path: "a.ts" }, { on: "file", path: "a.ts" }],
    [{ path: "big.json", line: 1 }, { on: "file", path: "big.json" }],
    [{ path: "b.ts", line: 1 }, { on: "nothing" }],
    [{ path: "a.ts", start: 2, line: 5 }, { on: "line", path: "a.ts", start: 2, line: 5 }],
    // A range no one hunk holds comes down to its last line.
    [{ path: "a.ts", start: 5, line: 44 }, { on: "line", path: "a.ts", start: 44, line: 44 }],
  ];
  for (const [finding, place] of cases) assert.deepEqual(placeFor(files, finding), place, JSON.stringify(finding));
});

// ─── Reading ────────────────────────────────────────────────────────────

test("reviews are read oldest first by when they were submitted, with a draft last", () => {
  const rows = [
    { id: "draft", state: "PENDING", at: null },
    { id: "late", state: "COMMENTED", at: "2026-12-16T12:00:00Z" },
    { id: "early", state: "APPROVED", at: "2026-12-16T11:00:00Z" },
    { id: "same second", state: "COMMENTED", at: "2026-12-16T12:00:00Z" },
  ];
  const asked = [];
  const api = (args) => {
    asked.push(args[2]);
    return rows.map((row) => `${JSON.stringify(row)}\n`).join("");
  };
  assert.deepEqual(readReviews("o/r", 7, api).map((r) => r.id), ["early", "late", "same second", "draft"]);
  assert.deepEqual(asked, ["repos/o/r/pulls/7/reviews"]);
  assert.deepEqual(readFiles("o/r", 7, () => '{"path":"a.ts","patch":null}\n'), [{ path: "a.ts", patch: null }]);
  assert.equal(viewer(() => "owner\n"), "owner");
});

test("threads are read to the last page, each by the comment that opened it", () => {
  const node = (id, over = {}) => ({ id, isResolved: false, comments: { nodes: [{ body: "text", url: "u", pullRequestReview: { id: "R1" } }] }, newest: { nodes: [{ pullRequestReview: { id: "R2" } }] }, ...over });
  const pages = { none: { nodes: [node("T1")], pageInfo: { hasNextPage: true, endCursor: "next" } }, next: { nodes: [node("T2", { isResolved: true }), node("T3", { comments: { nodes: [] }, newest: { nodes: [] } })], pageInfo: { hasNextPage: false } } };
  const api = (_args, input) => {
    const { variables } = JSON.parse(input);
    assert.deepEqual([variables.owner, variables.name, variables.number], ["o", "r", 7]);
    return JSON.stringify({ data: { repository: { pullRequest: { reviewThreads: pages[variables.after ?? "none"] } } } });
  };
  assert.deepEqual(readThreads("o/r", 7, api), [
    { id: "T1", resolved: false, review: "R1", body: "text", url: "u", last: "R2" },
    { id: "T2", resolved: true, review: "R1", body: "text", url: "u", last: "R2" },
    { id: "T3", resolved: false, review: undefined, body: "", url: undefined, last: undefined },
  ]);
});

// ─── Writing ────────────────────────────────────────────────────────────

const nameOf = (query) => /\{ (\w+)\(/.exec(query)[1];

/** A fake GitHub that records each mutation; `refuse` maps one's name to what it does instead. */
function fakeGitHub(refuse = {}) {
  const calls = [];
  const answers = {
    addPullRequestReview: { pullRequestReview: { id: "DRAFT" } },
    addPullRequestReviewThread: { thread: { id: "T" } },
    submitPullRequestReview: { pullRequestReview: { id: "DRAFT", url: "https://example.test/r", state: "COMMENTED" } },
  };
  const api = (args, input) => {
    assert.deepEqual(args, ["api", "graphql", "--input", "-"]);
    const { query, variables } = JSON.parse(input);
    const name = nameOf(query);
    calls.push([name, variables.input]);
    return JSON.stringify({ data: { [name]: refuse[name] ? refuse[name]() : (answers[name] ?? {}) } });
  };
  return { api, calls };
}
const failWith = (stderr) => () => {
  const error = new Error("Command failed");
  error.stderr = `${stderr}\n`;
  throw error;
};
const REVIEW = {
  pullRequest: "PR", commit: "abc", body: "Thanks.", event: "REQUEST_CHANGES",
  threads: [{ place: { on: "line", path: "a.ts", start: 2, line: 5 }, body: "one" }, { place: { on: "line", path: "a.ts", start: 7, line: 7 }, body: "two" }, { place: { on: "file", path: "b.ts" }, body: "three" }],
  replies: [{ thread: "OLD", body: "Fixed." }],
};

test("a review is opened as a draft at the commit that was read, filled, and submitted once", () => {
  const { api, calls } = fakeGitHub();
  assert.deepEqual(postReview(REVIEW, api), { id: "DRAFT", url: "https://example.test/r", state: "COMMENTED" });
  assert.deepEqual(calls, [
    ["addPullRequestReview", { pullRequestId: "PR", commitOID: "abc", body: "Thanks." }],
    ["addPullRequestReviewThread", { pullRequestReviewId: "DRAFT", path: "a.ts", line: 5, side: "RIGHT", startLine: 2, startSide: "RIGHT", body: "one" }],
    ["addPullRequestReviewThread", { pullRequestReviewId: "DRAFT", path: "a.ts", line: 7, side: "RIGHT", body: "two" }],
    ["addPullRequestReviewThread", { pullRequestReviewId: "DRAFT", path: "b.ts", subjectType: "FILE", body: "three" }],
    ["addPullRequestReviewThreadReply", { pullRequestReviewId: "DRAFT", pullRequestReviewThreadId: "OLD", body: "Fixed." }],
    ["submitPullRequestReview", { pullRequestReviewId: "DRAFT", event: "REQUEST_CHANGES" }],
  ]);
});

test("a failure at any step deletes the draft this run opened, and nothing is submitted", () => {
  const steps = {
    addPullRequestReviewThread: failWith("gh: no such line"),
    addPullRequestReviewThreadReply: failWith("gh: no such thread"),
    submitPullRequestReview: failWith("gh: refused"),
  };
  for (const [name, refuse] of Object.entries(steps)) {
    const { api, calls } = fakeGitHub({ [name]: refuse });
    assert.throws(() => postReview(REVIEW, api), /^Error: nothing was posted: gh: /, name);
    assert.deepEqual(calls.at(-1), ["deletePullRequestReview", { pullRequestReviewId: "DRAFT" }], name);
    if (name !== "submitPullRequestReview") assert.ok(!calls.some(([call]) => call === "submitPullRequestReview"), name);
  }
});

test("a draft GitHub would not open is not this run's to delete", () => {
  const { api, calls } = fakeGitHub({ addPullRequestReview: failWith("gh: User can only have one pending review per pull request") });
  assert.throws(() => postReview(REVIEW, api));
  assert.deepEqual(calls.map(([name]) => name), ["addPullRequestReview"]);
});

test("a thread GitHub silently takes nowhere fails the posting rather than losing the finding", () => {
  const { api, calls } = fakeGitHub({ addPullRequestReviewThread: () => ({ thread: null }) });
  assert.throws(() => postReview(REVIEW, api), /nothing was posted: GitHub took no thread on a\.ts:5/);
  assert.equal(calls.at(-1)[0], "deletePullRequestReview");
});

test("a draft that could not be deleted either is said, so nobody runs it again blind", () => {
  const { api } = fakeGitHub({ submitPullRequestReview: failWith("gh: timed out"), deletePullRequestReview: failWith("gh: Can not delete a non-pending review") });
  assert.throws(() => postReview(REVIEW, api), /^Error: gh: timed out; its draft review was not deleted either \(gh: Can not delete a non-pending review\), so look at the pull request/);
});

test("closing, opening again, withdrawing and deleting each name what they act on", () => {
  const { api, calls } = fakeGitHub();
  resolveThread("T", api);
  reopenThread("T", api);
  dismissReview("R", "Nothing is left to change.", api);
  deleteDraft("D", api);
  assert.deepEqual(calls, [
    ["resolveReviewThread", { threadId: "T" }],
    ["unresolveReviewThread", { threadId: "T" }],
    ["dismissPullRequestReview", { pullRequestReviewId: "R", message: "Nothing is left to change." }],
    ["deletePullRequestReview", { pullRequestReviewId: "D" }],
  ]);
});

test("a failed command is said by the first line of its stderr, else its message", () => {
  assert.equal(errorText({ stderr: "\n  gh: Not Found (HTTP 404)\nmore" }), "gh: Not Found (HTTP 404)");
  assert.equal(errorText(new Error("spawn gh ENOENT\nat x")), "spawn gh ENOENT");
  assert.equal(errorText("plain"), "plain");
});
