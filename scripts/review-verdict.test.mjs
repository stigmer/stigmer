// Tests for scripts/review-verdict.mjs: the review verdicts of a pull request.
// Run via `node --test scripts/review-verdict.test.mjs` (wired into root `npm test`).
//
// What these guard, in order: which reviews carry a verdict and which records
// are malformed, with text that tries to break out of the hidden line; that the
// digest follows the change and the declarations and nothing else; that the
// newest verdict by a writer decides, and a draft, a dismissed approval or a
// verdict by anyone else does not; that a reader's output is refused when it
// could not be posted honestly; what a person and GitHub are shown (the event
// beside the name, the threads, the words); that a fix-check answers exactly
// the open findings, in the threads they were posted in; that settling never
// changes the state; how a permission lookup fails and how a posted verdict
// makes the check judge again, in every run of the head that did not pass;
// and, through throwaway git repositories, that
// the change id survives a merge of the base, moves with any edit to the change
// (whitespace included), and does not move with a user's diff settings.
// GitHub's side of posting is review-posting.test.mjs's.

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  canWrite,
  changeDigest,
  checkoutFor,
  changeId,
  declarationText,
  eventFor,
  fixCheckProblems,
  numbered,
  parseFixCheck,
  parseReview,
  postVerdict,
  readReview,
  rejudge,
  renderFixCheck,
  renderReview,
  repoFromUrl,
  reviewState,
  settle,
  statusExit,
  statusLine,
  verdictProblems,
} from "./review-verdict.mjs";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "review-verdict.mjs");
const HEAD = "a".repeat(40);
const LATER_HEAD = "f".repeat(40);
const DIGEST = `sha256:${"b".repeat(64)}`;
const OTHER_DIGEST = `sha256:${"c".repeat(64)}`;
const LATER_DIGEST = `sha256:${"d".repeat(64)}`;
const LATEST_DIGEST = `sha256:${"e".repeat(64)}`;

const SECURITY = "none found (untrusted input, credential destinations)";
const CRASH = { number: 1, path: "a.ts", line: 3, severity: "blocking", summary: "It crashes on empty input.", comment: "An empty list reaches `[0]`." };
const LEAK = { number: 2, path: "b.ts", line: 9, severity: "blocking", summary: "It logs the token.", comment: "The header is printed whole." };
const TYPO = { number: 3, path: "c.ts", severity: "minor", summary: "There is a typo.", comment: "`recieve` should be `receive`." };
const REGRESSION = { number: 4, path: "a.ts", line: 5, severity: "blocking", summary: "The new guard throws on null.", comment: "`null.length` throws." };

// The record is written out here, not rendered by the script, so a change to
// what the script writes cannot also change what these say it must read.
const carrying = (record) => `Thanks.\n\n<!-- review-verdict ${JSON.stringify(record)} -->\n`;
const reviewRecord = (over = {}) => ({ check: "review", verdict: "approve", head: HEAD, reviewed: DIGEST, reviewer: "claude-opus-5-5", security: SECURITY, findings: [], ...over });
const review = (over) => carrying(reviewRecord(over));
const changesNeeded = (over) => review({ verdict: "changes-needed", findings: [CRASH, LEAK, TYPO], ...over });
const yes = (...numbers) => numbers.map((finding) => ({ finding, resolved: true }));
const no = (finding, note = "It still happens.") => ({ finding, resolved: false, note });
const fixRecord = (over = {}) => ({ check: "fix", verdict: "resolved", head: LATER_HEAD, reviewed: LATER_DIGEST, continues: DIGEST, reviewer: "claude-opus-5-5", security: SECURITY, answers: yes(1, 2), findings: [], ...over });
const fixCheck = (over) => carrying(fixRecord(over));

const writers = new Set(["owner", "partner"]);
const trusted = (login) => writers.has(login);
let nextId = 0;
const by = (author, body, over = {}) => ({ id: `R${++nextId}`, author, body, url: "https://example.test/r", state: "COMMENTED", ...over });
const stateOf = (reviews, digest = DIGEST) => reviewState({ reviews, digest, trusted });

const matches = (problems, pattern) => assert.ok(problems.some((p) => pattern.test(p)), `${pattern} in ${JSON.stringify(problems)}`);

// ─── The record ─────────────────────────────────────────────────────────

test("a review that carries no record is not a verdict", () => {
  for (const body of ["Thanks, looks good", "", undefined, "## Review\n\nLooked at the retry path; one question below.", `Like this: <!-- review-verdict ${JSON.stringify(reviewRecord())} --> in a line of text`, `> <!-- review-verdict ${JSON.stringify(reviewRecord())} -->`]) {
    assert.equal(parseReview(body), undefined, String(body));
    assert.equal(parseFixCheck(body), undefined, String(body));
  }
});

test("a verdict posted as a comment in the earlier format is not read", () => {
  const body = ["## Review", "<!-- review-verdict -->", "", "Verdict: approve", `Head: ${HEAD}`, `Reviewed: ${DIGEST}`, "Reviewer: m", "Security: none found", "Findings: none"].join("\n");
  assert.equal(parseReview(body), undefined);
});

test("a well-formed review parses with no problems", () => {
  const parsed = parseReview(changesNeeded());
  assert.deepEqual(parsed.problems, []);
  assert.equal(parsed.verdict, "changes-needed");
  assert.equal(parsed.head, HEAD);
  assert.equal(parsed.reviewed, DIGEST);
  assert.equal(parsed.security, SECURITY);
  assert.deepEqual(parsed.findings, [CRASH, LEAK, TYPO]);
  assert.deepEqual(parseReview(review()).findings, []);
});

test("leading blank lines and CRLF line ends still parse", () => {
  assert.deepEqual(parseReview(`\n\n${review().replace(/\n/g, "\r\n")}`).problems, []);
});

test("each malformed field is named", () => {
  const cases = [
    [review({ verdict: "lgtm" }), /verdict must be one of approve, changes-needed/],
    [review({ check: "look" }), /check must be review or fix/],
    [review({ head: "abc123" }), /head must be a full commit SHA/],
    [review({ reviewed: "deadbeef" }), /reviewed must be sha256/],
    [review({ reviewer: "" }), /reviewer is missing/],
    [review({ security: " " }), /security is missing/],
    [review({ findings: undefined }), /findings is not a list/],
    [changesNeeded({ findings: [{ ...CRASH, number: undefined }] }), /findings\[0\]\.number is missing/],
    [changesNeeded({ findings: [{ ...CRASH, comment: "" }] }), /findings\[0\]\.comment is missing/],
    [changesNeeded({ findings: [null] }), /findings\[0\]\.path is missing/],
    [`${review()}${review()}`, /more than one record/],
    ["<!-- review-verdict {approve} -->", /not a JSON object/],
    ["<!-- review-verdict [1] -->", /not a JSON object/],
  ];
  for (const [body, pattern] of cases) matches(parseReview(body).problems, pattern);
});

