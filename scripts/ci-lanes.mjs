#!/usr/bin/env node

/**
 * Decides which CI lanes a change needs, and whether the lanes it ran passed.
 *
 * One workflow, .github/workflows/ci.gate.yaml, runs on every pull request and
 * every merge-queue entry. Its first job asks this script which of the lanes
 * the change needs; it then calls each needed lane as a reusable workflow
 * (`uses: ./.github/workflows/ci.<lane>.yaml`); its last job, `Gate`, asks this
 * script for the verdict. `Gate` is the one required check on `main`.
 *
 * Why one workflow and one map. A lane that decides for itself, with
 * workflow-level `paths:` lists or an internal paths filter, creates no check
 * when its filter does not match, so no single check can be required:
 * requiring one lane lets every other lane be red at merge, and a workflow
 * that silently stops matching looks the same as one with nothing to do
 * (#662 merged over a red docs lane that way, #688). Here the lane set
 * is explicit: a lane the change needs either passes or fails `Gate`, and the
 * lists live in one place, guarded by scripts/lane-triggers.test.mjs (a list
 * that watches a standalone package must watch everything it links, a lane
 * must watch every file an action it calls runs, what its steps set up and
 * install from, and the Makefile and scripts behind the `make` targets its
 * steps call).
 *
 * Every lane runs when the gate itself could have changed: this script, the
 * orchestrator, or a composite action the lanes use (`EVERY_LANE`); on a
 * manual dispatch; and when no base can be read. turbo-affected.mjs counts an
 * action's folder as workspace tooling, so in the always-run lane every job
 * that calls the action runs too. A lane's own workflow file
 * is in its own list, so editing one lane runs that lane. Every lane that
 * measures a package (`COVERAGE_LANES`, the lanes the `coverage` job needs)
 * runs when the coverage floors change, so a moved floor is judged against a
 * run that measured its package; turbo-affected.mjs counts the same file as
 * workspace tooling, so the always-run lane measures every package too.
 *
 * The comparison range is `resolveRange` from turbo-affected.mjs, so the gate
 * and the one lane that also reads a range (ci.ts-workspace) agree on the
 * base: a pull request compares with its base branch, a merge-queue entry with
 * the queue's base commit, a push with its `before`.
 *
 * The verdict reads the gate's `needs` context. It fails when the selection
 * did not run, when a needed lane did not succeed, or when a lane that was not
 * needed reports anything but `skipped`. A required check that is skipped
 * counts as passed, so `Gate` itself runs under `if: always()` and this is
 * where the decision is made. One job besides the lanes is judged too:
 * `coverage` (ci.gate.yaml's header says what it refuses), which must succeed
 * whenever the selection did, whichever lanes ran.
 *
 * Outputs of the selection (stdout; appended to GITHUB_OUTPUT when set):
 *   <lane id>=true|false      one per lane in LANES, e.g. runner=true
 * A summary goes to GITHUB_STEP_SUMMARY when set, for both commands.
 *
 * Usage:
 *   node scripts/ci-lanes.mjs                      # in CI, from the event
 *   node scripts/ci-lanes.mjs --base origin/main   # at a terminal
 *   GATE_NEEDS='<toJSON(needs)>' node scripts/ci-lanes.mjs verdict
 * Exit: 0 selected / passed, 1 the verdict failed, 2 the script could not
 * judge (a usage or git error).
 */

import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { matchesGlob } from "./agents-check.mjs";
import { COVERAGE_FLOORS, changedFilesSince, resolveRange } from "./turbo-affected.mjs";

/**
 * The lanes, keyed by workflow file under .github/workflows. `paths` are the
 * files whose change needs the lane, in the glob dialect the guidance gate
 * reads (`matchesGlob`: `**`, `*`, `?`); lane-triggers.test.mjs refuses the
 * syntax GitHub's filter and that matcher disagree on. `always` marks a lane
 * that runs on every change and decides inside what to cover.
 */
