# Starter issue template

Copy everything below the line into the issue body, replace each italic
instruction with the issue's own words, and keep the headings as they are: they
are the parts "Start here" in `CONTRIBUTING.md` promises every starter issue
has, and `test/install/contributing-guides.test.mjs` holds the two together.
Write the body unwrapped, one line per paragraph or list item (the skill,
section 2). The title is the user-visible problem, in a sentence.

---

## Why it matters

_One paragraph: what a person using Stigmer sees go wrong today, and for whom,
with a concrete example (the input, what happens, what should happen)._

## What done looks like

- [ ] _The behaviour, said as what a user sees once it is fixed._
- [ ] _A test that fails before the change and passes after it, and where it
      goes._
- [ ] _Anything else the pull request must hold, such as a line in a doc that
      describes this behaviour._

## Where to start

- _A path in the repository, in backticks, and what to look for there: the
  function, the condition, the table._
- _The test file to add to, and the existing case to copy._
- _Optionally, a third path: a precedent elsewhere in the code that already does
  this right._

## Set up and test

Set up as in
[Start here, step 3](https://github.com/stigmer/stigmer/blob/main/CONTRIBUTING.md#3-set-up-only-what-the-issue-needs):
a fork, Node.js at the version in `.nvmrc`, a clone and `npm ci`. Then this one
command tests just this part:

```bash
# the issue's one command
```

_Checked from a fresh clone on (date): about (N) minutes from clone to a passing
run on `main`. Add one line when CI also runs something this command does not,
such as the prose linter or the site build._

_Keep this paragraph if the change moves a gallery scene; delete it otherwise._

CI's visual suite compares the gallery with approved screenshots, so this change
will update `(scene-id)-*.png` under `test/visual/tests/__screenshots__/`. No
Docker is needed: after CI runs, download the failed run's
`visual-differences-*` artifact and copy each `*-actual.png` over the matching
file under `test/visual/tests/__screenshots__/`, without `-actual`. If you have
Docker, `make test-visual UPDATE=1` redraws them locally.

## Size

_Roughly how many lines change, and roughly how long it takes someone new to the
code, for example "about 20 lines; an hour or two"._

## Not part of this

_What to leave alone so the pull request stays small: the neighbouring bug, the
refactor it tempts, the other packages._

## Questions and claiming

Comment "I'd like to take this" and a maintainer replies and assigns it to you
within two business days. Hold one starter issue at a time until your first pull
request merges, and if you can't finish, say so here so someone else can take
it. Questions are welcome here or in
[Discord](https://discord.com/invite/EtANnfsJ8B). The whole path is in
[Start here](https://github.com/stigmer/stigmer/blob/main/CONTRIBUTING.md#start-here).
