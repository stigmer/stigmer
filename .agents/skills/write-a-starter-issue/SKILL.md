---
name: write-a-starter-issue
description:
  Writes issues contributors can pick up alone (a good first issue, a bigger
  help wanted one, or work of any size split into a parent issue and its
  pieces). Walks each test command from a fresh clone before labelling, and
  answers a claim. Invoke by name when adding such issues or when someone claims
  one.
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

Sections 1 to 5 are written for the starter issue. A `help wanted` issue, bigger
and open to anyone, follows the same steps with the differences section 6 lists.
Work too big for either is split into pieces that each fit, under a parent issue
that holds the design (section 7): no work is too big to hand to contributors,
only too undecided.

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

For an issue in `sdk/react` or another package the gallery draws
(`test/visual/README.md`), check whether the change moves a scene. It still fits
if the fix itself needs only Node, because CI renders the screenshots and the
contributor can copy them from the run's artifact; note that requirement under
"Set up and test" (section 3).

Most good candidates are open issues the team filed for itself. Their text is
written for the team, so the starter issue is a new issue written from the old
one's work, not a label on the old one (section 4).

Spread a batch across kinds of work (code with a test in different packages,
docs, tooling) so that most backgrounds find one, and keep at least one free
starter issue that is code with a test: people who came to write code leave a
list that is only docs. Do not invent work to fill a gap: an SDK with nothing
small and safe open gets no starter issue yet.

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

If the issue changes `sdk/react` or another package the gallery draws, check
whether it moves a scene. Under "Set up and test", name the screenshots that
will change. If the site shows the scene, include its picture too. Explain both
ways to update them:

- Without Docker, download every `visual-differences-*` artifact from the failed
  run. Check the project in each result folder. Copy the gallery's
  `*-actual.png` files to `test/visual/tests/__screenshots__/` and the `shown`
  project's files to `test/visual/tests/__shown__/`. Drop `-actual` from each
  filename. A shown picture uses its name, not the scene id (for example,
  `approval-actual.png` becomes `test/visual/tests/__shown__/approval.png`).
- With Docker, run `make test-visual UPDATE=1` to redraw both sets.

## 4. File it

1. Grep the body for anything private before posting: no planning paths, task
   ids or names of private repositories (the root `AGENTS.md`).
2. Create it with `gh issue create --body-file <file>`, labelled
   `good first issue`, its type (`bug`, `enhancement` or `documentation`) and
   its area (`component: cli`, `component: sdk-react`, and so on; the
   repository's label list has every one, and no new label is made for an
   issue).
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

A first reply comes within two business days, the promise in "Start here". Every
reply is written as `.agents/skills/review-pull-request/references/voice.md`
says.

- **Someone comments to claim it**: assign them (GitHub lets anyone with write
  access assign a person who has commented on the issue, with no repository role
  needed), and point them at "Start here" step 3 and the issue's command.
