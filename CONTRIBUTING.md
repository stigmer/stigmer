# Contributing to Stigmer

Thank you for wanting to help make Stigmer better.

## Start here

New to Stigmer? This is the whole path, and none of it needs a meeting.

### 1. Pick an issue

Issues labelled [good first issue](https://github.com/stigmer/stigmer/labels/good%20first%20issue) are written for someone new to the code: each says why it matters, what done looks like, the files to start in, the one command that tests that part, and roughly how big it is. Once one of yours has merged, leave these for the next newcomer and pick a [help wanted](https://github.com/stigmer/stigmer/labels/help%20wanted) issue: they are bigger, and explained the same way.

### 2. Claim it

Comment on the issue, for example "I'd like to take this". A maintainer replies within two business days and assigns it to you. Hold one at a time until your first pull request merges. If you can't finish, say so on the issue so someone else can take it. If we hear nothing for two weeks and there's no pull request, we ask whether you're still on it; after another week without an answer, the issue is free again, and you can take it back if it's still open.

### 3. Set up only what the issue needs

Fork the repository, then install Node.js at the version in `.nvmrc` (`nvm use` reads it). Most issues need nothing more than this:

```bash
git clone --filter=blob:none https://github.com/<your-account>/stigmer.git
cd stigmer
npm ci
```

`--filter=blob:none` leaves out the contents of old versions of files, which git fetches only if you ask for them, so the clone is about a fifth of the size. Then run the command the issue names. For the TypeScript client, for example, `node scripts/turbo-set.mjs workspace test --only=@stigmer/client` builds what that package needs and runs its tests. Work that spans the platform needs the [full setup](#full-setup).

### 4. Use a coding agent if you like

Claude Code, Cursor, Codex and others read this repository's `AGENTS.md` on their own; it holds the [house rules](#house-rules). The change is still yours: read it before you open a pull request.

### 5. Open a pull request

From your fork, with `Fixes #<issue>` in its description.

### 6. What happens next

- Your checks may show "waiting for approval": GitHub holds a first-time contributor's runs until a maintainer has read the diff. That is normal.
- Within two business days you get one review, with each point on the line it is about. Claude reviews for the maintainers, and the review is posted under a maintainer's name. Anything that must change is asked of you; nobody pushes to your branch. Minor points are suggestions.
- To answer, reply under the point, accept the suggested edit when there is one, or push a commit. If you think a point is wrong, say why there: a maintainer reads it and answers.
- Your next push is checked, and each point is answered where it was made. What is still open after it usually becomes a follow-up issue and your pull request merges; a security problem, a weakened test gate or something that must not be public has to be fixed first.
- When it merges, a maintainer thanks you and asks once whether we may name you in [CONTRIBUTORS.md](CONTRIBUTORS.md) and the release notes ([Recognition](#recognition)).

### Stuck?

Ask on the issue or in [Discord](https://discord.com/invite/EtANnfsJ8B).

## Code of Conduct

This project follows the [Contributor Covenant](CODE_OF_CONDUCT.md). By taking part, you agree to uphold it. Report unacceptable behaviour to contributors@stigmer.ai.

## Full setup

Work on the server, the runner, the protos or the Go, Python and Java SDKs needs more than Node. Install what your change touches:

- Node.js 22 (22.19 or newer) or Node.js 24 or newer: everything TypeScript (server, runner, CLI, web console, SDKs). `.nvmrc` names the version CI uses.
- Go 1.25 or later: the Go SDK, the codegen tools and the integration harnesses. `make setup` stops without it.
- [`lychee`](https://github.com/lycheeverse/lychee), the link checker the docs use: `make setup` stops without it. It installs [Vale](https://vale.sh), the prose linter, itself.
- [`buf`](https://buf.build/docs/installation): only to change the protos in `apis/`.
- Python 3.11 or later, or a JDK 17 with Maven: only for the Python or Java SDK ([`sdk/CONTRIBUTING.md`](sdk/CONTRIBUTING.md)).

Then, from the clone:

```bash
make setup     # Go modules, git hooks, the docs toolchain and the runner (one time)
make local     # Build the local server and runner, and a `stigmer` command
```

Run the CLI from source with `npm start -w @stigmer/cli -- up`; it finds the local server and runner builds on its own. Rebuild them with `make local` after a backend change.

`make test` runs the Go modules' tests and the runner's suite, not the TypeScript packages; `make check` runs the whole CI gate locally. Most changes need only the checks for the folders they touch, which the [verification map](AGENTS.md#verification-map) in `AGENTS.md` lists, folder by folder. Where everything lives is in its [repository map](AGENTS.md#repository-map).

Coverage is measured in the gate: a line your change adds must run under a test, and each package keeps its coverage floor. [`test/README.md`](test/README.md#the-rules-every-test-keeps) has the rules, and the command that shows a refusal before you push.

After changing a `.proto` file in `apis/`, run `make codegen`: it regenerates every language's stubs, the SDK docs, the IPC fixtures and the authorization model, and CI checks that each one is current.

## House rules

Every change is held to these, and a reviewer will ask for them:

- **Every module and test file opens with an intent header**: a short comment saying what it is for, the trade-offs it makes, and what its tests pin.
- **TypeScript is strict**: no `any`, and no `@ts-ignore` without a one-line reason.
- **No TODO comments**: fix it, or file an issue.
- **A change in behaviour changes its tests**: a bug fix starts with the smallest test that fails without it.

The full list is in [`AGENTS.md`, "Hard laws"](AGENTS.md#hard-laws); the rules for tests are in [`test/README.md`](test/README.md#the-rules-every-test-keeps); a package with conventions of its own has its own `AGENTS.md`, which coding agents read on their own.

## How to Contribute

### Reporting Bugs

A security vulnerability is never reported in a public issue: report it
privately, as [`SECURITY.md`](SECURITY.md) describes.

**Before submitting**:
- Search existing issues to avoid duplicates
- Test against the latest `main` branch
- Gather logs and reproduction steps

**Include in your report**:
- Stigmer version (`stigmer version`)
- Operating system and version
- Complete error messages and stack traces
- Minimal reproduction steps
- Expected vs. actual behavior

### Suggesting Features

Feature requests are welcome! Please include:
- Clear use case (what problem does this solve?)
- Proposed API or user experience
- Examples of how it would work
- Alternative solutions you considered

### Pull Requests

**General workflow**:

1. **Fork and branch**
   ```bash
   git checkout -b feature/my-feature
   ```

2. **Make changes**
   - Write tests for new functionality
   - Update documentation
   - Keep the [house rules](#house-rules)

3. **Run checks**: the ones for the folders you changed, from the [verification map](AGENTS.md#verification-map). `make check` runs the whole gate, if you have the [full setup](#full-setup).

4. **Commit with clear messages**
   ```bash
   git commit -m "feat: add secret rotation for local backend"
   ```

   Follow [Conventional Commits](https://www.conventionalcommits.org/):
   - `feat:` New feature
   - `fix:` Bug fix
   - `docs:` Documentation changes
   - `test:` Test additions or fixes
   - `refactor:` Code refactoring
   - `chore:` Build or tooling changes

5. **Push and create PR**
   ```bash
   git push origin feature/my-feature
   ```

   Open a pull request on GitHub with:
   - Clear title and description
   - Reference related issues
   - Screenshots/examples if applicable

### PR Review Process

1. **Automated checks** run on all PRs. `Gate` (every lane your change needs: tests, linting, build) and `Test integrity` are required, and so is `Review verdict` whenever the ruleset on `main` lists it; CodeQL's high-severity security alerts and errors also block a merge. Your tests must keep the rules in [`test/README.md`](test/README.md#the-rules-every-test-keeps): `Gate` refuses a line your change adds that no test runs, and a removed, skipped or quarantined test, or a lowered coverage floor, is declared in the PR body, as that section shows.
2. **Review**: a first reply within two business days ([what happens next](#6-what-happens-next)), when one is needed: [the review brief](.agents/skills/review-pull-request/SKILL.md) has when. The verdict is a GitHub review, posted by an account with write access, for a reviewer who did not write the PR, and bound to the change and the declarations it read; a push that changes the change, or an edited declaration, needs a new verdict. GitHub shows "Approved" or "Changes requested" beside it, or "Commented" on a maintainer's own PR, since nobody can approve their own.
3. **Address feedback** if requested
4. **Merge** once the required checks pass. While the ruleset has a merge queue, the queue runs `Gate` and the tree rules of `Test integrity` again on the exact commit it lands, and merges only when they pass; without one, a PR lands on the checks of its own head, and `main` is not re-tested before it lands. The verdict and the change rules are read on the PR itself.

### Working with coding agents

The repository carries its own guidance for coding agents (Cursor, Codex and similar): `AGENTS.md` at the root is the always-on guide, each package with binding conventions has its own `AGENTS.md`, and repeatable procedures live as skills under `.agents/skills/`. `.agents/README.md` explains how the pieces load and how to add to them. If you change a package's entry points or commands, update its guide in the same PR; `make agents-check` verifies that every path the guidance cites still exists.

## Documentation

The docs live in `docs/` and are published at [stigmer.ai/docs](https://stigmer.ai/docs). How to write, lint and preview them is in [`docs/CONTRIBUTING.md`](docs/CONTRIBUTING.md).

## Getting Help

**Questions?**
- **Discord**: [Join the Stigmer Community](https://discord.com/invite/EtANnfsJ8B)
- **GitHub Issues**: [Ask a question](https://github.com/stigmer/stigmer/issues)
- **Email**: contributors@stigmer.ai

## Recognition

Any help that makes Stigmer better is named, with your yes. When your pull
request merges or your report is fixed, a maintainer asks you once, on that
thread, whether we may name you. A yes means:

- your line in [CONTRIBUTORS.md](CONTRIBUTORS.md), whatever the help: code,
  docs, a bug found, a test task finished, a self-hosted install, an idea;
- a thank-you by name in the notes of the release that ships your work,
  including "found by" for a bug you reported.

A security report is credited in its advisory, published with the fix
([SECURITY.md](SECURITY.md)). For substantial work, ask
[@whysosuresh](https://github.com/whysosuresh) for a LinkedIn recommendation.

## License

Contributions outside the `ee/` directory are licensed under the Apache
License 2.0. The `ee/` directory is under the Stigmer Enterprise License (see
`ee/LICENSE`): by contributing to it, you license your contribution to
Stigmer, Inc. under the Apache License 2.0 and agree that Stigmer, Inc. may
distribute it under the Stigmer Enterprise License or any later version of
it. You keep the copyright in your contribution.

---

**Thank you for making Stigmer better!** 🚀
