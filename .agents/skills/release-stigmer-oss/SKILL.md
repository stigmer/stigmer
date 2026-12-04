---
name: release-stigmer-oss
description:
  Cuts a Stigmer OSS release by checking the release hold and the pins, deciding
  the semver bump by impact, writing release notes with a Highlights section,
  and creating and pushing the annotated tags that trigger every release
  workflow. Invoke by name when asked to release, cut, or tag a release.
disable-model-invocation: true
---

# Release Stigmer OSS

A release is two annotated tags pushed from a commit on `main` whose release
pins already name the new version. Every `release.*.yaml` workflow triggers on
the `v*` tag; the `sdk/go/v*` tag exists for the Go module proxy. `make release`
performs the mechanics with a plain tag message; this skill wraps it with the
judgement the Makefile cannot make (the bump, the notes) and runs the same
preflight it does.

Versions run on one 0.x line. Its first release is `v0.1.0`; until it is tagged,
every dev build is a 0.1.0 prerelease
(`0.1.0-dev.<14-digit UTC stamp>.g<12-character commit>`), and after it a dev
build targets the next patch. `scripts/lib/line-base.mjs` reads the newest
stable `vX.Y.Z` tag and gives the next version, for the dev lane and for
`make release` alike.

Releases are batched. Finishing an issue or a pull request never cuts one: the
change merges to `main` and ships with the next release, which the maintainer
cuts on the release train (whenever the maintainer asks for a train, and at
least weekly while changes land), and every change merged since the previous
`v*` tag ships in it. A plan names a release of its own only when the maintainer
rules that its change cannot wait for the train. On 2026-09-28 ten releases were
cut in one day, one per change, each running the whole release fleet; the train
replaces that.

## 0. Preflight: the hold and the working tree

```bash
make release-preflight
git status --short
```

`release-preflight` refuses while `RELEASE_HOLD.md` exists at the repository
root and prints it. A hold names a change that is merged on `main` but must not
ship until another has merged too; only a maintainer lifts it, by deleting the
file in the pull request that lands the awaited change. When the preflight
refuses, show the hold to the user and stop. Never tag under a hold.

A dirty tree stops here too unless the user says otherwise; the tag must point
at a commit that the remote's `main` already has.

## 1. Previous release and the commits since

```bash
node scripts/lib/line-base.mjs --latest
git log --oneline <previous-tag>..HEAD
```

Report both so the user sees what ships. An empty line from the first command
means the line has no release yet: this one is `v0.1.0` whatever the bump, every
commit on `main` ships in it, and section 2 is skipped.

## 2. The bump, by impact

On the 0.x line, before `v1.0.0`, a change this section grades as a major ships
as a minor (0.N to 0.N+1), the semver rule for a 0.x version; every other grade
stands. `bump=major` is never chosen by grading: `v1.0.0` is cut on purpose,
when the contract is declared stable.

The presence of a `feat` commit is not a minor bump. Judge the change:

- **major**: a `BREAKING CHANGE:` footer or `!` after the type; a public
  contract changes incompatibly for consumers who never touched the part that
  changed: a proto field or message is renamed, a wire value changes meaning, an
  SDK export's signature changes, a Go import path moves. A major is graded on
  what it does to consumers who did not use the removed surface. Before launch,
  a contract reshape is graded by the before-launch bullet below instead.
- **minor, with an Upgrading section**: a surface is removed outright (a kind, a
  proto package, an SDK client or subpath, a CLI mode) and no known consumer
  used it; the release notes name every removed surface under Upgrading so a
  consumer who did use it learns at the release, not the build. The Project
  kind's removal set the precedent.
