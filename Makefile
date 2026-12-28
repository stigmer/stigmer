bump ?= patch

# The Go module set has one home: go.work. Every Go target below loops over
# this list, so it is derived from go.work at use time rather than kept by
# hand — the hand-kept list drifted before (four entries while go.work held
# eight), and a module missing here is a module
# no gate compiles. `go list -m` in workspace mode prints exactly the `use`
# modules; the result is made repo-relative so the per-module echo lines read
# `apis/stubs/go`, not an absolute path. Recursively expanded (`=`) on purpose:
# it is evaluated only by a target that references it, so `make help` or a
# web-only target on a machine without Go never runs `go`. When the list comes
# back empty the guard stops make with a real message instead of letting a
# `for` loop over nothing pass as green.
GO_MODULES = $(or $(patsubst $(CURDIR)/%,%,$(shell go list -m -f '{{.Dir}}' 2>/dev/null)),$(error go.work yielded no Go modules — is Go installed? run: go list -m))

RUNNER_DIR := backend/services/runner
SERVER_DIR := backend/services/stigmer-server
EE_DIR := ee/server

# Prettier renders formatting VERDICTS (format-docs-check, the gen-*-docs-check
# freshness gates), so it must always run at the version package-lock.json pins.
# Bare `npx prettier` is nondeterministic: when no node_modules exists on the
# directory walk-up path (a fresh worktree outside this checkout, a machine
# that never ran `npm install`), npx silently downloads the LATEST release —
# and prettier releases change markdown formatting, so the same bytes pass on
# one machine and fail on another (oss#531). Invoke the installed binary
# directly, and fail loudly when it is missing instead of letting npx guess.
PRETTIER := node_modules/.bin/prettier
PRETTIER_GUARD := test -x $(PRETTIER) || { echo "error: $(PRETTIER) not found — run 'npm install' at the repo root (prettier must run at the version package-lock.json pins)"; exit 1; }

.DEFAULT_GOAL := help

# ─── Help ─────────────────────────────────────

.PHONY: help
help: ## Show available targets
	@awk 'BEGIN {FS = ":.*?## "} /^[a-zA-Z0-9_-]+:.*?## / {printf "  \033[36m%-24s\033[0m %s\n", $$1, $$2}' $(MAKEFILE_LIST)

# ─── Setup ────────────────────────────────────

VALE_VERSION ?= 3.9.5

.PHONY: setup bootstrap-runner install-vale
setup: ## Install all dependencies (one-time)
	@for mod in $(GO_MODULES); do \
		echo "go mod download  $$mod"; \
		(cd $$mod && go mod download) || exit 1; \
	done
	@if command -v pre-commit >/dev/null 2>&1; then \
		pre-commit install && echo "pre-commit hooks installed"; \
	else \
		echo "tip: brew install pre-commit for git hook support"; \
	fi
	@echo ""
	@echo "--- git hooks (husky) ---"
	@npm install && echo "husky pre-commit hooks installed"
	@echo ""
	@echo "--- docs toolchain ---"
	@$(MAKE) install-vale
	@command -v lychee >/dev/null 2>&1 || { echo "error: lychee not found — brew install lychee"; exit 1; }
	@vale sync && echo "vale packages synced"
	@echo ""
	@echo "--- runner (TypeScript) ---"
	@$(MAKE) bootstrap-runner

install-vale: ## Install Vale prose linter (auto-detects OS)
	@if command -v vale >/dev/null 2>&1; then \
		echo "vale already installed: $$(vale --version)"; \
	else \
		OS=$$(uname -s); \
		case $$OS in \
			Darwin) \
				echo "installing vale via Homebrew..."; \
				brew install vale; \
				;; \
			Linux) \
				ARCH=$$(uname -m); \
				case $$ARCH in \
					x86_64)  VALE_ARCH="64-bit" ;; \
					aarch64|arm64) VALE_ARCH="arm64" ;; \
					*) echo "error: unsupported architecture $$ARCH"; exit 1 ;; \
				esac; \
				echo "installing vale v$(VALE_VERSION) for Linux ($$VALE_ARCH)..."; \
				curl -sSfL "https://github.com/errata-ai/vale/releases/download/v$(VALE_VERSION)/vale_$(VALE_VERSION)_Linux_$$VALE_ARCH.tar.gz" \
					| sudo tar xz -C /usr/local/bin vale; \
				;; \
			*) \
				echo "error: unsupported OS '$$OS'"; \
				echo "install vale manually: https://vale.sh/docs/install"; \
				exit 1; \
				;; \
		esac; \
		echo "vale installed: $$(vale --version)"; \
	fi

# ─── Build ────────────────────────────────────

.PHONY: build build-java-protos build-java-sdk build-runner build-runner-slim build-server protos codegen build-ts-stubs build-libs gen-sdk-docs gen-proto-sdk-docs gen-react-sdk-docs gen-ink-sdk-docs gen-theme-docs gen-operator-docs gen-operator-docs-check gen-sdk-docs-check gen-proto-sdk-docs-check gen-react-sdk-docs-check gen-ink-sdk-docs-check gen-theme-docs-check gen-ipc-fixtures gen-ipc-fixtures-check stubs-internal-check gen-authorization-model gen-authorization-model-check gen-substrate-stubs gen-substrate-stubs-check gen-runner-turn-stubs gen-runner-turn-stubs-check
build: build-libs build-web verify-desktop docs-build build-java-sdk build-runner build-server ## Build all project artifacts
	@echo ""
	@echo "built: the server ($(SERVER_DIR)/dist) and runner (the CLI ships as the @stigmer/cli npm package)"

build-java-protos: ## Install Java proto stubs to local Maven repo
	@echo "mvn install  apis/stubs/java"
	@cd apis/stubs/java && mvn install -q

build-java-sdk: build-java-protos ## Compile Java SDK
	$(MAKE) -C sdk/java build

# Root workspace deps — reinstall only when the root manifest changes.
# Provides the hoisted toolchain (e.g. typescript) used to build proto stubs.
node_modules: package.json
	@echo "npm install  (root workspace deps)"
	@npm install
	@touch node_modules

# The runner is NOT an npm workspace (see root package.json), so its deps
# install independently. Reinstall only when the runner manifest changes.
$(RUNNER_DIR)/node_modules: $(RUNNER_DIR)/package.json
	@echo "npm install  $(RUNNER_DIR)"
	@cd $(RUNNER_DIR) && npm install
	@touch $(RUNNER_DIR)/node_modules

bootstrap-runner: node_modules build-ts-stubs $(RUNNER_DIR)/node_modules ## One-shot prep for the TS runner (proto stubs + deps)
	@echo "runner ready: @stigmer/apis dist built + $(RUNNER_DIR) deps installed"

build-runner: build-ts-stubs $(RUNNER_DIR)/node_modules ## Compile unified runner (TypeScript)
	@echo "build    $(RUNNER_DIR)"
	@cd $(RUNNER_DIR) && npm run build

build-runner-slim: build-runner ## Build the slim embedding artifact (dist-slim/, see stigmer/stigmer#170)
	@echo "bundle   $(RUNNER_DIR)/dist-slim"
	@cd $(RUNNER_DIR) && node scripts/bundle-slim.mjs

# The TS server follows the runner's standalone-package model: own lockfile,
# file:-linked @stigmer/apis, NOT an npm workspace.
$(SERVER_DIR)/node_modules: $(SERVER_DIR)/package.json
	@echo "npm install  $(SERVER_DIR)"
	@cd $(SERVER_DIR) && npm install
	@touch $(SERVER_DIR)/node_modules

# site/ is a yarn 4 project with its own lockfile, outside the npm workspace;
# site/Makefile's `deps` is its install. Every root target that runs a site
# script depends on this, so a fresh worktree needs no hand-run yarn install.
# Phony, not a node_modules file target: the install can rewrite site/yarn.lock
# (the file: hash note above `check`), which would leave such a target always
# stale or never.
.PHONY: site-deps
site-deps:
	$(MAKE) -C site deps

build-server: build-ts-stubs $(SERVER_DIR)/node_modules ## Compile the TypeScript server
	@echo "build    $(SERVER_DIR)"
	@cd $(SERVER_DIR) && npm run build

# Stigmer Enterprise (ee/, under its own license) is a standalone package in
# the server's model: own lockfile, the server and its libraries linked with
# file:. It compiles against the server's dist, so the server builds first.
$(EE_DIR)/node_modules: $(EE_DIR)/package.json
	@echo "npm install  $(EE_DIR)"
	@cd $(EE_DIR) && npm install
	@touch $(EE_DIR)/node_modules

.PHONY: build-ee
build-ee: build-server $(EE_DIR)/node_modules ## Compile Stigmer Enterprise (ee/server) against the built server
	@echo "build    $(EE_DIR)"
	@cd $(EE_DIR) && npm run build

protos: ## Generate protocol buffer stubs and SDK client code
	$(MAKE) -C apis build
	$(MAKE) -C sdk/go codegen
	$(MAKE) -C mcp-server codegen
	$(MAKE) -C sdk/typescript codegen
	$(MAKE) -C sdk/python codegen
	$(MAKE) -C sdk/java codegen

gen-sdk-docs: gen-proto-sdk-docs gen-react-sdk-docs gen-ink-sdk-docs gen-theme-docs gen-cli-docs gen-operator-docs ## Generate all SDK reference docs

gen-proto-sdk-docs: ## Generate SDK resource docs from proto schemas
	@test -x node_modules/.bin/tsx || { echo "error: node_modules/.bin/tsx not found — run 'npm install' at the repo root"; exit 1; }
	@npm run build -w @stigmer/apis --silent
	node_modules/.bin/tsx tools/codegen/src/generator/main.ts --target=sdk-docs \
		--schema-dir tools/codegen/schemas --output-dir docs/sdk/resources --apis-dir apis

# Source of truth for the model registry is the cloud platform's database
# (a baseline plus ledger-derived overrides, served publicly). The bundled
# copy here is a build-time snapshot: the server prefers a live refresh from
# the same endpoint at runtime (see src/modelcatalog/model-registry-store.ts), so this
# target is a convenience that keeps the offline fallback reasonably fresh;
# correctness does not depend on it.
MODEL_REGISTRY_UPSTREAM ?= https://api.stigmer.ai

MODEL_REGISTRY_DATA := $(SERVER_DIR)/src/modelcatalog/data

sync-model-registry: ## Refresh the bundled model-registry.json snapshot from the public cloud endpoint
	@curl -fsSL "$(MODEL_REGISTRY_UPSTREAM)/api/v1/public/model-registry" \
		-o $(MODEL_REGISTRY_DATA)/model-registry.json.tmp \
		|| { echo "error: could not fetch $(MODEL_REGISTRY_UPSTREAM)/api/v1/public/model-registry"; \
		     rm -f $(MODEL_REGISTRY_DATA)/model-registry.json.tmp; \
		     exit 1; }
	@mv $(MODEL_REGISTRY_DATA)/model-registry.json.tmp \
		$(MODEL_REGISTRY_DATA)/model-registry.json
	@echo "✓ model-registry.json snapshot refreshed from $(MODEL_REGISTRY_UPSTREAM)"

# The authorization model: its source is the modular OpenFGA model under
# $(SERVER_DIR)/fga/model, compiled by OpenFGA's own parser into the one
# JSON file the server evaluates, the engine suites test and every edition
# applies (fga/model/README.md states the file's contract). The check
# compiles in memory and compares with the committed bytes.
AUTHZ_MODEL_DIR := $(SERVER_DIR)/fga/model
AUTHZ_MODEL_JSON := $(SERVER_DIR)/src/authorization/model/data/authorization-model.json

gen-authorization-model: ## Compile the authorization model's .fga files into the server's OpenFGA JSON
	@test -x node_modules/.bin/tsx || { echo "error: node_modules/.bin/tsx not found — run 'npm install' at the repo root"; exit 1; }
	@node_modules/.bin/tsx tools/codegen/src/authorization-model/main.ts \
		--model-dir $(AUTHZ_MODEL_DIR) --out $(AUTHZ_MODEL_JSON)

gen-authorization-model-check: ## Verify the authorization model JSON is up to date with its .fga files (CI)
	@test -x node_modules/.bin/tsx || { echo "error: node_modules/.bin/tsx not found — run 'npm install' at the repo root"; exit 1; }
	@node_modules/.bin/tsx tools/codegen/src/authorization-model/main.ts \
		--model-dir $(AUTHZ_MODEL_DIR) --out $(AUTHZ_MODEL_JSON) --check

gen-substrate-stubs: ## Generate the substrate sandbox driver's Agent Substrate API stubs (server-private, from the tag in its buf.gen.substrate.yaml)
	cd $(SERVER_DIR) && buf generate --template buf.gen.substrate.yaml -o src/sandbox/substrate

gen-substrate-stubs-check: ## Verify the committed Agent Substrate stubs match their generator config (CI)
	@set -e; \
	tmp=$$(mktemp -d "$${TMPDIR:-/tmp}/stigmer-substrate.XXXXXX"); \
	trap 'rm -rf "$$tmp"' EXIT; \
	(cd "$(SERVER_DIR)" && buf generate --template buf.gen.substrate.yaml -o "$$tmp"); \
	if ! diff -r "$$tmp/gen" "$(SERVER_DIR)/src/sandbox/substrate/gen" > /dev/null; then \
		echo "error: the Agent Substrate stubs are stale — run 'make gen-substrate-stubs'"; exit 1; \
	fi

gen-runner-turn-stubs: ## Generate the runner's private turn-row stubs (runner-private, from $(RUNNER_DIR)/proto)
	rm -rf $(RUNNER_DIR)/src/gen/turn
	node $(RUNNER_DIR)/scripts/gen-turn-stubs.mjs $(RUNNER_DIR)/src/gen

gen-runner-turn-stubs-check: ## Verify the committed runner turn-row stubs match their protos (CI)
	@set -e; \
	tmp=$$(mktemp -d "$${TMPDIR:-/tmp}/stigmer-runner-turn.XXXXXX"); \
	trap 'rm -rf "$$tmp"' EXIT; \
	node $(RUNNER_DIR)/scripts/gen-turn-stubs.mjs "$$tmp"; \
	if ! diff -qr "$$tmp/turn" "$(RUNNER_DIR)/src/gen/turn"; then \
		echo "error: the runner turn-row stubs are stale — run 'make gen-runner-turn-stubs'"; exit 1; \
	fi