export const LANES = {
  "ci.agent-sandbox.yaml": {
    paths: [
      // The driver, the seam and naming it is built on, and the launch
      // command its pod template carries.
      "backend/services/stigmer-server/src/sandbox/agent-sandbox/**",
      "backend/services/stigmer-server/src/sandbox/provisioner.ts",
      "backend/services/stigmer-server/src/sandbox/naming.ts",
      "backend/services/stigmer-server/src/sandbox/runner-launch.ts",
      // The Docker driver, its environment, and its live test: the lane runs
      // the server's whole live class on the runner's own Docker (oss#1600).
      "backend/services/stigmer-server/src/sandbox/docker.ts",
      "backend/services/stigmer-server/src/sandbox/environment.ts",
      "backend/services/stigmer-server/src/sandbox/__tests__/docker.live.test.ts",
      // The logger the live test hands the driver.
      "backend/services/stigmer-server/src/boot/logger.ts",
      // The live class's config and the entry point that makes its cluster.
      "backend/services/stigmer-server/vitest.live.config.ts",
      "backend/services/stigmer-server/package.json",
      "backend/services/stigmer-server/package-lock.json",
      "scripts/agent-sandbox-live.mjs",
      // The turn proof the script runs after the driver's live class, its
      // config and setup, and the harness it boots the server, the mock LLM
      // and the run through, with what those load at run time.
      "test/conformance/src/suites-agent-sandbox/**",
      "test/conformance/vitest.agent-sandbox.config.ts",
      "test/conformance/package.json",
      "test/conformance/src/harness/clients.ts",
      "test/conformance/src/harness/grpc-ready.ts",
      "test/conformance/src/harness/rpc-recorder.ts",
      "test/conformance/src/harness/rpc-verdict-setup.ts",
      "test/conformance/src/support/agents.ts",
      "test/conformance/src/support/naming.ts",
      "test/conformance/src/support/organizations.ts",
      "test/conformance/src/support/plugins.ts",
      "test/conformance/src/support/run-poll.ts",
      "test/conformance/src/support/runs.ts",
      "test/conformance/src/support/vaults.ts",
      "test/support/package.json",
      "test/support/src/child-process.ts",
      "test/support/src/library-server.mjs",
      "test/support/src/llm-wire.ts",
      "test/support/src/mock-llm.ts",
      "test/support/src/ports.ts",
      "test/support/src/server-process.ts",
      "test/support/src/ts-build.ts",
      // The libraries the server package links: the live test runs the
      // server's source, which imports them.
      "apis/stubs/ts/**",
      // The journey-agent rule the server reads (`@stigmer/examples/journey`).
      "examples/**",
      "backend/libs/ts/eval-runtime/**",
      "backend/libs/ts/outbound/**",
      "backend/libs/ts/plugin-package/**",
      "backend/libs/ts/session-log/**",
      "backend/libs/ts/temporal-codecs/**",
      "backend/libs/ts/tool-vocabulary/**",
      "backend/libs/ts/zip-structure/**",
      // The Temporal CLI the lane installs through .github/actions/temporal-cli:
      // the installer and the CLI source that holds its pin, and the download
      // library and the exit-code table it imports by package name (not
      // traced, so kept by hand).
      "backend/libs/ts/artifact-fetch/**",
      "sdk/typescript/src/exit-code-table.ts",
      "client-apps/cli/scripts/install-temporal-cli.ts",
      "client-apps/cli/src/errors/cli-exit-error.ts",
      "client-apps/cli/src/local/artifact.ts",
      "client-apps/cli/src/local/temporal/download.ts",
      "Makefile",
      // What the lane sets up and installs from (ci.all-in-one says why).
      ".nvmrc",
      "package.json",
      "package-lock.json",
      ".github/workflows/ci.agent-sandbox.yaml",
      // The platform MCP handler the server links (`@stigmer/mcp-server/http`), and the client it bundles.
      "mcp-server/**",
      "sdk/typescript/**",
    ],
  },
  "ci.all-in-one.yaml": {
    paths: [
      "deploy/all-in-one/**",
      "scripts/stage-all-in-one.mjs",
      "test/install/smoke-all-in-one.mjs",
      "scripts/lib/**",
      // The install layer's drivers and probes, and the two test/support
      // modules it loads (the fake model and its wire); the rest of
      // test/support is the contract and e2e suites' machinery.
      "test/install/lib/**",
      // The hidden-setup split doc-steps.mjs writes a page's files through.
      "site/src/lib/snippet-setup.mjs",
      "test/support/src/fake-llm-upstream.ts",
      "test/support/src/llm-wire.ts",
      "scripts/publish-libs.mjs",
      "client-apps/cli/src/local/**",
      "client-apps/cli/src/commands/up.ts",
      "backend/services/runner/scripts/bundle-slim.mjs",
      "backend/services/runner/scripts/claude-engine-pin.mjs",
      // The Claude engine stage-all-in-one installs through the runner's own
      // installer (its built dist), and what that imports.
      "backend/services/runner/src/activities/execute-claude/engine-fetch.ts",
      "backend/services/runner/src/activities/execute-claude/engine-home.ts",
      "backend/services/runner/src/shared/agent-identity.ts",
      "backend/libs/ts/artifact-fetch/**",
      "backend/services/stigmer-server/scripts/bundle-slim.mjs",
      // The model path a self-hoster's runner takes: the client, the base URL
      // it reads (ANTHROPIC_BASE_URL) and the provider routing it applies. The
      // install journeys are its only end-to-end proof. These files, not the
      // runner package, which would pull in the package's links.
      "backend/services/runner/src/shared/model-client.ts",
      "backend/services/runner/src/shared/llm-backend.ts",
      "backend/services/runner/src/shared/llm-proxy.ts",
      // The Makefile that defines the targets the lane's steps call, and the
      // targets those pull in (scripts/lane-triggers.test.mjs fails when it, or
      // a script a reached recipe runs, is missing).
      "Makefile",
      // What the lane's steps set up and install from: the Node version, and
      // the root manifest and lockfile, decide everything its `npm ci` puts on
      // disk and runs (scripts/lane-triggers.test.mjs fails when one is missing).
      ".nvmrc",
      "package.json",
      "package-lock.json",
      ".github/workflows/ci.all-in-one.yaml",
    ],
  },
  "ci.authorization-model.yaml": {
    paths: [
      "backend/services/stigmer-server/fga/**",
      "backend/services/stigmer-server/src/authorization/model/data/**",
      "tools/codegen/src/authorization-model/**",
      "tools/codegen/package.json",
      // The Makefile its steps' targets come from (ci.all-in-one says why).
      "Makefile",
      // What the lane sets up and installs from (ci.all-in-one says why).
      ".nvmrc",
      "package.json",
      "package-lock.json",
      ".github/workflows/ci.authorization-model.yaml",
    ],
  },
  "ci.cli-up.yaml": {
    // `stigmer up` end to end (test/install/smoke-cli-cutover.mjs): the only run
    // of the CLI binary's own commands against a server it started, so the
    // whole CLI source is in it, not only its runtime acquisition.
    paths: [
      "client-apps/cli/src/**",
      "client-apps/cli/package.json",
      "test/install/smoke-cli-cutover.mjs",
      // The Getting Started pages run as written (test/install/smoke-getting-started.mjs):
      // the pages are its script, and the SDK their code installs is packed
      // from these sources by publish-libs.mjs.
      "test/install/smoke-getting-started.mjs",
      "docs/getting-started/**",
      // Every example agent run from its folder (test/install/smoke-examples.mjs):
      // the manifests, samples and catalogue are its script.
      "test/install/smoke-examples.mjs",
      "examples/**",
      // The model key's check and prompt on `stigmer up` and `stigmer setup`
      // (test/install/smoke-up-key.mjs), on and off a terminal.
      "test/install/smoke-up-key.mjs",
      // `stigmer auth login` where a signed-in server says
      // (test/install/smoke-cli-sign-in.mjs), through test/support's issuer.
      "test/install/smoke-cli-sign-in.mjs",
      "test/support/src/local-oidc-issuer.ts",
      "test/support/src/jwt.ts",
      "test/support/src/server-process.ts",
      "test/support/src/child-process.ts",
      "test/support/src/ports.ts",
      "test/support/src/ts-build.ts",
      "sdk/typescript/src/**",
      "sdk/typescript/package.json",
      "scripts/publish-libs.mjs",
      "scripts/lib/**",
      // The terminal kit run from its pages (test/install/smoke-terminal-kit.mjs):
      // its README and CLI guide are the script, and the kit and the
      // conversation core it installs are packed from these sources.
      "test/install/smoke-terminal-kit.mjs",
      "docs/sdk/ink/**",
      "sdk/ink/**",
      "sdk/react-core/src/**",
      "sdk/react-core/package.json",
      // The install layer's drivers and probes, and the two test/support
      // modules it loads (the fake model and its wire); the rest of
      // test/support is the contract and e2e suites' machinery.
      "test/install/lib/**",
      // doc-steps.mjs builds its Homebrew harness lines from it.
      "scripts/homebrew-lines.mjs",
      // The hidden-setup split doc-steps.mjs writes a page's files through.
      "site/src/lib/snippet-setup.mjs",
      "test/support/src/fake-llm-upstream.ts",
      "test/support/src/llm-wire.ts",
      // The published install's registry wait (test/install/lib/install-cli.mjs).
      "scripts/publish-standalone.mjs",
      "backend/services/runner/scripts/bundle-slim.mjs",
      "backend/services/runner/scripts/claude-engine-pin.mjs",
      "backend/services/stigmer-server/scripts/bundle-slim.mjs",
      // The runner's model path (ci.all-in-one says why these files).
      "backend/services/runner/src/shared/model-client.ts",
      "backend/services/runner/src/shared/llm-backend.ts",
      "backend/services/runner/src/shared/llm-proxy.ts",
      "Makefile",
      // What the lane sets up and installs from (ci.all-in-one says why).
      ".nvmrc",
      "package.json",
      "package-lock.json",
      ".github/workflows/ci.cli-up.yaml",
    ],
  },
  "ci.codegen.yaml": {
    paths: [
      "apis/**",
      "tools/codegen/**",
      "mcp-server/src/gen/**",
      "mcp-server/Makefile",
      "sdk/typescript/src/gen/**",
      "sdk/typescript/Makefile",
      // The Python SDK whole: its generated dir, the handwritten client,
      // the tests the lane runs and the manifest they install from, and the
      // shared turn cases its test_turns.py reads.
      "sdk/python/**",
      "test/fixtures/turns/**",
      "sdk/go/proto/**",
      // The substrate driver's Agent Substrate stubs and their generator
      // config (make gen-substrate-stubs-check).
      "backend/services/stigmer-server/buf.gen.substrate.yaml",
      "backend/services/stigmer-server/src/sandbox/substrate/gen/**",
      // The runner's private turn rows, their generator config and their
      // committed stubs (make gen-runner-turn-stubs-check).
      "backend/services/runner/proto/**",
      "backend/services/runner/buf.gen.turn.yaml",
      "backend/services/runner/scripts/gen-turn-stubs.mjs",
      "backend/services/runner/src/gen/turn/**",
      // The Makefile its steps' targets come from (ci.all-in-one says why).
      "Makefile",
      // What the lane sets up and installs from (ci.all-in-one says why).
      ".nvmrc",
      "package.json",
      "package-lock.json",
      ".github/workflows/ci.codegen.yaml",
    ],
  },
  "ci.compose-stack.yaml": {
    paths: [
      "docker-compose.yml",
      "docker-compose.dev.yml",
      ".env.example",
      "test/install/smoke-compose.mjs",
      // The page whose Install steps the smoke runs as its second boot: a
      // page edit that breaks a step must run the lane that would show it.
      "docs/guides/self-hosting/docker-compose.mdx",
      // The whole lib, not one file: the smoke imports stigmer-smoke.mjs and
      // the build-from-source path runs bundle-slim.mjs, which imports
      // source-map-pragma.mjs (#1087).
      "scripts/lib/**",
      // The install layer's drivers and probes, and the three test/support
      // modules it loads (the fake model, its wire, and the trace receiver
      // its runner-traces probe reads); the rest of test/support is the
      // contract and e2e suites' machinery.
      "test/install/lib/**",
      // doc-steps.mjs builds its Homebrew harness lines from it.
      "scripts/homebrew-lines.mjs",
      // The hidden-setup split doc-steps.mjs writes a page's files through.
      "site/src/lib/snippet-setup.mjs",
      "test/support/src/fake-llm-upstream.ts",
      "test/support/src/llm-wire.ts",
      "test/support/src/fake-otlp-collector.ts",
      // The compose-runner image installs the CLI tarballs these two stage
      // (the stage script packs through publish-libs.mjs --only); a change
      // to either is a change to what the runner image contains.
      "scripts/stage-compose-runner-cli.mjs",
      "scripts/publish-libs.mjs",
      // The page run's commands go through install-cli.mjs's spawnCommand,
      // and that module imports this one.
      "scripts/publish-standalone.mjs",
      "backend/services/runner/Dockerfile.sandbox",
      // The runner image's launch command (its CMD): a change to it is a
      // change to how the runner starts.
      "backend/services/runner/layer/**",
      // The runner image bundles the slim runner artifact in its build
      // (Dockerfile.sandbox's builder stage runs build:slim), so the
      // bundler, the native-bridge shim it aliases and the attach rule it
      // imports are what the image contains.
      "backend/services/runner/scripts/bundle-slim.mjs",
      "backend/services/runner/scripts/claude-engine-pin.mjs",
      "backend/services/runner/scripts/core-bridge-shim.cjs",
      "backend/services/runner/scripts/attach-graph-rule.mjs",
      "backend/services/stigmer-server/Dockerfile",
      // The server's packaging script, which `make smoke-compose` runs
      // (scripts/lane-triggers.test.mjs fails when it is missing).
      "backend/services/stigmer-server/scripts/bundle-slim.mjs",
      // The runner's model path (ci.all-in-one says why these files).
      "backend/services/runner/src/shared/model-client.ts",
      "backend/services/runner/src/shared/llm-backend.ts",
      "backend/services/runner/src/shared/llm-proxy.ts",
      "Makefile",
      // What the lane sets up and installs from (ci.all-in-one says why).
      ".nvmrc",
      "package.json",
      "package-lock.json",
      ".github/workflows/ci.compose-stack.yaml",
    ],
  },
  "ci.conformance.yaml": {
    paths: [
      "backend/**",
      "test/conformance/**",
      // The shared test machinery the suites import (@stigmer/test-support).
      "test/support/**",
      "apis/**",
      // The journey-agent rule the server reads (`@stigmer/examples/journey`).
      "examples/**",
      // What the lane sets up and installs from (ci.all-in-one says why).
      ".nvmrc",
      "package.json",
      "package-lock.json",
      ".github/workflows/ci.conformance.yaml",
      // The platform MCP handler the server links (`@stigmer/mcp-server/http`), and the client it bundles.
      "mcp-server/**",
      "sdk/typescript/**",
    ],
  },
  "ci.conformance-enterprise.yaml": {
    paths: [
      // What ci.conformance.yaml runs on: the server, the suite, the shared
      // test machinery and the contract.
      "backend/**",
      "test/conformance/**",
      "test/support/**",
      "apis/**",
      // The journey-agent rule the server reads (`@stigmer/examples/journey`).
      "examples/**",
      // Stigmer Enterprise, run from source by the target, and its lockfile.
      "ee/**",
      // What the lane sets up and installs from (ci.all-in-one says why).
      ".nvmrc",
      "package.json",
      "package-lock.json",
      ".github/workflows/ci.conformance-enterprise.yaml",
      // The platform MCP handler the server links (`@stigmer/mcp-server/http`), and the client it bundles.
      "mcp-server/**",
      "sdk/typescript/**",
    ],
  },
  "ci.conformance-execution.yaml": {
    paths: [
      "backend/**",
      "test/conformance/**",
      "test/support/**",
      "apis/**",
      // The journey-agent rule the server reads (`@stigmer/examples/journey`).
      "examples/**",
      // The CLI, run from source: `make install-cli-shim` gives the suites
      // `stigmer`, because memory-enabled executions spawn `stigmer mcp-server`
      // (the workflow says why). Its source holds the Temporal CLI's pin,
      // downloader and the errors it exits with too; the installer is beside it
      // (scripts/lane-triggers.test.mjs fails when any is missing). What the
      // CLI imports by package name (@stigmer/client and the others) is not
      // traced, as that guard's header says, so their changes reach this lane
      // only through the paths above.
      "client-apps/cli/src/**",
      "client-apps/cli/scripts/install-temporal-cli.ts",
      // The tsconfig the shim passes tsx. The guard traces scripts, not
      // configuration, so this one is kept by hand.
      "tsconfig.tsx.json",
      // The Makefile its steps' targets come from (ci.all-in-one says why).
      "Makefile",
      // What the lane sets up and installs from (ci.all-in-one says why).
      ".nvmrc",
      "package.json",
      "package-lock.json",
      ".github/workflows/ci.conformance-execution.yaml",
      // The platform MCP handler the server links (`@stigmer/mcp-server/http`), and the client it bundles.
      "mcp-server/**",
      "sdk/typescript/**",
    ],
  },
  "ci.crate.yaml": {
    paths: [
      "crates/stigmer-runner-host/**",
      "backend/services/runner/src/ipc-protocol.ts",
      "backend/services/runner/src/ipc-protocol-fixtures.ts",
      // The Makefile its steps' targets come from (ci.all-in-one says why).
      "Makefile",
      // The Node version the lane sets up (ci.all-in-one says why).
      ".nvmrc",
      ".github/workflows/ci.crate.yaml",
    ],
  },
  "ci.docs.yaml": {
    paths: [
      "docs/**",
      "site/**",
      "apis/**",
      "tools/codegen/**",
      // The Stigmer resource's definition: gen-operator-docs-check renders
      // its reference page from it, and check-docs-yaml validates every
      // stigmer.ai/v1 example against it.
      "deploy/operator/config/crd/bases/**",
      // check-docs-yaml validates the raw manifests under these
      // authoring surfaces too (Makefile: --authoring-dirs).
      "examples/**",
      "plugins/**",
      "docs-agent/**",
      "client-apps/cli/**",
      "sdk/ink/**",
      "sdk/react-core/**",
      "sdk/react/**",
      // The docs site embeds the Ask AI panel through @stigmer/embed's
      // workspace source, so embed changes can break the site build/tests.
      "sdk/embed/**",
      // The rest of what the site links with `file:` and builds against
      // (scripts/lane-triggers.test.mjs fails when one is missing).
      "sdk/typescript/**",
      "sdk/theme/**",
      "backend/libs/ts/plugin-package/**",
      "backend/libs/ts/eval-runtime/**",
      "backend/libs/ts/session-log/**",
      "backend/libs/ts/tool-vocabulary/**",
      // What the site reads by relative path outside site/ (the same test's
      // relative-read rule fails when one is missing): brand/ from app code,
      // the image script and tests; the blog through its content config; the
      // Getting Started smoke's page parser, which the homepage's snippet
      // test reads the pages with; the visual suite's shown list, its
      // approved pictures and the image budget, which the screens script
      // converts and checks; the docs' examples, which the docs-screens test
      // holds to the pages; and the visual suite's gallery, which the build
      // builds under /gallery/ for the live demos and whose demo list the
      // site reads.
      "brand/**",
      "blog/**",
      "test/install/lib/doc-steps.mjs",
      // doc-steps.mjs builds its Homebrew harness lines from it.
      "scripts/homebrew-lines.mjs",
      "test/visual/src/shown.ts",
      "test/visual/src/docs-examples.ts",
      "test/visual/tests/__shown__/**",
      "test/visual/src/**",
      "test/visual/index.html",
      "test/visual/vite.config.ts",
      "test/visual/package.json",
      "client-apps/web/src/app/fonts/**",
      // The goldens the docs' output fences name outside the paths above:
      // the Claude runner's lines and the server's refusals and
      // /config.json, written by those packages' own tests. The site's
      // docs-output test holds each page's fence to its golden, and fails
      // naming any golden this lane would not rerun for.
      "backend/services/runner/src/activities/execute-claude/__tests__/__goldens__/**",
      "backend/services/stigmer-server/src/domain/run/__tests__/__goldens__/**",
      "backend/services/stigmer-server/src/transport/console/__tests__/__goldens__/**",
      // The rest of what that test reads: the smokes its held-by fences name,
      // which it holds to name their page, and this lane map, which it asks
      // whether each of those files reruns this lane.
      "test/install/smoke-compose.mjs",
      "test/install/smoke-operator.mjs",
      "test/install/smoke-getting-started.mjs",
      "scripts/ci-lanes.mjs",
      // The terminal recordings the site plays: the kit's list and its frames
      // (sdk/ink/** above already holds them; named here as the site's reads).
      "sdk/ink/src/recordings.ts",
      "sdk/ink/src/__tests__/__recordings__/**",
      "test/bundle-budgets.json",
      // The built site's browser suite, which the lane runs against the
      // export it builds, the accessibility policy it judges by, and the
      // body of the action that installs its browser.
      "test/site/**",
      "test/support/src/axe-policy.ts",
      "test/support/package.json",
      "scripts/playwright-chromium.mjs",
      // The resource reference pages import every Python SDK name from
      // `stigmer`, so a change to what the package exports can break them.
      "sdk/python/src/stigmer/__init__.py",
      ".vale.ini",
      ".prettierrc",
      ".lychee.toml",
      "vale/**",
      // Agent guidance: the root and nested AGENTS.md guides, .agents/**, the
      // generated Cursor shims and hook config, and the gate itself (make
      // agents-check). The hook script's own tests run in ci.ts-workspace.
      "AGENTS.md",
      "**/AGENTS.md",
      ".agents/**",
      ".cursor/rules/agents-*.mdc",
      ".cursor/hooks.json",
      "scripts/agents-check.mjs",
      // The Makefile its steps' targets come from (ci.all-in-one says why).
      "Makefile",
      // What the lane sets up and installs from (ci.all-in-one says why).
      ".nvmrc",
      "package.json",
      "package-lock.json",
      ".github/workflows/ci.docs.yaml",
    ],
  },
  "ci.e2e-interactive.yaml": {
    paths: [
      "test/e2e/**",
      // The embedding tutorial, and the page that makes its chat the
      // reader's own on the same app, run these pages as a reader would,
      // read by test/install/lib/doc-steps.mjs, which writes a file without
      // its hidden setup through site/src/lib/snippet-setup.mjs.
      "docs/getting-started/embed-agent.mdx",
      "docs/getting-started/make-the-chat-your-own.mdx",
      "docs/getting-started/quickstart.mdx",
      "test/install/lib/doc-steps.mjs",
      // doc-steps.mjs builds its Homebrew harness lines from it.
      "scripts/homebrew-lines.mjs",
      "site/src/lib/snippet-setup.mjs",
      // The console-login stack shape runs the shared OIDC issuer
      // (test/support's local-oidc-issuer-main) as a process.
      "test/support/**",
      "backend/**",
      "client-apps/web/**",
      "sdk/**",
      "apis/**",
      // The example agents the launcher's first question offers, which the
      // console builds in through @stigmer/react-sdk.
      "examples/**",
      // The Temporal CLI the suites run against: its pin, downloader, installer
      // and the errors it exits with (scripts/lane-triggers.test.mjs fails when
      // one is missing).
      "client-apps/cli/src/local/artifact.ts",
      "client-apps/cli/src/local/temporal/download.ts",
      "client-apps/cli/scripts/install-temporal-cli.ts",
      "client-apps/cli/src/errors/cli-exit-error.ts",
      // The exit-code table those errors read, imported by package name.
      "sdk/typescript/src/exit-code-table.ts",
      // The Chromium every job here installs: .github/actions/playwright-chromium
      // runs it (scripts/lane-triggers.test.mjs fails when it is missing).
      "scripts/playwright-chromium.mjs",
      // The Makefile its steps' targets come from (ci.all-in-one says why).
      "Makefile",
      // What the lane sets up and installs from (ci.all-in-one says why).
      ".nvmrc",
      "package.json",
      "package-lock.json",
      ".github/workflows/ci.e2e-interactive.yaml",
      // The platform MCP handler the server links (`@stigmer/mcp-server/http`), and the client it bundles.
      "mcp-server/**",
    ],
  },
  "ci.first-hour.yaml": {
    // A developer's first hour, sign-up to the agent's first tool call
    // (test/e2e/tests/first-hour): everything ci.e2e-interactive.yaml's
    // stacks run on, and what only this journey walks: the CLI the person
    // signs in and runs with, the coding agents' guide it points at, and
    // the getting-started pages it reads its steps from (the quickstart's
    // Stigmer Cloud tab, the embedding tutorial).
    paths: [
      "test/e2e/**",
      "docs/getting-started/**",
      "test/install/lib/doc-steps.mjs",
      // doc-steps.mjs builds its Homebrew harness lines from it.
      "scripts/homebrew-lines.mjs",
      "site/src/lib/snippet-setup.mjs",
      "client-apps/cli/**",
      "coding-agents/**",
      // The hermetic issuer and the OAuth MCP fixture run as processes from
      // these two packages.
      "test/support/**",
      "test/conformance/src/harness/**",
      "backend/**",
      "client-apps/web/**",
      "sdk/**",
      "apis/**",
      "examples/**",
      "mcp-server/**",
      // The Chromium the job installs (scripts/lane-triggers.test.mjs fails when it is missing).
      "scripts/playwright-chromium.mjs",
      // The Makefile its steps' targets come from (ci.all-in-one says why).
      "Makefile",
      // What the lane sets up and installs from (ci.all-in-one says why).
      ".nvmrc",
      "package.json",
      "package-lock.json",
      ".github/workflows/ci.first-hour.yaml",
    ],
  },
  "ci.docs-snippets.yaml": {
    // Every TypeScript, Go, Python and Java block under docs/ compiles against
    // the SDK it shows, and so do the theme playground's code for every look
    // and the code the console hands a builder for their app, whose writer
    // (sdk/typescript/src/app-handover.ts) `sdk/**` names
    // (scripts/check-docs-snippets.mjs, the UX bar's LIB-04 and SDK-03). It
    // runs on what the blocks are and what they compile against: the docs,
    // every SDK and the stubs beneath them, the generators that write the
    // reference pages' blocks, the gate and its list. A docs-only change pays
    // for four toolchains; stigmer is public, so the minutes cost nothing.
    paths: [
      "docs/**",
      "sdk/**",
      "apis/stubs/**",
      "go.work",
      "go.work.sum",
      "tools/codegen/src/generator/sdk-docs*.ts",
      "tools/codegen/src/generator/sdk-client-*.ts",
      "tools/codegen/src/generator/lang-names.ts",
      "site/scripts/generate-react-sdk-docs/**",
      "site/scripts/generate-react-core-docs/**",
      "site/scripts/generate-ink-sdk-docs/**",
      "site/scripts/generate-theme-docs/**",
      // The split of a block's hidden setup, which the site renders and the
      // gate compiles, and the playground's code with the presets it offers.
      "site/src/lib/snippet-setup.mjs",
      "site/src/lib/theme-snippet.mjs",
      "test/visual/src/live.ts",
      "scripts/check-docs-snippets.mjs",
      "scripts/lib/docs-snippets/**",
      "test/docs-snippets-known-failing.json",
      // The workspace libraries the kits build on, and what decides how
      // `npm run build:libs` builds them (ci.stigmer-server says why).
      "backend/libs/ts/session-log/**",
      "backend/libs/ts/plugin-package/**",
      "backend/libs/ts/tool-vocabulary/**",
      "turbo.json",
      "scripts/turbo-set.mjs",
      "scripts/publish-libs.mjs",
      // The runner's own package, whose types the docs read from its source
      // (scripts/lib/docs-snippets/typescript.mjs).
      "backend/services/runner/src/**",
      "Makefile",
      // What the lane sets up and installs from (ci.all-in-one says why).
      ".nvmrc",
      "package.json",
      "package-lock.json",
      ".github/workflows/ci.docs-snippets.yaml",
    ],
  },
  "ci.ee.yaml": {
    paths: [
      // Stigmer Enterprise, its consumer check and their lockfiles.
      "ee/**",
      // The server it links with `file:` and builds against, and that
      // server's own closure: the packages it links, and the turbo wrapper,
      // task graph and set `make build-ee` builds the libraries through. A
      // change to the open-source server that breaks Enterprise must fail
      // in its own PR.
      "backend/services/stigmer-server/**",
      "apis/stubs/ts/**",
      // The journey-agent rule the server reads (`@stigmer/examples/journey`).
      "examples/**",
      "backend/libs/ts/**",
      "package.json",
      "package-lock.json",
      "turbo.json",
      "scripts/turbo-set.mjs",
      "scripts/publish-libs.mjs",
      // The consumer-install check the lane runs, and the helpers it imports.
      // scripts/lib/ is also imported by the server's bundle-slim.mjs, which
      // bundles the Enterprise image's tree.
      "scripts/verify-consumer-install.mjs",
      "scripts/lib/**",
      // The Enterprise image job runs the server's verify-slim-artifact.mjs
      // and smoke-docker-image.mjs, which import the shared console-lane
      // probe (test/install/lib/stigmer-smoke.mjs; ci.stigmer-server says
      // why: #1087).
      "test/install/lib/**",
      // The hidden-setup split doc-steps.mjs writes a page's files through.
      "site/src/lib/snippet-setup.mjs",
      // The Makefile its build target comes from (ci.all-in-one says why).
      "Makefile",
      // The Node version the lane sets up (ci.all-in-one says why).
      ".nvmrc",
      ".github/workflows/ci.ee.yaml",
      // The platform MCP handler the server links (`@stigmer/mcp-server/http`), and the client it bundles.
      "mcp-server/**",
      "sdk/typescript/**",
    ],
  },
  "ci.go-sdk.yaml": {
    paths: [
      "apis/**",
      "sdk/go/**",
      "tools/codegen/**",
      // The shared turn cases its turn_test.go reads.
      "test/fixtures/turns/**",
      "go.work",
      "go.work.sum",
      // What the lane sets up and installs from (ci.all-in-one says why).
      ".nvmrc",
      "package.json",
      "package-lock.json",
      ".github/workflows/ci.go-sdk.yaml",
    ],
  },
  "ci.homebrew-install.yaml": {
    paths: [
      "scripts/homebrew-lines.mjs",
      "test/install/smoke-homebrew.mjs",
      "test/install/lib/pty-run.py",
      ".github/workflows/ci.homebrew-install.yaml",
    ],
  },
  "ci.install-script.yaml": {
    paths: [
      "site/public/install.sh",
      "test/install/smoke-install-script.mjs",
      ".github/workflows/ci.install-script.yaml",
    ],
  },
  "ci.java-sdk.yaml": {
    paths: [
      "apis/**",
      "sdk/java/**",
      "tools/codegen/**",
      // The shared turn cases its TurnWaiterTest reads.
      "test/fixtures/turns/**",
      // What the lane sets up and installs from (ci.all-in-one says why).
      ".nvmrc",
      "package.json",
      "package-lock.json",
      ".github/workflows/ci.java-sdk.yaml",
    ],
  },
  "ci.libs-install.yaml": {
    // The published TypeScript libraries installed from their packed
    // tarballs (test/install/smoke-libs.mjs): the terminal kit, the React
    // kit, the embed and the design tokens, and the @stigmer/* closure the
    // pack carries with them (the core SDK, the React conversation core,
    // session-log, tool-vocabulary, plugin-package, eval-runtime, and
    // @stigmer/apis built from apis/).
    // Each one's sources, manifest and build config decide what its tarball
    // ships, and the React kit's styles and the embed's loader are built by
    // their own build steps.
    paths: [
      "sdk/typescript/src/**",
      "sdk/typescript/package.json",
      "sdk/typescript/tsconfig.json",
      "sdk/typescript/tsconfig.build.json",
      "sdk/theme/src/**",
      "sdk/theme/package.json",
      "sdk/theme/tsconfig.json",
      "sdk/theme/tsconfig.build.json",
      "sdk/react-core/src/**",
      "sdk/react-core/package.json",
      "sdk/react-core/tsconfig.json",
      "sdk/react-core/tsconfig.build.json",
      "sdk/react/src/**",
      "sdk/react/package.json",
      "sdk/react/tsconfig.json",
      "sdk/react/tsconfig.build.json",
      "sdk/embed/src/**",
      "sdk/embed/package.json",
      "sdk/embed/tsconfig.json",
      "sdk/embed/tsconfig.build.json",
      "sdk/ink/src/**",
      "sdk/ink/package.json",
      "sdk/ink/tsconfig.json",
      "sdk/ink/tsconfig.build.json",
      "backend/libs/ts/session-log/src/**",
      "backend/libs/ts/session-log/package.json",
      "backend/libs/ts/session-log/tsconfig.json",
      "backend/libs/ts/session-log/tsconfig.build.json",
      "backend/libs/ts/tool-vocabulary/src/**",
      "backend/libs/ts/tool-vocabulary/package.json",
      "backend/libs/ts/tool-vocabulary/tsconfig.json",
      "backend/libs/ts/tool-vocabulary/tsconfig.build.json",
      // @stigmer/examples, which the React kit reads its example agents from;
      // its build checks the generated list against the folders first.
      "examples/**",
      "backend/libs/ts/plugin-package/src/**",
      "backend/libs/ts/plugin-package/package.json",
      "backend/libs/ts/plugin-package/tsconfig.json",
      "backend/libs/ts/plugin-package/tsconfig.build.json",
      "backend/libs/ts/eval-runtime/src/**",
      "backend/libs/ts/eval-runtime/package.json",
      "backend/libs/ts/eval-runtime/tsconfig.json",
      "backend/libs/ts/eval-runtime/tsconfig.build.json",
      "sdk/react/scripts/build-styles.ts",
      "sdk/embed/vite.config.ts",
      "apis/**",
      "scripts/publish-libs.mjs",
      "test/install/smoke-libs.mjs",
      // The size budgets the same lane holds (test/install/smoke-budgets.mjs),
      // which bundle the kit with the locked Vite and read these ceilings.
      "test/install/smoke-budgets.mjs",
      "test/bundle-budgets.json",
      "test/install/lib/**",
      // The hidden-setup split doc-steps.mjs writes a page's files through.
      "site/src/lib/snippet-setup.mjs",
      // build-libs builds through turbo's task graph.
      "turbo.json",
      "scripts/turbo-set.mjs",
      // The Makefile its steps' targets come from (ci.all-in-one says why).
      "Makefile",
      // What the lane sets up and installs from (ci.all-in-one says why).
      ".nvmrc",
      "package.json",
      "package-lock.json",
      ".github/workflows/ci.libs-install.yaml",
    ],
  },
  "ci.operator.yaml": {
    paths: [
      "deploy/operator/**",
      "deploy/helm/stigmer-operator/**",
      // The byo profile's stand-in Postgres and Temporal.
      "test/install/fixtures/**",
      // The parity test reads the compose file: a compose-only change must
      // run it, or the drift it exists to catch merges green.
      "docker-compose.yml",
      "test/install/smoke-operator.mjs",
      // The page whose Ready row the bundled profile holds to what
      // `kubectl get stigmer` prints: a page edit that changes the row must
      // run the lane that would show it.
      "docs/guides/self-hosting/kubernetes.mdx",
      "scripts/lib/**",
      // The install layer's drivers and probes, and the two test/support
      // modules it loads (the fake model and its wire); the rest of
      // test/support is the contract and e2e suites' machinery.
      "test/install/lib/**",
      // doc-steps.mjs builds its Homebrew harness lines from it.
      "scripts/homebrew-lines.mjs",
      // The hidden-setup split doc-steps.mjs writes a page's files through.
      "site/src/lib/snippet-setup.mjs",
      "test/support/src/fake-llm-upstream.ts",
      "test/support/src/llm-wire.ts",
      // The kind gate builds the compose-runner image, which installs the
      // CLI tarballs these two stage (ci.compose-stack lists them too).
      "scripts/stage-compose-runner-cli.mjs",
      "scripts/publish-libs.mjs",
      // The compose-runner image itself, and the start script its CMD runs.
      "backend/services/runner/Dockerfile.sandbox",
      "backend/services/runner/layer/**",
      // The runner image bundles the slim runner artifact in its build
      // (Dockerfile.sandbox's builder stage runs build:slim), so the
      // bundler, the native-bridge shim it aliases and the attach rule it
      // imports are what the image contains.
      "backend/services/runner/scripts/bundle-slim.mjs",
      "backend/services/runner/scripts/claude-engine-pin.mjs",
      "backend/services/runner/scripts/core-bridge-shim.cjs",
      "backend/services/runner/scripts/attach-graph-rule.mjs",
      // The server's packaging script, which `make smoke-operator` runs
      // (scripts/lane-triggers.test.mjs fails when it is missing).
      "backend/services/stigmer-server/scripts/bundle-slim.mjs",
      // The runner's model path (ci.all-in-one says why these files).
      "backend/services/runner/src/shared/model-client.ts",
      "backend/services/runner/src/shared/llm-backend.ts",
      "backend/services/runner/src/shared/llm-proxy.ts",
      // The bucket profile proves the server's artifact lane and the
      // runner's side of it end to end, through a real bucket.
      "backend/services/stigmer-server/src/artifactstorage/**",
      "backend/services/runner/src/shared/artifact-storage.ts",
      "backend/services/runner/src/shared/run-credential-store.ts",
      // The exposed profile proves the runner's key at boot, the issuer
      // discovered in-cluster and the CLI's sign-ins against the bundled
      // sign-in.
      "backend/services/stigmer-server/src/boot/runner-key.ts",
      "backend/services/stigmer-server/src/identity/**",
      "client-apps/cli/src/auth/**",
      // The agent-sandbox profile proves the server's agent-sandbox driver
      // in the cluster, as the operator configures it.
      "backend/services/stigmer-server/src/sandbox/agent-sandbox/**",
      "backend/services/stigmer-server/src/sandbox/provisioner.ts",
      // The substrate profile proves the server's Substrate driver in the
      // cluster and the health status the operator waits on.
      "backend/services/stigmer-server/src/sandbox/substrate/**",
      "backend/services/stigmer-server/src/transport/health.ts",
      // The bundled profile proves the server's first database connection
      // through the bundled Postgres's NetworkPolicy, on amd64 and arm64:
      // a new pod is admitted asynchronously, and the store waits for it.
      "backend/services/stigmer-server/src/store/postgres/pool.ts",
      "backend/services/stigmer-server/src/store/postgres/store.ts",
      "Makefile",
      ".nvmrc",
      "package.json",
      "package-lock.json",
      ".github/workflows/ci.operator.yaml",
    ],
  },
  "ci.example-shop.yaml": {
    paths: [
      // The shop itself, which installs on its own from its package.json.
      "examples/apps/order-desk/shop/**",
      // The Makefile its step's target comes from (ci.all-in-one says why).
      "Makefile",
      // What the lane sets up (ci.all-in-one says why).
      ".nvmrc",
      ".github/workflows/ci.example-shop.yaml",
    ],
  },
  "ci.plugins-static.yaml": {
    paths: [
      "plugins/**",
      "backend/libs/ts/plugin-package/**",
      "backend/libs/ts/eval-runtime/**",
      // The Makefile its steps' targets come from (ci.all-in-one says why).
      "Makefile",
      // What the lane sets up and installs from (ci.all-in-one says why).
      ".nvmrc",
      "package.json",
      "package-lock.json",
      ".github/workflows/ci.plugins-static.yaml",
    ],
  },
  "ci.proto-breaking.yaml": {
    // Compares apis/ with `main`; in the merge queue that is the queue's base.
    paths: ["apis/**", ".github/workflows/ci.proto-breaking.yaml"],
  },
  "ci.runner.yaml": {
    paths: [
      "backend/services/runner/**",
      // The wire mock the Claude adapter's tests drive its engine against (a file: link).
      "test/support/**",
      // Its as-root job runs the start script's suite.
      "scripts/runner-layer-start.test.mjs",
      "apis/stubs/ts/**",
      "backend/libs/ts/**",
      // `make build-runner-deps` goes through the root `build:runner-deps`
      // script: the turbo wrapper, its task graph and the set it resolves
      // from. A change to any of them must exercise this lane (2026-09-11:
      // a merge reached main without this lane running).
      "package.json",
      "package-lock.json",
      "turbo.json",
      "scripts/turbo-set.mjs",
      "scripts/publish-libs.mjs",
      // scripts/lib/ is imported by this package's bundle-slim.mjs
      // (source-map-pragma.mjs, the slim packages' source-map rule), so a
      // change there must run this gate in its own PR (#1087).
      "scripts/lib/**",
      // The server's sandbox-name derivation: the runner's attach waiter
      // derives the same name, and src/attach/__tests__/push.test.ts loads
      // this file and compares the two, so a server-only change to it must
      // run this lane too.
      "backend/services/stigmer-server/src/sandbox/naming.ts",
      // The server's copy of the runner's secret names, which the same test
      // compares with the runner's list.
      "backend/services/stigmer-server/src/sandbox/runner-secret-names.ts",
      // The server's bundled model registry: the live tests' helper
      // (src/__test-utils__/real-model-registry.ts) reads it by repository
      // path, and its test fails the day the file moves or changes shape, so
      // a server-only change to it (a `make sync-model-registry` commit)
      // must run this lane too.
      "backend/services/stigmer-server/src/modelcatalog/data/model-registry.json",
      "Makefile",
      // The Node version the lane sets up (ci.all-in-one says why).
      ".nvmrc",
      ".github/workflows/ci.runner.yaml",
    ],
  },
  "ci.sdk-quickstarts.yaml": {
    // The Go, Python and Java quick starts run as written on `stigmer up`
    // (test/install/smoke-sdk-quickstarts.mjs, the UX bar's SDK-01). A server
    // or CLI change does not run it, to keep three toolchains off every such
    // pull request: a server rule that refuses what a quick start sends is
    // caught by the next SDK change or a dispatched run, not by the server's
    // own pull request. The shared turn cases hold the readers. The token
    // routes the console hands a builder run here too (the UX bar's CON-10),
    // on a server that signs its callers in: their writer, the client their
    // setup calls through, and the test/support modules that server and its
    // issuer come from.
    paths: [
      "sdk/typescript/src/app-handover.ts",
      "sdk/typescript/src/node.ts",
      "test/support/src/local-oidc-issuer.ts",
      "test/support/src/jwt.ts",
      "test/support/src/server-process.ts",
      "test/support/src/child-process.ts",
      "test/support/src/ports.ts",
      "test/support/src/ts-build.ts",
      "sdk/go/**",
      "sdk/python/**",
      "sdk/java/**",
      "apis/stubs/go/**",
      "apis/stubs/python/**",
      "apis/stubs/java/**",
      "go.work",
      "go.work.sum",
      "test/fixtures/turns/**",
      "test/install/smoke-sdk-quickstarts.mjs",
      // The install layer's drivers and probes, and the two test/support
      // modules it loads (the fake model and its wire).
      "test/install/lib/**",
      // The hidden-setup split doc-steps.mjs writes a page's files through.
      "site/src/lib/snippet-setup.mjs",
      "test/support/src/fake-llm-upstream.ts",
      "test/support/src/llm-wire.ts",
      "scripts/publish-standalone.mjs",
      // The slim bundles `stigmer up` from source stages (ci.cli-up says
      // why), and the shared helpers the bundlers import.
      "scripts/lib/**",
      "backend/services/runner/scripts/bundle-slim.mjs",
      "backend/services/runner/scripts/claude-engine-pin.mjs",
      "backend/services/stigmer-server/scripts/bundle-slim.mjs",
      "Makefile",
      // What the lane sets up and installs from (ci.all-in-one says why).
      ".nvmrc",
      "package.json",
      "package-lock.json",
      ".github/workflows/ci.sdk-quickstarts.yaml",
    ],
  },
  "ci.stigmer-server.yaml": {
    paths: [
      "backend/services/stigmer-server/**",
      // The packages the server links with `file:` and builds against.
      "apis/stubs/ts/**",
      // The journey-agent rule the server reads (`@stigmer/examples/journey`).
      "examples/**",
      "backend/libs/ts/**",
      // `npm run build:runner-deps` is the turbo wrapper, its task graph and
      // the set it resolves from. A change to any of them changes what this
      // lane builds, so it must run here in its own PR.
      "package.json",
      "package-lock.json",
      "turbo.json",
      "scripts/turbo-set.mjs",
      "scripts/publish-libs.mjs",
      "client-apps/web/nginx.conf",
      // scripts/lib/ and test/install/lib/ are imported by this package's own
      // scripts: bundle-slim.mjs (source-map-pragma.mjs) and
      // verify-slim-artifact.mjs / smoke-docker-image.mjs (stigmer-smoke.mjs,
      // the shared console-lane probe). A change there must run this gate in
      // its own PR (#1087: the probe's contract moved and this lane went red on
      // main).
      "scripts/lib/**",
      "test/install/lib/**",
      // The hidden-setup split doc-steps.mjs writes a page's files through.
      "site/src/lib/snippet-setup.mjs",
      "scripts/verify-static-export-routes.mjs",
      "test/extension-consumer/**",
      "Makefile",
      // The Node version the lane sets up (ci.all-in-one says why).
      ".nvmrc",
      ".github/workflows/ci.stigmer-server.yaml",
      // The platform MCP handler the server links (`@stigmer/mcp-server/http`), and the client it bundles.
      "mcp-server/**",
      "sdk/typescript/**",
    ],
  },
  "ci.ts-workspace.yaml": {
    // turbo-affected.mjs chooses the packages inside the lane.
    always: true,
  },
  "ci.upgrade-rehearsal.yaml": {
    // Each install moved from the newest release to this change by its
    // guide's procedure (test/install/rehearse-upgrade.mjs): the changes that can
    // break what the last release stored, or the way a user upgrades.
    paths: [
      // Both engines' migrations and the row code that reads what they hold:
      // a changed read can lose the last release's rows as surely as a
      // migration can.
      "backend/services/stigmer-server/src/store/**",
      // The artifacts it rehearses; the operator has no release to
      // rehearse from yet.
      "deploy/all-in-one/**",
      "deploy/runner-layer/**",
      "docker-compose.yml",
      ".env.example",
      // The CLI's runtime acquisition and `up`: how its upgrade happens.
      "client-apps/cli/src/local/**",
      "client-apps/cli/src/commands/up.ts",
      "test/install/rehearse-upgrade.mjs",
      "scripts/lib/**",
      // The install layer's drivers and probes, and the two test/support
      // modules it loads (the fake model and its wire); the rest of
      // test/support is the contract and e2e suites' machinery.
      "test/install/lib/**",
      // The hidden-setup split doc-steps.mjs writes a page's files through.
      "site/src/lib/snippet-setup.mjs",
      "test/support/src/fake-llm-upstream.ts",
      "test/support/src/llm-wire.ts",
      "scripts/publish-standalone.mjs",
      "scripts/stage-all-in-one.mjs",
      "scripts/stage-compose-runner-cli.mjs",
      // The images' users and data paths decide whether a volume the last
      // release wrote is still readable after the upgrade.
      "backend/services/stigmer-server/Dockerfile",
      "backend/services/runner/Dockerfile.sandbox",
      // The runner image's launch command (its CMD): a change to it is a
      // change to how the runner starts.
      "backend/services/runner/layer/**",
      // The runner image bundles the slim runner artifact in its build
      // (Dockerfile.sandbox's builder stage runs build:slim), so the
      // bundler, the native-bridge shim it aliases and the attach rule it
      // imports are what the image contains.
      "backend/services/runner/scripts/bundle-slim.mjs",
      "backend/services/runner/scripts/claude-engine-pin.mjs",
      "backend/services/runner/src/activities/execute-claude/engine-fetch.ts",
      "backend/services/runner/src/activities/execute-claude/engine-home.ts",
      "backend/services/runner/src/shared/agent-identity.ts",
      "backend/libs/ts/artifact-fetch/**",
      "backend/services/runner/scripts/core-bridge-shim.cjs",
      "backend/services/runner/scripts/attach-graph-rule.mjs",
      // The server's packaging script, which the compose and CLI
      // rehearsals run (scripts/lane-triggers.test.mjs fails when it is missing).
      "backend/services/stigmer-server/scripts/bundle-slim.mjs",
      "Makefile",
      // What the lane sets up and installs from (ci.all-in-one says why).
      ".nvmrc",
      "package.json",
      "package-lock.json",
      ".github/workflows/ci.upgrade-rehearsal.yaml",
    ],
  },
  "ci.workflows.yaml": {
    // zizmor audits everything under .github: the workflows, the composite
    // actions, dependabot.yml and zizmor.yml, its own configuration.
    paths: [".github/**"],
  },
};

