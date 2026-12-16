---
name: credit-a-contributor
description:
  Names a person outside the team for their help, with their yes. Asks once on
  their own thread, finds an earlier ask on their threads, adds their
  CONTRIBUTORS.md line on a yes, and thanks them on a shipped release's page.
  Invoke by name when a merged pull request, a fixed report or a finished task
  earns thanks.
disable-model-invocation: true
---

# Credit a contributor

`CONTRIBUTORS.md` names everyone outside the team whose help made Stigmer
better, and a release's notes thank the listed people whose work it ships
(`.agents/skills/release-stigmer-oss/SKILL.md`, section 4). Both are public, so
both wait for the person's yes, asked once. This skill is that ask and what
follows it. The places that thank a person run it at the moment of thanks:
`.agents/skills/wrap-up-github-issue/SKILL.md` for a reporter whose fix is in a
pull request, and the maintainers' own merge and triage procedures for a merged
pull request or a closed report.

Pass `--repo stigmer/stigmer` to every `gh` call.

## 1. Who

Run it when both hold:

- **The person is outside the team**: not a maintainer listed in
  `CONTRIBUTORS.md`, and not a bot (Dependabot, GitHub Actions or any other
  GitHub app).
- **The help is real and done**: a merged pull request, a report a merged fix
  closed, a tester task finished, a self-hosted install that showed what the
  guide got wrong, an idea the product took (cite the pull request or issue that
  built it). A pitch for another product is not help to Stigmer, however polite.

The kind is one of the file's fixed words: `code`, `docs`, `found a bug`,
`security report`, `tested`, `self-hosted`, `built with Stigmer`, `ideas`.

## 2. Already listed?

`grep -n "github.com/<login>)" CONTRIBUTORS.md`. If their line is there, the yes
is already given: add the new item to the end of their line (and its kind to the
kinds, if new) in a small pull request (section 5), and stop.

## 3. Already asked?

Read the comments on every thread the person is on, and look for the ask's own
words:

```bash
for n in $(gh search issues --repo stigmer/stigmer --include-prs \
    "involves:<login>" --limit 100 --json number --jq '.[].number'); do
  gh api "repos/stigmer/stigmer/issues/$n/comments" --paginate \
    --jq ".[] | select(.body | contains(\"We'd like to name you\")) | .html_url"
done
```

Never a text search for the words themselves: GitHub's search does not index a
pull request's conversation comments, so it misses an ask posted on one (#3608).
`involves:` matches by author, assignee, mention and commenter, which does find
pull requests, and the comments endpoint serves a pull request's conversation
too.

The ask's own words, on any thread the person is part of, are the only record of
an ask. A hit with no yes from them on that thread means they were asked and
didn't answer: stop. Nobody is asked twice. An ask made in Discord is found in
the conversation it was made in, and the pull request that adds the line says
where (section 4).

## 4. Ask

On their own pull request or issue, as a comment, after the thanks for the
specific thing they did (the thanks stays its own sentence, written for them):

<!-- prettier-ignore -->
```markdown
Thank you for this. We'd like to name you for it: in [CONTRIBUTORS.md](https://github.com/stigmer/stigmer/blob/main/CONTRIBUTORS.md), and with a thank-you in the notes of the release that ships it. Is that OK? A yes here is enough. If we don't hear from you, we leave your name out and won't ask again.
```

Keep the second sentence word for word: section 3 looks for it.

When this was their first merged pull request here and a `help wanted` issue is
open (`gh issue list --label "help wanted"`), end the comment with where to go
next:

<!-- prettier-ignore -->
```markdown
If you'd like another, the [help wanted](https://github.com/stigmer/stigmer/labels/help%20wanted) issues are bigger ones, explained the same way.
```

Help given outside GitHub (a task finished and reported in Discord, say): a
maintainer asks in Discord with the same words, in the conversation where the
person reported, and asks which name and link they want listed. Their reply
there is the yes, and the pull request in section 5 says when and where they
gave it.

## 5. On a yes

A yes is the person's own reply, on the thread where they were asked. Then:

1. **Their line.** A pull request adding it at the end of `## Contributors`, in
   the order people said yes (remove the "Nobody yet" paragraph with the first):

   <!-- prettier-ignore -->
   ```markdown
   - [@<login>](https://github.com/<login>) (<kinds, first help first>): <what, a few words> (#N), <what> (#N)
   ```

   The first item is their first credited help, which is how the release notes
   tell a new contributor (`.agents/skills/release-stigmer-oss/SKILL.md`,
   section 4). Someone listed without a GitHub account takes the name and link
   they chose: `- [<name>](<link>) (tested): …`. Commit and open it with
   `.agents/skills/commit-stigmer-oss-changes/SKILL.md` and
   `.agents/skills/create-stigmer-oss-pull-request/SKILL.md`; its body links the
   yes.

2. **A release that already shipped their work.** Once the line merges, find
   each release that holds an item of theirs (`git tag --contains <merge sha>`,
   the earliest `v*` tag) and add the release skill's `## Thanks` section to
   that release's GitHub page:

   ```bash
   gh release view v<X.Y.Z> --repo stigmer/stigmer --json body --jq .body > notes.md
   # insert "## Thanks" after "## Upgrading" (or after "## Highlights"), before "## What's Changed"
   gh release edit v<X.Y.Z> --repo stigmer/stigmer --notes-file notes.md
   gh release view v<X.Y.Z> --repo stigmer/stigmer --json body --jq .body
   ```

   Read the edited body back. The tag's message is never touched, and no
   workflow runs on an edited release. The site shows only a release's
   Highlights and Upgrading, so the names stay on GitHub's page. A release not
   yet cut needs nothing here: its notes read the file.

3. **Thank them on the thread** with the links to their line and the release. A
   `@login` in a release's Thanks notifies them, which their yes covers.

## 6. A private security report

A report made through a private advisory (`SECURITY.md`) is credited in that
advisory's own credits, offered in the advisory's private thread with the same
ask. Nothing public names the report while its hole is open: their
`security report` item, its line and any Thanks wait until the advisory is
published with the fix, then follow section 5.

## Report

Who, the help and its kind, and one of: asked (the comment's URL), already asked
(the earlier URL), listed (the pull request), or thanked on a release (the
release URL, its body read back).
