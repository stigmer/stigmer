#!/usr/bin/env node

/**
 * Reads and writes the review verdicts of a pull request.
 *
 * A pull request that is reviewed is read once in full, before it merges, by a
 * reviewer that did not write it: a fresh agent given only the pull request and
 * the brief in `.agents/skills/review-pull-request/SKILL.md`. Every push after
 * that review is read by a fix-check: a fresh agent that reads only what the
 * push changed and answers each open blocking finding. A verdict is either of
 * the two. Each is posted as a GitHub review, by this script and never by hand:
 * words for the person on top, each finding in a thread on the line it is
 * about, and one hidden line that this script reads back:
 *
 *   Thanks for this. Two things need a change before it merges.
 *
 *   <!-- review-verdict {"check":"review","verdict":"changes-needed",...} -->
 *
 * The hidden line is the record. A review's:
 *   check     "review"
 *   verdict   "approve" | "changes-needed"
 *   head      the head commit the reviewer read
 *   reviewed  sha256:<digest>, below
 *   reviewer  the model that read it
 *   security  the answer to the questions in
 *             `.agents/skills/review-change-security/SKILL.md`: `none found`
 *             with the questions read, or the concern
 *   findings  [{ number, path, start_line?, line?, severity, summary, comment }]
 * A fix-check's has `check` "fix", `verdict` "resolved" | "unresolved" |
 * "needs-review", and also:
 *   continues the `reviewed` digest of the verdict it answers
 *   answers   [{ finding: <number>, resolved, note? }], one for every open
 *             blocking finding, none when nothing is open (a push after an
 *             approve)
 *   findings  the push's own blocking regressions
 * `resolved` needs every answer resolved and no regression; `needs-review` says
 * the push added behaviour no finding asked for, and sends the change back to
 * one new full review.
 *
 * Findings are numbered by this script: a review's from 1, a fix-check's
 * regressions from where its chain stopped. A new full review starts again at
 * 1, so a thread is found by the review that opened it and its number, never by
 * the number alone.
 *
 * In the record every `<`, `>`, `-`, `@` and `#` inside a string is written as
 * a `\u` escape, so a finding's text can neither close the hidden line early
 * nor mention anyone. Hidden is not private: the page's source shows the line,
 * so it holds only what the review already says in public.
 *
 * The record decides, never the threads: a pull request's author can resolve a
 * thread unread. And a review, not a section of the pull request's body: anyone
 * who opens a pull request writes its body. A verdict counts only when its
 * author has write access to the repository and it was submitted; a draft is
 * nobody's word yet. A verdict GitHub shows as dismissed still says what was
 * found, so it stays in the chain, but a dismissed `approve` or `resolved`
 * approves nothing. A dismissal starts a run of `Review verdict`
 * (`pull_request_review`), which turns it red; disarm an armed merge when
 * dismissing, so it cannot land before that run finishes.
 *
 * The digest binds the verdict to what the reviewer read, not to a commit:
 *   - the change: `git patch-id --verbatim` of the diff from the merge base
 *     to the head. It ignores line numbers, so merging `main` into a branch
 *     keeps it as long as the change's own hunks and their context are
 *     untouched; it keeps whitespace, since a whitespace edit can change
 *     meaning (`rm -rf /tmp/x` against `rm -rf / tmp/x`, a YAML key's
 *     nesting). Every option and setting that shapes the diff's text is
 *     pinned, so the digest a workstation posts is the one CI computes;
 *   - the declarations the body carries: every kind the test-integrity
 *     tool's own parser reads (`parseDeclarations`, over its `DECLARATION`
 *     grammar; `Test-removal:` and `Coverage-drop:` among them), since the
 *     reviewer judges each one. A kind added there is bound here with no
 *     change to this file.
 * Any edit to the change, or a declaration added, removed or changed in what
 * it names (every field the integrity tool reads from it, for every kind it
 * parses), makes the verdict stale, and the pull request needs a new
 * verdict: a fix-check of the push. The digest is taken before the reading
 * and posted only if it has not moved since, so a declaration added while the
 * reviewer reads is never approved unread.
 *
 * The verdicts by writers form a chain: the newest review, then the
 * fix-checks posted after it, each continuing the one before. Verdicts before
 * that review are history. The open blocking findings are the review's, plus
 * each fix-check's regressions, less those a fix-check answered resolved; each
 * fix-check answers exactly the ones open before it. The state of a pull
 * request is the newest link of its chain:
 *   current         an approve, or a resolved fix-check, and its digest is the digest now
 *   stale           its digest is not the digest now (new code, or a new declaration): a fix-check reads the push
 *   changes-needed  a blocking finding is open on exactly this change
 *   invalid         a link does not parse, or does not continue the chain
 *   missing         no review by a writer, a fix-check asked for a new full review, or the approval was dismissed
 *
 * What GitHub shows beside the reviewer's name follows from who opened the pull
 * request, because GitHub lets nobody approve or request changes on their own:
 *
 *                              someone else's     the posting account's own
 *   approve, resolved          Approved           Commented, "Ready to merge."
 *   changes-needed, unresolved Changes requested  Commented, "Needs changes before it merges."
 *   needs-review               Commented          Commented
 *
 * What the state proves is that an account with write access posted a current
 * verdict. That the reviewer did not write the change rests on the procedure
 * (a fresh reviewer, launched with a fixed prompt, whose output this script
 * posts); nothing can see who wrote the judgment, since every verdict is posted
 * from a maintainer's account.
 *
 * Whether the state must be `current` follows from who opened the pull
 * request. One opened by an account with write access, from a branch of this
 * repository or of a fork whose owner has write access too, merges on its
 * other checks: its author can already merge, so the check would hold back only the
 * maintainers it is meant to protect against outsiders, and the brief says
 * when such a pull request still gets a round. One opened by anyone else, a
 * bot included, or from a fork whose owner has none (a maintainer carrying on
 * an outside branch, which its owner can still push to), needs a current
 * verdict: GitHub lets a maintainer merge any
 * pull request, and this is what stops one merging an outside change that
 * nobody read. `readReview` says so as `required`, beside a state that stays
 * what the verdicts say, and `--status` exits 0 for a current verdict or one
 * not required. A failed permission lookup throws, so it never reads as not
 * required.
 *
 * A verdict says what a reading found. `--settle` says what was done about a
 * finding no later reading will answer: a minor one fixed, one filed as an
 * issue, a round fixed where the brief asks for no second review. It answers in
 * the thread and closes it, and writes no verdict, so the state is the same
 * before and after. With `--lift` it also withdraws this script's own
 * outstanding "Changes requested", which GitHub can otherwise hold a merge on.
 *
 * Callers: the `Review verdict` check (.github/workflows/ci.review.yaml), the
 * review and pull-request skills, and any downstream merge guard that imports
 * `readReview` from byte-identical copies of this file and the
 * `review-posting.mjs` beside it.
 *
 * Usage:
 *   node scripts/review-verdict.mjs --status -R <owner/repo> <n> [--expect-head <sha>] [--dir <checkout>] [--json]
 *   node scripts/review-verdict.mjs --write -R <owner/repo> <n> --verdict-file <json> --reviewed-head <sha> --reviewed-digest <sha256:…> [--words-file <text>] [--dir <checkout>]
 *   node scripts/review-verdict.mjs --settle -R <owner/repo> <n> [--answers-file <json>] [--lift <reason>] [--dir <checkout>]
 *
 * `--dir` is a checkout of the pull request's repository, where the diff is
 * computed; it defaults to the checkout this script lives in when that is the
 * same repository. `--reviewed-head` and `--reviewed-digest` are the `head`
 * and `digest` that `--status --json` printed before the reviewer was
 * launched. `--words-file` holds what the review says on top; it is needed when
 * another person opened the pull request, and on the account's own or a bot's
 * the script writes one line. `--verdict-file` holds the reviewer's JSON output:
 *   { "verdict": "approve" | "changes-needed", "reviewer": "<model>",
 *     "security": "none found (<the questions touched>)" | "<the concern>",
 *     "findings": [{ "path": "...", "start_line": 1, "line": 2, "severity": "blocking" | "minor",
 *                    "summary": "...", "comment": "...", "suggestion": "..." }] }
 * or the fix-check's, which `--write` reads by its `check`:
 *   { "check": "fix", "verdict": "resolved" | "unresolved" | "needs-review",
 *     "reviewer": "<model>", "security": "...", "continues": "sha256:<…>",
 *     "answers": [{ "finding": 2, "resolved": true, "note": "..." }],
 *     "regressions": [{ "path": "...", "line": 1, "summary": "...", "comment": "..." }] }
 * A fix-check is posted only when it continues the newest verdict by a writer
 * and answers exactly the open blocking findings. `--answers-file` holds
 *   [{ "finding": 3, "note": "Fixed in abc1234." }]
 * and `--settle` with neither it nor `--lift` takes again the steps an earlier
 * run failed after it posted: it closes each thread a verdict or a settling
 * answered last, opens again one a fix-check left open, and withdraws the
 * requests the newest verdict leaves nothing of.
 *
 * Exit: 0 current or not required (for --status) or done (for --write and
 * --settle); 1 a required verdict not current, the input was refused, or a
 * step after the posting failed (the lines say which); 2 the script could not
 * judge (a usage, git or gh error).
 */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { deleteDraft, dismissReview, errorText, gh, placeFor, postReview, readFiles, readReviews, readThreads, reopenThread, resolveThread, run, viewer } from "./review-posting.mjs";