/** A change to any of these could change the gate itself, so every lane runs. */
export const EVERY_LANE = [
  ".github/workflows/ci.gate.yaml",
  "scripts/ci-lanes.mjs",
  ".github/actions/**",
];

/** The jobs in ci.gate.yaml that are not lanes and that `Gate` needs to have passed. */
export const GATE_JOBS = ["coverage"];

/**
 * The lanes whose jobs run a package's own suite with coverage and upload it
 * (`coverage-*` artifacts): exactly what the `coverage` job needs besides the
 * selection, held to it by scripts/ci-coverage.test.mjs.
 */
export const COVERAGE_LANES = [
  "ci.authorization-model.yaml",
  "ci.conformance.yaml",
  "ci.docs.yaml",
  "ci.ee.yaml",
  "ci.go-sdk.yaml",
  "ci.runner.yaml",
  "ci.stigmer-server.yaml",
  "ci.ts-workspace.yaml",
];

/** `ci.runner.yaml` -> `runner`: the lane's job id in ci.gate.yaml and its output name. */
export function laneId(file) {
  return file.replace(/^ci\./, "").replace(/\.ya?ml$/, "");
}

/**
 * Which lanes run. `changedFiles` is null when no base could be read.
 * Returns `{ lanes: { <id>: boolean }, every: <reason> | null, measure:
 * <reason> | null }`, `measure` saying why every coverage lane runs.
 */