- **Invite them to Discord as they start**: the reply that assigns someone an
  issue, or the first reply on a pull request that came without a claim, invites
  them to [Discord](https://discord.com/invite/EtANnfsJ8B) in a sentence of its
  own, with a reason to come while they work: a question about the issue gets
  answered in #general faster than here. They read that reply themselves,
  because they have just asked for the work. A merge reply arrives once they are
  done, and an invitation there is rarely read, so it carries none, and nobody
  is invited after the fact. Once per person: not someone already invited, or
  someone who says they are already there.
- **One at a time until their first merge**: someone who already holds an
  unmerged starter issue is asked, kindly, to finish that one first, and pointed
  back to it.
- **Someone who has merged here claims a starter issue**: offer them an open
  `help wanted` issue instead, by link, since "Start here" asks returning
  contributors to leave starter issues for newcomers. When no `help wanted`
  issue is open, the starter issue is theirs.
- **Someone asks for one that is taken**: offer them another, by link.
- **A pull request arrives without a claim**: welcome it. If nobody else holds
  the issue, the pull request is the claim: assign its author. If someone does,
  offer the author another issue, and close the pull request kindly. Nobody's
  work is refused on a technicality, and nobody's claim is taken from them.
- **The claimant goes quiet**: after seven days with no word and no pull
  request, ask on the issue:

  <!-- prettier-ignore -->
  ```markdown
  @<login>, are you still working on this one? If you'd rather leave it, say so and someone else can pick it up. If we don't hear back in four days we'll free it, and you can take it again if it's still open.
  ```

  Keep the first sentence word for word: it is how the question is recognised
  later. After four days with no answer, or as soon as they give it up, remove
  the assignee and say the issue is free again. If they say they're still on it,
  leave it with them. A starter issue is an hour or two of work, so a week of
  silence is long enough to ask, and holding it longer keeps the next newcomer
  waiting.

- **Their pull request stalls**: when a review asked for changes and seven days
  pass with no push and no reply, say on the pull request what still holds it up
  and that the issue is freed in four days without word, in your own words but
  keeping "we'll free #" and the issue's number ("with no word in four days
  we'll free #4101"): that is how the nudge is recognised later. After four days
  with no answer, remove the assignee, say the issue is free again, and close
  the pull request kindly, saying they can reopen it with the push.

The pull request then gets the outside-contributor review in
`.agents/skills/review-pull-request/SKILL.md` ("When a review is needed"), and
on its merge a maintainer says so on the thread.

## 6. Bigger issues: `help wanted`

For anyone who wants something bigger: someone whose pull request has merged
here, and anyone new who would rather start there. Nobody is asked for a merge
first, since a newcomer may well be an experienced engineer. It is picked,
written, walked, filed and answered as above, from the same template, except:

- **Bigger**: roughly 100 to 500 changed lines, in one or two packages, and
  section 1's "Safe" list still holds whole.
- **It may need Docker**: a database, Temporal or the local stack
  (`docker-compose.dev.yml`), when the work can't be proven without them. Say so
  in the issue's first paragraph and give the command that starts them under
  "Set up and test"; the walk (section 3) then runs on a machine with Docker.
  Never a model key, a cloud account or a running production service.
- **Every choice is made in the issue**: whatever a maintainer would be asked
  about (the flag's name, the default, the key, what happens on an error) is
  settled under "What done looks like", so nobody spends a week building the
  wrong thing. A choice the team has not made is made before filing, never left
  to the contributor.
- **"Where to start" names the whole route**: the seam the change goes in, the
  precedent to copy, and each doc or generated page that must change with it,
  with the command that regenerates it.
- **Not on a screen that is being redesigned**: ask before filing anything on
  the console or the React kit's pages.
- **Its own claiming paragraph** replaces the template's first two sentences:

  <!-- prettier-ignore -->
  ```markdown
  This one is bigger than a good first issue, and open to anyone, first pull request or not. Comment "I'd like to take this" and a maintainer replies and assigns it to you within two business days. Claim only what you're starting now, and if you can't finish, say so here so someone else can take it. Want a smaller first step? Try a [good first issue](https://github.com/stigmer/stigmer/labels/good%20first%20issue).
  ```

- **Labelled `help wanted`**, never both labels.
- **A claim**: anyone's, first pull request or not, with no limit of one at a
  time. Nobody is turned away from one for having no merge yet.

## 7. Work of any size: a parent issue and its pieces

Work bigger than one `help wanted` issue still goes to contributors, split into
pieces they pick one at a time. The design is the maintainer's part; the pieces
are theirs.

- **The parent issue holds the design**: what the feature does for a user, every
  choice section 6 says is made in the issue, the seam it goes in, and the order
  the pieces land in. It is labelled with its type and area, never
  `good first issue` or `help wanted`, and a maintainer owns it: nobody claims a
  parent.
- **Each piece is a whole issue by sections 1 to 6**: a good first issue or a
  `help wanted` one, written, walked, filed and answered as those are. Its first
  line links the parent and says whether it can start now or waits on another
  piece ("Part of #4300. Waits on #4301."). Link it to the parent as a
  sub-issue, so the parent shows its progress:

  ```bash
  gh api -X POST repos/stigmer/stigmer/issues/<parent>/sub_issues \
    -F sub_issue_id=$(gh api repos/stigmer/stigmer/issues/<piece> --jq .id)
  ```

- **Every piece merges to `main` on its own.** There is no feature branch to
  merge at the end: it would fall behind `main` every day, and its last merge
  would be the riskiest. A piece that is not usable alone lands unreached,
  behind a setting that is off by default or not yet wired into its command or
  route; the last piece switches it on and updates the docs. `main` stays
  releasable after every merge.
- **Pieces start in parallel where they can**: the split puts the shared seam
  first (a type, an interface, a stored-data shape). When that seam changes an
  API contract or stored data, a maintainer lands it, since section 1's "Safe"
  list holds for every piece.
- **A stalled piece goes back out**: section 5's rules free it, and the next
  contributor picks it up.
- **The parent closes when its last piece merges**, with a comment saying what
  the feature now does.