stubs-internal-check: ## Verify committed stubs carry no @internal comment sections (CI)
	@test -x node_modules/.bin/tsx || { echo "error: node_modules/.bin/tsx not found — run 'npm install' at the repo root"; exit 1; }
	@node_modules/.bin/tsx tools/codegen/src/stubscrub/main.ts -check apis/stubs sdk/go/proto

gen-react-sdk-docs: site-deps ## Generate React SDK reference docs from TypeDoc
	cd sdk/react && npm run typedoc:json
	cd site && yarn generate-react-sdk-docs

gen-ink-sdk-docs: site-deps ## Generate Ink SDK reference docs from TypeDoc
	cd sdk/ink && npm run typedoc:json
	cd site && yarn generate-ink-sdk-docs

gen-react-core-docs: site-deps ## Generate the React core (@stigmer/react-core) reference docs from TypeDoc
	cd sdk/react-core && npm run typedoc:json
	cd site && yarn generate-react-core-docs

gen-theme-docs: site-deps ## Generate theme token reference docs from tokens.css
	cd site && yarn generate-theme-docs

gen-sdk-docs-check: gen-proto-sdk-docs-check gen-react-sdk-docs-check gen-react-core-docs-check gen-ink-sdk-docs-check gen-theme-docs-check gen-cli-docs-check gen-operator-docs-check ## Verify all SDK docs are up to date (CI)

