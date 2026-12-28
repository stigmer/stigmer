# stigmer-server

**What this directory is**: the control plane of the Stigmer OSS edition —
the server `stigmer up` launches. A single-tenant TypeScript service serving
the unified one-port gRPC/gRPC-Web/Connect transport over a `node:sqlite`
store, with Temporal workers for the execution engine.

## Contract promise

The wire contract is shared: the cloud composition, the runner, every
published SDK, and every database a release wrote all speak it.
Byte-pinned identifiers, error copy, and streaming behavior are contract —
every deliberate exception is noted at the code that makes it, and nothing
diverges silently. The conformance suite
(`test/conformance/`, targets `local` and `local-execution`) is the gate for
every change that lands here.

## Docker image

The official image `ghcr.io/stigmer/stigmer-server` packages the same `@stigmer/server-slim` artifact the CLI acquires — unified port, bundled web console, sqlite by default — for linux/amd64 and linux/arm64. `stigmer up` remains the front door for laptops; the image is the alternative when you want the server contained or on a machine without the CLI:

```bash
docker run -d --name stigmer-server \
  -p 7234:7234 -p 7235:7235 \
  -v stigmer-data:/data \
  ghcr.io/stigmer/stigmer-server:latest
```

The console is on `http://localhost:7234`, the API on the same port (gRPC, gRPC-Web, Connect, REST), and artifact downloads on 7235. `/data` holds ALL state — the database, skill storage, artifacts, and the auto-generated encryption keys — in the exact layout of a bare-metal `~/.stigmer`, so the volume is the complete backup and is portable to and from a `stigmer up` install. Losing the volume loses the encryption keys with it, which makes every encrypted value in a copied database unrecoverable — treat the volume as the unit of backup. With a bind mount instead of a named volume, `chown 1000` the host directory first (the server runs as the non-root `node` user). Set `DATABASE_URL` to run against Postgres instead of sqlite (its connection pool holds `DATABASE_POOL_MAX` connections, default 20, and a request that cannot get one within `DATABASE_POOL_CHECKOUT_TIMEOUT_MS`, default 10000, is answered Unavailable, "try again", instead of waiting; every replica holds its own pool, so replicas times `DATABASE_POOL_MAX`, plus any other pool on the database and Temporal's, must fit the database's `max_connections`; a licensed Enterprise server holds a second pool bounded by the same two settings, so count it twice); point `TEMPORAL_HOST_PORT` at a reachable Temporal for the execution engine (the server serves without one — executions wait until it connects; a Temporal that requires TLS, mutual TLS or an API key takes the `STIGMER_TEMPORAL_*` settings listed in `@stigmer/temporal-codecs`' `connection/config.ts`; runners that discover Temporal from the server are handed that same address unless `STIGMER_RUNNER_BOOTSTRAP_TEMPORAL_ADDRESS` names one they can reach, such as the external ingress of a Temporal the server dials by a cluster-internal name, and are handed an MCP bridge for their built-in tools only when `STIGMER_RUNNER_BOOTSTRAP_MCP_BRIDGE_ENDPOINT` names one, an https URL (http on loopback); the docker-compose stack that wires all of this arrives with the self-host tier).

Tags: one per release (`vX.Y.Z`); `latest` moves only to stable releases, and only after the pushed image has boot-smoked on native runners of both architectures (`release.npm-libs.yaml`). Local build + smoke: `make smoke-docker-image`.

The same Dockerfile builds `ghcr.io/stigmer/stigmer-server-ee`, Stigmer Enterprise, from a tree the same bundler makes with Enterprise's entry (`bundle-slim.mjs --entry-package`); `ee/server/README.md` describes that image.

## Two artifacts, one server

Every release publishes this directory twice, for two different readers:

| Package | What it is | Who installs it |
|---|---|---|
| `@stigmer/server-slim` | The self-contained deployable: an esbuild bundle of the server with the web console and one platform's Temporal native bridge. Exports nothing. | `stigmer up` (the CLI acquires it on demand) and the Docker image above. |
| `@stigmer/server` | The composable library: `composeServer`, the extension registry, the pipeline primitives and the driver seams, as compiled TypeScript with declarations. | A composition that runs this server with its own extensions — the Stigmer Cloud control plane is one. |

Same source, same version, same tag. The slim artifact is what you run; the library is what you build on.

## Consuming as a library

```bash
npm install @stigmer/server@0.1.0 @stigmer/apis@0.1.0 @stigmer/temporal-codecs@0.1.0
```

Pin all three to the same exact version. The library's own dependencies on `@stigmer/apis` and `@stigmer/temporal-codecs` are pinned to its release version, so matching pins give you one copy of each and one `@bufbuild/protobuf` registry; a mismatch gives you two, and protobuf-es schemas from two registries do not compare equal.

The contract is the barrel, [`src/index.ts`](src/index.ts): the compose entry (`composeServer`, `loadConfig`, `createLogger`), the process body (`runServer`), the extension-point types (`ServerExtension` and the seven registry points), the pipeline primitives extension services and gate steps are built from, the driver interfaces (`Store`, `ArtifactStorage`, `ModelCatalogProvider`, `RunnerCredentialProvider`, `SandboxProvisioner`, `ChannelRuntime`, `OutboundEgressPolicy` with its two exported postures), the worker-factory types, and the Postgres driver constructor. Everything below the barrel is internal and may change between releases without notice; everything on it changes only through a review gate. Deep imports (`@stigmer/server/dist/...`) are unsupported. If your composition needs something that is not exported, that is a seam request — open an issue describing the behaviour you need.

One data file is published beside the barrel, through its own exports entry: `@stigmer/server/authorization-model.json`, the compiled authorization model (OpenFGA's JSON, generated from [`fga/model`](fga/model), whose README states the file's contract). Every edition reads those bytes: this server evaluates them, and an edition that runs OpenFGA applies them as they are. The file changes only with a model change, and the release that carries one names it in its notes.

A composition is a small program:

```ts
import { composeServer, loadConfig, createLogger } from "@stigmer/server";
import type { ServerExtension } from "@stigmer/server";

const config = loadConfig();
const logger = createLogger({ level: config.logLevel, pretty: config.env === "local" });
const myExtension: ServerExtension = { /* services, workers, verifiers, drivers, ... */ };
const server = await composeServer({ config, logger, extensions: [myExtension] });
```

A composition that is a whole process, rather than a library inside one, boots through the same process body the shipped server does: `runServer({ extensions: [myExtension] })` reads the config, makes the logger, composes, starts, prints the ready line and runs the drain on SIGTERM or SIGINT. An entry that needs the config or the logger to build its units (a pool over `DATABASE_URL`, a key it must verify first) passes a function instead, `runServer({ extensions: ({ config, logger }) => buildUnits(config, logger) })`, called once after both exist and before composition; its rejection rejects `runServer` as a composition failure does. Such an entry composes `openSourceEdition`, the shipped server's one unit, when it has nothing of its own to add. An edition above open source that signs its own tokens as the open-source server does registers `openSourcePlatformTokenKeyRing()` as its `drivers.platformTokenKeys`: the library generates that ring unasked for open source alone.

A unit receives the composition's own instances at `onComposed` (`ComposedServices`): the bound Authorizer and list scope, the identity accounts' store and create path, and `grants`, the policy store binding's reads (`findByResource`, `findScopeTuple`), for a unit's repair or grant gate, and `resourceOrganizations`, which organization a resource belongs to (its scope links, else its row's `metadata.org`), for a grant gate where the posture stores no scope link, as open source's own authorization does not. Writes go through the Grant RPCs, never this store.

Versions are lockstep with the platform (`vX.Y.Z` tags on this repository). Pre-release builds for cross-repository work publish under the `dev` dist-tag as `X.Y.Z-dev.<stamp>.g<sha12>`, naming the commit they were built from (`.github/workflows/docs/dev-publishing.md`); pin them exactly, never by tag, and never in a production image.

The contract has a compile-time consumer in this repository, [`test/extension-consumer`](../../../test/extension-consumer): a fake extension that typechecks against the barrel alone on every PR, and again against the packed tarball in the consumer-install smoke (`npm run verify:consumer`).

## Development

Standalone package (own lockfile, not an npm workspace — the runner's model):

```bash
npm install          # after: npm run build -w @stigmer/apis (repo root)
npm run typecheck
npm test
npm run build && npm run verify:dist    # compiled entry, booted with plain node
npm run build:slim && npm run verify:slim
```

Or from the repo root: `make build-server`, `make test-server`.

To fill a running Stigmer with the design's sample organization (people, agents
and their versions, conversations, eval runs and weeks of graded history), and
read every drawn number back, see
[`scripts/sample-org/README.md`](scripts/sample-org/README.md)
(`make sample-org`).

The binding laws and read-order for this service are in [`AGENTS.md`](AGENTS.md)
beside this file; repo-wide laws are in the root `AGENTS.md`.