export function selectLanes({ event, changedFiles }) {
  let every = null;
  const measure = changedFiles?.includes(COVERAGE_FLOORS)
    ? `the coverage floors changed (${COVERAGE_FLOORS}): every lane that measures a package runs, so each moved floor is judged`
    : null;
  if (event === "workflow_dispatch") {
    every = "workflow_dispatch: a manual run runs every lane";
  } else if (changedFiles === null) {
    every = "no base to compare with";
  } else {
    const hits = changedFiles.filter((file) =>
      EVERY_LANE.some((glob) => matchesGlob(glob, file)),
    );
    if (hits.length > 0) every = `the gate itself changed: ${hits.join(", ")}`;
  }
  const lanes = {};
  for (const [file, lane] of Object.entries(LANES)) {
    lanes[laneId(file)] =
      every !== null ||
      lane.always === true ||
      (measure !== null && COVERAGE_LANES.includes(file)) ||
      changedFiles.some((changed) =>
        lane.paths.some((glob) => matchesGlob(glob, changed)),
      );
  }
  return { lanes, every, measure };
}

/**
 * The gate's verdict from its `needs` context: `{ ok, lines }`, one line per
 * lane and per gate job, plus the selection's own.
 */
export function verdict(needs) {
  const lines = [];
  let ok = true;
  const fail = (line) => {
    ok = false;
    lines.push(`FAIL ${line}`);
  };
  const selection = needs.lanes;
  if (selection?.result !== "success") {
    fail(`lanes: the selection did not succeed (${selection?.result ?? "absent"})`);
    return { ok, lines };
  }
  lines.push("ok   lanes: selection succeeded");
  for (const file of Object.keys(LANES)) {
    const id = laneId(file);
    const selected = selection.outputs?.[id];
    const result = needs[id]?.result;
    if (selected !== "true" && selected !== "false") {
      fail(`${id}: the selection gave no answer (${JSON.stringify(selected)})`);
    } else if (result === undefined) {
      fail(`${id}: not among Gate's needs`);
    } else if (selected === "true" && result !== "success") {
      fail(`${id}: needed, and ${result}`);
    } else if (selected === "false" && result !== "skipped") {
      fail(`${id}: not needed, yet ${result}`);
    } else {
      lines.push(`ok   ${id}: ${selected === "true" ? "needed, passed" : "not needed"}`);
    }
  }
  for (const id of GATE_JOBS) {
    const result = needs[id]?.result;
    if (result === undefined) fail(`${id}: not among Gate's needs`);
    else if (result !== "success") fail(`${id}: ${result}`);
    else lines.push(`ok   ${id}: passed`);
  }
  return { ok, lines };
}

