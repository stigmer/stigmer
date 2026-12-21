# Open design choices

A maintainer's own change is planned before it is written: its design is checked
against the code, and every choice the maintainers want a say in is put to them
before a line exists. A pull request from outside the team skips that step. The
issue it closes may settle what to build, or may leave a choice open that the
author then makes alone. The reviewer finds those choices, so they reach a
maintainer before the merge instead of after it.

## What counts

On a pull request from outside the team (the brief's third case under "When a
review is needed"), a choice the change makes is open when neither its issue nor
a maintainer's comment on the issue or the pull request settled it, and it is in
one of these areas:

- **Architecture**: a new module, package, dependency or layer; where a
  behaviour lives; a pattern that differs from the one the code around it uses.
- **A contract others rely on**: an API, a proto or wire field, an SDK's public
  surface, a CLI command, flag or output format, a configuration key.
- **Stored data**: a new table, column, key or file format; a change to what is
  kept, for how long, or where.
- **A security boundary**: any of `security-boundaries.md`, beside this file.
- **What a user sees or does**: a screen, a message, a prompt, a key binding, a
  default, a step added to or removed from a flow.

A choice the issue names and the change follows is settled. So is one with only
one reasonable answer in this codebase: the pattern the code beside it already
uses. Naming a variable, splitting a function, or anything a reader would not
notice from outside the change is not a design choice.

Whether the author is outside the team: read
`gh pr view <n> -R <repo> --json author --jq .author.login`, then
`gh api repos/<repo>/collaborators/<login>/permission --jq .permission`. An
author whose permission is `admin`, `maintain` or `write`, or who is listed in
`CONTRIBUTORS.md` as a maintainer, is inside; anyone else, a bot included, is
outside. When a read fails or the two disagree, treat the author as outside: a
finding a maintainer did not need costs one reply, and a missed one costs a
choice made without them.

## How to report it

Each open choice is one `blocking` finding, on the line where the change makes
it. Its `summary` begins `Open design choice:` and names the choice in a few
words. Its `comment` says, in this order:

1. what the change chose;
2. the other reasonable options, each in one line;
3. the option you recommend and why, from this codebase;
4. that the maintainers will decide, and that the author need change nothing
   until they do.

It is a maintainer's to settle, not the author's to fix. A maintainer answers it
in its thread: keep what the change chose, or ask the author for another option.
The fix-check reads that reply. Keeping the choice resolves the finding. Asking
for another option leaves it open until the author's push follows the ruling.
Until a maintainer keeps the choice, or the change follows the maintainer's
ruling, the pull request stays open, like the brief's other kinds that merging
would make real at once. A fix-check never lets it merge on an `unresolved`
answer to such a finding.
