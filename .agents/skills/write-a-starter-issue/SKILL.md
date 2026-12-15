---
name: write-a-starter-issue
description:
  Writes a good first issue a newcomer can pick up alone. Picks work that fits,
  writes it in the shape CONTRIBUTING.md's "Start here" promises, walks its one
  test command from a fresh clone before labelling, and answers a claim. Invoke
  by name when adding starter issues or when someone claims one.
disable-model-invocation: true
---

# Write a starter issue

A `good first issue` is a stranger's first merge here, and a reason for them to
come back. It is not a way to get work done faster: a maintainer could fix most
of these in less time than it takes to write them up. So the issue is written
for someone with no context at all, and it is checked before anyone sees it.

`CONTRIBUTING.md` ("Start here", step 1) promises what every such issue says.
The template that keeps that promise is `references/issue-template.md`, beside
this file; `test/install/contributing-guides.test.mjs` fails if the guide's
promise and the template's headings drift apart.

Pass `--repo stigmer/stigmer` to every `gh` call.

## 1. Pick the work

All of these hold, or it is not a starter issue:

- **Small and in one place**: roughly 10 to 150 changed lines, in one package or
  one docs area.
- **Tested by one command that needs only Node** (or that SDK's own toolchain):
  no Docker, database, Temporal, model key, running server or cloud account.
- **Safe**: no API contract change; nothing touching authorization, sign-in,
  secrets, sandboxing or another security boundary; no gate file (rule 5 of
  `test/README.md`); no CI workflow or release tooling.
- **Settled**: no open design question. If the fix depends on a choice a
  maintainer has not made, make the choice first or pick other work.
- **Free**: no assignee and no open pull request naming it.

Most good candidates are open issues the team filed for itself. Their text is
written for the team, so the starter issue is a new issue written from the old
one's work, not a label on the old one (section 4).

Spread a batch across kinds of work (code with a test in different packages,
docs, tooling) so that most backgrounds find one. Do not invent work to fill a
gap: an SDK with nothing small and safe open gets no starter issue yet.

## 2. Write it

Copy `references/issue-template.md` and fill every section; its headings are the
parts "Start here" promises, in order. Rules for the words:

- **The title says what a user sees go wrong**, not what the code does: "The
  console offers a Mac installer to iPhones", not "Fix UA check in
  desktop-download".
- **Plain words a newcomer can follow**: no internal issue numbers as context,
  no team shorthand, no agent jargon, nothing from a private repository or
  planning record (the root `AGENTS.md`). Link the source issue only in the
  closing note on that issue, not as required reading.
- **"Where to start" names two or three real paths**, each with what to look for
  there (a function, a test table, a pattern to copy).
- **"Set up and test" links "Start here" step 3** for the clone and install and
  never copies those commands, so the issue cannot drift when the guide changes.
  Then it gives the one command for this part, and the walk's line (section 3).
  When CI runs more than that command (Vale, the site build, a browser suite),
  say so in one line, so a red check is not a surprise.
- **Write the body unwrapped**: one line per paragraph or list item. GitHub
  breaks a line wherever the source does, so a body wrapped at 80 columns
  renders as ragged short lines.

## 3. Walk it before the label

Prove the issue's setup works for someone with nothing installed:

1. Start a clean container at the Node version in `.nvmrc`, for example
   `docker run --rm -it node:<version>-bookworm bash`.
2. Follow "Start here" step 3 as written (the partial clone, `npm ci`), from the
   upstream repository rather than a fork.
3. Run the issue's one command. It must pass on `main`.
4. Where the bug can be shown by a test, write that failing test in a scratch
   checkout, from the files the issue names, and see it fail. This proves "what
   done looks like" is reachable from "where to start". Throw it away: the
   contributor writes their own.

Record the date, the minutes from `git clone` to the command's end, and the
command's summary line, in the issue ("Checked from a fresh clone on 15 December
2026: about 4 minutes") and wherever the batch's work is logged. An issue whose
walk fails is fixed or not labelled. Each issue gets its own fresh container, so
no walk is faster for another's cache.

## 4. File it

1. Grep the body for anything private before posting: no planning paths, task
   ids or names of private repositories (the root `AGENTS.md`).
2. Create it with `gh issue create --body-file <file>`, labelled
   `good first issue` and, where one fits, a component label (`component: cli`,
   `component: sdk-react`, `documentation`).
3. Read it back rendered on GitHub: headings, code fences, no line broken
   mid-sentence.
4. When it came from an older issue, comment there "Continued in #N, written for
   a first-time contributor" and close that issue as a duplicate of the new one.
   `gh issue close` offers no duplicate reason, so use the REST call, which also
   links the two:

   ```bash
   gh api -X PATCH repos/stigmer/stigmer/issues/<old> \
     -f state=closed -f state_reason=duplicate -F duplicate_issue_id=<new id>
   ```

   The duplicate's id is the new issue's numeric `id`
   (`gh api repos/stigmer/stigmer/issues/<new> --jq .id`), not its number.

## 5. Answer a claim

A first reply comes within two business days, the promise in "Start here".

- **Someone comments to claim it**: thank them, assign them (GitHub lets anyone
  with write access assign a person who has commented on the issue, with no
  repository role needed), and point them at "Start here" step 3 and the issue's
  command.
- **One at a time until their first merge**: someone who already holds an
  unmerged starter issue is asked, kindly, to finish that one first, and pointed
  back to it.
- **Someone asks for one that is taken**: offer them another, by link.
- **A pull request arrives without a claim**: welcome it. If nobody else holds
  the issue, the pull request is the claim: assign its author. If someone does,
  thank the author, offer another issue, and close the pull request kindly.
  Nobody's work is refused on a technicality, and nobody's claim is taken from
  them.
- **The claimant goes quiet**: ask on the issue whether they are still on it. Do
  not reassign without their word or a long silence; say on the issue what
  happens next either way.

The pull request then gets the outside-contributor review in
`.agents/skills/review-pull-request/SKILL.md` ("When a review is needed"), and
its merge runs `.agents/skills/credit-a-contributor/SKILL.md`.

## 6. Not covered here

`help wanted` issues are bigger and for people who have merged before; they get
their own section here when the first ones are written. A timed release of a
quiet claim is promised in "Start here" only once something keeps it.