function parseFlags(argv) {
  const flags = { command: "select" };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "verdict" && i === 0) {
      flags.command = "verdict";
      continue;
    }
    const [key, inline] = arg.split("=", 2);
    if (key !== "--base" && key !== "--head") {
      throw new Error(`ci-lanes: unknown argument "${arg}"`);
    }
    const value = inline ?? argv[++i];
    if (!value) throw new Error(`ci-lanes: ${key} needs a ref`);
    flags[key.slice(2)] = value;
  }
  return flags;
}

/**
 * The selection's step summary: the range, then the lanes it needs and why,
 * the reason every coverage lane runs included, so a reader sees why a change
 * to the floors alone ran them.
 */
export function selectionSummary({ range, changedFiles, lanes, every, measure }) {
  const needed = Object.entries(lanes).filter(([, run]) => run).map(([id]) => `\`${id}\``);
  return [
    "### Lanes this change needs",
    "",
    `Base \`${range.base ?? "(none)"}\` (${range.source}), head \`${range.head}\`, ${changedFiles?.length ?? "?"} changed file(s).`,
    "",
    every ? `**Every lane**: ${every}.` : `${needed.length} lane(s): ${needed.join(", ") || "none"}.`,
    ...(measure && !every ? ["", `**Every coverage lane**: ${measure}.`] : []),
  ].join("\n");
}

