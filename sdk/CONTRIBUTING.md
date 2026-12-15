# Contributing to the Stigmer SDKs

How each SDK is built and tested. Everything else (picking an issue, claiming it, the house rules, opening a pull request and what happens after) is in the root guide, [`CONTRIBUTING.md`](../CONTRIBUTING.md); start at its "Start here".

Each SDK below is self-contained: install only what the one you're changing needs. Every command runs from the repository root.

## TypeScript: client, React, Ink, embed and the design tokens

| Folder | Package |
|---|---|
| `sdk/typescript` | `@stigmer/client` |
| `sdk/react-core` | `@stigmer/react-core` |
| `sdk/react` | `@stigmer/react-sdk` |
| `sdk/ink` | `@stigmer/ink-ui` |
| `sdk/embed` | `@stigmer/embed` |
| `sdk/theme` | `@stigmer/design-tokens` |

These are members of the npm workspace at the repository root, so you work from there. You need Node.js at the version in `.nvmrc` (`nvm use` picks it up) and the npm bundled with it; npm is the workspace's only package manager.

```bash
npm ci
node scripts/turbo-set.mjs workspace test --only=@stigmer/client
node scripts/turbo-set.mjs workspace typecheck --only=@stigmer/client
```

Swap in the package you're changing. Each command builds what the package depends on first, then runs the task, as CI does. Never run `npm ci` inside a package folder: the install belongs to the root.

The root scripts run through [Turborepo](https://turborepo.dev) (`turbo.json` is the task graph). A build whose inputs have not changed is restored from the local cache in the `.turbo` folder instead of recompiled, and a test run is replayed from its log; pass `--force` to run anyway (`npm run build:libs -- --force`). Delete that folder to reclaim the space. Turborepo's anonymous telemetry is switched off by the wrapper the root scripts use (`scripts/turbo-set.mjs`).

CI (`.github/workflows/ci.ts-workspace.yaml`) runs the same task graph over the packages your change reaches: its first job asks `turbo query affected` which packages changed or depend on one that did, and the other jobs build, typecheck, lint and test exactly those. To see what a branch would run before pushing: `node scripts/turbo-affected.mjs --base origin/main`.

## Go: `sdk/go`

Needs Go 1.25 or later.

```bash
make -C sdk/go test
```

## Python: `sdk/python`

Needs Python 3.11 or later. The target makes a `.venv` in `sdk/python`, installs the in-tree proto stubs and the SDK into it, and runs pytest; nothing else to install.

```bash
make -C sdk/python test
```

## Java: `sdk/java`

Needs a JDK 17 or later and Maven.

```bash
make -C sdk/java test
```

## Generated code

Each SDK's client code is generated from the protos in `apis/`; files under a `gen` directory are never edited by hand. After a `.proto` change, run `make codegen` from the root ([`CONTRIBUTING.md`, "Full setup"](../CONTRIBUTING.md#full-setup)).

## Getting help

- **Documentation**: [stigmer.ai/docs/sdk](https://stigmer.ai/docs/sdk)
- **Issues**: [GitHub Issues](https://github.com/stigmer/stigmer/issues)
- **Discord**: [Join our Discord](https://discord.com/invite/EtANnfsJ8B)