- **minor, with an Upgrading section, before launch** (from 2026-10-03, #1755):
  a proto field, message or RPC is renamed, a field is removed, or a field's
  value changes meaning, to reshape the contract, and no consumer outside
  Stigmer's maintainers is known to use the surface that changed. The Upgrading
  section names every renamed field, message and RPC with its new name, every
  removed field, and every field whose value changed meaning with what it now
  holds. The commits still carry their `BREAKING CHANGE:` footers or `!`
  markers, and under this rule neither alone makes the release a major. The
  contract is being remade in several steps before launch, and grading each as a
  major would move the line's major once per step for no consumer's benefit. The
  cost is accepted for every package the release ships: a Go consumer who runs
  `go get -u`, and a consumer of `@stigmer/apis` or the npm SDKs on a caret
  range, the Python SDK on a `~=X.Y` or open range, or the Java SDK on a version
  range, takes the change at the next update, and learns of it from the
  Upgrading section. A release that changes a surface a known outside consumer
  uses is a major, as above. The rule ends with the first release whose notes
  announce general availability; that release's pull request deletes this
  bullet.
- **minor**: a new capability that expands what users or platform builders can
  do: a new API resource, a new CLI command, a new SDK domain, a product-level
  feature. The bar: would this earn a section in release notes that makes
  someone want to upgrade?
- **patch**: everything else: bug fixes, incremental enhancements inside an
  existing feature, refactors, CI, docs, tooling, performance, tests. Most
  day-to-day `feat` commits are patch-level.

Default to patch. A release can always be followed by another; version inflation
cannot be undone. Present the reasoning and the proposed version and wait for
the user's confirmation.

## 3. Bump the pins and commit them

The release pins travel in the commit the tag is cut from, and `make release`
refuses to tag until every one names the new version: the compose stack's
`STIGMER_VERSION` in `docker-compose.yml` and `.env.example` (the stack a fresh
clone runs), `version` and `appVersion` in
`deploy/helm/stigmer-operator/Chart.yaml` (the Kubernetes operator's image tag
is the app version, and that operator runs every Stigmer image at it), and the
two upgrade examples on `docs/guides/self-hosting/operations.mdx` (the version a
reader copies into `.env` and into `helm upgrade stigmer-operator --version`;
the page went stale once when nothing owned it).

Nothing reaches `main` but through a pull request and its required checks, so
the pins go in a pull request of their own:

```bash
git fetch origin
git switch -c chore/release-pins-<X.Y.Z> origin/main
make release-pins version=<X.Y.Z>
git commit -am "chore(release): bump the release pins to <X.Y.Z>"
git push -u origin chore/release-pins-<X.Y.Z>
gh pr create --title "chore(release): bump the release pins to <X.Y.Z>" --body "The release pins for v<X.Y.Z>."
# review it when the brief's "When a review is needed" says so (.agents/skills/review-pull-request/SKILL.md)
gh pr merge <n> --auto --match-head-commit "$(git rev-parse HEAD)"   # add --squash when the brief's ruleset read gives queue: false
gh pr view <n> --json state,mergeCommit   # repeat until MERGED
git switch main && git pull --ff-only
```

The pins touch the docs, compose-stack and operator lanes' paths, so `Gate` runs
those three on the pull request, and again in the queue while there is one:
expect up to half an hour before it merges. They build from source, so they stay
green before the images exist. Tag the merged commit (`main`'s head once the
pull request says `MERGED`); `make release` refuses a `HEAD` whose pins
disagree.

## 4. Release notes

An annotated tag message in Markdown. Highlights first, in plain language for
people who use Stigmer, not a restatement of commit subjects: one short
paragraph per capability worth upgrading for, in the vocabulary the docs use.
When an operator must act, or a behaviour they rely on changes (a permission, a
default, a version they must move in step), an Upgrading section follows
Highlights and says so in one bullet each; omit the section when nothing changes
for them. A Thanks section follows, naming the people outside the team whose
work the release ships (below); omit it when nobody listed shipped anything.
Then the changes grouped by Conventional Commit type, imperative, one
line each, scope in bold, empty groups omitted, merge commits and maintenance
noise skipped (repository tooling and agent guidance are chores, whatever their
commit type). Blank lines are paragraph breaks and reach the release page as
written; keep them.

```text
Release v<X.Y.Z>

## Highlights

<one short paragraph per headline capability: what it lets a user do and why to upgrade>

## Upgrading

- <what an operator must do or will see change; omit the section when nothing changes for them>

## Thanks

- @<login>: <what their pull request does> (#<PR>) (new contributor)
- Found by @<login>: <the bug> (#<issue>)

## What's Changed

### Features
- **<scope>**: <description>

### Bug Fixes
- **<scope>**: <description>

### Documentation
- **<scope>**: <description>

### Chores
- <description>

**Full Changelog**: https://github.com/stigmer/stigmer/compare/<previous>...v<X.Y.Z>
```

The line's first release has no previous tag; its notes end with
`**Full Changelog**: https://github.com/stigmer/stigmer/commits/v0.1.0` instead.

The Thanks section reads `CONTRIBUTORS.md`, never the list of authors: a line
there is the person's yes (`.agents/skills/credit-a-contributor/SKILL.md`), and
nobody else is named, however much they shipped. Over the release's range:

- each pull request whose author has a line in the file:
  `@<login>: <what it does> (#<PR>)`;
- each issue a pull request in the range closed
  (`gh pr view <n> --json closingIssuesReferences`) whose reporter has a line:
  `Found by @<login>: <the bug> (#<issue>)`;
- `(new contributor)` after a person's first entry when the first item on their
  line is in this range.

It sits after Upgrading on purpose: the site's releases page shows only
Highlights and Upgrading (`site/src/lib/releases.ts`), so names stay on
GitHub's release page, where contributors look. Someone who says yes after
their release shipped is thanked on that release's page by the credit skill;
the tag is never rewritten.

## 5. Tag and push

```bash
git tag -a "sdk/go/v<X.Y.Z>" -m "Release sdk/go v<X.Y.Z>"
git tag --cleanup=verbatim -a "v<X.Y.Z>" -m "<the notes from step 4>"
git push origin "sdk/go/v<X.Y.Z>" "v<X.Y.Z>"
```

`--cleanup=verbatim` matters: the notes contain Markdown headings, and git's
default cleanup treats lines starting with `#` as comments and drops them.

The Go SDK's module path is go.stigmer.ai/sdk, in `sdk/go`. Its tag is the
module directory followed by the version, which is the name the Go module proxy
looks for; do not rename it.

Never force-push a tag; if one exists, stop and say so.

## 6. What CI does next

Every lane triggers on the `v*` tag; the list is
`.github/workflows/release.*.yaml` and `make release` prints the summary. In
short: protos to the Buf registry; CLI binaries and the GitHub release; the
signed desktop installers and the updater's `latest.json` onto that same public
release (a draft only when the CLI's release never appears, after five minutes);
the `@stigmer/*` npm packages including `@stigmer/server` (the library the cloud
composition pins) and `@stigmer/server-slim`, then, once that run is green, a
copy of the release's packages into Stigmer's own npm repository
(`release.npm-mirror.yaml`, its own run, where compositions install `@stigmer/*`
from; a failed copy is re-run by dispatching that workflow with the version, and
a release dispatched rather than tagged is copied that way), and the MCP server
image, after that same green run (`release.mcp-server.yaml`, its own run; a
failed build, a release dispatched rather than tagged, or one tagged before this
trigger is built by dispatching it from main with the version), with the server,
Enterprise server, runner, all-in-one and Kubernetes operator images pushed to
GHCR and the operator's chart to its OCI registry, each smoked before promotion
(the operator's image waits, up to an hour, for the sandbox image's
`runner:v<version>`, whose digest it pins); the Go SDK through the module proxy;
the Python packages to PyPI; the Java SDK to Maven; the Rust crate; the sandbox
image, whose `prod` moves only after its amd64 smoke test passes, and whose
`runner:v<version>` is written as one index of amd64 and arm64 only after both
architectures' smoke tests pass. When the npm release succeeds for a release tag
(a prerelease tag ends the run green with nothing run), `ci.live.yaml` runs the
tagged commit's live suites and the published CLI against the real model
providers. A red run files a `live-failure` issue: a broken provider path is
fixed like any defect, an outage is waited out, and a person closes the issue
once a dispatch of the workflow runs green. A dispatch installs a published CLI,
so a fix on the CLI's side needs a release first.

Once the GitHub release is published, `release.cli.yaml` starts
`release.website.yaml` on `main`, so the website redeploys and
stigmer.ai/releases shows the release. After editing a release's notes by hand,
`gh workflow run release.website.yaml --ref main` refreshes the page.