function select(flags, env) {
  const range = resolveRange(env, flags);
  const changedFiles =
    range.base === null ? null : changedFilesSince(range.base, range.head);
  if (range.base !== null && changedFiles === null) {
    throw new Error(`ci-lanes: git could not compare ${range.base} with ${range.head}`);
  }
  const { lanes, every, measure } = selectLanes({ event: env.GITHUB_EVENT_NAME, changedFiles });
  const lines = Object.entries(lanes).map(([id, run]) => `${id}=${run}`);
  console.log(lines.join("\n"));
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, lines.join("\n") + "\n");
  const summary = selectionSummary({ range, changedFiles, lanes, every, measure });
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, summary + "\n");
  else console.log("\n" + summary);
  return 0;
}

function judge(env) {
  if (!env.GATE_NEEDS) throw new Error("ci-lanes verdict: GATE_NEEDS (toJSON(needs)) is unset");
  const { ok, lines } = verdict(JSON.parse(env.GATE_NEEDS));
  console.log(lines.join("\n"));
  if (env.GITHUB_STEP_SUMMARY) {
    appendFileSync(
      env.GITHUB_STEP_SUMMARY,
      ["### Gate", "", ok ? "Every lane this change needs passed." : "**Red.**", "", "```", ...lines, "```", ""].join("\n"),
    );
  }
  return ok ? 0 : 1;
}

function main(argv, env) {
  const flags = parseFlags(argv);
  return flags.command === "verdict" ? judge(env) : select(flags, env);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exit(main(process.argv.slice(2), process.env));
  } catch (error) {
    console.error(error.message);
    process.exit(2);
  }
}