gen-proto-sdk-docs-check: ## Verify proto SDK docs are up to date (CI)
	@test -x node_modules/.bin/tsx || { echo "error: node_modules/.bin/tsx not found — run 'npm install' at the repo root"; exit 1; }
	@npm run build -w @stigmer/apis --silent
	@set -e; \
	tmpdir=$$(mktemp -d "$${TMPDIR:-/tmp}/stigmer-docs.XXXXXX"); \
	trap 'rm -rf "$$tmpdir"' EXIT; \
	node_modules/.bin/tsx tools/codegen/src/generator/main.ts --target=sdk-docs \
		--schema-dir tools/codegen/schemas --output-dir "$$tmpdir" --apis-dir apis; \
	for f in "$$tmpdir"/*; do \
		committed="docs/sdk/resources/$$(basename "$$f")"; \
		if ! diff -q "$$f" "$$committed" > /dev/null 2>&1; then \
			echo "error: proto SDK docs are stale ($$committed) — run 'make gen-proto-sdk-docs'"; exit 1; \
		fi; \
	done; \
	echo "✓ Proto SDK docs are up to date"

gen-react-sdk-docs-check: site-deps ## Verify React SDK docs are up to date (CI)
	@set -e; \
	tmpdir=$$(mktemp -d "$${TMPDIR:-/tmp}/stigmer-docs.XXXXXX"); \
	trap 'rm -rf "$$tmpdir"' EXIT; \
	(cd sdk/react && npm run typedoc:json); \
	(cd site && REACT_SDK_DOCS_OUTPUT_DIR="$$tmpdir" yarn generate-react-sdk-docs); \
	for f in "$$tmpdir"/*; do \
		committed="docs/sdk/react/$$(basename "$$f")"; \
		if ! diff -q "$$f" "$$committed" > /dev/null 2>&1; then \
			echo "error: React SDK docs are stale ($$committed) — run 'make gen-react-sdk-docs'"; exit 1; \
		fi; \
	done; \
	echo "✓ React SDK docs are up to date"

gen-react-core-docs-check: site-deps ## Verify the React core reference docs are up to date (CI)
	@set -e; \
	tmpdir=$$(mktemp -d "$${TMPDIR:-/tmp}/stigmer-docs.XXXXXX"); \
	trap 'rm -rf "$$tmpdir"' EXIT; \
	(cd sdk/react-core && npm run typedoc:json); \
	(cd site && REACT_CORE_DOCS_OUTPUT_DIR="$$tmpdir" yarn generate-react-core-docs); \
	for f in "$$tmpdir"/*; do \
		committed="docs/sdk/react-core/$$(basename "$$f")"; \
		if ! diff -q "$$f" "$$committed" > /dev/null 2>&1; then \
			echo "error: React core docs are stale ($$committed) — run 'make gen-react-core-docs'"; exit 1; \
		fi; \
	done; \
	echo "✓ React core docs are up to date"

gen-ink-sdk-docs-check: site-deps ## Verify Ink SDK docs are up to date (CI)
	@set -e; \
	tmpdir=$$(mktemp -d "$${TMPDIR:-/tmp}/stigmer-docs.XXXXXX"); \
	trap 'rm -rf "$$tmpdir"' EXIT; \
	(cd sdk/ink && npm run typedoc:json); \
	(cd site && INK_SDK_DOCS_OUTPUT_DIR="$$tmpdir" yarn generate-ink-sdk-docs); \
	for f in "$$tmpdir"/*; do \
		committed="docs/sdk/ink/$$(basename "$$f")"; \
		if ! diff -q "$$f" "$$committed" > /dev/null 2>&1; then \
			echo "error: Ink SDK docs are stale ($$committed) — run 'make gen-ink-sdk-docs'"; exit 1; \
		fi; \
	done; \
	echo "✓ Ink SDK docs are up to date"

gen-theme-docs-check: site-deps ## Verify theme token docs are up to date (CI)
	@set -e; \
	tmpdir=$$(mktemp -d "$${TMPDIR:-/tmp}/stigmer-docs.XXXXXX"); \
	trap 'rm -rf "$$tmpdir"' EXIT; \
	(cd site && THEME_DOCS_OUTPUT_DIR="$$tmpdir" yarn generate-theme-docs); \
	for f in "$$tmpdir"/*; do \
		committed="docs/sdk/theme/$$(basename "$$f")"; \
		if ! diff -q "$$f" "$$committed" > /dev/null 2>&1; then \
			echo "error: theme token docs are stale ($$committed) — run 'make gen-theme-docs'"; exit 1; \
		fi; \
	done; \
	echo "✓ Theme token docs are up to date"

# The Stigmer resource's reference page, rendered from the Kubernetes
# operator's generated definition (deploy/operator/config/crd/bases, written
# by `make manifests` in deploy/operator from the Go types' doc comments):
# tools/codegen/src/generator/stigmer-resource.ts.
OPERATOR_DOCS_DIR := docs/guides/self-hosting/kubernetes-reference

gen-operator-docs: node_modules ## Generate the Stigmer resource's reference page from the operator's definition
	node_modules/.bin/tsx tools/codegen/src/generator/main.ts --target=operator-docs --output-dir $(OPERATOR_DOCS_DIR)
	@$(PRETTIER_GUARD)
	$(PRETTIER) --write --prose-wrap always $(OPERATOR_DOCS_DIR)/stigmer.mdx

gen-operator-docs-check: node_modules ## Verify the Stigmer resource's reference page is up to date (CI)
	@$(PRETTIER_GUARD)
	@tmpdir=$$(mktemp -d) && \
	node_modules/.bin/tsx tools/codegen/src/generator/main.ts --target=operator-docs --output-dir "$$tmpdir" >/dev/null && \
	$(PRETTIER) --stdin-filepath "$(OPERATOR_DOCS_DIR)/stigmer.mdx" --prose-wrap always < "$$tmpdir/stigmer.mdx" > "$$tmpdir/stigmer.fmt.mdx" && \
	if diff -q "$$tmpdir/stigmer.fmt.mdx" "$(OPERATOR_DOCS_DIR)/stigmer.mdx" > /dev/null 2>&1; then \
		rm -rf "$$tmpdir"; echo "✓ The Stigmer resource's reference page is up to date"; \
	else \
		rm -rf "$$tmpdir"; echo "error: the Stigmer resource's reference page is stale — run 'make manifests' in deploy/operator, then 'make gen-operator-docs'"; exit 1; \
	fi

gen-cli-docs: ## Generate CLI reference docs from the TypeScript command tree
	cd client-apps/cli && npx tsx scripts/gen-cli-docs.ts --output ../../docs/cli/commands/
	@$(PRETTIER_GUARD)
	$(PRETTIER) --write --prose-wrap always docs/cli/commands/

gen-cli-docs-check: ## Verify CLI docs are up to date (CI)
	@$(PRETTIER_GUARD)
	@set -e; \
	tmpdir=$$(mktemp -d "$${TMPDIR:-/tmp}/stigmer-docs.XXXXXX"); \
	trap 'rm -rf "$$tmpdir"' EXIT; \
	(cd client-apps/cli && npx tsx scripts/gen-cli-docs.ts --output "$$tmpdir"); \
	for f in "$$tmpdir"/*; do \
		bn=$$(basename "$$f"); \
		$(PRETTIER) --stdin-filepath "docs/cli/commands/$$bn" < "$$f" > "$$f.fmt"; \
		mv "$$f.fmt" "$$f"; \
	done; \
	for f in "$$tmpdir"/*; do \
		committed="docs/cli/commands/$$(basename "$$f")"; \
		if ! diff -q "$$f" "$$committed" > /dev/null 2>&1; then \
			echo "error: CLI docs are stale ($$committed) — run 'make gen-cli-docs'"; exit 1; \
		fi; \
	done; \
	echo "✓ CLI docs are up to date"

codegen: protos build-ts-stubs gen-sdk-docs gen-ipc-fixtures gen-authorization-model ## Regenerate all derived code (stubs + SDK docs + IPC fixtures + the authorization model JSON)

gen-ipc-fixtures: $(RUNNER_DIR)/node_modules ## Regenerate golden IPC fixtures from ipc-protocol.ts (runner artifact + crate copy)
	@cd $(RUNNER_DIR) && npm run gen:ipc-fixtures

gen-ipc-fixtures-check: $(RUNNER_DIR)/node_modules ## Verify golden IPC fixtures are fresh (CI) — fails if the contract changed without regenerating
	@cd $(RUNNER_DIR) && npm run gen:ipc-fixtures -- --check

build-ts-stubs: node_modules ## Rebuild the runner-linked workspace lib dists (@stigmer/apis after stub regeneration + @stigmer/temporal-codecs)
	npm run build:runner-deps

# Build only. The libs' unit suites are test-libs, run by `make check` and
# `make test-libs`, never as a side effect of building something that links
# the libs: the web console's export, every smoke-* target and two release
# lane jobs depend on this target, and each of them once re-ran the whole
# workspace suite (4,800+ React tests, ~5.5 min) on a commit CI had already
# tested, because the prerequisite was a build+test composite.
build-libs: node_modules ## Build the publishable workspace libs (turbo `build` over the publish set)
	npm run build:libs

# ─── Test ─────────────────────────────────────

.PHONY: test-libs
test-libs: node_modules ## Run the repo scripts' tests and the workspace libs' unit suites (`npm test`)
	npm test

.PHONY: test
test: ## Run all unit tests
	@for mod in $(GO_MODULES); do \
		echo "testing  $$mod"; \
		(cd $$mod && go test -race -timeout 30s ./...) || exit 1; \
	done
	@$(MAKE) test-runner

.PHONY: test-runner
test-runner: $(RUNNER_DIR)/node_modules ## Run the unified runner vitest suite (CI env caps fork concurrency)
	@echo "testing  $(RUNNER_DIR)"
	@cd $(RUNNER_DIR) && npm test

# The live class calls real providers with the keys in your shell (each
# suite names the one it reads, through liveSecret) and spends real money; a
# suite whose key is missing skips by name. With STIGMER_LIVE=1 a missing key
# fails. The live workflow (ci.live.yaml) runs the same suites after each
# release.
.PHONY: test-live
test-live: $(RUNNER_DIR)/node_modules ## Run the runner's live suites against real providers (needs the provider keys the suites read, e.g. ANTHROPIC_API_KEY; spends money)
	@echo "testing  $(RUNNER_DIR) (live)"
	@cd $(RUNNER_DIR) && npm run test:live

.PHONY: test-server test-authorization-model
test-server: build-ts-stubs $(SERVER_DIR)/node_modules ## Run the TypeScript server vitest suite
	@echo "testing  $(SERVER_DIR)"
	@cd $(SERVER_DIR) && npm test

# TEST_DATABASE_URL set to a Postgres URL runs the Postgres suites; without
# it they skip, except under STIGMER_TEST_GATE=1, where they fail.
.PHONY: test-ee
test-ee: build-server $(EE_DIR)/node_modules ## Run Stigmer Enterprise's vitest suite (ee/server)
	@echo "testing  $(EE_DIR)"
	@cd $(EE_DIR) && npm test

# The model author's one command: regenerate the JSON so a .fga edit is
# never tested against stale bytes, run every suite on the OpenFGA engine
# at the version production runs (the fga CLI embeds it; FGA_CLI_VERSION
# moves with production's engine, and the CI lane pins the same version by
# checksum), then run the same suites and the model's pins through the
# built-in evaluator. FGA names the CLI to use (default: fga on PATH).
FGA_CLI_VERSION := 0.7.20
FGA ?= fga
AUTHZ_MODEL_EVALUATOR_SUITES := src/authorization/__tests__/store-tests.test.ts \
	src/authorization/__tests__/wire-permissions.test.ts \
	src/authorization/model/__tests__/registry.test.ts \
	src/authorization/model/__tests__/openfga-json.test.ts

test-authorization-model: build-ts-stubs $(SERVER_DIR)/node_modules ## Regenerate the authorization model, run its suites on the OpenFGA engine (fga CLI $(FGA_CLI_VERSION)), then on the built-in evaluator
	@$(MAKE) --no-print-directory gen-authorization-model
	@fga="$$(command -v $(FGA))" || { echo "error: the fga CLI is not installed — install v$(FGA_CLI_VERSION) from https://github.com/openfga/cli/releases/tag/v$(FGA_CLI_VERSION), or set FGA"; exit 1; }; \
	case "$$fga" in /*) ;; *) fga="$$PWD/$$fga" ;; esac; \
	"$$fga" version | grep -qF 'v`$(FGA_CLI_VERSION)`' || { echo "error: fga v$(FGA_CLI_VERSION) is required (it embeds the OpenFGA version production runs); found: $$("$$fga" version)"; exit 1; }; \
	echo "engine   $(SERVER_DIR)/fga/tests (fga v$(FGA_CLI_VERSION))"; \
	cd $(SERVER_DIR) && "$$fga" model test --tests 'fga/tests/*.fga.yaml'
	@echo "evaluator $(SERVER_DIR)"
	@cd $(SERVER_DIR) && npx vitest run $(AUTHZ_MODEL_EVALUATOR_SUITES)

# The consumer compiles a fake extension against the @stigmer/server
# exports map ALONE: a missing export is a tsc failure here, not
# a review miss. Standalone package with a file: link for the fast PR-time
# proof; `npm run verify:consumer` in the server re-runs the same typecheck
# against the PACKED tarball, the shape the published consumer (the cloud
# composition, pinning @stigmer/server from npm) actually installs.
.PHONY: test-extension-consumer
test-extension-consumer: build-server ## Compile-proof the @stigmer/server library contract via test/extension-consumer
	@echo "compile-proof  test/extension-consumer (the exports-map contract)"
	@cd test/extension-consumer && npm ci --no-audit --no-fund && npm run typecheck

# ─── Conformance Test (gRPC API contract) ─────
# The conformance suite (test/conformance, @stigmer/conformance) is the one
# integration instrument: a TypeScript/vitest workspace that builds the OSS
# server from source and drives it through generated Connect clients — the
# shared contract that turns OSS<->cloud behavioral drift into a failing
# test, and the home of the runner-behavior arms (stigmer#1022). The two
# slices are deliberately separate: the
# dependency-light CRUD signal stays fast, while execution additionally needs
# the `temporal` and `stigmer` CLIs, git, and a runner build. See
# test/conformance/README.md.

.PHONY: test-conformance
test-conformance: build-ts-stubs ## Run gRPC conformance CRUD suite (local; builds the server from source, no Temporal)
	@echo "=== conformance: CRUD contract (local) ==="
	CONFORMANCE_TARGET=local npm run test -w @stigmer/conformance

.PHONY: test-conformance-single-org
test-conformance-single-org: build-ts-stubs ## Run the single-organization conformance suite against the shipped entry (local-single-org: the open-source edition holds one organization)
	@echo "=== conformance: the open-source edition's one organization (local-single-org) ==="
	CONFORMANCE_TARGET=local-single-org npm run test -w @stigmer/conformance -- src/suites/single-organization.conformance.test.ts

.PHONY: test-conformance-execution
test-conformance-execution: build-runner ## Run gRPC conformance execution suite (local-execution; needs the `temporal` and `stigmer` CLIs)
	@command -v temporal >/dev/null 2>&1 || { \
		echo "error: temporal CLI not found — the dev server backs the execution harness"; \
		echo "  install: make install-temporal-cli   (writes ~/bin/temporal, the version stigmer up runs)"; \
		exit 1; \
	}
	@command -v stigmer >/dev/null 2>&1 || { \
		echo "error: stigmer CLI not found — memory-enabled executions spawn 'stigmer mcp-server'"; \
		echo "  as the capture tool's stdio child (runner shared/memory-attachment.ts); without"; \
		echo "  it those executions FAIL instead of skipping."; \
		echo "  install the from-source shim: make install-cli-shim   (writes ~/bin/stigmer)"; \
		exit 1; \
	}
	@echo "=== conformance: execution engine (local-execution) ==="
	CONFORMANCE_TARGET=local-execution npm run test:execution -w @stigmer/conformance

# The live harness benchmark is an EXPERIMENT, not a test: it drives both
# harnesses against real providers and spends real money. It is in no vitest
# config. No `stigmer` CLI check here, unlike the execution suites: the
# benchmark's own planner refuses, by name in the report, every cell on the
# working agent (whose memory spawns `stigmer mcp-server`) when the CLI is
# not on PATH, and runs the rest; the check lives there so `npm run` refuses
# the same way. Flags pass through BENCHMARK_ARGS
# (e.g. BENCHMARK_ARGS="--reps 3 --only stigmer").
.PHONY: benchmark-harnesses
benchmark-harnesses: build-runner ## Measure the Stigmer and Claude harnesses on real providers and write the internal benchmark report (needs the `temporal` and `stigmer` CLIs and ANTHROPIC_API_KEY; spends money)
	@command -v temporal >/dev/null 2>&1 || { \
		echo "error: temporal CLI not found — the dev server backs the benchmark stack"; \
		echo "  install: make install-temporal-cli   (writes ~/bin/temporal, the version stigmer up runs)"; \
		exit 1; \
	}
	@echo "=== benchmark: stigmer vs claude on real providers (an experiment, not a test) ==="
	npm run benchmark:harnesses -w @stigmer/conformance -- $(BENCHMARK_ARGS)

.PHONY: postgres-dev
postgres-dev: ## Start a throwaway Postgres 16 for the postgres targets (docker; port 55432)
	@command -v docker >/dev/null 2>&1 || { echo "error: docker not found — the postgres targets need a real Postgres"; exit 1; }
	@docker rm -f stigmer-postgres-dev >/dev/null 2>&1 || true
	docker run -d --name stigmer-postgres-dev -e POSTGRES_PASSWORD=postgres -p 55432:5432 postgres:16-alpine
	@until docker exec stigmer-postgres-dev pg_isready -U postgres >/dev/null 2>&1; do sleep 0.5; done
	@echo "Postgres 16 ready. Export for the postgres test lanes:"
	@echo "  export CONFORMANCE_POSTGRES_URL=postgres://postgres:postgres@127.0.0.1:55432/postgres"
	@echo "  export TEST_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:55432/postgres"
	@echo "Stop with: docker rm -f stigmer-postgres-dev"

.PHONY: sample-org
sample-org: build-ts-stubs $(SERVER_DIR)/node_modules ## Seed, redate or check the sample organization on a running Stigmer (SAMPLE_ORG_ARGS; $(SERVER_DIR)/scripts/sample-org/README.md)
	@test -n "$(SAMPLE_ORG_ARGS)" || { echo 'usage: make sample-org SAMPLE_ORG_ARGS="<seed|redate|check> --people <file> [--database <url> | --database-file <file>] [--fixtures <url>] [--now <iso>] [--model <catalog id>] [--hold-routines]"'; exit 1; }
	cd $(SERVER_DIR) && npx tsx scripts/sample-org/main.ts $(SAMPLE_ORG_ARGS)

.PHONY: test-conformance-postgres
test-conformance-postgres: build-ts-stubs ## Run gRPC conformance CRUD suite on the Postgres driver (needs CONFORMANCE_POSTGRES_URL; see `make postgres-dev`)
	@test -n "$$CONFORMANCE_POSTGRES_URL" || { \
		echo "error: CONFORMANCE_POSTGRES_URL is not set — the postgres targets need a real Postgres."; \
		echo "  start one: make postgres-dev"; \
		exit 1; \
	}
	@echo "=== conformance: CRUD contract (local-postgres) ==="
	CONFORMANCE_TARGET=local-postgres npm run test -w @stigmer/conformance

.PHONY: test-conformance-enterprise
test-conformance-enterprise: build-ts-stubs $(EE_DIR)/node_modules ## Run gRPC conformance CRUD suite against a licensed Enterprise server (needs CONFORMANCE_POSTGRES_URL; see `make postgres-dev`)
	@test -n "$$CONFORMANCE_POSTGRES_URL" || { \
		echo "error: CONFORMANCE_POSTGRES_URL is not set — a licensed Enterprise server runs on Postgres only."; \
		echo "  start one: make postgres-dev"; \
		exit 1; \
	}
	@echo "=== conformance: CRUD contract (enterprise) ==="
	CONFORMANCE_TARGET=enterprise npm run test -w @stigmer/conformance

.PHONY: test-conformance-postgres-execution
test-conformance-postgres-execution: build-runner ## Run gRPC conformance execution suite on the Postgres driver (needs CONFORMANCE_POSTGRES_URL + the `temporal` and `stigmer` CLIs)
	@test -n "$$CONFORMANCE_POSTGRES_URL" || { \
		echo "error: CONFORMANCE_POSTGRES_URL is not set — the postgres targets need a real Postgres."; \
		echo "  start one: make postgres-dev"; \
		exit 1; \
	}
	@command -v temporal >/dev/null 2>&1 || { \
		echo "error: temporal CLI not found — the dev server backs the execution harness"; \
		echo "  install: make install-temporal-cli   (writes ~/bin/temporal, the version stigmer up runs)"; \
		exit 1; \
	}
	@command -v stigmer >/dev/null 2>&1 || { \
		echo "error: stigmer CLI not found — memory-enabled executions spawn 'stigmer mcp-server'"; \
		echo "  install the from-source shim: make install-cli-shim   (writes ~/bin/stigmer)"; \
		exit 1; \
	}
	@echo "=== conformance: execution engine (local-postgres-execution) ==="
	CONFORMANCE_TARGET=local-postgres-execution npm run test:execution -w @stigmer/conformance

# build-web rides the dependency list because bundle-slim stages the web
# console's static export into the artifact and loud-fails
# without a built client-apps/web/out.
.PHONY: smoke-cli-cutover
smoke-cli-cutover: build-runner build-server build-web ## Run the CLI E2E smoke: `stigmer up` against the packaged slim server artifact (needs `temporal` on PATH for speed)
	@command -v node >/dev/null 2>&1 || { echo "error: node not found"; exit 1; }
	@cd $(SERVER_DIR) && node scripts/bundle-slim.mjs
	node test/install/smoke-cli-cutover.mjs

# The Getting Started pages run as a reader runs them (the quickstart, the
# same job from code, then making the Agent yours), on the same source CLI
# and slim server as the smoke above; the SDK the second page installs is
# packed from this checkout. The live target runs them once on a real model
# with ANTHROPIC_API_KEY (it fails without one, and spends money), asserting
# structure only; it is in no lane.
.PHONY: smoke-getting-started smoke-getting-started-live
smoke-getting-started: build-runner build-server build-web ## Run the Getting Started pages as written: their files and commands, on `stigmer up` from source and the SDK packed from source
	@command -v node >/dev/null 2>&1 || { echo "error: node not found"; exit 1; }
	@cd $(SERVER_DIR) && node scripts/bundle-slim.mjs
	node test/install/smoke-getting-started.mjs

smoke-getting-started-live: build-runner build-server build-web ## Run the Getting Started pages once on a real model (ANTHROPIC_API_KEY; spends money): each report and the Skill's CSV come back
	@command -v node >/dev/null 2>&1 || { echo "error: node not found"; exit 1; }
	@cd $(SERVER_DIR) && node scripts/bundle-slim.mjs
	node test/install/smoke-getting-started.mjs --live-model

# Every example agent under examples/, run from its folder on `stigmer up`
# from source: applied, run with its samples attached, and the file its
# instructions promise downloaded (test/install/smoke-examples.mjs). The
# offline target scripts the fake model; the live one runs each example once
# on a real model with ANTHROPIC_API_KEY (it fails without one, and spends
# money), asserting the file's structure only. The live one is in no lane.
.PHONY: smoke-examples smoke-examples-live
smoke-examples: build-runner build-server build-web ## Run every example under examples/ from its folder on `stigmer up` from source, the model faked: each file comes back
	@command -v node >/dev/null 2>&1 || { echo "error: node not found"; exit 1; }
	@cd $(SERVER_DIR) && node scripts/bundle-slim.mjs
	node test/install/smoke-examples.mjs

smoke-examples-live: build-runner build-server build-web ## Run every example under examples/ once on a real model (ANTHROPIC_API_KEY; spends money): each makes the file its instructions promise
	@command -v node >/dev/null 2>&1 || { echo "error: node not found"; exit 1; }
	@cd $(SERVER_DIR) && node scripts/bundle-slim.mjs
	node test/install/smoke-examples.mjs --live-model

# The install script leaves `stigmer` ready to type in a new terminal
# (test/install/smoke-install-script.mjs): real installs into empty homes, then
# a new shell of each kind found here types `stigmer` by name.
.PHONY: smoke-install-script
smoke-install-script: ## Run the install script as a reader does, for each shell found here (zsh, bash, fish, sh): a new terminal finds stigmer by name; re-runs, odd folders, an unwritable start-up file, the opt-out
	node test/install/smoke-install-script.mjs --installer site/public/install.sh --shared $$(for s in zsh bash fish sh; do command -v $$s >/dev/null 2>&1 && printf '%s ' $$s; done)

# The model key on `stigmer up` and `stigmer setup` from source: a rejected
# key refused by setup's flag, asked again on a terminal and carried to the
# runner with no restart, said on the card off a terminal, a key the provider
# does not answer for said not checked, and Enter skipping the prompt
# (test/install/smoke-up-key.mjs). The fake model refuses and ignores marked keys.
.PHONY: smoke-up-key
smoke-up-key: build-runner build-server build-web ## Check the model key at stigmer up and stigmer setup from source, the fake model refusing a marked key: refused, asked again, said on the card
	@command -v node >/dev/null 2>&1 || { echo "error: node not found"; exit 1; }
	@command -v python3 >/dev/null 2>&1 || { echo "error: python3 not found (the smoke types at a pseudo-terminal)"; exit 1; }
	@cd $(SERVER_DIR) && node scripts/bundle-slim.mjs
	node test/install/smoke-up-key.mjs

# The coding-agent door end to end (test/install/coding-agent-door.mjs): the
# console's prompt pasted into Claude Code (`claude -p`, signed in to its own
# model) in a scratch Next.js app with its own tool server (or an empty folder,
# DOOR_ARGS=--repo=empty), against a server that signs its callers in with a
# runner on the fake model; it ends with the agent having called the app's
# tool, from the coding agent's own run and from the chat on the app's page as
# one of its users. Needs a coding agent, so it is in no lane; DOOR_ARGS passes
# its flags (--repo=<app-with-tools|empty>, --keep, --max-turns=<n>).
.PHONY: door-coding-agent
door-coding-agent: build-libs build-server build-runner ## Paste the coding-agent prompt into Claude Code in a scratch app and check the agent called the app's tool (by hand; needs claude signed in, and no Stigmer plugin in that Claude Code: run it under a scratch HOME)
	@command -v claude >/dev/null 2>&1 || { echo "error: claude not found (Claude Code, signed in)"; exit 1; }
	node test/install/coding-agent-door.mjs $(DOOR_ARGS)

# The app walk (test/install/coding-agent-app.mjs): a one-line ask to Claude
# Code with Stigmer's plugin puts an agent in a scratch app, Next.js
# (APP=ledgerly-nextjs) or FastAPI (APP=statements-fastapi), on a server that
# signs its callers in with a runner on the fake model; it ends with one of
# the app's signed-in customers using the agent in the app, as themselves.
# Needs a coding agent, so it is in no lane; WALK_ARGS passes its flags
# (--keep, --max-turns=<n>, --model=<id>).
.PHONY: walk-coding-agent-app
walk-coding-agent-app: build-libs build-server build-runner ## Ask Claude Code with Stigmer's plugin to put the agent in a scratch app (APP=ledgerly-nextjs|statements-fastapi; by hand; needs claude signed in)
	@command -v claude >/dev/null 2>&1 || { echo "error: claude not found (Claude Code, signed in)"; exit 1; }
	npm run build -w @stigmer/coding-agent-plugin
	node test/install/coding-agent-app.mjs --app=$(APP) $(WALK_ARGS)

# The build walk (test/install/coding-agent-build.mjs): a one-line ask to
# Claude Code with Stigmer's plugin changes the question bank's
# invoice-checker on the hermetic stage (a routine every Monday at 9 Berlin
# time, an MCP server with only two of its tools), then the walk reads the
# server: the routine and the plugin made, the two tools named in full, the
# routine still off and never started, the agent's instructions and skills as
# they were. Needs a coding agent, so
# it is in no lane; WALK_ARGS passes its flags (--keep, --max-turns=<n>,
# --model=<id>).
.PHONY: walk-coding-agent-build
walk-coding-agent-build: build-libs build-server build-runner ## Ask Claude Code with Stigmer's plugin to change an agent (a weekly routine, an MCP server's two tools) and read the server after (by hand; needs claude signed in)
	@command -v claude >/dev/null 2>&1 || { echo "error: claude not found (Claude Code, signed in)"; exit 1; }
	npm run build -w @stigmer/coding-agent-plugin
	node test/install/coding-agent-build.mjs $(WALK_ARGS)

# The operate walk (test/install/coding-agent-operate.mjs): a one-line ask to
# Claude Code with Stigmer's plugin makes CI a key on the hermetic stage ("a
# key that can run agents but not change them"), answered "go ahead" at each
# stop, then the walk reads the server: one service account with the Member
# role and one key, the key in the file the CLI named that account's, no key
# in the coding agent's stream, the person's own keys and the agents as they
# were. Needs a coding agent, so it is in no lane; WALK_ARGS passes its flags
# (--keep, --max-turns=<n>, --model=<id>).
.PHONY: walk-coding-agent-operate
walk-coding-agent-operate: build-libs build-server build-runner ## Ask Claude Code with Stigmer's plugin to make CI a key, and read the server after (by hand; needs claude signed in)
	@command -v claude >/dev/null 2>&1 || { echo "error: claude not found (Claude Code, signed in)"; exit 1; }
	npm run build -w @stigmer/coding-agent-plugin
	node test/install/coding-agent-operate.mjs $(WALK_ARGS)

# The coding-agent question bank (test/install/coding-agent-bank.mjs): every
# case in coding-agents/evals/ asked of Claude Code with Stigmer's plugin and
# without it (`claude plugin eval`, signed in to its own model), against a
# hermetic server seeded with the bank's fixture, its runner on the fake
# model; it prints the score per job. Needs a coding agent, so it is in no
# lane; BANK_ARGS passes its flags (--tag=<job>, --case=<glob>, --runs=<n>,
# --model=<id>, --max-cost-usd=<usd>, --with-only, --compare=<file>, --keep).
.PHONY: bank-coding-agent
bank-coding-agent: build-libs build-server build-runner ## Ask the coding-agent question bank of Claude Code with the plugin and without it, and print the score per job (by hand; needs claude signed in)
	@command -v claude >/dev/null 2>&1 || { echo "error: claude not found (Claude Code, signed in)"; exit 1; }
	npm run build -w @stigmer/coding-agent-plugin
	node test/install/coding-agent-bank.mjs $(BANK_ARGS)

# `stigmer auth login` from source against a server that signs its callers in
# through test/support's hermetic issuer and announces a client for installed
# apps: through a stand-in browser, then logout, then a code on any device
# (test/install/smoke-cli-sign-in.mjs). No `stigmer up` and no Temporal.
.PHONY: smoke-cli-sign-in
smoke-cli-sign-in: build-libs build-server ## Sign the CLI in from source where a signed-in server says: the browser, logout, and a device code
	@command -v node >/dev/null 2>&1 || { echo "error: node not found"; exit 1; }
	node test/install/smoke-cli-sign-in.mjs

# The Go, Python and Java quick starts run as a developer runs them, on the
# same source CLI and slim server as the smokes above: each must print the
# agent's answer (test/install/smoke-sdk-quickstarts.mjs). Needs go, python3,
# java and mvn; SMOKE_SDK_QUICKSTARTS_ARGS passes the smoke's flags.
.PHONY: smoke-sdk-quickstarts
smoke-sdk-quickstarts: build-runner build-server build-web ## Run the Go, Python and Java quick starts as written against `stigmer up` from source: each prints the agent's answer
	@command -v node >/dev/null 2>&1 || { echo "error: node not found"; exit 1; }
	@cd $(SERVER_DIR) && node scripts/bundle-slim.mjs
	node test/install/smoke-sdk-quickstarts.mjs $(SMOKE_SDK_QUICKSTARTS_ARGS)

# The published TypeScript libraries as an outside developer installs them:
# the terminal kit, the React kit, the embed and the design tokens, packed
# from this checkout with their @stigmer/* closure, installed into an empty
# project with every peer they declare, then resolved, imported, typechecked
# and rendered from there. build-libs builds the dist/ the pack stages, so the
# smoke packs with --skip-build rather than building every library again.
.PHONY: smoke-libs
smoke-libs: build-libs ## Install the published TypeScript libraries from their packed tarballs into an empty project, then resolve, import, typecheck and render them
	node test/install/smoke-libs.mjs --skip-build

.PHONY: smoke-terminal-kit
smoke-terminal-kit: build-runner build-server build-web build-libs ## Run the terminal kit as a developer adopts it: its bin with Node alone, the README's runInTerminal example and the CLI guide's Go, Python and Rust bridges, on a pseudo-terminal and through a pipe (needs python3, go, cargo)
	@command -v python3 >/dev/null 2>&1 || { echo "error: python3 not found"; exit 1; }
	@cd $(SERVER_DIR) && node scripts/bundle-slim.mjs
	node test/install/smoke-terminal-kit.mjs --skip-build

# What the published libraries make an app download, against the ceilings in
# test/bundle-budgets.json (test/install/smoke-budgets.mjs): the React kit's
# provider and session screens, bundled from the workspace by the locked
# Vite, its stylesheet and the embed's loader as built. build-libs builds the
# stylesheet and the loader it measures.
.PHONY: smoke-budgets
smoke-budgets: build-libs ## Hold the React kit's entries, its stylesheet and the embed's loader to their gzip size budgets
	node test/install/smoke-budgets.mjs

# The kit's gallery (test/visual): every hero component drawn from fixed data,
# compared with its approved screenshot and audited with axe, every picture
# drawn by the pinned image's browser (test/visual/playwright-image.json) as
# CI's `visual` job draws it; Docker runs the image. The package's unit
# checks run first. UPDATE=1 mints the screenshots again, for review.
.PHONY: test-visual
test-visual: build-libs ## Compare every gallery scene with its approved screenshot and audit it with axe, drawn in the pinned browser image (UPDATE=1 re-mints)
	cd test/visual && npx vitest run
	node test/visual/run-in-image.mjs $(if $(UPDATE),--update-snapshots)

.PHONY: test-site
# The built site's browser suite (test/site/README.md). It builds the site
# with site/Makefile's build, not build-site, whose Vale lint an audit does
# not need; the export needs the built libraries, so build-libs comes first.
test-site: build-libs ## Build the docs site and audit a sample of its pages with axe at a phone and a desktop width
	$(MAKE) -C site build
	cd test/site && npx playwright install chromium
	npm run test:site -w @stigmer/site-tests

# The UX scorecard (scripts/ux-scorecard.mjs, test/README.md "The UX bar"):
# every promise on test/ux-bar.json with the tests that hold it and how they
# did, or its open issue. It runs only the files that hold a promise, writing
# their reports under .test-output-ux-scorecard/. SMOKE=1 adds the library
# smokes, built first; VISUAL=1 adds the visual suite through the pinned
# browser image; FORMAT=markdown prints the table as Markdown.
.PHONY: ux-scorecard
ux-scorecard: $(if $(SMOKE)$(VISUAL),build-libs) ## Print every UX promise with its tests and their results, or its open issue (SMOKE=1, VISUAL=1, FORMAT=markdown)
	node scripts/ux-scorecard.mjs --run --input .test-output-ux-scorecard $(if $(SMOKE),--smoke) $(if $(VISUAL),--visual) $(if $(FORMAT),--format $(FORMAT))

# The bundle targets linux for THIS machine's arch (the docker daemon's
# native platform), not the host OS — the smoke builds a linux container.
.PHONY: smoke-docker-image
smoke-docker-image: build-server build-web ## Build the server Docker image from a fresh slim bundle and boot-smoke it (needs Docker)
	@command -v docker >/dev/null 2>&1 || { echo "error: docker not found — the image smoke needs a Docker daemon"; exit 1; }
	@cd $(SERVER_DIR) && node scripts/bundle-slim.mjs --platform=linux-$$(node -e "process.stdout.write(process.arch==='x64'?'x64':'arm64')")
	@cd $(SERVER_DIR) && node scripts/smoke-docker-image.mjs

# Stigmer Enterprise's image, stigmer-server-ee: the server's bundler over
# Enterprise's compiled entry (--entry-package; its imports resolve from the server's
# tree, so the bundle adds no second copy of a shared package), into
# ee/server/dist-slim, then the server's Dockerfile with Enterprise's labels
# and the Enterprise smoke (ee/server/scripts/smoke-image.mjs): no key boots
# as open source, a bad key refuses. Linux for THIS machine's arch, as above.
.PHONY: bundle-ee-slim smoke-ee-image
bundle-ee-slim: build-ee build-web ## Bundle Stigmer Enterprise's slim tree (ee/server/dist-slim) for this machine's linux arch, the image's input
	@cd $(SERVER_DIR) && node scripts/bundle-slim.mjs --entry-package=$(CURDIR)/$(EE_DIR) --out=$(CURDIR)/$(EE_DIR)/dist-slim --platform=linux-$$(node -e "process.stdout.write(process.arch==='x64'?'x64':'arm64')")

smoke-ee-image: bundle-ee-slim ## Build the stigmer-server-ee image from a fresh Enterprise tree and smoke it: no key boots as open source, a bad key refuses (needs Docker)
	@command -v docker >/dev/null 2>&1 || { echo "error: docker not found — the image smoke needs a Docker daemon"; exit 1; }
	@cd $(EE_DIR) && node scripts/smoke-image.mjs

# The all-in-one evaluation image: stage every package the image
# bakes from THIS checkout (scripts/stage-all-in-one.mjs — the workspace
# tarballs, the slim server and runner packages for this arch, the verified
# Temporal binary), build deploy/all-in-one natively, and run the one smoke
# the PR gate (ci.all-in-one.yaml) and the release lane run. Needs Docker;
# builds a linux image for the docker daemon's native arch.
.PHONY: smoke-all-in-one
smoke-all-in-one: build-runner build-server build-web ## Stage, build and boot-smoke the all-in-one evaluation image (needs Docker)
	@command -v docker >/dev/null 2>&1 || { echo "error: docker not found — the all-in-one smoke needs a Docker daemon"; exit 1; }
	node scripts/stage-all-in-one.mjs
	node test/install/smoke-all-in-one.mjs

# The compose-runner image's CLI (Dockerfile.sandbox, the compose-runner
# stage): @stigmer/cli and its @stigmer/* closure packed from THIS checkout
# into backend/services/runner/stage/cli, which the stage COPYs and installs.
# The release lane stages the same way (--version <release>) and hands the
# result to the image jobs as an artifact; here it is the input every
# source build of the compose runner needs (stigmer/stigmer#1158).
.PHONY: stage-compose-runner-cli
stage-compose-runner-cli: build-libs ## Stage the CLI tarballs the compose-runner image installs (from this checkout, dev version)
	node scripts/stage-compose-runner-cli.mjs --skip-build

# The @stigmer/server library as a consumer installs it: the server, the
# @stigmer/* closure of its file: links and @stigmer/enterprise (ee/server,
# whose links stay inside that set), packed from THIS checkout at one
# 0.0.0-local.<stamp> version into backend/services/stigmer-server/stage/library
# (scripts/stage-server-library.mjs; out=<dir> moves it). A consumer that
# pins the library installs the set with `npm install --no-save` and runs its
# own suite against an unreleased server change, with nothing published. The
# script builds the stubs, the linked libs, the server and Enterprise first.
.PHONY: stage-server-library
stage-server-library: node_modules ## Stage @stigmer/server, its @stigmer/* libs and @stigmer/enterprise as tarballs from this checkout, no registry (out=<dir>)
	node scripts/stage-server-library.mjs $(if $(out),--out=$(out))

# The compose gate: build both images from source and
# prove the full self-host stack — server + Postgres + Temporal + runner —
# up to one end-to-end agent run. The same script the PR gate
# (ci.compose-stack.yaml) and the release lane run. Fixed ports 7234/7235:
# stop any running `stigmer up` first.
.PHONY: smoke-compose
smoke-compose: build-server build-web stage-compose-runner-cli ## Build the compose stack from source and run the clean-clone gate smoke (needs Docker)
	@command -v docker >/dev/null 2>&1 || { echo "error: docker not found — the compose smoke needs a Docker daemon"; exit 1; }
	@cd $(SERVER_DIR) && node scripts/bundle-slim.mjs --platform=linux-$$(node -e "process.stdout.write(process.arch==='x64'?'x64':'arm64')")
	node test/install/smoke-compose.mjs --build

# zizmor, the workflow auditor; the workflows lane (.github/workflows/ci.workflows.yaml)
# pins the same version, so a local run and the lane judge alike.
ZIZMOR_VERSION := 1.30.1

.PHONY: lint-workflows
lint-workflows: ## Audit .github with zizmor, as the workflows lane does (needs uv; the online audits need gh signed in)
	@command -v uvx >/dev/null 2>&1 || { echo "error: uvx not found — https://docs.astral.sh/uv/"; exit 1; }
	@if token=$$(gh auth token 2>/dev/null) && [ -n "$$token" ]; then \
		GH_TOKEN=$$token uvx zizmor==$(ZIZMOR_VERSION) .github; \
	else \
		echo "lint-workflows: gh is not signed in, so only the offline audits run (the workflows lane runs them all)"; \
		uvx zizmor==$(ZIZMOR_VERSION) --offline .github; \
	fi

.PHONY: test-agent-sandbox
test-agent-sandbox: build-server ## Run the agent-sandbox driver's live test and the turn proof (a Stigmer turn outliving its pod) on a kind cluster of its own with agent-sandbox installed (needs Docker, kind, kubectl, temporal; AGENT_SANDBOX_VERSION=latest tests upstream's newest release, RUNNER_IMAGE a local image; both reach the script through the environment, which checks them)
	@for tool in docker kind kubectl temporal; do command -v $$tool >/dev/null 2>&1 || { echo "error: $$tool not found — the agent-sandbox live test needs it"; exit 1; }; done
	node scripts/agent-sandbox-live.mjs

.PHONY: test-docker-sandbox
test-docker-sandbox: build-server ## Run the Docker driver's live test alone: a runner container through the real docker CLI, its labels and env, its teardown (needs a Docker daemon; RUNNER_IMAGE a local image, else the published runner). ci.agent-sandbox runs it with the rest of the live class
	@command -v docker >/dev/null 2>&1 || { echo "error: docker not found — the Docker driver's live test needs it"; exit 1; }
	cd $(SERVER_DIR) && if [ -n "$${RUNNER_IMAGE:-}" ]; then export STIGMER_SANDBOX_RUNNER_IMAGE="$$RUNNER_IMAGE"; fi && npm run test:live -- src/sandbox/__tests__/docker.live.test.ts

# The Stigmer operator (deploy/operator, its own Go module outside go.work,
# and its chart deploy/helm/stigmer-operator). build/test/lint delegate to
# the module's Makefile, which pins its tools; smoke-operator is its install
# test on kind (test/install/smoke-operator.mjs), one profile at a time:
# PROFILE=bundled (the default), byo, bucket, exposed, agent-sandbox,
# substrate, upgrade, or enterprise, which builds the Enterprise image too.
# CHART=<dir|.tgz> installs the operator from that chart instead of the
# checkout's: `helm package deploy/helm/stigmer-operator` and pass the .tgz to
# prove the chart as the release packages it.
OPERATOR_DIR := deploy/operator
OPERATOR_CHART_DIR := deploy/helm/stigmer-operator
# The floor the chart's Chart.yaml declares (kubeVersion), its render
# validated against that release's schemas. kubeconform carries no schema for
# a CustomResourceDefinition; the Stigmer definition is the generated one,
# which every envtest run loads into a real API server.
OPERATOR_KUBE_VERSION := 1.30.0
PROFILE ?= bundled

.PHONY: build-operator test-operator lint-operator smoke-operator
build-operator: ## Build the Stigmer operator's binary (deploy/operator)
	$(MAKE) -C $(OPERATOR_DIR) build

test-operator: ## Run the operator's unit and envtest suites, the Compose parity contract included
	$(MAKE) -C $(OPERATOR_DIR) test

lint-operator: ## gofmt, go vet, go mod tidy and generated files for the operator; its chart linted and its render validated against the Kubernetes schemas, on default values and on every value set (needs helm, kubeconform)
	$(MAKE) -C $(OPERATOR_DIR) lint
	@command -v helm >/dev/null 2>&1 || { echo "error: helm not found"; exit 1; }
	@command -v kubeconform >/dev/null 2>&1 || { echo "error: kubeconform not found — https://github.com/yannh/kubeconform"; exit 1; }
	@for values in "" "-f $(OPERATOR_CHART_DIR)/ci/values-every-setting.yaml"; do \
		echo "helm lint --strict $(OPERATOR_CHART_DIR) $$values"; \
		helm lint --strict $(OPERATOR_CHART_DIR) $$values --quiet || exit 1; \
		helm template stigmer-operator $(OPERATOR_CHART_DIR) --namespace stigmer-system $$values \
			| kubeconform -strict -kubernetes-version $(OPERATOR_KUBE_VERSION) -skip CustomResourceDefinition -summary || exit 1; \
	done

smoke-operator: build-server build-web stage-compose-runner-cli ## Build the images and the operator from source and run the operator's install test on kind, PROFILE=bundled|byo|bucket|exposed|agent-sandbox|substrate|upgrade|enterprise; CHART=<dir|.tgz> installs a packaged chart (needs Docker, kind, helm, kubectl)
	@for tool in docker kind helm kubectl; do command -v $$tool >/dev/null 2>&1 || { echo "error: $$tool not found — the operator's install test needs it"; exit 1; }; done
	@cd $(SERVER_DIR) && node scripts/bundle-slim.mjs --platform=linux-$$(node -e "process.stdout.write(process.arch==='x64'?'x64':'arm64')")
	@if [ "$(PROFILE)" = "enterprise" ]; then $(MAKE) bundle-ee-slim; fi
	node test/install/smoke-operator.mjs --profiles=$(PROFILE) $(if $(CHART),--chart=$(CHART))

# The upgrade rehearsal (test/install/rehearse-upgrade.mjs): one install moved from
# the newest published release to THIS checkout by the procedure its guide
# gives a user, then proven to have kept what the old release stored. Each
# target builds what its artifact's smoke builds, stamped with the checkout's
# from-source version (scripts/lib/source-version.mjs), so the rehearsal can
# require the upgraded server to report exactly that. REHEARSE_ARGS passes
# through, e.g. REHEARSE_ARGS=--from=0.1.0. compose and cli bind port 7234:
# stop any running stack first. The operator has no release to rehearse from
# yet; smoke-operator's upgrade profile proves its own upgrade loop.
SOURCE_BUILD_VERSION = $$(node $(CURDIR)/scripts/lib/source-version.mjs)
LINUX_SLIM_PLATFORM = linux-$$(node -e "process.stdout.write(process.arch==='x64'?'x64':'arm64')")

.PHONY: rehearse-upgrade
rehearse-upgrade: ## Rehearse an upgrade from the last release to this checkout: ARTIFACT=compose|all-in-one|cli [REHEARSE_ARGS=--from=X.Y.Z]
	@test -n "$(ARTIFACT)" || { echo "error: set ARTIFACT=compose|all-in-one|cli"; exit 1; }
	$(MAKE) rehearse-upgrade-$(ARTIFACT)

.PHONY: rehearse-upgrade-compose
rehearse-upgrade-compose: build-server build-web stage-compose-runner-cli ## Rehearse the compose stack's upgrade from the last release to this checkout (needs Docker)
	@command -v docker >/dev/null 2>&1 || { echo "error: docker not found — the compose rehearsal needs a Docker daemon"; exit 1; }
	@cd $(SERVER_DIR) && STIGMER_SERVER_VERSION=$(SOURCE_BUILD_VERSION) node scripts/bundle-slim.mjs --platform=$(LINUX_SLIM_PLATFORM)
	node test/install/rehearse-upgrade.mjs --artifact=compose $(REHEARSE_ARGS)

.PHONY: rehearse-upgrade-all-in-one
rehearse-upgrade-all-in-one: build-runner build-server build-web ## Rehearse the all-in-one image's upgrade from the last release to this checkout (needs Docker)
	@command -v docker >/dev/null 2>&1 || { echo "error: docker not found — the all-in-one rehearsal needs a Docker daemon"; exit 1; }
	node scripts/stage-all-in-one.mjs
	node test/install/rehearse-upgrade.mjs --artifact=all-in-one $(REHEARSE_ARGS)

.PHONY: rehearse-upgrade-cli
rehearse-upgrade-cli: build-runner build-server build-web ## Rehearse the CLI's `stigmer up` upgrade from the last release to this checkout
	@cd $(SERVER_DIR) && STIGMER_SERVER_VERSION=$(SOURCE_BUILD_VERSION) node scripts/bundle-slim.mjs
	node test/install/rehearse-upgrade.mjs --artifact=cli $(REHEARSE_ARGS)

# The `cloud` conformance targets have no target this repository can boot:
# the cloud edition is the TypeScript composition in the private stigmer-cloud
# repository. The cloud readout runs FROM stigmer-cloud — its spike boots the
# composition and sets the STIGMER_CONFORMANCE_CLOUD_* contract before running
# `npm run test:cloud -w @stigmer/conformance` here (test/conformance/README.md).
.PHONY: test-conformance-cloud
test-conformance-cloud: build-ts-stubs ## Run the Class A cloud suite against a PRE-PROVISIONED composition (STIGMER_CONFORMANCE_CLOUD_* set by the stigmer-cloud readout recipe)
	@test -n "$$STIGMER_CONFORMANCE_CLOUD_ADDRESS" || { echo "error: STIGMER_CONFORMANCE_CLOUD_ADDRESS unset — the cloud target is provisioned by stigmer-cloud's readout recipe (backend/services/stigmer-server/spike/README.md), not booted here"; exit 1; }
	npm run test:cloud -w @stigmer/conformance

.PHONY: test-conformance-all
test-conformance-all: ## Run both conformance slices (CRUD + execution)
	$(MAKE) test-conformance
	$(MAKE) test-conformance-execution
	@echo "Conformance suite complete (local + local-execution)."

# ─── Plugin Catalogue Testing ────────────────

# The order desk's shop (examples/apps/order-desk/shop) is no workspace: a
# person who runs `stigmer example get order-desk` installs it on its own,
# from its exact pins, with no lockfile, and so does this target. Its routes'
# test starts the built app, so it runs after the build.
.PHONY: test-example-shop
test-example-shop: ## Install the order desk's shop on its own, then typecheck, build and test it over HTTP
	cd examples/apps/order-desk/shop && npm install --no-audit --no-fund --no-package-lock
	cd examples/apps/order-desk/shop && npm run typecheck
	cd examples/apps/order-desk/shop && NEXT_TELEMETRY_DISABLED=1 npm run build
	cd examples/apps/order-desk/shop && npm test

.PHONY: test-plugins-static audit-plugins sync-plugins

# The official plugin marketplace (plugins/) read through
# @stigmer/plugin-package, the reader the CLI and the server use: the
# marketplace file, the pin file, the notice and the tree agree, every
# offered plugin installs under its own name.
# Deterministic, network-free; runs on every plugins/** PR. The typecheck
# covers the catalogue's own tooling (plugins/scripts) and the suite; a
# script nobody typechecks is a gate nobody hears. The build stages the
# package and asks npm what it would publish, so a vendored file npm would
# drop fails here rather than at the release. Structural validity of the
# plugin manifests against the contract is check-docs-yaml's job
# (authoring dir `plugins`).
test-plugins-static: ## Run the plugin catalogue's static suite (fast, no network)
	@npm run build -w @stigmer/eval-runtime --silent
	@npm run build -w @stigmer/plugin-package -w @stigmer/outbound --silent
	npm run typecheck -w @stigmer/plugins
	npm run test -w @stigmer/plugins
	npm run build -w @stigmer/plugins

# The vendor-catalogue audit (plugins/scripts/audit): reads the vendors'
# marketplaces named in plugins/vendor.json at their default branch (or a
# pinned commit) through the product's own preparation chain, probes every
# hosted MCP server unauthenticated, applies the inclusion rubric from
# plugins/README.md, and writes the report a maintainer rules on. Network;
# run by hand when the catalogue is curated and by the weekly refresh lane,
# never in a test. Arguments after `--` reach the script (`--out <dir>`
# required; `--ref owner/repo=<sha>` reproduces a past report).
audit-plugins: ## Audit the vendor catalogues against the inclusion rubric (network; ARGS="--out <dir>")
	@npm run build -w @stigmer/eval-runtime --silent
	@npm run build -w @stigmer/plugin-package -w @stigmer/outbound --silent
	npm run audit -w @stigmer/plugins -- $(ARGS)

# The catalogue sync (plugins/scripts/sync): makes the tree agree with
# plugins/vendor.json, copying every pinned folder from its source at its
# commit byte for byte and rewriting NOTICE and marketplace.json's plugin
# list. With `--from-audit <audit.json>` it first rewrites the pins from an
# audit's verdicts: every plugin that passes, new ones included, minus the
# strikes (plus any `--strike source/name=reason`).
# Network through `git` alone; a second run is a no-op.
sync-plugins: ## Sync the catalogue's vendored folders with plugins/vendor.json (git; ARGS="--from-audit <audit.json>")
	@npm run build -w @stigmer/eval-runtime --silent
	@npm run build -w @stigmer/plugin-package --silent
	npm run sync -w @stigmer/plugins -- $(ARGS)


# ─── Tidy ────────────────────────────────────

.PHONY: tidy
tidy: ## Run go mod tidy on all Go modules
	@for mod in $(GO_MODULES); do \
		echo "go mod tidy   $$mod"; \
		(cd $$mod && go mod tidy) || exit 1; \
	done

# ─── Lint & Check ────────────────────────────

.PHONY: fix lint lint-web typecheck-web verify-web run-web build-web clean-web clean-build-web \
       lint-desktop typecheck-desktop verify-desktop kill-desktop launch-desktop build-desktop clean-build-desktop release-desktop-local \
       lint-docs lint-docs-audit format-docs format-docs-check check-links tsdoc-check \
       check-docs-inventory check-conformance-inventory \
       test-web test-desktop test-runner-host test-e2e test-e2e-approval test-e2e-console-login test-e2e-first-hour test-e2e-single-org test-e2e-no-providers test-a11y check \
       check-prep check-go check-node check-site check-rust check-java
fix: ## Auto-fix linting and formatting issues
	@gofmt -s -w .
	-npm run lint:fix -w @stigmer/react-sdk
	-npm run lint -w client-apps/web -- --fix

lint: ## Run all linters and type checks
	@for mod in $(GO_MODULES); do \
		(cd $$mod && go vet ./...) || exit 1; \
	done
	@gofmt -s -w .
	@$(MAKE) -C apis lint
	npm run typecheck -w @stigmer/client
	npm run lint -w @stigmer/react-sdk
	npm run typecheck -w @stigmer/react-sdk
	npm run lint -w client-apps/web
	$(MAKE) -C site lint
	$(MAKE) -C site typecheck

# ─── Client Apps: Web (Next.js) ──────────────

run-web: ## Start web console dev server (Vite/Next)
	npm run dev -w client-apps/web

# build-libs, not the libs' tests: the export needs the built libs (the
# embed loader is copied from sdk/embed/dist), nothing more. The export
# itself runs as the `web#build` Turbo task (turbo.json says why out/ and
# .next/ are its outputs), through the same door as build:libs, so a second
# build over unchanged inputs is a replay, locally and in the PR lanes
# (.github/workflows/ci.turbo-cache.yaml). build-libs stays a prerequisite:
# the smoke-* targets stage every lib's dist, not only the console's.
build-web: build-libs ## Build web console for production
	npm run build:web

clean-web: ## Remove web build artifacts
	rm -rf client-apps/web/out client-apps/web/.next

clean-build-web: clean-web build-web ## Clean + build web console

lint-web: ## Lint web console and React SDK
	npm run lint -w @stigmer/react-sdk
	npm run lint -w client-apps/web

typecheck-web: ## Typecheck web console, SDK, and React SDK
	npm run typecheck -w @stigmer/client
	npm run typecheck -w @stigmer/react-sdk
	npm run typecheck -w client-apps/web

verify-web-routing: ## Verify every web route resolves through nginx.conf's static-export rules
	node scripts/verify-static-export-routes.mjs

verify-web: lint-web typecheck-web verify-web-routing test-web ## Lint, typecheck, routing gate and component tests for web

test-web: ## Run web console component tests (Vitest)
	npm run test -w client-apps/web

test-a11y: ## Run the SDK workspace-panel accessibility audit (real Chromium via Vitest browser mode)
	npm run build -w @stigmer/react-sdk
	npx playwright install chromium
	npm run test:a11y -w @stigmer/react-sdk

# ─── Client Apps: Desktop (Tauri v2 + Vite + React) ──

kill-desktop: ## Kill any running Stigmer desktop dev processes
	@-pkill -f "runner/dist/main" 2>/dev/null || true
	@-pkill -f "target/debug/stigmer" 2>/dev/null || true
	@-pkill -x stigmer 2>/dev/null || true
	@-pkill -f "cargo-tauri.*dev" 2>/dev/null || true
	@-lsof -ti :5173 | xargs kill 2>/dev/null || true
	@-caddy stop 2>/dev/null || true
	@-pkill -f "grpcwebproxy.*9091" 2>/dev/null || true

launch-desktop: kill-desktop ## Start desktop app in dev mode (Tauri + Vite hot-reload)
	rm -rf client-apps/desktop/node_modules/.vite
	npm install -w desktop
	$(MAKE) build-runner
	client-apps/desktop/scripts/setup-runner-dev.sh
	@if command -v caddy >/dev/null 2>&1 && grep -q 'localhost:9090' client-apps/desktop/.env.development 2>/dev/null; then \
		echo "Starting local dev proxy (:9090 HTTP)..."; \
		grpcwebproxy --backend_addr=localhost:8080 --run_tls_server=false --allow_all_origins --server_http_debug_port=9091 --server_http_max_read_timeout=120s --server_http_max_write_timeout=120s & \
		sleep 1; \
		caddy start --config client-apps/desktop/scripts/Caddyfile.dev; \
	fi
	npm run tauri:dev -w desktop
	@-caddy stop 2>/dev/null || true
	@-pkill -f "grpcwebproxy.*9091" 2>/dev/null || true

build-desktop: build-runner-slim ## Build desktop native binary (requires TAURI_SIGNING_PRIVATE_KEY)
	@if [ -z "$$TAURI_SIGNING_PRIVATE_KEY" ] && [ -z "$$TAURI_SIGNING_PRIVATE_KEY_PATH" ]; then \
		echo "warning: TAURI_SIGNING_PRIVATE_KEY not set — updater artifacts will not be signed"; \
		echo "  Set TAURI_SIGNING_PRIVATE_KEY or TAURI_SIGNING_PRIVATE_KEY_PATH to sign builds"; \
		echo "  Key location: ~/.tauri/stigmer.key"; \
		echo ""; \
	fi
	client-apps/desktop/scripts/stage-runner-slim.sh
	npm run tauri build -w desktop

clean-build-desktop: ## Clean + build desktop app
	rm -rf client-apps/desktop/dist client-apps/desktop/src-tauri/target
	$(MAKE) build-desktop

lint-desktop: ## Lint desktop app (TypeScript)
	npm run lint -w desktop

typecheck-desktop: ## Typecheck desktop app (TypeScript)
	npm run typecheck -w desktop

# Its own target so the CI lane can run the Rust check alone: lint and
# typecheck reach it there as turbo tasks over the affected packages.
# tauri-build refuses a bundle resource path that does not exist, and
# resources/runner and resources/runtime are gitignored (setup-runner-dev.sh
# links the runner and stages the runtime, the release stages both). A
# type-check reads none of their contents, so a clean checkout gets empty
# directories, which the scripts replace.
check-desktop-rust: ## Type-check the Tauri shell's Rust crate
	cd client-apps/desktop/src-tauri && \
		{ test -e resources/runner || mkdir -p resources/runner; } && \
		{ test -e resources/runtime || mkdir -p resources/runtime; } && \
		cargo check --quiet

# The Tauri shell's own Rust tests (deep links, the auth callback parser, the
# workspace commands), with the same resource-directory preamble as the check
# above. The runner host crate's tests are `make test-runner-host`.
test-desktop-rust: ## Run the Tauri shell's Rust tests
	cd client-apps/desktop/src-tauri && \
		{ test -e resources/runner || mkdir -p resources/runner; } && \
		{ test -e resources/runtime || mkdir -p resources/runtime; } && \
		cargo test --quiet

verify-desktop: lint-desktop typecheck-desktop check-desktop-rust test-desktop test-desktop-rust ## Lint, typecheck and test desktop (TS + Rust)

test-desktop: ## Run desktop app component tests (Vitest)
	npm run test -w desktop

test-runner-host: ## Test the stigmer-runner-host crate (+ prove the core builds without Tauri)
	cd crates/stigmer-runner-host && cargo build && cargo test

release-desktop-local: ## Debug build + install to /Applications
	$(MAKE) build-runner-slim
	client-apps/desktop/scripts/stage-runner-slim.sh
	cd client-apps/desktop && \
		cp src-tauri/tauri.conf.json src-tauri/tauri.conf.json.bak && \
		python3 -c "import json; f=open('src-tauri/tauri.conf.json','r+'); c=json.load(f); c.get('bundle',{}).pop('createUpdaterArtifacts',None); f.seek(0); json.dump(c,f,indent=2); f.truncate()" && \
		npm run tauri -- build --debug --bundles app; \
		EXIT_CODE=$$?; \
		mv src-tauri/tauri.conf.json.bak src-tauri/tauri.conf.json; \
		if [ $$EXIT_CODE -ne 0 ]; then exit $$EXIT_CODE; fi
	@echo ""
	@echo "Installing to /Applications..."
	@rm -rf "/Applications/Stigmer.app"
	@cp -R "client-apps/desktop/src-tauri/target/debug/bundle/macos/Stigmer.app" /Applications/
	@echo "Installed: /Applications/Stigmer.app"
	@echo ""
	@echo "Bundle size:"
	@du -sh "client-apps/desktop/src-tauri/target/debug/bundle/macos/Stigmer.app" | awk '{print "  .app bundle: " $$1}'
	@du -sh "client-apps/desktop/src-tauri/target/debug/stigmer" | awk '{print "  binary:      " $$1}'

# ─── Client Apps: Aliases ────

# The name the runner and the desktop app print when the runner binary is
# missing ("make desktop-dev").
desktop-dev: launch-desktop

tsdoc-check: ## Validate TSDoc quality for all TypeScript SDKs
	node scripts/turbo-set.mjs workspace tsdoc:check

# The three targets below install from the ROOT for test-e2e-approval's
# reason: `cd test/e2e && npm ci` prunes the root-hoisted packages of a local
# monorepo checkout, because test/e2e is a workspace member.
test-e2e: ## Run Playwright functional E2E tests (boots a fresh local stack unless one listens on :7234)
	npm ci
	cd test/e2e && npx playwright install --with-deps chromium && npx playwright test --project=functional

test-e2e-smoke: ## Run Playwright smoke tests against a deployed instance (set STIGMER_E2E_BASE_URL)
	npm ci
	cd test/e2e && npx playwright install --with-deps chromium && npx playwright test --project=smoke

test-e2e-all: ## Run all Playwright E2E tests (smoke + functional)
	npm ci
	cd test/e2e && npx playwright install --with-deps chromium && npx playwright test

test-e2e-approval: ## Run the deterministic HITL approval E2E (mock LLM, serial, full backend stack)
	# Install workspace deps from the ROOT (matches .github/workflows/ci.e2e.yaml).
	# `cd test/e2e && npm ci` would prune the root-hoisted packages because
	# test/e2e is a workspace member — fine in isolated CI, but it breaks a local
	# monorepo checkout. The browser fetch stays scoped to test/e2e.
	#
	# TWO invocations, two stack shapes (one Playwright run boots one stack):
	#   1. capture stack (local artifact store) — approval FLOW + disclosure
	#      specs; the gated vehicle is the shell category (writes apply-then-
	#      review there and never gate).
	#   2. file-gate stack (no artifact store) — the file-write GATE-CARD specs,
	#      the only shape where that surface exists.
	npm ci
	cd test/e2e && npx playwright install --with-deps chromium && \
		STIGMER_E2E_MOCK_LLM=1 npx playwright test --project=interactive-approval --workers=1 && \
		STIGMER_E2E_MOCK_LLM=1 STIGMER_E2E_FILE_GATES=1 npx playwright test --project=interactive-approval-gate --workers=1

test-e2e-console-login: ## Run the console sign-in E2E, the In your app handover and the embedding tutorial against a server in the OIDC posture (hermetic issuer, mock model, serial)
	# One stack shape of its own: test/support's local OIDC issuer
	# (local-oidc-issuer-main.ts) as a process, the server booted
	# with STIGMER_OIDC_ISSUER pointed at it and its runner on the mock model,
	# `next dev` in OIDC mode with the same coordinates
	# (test/e2e/fixtures/oidc.ts), and the OAuth MCP fixture whose login page
	# carries an opener policy (test/e2e/fixtures/oauth-mcp.ts). The In your app handover and the embedding
	# tutorial pack the built libraries, so they are built first. Root install for the same reason as
	# test-e2e-approval; needs the built server and runner.
	npm ci
	npm run build:libs
	cd test/e2e && npx playwright install --with-deps chromium && \
		STIGMER_E2E_OIDC=1 STIGMER_E2E_MOCK_LLM=1 npx playwright test --project=console-login --project=in-your-app --project=embed-tutorial --workers=1

test-e2e-first-hour: ## Run a developer's first hour, sign-up to the agent's first tool call, then every way to manage a plugin, on a fresh OIDC stack (hermetic issuer, mock model, OAuth tool server, serial)
	# One stack of its own, booted fresh so the journey's sign-up is the
	# server's first: the OIDC shape with the mock model and the OAuth MCP
	# fixture whose login page carries an opener policy, the server
	# announcing a client for installed apps so the CLI signs in. The
	# embedded step packs the built libraries, so they are built first;
	# needs the built server and runner. A deployed target runs the same
	# project with STIGMER_E2E_JOURNEY_TARGET and STIGMER_E2E_BASE_URL set
	# (test/e2e/helpers/first-hour/target.ts). After the journey, the
	# plugin-manage project walks every way to manage a plugin on the same
	# stack (local only; it skips on a deployed target).
	npm ci
	npm run build:libs
	cd test/e2e && npx playwright install --with-deps chromium && \
		STIGMER_E2E_OIDC=1 STIGMER_E2E_MOCK_LLM=1 STIGMER_E2E_FIRST_HOUR=1 npx playwright test --project=first-hour --project=plugin-manage --workers=1

test-e2e-single-org: ## Run the console E2E against the shipped server entry, which holds one organization (the open-source edition as a laptop runs it)
	# One stack shape of its own: the shipped entry in the trusted-local
	# posture with nothing seeded (test/e2e/fixtures/single-org.ts); every
	# other project boots the library entry, which holds several. Root install
	# for the same reason as test-e2e-approval; needs the built server and runner.
	npm ci
	cd test/e2e && npx playwright install --with-deps chromium && \
		STIGMER_E2E_SINGLE_ORG=1 npx playwright test --project=single-org

test-e2e-no-providers: ## Run the console E2E against a laptop whose runner reaches no model provider (readiness faces, refusal at create)
	# One stack shape of its own: the shipped entry, nothing seeded, its server
	# booted with STIGMER_RUNNER_PROVIDERS set and empty
	# (test/e2e/fixtures/no-providers.ts). Root install for the same reason as
	# test-e2e-approval; needs the built server and runner.
	npm ci
	cd test/e2e && npx playwright install --with-deps chromium && \
		STIGMER_E2E_NO_PROVIDERS=1 npx playwright test --project=no-providers

# Parallel CI gate.
#
# `check` runs in two stages:
#   1. check-prep  — strictly SEQUENTIAL. Everything that mutates the working
#      tree (go mod tidy, gofmt/eslint --fix, doc generation) or builds the
#      shared artifacts that later stages consume (@stigmer libs + proto stubs).
#   2. five domain buckets run CONCURRENTLY (`make -j`). Buckets are isolated by
#      toolchain/directory so they never write to the same files:
#        check-go    — go vet/test/build + buf lint + go binaries
#        check-node  — the ci.ts-workspace lane's typecheck/lint/tsdoc and
#                      web+desktop suites over the whole workspace, then the
#                      runner and server builds + dep hygiene
#        check-site  — vale, prettier --check, site lint/typecheck/build,
#                      link check (all under docs/ + site/)
#        check-rust  — desktop cargo test + runner-host crate
#        check-java  — Java proto stubs + SDK (mvn)
#
# After `make setup` once, `make check` needs nothing else, in a fresh worktree
# too: each bucket depends on the installs it reads (the standalone server's
# node_modules, site/'s yarn install, the Tauri shell's resource directories).
# That site install can leave site/yarn.lock modified: yarn records a content
# hash of each file:-linked @stigmer lib, and the hash follows the lib's built
# dist, so it moves whenever a lib differs from the build last committed.
# Every install of it is non-immutable, so a stale hash fails nothing; what a
# branch should do with the rewrite is stigmer/stigmer#1193.
#
# Wall-clock is now ~max(bucket) instead of the sum of every step.
JOBS ?= $(shell sysctl -n hw.ncpu 2>/dev/null || nproc 2>/dev/null || echo 5)

# `-Otarget` groups each bucket's output so the interleaved parallel logs stay
# readable. It requires GNU Make >= 4.0; the macOS system make is 3.81, which
# would choke on the flag, so only enable it when available.
MAKE_MAJOR := $(firstword $(subst ., ,$(MAKE_VERSION)))
OUTPUT_SYNC := $(shell test "$(MAKE_MAJOR)" -ge 4 2>/dev/null && echo -Otarget)

check: ## Run full CI gate locally (parallelized)
	$(MAKE) check-prep
	$(MAKE) -j$(JOBS) $(OUTPUT_SYNC) check-go check-node check-site check-rust check-java
	@echo ""
	@echo "✓ check passed"

# Stage 1 — sequential prep (tree mutations + shared artifact builds). The
# workspace libs' unit suites run here, before the parallel buckets, on
# purpose: the React suite alone is ~4 minutes of vitest workers, and it
# should not compete with the cargo, Maven and site builds of stage 2.
check-prep: ## Sequential prep for check: tidy, fix, build + test shared libs, build stubs, regenerate + verify docs
	$(MAKE) tidy
	$(MAKE) node_modules
	$(MAKE) fix
	$(MAKE) build-libs
	# The lane's libs job order: build, the Node-ESM gate over the dists, tests.
	node scripts/verify-esm-node.mjs
	$(MAKE) test-libs
	$(MAKE) build-ts-stubs
	$(MAKE) gen-sdk-docs
	$(MAKE) gen-sdk-docs-check
	$(MAKE) gen-ipc-fixtures
	$(MAKE) gen-ipc-fixtures-check
	$(MAKE) gen-authorization-model-check
	$(MAKE) agents-sync
	$(MAKE) agents-check

# Stage 2 — parallel buckets. Each bucket is internally sequential; libs + proto
# stubs are already built by check-prep, so no bucket rebuilds shared artifacts.
# check-node's turbo tasks still reach `^build`, as cache hits on check-prep's
# builds, and a hit leaves outputs already on disk untouched (measured on turbo
# 2.10.12: same inode and mtime; only a missing output is restored), so the
# site bucket reading those dists through its file: links sees no rewrite.
# The Go compile gate. `go build ./...` per module (oss#616's graph arm)
# compiles and links every package, so a committed stub that no other module
# imports (apis/stubs/go has no tests and sdk/go reaches none of it) still
# fails here and in ci.go-sdk instead of on a consumer's machine. vet then
# type-checks the test files build does not link.
check-go: ## check bucket: Go build/vet/test over every go.work module + buf lint
	@for mod in $(GO_MODULES); do \
		echo "build    $$mod"; \
		(cd $$mod && go build ./...) || exit 1; \
	done
	@for mod in $(GO_MODULES); do \
		echo "vet      $$mod"; \
		(cd $$mod && go vet ./...) || exit 1; \
	done
	$(MAKE) -C apis lint
	@for mod in $(GO_MODULES); do \
		echo "testing  $$mod"; \
		(cd $$mod && go test -race -timeout 30s ./...) || exit 1; \
	done

# The workspace half is the ci.ts-workspace lane's own calls, through the same
# wrapper, over the whole set where the lane takes the affected slice: a member
# added to the root `workspaces` list is checked here with no edit, and
# scripts/check-node-parity.test.mjs fails when the lane gains a call this gate
# does not make. The lane's browser-mode suite (test:a11y, a real Chromium) is
# the one call left to CI. The runner and server lines are their own lanes'.
check-node: $(SERVER_DIR)/node_modules ## check bucket: the TS workspace lane (typecheck, lint, tsdoc, web + desktop suites) + runner + server
	node scripts/turbo-set.mjs workspace typecheck
	node scripts/turbo-set.mjs workspace lint
	node scripts/turbo-set.mjs workspace tsdoc:check
	# The cloud-capability behavior inventory: every conformance
	# row has a test, every test tag names a row. Static — no target boots.
	$(MAKE) check-conformance-inventory
	npm run build:web
	# Runs after the web build on purpose: with a fresh out/ present, the
	# routing gate also cross-checks its derived export set against the
	# real artifact (hermetic mode elsewhere).
	$(MAKE) verify-web-routing
	node scripts/turbo-set.mjs workspace test --only=web
	node scripts/turbo-set.mjs workspace test --only=desktop
	cd $(RUNNER_DIR) && npm run typecheck
	cd $(RUNNER_DIR) && npm run build
	# Boot the compiled dist with plain node: vitest/tsx interop masks
	# ESM/CJS import crashes that kill `node dist/main.js` at startup (#399).
	cd $(RUNNER_DIR) && npm run verify:dist
	cd $(RUNNER_DIR) && npm run check-deps
	cd $(SERVER_DIR) && npm run typecheck
	cd $(SERVER_DIR) && npm run build
	# Same #399-class gate for the TS server's compiled entry.
	cd $(SERVER_DIR) && npm run verify:dist

check-site: ## check bucket: docs lint/format/links + site lint/typecheck/test/build
	@vale sync 2>/dev/null
	@vale $(DOCS_SOURCES)
	@$(PRETTIER_GUARD)
	@$(PRETTIER) --check --prose-wrap always $(DOCS_SOURCES)
	$(MAKE) check-docs-yaml
	$(MAKE) check-docs-inventory
	$(MAKE) -C site lint
	$(MAKE) -C site typecheck
	$(MAKE) -C site test-unit
	$(MAKE) -C site build
	@lychee --config .lychee.toml --root-dir . docs/

check-rust: ## check bucket: desktop cargo test + runner-host crate (mirrors ci.crate: fmt/clippy/build/test)
	$(MAKE) test-desktop-rust
	cd crates/stigmer-runner-host && cargo fmt --check
	cd crates/stigmer-runner-host && cargo clippy --all-targets -- -D warnings
	cd crates/stigmer-runner-host && cargo build && cargo test

check-java: ## check bucket: Java proto stubs + SDK (mvn)
	$(MAKE) build-java-sdk

# ─── Docs Linting ─────────────────────────────

# Every docs page, and nothing else: docs/AGENTS.md is a package guide owned by
# GUIDANCE_SOURCES below, and Vale's Stigmer vocabulary (Agent, Skill) would
# fight prose that is about coding agents and repo skills.
DOCS_SOURCES = $(shell find docs -path docs/_archive -prune -o \( -name '*.md' -o -name '*.mdx' \) -not -name AGENTS.md -print)

# Agent guidance (root AGENTS.md, nested package guides, .agents/**). The
# script is the one definition of which files count, so formatting and the
# gate never disagree about the set. Vale stays on docs/: guidance is
# maintainer prose, not user documentation.
GUIDANCE_SOURCES = $(shell node scripts/agents-check.mjs --list)

lint-docs: ## Lint documentation with Vale (strict, fails on warnings+)
	@command -v vale >/dev/null 2>&1 || { \
		echo ""; \
		echo "error: vale is not installed."; \
		echo ""; \
		echo "  make install-vale   — auto-detect OS and install"; \
		echo "  brew install vale   — macOS only"; \
		echo "  https://vale.sh    — manual install"; \
		echo ""; \
		exit 1; \
	}
	@vale sync 2>/dev/null
	@vale $(DOCS_SOURCES)

lint-docs-audit: ## Audit docs with Vale (non-blocking report)
	-@vale sync 2>/dev/null
	-@vale $(DOCS_SOURCES)

format-docs: ## Format documentation and agent guidance with Prettier
	@$(PRETTIER_GUARD)
	@$(PRETTIER) --write --prose-wrap always $(DOCS_SOURCES) $(GUIDANCE_SOURCES)

format-docs-check: ## Check documentation and agent guidance formatting (CI, no writes)
	@$(PRETTIER_GUARD)
	@$(PRETTIER) --check --prose-wrap always $(DOCS_SOURCES) $(GUIDANCE_SOURCES)

# ─── Agent Guidance ─────────────────────────────
# Root AGENTS.md, nested <package>/AGENTS.md guides and .agents/** are the
# repo-owned source of truth for coding agents (.agents/README.md). Cursor
# attaches a nested guide only through a glob rule that names it, so every
# guide has a generated shim in .cursor/rules/agents-*.mdc. The shims are
# committed generated artifacts, like the stubs: regenerate, never edit.

.PHONY: agents-sync agents-check

agents-sync: ## Regenerate the Cursor shims (.cursor/rules/agents-*.mdc) from every nested AGENTS.md and the hook config (.cursor/hooks.json)
	@node scripts/agents-check.mjs --sync

agents-check: ## Verify agent guidance: shims and hooks.json in sync, every cited path resolves, no private-record ids (CI)
	@node scripts/agents-check.mjs

check-docs-yaml: ## Validate every docs YAML block + raw examples/plugins/docs-agent manifests against the proto contracts, incl. platform-parity protovalidate rules (CI)
	@test -x node_modules/.bin/tsx || { echo "error: node_modules/.bin/tsx not found — run 'npm install' at the repo root"; exit 1; }
	@npm run build -w @stigmer/apis --silent
	@node_modules/.bin/tsx tools/codegen/src/generator/main.ts --target=docs-yaml-check --docs-dir docs --authoring-dirs examples,plugins,docs-agent --rules=enforce

# The docs snippet gate: every TypeScript, Go, Python and Java fence under
# docs/ compiles against the SDK it shows, or carries no-compile="<reason>"
# (scripts/check-docs-snippets.mjs; docs/STYLE.md, "Code examples"). The
# fences allowed to fail today are test/docs-snippets-known-failing.json,
# which may only shrink: BASE=<ref> refuses a list that grew against that
# ref's. Python is checked in a virtual environment with the stubs and the
# SDK installed, Java against the SDK's classpath; both are made under
# DOCS_SNIPPETS_DIR (ignored by git) unless their paths are given.
DOCS_SNIPPETS_DIR ?= .docs-snippets-toolchains
DOCS_SNIPPETS_PYTHON ?= $(DOCS_SNIPPETS_DIR)/venv/bin/python
DOCS_SNIPPETS_JAVA_CLASSPATH ?= $(DOCS_SNIPPETS_DIR)/java-classpath.txt
DOCS_SNIPPETS_MAVEN_REPO ?= $(HOME)/.m2/repository

.PHONY: check-docs-snippets docs-snippets-toolchains

check-docs-snippets: docs-snippets-toolchains ## Compile every TypeScript, Go, Python and Java docs fence against its SDK; BASE=<ref> holds the known-failing list to that ref's (CI)
	@npm run build:libs --silent
	node scripts/check-docs-snippets.mjs --python=$(abspath $(DOCS_SNIPPETS_PYTHON)) --java-classpath=$(abspath $(DOCS_SNIPPETS_JAVA_CLASSPATH)) $(if $(BASE),--base=$(BASE))

# The classpath step calls the dependency plugin by its coordinates, at the
# version sdk/java/pom.xml pins, and with -ntp, not -q, so a failed download
# names its cause; the `dependency:` prefix hid it behind "No plugin found" (#3286).
docs-snippets-toolchains: ## The Python venv and Java classpath the docs snippet gate compiles against, from this tree's stubs and SDKs
	@test -x $(DOCS_SNIPPETS_PYTHON) || python3 -m venv $(DOCS_SNIPPETS_DIR)/venv
	@$(DOCS_SNIPPETS_PYTHON) -m pip install --quiet --disable-pip-version-check ./apis/stubs/python/stigmer ./sdk/python
	@mkdir -p $(DOCS_SNIPPETS_DIR)
	@cd apis/stubs/java && mvn -q -B install -DskipTests -Dmaven.repo.local=$(DOCS_SNIPPETS_MAVEN_REPO)
	@cd sdk/java && mvn -q -B install -DskipTests -Dmaven.repo.local=$(DOCS_SNIPPETS_MAVEN_REPO) && mvn -B -ntp org.apache.maven.plugins:maven-dependency-plugin:build-classpath -Dmdep.outputFile=$(abspath $(DOCS_SNIPPETS_JAVA_CLASSPATH)) -Dmaven.repo.local=$(DOCS_SNIPPETS_MAVEN_REPO)

report-docs-yaml-rules: ## Protovalidate rule report over docs YAML manifests (never fails)
	@test -x node_modules/.bin/tsx || { echo "error: node_modules/.bin/tsx not found — run 'npm install' at the repo root"; exit 1; }
	@npm run build -w @stigmer/apis --silent
	@node_modules/.bin/tsx tools/codegen/src/generator/main.ts --target=docs-yaml-check --docs-dir docs --rules=report

check-docs-inventory: ## Verify every docs page is classified in docs/_inventory/classification.yaml (CI)
	$(MAKE) -C site check-docs-inventory

check-conformance-inventory: ## Verify every conformance row of test/conformance/inventory/cloud-capabilities.yaml has a test and every tag names a row, and run the conformance and test-support unit tests (CI)
	npm run inventory:check -w @stigmer/conformance
	npm run test:unit -w @stigmer/conformance
	npm test -w @stigmer/test-support

check-links: ## Check for broken links in documentation
	@command -v lychee >/dev/null 2>&1 || { \
		echo ""; \
		echo "error: lychee is not installed."; \
		echo ""; \
		echo "  brew install lychee   — macOS"; \
		echo "  cargo install lychee  — any platform"; \
		echo "  https://lychee.cli.rs — manual install"; \
		echo ""; \
		exit 1; \
	}
	@lychee --config .lychee.toml --root-dir . docs/

# ─── Dependencies ─────────────────────────────

.PHONY: check-deps
check-deps: ## Verify runner LangChain dependency hygiene (no duplicate @langchain/core)
	@cd $(RUNNER_DIR) && npm run check-deps



# ─── Local Dev ────────────────────────────────

.PHONY: install-cli-shim
install-cli-shim: node_modules ## Install ~/bin/stigmer — a shim running the @stigmer/cli TypeScript source via tsx
	@mkdir -p $(HOME)/bin
	@# --tsconfig is required: tsx applies a tsconfig's jsx setting only to files it
	@# matches, and no per-package config covers the cross-package JSX source the CLI
	@# imports (@stigmer/ink-ui, @stigmer/react-sdk). tsconfig.tsx.json forces the automatic
	@# JSX runtime tree-wide so those components don't fall back to classic React.createElement.
	@# Each line is one printf argument with its paths spelled $(CURDIR)/..., so
	@# scripts/lane-triggers.test.mjs reads which source the shim runs.
	@printf '%s\n' '#!/bin/sh' '# Auto-generated by `make install-cli-shim` — runs the @stigmer/cli TypeScript source via tsx.' '# --tsconfig applies jsx: react-jsx across all from-source packages (see tsconfig.tsx.json).' 'exec "$(CURDIR)/node_modules/.bin/tsx" --tsconfig "$(CURDIR)/tsconfig.tsx.json" "$(CURDIR)/client-apps/cli/src/cli/stigmer.ts" "$$@"' > $(HOME)/bin/stigmer
	@chmod +x $(HOME)/bin/stigmer
	@echo "installed: $(HOME)/bin/stigmer  (runs the CLI from source)"
	@command -v stigmer >/dev/null 2>&1 || echo "note: add $(HOME)/bin to your PATH, then reopen your shell, to use 'stigmer'"

.PHONY: install-temporal-cli
install-temporal-cli: node_modules ## Install ~/bin/temporal — the pinned, checksum-verified Temporal CLI `stigmer up` runs
	@mkdir -p $(HOME)/bin
	@# The product's own downloader (client-apps/cli/src/local/temporal/download.ts), run from
	@# source: the version pin, the checksums.txt verification and the retry are the ones
	@# `stigmer up` uses. CI runs this same script through .github/actions/temporal-cli, so a laptop
	@# and a lane run the same Temporal. The downloader reads @stigmer/artifact-fetch's dist.
	@npm run build --silent -w @stigmer/artifact-fetch
	@"$(CURDIR)/node_modules/.bin/tsx" "$(CURDIR)/client-apps/cli/scripts/install-temporal-cli.ts" --bin-dir "$(HOME)/bin"
	@command -v temporal >/dev/null 2>&1 || echo "note: add $(HOME)/bin to your PATH, then reopen your shell, to use 'temporal'"

.PHONY: local
local: node_modules build-ts-stubs install-cli-shim build-server build-runner ## One-shot local setup: JS deps + proto stubs + a built server and runner + a `stigmer` command
	@rm -f bin/stigmer 2>/dev/null || true
	@echo "built: the server ($(SERVER_DIR)/dist) and runner ($(RUNNER_DIR)/dist)"
	@echo ""
	@echo "Now run:"
	@echo "  stigmer up          # start the local stack"
	@echo "  stigmer --help"
	@echo ""
	@echo "Local agents run on Anthropic Claude models:"
	@echo ""
	@echo "  export ANTHROPIC_API_KEY=sk-ant-...   # or run: stigmer setup"
	@echo ""

# ─── Site ─────────────────────────────────────

.PHONY: site run-site build-site clean-build-site preview-site preview docs-build gen-llms

site: run-site ## Start the documentation website with hot reload

run-site:
	$(MAKE) -C site dev

build-site: lint-docs
	$(MAKE) -C site build
	@if ! git diff --quiet site/yarn.lock 2>/dev/null; then \
		echo ""; \
		echo "WARNING: site/yarn.lock was updated by yarn install."; \
		echo "Commit the updated lockfile before pushing:"; \
		echo ""; \
		echo "  git add site/yarn.lock"; \
		echo ""; \
	fi

clean-build-site:
	$(MAKE) -C site clean
	$(MAKE) build-site

preview-site:
	$(MAKE) -C site preview

preview: preview-site

docs-build: build-site ## Build the documentation site (production)

gen-llms: site-deps ## Generate LLM-friendly output (llms.txt, llms-full.txt, per-page .md)
	cd site && yarn generate-llms

# ─── Release ──────────────────────────────────

.PHONY: release release-pins release-preflight
# A release hold is a file, not a memory. RELEASE_HOLD.md at the root names a
# change that is merged on main but must not ship until another has merged
# too; while it exists nothing tags, and the maintainer who lands the awaited
# change deletes the file in that same pull request. Both routes to a tag run
# this: `make release` depends on it, and the release procedure the coding
# agents follow (.agents/skills/release-stigmer-oss) runs it as its first step,
# because that procedure tags by hand to carry release notes.
release-preflight: ## Refuse to release while RELEASE_HOLD.md exists at the repository root
	@if [ -f RELEASE_HOLD.md ]; then \
		echo "error: a release hold is in force (RELEASE_HOLD.md); nothing tags until it is lifted:"; \
		echo ""; \
		cat RELEASE_HOLD.md; \
		exit 1; \
	fi
	@echo "release preflight OK: no hold"

# The release pins travel in the commit the tag is cut from: the compose
# stack pin in docker-compose.yml + .env.example (the release lane cannot
# push the bump to the protected main — GH006 on v3.14.0 and v3.14.1), the
# Kubernetes operator chart's Chart.yaml (version == appVersion; the
# operator's image tag is v<appVersion>, and release.npm-libs refuses to
# package on a mismatch), and the install and upgrade examples on the
# self-hosting pages (the release a reader checks out for Docker Compose and
# the chart version for `helm upgrade`). `make release` refuses to tag until every pin names the
# new version. perl, not sed -i: the recipe must run the same on macOS and
# Linux.
release-pins: ## Bump the release pins to version=X.Y.Z (compose stack, operator chart, self-hosting pages); commit before `make release`
	@[ -n "$(version)" ] || { echo "usage: make release-pins version=X.Y.Z"; exit 1; }
	@echo "$(version)" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$$' || { echo "error: version must be X.Y.Z (got '$(version)')"; exit 1; }
	@perl -pi -e 's/STIGMER_VERSION:-v[0-9A-Za-z.+-]+/STIGMER_VERSION:-v$(version)/g' docker-compose.yml
	@perl -pi -e 's/^#STIGMER_VERSION=.*/#STIGMER_VERSION=v$(version)/' .env.example
	@perl -pi -e 's/^version: .*/version: $(version)/; s/^appVersion: .*/appVersion: "$(version)"/' deploy/helm/stigmer-operator/Chart.yaml
	@perl -pi -e 's/^STIGMER_VERSION=v[0-9A-Za-z.+-]+$$/STIGMER_VERSION=v$(version)/; s/^(\s+--version )[0-9A-Za-z.+-]+( \\)$$/$${1}$(version)$${2}/' docs/guides/self-hosting/docker-compose.mdx docs/guides/self-hosting/operations.mdx
	@echo "release pins set to $(version):"; git --no-pager diff --stat -- docker-compose.yml .env.example deploy/helm/stigmer-operator/Chart.yaml docs/guides/self-hosting/docker-compose.mdx docs/guides/self-hosting/operations.mdx