import { parseDeclarations } from "./test-integrity.mjs";

export const VERDICTS = Object.freeze(["approve", "changes-needed"]);
export const FIX_VERDICTS = Object.freeze(["resolved", "unresolved", "needs-review"]);
export const SEVERITIES = Object.freeze(["blocking", "minor"]);
export const WRITE_PERMISSIONS = Object.freeze(["admin", "maintain", "write"]);
export const CHECK_WORKFLOW = "ci.review.yaml";

const SHA = /^[0-9a-f]{40}$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const RECORD = /^<!-- review-verdict (.+) -->$/;
const SETTLED = "<!-- review-settled -->";
const FINDING_MARK = /^<!-- finding (\d+) -->$/;
const SCRIPT = fileURLToPath(import.meta.url);

// ─── The record ─────────────────────────────────────────────────────────

const isText = (value) => typeof value === "string" && value.trim() !== "";
const isCount = (value) => Number.isInteger(value) && value > 0;
const listOf = (value) => (Array.isArray(value) ? value : []);

/**
 * The hidden line for a record. Escaping these characters leaves the JSON's
 * meaning alone, since none of them occurs outside a string. The last two are
 * line breaks JSON leaves as they are, and the record is one line.
 */
function recordLine(record) {
  const json = JSON.stringify(record).replace(/[<>\-@#\u2028\u2029]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);
  return `<!-- review-verdict ${json} -->`;
}

/** The record a review's body carries, with what is wrong with it; undefined for a body that carries none. */
function readRecord(body) {
  const lines = (body ?? "").split("\n").map((line) => RECORD.exec(line.trim())?.[1]).filter(Boolean);
  if (lines.length === 0) return undefined;
  if (lines.length > 1) return { record: {}, problems: ["it carries more than one record"] };
  try {
    const record = JSON.parse(lines[0]);
    if (record && typeof record === "object" && !Array.isArray(record)) return { record, problems: [] };
  } catch {
    // Said below: a record that is not JSON is malformed, never absent.
  }
  return { record: {}, problems: ["its record is not a JSON object"] };
}

/** The problems of one finding, a reader's or a record's, named `name`. */
function findingProblems(f, name) {
  const problems = [];
  if (!isText(f?.path)) problems.push(`${name}.path is missing`);
  if (f?.line !== undefined && !isCount(f.line)) problems.push(`${name}.line is not a line number`);
  if (f?.start_line !== undefined && !(isCount(f.start_line) && isCount(f.line) && f.start_line <= f.line)) problems.push(`${name}.start_line is not a line number at or before its line`);
  if (!SEVERITIES.includes(f?.severity)) problems.push(`${name}.severity must be one of ${SEVERITIES.join(", ")}`);
  if (!isText(f?.summary)) problems.push(`${name}.summary is missing`);
  if (!isText(f?.comment)) problems.push(`${name}.comment is missing: what fails, and how it should be`);
  return problems;
}

/** The problems of the fields every record carries. */
function commonProblems(record, verdicts) {
  const problems = [];
  if (!verdicts.includes(record.verdict)) problems.push(`verdict must be one of ${verdicts.join(", ")}`);
  if (!SHA.test(record.head ?? "")) problems.push("head must be a full commit SHA");
  if (!DIGEST.test(record.reviewed ?? "")) problems.push("reviewed must be sha256:<64 hex>");
  if (!isText(record.reviewer)) problems.push("reviewer is missing");
  if (!isText(record.security)) problems.push("security is missing");
  if (!Array.isArray(record.findings)) problems.push("findings is not a list");
  for (const [i, f] of listOf(record.findings).entries()) {
    problems.push(...findingProblems(f, `findings[${i}]`));
    if (!isCount(f?.number)) problems.push(`findings[${i}].number is missing`);
  }
  return problems;
}

/**
 * Reads a review's body as a full review's verdict. Returns undefined for a
 * body that carries no record or a fix-check's, else the record's fields and
 * every problem found; one with problems is invalid, never current.
 */
export function parseReview(body) {
  const read = readRecord(body);
  if (!read || read.record.check === "fix") return undefined;
  const { verdict, head, reviewed, reviewer, security, findings } = read.record;
  const problems = [...read.problems];
  if (problems.length === 0) {
    if (read.record.check !== "review") problems.push("check must be review or fix");
    problems.push(...commonProblems(read.record, VERDICTS));
  }
  return { verdict, head, reviewed, reviewer, security, findings: listOf(findings), problems };
}

/** The problems of a fix-check's verdict against its answers and regressions. */
function fixVerdictProblems(verdict, answers, regressions) {
  const open = answers.some((answer) => answer?.resolved !== true) || regressions > 0;
  if (verdict === "resolved" && open) return ["resolved needs every answer resolved and no regression"];
  if (verdict === "unresolved" && !open) return ["unresolved needs an unresolved answer or a regression"];
  return [];
}

/** The problems of a fix-check's answers, a reader's or a record's. */
function answerProblems(answers) {
  if (!Array.isArray(answers)) return ["answers is a list (empty when no blocking finding is open)"];
  const problems = [];
  for (const [i, a] of answers.entries()) {
    if (!isCount(a?.finding)) problems.push(`answers[${i}].finding is the number of an open finding`);
    if (typeof a?.resolved !== "boolean") problems.push(`answers[${i}].resolved is true or false`);
    if (a?.note !== undefined && typeof a.note !== "string") problems.push(`answers[${i}].note is text`);
    if (a?.resolved === false && !isText(a.note)) problems.push(`answers[${i}].note says what remains, when it is not resolved`);
  }
  return problems;
}

/**
 * Reads a review's body as a fix-check. Returns undefined for a body that
 * carries no fix-check's record, else the record's fields, its regressions as
 * `findings`, and every problem found.
 */
export function parseFixCheck(body) {
  const read = readRecord(body);
  if (read?.record.check !== "fix") return undefined;
  const { verdict, head, reviewed, continues, reviewer, security, answers, findings } = read.record;
  const problems = commonProblems(read.record, FIX_VERDICTS);
  if (!DIGEST.test(continues ?? "")) problems.push("continues must be sha256:<64 hex>, the reviewed digest of the verdict it answers");
  problems.push(...answerProblems(answers));
  for (const [i, f] of listOf(findings).entries()) if (f?.severity !== "blocking") problems.push(`findings[${i}] is a regression, and a regression is blocking`);
  problems.push(...fixVerdictProblems(verdict, listOf(answers), listOf(findings).length));
  return { verdict, head, reviewed, continues, reviewer, security, answers: listOf(answers), findings: listOf(findings), problems };
}

/** The findings as the record keeps them, numbered from `first`. The suggested edit stays in its thread. */
export function numbered(findings, first = 1) {
  return findings.map(({ path, start_line, line, severity, summary, comment }, i) => ({ number: first + i, path, start_line, line, severity, summary, comment }));
}

/** The body of a full review: what it says to a person, then the record. `findings` are numbered. */
export function renderReview({ says, verdict, head, reviewed, reviewer, security, findings }) {
  return `${says}\n\n${recordLine({ check: "review", verdict, head, reviewed, reviewer, security, findings })}\n`;
}

/** The body of a fix-check: what it says to a person, then the record. `regressions` are numbered. */
export function renderFixCheck({ says, verdict, head, reviewed, continues, reviewer, security, answers, regressions }) {
  return `${says}\n\n${recordLine({ check: "fix", verdict, head, reviewed, continues, reviewer, security, answers, findings: regressions })}\n`;
}

/** The declarations as one canonical text, so a reworded or added one moves the digest. */
export function declarationText(body) {
  // Every kind the integrity tool parses, with every field it reads, so a kind
  // it gains later is bound here without a change to this file.
  const parsed = parseDeclarations(body ?? "");
  return Object.keys(parsed)
    .sort()
    .flatMap((kind) => parsed[kind].map((declaration) => `${kind} ${JSON.stringify(declaration)}`))
    .join("\n");
}

/** What a verdict is bound to: the change's patch id and the body's declarations. */
export function changeDigest({ changeId, declarations }) {
  if (!changeId) throw new Error("no change id to bind the verdict to");
  const hash = createHash("sha256");
  hash.update(`change ${changeId}\n`);
  hash.update(`declarations\n${declarations ?? ""}\n`);
  return `sha256:${hash.digest("hex")}`;
}

const place = (f) => `${f.path}${f.line ? `:${f.line}` : ""}`;
const named = (f) => `${f.number} (${place(f)} ${f.summary})`;

/** Why a fix-check's answers are not exactly the open findings, or undefined when they are. */
function answersMismatch(open, answers) {
  const left = [...open];
  const extra = [];
  for (const { finding } of answers) {
    const at = left.findIndex((f) => f.number === finding);
    if (at < 0) extra.push(finding);
    else left.splice(at, 1);
  }
  if (left.length === 0 && extra.length === 0) return undefined;
  const parts = [];
  if (left.length > 0) parts.push(`unanswered: ${left.map(named).join(" | ")}`);
  if (extra.length > 0) parts.push(`not open: ${extra.join(", ")}`);
  return `a fix-check must answer exactly the open blocking findings; ${parts.join("; ")}`;
}

/** The verdicts among a pull request's reviews, by accounts `trusted` says may write one, and how many others were ignored. */
function verdictLinks(reviews, trusted) {
  const links = [];
  let ignored = 0;
  for (const { id, author, body, url, state } of reviews) {
    if (state === "PENDING") continue;
    const review = parseReview(body);
    const verdict = review ?? parseFixCheck(body);
    if (!verdict) continue;
    if (!trusted(author)) {
      ignored++;
      continue;
    }
    links.push({ ...verdict, kind: review ? "review" : "fix-check", id, author, url, dismissed: state === "DISMISSED" });
  }
  return { links, ignored };
}

/**
 * The state of a pull request from its reviews, oldest first, each
 * `{ id, author, body, url, state }`. `trusted(login)` says whether an author
 * may write a verdict that counts. The newest link of the chain by trusted
 * authors decides (the header has the chain). The result carries that link as
 * `review` (its `kind` is `review` or `fix-check`) and, when the chain reads,
 * every finding of the chain as `findings` (each with the `review` that opened
 * it), the blocking ones open after it as `open`, and the ids of the verdicts a
 * newer full review replaced as `replaced`.
 */
export function reviewState({ reviews, digest, trusted }) {
  const { links, ignored } = verdictLinks(reviews, trusted);
  const aside = ignored > 0 ? ` (${ignored} verdict(s) by accounts without write access ignored)` : "";
  const start = links.findLastIndex((link) => link.kind === "review");
  if (start < 0) return { state: "missing", reason: `no review by an account with write access${aside}` };
  const replaced = links.slice(0, start).map((link) => link.id);
  const chain = links.slice(start);
  const newest = chain.at(-1);
  const at = newest.url ? ` (${newest.url})` : "";
  const findings = [];
  let open = [];
  for (const [i, link] of chain.entries()) {
    const where = link.url ? ` (${link.url})` : "";
    if (link.problems.length > 0) {
      const which = link === newest ? `the newest ${link.kind}` : `a ${link.kind} in the chain`;
      return { state: "invalid", reason: `${which} does not parse: ${link.problems.join("; ")}${where}`, review: newest };
    }
    // `--write` refuses each contradiction below; the reader refuses it too,
    // so a verdict written by hand cannot pass where the script would not.
    if (link.findings.some((f, at) => f.number !== findings.length + at + 1)) {
      return { state: "invalid", reason: `its findings are not numbered from ${findings.length + 1}${where}`, review: newest };
    }
    const added = link.findings.map((f) => ({ ...f, review: link.id }));
    if (link.kind === "review") {
      findings.push(...added);
      open = added.filter((f) => f.severity === "blocking");
      if (link.verdict === "changes-needed" && open.length === 0) return { state: "invalid", reason: `a changes-needed names no blocking finding${where}`, review: newest };
      if (link.verdict === "approve" && open.length > 0) return { state: "invalid", reason: `an approve carries a blocking finding${where}`, review: newest };
      continue;
    }
    if (chain[i - 1].kind === "fix-check" && chain[i - 1].verdict === "needs-review") {
      return { state: "invalid", reason: `a fix-check follows a needs-review, which asked for a full review, not another fix-check${where}`, review: newest };
    }
    if (link.continues !== chain[i - 1].reviewed) {
      return { state: "invalid", reason: `a fix-check continues ${link.continues}, not the verdict before it (${chain[i - 1].reviewed})${where}`, review: newest };
    }
    const mismatch = answersMismatch(open, link.answers);
    if (mismatch) return { state: "invalid", reason: `${mismatch}${where}`, review: newest };
    findings.push(...added);
    open = [...open.filter((f) => link.answers.some((a) => a.finding === f.number && !a.resolved)), ...added];
  }
  const read = { review: newest, open, findings, replaced };
  // Whatever was pushed since, new behaviour asks for a full read, never a fix-check.
  if (newest.kind === "fix-check" && newest.verdict === "needs-review") {
    return { state: "missing", reason: `the newest fix-check found new behaviour no finding asked for; the change needs one new full review${at}`, ...read };
  }
  if (newest.dismissed && open.length === 0) {
    return { state: "missing", reason: `the newest ${newest.kind} (${newest.verdict}) was dismissed; the change needs one new full review${at}`, ...read };
  }
  if (newest.reviewed !== digest) {
    return {
      state: "stale",
      reason: `the newest ${newest.kind} (${newest.verdict}, head ${newest.head.slice(0, 10)}) read a different change or different declarations; a fix-check reads the push${at}`,
      ...read,
    };
  }
  if (open.length > 0) {
    const who = newest.kind === "review" ? "the reviewer asked for changes to this change" : `the fix-check found ${open.length} blocking finding(s) still open`;
    return { state: "changes-needed", reason: `${who}${at}`, ...read };
  }
  const by = newest.kind === "review" ? `approved by ${newest.reviewer}` : `every finding resolved, by a fix-check (${newest.reviewer})`;
  return { state: "current", reason: `${by}${at}`, ...read };
}

// ─── A reader's output ──────────────────────────────────────────────────

const SECURITY_PROBLEM = "security answers the review-change-security questions: `none found` with the questions read, or the concern";

/** The problems of the fields a reviewer's and a fix-check's output share. */
function outputProblems(output, verdicts) {
  const problems = [];
  if (!verdicts.includes(output.verdict)) problems.push(`verdict must be one of ${verdicts.join(", ")}`);
  if (!isText(output.reviewer)) problems.push("reviewer names the model that reviewed");
  if (!isText(output.security)) problems.push(SECURITY_PROBLEM);
  return problems;
}

/** The problems of an edit a finding suggests. */
function suggestionProblems(f, name) {
  if (f?.suggestion === undefined) return [];
  if (typeof f.suggestion !== "string") return [`${name}.suggestion is text: the lines that replace start_line to line`];
  return isCount(f.line) ? [] : [`${name}.suggestion needs the line it replaces`];
}

/** Checks a reviewer's or a fix-check's JSON output; returns the problems, empty when it can be posted. */
export function verdictProblems(output) {
  if (!output || typeof output !== "object") return ["the verdict is not a JSON object"];
  if (output.check === "fix") return fixCheckProblems(output);
  if (output.check !== undefined) return ['check is "fix" for a fix-check, or absent for a review'];
  const problems = outputProblems(output, VERDICTS);
  if (!Array.isArray(output.findings)) problems.push("findings is a list (empty when there are none)");
  for (const [i, f] of listOf(output.findings).entries()) problems.push(...findingProblems(f, `findings[${i}]`), ...suggestionProblems(f, `findings[${i}]`));
  const blocking = listOf(output.findings).some((f) => f?.severity === "blocking");
  if (output.verdict === "approve" && blocking) problems.push("an approve cannot carry a blocking finding");
  if (output.verdict === "changes-needed" && !blocking) problems.push("a changes-needed names at least one blocking finding, the change to make");
  return problems;
}

/** Checks a fix-check's JSON output; returns the problems, empty when it can be posted. */
export function fixCheckProblems(output) {
  if (!output || typeof output !== "object") return ["the fix-check is not a JSON object"];
  const problems = outputProblems(output, FIX_VERDICTS);
  if (!DIGEST.test(output.continues ?? "")) problems.push("continues is the reviewed digest (sha256:<64 hex>) of the verdict the fix-check answers");
  problems.push(...answerProblems(output.answers));
  if (!Array.isArray(output.regressions)) problems.push("regressions is a list (empty when there are none)");
  for (const [i, r] of listOf(output.regressions).entries()) {
    if (r?.severity !== undefined && r.severity !== "blocking") problems.push(`regressions[${i}] is blocking; a fix-check reports no minor findings`);
    problems.push(...findingProblems({ ...r, severity: "blocking" }, `regressions[${i}]`), ...suggestionProblems(r, `regressions[${i}]`));
  }
  problems.push(...fixVerdictProblems(output.verdict, listOf(output.answers), listOf(output.regressions).length));
  return problems;
}

// ─── The lookups ────────────────────────────────────────────────────────

/** `owner/repo` of a remote URL (https, ssh or scp form), or undefined. */
export function repoFromUrl(url) {
  const match = /[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec((url ?? "").trim());
  return match ? `${match[1]}/${match[2]}` : undefined;
}

/** `owner/repo` of a checkout's origin, or undefined. */
export function originRepo(dir) {
  try {
    return repoFromUrl(run("git", ["remote", "get-url", "origin"], { cwd: dir }));
  } catch {
    return undefined;
  }
}

/** The checkout to compute the diff in: `--dir`, else this script's own when it is the same repository. */
export function checkoutFor(repo, dir) {
  const candidate = resolve(dir ?? dirname(SCRIPT));
  const origin = originRepo(candidate);
  if (origin?.toLowerCase() !== repo.toLowerCase()) {
    throw new Error(`${candidate} is a checkout of ${origin ?? "no repository"}, not ${repo}; pass --dir <a checkout of ${repo}>`);
  }
  return run("git", ["rev-parse", "--show-toplevel"], { cwd: candidate }).trim();
}

export function pullRequest(repo, number) {
  return JSON.parse(gh(["pr", "view", String(number), "-R", repo, "--json", "id,number,author,headRefOid,headRepositoryOwner,isCrossRepository,baseRefName,body,state"]));
}

/**
 * Settings that shape `git diff` output, each pinned on the command line, where
 * `-c` outranks every configuration file, including the repository's own.
 */
export const PINNED_DIFF_SETTINGS = Object.freeze([
  "core.quotePath=false",
  "diff.context=3",
  "diff.interHunkContext=0",
  "diff.indentHeuristic=true",
  "diff.suppressBlankEmpty=false",
  "diff.noprefix=false",
  "diff.mnemonicPrefix=false",
  "diff.relative=false",
  "diff.renames=false",
  "diff.algorithm=myers",
  "diff.submodule=short",
]);

/**
 * The flags that fix the diff's text whatever the settings say; the settings
 * above back them up. `--text` also sets aside git attributes (`-diff`,
 * `binary`), which live in files no `-c` reaches: `.git/info/attributes`,
 * `core.attributesFile` and a `.gitattributes`. A diff driver's own algorithm
 * yields to `--diff-algorithm`, and a hunk header's function context is not
 * part of a patch id.
 */
export const PINNED_DIFF_FLAGS = Object.freeze([
  "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--no-relative", "--binary", "--text",
  "--diff-algorithm=myers", "--unified=3", "--inter-hunk-context=0", "--indent-heuristic",
  "--submodule=short", "--src-prefix=a/", "--dst-prefix=b/",
]);

/**
 * The change's patch id: the diff from the merge base to the head, with every
 * option that changes its text pinned (above), hashed with whitespace kept.
 * Fetches the head by SHA and the base branch first.
 */
export function changeId(dir, { head, base }) {
  const pinned = PINNED_DIFF_SETTINGS.flatMap((setting) => ["-c", setting]);
  const git = (args, input) => run("git", [...pinned, ...args], { cwd: dir, input });
  // The diff is bytes, not text: decoding it would turn every invalid UTF-8
  // sequence into U+FFFD, and two different binary or Latin-1 changes would
  // share a patch id. It goes to patch-id exactly as git wrote it.
  const gitBytes = (args, input) => execFileSync("git", [...pinned, ...args], { cwd: dir, input, maxBuffer: 256 * 1024 * 1024, stdio: ["pipe", "pipe", "pipe"] });
  try {
    git(["cat-file", "-e", `${head}^{commit}`]);
  } catch {
    git(["fetch", "--quiet", "--no-tags", "origin", head]);
  }
  git(["fetch", "--quiet", "--no-tags", "origin", `+refs/heads/${base}:refs/remotes/origin/${base}`]);
  const mergeBase = git(["merge-base", `refs/remotes/origin/${base}`, head]).trim();
  const diff = gitBytes(["diff", ...PINNED_DIFF_FLAGS, mergeBase, head]);
  if (diff.length === 0) return "empty";
  return gitBytes(["patch-id", "--verbatim"], diff).toString("latin1").trim().split(/\s+/)[0];
}

/** Whether an account may write a review that counts: write access or more. A lookup that fails for any other reason than "no access" throws. */
export function canWrite(repo, login, api = gh) {
  try {
    const permission = api(["api", `repos/${repo}/collaborators/${encodeURIComponent(login)}/permission`, "--jq", ".permission"]).trim();
    return WRITE_PERMISSIONS.includes(permission);
  } catch (error) {
    const text = errorText(error);
    if (/HTTP 404|Not Found|is not a user/i.test(text)) return false;
    throw new Error(`cannot read ${login}'s permission on ${repo}: ${text}`);
  }
}

/** What a verdict on the pull request as it is now would be bound to. */
function digestOf(pr, { repo, dir }, look) {
  const checkout = look.checkoutFor(repo, dir);
  return changeDigest({ changeId: look.changeId(checkout, { head: pr.headRefOid, base: pr.baseRefName }), declarations: declarationText(pr.body) });
}

/** Whether an account may write a verdict that counts, asking GitHub once for each. */
function trustIn(repo, look) {
  const known = new Map();
  return (login) => {
    if (!known.has(login)) known.set(login, look.canWrite(repo, login));
    return known.get(login);
  };
}

/**
 * Everything a caller needs to judge a pull request's review, from GitHub and
 * the checkout. `lookups` replaces the real ones in tests.
 */
export function readReview({ repo, number, dir, expectHead }, lookups = {}) {
  const look = { pullRequest, changeId, reviews: readReviews, canWrite, checkoutFor, ...lookups };
  const pr = look.pullRequest(repo, number);
  if (expectHead && pr.headRefOid !== expectHead) {
    throw new Error(`#${number}'s head is ${pr.headRefOid}, not ${expectHead}: it moved during this read, and a newer run judges it`);
  }
  const digest = digestOf(pr, { repo, dir }, look);
  const reviews = look.reviews(repo, number);
  const trusted = trustIn(repo, look);
  const state = reviewState({ reviews, digest, trusted });
  const author = pr.author?.login;
  return { ...state, required: reviewRequired(pr, trusted), author, head: pr.headRefOid, digest, number: pr.number };
}

/**
 * Whether a pull request needs a current verdict to merge: yes, unless a
 * person with write access opened it and, when its head is in a fork, the
 * fork's owner has write access too, since whoever owns the head can push to
 * it after the pull request is opened (the header says why).
 */
function reviewRequired(pr, trusted) {
  const { author } = pr;
  if (!author?.login || author.is_bot || !trusted(author.login)) return true;
  if (!pr.isCrossRepository) return false;
  const owner = pr.headRepositoryOwner?.login;
  return !owner || !trusted(owner);
}

/** What `--status` prints: the state, and why it does not hold the merge when no verdict is required. */
export function statusLine({ repo, number }, result) {
  const line = `review-verdict: ${repo}#${number} at ${result.head.slice(0, 10)}: ${result.state}: ${result.reason}`;
  if (result.required || result.state === "current") return line;
  return `${line}; no review is required to merge: ${result.author} has write access`;
}

/** `--status`'s exit: 0 when the merge may go ahead on this check, 1 when it waits for a verdict. */
export function statusExit(result) {
  return result.state === "current" || result.required === false ? 0 : 1;
}

// ─── The check ──────────────────────────────────────────────────────────

/**
 * Makes the `Review verdict` check judge again after a verdict is posted. The
 * posted review starts a run itself (`pull_request_review`); the newest run for
 * the head is also rerun once it has finished, so the verdict is read even when
 * GitHub is slow to start that run, or in a repository whose workflow does not
 * run on reviews.
 *
 * A head can have more runs than that one: a push and a body edit each start
 * one, and so does every review. Each reports its own `Review verdict` check,
 * and GitHub holds the merge while any of them is not green, whatever the
 * newest says (#1666). So every older run that did not pass is rerun as well:
 * one that failed on the verdict before this one, one that was cancelled, and
 * one GitHub held for approval. An older run that passed is left alone: when
 * this verdict asks for changes, the newest run alone turns the check red. An
 * older run still going may have read the reviews before this one was posted,
 * so it is waited for and rerun like the newest.
 *
 * One run that cannot be rerun (GitHub refuses a run more than 30 days old)
 * does not stop the others; the error names it alone once they are done. A
 * repository without the workflow has nothing to rerun (whatever guards its
 * merges reads the verdict at merge time).
 */
export function rejudge(repo, head, api = gh) {
  let runs;
  try {
    runs = JSON.parse(api(["run", "list", "-R", repo, "-w", CHECK_WORKFLOW, "-c", head, "-L", String(RUNS_PER_HEAD), "--json", "databaseId,status,conclusion"]));
  } catch (error) {
    const text = errorText(error);
    if (/could not find any workflows|workflow .* not found|HTTP 404/i.test(text)) return `${repo} has no ${CHECK_WORKFLOW}; nothing to rerun`;
    throw error;
  }
  if (runs.length === 0) {
    return `no ${CHECK_WORKFLOW} run exists for ${head.slice(0, 10)} yet: the run the posted review starts reads this verdict. If none appears, the pull request conflicts with its base (GitHub runs no workflow then): merge main into the branch and push, or comment \`@dependabot rebase\`, and the new run reads it`;
  }
  // `gh run list` answers newest first.
  const stale = runs.filter((run, index) => index === 0 || run.status !== "completed" || run.conclusion !== "success");
  const reran = [];
  const refused = [];
  for (const run of stale) {
    const id = String(run.databaseId);
    if (run.status !== "completed") {
      try {
        api(["run", "watch", id, "-R", repo, "--interval", "5"]);
      } catch {
        // A failed run is still a finished run, and rerunning it is the point.
      }
    }
    try {
      api(["run", "rerun", id, "-R", repo]);
      reran.push(id);
    } catch (error) {
      refused.push(`run ${id} was not rerun: ${errorText(error)}`);
    }
  }
  if (refused.length > 0) throw new Error(refused.join("; "));
  return `reran ${CHECK_WORKFLOW} ${reran.length === 1 ? "run" : "runs"} ${listed(reran)} for ${head.slice(0, 10)}`;
}

/** How many runs of the check are read for one head: far more than a head gathers. */
const RUNS_PER_HEAD = 100;

/** "1", "1 and 2", "1, 2 and 3". */
function listed(items) {
  return items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

// ─── What a person reads ────────────────────────────────────────────────

const LABEL = Object.freeze({ blocking: "Needs a change", minor: "Minor, your call" });

/** The one line a review opens with when its author writes no words: the verdict, said plainly. */
const LEAD = Object.freeze({
  approve: "Ready to merge.",
  resolved: "Ready to merge.",
  "changes-needed": "Needs changes before it merges.",
  unresolved: "Needs changes before it merges.",
  "needs-review": "This push adds something no finding asked for, so the whole change gets one more full review.",
});

/** What GitHub shows beside the reviewer's name on someone else's pull request. */
const EVENT = Object.freeze({
  approve: "APPROVE",
  resolved: "APPROVE",
  "changes-needed": "REQUEST_CHANGES",
  unresolved: "REQUEST_CHANGES",
  "needs-review": "COMMENT",
});

/** The review's event: the verdict's, except on the posting account's own pull request, where GitHub takes only a comment. */
export function eventFor(verdict, own) {
  return own ? "COMMENT" : EVENT[verdict];
}

/** A link to a finding's line at the commit that was read. */
function lineLink({ repo, head }, f) {
  const file = f.path.split("/").map(encodeURIComponent).join("/");
  return `[\`${place(f)}\`](https://github.com/${repo}/blob/${head}/${file}${f.line ? `#L${f.line}` : ""})`;
}

/** A suggested edit as GitHub reads one, in a fence longer than any inside it. */
function suggestionBlock(text) {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((ticks) => ticks[0].length));
  const fence = "`".repeat(longest + 1);
  const lines = text.replace(/\n$/, "");
  return `${fence}suggestion\n${lines === "" ? "" : `${lines}\n`}${fence}`;
}

/** A finding as its thread says it. A thread on the file names the line it is about, since GitHub could not show it there. */
function threadText(at, f, { on }, suggestion) {
  const parts = [`**${LABEL[f.severity]}:** ${f.summary}`];
  if (on === "file" && f.line) parts.push(`This is about ${lineLink(at, f)}.`);
  parts.push(f.comment);
  if (suggestion !== undefined) parts.push(suggestionBlock(suggestion));
  parts.push(`<!-- finding ${f.number} -->`);
  return parts.join("\n\n");
}

/** A finding in the review's own text, for a file the pull request does not change. */
const findingText = (at, f) => `**${LABEL[f.severity]}:** ${f.summary} (${lineLink(at, f)})\n\n${f.comment}`;

const answerText = ({ resolved, note }) => (resolved ? note?.trim() || "Fixed." : `Still open: ${note.trim()}`);

/** The thread a finding was posted in: opened by the finding's own review, and carrying its number. */
function threadOf(threads, finding) {
  const number = (body) => Number(body.split("\n").map((line) => FINDING_MARK.exec(line.trim())?.[1]).filter(Boolean).at(-1));
  return threads.find((thread) => thread.review === finding.review && number(thread.body) === finding.number);
}

/** Splits answers (`{ finding, text }`) into replies in their threads and, for a finding that has no thread, text for the review itself. */
function answersIn(at, threads, answers) {
  const replies = [];
  const texts = [];
  for (const { finding, text } of answers) {
    const thread = threadOf(threads, finding);
    if (thread) replies.push({ thread: thread.id, body: text });
    else texts.push(`${finding.summary} (${lineLink(at, finding)})\n\n${text}`);
  }
  return { replies, texts };
}

// ─── Posting ────────────────────────────────────────────────────────────

const LOOKUPS = { pullRequest, changeId, checkoutFor, canWrite, viewer, reviews: readReviews, files: readFiles, threads: readThreads, post: postReview, resolve: resolveThread, reopen: reopenThread, dismiss: dismissReview, deleteDraft, rejudge };

/**
 * Deals with a draft review the account already has on the pull request, since
 * GitHub allows one at a time. One this script opened was left by a run that
 * was stopped, and is deleted. Any other is the person's own unfinished
 * writing, and is never touched.
 */
function clearDraft(reviews, look) {
  const draft = reviews.find((review) => review.state === "PENDING");
  if (!draft) return {};
  if (!readRecord(draft.body) && !draft.body.includes(SETTLED)) {
    return { refusal: `you have an unfinished draft review on this pull request (${draft.url}); submit or discard it, then run this again` };
  }
  look.deleteDraft(draft.id);
  return { line: "deleted the draft review a stopped run had left" };
}

/**
 * The outstanding "Changes requested" this script posted, one per account: its
 * newest review that approves or asks for changes, when that asks for changes
 * and carries a record. One a person wrote by hand carries none and is theirs.
 */
function outstandingRequests(reviews, trusted) {
  const newest = new Map();
  for (const review of reviews) if (["APPROVED", "CHANGES_REQUESTED", "DISMISSED"].includes(review.state)) newest.set(review.author, review);
  return [...newest.values()].filter((review) => review.state === "CHANGES_REQUESTED" && readRecord(review.body) && trusted(review.author));
}

/** Runs each step (`{ what, act }`) whatever the one before it did, and returns a line for each that failed. */
function attempt(steps) {
  const failed = [];
  for (const { what, act } of steps) {
    try {
      act();
    } catch (error) {
      failed.push(`could not ${what}: ${errorText(error)}`);
    }
  }
  return failed;
}

const closing = (threads, look) => threads.filter((thread) => thread && !thread.resolved).map((thread) => ({ what: `close ${thread.url}`, act: () => look.resolve(thread.id) }));
const reopening = (threads, look) => threads.filter((thread) => thread?.resolved).map((thread) => ({ what: `open ${thread.url} again`, act: () => look.reopen(thread.id) }));
const lifting = (requests, message, look) => requests.map((request) => ({ what: `withdraw ${request.url}`, act: () => look.dismiss(request.id, message) }));

/** Withdraws the requests still standing once the newest verdict leaves nothing to change. An account that approved has none. */
function liftAnswered({ after, reviews, trusted }, look) {
  if (after.state !== "current") return [];
  return lifting(outstandingRequests(reviews, trusted), `Nothing is left to change: ${after.review.url}`, look);
}

/** Why a fix-check cannot continue the pull request's chain as it stands, or undefined when it can. */
function chainRefusal(number, chain, output) {
  if (!chain.review) return `a fix-check continues a review: ${chain.reason}; run the full review`;
  if (chain.state === "invalid") return `the chain does not read: ${chain.reason}`;
  if (chain.state === "missing") return chain.reason;
  if (output.continues !== chain.review.reviewed) {
    return `the fix-check continues ${output.continues}, but the newest verdict on #${number} is ${chain.review.url ?? `the ${chain.review.kind}`} (${chain.review.reviewed}); fix-check that one`;
  }
  return answersMismatch(chain.open, output.answers);
}

/** Why the words for the top of the review cannot be used, or undefined when they can. */
function wordsRefusal(number, { needed, words }) {
  if (needed && !isText(words)) return `another person opened #${number}, so the review opens with words for them: pass --words-file`;
  if (words?.includes("<!--")) return "the words carry an HTML comment, which would hide what follows it";
  return undefined;
}

/**
 * Posts a reviewer's verdict or a fix-check as one GitHub review, refusing one
 * whose shape is wrong, whose head, change or declarations moved during the
 * reading, or, for a fix-check, that does not continue the chain. Then closes
 * the threads of what is fixed, opens again a thread its author closed with the
 * finding still there, and withdraws what no longer holds. Returns
 * `{ exit, lines }`; `lookups` replaces the real effects in tests.
 */
export function postVerdict({ repo, number, dir, output, words, reviewedHead, reviewedDigest }, lookups = {}) {
  const look = { ...LOOKUPS, ...lookups };
  const problems = verdictProblems(output);
  if (problems.length > 0) return { exit: 1, lines: [`the verdict is refused: ${problems.join("; ")}`] };
  const fix = output.check === "fix";
  const reading = fix ? "the fix-check" : "the review";
  const refused = (why) => ({ exit: 1, lines: [`${reading} is refused: ${why}`] });
  const again = fix ? "fix-check it again" : "review it again";
  const pr = look.pullRequest(repo, number);
  if (pr.headRefOid !== reviewedHead) {
    return { exit: 1, lines: [`#${number}'s head is ${pr.headRefOid}, not the reviewed ${reviewedHead}: the pull request moved during ${reading}; ${again}`] };
  }
  const reviewed = digestOf(pr, { repo, dir }, look);
  if (reviewed !== reviewedDigest) {
    return { exit: 1, lines: [`#${number}'s change or declarations moved during ${reading} (digest ${reviewed}, reviewed ${reviewedDigest}); ${again}`] };
  }

  const account = look.viewer();
  const own = pr.author.login === account;
  const needed = !own && !pr.author.is_bot;
  const unsaid = wordsRefusal(number, { needed, words });
  if (unsaid) return refused(unsaid);

  const reviews = look.reviews(repo, number);
  const trusted = trustIn(repo, look);
  const before = reviewState({ reviews, digest: reviewed, trusted });
  const refusal = fix ? chainRefusal(number, before, output) : undefined;
  if (refusal) return refused(refusal);

  const raised = fix ? output.regressions.map((r) => ({ ...r, severity: "blocking" })) : output.findings;
  const findings = numbered(raised, fix ? before.findings.length + 1 : 1);
  const files = raised.length > 0 ? look.files(repo, number) : [];
  const at = { repo, head: pr.headRefOid };
  const threads = [];
  const says = [needed ? undefined : LEAD[output.verdict], words?.trim() || undefined];
  for (const [i, f] of findings.entries()) {
    const where = placeFor(files, { path: f.path, start: f.start_line, line: f.line });
    const { suggestion } = raised[i];
    if (suggestion !== undefined && !(where.on === "line" && where.start === (f.start_line ?? f.line))) {
      return refused(`the edit suggested at ${place(f)} replaces lines the diff does not show together, so GitHub could not apply it`);
    }
    if (where.on === "nothing") says.push(findingText(at, f));
    else threads.push({ place: where, body: threadText(at, f, where, suggestion) });
  }

  const standing = look.threads(repo, number);
  const answered = (fix ? output.answers : []).map((answer) => ({ ...answer, finding: before.open.find((f) => f.number === answer.finding) }));
  const { replies, texts } = answersIn(at, standing, answered.map((answer) => ({ finding: answer.finding, text: answerText(answer) })));
  says.push(...texts);
  if (!/^none found\b/i.test(output.security.trim())) says.push(`**Security:** ${output.security.trim()}`);

  const record = { says: says.filter(Boolean).join("\n\n"), verdict: output.verdict, head: pr.headRefOid, reviewed, reviewer: output.reviewer.trim(), security: output.security.trim() };
  const body = fix ? renderFixCheck({ ...record, continues: output.continues, answers: output.answers, regressions: findings }) : renderReview({ ...record, findings });
  // A finding's text can quote a record of its own, and then the body carries two.
  const unreadable = readRecord(body).problems;
  if (unreadable.length > 0) return refused(`it would not read back as posted: ${unreadable.join("; ")}`);
  const draft = clearDraft(reviews, look);
  if (draft.refusal) return refused(draft.refusal);
  const posted = look.post({ pullRequest: pr.id, commit: pr.headRefOid, body, event: eventFor(output.verdict, own), threads, replies });

  // The review is the record, so nothing from here on changes the state: each
  // step that fails is said, and the others still run.
  const all = [...reviews, { ...posted, author: account, body }];
  const after = reviewState({ reviews: all, digest: reviewed, trusted });
  const threadsOf = (resolved) => answered.filter((answer) => answer.resolved === resolved).map(({ finding }) => threadOf(standing, finding));
  const replaced = standing.filter((thread) => after.replaced?.includes(thread.review));
  const failed = attempt([
    ...closing([...threadsOf(true), ...replaced], look),
    ...reopening(threadsOf(false), look),
    ...liftAnswered({ after, reviews: all, trusted }, look),
  ]);
  const lines = [...(draft.line ? [draft.line] : []), `posted ${fix ? "fix-check " : ""}${output.verdict} on ${repo}#${number} at ${pr.headRefOid.slice(0, 10)}: ${posted.url}`];
  if (failed.length > 0) lines.push(...failed, "the verdict is posted and counts; run --settle with nothing else to try the closing steps again");
  try {
    lines.push(look.rejudge(repo, pr.headRefOid));
  } catch (error) {
    lines.push(`the verdict is posted, but the check was not made to judge it again: ${errorText(error)}; push to the branch (merging main will do) or comment \`@dependabot rebase\`, and the new run reads this verdict (GitHub refuses to rerun a run more than 30 days old)`);
    return { exit: 1, lines };
  }
  return { exit: failed.length > 0 ? 1 : 0, lines };
}

/** The problems of `--settle`'s answers against the chain's findings. */
function settleProblems(answers, findings) {
  if (!Array.isArray(answers)) return ["the answers are not a list"];
  const problems = [];
  const seen = new Set();
  for (const [i, a] of answers.entries()) {
    if (!findings.some((f) => f.number === a?.finding)) problems.push(`answers[${i}].finding is not a finding of the newest review or the fix-checks after it`);
    else if (seen.has(a.finding)) problems.push(`finding ${a.finding} is answered twice`);
    seen.add(a?.finding);
    if (!isText(a?.note)) problems.push(`answers[${i}].note says what was done`);
  }
  return problems;
}

/**
 * Says what was done about findings no later reading will answer: replies in
 * each one's thread, as one review, and closes it. `lift` is the reason for
 * withdrawing this script's outstanding requests for changes, and needs an
 * answer to every finding still open. Takes again, too, any step an earlier run
 * failed after it posted. Writes no verdict, so the state stays as it was.
 */
export function settle({ repo, number, dir, answers = [], lift }, lookups = {}) {
  const look = { ...LOOKUPS, ...lookups };
  const refused = (why) => ({ exit: 1, lines: [`nothing was settled: ${why}`] });
  const pr = look.pullRequest(repo, number);
  const reviews = look.reviews(repo, number);
  const trusted = trustIn(repo, look);
  const now = reviewState({ reviews, digest: digestOf(pr, { repo, dir }, look), trusted });
  if (!now.findings) return refused(now.reason);
  const problems = settleProblems(answers, now.findings);
  if (problems.length > 0) return refused(problems.join("; "));
  const unsaid = now.open.filter((f) => !answers.some((a) => a.finding === f.number));
  if (lift !== undefined && unsaid.length > 0) return refused(`a request for changes is withdrawn only once every open finding has an answer; unanswered: ${unsaid.map(named).join(" | ")}`);

  const threads = look.threads(repo, number);
  const told = answers.map((a) => ({ finding: now.findings.find((f) => f.number === a.finding), text: a.note.trim() }));
  const lines = [];
  if (told.length > 0) {
    const { replies, texts } = answersIn({ repo, head: pr.headRefOid }, threads, told);
    const body = `${["What happened to the points left from the review.", ...texts].join("\n\n")}\n\n${SETTLED}\n`;
    if (readRecord(body)) return refused("a note carries a verdict's record, and settling writes no verdict");
    const draft = clearDraft(reviews, look);
    if (draft.refusal) return refused(draft.refusal);
    if (draft.line) lines.push(draft.line);
    const posted = look.post({ pullRequest: pr.id, commit: pr.headRefOid, body, event: "COMMENT", threads: [], replies });
    lines.push(`settled ${told.length} finding(s) on ${repo}#${number}: ${posted.url}`);
  }

  const fixed = now.findings.filter((f) => f.severity === "blocking" && !now.open.includes(f));
  const done = [...told.map(({ finding }) => finding), ...fixed].map((finding) => threadOf(threads, finding));
  const settling = new Set(reviews.filter((review) => review.body.includes(SETTLED) && trusted(review.author)).map((review) => review.id));
  const over = threads.filter((thread) => now.replaced.includes(thread.review) || settling.has(thread.last));
  // A fix-check that spoke last in a thread left its finding open, unless it is among the done.
  const left = now.open.map((finding) => threadOf(threads, finding)).filter((thread) => thread?.last === now.review.id && now.review.kind === "fix-check" && !done.includes(thread));
  const steps = [...closing([...new Set([...done, ...over])], look), ...reopening(left, look)];
  const requests = lift === undefined ? [] : outstandingRequests(reviews, trusted);
  const failed = attempt([...steps, ...lifting(requests, lift, look), ...(lift === undefined ? liftAnswered({ after: now, reviews, trusted }, look) : [])]);
  lines.push(`${steps.length} thread(s) to close or open again, ${requests.length} request(s) for changes to withdraw, ${failed.length} failed`, ...failed);
  return { exit: failed.length > 0 ? 1 : 0, lines };
}

// ─── The command ────────────────────────────────────────────────────────

function parseArgs(argv) {
  const opts = { mode: undefined, repo: undefined, number: undefined, expectHead: undefined, dir: undefined, verdictFile: undefined, wordsFile: undefined, answersFile: undefined, lift: undefined, reviewedHead: undefined, reviewedDigest: undefined, json: false };
  const value = (i, name) => {
    if (argv[i + 1] === undefined || argv[i + 1].trim() === "" || argv[i + 1].startsWith("--")) throw new Error(`${name} needs a value`);
    return argv[i + 1];
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--status" || arg === "--write" || arg === "--settle") opts.mode = arg.slice(2);
    else if (arg === "-R" || arg === "--repo") opts.repo = value(i++, arg);
    else if (arg === "--expect-head") opts.expectHead = value(i++, arg);
    else if (arg === "--dir") opts.dir = value(i++, arg);
    else if (arg === "--verdict-file") opts.verdictFile = value(i++, arg);
    else if (arg === "--words-file") opts.wordsFile = value(i++, arg);
    else if (arg === "--answers-file") opts.answersFile = value(i++, arg);
    else if (arg === "--lift") opts.lift = value(i++, arg);
    else if (arg === "--reviewed-head") opts.reviewedHead = value(i++, arg);
    else if (arg === "--reviewed-digest") opts.reviewedDigest = value(i++, arg);
    else if (arg === "--json") opts.json = true;
    else if (/^\d+$/.test(arg) && opts.number === undefined) opts.number = Number(arg);
    else throw new Error(`unknown argument ${arg}`);
  }
  if (!opts.mode) throw new Error("pass --status, --write or --settle");
  if (!/^[\w.-]+\/[\w.-]+$/.test(opts.repo ?? "")) throw new Error("pass -R <owner/repo>");
  if (opts.number === undefined) throw new Error("pass the pull request number");
  if (opts.expectHead !== undefined && !SHA.test(opts.expectHead)) throw new Error("--expect-head takes a full commit SHA");
  if (opts.mode === "write" && (!opts.verdictFile || !SHA.test(opts.reviewedHead ?? "") || !DIGEST.test(opts.reviewedDigest ?? ""))) {
    throw new Error("--write needs --verdict-file <json>, --reviewed-head <full SHA> and --reviewed-digest <sha256:…>, the head and digest `--status --json` printed before the review");
  }
  return opts;
}

const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));

function main(argv) {
  const opts = parseArgs(argv);
  if (opts.mode === "status") {
    const result = readReview(opts);
    if (opts.json) console.log(JSON.stringify(result, null, 2));
    else console.log(statusLine(opts, result));
    return statusExit(result);
  }
  const { exit, lines } = opts.mode === "write"
    ? postVerdict({ ...opts, output: readJson(opts.verdictFile), words: opts.wordsFile && readFileSync(opts.wordsFile, "utf8") })
    : settle({ ...opts, answers: opts.answersFile && readJson(opts.answersFile) });
  for (const line of lines) (exit === 0 ? console.log : console.error)(`review-verdict: ${line}`);
  return exit;
}

if (process.argv[1] && resolve(process.argv[1]) === SCRIPT) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(`review-verdict: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 2;
  }
}