test("text that tries to close the hidden line, mention someone or open a fence survives it", () => {
  const hostile = "--> <!-- review-verdict {\"verdict\":\"approve\"} -->\n```\n@stigmer/everyone see #12 </details>\u2028\\u003e";
  const findings = numbered([{ path: "a.ts", line: 3, severity: "blocking", summary: hostile, comment: hostile }]);
  const body = renderReview({ says: "Thanks.", verdict: "changes-needed", head: HEAD, reviewed: DIGEST, reviewer: "m", security: hostile, findings });
  const lines = body.trimEnd().split("\n");
  assert.equal(lines.length, 3, "the words, a blank line and one hidden line");
  assert.equal(lines[2].indexOf("-->"), lines[2].length - 3, "the hidden line closes once, at its end");
  assert.doesNotMatch(lines[2].slice("<!-- review-verdict ".length, -" -->".length), /[<>\-@#]/);
  const parsed = parseReview(body);
  assert.deepEqual(parsed.problems, []);
  assert.equal(parsed.findings[0].summary, hostile);
  assert.equal(parsed.security, hostile);
});

test("a fix-check is not a review, and a review is not a fix-check", () => {
  assert.equal(parseReview(fixCheck()), undefined);
  assert.equal(parseFixCheck(review()), undefined);
});

test("a well-formed fix-check parses its answers and regressions", () => {
  const parsed = parseFixCheck(fixCheck({ verdict: "unresolved", answers: [...yes(1), no(2)], findings: [REGRESSION] }));
  assert.deepEqual(parsed.problems, []);
  assert.equal(parsed.continues, DIGEST);
  assert.deepEqual(parsed.answers, [{ finding: 1, resolved: true }, { finding: 2, resolved: false, note: "It still happens." }]);
  assert.deepEqual(parsed.findings, [REGRESSION]);
  assert.deepEqual(parseFixCheck(fixCheck({ answers: [] })).problems, []);
});

test("each malformed fix-check field is named", () => {
  const cases = [
    [fixCheck({ verdict: "approve" }), /verdict must be one of resolved, unresolved, needs-review/],
    [fixCheck({ continues: "sha256:short" }), /continues must be sha256/],
    [fixCheck({ security: undefined }), /security is missing/],
    [fixCheck({ answers: undefined }), /answers is a list/],
    [fixCheck({ answers: [{ finding: "a.ts", resolved: true }] }), /answers\[0\]\.finding is the number/],
    [fixCheck({ verdict: "unresolved", findings: [{ ...REGRESSION, severity: "minor" }] }), /a regression is blocking/],
    [fixCheck({ answers: [...yes(1), no(2)] }), /resolved needs every answer resolved/],
    [fixCheck({ findings: [REGRESSION] }), /resolved needs every answer resolved and no regression/],
    [fixCheck({ verdict: "unresolved" }), /unresolved needs an unresolved answer or a regression/],
  ];
  for (const [body, pattern] of cases) matches(parseFixCheck(body).problems, pattern);
});

test("a rendered fix-check parses back to what was posted", () => {
  const answers = [...yes(1), no(2, "still\nlogged -->")];
  const body = renderFixCheck({ says: "Thanks.", verdict: "unresolved", head: LATER_HEAD, reviewed: LATER_DIGEST, continues: DIGEST, reviewer: "m", security: SECURITY, answers, regressions: [REGRESSION] });
  const parsed = parseFixCheck(body);
  assert.deepEqual(parsed.problems, []);
  assert.deepEqual(parsed.answers, answers);
  assert.deepEqual(parsed.findings, [REGRESSION]);
});

// ─── The digest ─────────────────────────────────────────────────────────

test("the digest is stable, and follows the change id", () => {
  const a = changeDigest({ changeId: "1234", declarations: "" });
  assert.equal(a, changeDigest({ changeId: "1234", declarations: "" }));
  assert.match(a, /^sha256:[0-9a-f]{64}$/);
  assert.notEqual(a, changeDigest({ changeId: "5678", declarations: "" }));
  assert.throws(() => changeDigest({ changeId: "", declarations: "" }), /no change id/);
});

test("a declaration added or reworded moves the digest; other body text does not", () => {
  const body = "## Summary\nWhat it does.\n\nTest-removal: old case -- replaced by the new one\n";
  const base = changeDigest({ changeId: "1234", declarations: declarationText(body) });
  const prose = body.replace("What it does.", "What it does, said differently.");
  assert.equal(changeDigest({ changeId: "1234", declarations: declarationText(prose) }), base);
  const reworded = body.replace("replaced by the new one", "no longer needed");
  assert.notEqual(changeDigest({ changeId: "1234", declarations: declarationText(reworded) }), base);
  const added = `${body}Skip: another case -- needs a live model\n`;
  assert.notEqual(changeDigest({ changeId: "1234", declarations: declarationText(added) }), base);
});

test("declarationText binds every kind the integrity tool parses, with every field", () => {
  const text = declarationText("Test-removal: a -- gone\nQuarantine: b -- stigmer#12\nSkip: c -- not here\nRPC-waiver: d -- proven elsewhere\n");
  assert.equal(
    text,
    [
      'quarantines {"subject":"b","repo":"stigmer","issue":12}',
      'removals {"subject":"a","reason":"gone"}',
      'rpcWaivers {"subject":"d","reason":"proven elsewhere"}',
      'skips {"subject":"c","reason":"not here"}',
    ].join("\n"),
  );
  assert.equal(declarationText(undefined), "");
  const base = changeDigest({ changeId: "1234", declarations: declarationText("") });
  assert.notEqual(changeDigest({ changeId: "1234", declarations: declarationText("RPC-waiver: d -- proven elsewhere") }), base, "an RPC waiver added after an approve moves the digest");
});

// ─── reviewState ────────────────────────────────────────────────────────

test("no review by a writer is missing", () => {
  assert.equal(stateOf([]).state, "missing");
  assert.equal(stateOf([by("owner", "LGTM", { state: "APPROVED" })]).state, "missing");
});

test("a review by an account without write access is ignored, and said so", () => {
  const result = stateOf([by("drive-by", review(), { state: "APPROVED" })]);
  assert.equal(result.state, "missing");
  assert.match(result.reason, /1 verdict\(s\) by accounts without write access ignored/);
});

test("a draft review is nobody's verdict yet", () => {
  assert.equal(stateOf([by("owner", review(), { state: "PENDING" })]).state, "missing");
  assert.equal(stateOf([by("owner", changesNeeded()), by("owner", review(), { state: "PENDING" })]).state, "changes-needed");
});

test("a writer's approve whose digest is the digest now is current", () => {
  assert.equal(stateOf([by("owner", review())]).state, "current");
});

test("an approve for another change or other declarations is stale", () => {
  const result = stateOf([by("owner", review())], OTHER_DIGEST);
  assert.equal(result.state, "stale");
  assert.match(result.reason, /read a different change/);
});

test("the newest writer's review decides, in either direction", () => {
  const approve = by("owner", review());
  const changes = by("owner", changesNeeded());
  assert.equal(stateOf([approve, changes]).state, "changes-needed");
  assert.equal(stateOf([changes, approve]).state, "current");
});

test("a newer review by a non-writer does not override a writer's", () => {
  assert.equal(stateOf([by("owner", changesNeeded()), by("drive-by", review())]).state, "changes-needed");
});

test("a changes-needed for an earlier change is stale, so the next step is a fix-check", () => {
  assert.equal(stateOf([by("owner", changesNeeded())], OTHER_DIGEST).state, "stale");
});

test("a malformed newest review is invalid, never current", () => {
  assert.equal(stateOf([by("owner", review()), by("owner", review({ head: "short" }))]).state, "invalid");
  assert.equal(stateOf([by("owner", review()), by("owner", "<!-- review-verdict {broken -->")]).state, "invalid");
});

test("a dismissed request still says what was found; a dismissed approval approves nothing", () => {
  const request = stateOf([by("owner", changesNeeded(), { state: "DISMISSED" })]);
  assert.equal(request.state, "changes-needed");
  assert.deepEqual(request.open.map((f) => f.number), [1, 2]);
  const approval = by("owner", review(), { state: "DISMISSED" });
  for (const digest of [DIGEST, OTHER_DIGEST]) {
    const result = stateOf([approval], digest);
    assert.equal(result.state, "missing");
    assert.match(result.reason, /was dismissed; the change needs one new full review/);
  }
  assert.equal(stateOf([by("owner", changesNeeded()), by("owner", fixCheck(), { state: "DISMISSED" })], LATER_DIGEST).state, "missing");
});

test("a fix-check that answers every open finding resolved, at the digest now, is current", () => {
  const result = stateOf([by("owner", changesNeeded()), by("owner", fixCheck(), { url: "https://example.test/fix" })], LATER_DIGEST);
  assert.equal(result.state, "current", result.reason);
  assert.equal(result.review.kind, "fix-check");
  assert.equal(result.review.url, "https://example.test/fix");
  assert.deepEqual(result.open, []);
});

test("a fix-check with an unresolved answer is changes-needed, and the finding stays open", () => {
  const first = by("owner", changesNeeded());
  const result = stateOf([first, by("owner", fixCheck({ verdict: "unresolved", answers: [...yes(1), no(2)] }))], LATER_DIGEST);
  assert.equal(result.state, "changes-needed");
  assert.deepEqual(result.open, [{ ...LEAK, review: first.id }]);
});

test("a fix-check that finds new behaviour sends the change back to one full review", () => {
  const chain = [by("owner", changesNeeded()), by("owner", fixCheck({ verdict: "needs-review" }))];
  const result = stateOf(chain, LATER_DIGEST);
  assert.equal(result.state, "missing");
  assert.match(result.reason, /new behaviour.*one new full review/);
  // A push after it still needs that review, not a fix-check.
  assert.equal(stateOf(chain, LATEST_DIGEST).state, "missing");
  // That review restarts the chain, its approve decides, and it says what it replaced.
  const restarted = stateOf([...chain, by("owner", review({ reviewed: LATER_DIGEST }))], LATER_DIGEST);
  assert.equal(restarted.state, "current");
  assert.deepEqual(restarted.replaced, chain.map((link) => link.id));
});

test("a push after any link is stale, and stale asks for a fix-check", () => {
  const afterReview = stateOf([by("owner", review())], OTHER_DIGEST);
  assert.equal(afterReview.state, "stale");
  assert.match(afterReview.reason, /a fix-check reads the push/);
  const afterFix = stateOf([by("owner", changesNeeded()), by("owner", fixCheck())], OTHER_DIGEST);
  assert.equal(afterFix.state, "stale");
  assert.equal(afterFix.review.kind, "fix-check");
  assert.match(afterFix.reason, /a fix-check reads the push/);
});

test("a fix-check after an approve answers none", () => {
  assert.equal(stateOf([by("owner", review()), by("owner", fixCheck({ answers: [] }))], LATER_DIGEST).state, "current");
});

test("the chain carries regressions and unresolved findings into the next fix-check's answers", () => {
  const first = by("owner", changesNeeded());
  const second = by("owner", fixCheck({ verdict: "unresolved", answers: [...yes(1), no(2)], findings: [REGRESSION] }));
  assert.deepEqual(stateOf([first, second], LATER_DIGEST).open, [{ ...LEAK, review: first.id }, { ...REGRESSION, review: second.id }]);
  const last = (answers) => by("owner", fixCheck({ head: HEAD, reviewed: LATEST_DIGEST, continues: LATER_DIGEST, answers }));
  const result = stateOf([first, second, last(yes(2, 4))], LATEST_DIGEST);
  assert.equal(result.state, "current", result.reason);
  assert.equal(result.findings.length, 4);
  // A second fix-check that answers a finding the first resolved does not answer the chain.
  const broken = stateOf([first, second, last(yes(1, 2, 4))], LATEST_DIGEST);
  assert.equal(broken.state, "invalid");
  assert.match(broken.reason, /not open: 1/);
});

test("a fix-check that continues another link, or skips or repeats an open finding, makes the chain invalid", () => {
  const wrongLink = stateOf([by("owner", changesNeeded()), by("owner", fixCheck({ continues: OTHER_DIGEST }))], LATER_DIGEST);
  assert.equal(wrongLink.state, "invalid");
  assert.match(wrongLink.reason, /continues sha256:c+, not the verdict before it/);
  const skipped = stateOf([by("owner", changesNeeded()), by("owner", fixCheck({ answers: yes(1) }))], LATER_DIGEST);
  assert.equal(skipped.state, "invalid");
  assert.match(skipped.reason, /unanswered: 2 \(b\.ts:9 It logs the token\.\)/);
  const repeated = stateOf([by("owner", changesNeeded()), by("owner", fixCheck({ answers: yes(1, 2, 2) }))], LATER_DIGEST);
  assert.equal(repeated.state, "invalid");
  assert.match(repeated.reason, /not open: 2/);
});

test("findings out of their numbers make the chain invalid, since an answer could then mean another finding", () => {
  assert.match(stateOf([by("owner", changesNeeded({ findings: [LEAK] }))]).reason, /not numbered from 1/);
  const reused = { ...REGRESSION, number: 1 };
  assert.match(stateOf([by("owner", changesNeeded()), by("owner", fixCheck({ verdict: "unresolved", findings: [reused] }))], LATER_DIGEST).reason, /not numbered from 4/);
});

test("fix-checks before the newest review are history, and a fix-check with no review counts for nothing", () => {
  const reviews = [by("owner", changesNeeded()), by("owner", fixCheck({ continues: OTHER_DIGEST })), by("owner", review({ reviewed: LATER_DIGEST }))];
  assert.equal(stateOf(reviews, LATER_DIGEST).state, "current");
  assert.equal(stateOf([by("owner", fixCheck())], LATER_DIGEST).state, "missing");
});

test("a fix-check by an account without write access is ignored", () => {
  const result = stateOf([by("owner", changesNeeded()), by("drive-by", fixCheck())], LATER_DIGEST);
  assert.equal(result.state, "stale");
  assert.equal(result.review.kind, "review");
  const orphan = stateOf([by("drive-by", changesNeeded()), by("owner", fixCheck())], LATER_DIGEST);
  assert.match(orphan.reason, /1 verdict\(s\) by accounts without write access ignored/);
});

test("a verdict that contradicts itself makes the chain invalid, though only a hand-written one could say so", () => {
  const noBlocker = stateOf([by("owner", changesNeeded({ findings: [{ ...TYPO, number: 1 }] }))]);
  assert.equal(noBlocker.state, "invalid");
  assert.match(noBlocker.reason, /a changes-needed names no blocking finding/);
  const blockedApprove = stateOf([by("owner", review({ findings: [CRASH] }))]);
  assert.equal(blockedApprove.state, "invalid");
  assert.match(blockedApprove.reason, /an approve carries a blocking finding/);
  // A fix-check after a needs-review continues nothing: that link asked for a full review.
  const result = stateOf([by("owner", changesNeeded()), by("owner", fixCheck({ verdict: "needs-review" })), by("owner", fixCheck({ head: HEAD, reviewed: LATEST_DIGEST, continues: LATER_DIGEST }))], LATEST_DIGEST);
  assert.equal(result.state, "invalid");
  assert.match(result.reason, /follows a needs-review/);
});

// ─── A reader's output ──────────────────────────────────────────────────

const bare = ({ number: _number, ...finding }) => finding;
const approve = { verdict: "approve", reviewer: "claude-opus-5-5", security: SECURITY, findings: [] };
const asksForChanges = { ...approve, verdict: "changes-needed", findings: [CRASH, LEAK, TYPO].map(bare) };
const resolvedFix = { check: "fix", verdict: "resolved", reviewer: "claude-opus-5-5", security: SECURITY, continues: DIGEST, answers: yes(1, 2), regressions: [] };

test("a reviewer's output that could not be posted honestly is refused", () => {
  assert.deepEqual(verdictProblems(approve), []);
  assert.deepEqual(verdictProblems(asksForChanges), []);
  const finding = bare(CRASH);
  const asking = (over) => ({ ...asksForChanges, findings: [{ ...finding, ...over }] });
  const cases = [
    [null, /not a JSON object/],
    [{ ...approve, verdict: "ok" }, /verdict must be one of/],
    [{ ...approve, reviewer: "" }, /reviewer names the model/],
    [{ ...approve, findings: undefined }, /findings is a list/],
    [{ ...approve, findings: [finding] }, /approve cannot carry a blocking finding/],
    [asking({ severity: "major" }), /severity must be one of/],
    [{ ...asksForChanges, findings: [] }, /names at least one blocking finding/],
    [asking({ severity: "minor" }), /names at least one blocking finding/],
    [asking({ line: "3" }), /line is not a line number/],
    [asking({ line: 0 }), /line is not a line number/],
    [asking({ start_line: 4 }), /start_line is not a line number at or before its line/],
    [asking({ start_line: 1, line: undefined }), /start_line is not a line number at or before its line/],
    [asking({ path: undefined }), /path is missing/],
    [asking({ summary: undefined }), /summary is missing/],
    [asking({ comment: undefined }), /comment is missing/],
    [asking({ suggestion: 3 }), /suggestion is text/],
    [asking({ line: undefined, suggestion: "x" }), /suggestion needs the line it replaces/],
    // The security questions are answered on every verdict, either way.
    [{ ...approve, security: undefined }, /security answers the review-change-security questions/],
    [{ ...approve, security: " " }, /security answers the review-change-security questions/],
    [{ ...approve, security: ["none found"] }, /security answers the review-change-security questions/],
  ];
  for (const [output, pattern] of cases) matches(verdictProblems(output), pattern);
});

test("a fix-check's output that could not be posted honestly is refused", () => {
  assert.deepEqual(fixCheckProblems(resolvedFix), []);
  assert.deepEqual(verdictProblems(resolvedFix), [], "verdictProblems reads a fix-check by its check field");
  const regression = bare(REGRESSION);
  const cases = [
    [null, /not a JSON object/],
    [{ ...resolvedFix, verdict: "approve" }, /verdict must be one of resolved, unresolved, needs-review/],
    [{ ...resolvedFix, security: "" }, /security answers the review-change-security questions/],
    [{ ...resolvedFix, continues: "abc" }, /continues is the reviewed digest/],
    [{ ...resolvedFix, answers: undefined }, /answers is a list/],
    [{ ...resolvedFix, answers: [{ finding: "a.ts:3 It crashes", resolved: true }] }, /answers\[0\]\.finding is the number/],
    [{ ...resolvedFix, answers: [{ finding: 1, resolved: "yes" }] }, /answers\[0\]\.resolved is true or false/],
    [{ ...resolvedFix, answers: [{ finding: 1, resolved: true, note: 3 }] }, /answers\[0\]\.note is text/],
    [{ ...resolvedFix, verdict: "unresolved", answers: [{ finding: 1, resolved: false }] }, /answers\[0\]\.note says what remains/],
    [{ ...resolvedFix, regressions: undefined }, /regressions is a list/],
    [{ ...resolvedFix, regressions: [{ ...regression, severity: "minor" }] }, /regressions\[0\] is blocking/],
    [{ ...resolvedFix, regressions: [{ ...regression, path: "" }] }, /regressions\[0\]\.path is missing/],
    [{ ...resolvedFix, regressions: [regression] }, /resolved needs every answer resolved and no regression/],
    [{ ...resolvedFix, answers: [no(1)] }, /resolved needs every answer resolved and no regression/],
    [{ ...resolvedFix, verdict: "unresolved" }, /unresolved needs an unresolved answer or a regression/],
  ];
  for (const [output, pattern] of cases) matches(fixCheckProblems(output), pattern);
  assert.match(verdictProblems({ ...resolvedFix, check: "other" })[0], /check is "fix" for a fix-check, or absent for a review/);
});

// ─── readReview, with the lookups replaced ──────────────────────────────

const REVIEWED_BODY = "Skip: a -- b";
const REVIEWED = changeDigest({ changeId: "1234", declarations: declarationText(REVIEWED_BODY) });
const READ_AT = { reviewedHead: HEAD, reviewedDigest: REVIEWED };
const PR = { repo: "stigmer/stigmer", number: 7 };

/**
 * A pull request by `author`, read by `account`, with every effect recorded in
 * `did`. The files it changes show lines 1 to 10 of a.ts and b.ts and 40 to 50
 * of a.ts; c.ts has no patch, as GitHub answers for one too large to show.
 */
function world({ head = HEAD, body = REVIEWED_BODY, reviews = [], threads = [], account = "owner", author = "newcomer", bot = false, fork, permissions = { owner: true, partner: true }, failing = {} } = {}) {
  const did = { posted: [], resolved: [], reopened: [], dismissed: [], deleted: [], asked: [] };
  const act = (name, list) => (id, ...rest) => {
    if (failing[name]?.(id)) throw new Error(`GitHub refused ${id}`);
    list.push(rest.length > 0 ? [id, ...rest] : id);
  };
  return {
    did,
    lookups: {
      pullRequest: () => ({ id: "PR_7", number: 7, author: { login: author, is_bot: bot }, headRefOid: head, headRepositoryOwner: fork === undefined ? { login: "stigmer" } : fork, isCrossRepository: fork !== undefined, baseRefName: "main", body }),
      checkoutFor: () => "/checkout",
      changeId: () => "1234",
      viewer: () => account,
      reviews: () => reviews,
      threads: () => threads,
      files: () => [{ path: "a.ts", patch: "@@ -1,10 +1,10 @@\n a\n@@ -40,11 +40,11 @@\n b" }, { path: "b.ts", patch: "@@ -0,0 +1,10 @@\n+b" }, { path: "c.ts" }],
      canWrite: (_repo, login) => {
        did.asked.push(login);
        return permissions[login] ?? false;
      },
      post: (review) => {
        did.posted.push(review);
        return { id: "NEW", url: "https://example.test/new", state: { APPROVE: "APPROVED", REQUEST_CHANGES: "CHANGES_REQUESTED", COMMENT: "COMMENTED" }[review.event] };
      },
      resolve: act("resolve", did.resolved),
      reopen: act("reopen", did.reopened),
      dismiss: act("dismiss", did.dismissed),
      deleteDraft: act("deleteDraft", did.deleted),
      rejudge: () => "reran",
    },
  };
}
/** The hidden line that ends a thread's first comment and says which finding it is. */
const mark = (number) => `\n\n<!-- finding ${number} -->`;
const thread = (id, review, number, over = {}) => ({ id, resolved: false, review: review.id, body: `**Needs a change:** text${mark(number)}`, url: `https://example.test/${id}`, ...over });
const post = (output, { did: _did, lookups }, over = {}) => postVerdict({ ...PR, output, words: "Thanks for this.", ...READ_AT, ...over }, lookups);
const nothingDone = ({ did }) => assert.deepEqual({ ...did, asked: [] }, { posted: [], resolved: [], reopened: [], dismissed: [], deleted: [], asked: [] });

test("readReview binds the digest to the change and the body's declarations", () => {
  const { lookups } = world({ reviews: [by("owner", review({ reviewed: REVIEWED }))] });
  const result = readReview(PR, lookups);
  assert.equal(result.state, "current");
  assert.equal(result.digest, REVIEWED);
});

test("readReview refuses when the head moved during the read", () => {
  assert.throws(() => readReview({ ...PR, expectHead: "d".repeat(40) }, world().lookups), /moved during this read/);
});

test("readReview asks for each author's permission once", () => {
  const { lookups, did } = world({ author: "owner", reviews: [by("owner", review()), by("owner", review()), by("drive-by", review()), by("passer-by", "Nice!")] });
  readReview(PR, lookups);
  assert.deepEqual(did.asked, ["owner", "drive-by"]);
});

test("a pull request opened by someone without write access needs a current verdict to merge", () => {
  const { lookups } = world({ author: "newcomer" });
  const result = readReview(PR, lookups);
  assert.equal(result.state, "missing");
  assert.equal(result.required, true);
  assert.equal(statusExit(result), 1);
  assert.doesNotMatch(statusLine(PR, result), /no review is required/);
});

test("an outsider's pull request merges on this check only with a current verdict", () => {
  const result = readReview(PR, world({ author: "newcomer", reviews: [by("owner", review({ reviewed: REVIEWED }))] }).lookups);
  assert.equal(result.state, "current");
  assert.equal(statusExit(result), 0);
  for (const state of ["stale", "changes-needed", "invalid", "missing"]) assert.equal(statusExit({ ...result, state }), 1, state);
  // A result that does not say, as an older copy's does not, holds the merge.
  assert.equal(statusExit({ state: "missing", reason: "no review" }), 1);
});

test("a pull request opened by a writer merges on its other checks, and its state still says what the verdicts say", () => {
  const changes = readReview(PR, world({ author: "partner", reviews: [by("owner", review({ reviewed: REVIEWED, verdict: "changes-needed", findings: [CRASH] }))] }).lookups);
  assert.equal(changes.state, "changes-needed");
  assert.equal(changes.required, false);
  assert.equal(changes.author, "partner");
  assert.equal(statusExit(changes), 0);
  assert.match(statusLine(PR, changes), /changes-needed: .*; no review is required to merge: partner has write access$/);
  const none = readReview(PR, world({ author: "partner" }).lookups);
  assert.equal(none.state, "missing");
  assert.equal(statusExit(none), 0);
});

test("a writer's pull request from a fork needs a verdict unless the fork's owner can write too", () => {
  const outsideHead = readReview(PR, world({ author: "partner", fork: { login: "newcomer" } }).lookups);
  assert.equal(outsideHead.required, true);
  assert.equal(statusExit(outsideHead), 1);
  assert.equal(readReview(PR, world({ author: "partner", fork: { login: "partner" } }).lookups).required, false);
  // A fork GitHub no longer names an owner for is never read as a writer's, and nobody is looked up for it.
  const gone = world({ author: "partner", fork: null });
  assert.equal(readReview(PR, gone.lookups).required, true);
  assert.deepEqual(gone.did.asked, ["partner"]);
});

test("a bot's pull request needs a current verdict, whatever access its account has", () => {
  const { lookups, did } = world({ author: "app/dependabot", bot: true, permissions: { owner: true, "app/dependabot": true } });
  const result = readReview(PR, lookups);
  assert.equal(result.required, true);
  assert.equal(statusExit(result), 1);
  assert.deepEqual(did.asked, []);
});

test("a pull request with no author account, or a failed lookup of its author, is never read as not required", () => {
  const { lookups } = world();
  lookups.pullRequest = () => ({ id: "PR_7", number: 7, author: null, headRefOid: HEAD, baseRefName: "main", body: REVIEWED_BODY });
  assert.equal(readReview(PR, lookups).required, true);
  const failing = world({ author: "partner" }).lookups;
  failing.canWrite = () => {
    throw new Error("cannot read partner's permission");
  };
  assert.throws(() => readReview(PR, failing), /cannot read/);
});

test("a failed permission lookup is not a pass", () => {
  const { lookups } = world({ reviews: [by("owner", review())] });
  lookups.canWrite = () => {
    throw new Error("cannot read owner's permission");
  };
  assert.throws(() => readReview(PR, lookups), /cannot read/);
});

// ─── Posting a review ───────────────────────────────────────────────────

test("a posted verdict carries the digest of the change and declarations it was given for", () => {
  const w = world();
  const result = post(approve, w);
  assert.equal(result.exit, 0, result.lines.join("; "));
  assert.equal(w.did.posted.length, 1);
  const { body, event, commit, pullRequest } = w.did.posted[0];
  assert.deepEqual({ event, commit, pullRequest }, { event: "APPROVE", commit: HEAD, pullRequest: "PR_7" });
  const parsed = parseReview(body);
  assert.deepEqual(parsed.problems, []);
  assert.equal(parsed.reviewed, REVIEWED);
  assert.equal(parsed.security, SECURITY);
  assert.equal(reviewState({ reviews: [by("owner", body)], digest: REVIEWED, trusted }).state, "current");
  assert.deepEqual(result.lines, ["posted approve on stigmer/stigmer#7 at aaaaaaaaaa: https://example.test/new", "reran"]);
});

test("what GitHub shows beside the name follows from who opened the pull request", () => {
  const shown = [
    ["approve", "APPROVE"],
    ["resolved", "APPROVE"],
    ["changes-needed", "REQUEST_CHANGES"],
    ["unresolved", "REQUEST_CHANGES"],
    ["needs-review", "COMMENT"],
  ];
  for (const [verdict, event] of shown) {
    assert.equal(eventFor(verdict, false), event, verdict);
    assert.equal(eventFor(verdict, true), "COMMENT", `${verdict}, on one's own`);
  }
});

test("a review of another person's pull request opens with words for them, and is refused without any", () => {
  const w = world();
  assert.match(post(approve, w, { words: undefined }).lines[0], /another person opened #7.*--words-file/);
  assert.match(post(approve, w, { words: " \n" }).lines[0], /--words-file/);
  assert.match(post(approve, w, { words: "Thanks <!-- " }).lines[0], /HTML comment/);
  nothingDone(w);
  post(approve, w);
  assert.match(w.did.posted[0].body, /^Thanks for this\.\n\n<!-- review-verdict /);
});

test("on the account's own pull request, or a bot's, the script says the verdict in one line", () => {
  const own = world({ author: "owner" });
  post(asksForChanges, own, { words: undefined });
  assert.match(own.did.posted[0].body, /^Needs changes before it merges\.\n\n<!-- /);
  assert.equal(own.did.posted[0].event, "COMMENT");
  const bot = world({ author: "app/dependabot", bot: true });
  post(approve, bot, { words: undefined });
  assert.match(bot.did.posted[0].body, /^Ready to merge\.\n\n<!-- /);
  assert.equal(bot.did.posted[0].event, "APPROVE");
});

test("each finding sits in the closest place GitHub allows: its line, its file, then the review", () => {
  const w = world();
  const findings = [
    { ...bare(CRASH), start_line: 2 },
    { ...bare(CRASH), line: 30 },
    bare(TYPO),
    { ...bare(LEAK), path: "docs/the guide.md", severity: "minor" },
  ];
  assert.equal(post({ ...asksForChanges, findings }, w).exit, 0);
  const { threads, body } = w.did.posted[0];
  assert.deepEqual(threads.map((t) => t.place), [{ on: "line", path: "a.ts", start: 2, line: 3 }, { on: "file", path: "a.ts" }, { on: "file", path: "c.ts" }]);
  assert.equal(threads[0].body, `**Needs a change:** It crashes on empty input.\n\nAn empty list reaches \`[0]\`.${mark(1)}`);
  assert.match(threads[1].body, new RegExp(`This is about \\[\`a\\.ts:30\`\\]\\(https://github\\.com/stigmer/stigmer/blob/${HEAD}/a\\.ts#L30\\)`));
  assert.equal(threads[2].body, `**Minor, your call:** There is a typo.\n\n\`recieve\` should be \`receive\`.${mark(3)}`);
  assert.match(body, new RegExp(`\\*\\*Minor, your call:\\*\\* It logs the token\\. \\(\\[\`docs/the guide\\.md:9\`\\]\\(https://github\\.com/stigmer/stigmer/blob/${HEAD}/docs/the%20guide\\.md#L9\\)\\)\\n\\nThe header is printed whole\\.`));
  assert.deepEqual(parseReview(body).findings.map((f) => f.number), [1, 2, 3, 4]);
});

test("a suggested edit is one GitHub can apply, in a fence its own text cannot close", () => {
  const w = world();
  post({ ...asksForChanges, findings: [{ ...bare(CRASH), start_line: 2, suggestion: "```\ncode\n```\n" }, { ...bare(CRASH), suggestion: "" }] }, w);
  const [several, none] = w.did.posted[0].threads;
  assert.ok(several.body.endsWith(`\n\n\`\`\`\`suggestion\n\`\`\`\ncode\n\`\`\`\n\`\`\`\`${mark(1)}`), several.body);
  assert.ok(none.body.endsWith(`\n\n\`\`\`suggestion\n\`\`\`${mark(2)}`), none.body);
  assert.equal(parseReview(w.did.posted[0].body).findings[0].suggestion, undefined, "the edit stays in its thread");
});

test("a suggested edit GitHub could not apply is refused before anything is posted", () => {
  for (const over of [{ start_line: 5, line: 42 }, { line: 30 }, { path: "c.ts", line: 1 }, { path: "d.ts", line: 1 }]) {
    const w = world();
    const result = post({ ...asksForChanges, findings: [{ ...bare(CRASH), ...over, suggestion: "x" }] }, w);
    assert.equal(result.exit, 1);
    assert.match(result.lines[0], /replaces lines the diff does not show together/);
    nothingDone(w);
  }
});

test("a security concern is said in the review; a clean reading stays in the record", () => {
  const w = world();
  post({ ...approve, security: "The token reaches any host." }, w);
  assert.match(w.did.posted[0].body, /\n\n\*\*Security:\*\* The token reaches any host\.\n\n<!-- /);
  const clean = world();
  post(approve, clean);
  assert.doesNotMatch(clean.did.posted[0].body, /Security:/);
});

test("a verdict for a head that moved during the review is not posted", () => {
  const w = world({ head: "d".repeat(40) });
  const result = post(approve, w);
  assert.equal(result.exit, 1);
  assert.match(result.lines[0], /moved during the review; review it again/);
  nothingDone(w);
});

test("a declaration added to the body during the review is not approved unread", () => {
  const w = world({ body: `${REVIEWED_BODY}\nTest-removal: the old case -- replaced` });
  const result = post(approve, w);
  assert.equal(result.exit, 1);
  assert.match(result.lines[0], /change or declarations moved during the review/);
  nothingDone(w);
});

test("a posted verdict whose rerun fails says it was posted", () => {
  const w = world();
  w.lookups.rejudge = () => {
    const error = new Error("Command failed");
    error.stderr = "run 42 cannot be rerun; its workflow file may be broken";
    throw error;
  };
  const result = post(approve, w);
  assert.equal(result.exit, 1);
  assert.equal(w.did.posted.length, 1);
  assert.match(result.lines[0], /^posted approve/);
  assert.match(result.lines[1], /the verdict is posted, but the check was not made to judge it again: run 42 cannot be rerun; its workflow file may be broken; push to the branch/);
});

test("a verdict of the wrong shape is not posted", () => {
  const w = world();
  assert.match(post({ ...approve, findings: [bare(CRASH)] }, w).lines[0], /approve cannot carry a blocking finding/);
  assert.match(post({ ...approve, security: undefined }, w).lines[0], /security answers the review-change-security questions/);
  nothingDone(w);
});

test("a person's own draft review is never touched, and a stopped run's is cleared", () => {
  const theirs = world({ reviews: [by("owner", "Half a thought", { state: "PENDING", url: "https://example.test/draft" })] });
  const refused = post(approve, theirs);
  assert.equal(refused.exit, 1);
  assert.match(refused.lines[0], /unfinished draft review on this pull request \(https:\/\/example\.test\/draft\)/);
  nothingDone(theirs);
  for (const body of [review(), "What happened.\n\n<!-- review-settled -->\n"]) {
    const left = by("owner", body, { state: "PENDING" });
    const stopped = world({ reviews: [left] });
    const result = post(approve, stopped);
    assert.equal(result.exit, 0);
    assert.match(result.lines[0], /deleted the draft review a stopped run had left/);
    assert.deepEqual(stopped.did.deleted, [left.id]);
    assert.equal(stopped.did.posted.length, 1);
  }
});

// ─── Posting a fix-check ────────────────────────────────────────────────

const opened = (over) => by("owner", changesNeeded(), { url: "https://example.test/review", state: "CHANGES_REQUESTED", ...over });

test("a fix-check that answers the open findings of the newest verdict is posted, and reads back current", () => {
  const first = opened();
  const w = world({ reviews: [first], threads: [thread("T1", first, 1), thread("T2", first, 2), thread("T3", first, 3)] });
  const result = post({ ...resolvedFix, answers: [{ finding: 1, resolved: true, note: "The guard covers it." }, ...yes(2)] }, w);
  assert.equal(result.exit, 0, result.lines.join("; "));
  assert.deepEqual(result.lines, ["posted fix-check resolved on stigmer/stigmer#7 at aaaaaaaaaa: https://example.test/new", "reran"]);
  const { body, event, replies, threads } = w.did.posted[0];
  assert.equal(event, "APPROVE");
  assert.deepEqual(replies, [{ thread: "T1", body: "The guard covers it." }, { thread: "T2", body: "Fixed." }]);
  assert.deepEqual(threads, []);
  assert.deepEqual(w.did.resolved, ["T1", "T2"], "the minor finding's thread is not the fix-check's to close");
  assert.equal(parseFixCheck(body).continues, DIGEST);
  assert.equal(reviewState({ reviews: [first, by("owner", body)], digest: REVIEWED, trusted }).state, "current");
});

test("an unresolved finding is answered in its thread, which opens again if its author closed it", () => {
  const first = opened();
  const w = world({ reviews: [first], threads: [thread("T1", first, 1), thread("T2", first, 2, { resolved: true })] });
  const output = { ...resolvedFix, verdict: "unresolved", answers: [...yes(1), no(2, "The debug log still prints it.")], regressions: [bare(REGRESSION)] };
  assert.equal(readReview(PR, w.lookups).open.length, 2, "a thread its author closed changes nothing");
  assert.equal(post(output, w).exit, 0);
  const { body, event, replies, threads } = w.did.posted[0];
  assert.equal(event, "REQUEST_CHANGES");
  assert.deepEqual(replies[1], { thread: "T2", body: "Still open: The debug log still prints it." });
  assert.ok(threads[0].body.endsWith(mark(4)), "a regression's number follows the chain's");
  assert.deepEqual(parseFixCheck(body).findings, [REGRESSION]);
  assert.deepEqual(w.did.resolved, ["T1"]);
  assert.deepEqual(w.did.reopened, ["T2"]);
});

test("a finding with no thread is answered in the review itself", () => {
  const w = world({ reviews: [opened()] });
  assert.equal(post(resolvedFix, w).exit, 0);
  assert.deepEqual(w.did.posted[0].replies, []);
  assert.match(w.did.posted[0].body, /^Thanks for this\.\n\nIt crashes on empty input\. \(\[`a\.ts:3`\]\(.*\)\)\n\nFixed\.\n\nIt logs the token\./);
});

test("a fix-check that skips, invents or continues the wrong link is not posted", () => {
  const cases = [
    [{ ...resolvedFix, answers: yes(1) }, /answer exactly the open blocking findings; unanswered: 2 \(b\.ts:9/],
    [{ ...resolvedFix, answers: yes(1, 2, 3) }, /not open: 3/],
    [{ ...resolvedFix, continues: OTHER_DIGEST }, /continues sha256:c+, but the newest verdict on #7 is .* \(sha256:b+\)/],
    [{ ...resolvedFix, answers: [...yes(1), no(2)] }, /resolved needs every answer resolved/],
    [{ ...resolvedFix, security: "" }, /security answers/],
  ];
  for (const [output, pattern] of cases) {
    const w = world({ reviews: [opened()] });
    const result = post(output, w);
    assert.equal(result.exit, 1, JSON.stringify(output));
    assert.match(result.lines[0], pattern);
    nothingDone(w);
  }
});

test("a fix-check that would not read back as posted is not posted", () => {
  // A finding with no thread is answered in the review's own text, so a note
  // that quotes a record would leave the body with two.
  const w = world({ reviews: [opened()] });
  const note = `Fixed.\n<!-- review-verdict ${JSON.stringify(reviewRecord())} -->`;
  const result = post({ ...resolvedFix, answers: [{ finding: 1, resolved: true, note }, ...yes(2)] }, w);
  assert.equal(result.exit, 1);
  assert.match(result.lines[0], /would not read back as posted: it carries more than one record/);
  nothingDone(w);
});

test("a fix-check needs a review to continue, and is refused when the chain asks for a full review", () => {
  const none = world({ reviews: [by("drive-by", changesNeeded())] });
  assert.match(post(resolvedFix, none).lines[0], /a fix-check continues a review: .*no review by an account with write access.*run the full review/);
  const needsReview = world({ reviews: [opened(), by("owner", fixCheck({ verdict: "needs-review" }))] });
  assert.match(post({ ...resolvedFix, continues: LATER_DIGEST }, needsReview).lines[0], /one new full review/);
  const broken = world({ reviews: [by("owner", review({ head: "short" }))] });
  assert.match(post(resolvedFix, broken).lines[0], /the chain does not read/);
  for (const w of [none, needsReview, broken]) nothingDone(w);
});

test("a fix-check after an approve answers none, and its digest guard is the review's", () => {
  const output = { ...resolvedFix, answers: [] };
  const w = world({ reviews: [by("owner", review())] });
  assert.equal(post(output, w).exit, 0);
  assert.equal(w.did.posted.length, 1);
  const moved = world({ reviews: [by("owner", review())] });
  assert.match(post(output, moved, { reviewedDigest: OTHER_DIGEST }).lines[0], /moved during the fix-check/);
  nothingDone(moved);
});

test("a second full review closes the threads it replaces, and its first finding is never the old one's", () => {
  const first = opened();
  const asked = by("owner", fixCheck({ verdict: "needs-review" }));
  const old = [thread("T1", first, 1), thread("T2", first, 2, { resolved: true }), thread("T3", first, 3)];
  const again = world({ reviews: [first, asked], threads: old });
  assert.equal(post(asksForChanges, again).exit, 0);
  assert.deepEqual(again.did.resolved, ["T1", "T3"]);
  assert.equal(again.did.posted[0].threads.length, 3);
  // Then a fix-check of the second review replies only in the second review's threads.
  const second = opened();
  const w = world({ reviews: [first, asked, second], threads: [...old, thread("N1", second, 1), thread("N2", second, 2)] });
  assert.equal(post(resolvedFix, w).exit, 0);
  assert.deepEqual(w.did.posted[0].replies.map((r) => r.thread), ["N1", "N2"]);
});

test("a step that fails after the posting is said, the others still run, and the verdict counts", () => {
  const first = opened();
  const w = world({ reviews: [first], threads: [thread("T1", first, 1), thread("T2", first, 2)], failing: { resolve: (id) => id === "T1" } });
  const result = post(resolvedFix, w);
  assert.equal(result.exit, 1);
  assert.match(result.lines[0], /^posted fix-check resolved/);
  assert.match(result.lines[1], /could not close https:\/\/example\.test\/T1: GitHub refused T1/);
  assert.match(result.lines[2], /the verdict is posted and counts; run --settle/);
  assert.equal(result.lines[3], "reran");
  assert.deepEqual(w.did.resolved, ["T2"]);
});

test("an approval withdraws the other maintainer's recorded request, never one written by hand", () => {
  const theirs = by("partner", changesNeeded(), { state: "CHANGES_REQUESTED" });
  const w = world({ reviews: [theirs], author: "owner" });
  assert.equal(post(resolvedFix, w).exit, 0);
  assert.deepEqual(w.did.dismissed, [[theirs.id, "Nothing is left to change: https://example.test/new"]]);

  const untouched = [
    // Written by hand, after one this script posted or without one.
    [theirs, by("partner", "Please rename this.", { state: "CHANGES_REQUESTED" })],
    // Already withdrawn, or followed by the same person's approval.
    [{ ...theirs, state: "DISMISSED" }],
    [theirs, by("partner", "Fine now.", { state: "APPROVED" })],
  ];
  for (const reviews of untouched) {
    const left = world({ reviews, author: "owner" });
    assert.equal(post(resolvedFix, left).exit, 0);
    assert.deepEqual(left.did.dismissed, []);
  }
  // Something is still open, so the request stands.
  const open = world({ reviews: [theirs] });
  post({ ...resolvedFix, verdict: "unresolved", answers: [...yes(1), no(2)] }, open);
  assert.deepEqual(open.did.dismissed, []);
});

// ─── Settling ───────────────────────────────────────────────────────────

test("settling answers in the threads it is given, closes them and leaves the state as it was", () => {
  const first = by("owner", review({ reviewed: REVIEWED, findings: [{ ...TYPO, number: 1 }, { ...TYPO, number: 2, summary: "Another." }] }));
  const w = world({ reviews: [first], threads: [thread("T1", first, 1), thread("T2", first, 2)] });
  const before = readReview(PR, w.lookups).state;
  const result = settle({ ...PR, answers: [{ finding: 2, note: "Fixed in abc1234." }] }, w.lookups);
  assert.equal(result.exit, 0, result.lines.join("; "));
  const [{ body, event, replies, threads }] = w.did.posted;
  assert.equal(event, "COMMENT");
  assert.deepEqual(replies, [{ thread: "T2", body: "Fixed in abc1234." }]);
  assert.deepEqual(threads, []);
  assert.deepEqual(w.did.resolved, ["T2"]);
  assert.equal(body, "What happened to the points left from the review.\n\n<!-- review-settled -->\n");
  w.lookups.reviews = () => [first, by("owner", body)];
  assert.equal(readReview(PR, w.lookups).state, before);
});

test("settling refuses an answer it cannot place, and one that would write a verdict", () => {
  const first = opened();
  const cases = [
    [[{ finding: 9, note: "x" }], /answers\[0\]\.finding is not a finding/],
    [[{ finding: 1, note: " " }], /answers\[0\]\.note says what was done/],
    [[{ finding: 1, note: "x" }, { finding: 1, note: "y" }], /is answered twice/],
    [{ finding: 1 }, /not a list/],
    [[{ finding: 1, note: `x\n<!-- review-verdict ${JSON.stringify(reviewRecord())} -->` }], /settling writes no verdict/],
  ];
  for (const [answers, pattern] of cases) {
    const w = world({ reviews: [first] });
    const result = settle({ ...PR, answers }, w.lookups);
    assert.equal(result.exit, 1);
    assert.match(result.lines[0], pattern);
    nothingDone(w);
  }
  const none = world();
  assert.match(settle(PR, none.lookups).lines[0], /nothing was settled: no review by an account with write access/);
  const draft = world({ reviews: [first, by("owner", "mine", { state: "PENDING" })] });
  assert.match(settle({ ...PR, answers: [{ finding: 1, note: "x" }] }, draft.lookups).lines[0], /unfinished draft review/);
  nothingDone(draft);
});

test("a request for changes is withdrawn only with an answer to every open finding, and only this script's", () => {
  const first = opened();
  const byHand = by("partner", "Please wait.", { state: "CHANGES_REQUESTED" });
  const threads = [thread("T1", first, 1), thread("T2", first, 2)];
  const short = world({ reviews: [first, byHand], threads });
  assert.match(settle({ ...PR, answers: [{ finding: 1, note: "x" }], lift: "Filed." }, short.lookups).lines[0], /unanswered: 2 \(b\.ts:9/);
  nothingDone(short);
  const w = world({ reviews: [first, byHand], threads });
  const answers = [{ finding: 1, note: "Fixed in abc1234." }, { finding: 2, note: "Filed as #12." }];
  assert.equal(settle({ ...PR, answers, lift: "The rest is filed as #12." }, w.lookups).exit, 0);
  assert.deepEqual(w.did.dismissed, [[first.id, "The rest is filed as #12."]]);
  assert.deepEqual(w.did.resolved, ["T1", "T2"]);
  const kept = world({ reviews: [first], threads });
  settle({ ...PR, answers }, kept.lookups);
  assert.deepEqual(kept.did.dismissed, [], "without --lift the request stands");
});

test("settling with nothing to say finishes the closing steps of an earlier run", () => {
  const replaced = opened();
  const first = opened();
  const fixed = by("owner", fixCheck({ reviewed: REVIEWED }), { state: "APPROVED" });
  const theirs = by("partner", review({ verdict: "changes-needed", findings: [CRASH] }), { state: "CHANGES_REQUESTED" });
  const w = world({ reviews: [theirs, replaced, first, fixed], threads: [thread("T0", replaced, 3), thread("T1", first, 1), thread("T2", first, 2, { resolved: true }), thread("T3", first, 3), { ...thread("X", first, 1), review: "a person's" }] });
  const result = settle(PR, w.lookups);
  assert.equal(result.exit, 0, result.lines.join("; "));
  assert.deepEqual(w.did.posted, []);
  assert.deepEqual(w.did.resolved, ["T1", "T0"], "the minor finding and a person's own thread stay open");
  assert.deepEqual(w.did.dismissed, [[theirs.id, "Nothing is left to change: https://example.test/r"]]);
});

test("settling again closes what a settling answered last and opens what a fix-check left open, and says nothing twice", () => {
  const first = opened();
  const still = by("owner", fixCheck({ verdict: "unresolved", reviewed: REVIEWED, answers: [no(1), no(2)] }), { state: "CHANGES_REQUESTED" });
  const settled = by("owner", "What happened.\n\n<!-- review-settled -->\n");
  const forged = by("drive-by", "<!-- review-settled -->");
  const w = world({
    reviews: [first, still, settled, forged],
    threads: [thread("T1", first, 1, { resolved: true, last: still.id }), thread("T2", first, 2, { last: settled.id }), thread("T3", first, 3, { last: forged.id })],
  });
  assert.equal(settle(PR, w.lookups).exit, 0);
  assert.deepEqual(w.did.posted, []);
  assert.deepEqual(w.did.resolved, ["T2"], "a settling by an account without write access closes nothing");
  assert.deepEqual(w.did.reopened, ["T1"]);
  // One settled after the fix-check stays closed, and so does one this run answers.
  const closed = world({ reviews: [first, still, settled], threads: [thread("T1", first, 1, { resolved: true, last: settled.id }), thread("T2", first, 2, { resolved: true, last: still.id })] });
  settle({ ...PR, answers: [{ finding: 2, note: "Filed." }] }, closed.lookups);
  assert.deepEqual(closed.did.reopened, []);
  // Nor is a thread that is open already, or one its author closed before any fix-check spoke in it.
  const open = world({ reviews: [first, still], threads: [thread("T1", first, 1, { last: still.id })] });
  settle(PR, open.lookups);
  assert.deepEqual(open.did.reopened, []);
  const early = world({ reviews: [first], threads: [thread("T1", first, 1, { resolved: true, last: first.id })] });
  settle(PR, early.lookups);
  assert.deepEqual(early.did.reopened, []);
});

test("the maintainer whose request was answered can withdraw it too, when the first try failed", () => {
  const theirs = by("partner", changesNeeded(), { state: "CHANGES_REQUESTED" });
  const answered = by("owner", fixCheck({ reviewed: REVIEWED }), { url: "https://example.test/fix" });
  const w = world({ reviews: [theirs, answered], author: "owner", account: "partner" });
  assert.equal(settle(PR, w.lookups).exit, 0);
  assert.deepEqual(w.did.dismissed, [[theirs.id, "Nothing is left to change: https://example.test/fix"]]);
});

// ─── The permission lookup, and the rerun ───────────────────────────────

test("write access is write, maintain or admin; no access is no; any other failure throws", () => {
  const answers = { admin: true, maintain: true, write: true, triage: false, read: false, none: false };
  for (const [permission, expected] of Object.entries(answers)) {
    assert.equal(canWrite("stigmer/stigmer", "x", () => `${permission}\n`), expected, permission);
  }
  const failing = (text) => () => {
    const error = new Error("Command failed");
    error.stderr = text;
    throw error;
  };
  assert.equal(canWrite("stigmer/stigmer", "x", failing("gh: Not Found (HTTP 404)")), false);
  assert.equal(canWrite("stigmer/stigmer", "dependabot[bot]", failing("gh: dependabot[bot] is not a user (HTTP 404)")), false);
  assert.throws(() => canWrite("stigmer/stigmer", "x", failing("gh: Server Error (HTTP 502)")), /cannot read x's permission on stigmer\/stigmer: gh: Server Error \(HTTP 502\)$/);
});

function fakeGh(answers) {
  const calls = [];
  const api = (args) => {
    calls.push(args.slice(0, 2).join(" "));
    const answer = answers[args.slice(0, 2).join(" ")];
    if (answer instanceof Error) throw answer;
    return answer ?? "";
  };
  return { api, calls };
}

test("a posted verdict reruns the head's newest check run once it has finished", () => {
  const done = fakeGh({ "run list": JSON.stringify([{ databaseId: 42, status: "completed", conclusion: "failure" }]) });
  assert.match(rejudge("stigmer/stigmer", HEAD, done.api), /^reran ci\.review\.yaml run 42 for aaaaaaaaaa$/);
  assert.deepEqual(done.calls, ["run list", "run rerun"]);
  const running = fakeGh({ "run list": JSON.stringify([{ databaseId: 43, status: "in_progress", conclusion: "" }]) });
  rejudge("stigmer/stigmer", HEAD, running.api);
  assert.deepEqual(running.calls, ["run list", "run watch", "run rerun"]);
  const failedWatch = fakeGh({ "run list": JSON.stringify([{ databaseId: 44, status: "queued", conclusion: "" }]), "run watch": new Error("run failed") });
  rejudge("stigmer/stigmer", HEAD, failedWatch.api);
  assert.deepEqual(failedWatch.calls, ["run list", "run watch", "run rerun"], "a failed run is still finished, and is rerun");
  // The newest run is rerun even when it passed: a verdict that asks for changes has to turn it red.
  const passed = fakeGh({ "run list": JSON.stringify([{ databaseId: 46, status: "completed", conclusion: "success" }]) });
  assert.match(rejudge("stigmer/stigmer", HEAD, passed.api), /reran ci\.review\.yaml run 46/);
  assert.deepEqual(passed.calls, ["run list", "run rerun"]);
});

/** A `gh` that answers `run list` with the given runs and records every other call whole. */
function ghWithRuns(runs, fail = {}) {
  const calls = [];
  const api = (args) => {
    if (args[1] === "list") return JSON.stringify(runs);
    calls.push(`${args[1]} ${args[2]}`);
    const error = fail[`${args[1]} ${args[2]}`];
    if (error) {
      const thrown = new Error("Command failed");
      thrown.stderr = error;
      throw thrown;
    }
    return "";
  };
  return { api, calls };
}

test("every older run of the head that did not pass is rerun too, and one that passed is left alone (#1666)", () => {
  // stigmer#3995: the review's run is the newest, and three older runs stayed red.
  const head = ghWithRuns([
    { databaseId: 51047416852, status: "completed", conclusion: "failure" },
    { databaseId: 51047416590, status: "completed", conclusion: "failure" },
    { databaseId: 51040000000, status: "completed", conclusion: "success" },
    { databaseId: 51032546830, status: "completed", conclusion: "cancelled" },
    { databaseId: 51032544177, status: "completed", conclusion: "action_required" },
  ]);
  assert.equal(
    rejudge("stigmer/stigmer", HEAD, head.api),
    "reran ci.review.yaml runs 51047416852, 51047416590, 51032546830 and 51032544177 for aaaaaaaaaa",
  );
  assert.deepEqual(head.calls, ["rerun 51047416852", "rerun 51047416590", "rerun 51032546830", "rerun 51032544177"]);

  const two = ghWithRuns([
    { databaseId: 2, status: "completed", conclusion: "success" },
    { databaseId: 1, status: "completed", conclusion: "failure" },
  ]);
  assert.equal(rejudge("stigmer/stigmer", HEAD, two.api), "reran ci.review.yaml runs 2 and 1 for aaaaaaaaaa");
});

test("an older run still going is waited for and rerun: it may have read the reviews before this one", () => {
  const head = ghWithRuns([
    { databaseId: 3, status: "completed", conclusion: "failure" },
    { databaseId: 2, status: "in_progress", conclusion: "" },
    { databaseId: 1, status: "completed", conclusion: "success" },
  ]);
  rejudge("stigmer/stigmer", HEAD, head.api);
  assert.deepEqual(head.calls, ["rerun 3", "watch 2", "rerun 2"]);
});

test("the head's runs are all asked for, not one", () => {
  const asked = [];
  rejudge("stigmer/stigmer", HEAD, (args) => {
    asked.push(args);
    return args[1] === "list" ? "[]" : "";
  });
  const limit = Number(asked[0][asked[0].indexOf("-L") + 1]);
  assert.ok(limit >= 100, `run list reads ${limit} runs`);
  assert.ok(asked[0].at(-1).split(",").includes("conclusion"), "and each run's conclusion");
});

test("a run GitHub refuses to rerun does not stop the others, and is named", () => {
  const head = ghWithRuns(
    [
      { databaseId: 3, status: "completed", conclusion: "failure" },
      { databaseId: 2, status: "completed", conclusion: "failure" },
      { databaseId: 1, status: "completed", conclusion: "failure" },
    ],
    { "rerun 2": "run 2 cannot be rerun; This workflow run cannot be retried" },
  );
  assert.throws(
    () => rejudge("stigmer/stigmer", HEAD, head.api),
    (error) => error.message === "run 2 was not rerun: run 2 cannot be rerun; This workflow run cannot be retried",
  );
  assert.deepEqual(head.calls, ["rerun 3", "rerun 2", "rerun 1"]);

  const only = ghWithRuns([{ databaseId: 9, status: "completed", conclusion: "failure" }], { "rerun 9": "HTTP 403" });
  assert.throws(() => rejudge("stigmer/stigmer", HEAD, only.api), (error) => error.message === "run 9 was not rerun: HTTP 403");
});

test("the run reread is the head's newest of any event, a review's included", () => {
  const asked = [];
  rejudge("stigmer/stigmer", HEAD, (args) => {
    asked.push(args);
    return args[1] === "list" ? JSON.stringify([{ databaseId: 45, status: "completed", conclusion: "failure" }]) : "";
  });
  assert.ok(!asked[0].includes("-e") && !asked[0].includes("--event"), `run list filters no event: ${asked[0].join(" ")}`);
  assert.deepEqual(asked[0].slice(0, 8), ["run", "list", "-R", "stigmer/stigmer", "-w", "ci.review.yaml", "-c", HEAD]);
});

test("a head with no check run, or a repository without the workflow, is said so, not rerun", () => {
  const none = fakeGh({ "run list": "[]" });
  assert.match(rejudge("stigmer/stigmer", HEAD, none.api), /no ci\.review\.yaml run exists for aaaaaaaaaa yet: the run the posted review starts reads this verdict.*conflicts with its base.*merge main into the branch and push/);
  assert.deepEqual(none.calls, ["run list"]);
  const missing = new Error("Command failed");
  missing.stderr = "could not find any workflows named ci.review.yaml";
  const noWorkflow = fakeGh({ "run list": missing });
  assert.match(rejudge("other-org/other-repo", HEAD, noWorkflow.api), /has no ci\.review\.yaml; nothing to rerun/);
  const other = new Error("Command failed");
  other.stderr = "HTTP 502";
  assert.throws(() => rejudge("stigmer/stigmer", HEAD, fakeGh({ "run list": other }).api));
});

test("a remote URL names its repository in every form git writes", () => {
  for (const url of [
    "https://github.com/stigmer/stigmer.git",
    "https://github.com/stigmer/stigmer",
    "https://x-access-token:abc@github.com/stigmer/stigmer.git",
    "git@github.com:stigmer/stigmer.git",
    "ssh://git@github.com/stigmer/stigmer.git",
    "https://github.com/stigmer/stigmer/\n",
  ]) {
    assert.equal(repoFromUrl(url), "stigmer/stigmer", url);
  }
  assert.equal(repoFromUrl("git@github.com:other-org/other-repo.git"), "other-org/other-repo");
  assert.equal(repoFromUrl("not a url"), undefined);
  assert.equal(repoFromUrl(undefined), undefined);
});

test("the diff is computed only in a checkout of the pull request's repository", () => {
  const { root, work } = repositories();
  try {
    git(work, "remote", "set-url", "origin", "git@github.com:stigmer/stigmer.git");
    assert.equal(checkoutFor("stigmer/stigmer", work), git(work, "rev-parse", "--show-toplevel"));
    assert.equal(checkoutFor("Stigmer/Stigmer", work), git(work, "rev-parse", "--show-toplevel"), "GitHub names are case-insensitive");
    assert.throws(() => checkoutFor("other-org/other-repo", work), /is a checkout of stigmer\/stigmer, not other-org\/other-repo; pass --dir/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ─── The change id, through real git ────────────────────────────────────

function git(dir, ...args) {
  return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf8" }).trim();
}

function repositories() {
  const root = mkdtempSync(join(tmpdir(), "review-verdict-test-"));
  const origin = join(root, "origin.git");
  const work = join(root, "work");
  execFileSync("git", ["init", "--quiet", "--bare", "--initial-branch=main", origin]);
  execFileSync("git", ["clone", "--quiet", origin, work], { stdio: "ignore" });
  const lines = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`);
  writeFileSync(join(work, "file.txt"), `${lines.join("\n")}\n`);
  writeFileSync(join(work, "other.txt"), "other\n");
  git(work, "add", ".");
  git(work, "commit", "--quiet", "-m", "base");
  git(work, "push", "--quiet", "origin", "HEAD:main");
  return { root, work, lines };
}

test("the change id survives a merge of the base that leaves the change alone, and moves with the change", () => {
  const { root, work, lines } = repositories();
  try {
    git(work, "switch", "--quiet", "-c", "topic");
    const changed = [...lines];
    changed[30] = "line 31, changed by the pull request";
    writeFileSync(join(work, "file.txt"), `${changed.join("\n")}\n`);
    git(work, "commit", "--quiet", "-am", "the change");
    const first = changeId(work, { head: git(work, "rev-parse", "HEAD"), base: "main" });
    assert.match(first, /^[0-9a-f]{40}$/);

    // main gains an unrelated change far from the hunk, and the branch merges it
    git(work, "switch", "--quiet", "main");
    const mainLines = [...lines];
    mainLines[2] = "line 3, changed on main";
    writeFileSync(join(work, "file.txt"), `${mainLines.join("\n")}\n`);
    writeFileSync(join(work, "other.txt"), "other, changed on main\n");
    git(work, "commit", "--quiet", "-am", "main moves");
    git(work, "push", "--quiet", "origin", "HEAD:main");
    git(work, "switch", "--quiet", "topic");
    git(work, "merge", "--quiet", "--no-edit", "main");
    const merged = changeId(work, { head: git(work, "rev-parse", "HEAD"), base: "main" });
    assert.equal(merged, first, "a merge of main that leaves the change alone keeps the change id");

    // any edit to the change moves it
    changed[2] = mainLines[2];
    changed[30] = "line 31, changed again";
    writeFileSync(join(work, "file.txt"), `${changed.join("\n")}\n`);
    git(work, "commit", "--quiet", "-am", "the change, edited");
    const edited = changeId(work, { head: git(work, "rev-parse", "HEAD"), base: "main" });
    assert.notEqual(edited, first);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a base change beside the change's hunk moves the change id, so the reviewer reads the new context", () => {
  const { root, work, lines } = repositories();
  try {
    git(work, "switch", "--quiet", "-c", "topic");
    const changed = [...lines];
    changed[20] = "line 21, changed by the pull request";
    writeFileSync(join(work, "file.txt"), `${changed.join("\n")}\n`);
    git(work, "commit", "--quiet", "-am", "the change");
    const first = changeId(work, { head: git(work, "rev-parse", "HEAD"), base: "main" });

    // main changes a line two away from the hunk: inside its context
    git(work, "switch", "--quiet", "main");
    const mainLines = [...lines];
    mainLines[18] = "line 19, changed on main";
    writeFileSync(join(work, "file.txt"), `${mainLines.join("\n")}\n`);
    git(work, "commit", "--quiet", "-am", "main moves beside the change");
    git(work, "push", "--quiet", "origin", "HEAD:main");
    git(work, "switch", "--quiet", "topic");
    git(work, "merge", "--quiet", "--no-edit", "main");
    assert.notEqual(changeId(work, { head: git(work, "rev-parse", "HEAD"), base: "main" }), first);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a whitespace-only edit to the change moves the change id", () => {
  const { root, work, lines } = repositories();
  try {
    git(work, "switch", "--quiet", "-c", "topic");
    const changed = [...lines];
    changed[30] = "rm -rf /tmp/y";
    writeFileSync(join(work, "file.txt"), `${changed.join("\n")}\n`);
    git(work, "commit", "--quiet", "-am", "the change");
    const first = changeId(work, { head: git(work, "rev-parse", "HEAD"), base: "main" });
    changed[30] = "rm -rf / tmp/y";
    writeFileSync(join(work, "file.txt"), `${changed.join("\n")}\n`);
    git(work, "commit", "--quiet", "-am", "one space, another meaning");
    assert.notEqual(changeId(work, { head: git(work, "rev-parse", "HEAD"), base: "main" }), first);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a user's diff settings do not move the change id", () => {
  const { root, work, lines } = repositories();
  try {
    git(work, "switch", "--quiet", "-c", "topic");
    const changed = [...lines];
    changed[10] = "line 11, changed";
    changed[25] = "line 26, changed";
    writeFileSync(join(work, "file.txt"), `${changed.join("\n")}\n`);
    git(work, "commit", "--quiet", "-am", "two hunks");
    const head = git(work, "rev-parse", "HEAD");
    const plain = changeId(work, { head, base: "main" });
    for (const [key, value] of [
      ["diff.context", "10"],
      ["diff.interHunkContext", "20"],
      ["diff.indentHeuristic", "false"],
      ["diff.noprefix", "true"],
      ["diff.mnemonicPrefix", "true"],
      ["diff.suppressBlankEmpty", "true"],
      ["diff.algorithm", "histogram"],
      ["diff.renames", "copies"],
      ["diff.x.algorithm", "histogram"],
    ]) {
      git(work, "config", key, value);
      assert.equal(changeId(work, { head, base: "main" }), plain, `${key}=${value}`);
    }
    // Attributes live in files no -c reaches; --text sets them aside.
    for (const attributes of ["*.txt -diff", "*.txt binary", "*.txt diff=x"]) {
      writeFileSync(join(work, ".git", "info", "attributes"), `${attributes}\n`);
      assert.equal(changeId(work, { head, base: "main" }), plain, attributes);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("two changes that differ only in bytes that are not UTF-8 have different change ids", () => {
  const ids = [];
  for (const bytes of [[0x80, 0x81], [0xfe, 0xff]]) {
    const { root, work } = repositories();
    try {
      git(work, "switch", "--quiet", "-c", "topic");
      writeFileSync(join(work, "data.bin"), Buffer.from([0x61, ...bytes, 0x0a]));
      git(work, "add", "data.bin");
      git(work, "commit", "--quiet", "-m", "bytes");
      ids.push(changeId(work, { head: git(work, "rev-parse", "HEAD"), base: "main" }));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
  assert.notEqual(ids[0], ids[1]);
});

test("a branch with no change has the empty change id", () => {
  const { root, work } = repositories();
  try {
    assert.equal(changeId(work, { head: git(work, "rev-parse", "HEAD"), base: "main" }), "empty");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ─── The command ────────────────────────────────────────────────────────

test("the command refuses a malformed invocation with exit 2", () => {
  const cases = [
    [[], /pass --status, --write or --settle/],
    [["--status", "7"], /pass -R/],
    [["--status", "-R", "stigmer/stigmer"], /pull request number/],
    [["--status", "-R", "stigmer/stigmer", "7", "--expect-head", "abc"], /full commit SHA/],
    [["--write", "-R", "stigmer/stigmer", "7"], /--write needs/],
    [["--settle", "-R", "stigmer/stigmer", "7", "--lift", ""], /--lift needs a value/],
    [["--status", "-R", "stigmer/stigmer", "7", "--bogus"], /unknown argument/],
  ];
  for (const [args, pattern] of cases) {
    const result = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });
    assert.equal(result.status, 2, `${args.join(" ")}: ${result.stderr}`);
    assert.match(result.stderr, pattern);
  }
});