# The new tag is the newest stable v* tag bumped by `bump=`, or v0.1.0 when
# the line has no stable tag yet, whatever `bump=` says
# (scripts/lib/line-base.mjs, the rule the dev lanes take their base from).
release: release-preflight ## Tag and push a release (usage: make release [bump=patch|minor|major]); run `make release-pins` and commit first
	@LATEST_TAG=$$(node scripts/lib/line-base.mjs --latest) || exit 1; \
	NEW_VERSION=$$(node scripts/lib/line-base.mjs --bump="$(bump)") || exit 1; \
	NEW_TAG="v$$NEW_VERSION"; \
	if git rev-parse "$$NEW_TAG" >/dev/null 2>&1; then \
		echo "error: tag $$NEW_TAG already exists" && exit 1; \
	fi; \
	COMPOSE_PIN=$$(git show HEAD:docker-compose.yml | sed -n -E 's/.*STIGMER_VERSION:-v([0-9A-Za-z.+-]+).*/\1/p' | sort -u | tr '\n' ' ' | sed 's/ $$//'); \
	ENV_PIN=$$(git show HEAD:.env.example | sed -n -E 's/^#STIGMER_VERSION=v(.*)$$/\1/p'); \
	CHART_PIN=$$(git show HEAD:deploy/helm/stigmer-operator/Chart.yaml | sed -n -E 's/^version: (.*)$$/\1/p'); \
	CHART_APP_PIN=$$(git show HEAD:deploy/helm/stigmer-operator/Chart.yaml | sed -n -E 's/^appVersion: "?([^"]*)"?$$/\1/p'); \
	INSTALL_PIN=$$(git show HEAD:docs/guides/self-hosting/docker-compose.mdx | sed -n -E 's/^STIGMER_VERSION=v(.*)$$/\1/p'); \
	DOCS_PIN=$$(git show HEAD:docs/guides/self-hosting/operations.mdx | sed -n -E 's/^STIGMER_VERSION=v(.*)$$/\1/p; s/^ +--version ([0-9A-Za-z.+-]+) \\$$/\1/p' | sort -u | tr '\n' ' ' | sed 's/ $$//'); \
	if [ "$$COMPOSE_PIN" != "$$NEW_VERSION" ] || [ "$$ENV_PIN" != "$$NEW_VERSION" ] || [ "$$CHART_PIN" != "$$NEW_VERSION" ] || [ "$$CHART_APP_PIN" != "$$NEW_VERSION" ] || [ "$$INSTALL_PIN" != "$$NEW_VERSION" ] || [ "$$DOCS_PIN" != "$$NEW_VERSION" ]; then \
		echo "error: the release pins at HEAD do not all name $$NEW_VERSION:"; \
		echo "  docker-compose.yml     STIGMER_VERSION:-v$$COMPOSE_PIN   (a fresh clone runs this stack)"; \
		echo "  .env.example           #STIGMER_VERSION=v$$ENV_PIN"; \
		echo "  deploy/helm/stigmer-operator/Chart.yaml  version=$$CHART_PIN appVersion=$$CHART_APP_PIN   (the operator's image tag is v<appVersion>; release.npm-libs refuses to package on a mismatch)"; \
		echo "  docs/guides/self-hosting/docker-compose.mdx  $$INSTALL_PIN   (the release tag a reader clones)"; \
		echo "  docs/guides/self-hosting/operations.mdx  $$DOCS_PIN   (the Docker Compose and Helm upgrade examples)"; \
		echo "Bump them in a pull request, and tag the merged commit:"; \
		echo "  make release-pins version=$$NEW_VERSION"; \
		echo "  (.agents/skills/release-stigmer-oss/SKILL.md, section 3)"; \
		exit 1; \
	fi; \
	echo "$${LATEST_TAG:-no release yet} -> $$NEW_TAG (release pins OK)"; \
	git tag -a "sdk/go/$$NEW_TAG" -m "Release sdk/go $$NEW_TAG"; \
	git tag -a "$$NEW_TAG" -m "Release $$NEW_TAG"; \
	for t in "sdk/go/$$NEW_TAG" "$$NEW_TAG"; do \
		echo "  pushing $$t"; \
		git push origin "$$t"; \
	done
	@echo ""
	@echo "Tags pushed. CI will handle:"
	@echo "  - Protos to BSR                  (release.buf.yaml)"
	@echo "  - CLI binaries + GitHub release  (release.cli.yaml)"
	@echo "  - Desktop installers on the release (release.desktop.yaml)"
	@echo "  - @stigmer/* npm packages        (release.npm-libs.yaml)"
	@echo "    + the server, Enterprise server, runner, all-in-one and Kubernetes operator images on GHCR,"
	@echo "      and the operator's chart at oci://ghcr.io/stigmer/charts/stigmer-operator, each smoked"
	@echo "      before it is promoted or pushed"
	@echo "  - The sandbox runner image, amd64 and arm64 (release.sandbox-cloud.yaml; the operator waits for it)"
	@echo "  - Go SDK (go get)                (sdk/go tag auto-cached by proxy.golang.org)"
	@echo "  - stigmer-sdk + stigmer-apis PyPI  (release.python-sdk.yaml)"
	@echo "  - MCP server Docker image        (release.mcp-server.yaml)"
	@echo "  - Live check on real providers   (ci.live.yaml, after the npm release)"

# ─── Dev Publishing ───────────────────────────
# A dev build of a commit of main, published to Stigmer's own registries for
# compositions that embed the server (never to npmjs.com or ghcr.io). See
# .github/workflows/docs/dev-publishing.md; unmerged work is staged as tarballs
# with scripts/stage-server-library.mjs, which publishes nothing.

.PHONY: publish-dev
publish-dev: ## Publish a dev build of main via the release.dev workflow (usage: make publish-dev [base=X.Y.Z])
	@command -v gh >/dev/null 2>&1 || { echo "error: gh CLI not found — install from https://cli.github.com"; exit 1; }
	@set -e; \
	echo "Dispatching release.dev on main (base: $(or $(base),auto))"; \
	gh workflow run release.dev.yaml --ref main $(if $(base),-f base_version="$(base)",); \
	echo ""; \
	echo "Dispatched. Follow the run with:"; \
	echo "  gh run watch \$$(gh run list --workflow=release.dev.yaml --branch main --limit 1 --json databaseId --jq '.[0].databaseId')"

# ─── Clean ────────────────────────────────────

.PHONY: clean
clean: ## Remove all build artifacts
	rm -rf bin/ coverage/ coverage.txt coverage.html
	rm -rf $(SERVER_DIR)/dist/ $(SERVER_DIR)/dist-slim/
	rm -rf client-apps/web/out/ client-apps/web/.next/
	$(MAKE) -C apis clean
