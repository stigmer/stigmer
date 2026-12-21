# @stigmer/client

TypeScript client for [Stigmer](https://stigmer.ai), the open-source backend for the agents in your product. Provides typed API clients for every Stigmer resource with authentication, error handling, and cross-resource search.

## Installation

```bash
npm install @stigmer/client @stigmer/apis @bufbuild/protobuf
```

`@stigmer/apis` and `@bufbuild/protobuf` are peer dependencies.

### Node.js

`@stigmer/client/node` (`createNodeClient`) connects over `@connectrpc/connect-node`, a third peer dependency. It is optional, so a browser app doesn't install it; a Node.js app that imports `@stigmer/client/node` adds it:

```bash
npm install @stigmer/client @stigmer/apis @bufbuild/protobuf @connectrpc/connect-node
```

Without it, Node.js stops with `Cannot find package '@connectrpc/connect-node'`. The client declares Node.js 22 (22.13 or newer) or Node.js 23.4 or newer.

## Quick Start

### Server-to-server (static API key)

```typescript
import { Stigmer } from "@stigmer/client";

const stigmer = new Stigmer({
  baseUrl: "https://api.stigmer.ai",
  apiKey: process.env.STIGMER_API_KEY, // "stk_…"
});

const agent = await stigmer.agent.get("agent-id");
```

### Browser / rotating credentials

```typescript
import { Stigmer } from "@stigmer/client";

const stigmer = new Stigmer({
  baseUrl: "https://api.stigmer.ai",
  getAccessToken: () => authStore.getToken(),
  onUnauthenticated: () => router.push("/login"),
});

const agents = await stigmer.agent.list({ org: "my-org" });
```

### A token your backend mints

`createTokenCache` asks your backend for a token once and keeps it until a minute before it expires, instead of on every request. Concurrent requests at page load share one fetch, and a failed fetch is tried again on the next request.

```typescript
import { Stigmer, createTokenCache } from "@stigmer/client";

const tokens = createTokenCache(async () => {
  const res = await fetch("/api/stigmer-token");
  return res.json(); // { accessToken, expiresAt }
});

const stigmer = new Stigmer({
  baseUrl: "https://api.stigmer.ai",
  getAccessToken: tokens.getAccessToken,
});

// When your user signs out, so their token is never sent for the next person:
tokens.invalidate();
```

## Resource Clients

Every resource type has a typed client accessible as a property on the `Stigmer` instance:

| Property           | Resource                                                |
| ------------------ | ------------------------------------------------------- |
| `activity`         | Recent Session activity for the caller                  |
| `agent`            | Agent definitions and versions                          |
| `apiKey`           | API keys for users and service accounts                 |
| `billing`          | Billing accounts, Stripe sessions, and model pricing    |
| `channel`          | Web, Slack, and WhatsApp channels for Agents            |
| `channelapp`       | Slack and WhatsApp apps that serve Channels             |
| `environment`      | Sandbox packages and network settings                   |
| `eval`             | Each Agent's test cases, versioned                     |
| `evalrun`          | Execute Agent test cases and read results               |
| `federationIssuer` | Trusted issuers for federated sign-in                   |
| `file`             | Upload Files, read metadata, and get download URLs      |
| `github`           | Browse GitHub repositories, branches, and files         |
| `grant`            | Assign and revoke access roles                          |
| `identityAccount`  | User and machine identities                             |
| `invitation`       | Invite people to an Organization                        |
| `license`          | Signed licenses for self-hosted deployments             |
| `manifest`         | Apply YAML manifests across resource kinds              |
| `memory`           | Facts an Agent can recall about a person                |
| `oauthapp`         | An Organization's OAuth apps for external sign-in       |
| `organization`     | Organizations and their settings                        |
| `plan`             | Cloud plans and their entitlements                      |
| `platform`         | Server information, model readiness, and license status |
| `plugin`           | Versioned packages of Agent capabilities                |
| `providerkey`      | An Organization's model provider keys                   |
| `routine`          | Saved Agent invocations that can run on a schedule      |
| `run`              | Agent turns, execution events, and usage reports        |
| `score`            | Human feedback and automated grades for Runs            |
| `scoringrule`      | AI grading settings for an Agent                        |
| `search`           | Search across resource kinds                            |
| `session`          | Conversations with Agents                               |
| `skill`            | Versioned knowledge and instructions for Agents         |
| `subscription`     | An Organization's plan, entitlements, and agent hours   |
| `team`             | Organization members grouped for shared access          |
| `tokens`           | Mint user tokens with a service account                 |
| `vault`            | Secrets and connections for Agents                      |

A vault's entries are written through its entry calls, not through `create`
or `update`: `stigmer.vault.setSecrets`, `setConnection`, `removeSecrets` and
`removeConnections`. `create` starts the vault empty, and `update` changes its
name, description and external id while keeping the entries as stored.

### Billing

An organization's billing account (its Stripe customer), the Stripe portal
and card setup sessions. Token usage is read from the run client's usage
reports (`getRunUsageReport`, `getSessionUsageReport`, `getAgentUsageReport`,
`getOrgUsageReport`), counted in tokens and never priced. Queries
require `can_view_billing` on the org and the org's own billing commands
require `can_manage_billing`. The model catalog calls
(`listModelPricingBaselines`, `upsertModelPricingBaseline`,
`retireModelPricingBaseline`) require `can_manage_model_pricing` on the
platform:

```typescript
const account = await stigmer.billing.getBillingAccount(org);

const { setupUrl } = await stigmer.billing.createPaymentMethodSetupSession({
  org,
  successUrl: "https://example.com/billing?setup=success",
  cancelUrl: "https://example.com/billing",
});
```

### Common operations

```typescript
// Create
const agent = await stigmer.agent.create({
  name: "my-agent",
  org: "my-org",
  description: "Turns a customer's ledger into a variance report",
  instructions: "Be helpful and concise.",
});

// Get by ID
const agent = await stigmer.agent.get("agent-id");

// Get by reference (org + slug)
const agent = await stigmer.agent.getByReference({
  org: "my-org",
  slug: "my-agent",
});

// Update: name the agent by id, give the new values, and name the fields
// you changed. Every other field keeps its stored value. Sending the etag
// you read makes the save fail with "aborted" if someone changed the agent
// since.
const current = await stigmer.agent.get("agent-id");
const updated = await stigmer.agent.update(
  {
    metadata: { id: current.metadata?.id, etag: current.metadata?.etag },
    spec: { description: "Updated description" },
  },
  ["spec.description"],
);

// Rename: change the slug people type. The id stays, so everything that
// points at the agent keeps working; the old slug reads for 30 days.
const renamed = await stigmer.agent.rename({ resourceId: "agent-id", slug: "variance-reporter" });

// Delete
const deleted = await stigmer.agent.delete("agent-id");

// List: one page of the org's agents, newest first. A page carries
// nextPageToken while more follow; pageSize 0 asks for the default 50.
const page = await stigmer.agent.list({ org: "my-org", pageSize: 20 });
const next = await stigmer.agent.list({ org: "my-org", pageSize: 20, pageToken: page.nextPageToken });

// Every agent, page after page: listAll follows the tokens.
for await (const a of stigmer.agent.listAll({ org: "my-org" })) {
  console.log(a.metadata?.slug);
}

// Only the agents carrying every label given.
for await (const a of stigmer.agent.listAll({ org: "my-org", labels: { team: "finance" } })) {
  console.log(a.metadata?.slug);
}
```

### Cross-resource search

```typescript
import { ApiResourceKind } from "@stigmer/client";

const results = await stigmer.search.query({
  kinds: [ApiResourceKind.agent, ApiResourceKind.skill],
  org: "my-org",
  query: "variance report",
});
```

## Send a message and wait for the answer

With the configured `stigmer` client, use `sendAndWait` to start a Session
with an Agent, send a message, and wait for the first turn.

```typescript
import { sendAndWait } from "@stigmer/client";

const org = "my-org";
const turn = await sendAndWait(stigmer, {
  org,
  sessionSpec: { agentRef: { org, slug: "variance-reporter" } },
  message: "Draft a guide to reviewing a variance report.",
});
if (turn.phase !== "completed") {
  throw new Error(turn.error || `Turn returned in phase ${turn.phase}`);
}
console.log(turn.answer);
```

Use `waitForTurn(stigmer, sessionId, runId)` to wait for a turn you already
started. If the turn pauses for input, respond to it and resume the wait with
`{ afterSeq: turn.lastSeq }`.

## Streaming

With the configured `stigmer` client, list the first page of a session’s events
in sequence order. Pass the last sequence number to `streamEvents` to catch up
on remaining events and follow new ones without repeating the events you listed.

```typescript
const sessionId = "session-id";
const { events } = await stigmer.session.listEvents({ sessionId, order: "asc" });
for (const event of events) {
  console.log(event);
}

const afterSeq = events.at(-1)?.seq ?? 0n;
for await (const { frame } of stigmer.session.streamEvents({ sessionId, afterSeq })) {
  if (frame.case === "event") {
    console.log(frame.value);
  }
}
```

Pass an `AbortSignal` as the second argument to cancel a stream. This example
stops listening after five seconds, even if no events arrive.

```typescript
import { StigmerError } from "@stigmer/client";

const sessionId = "session-id";
const controller = new AbortController();
const timeout = setTimeout(() => controller.abort(), 5_000);

try {
  for await (const { frame } of stigmer.session.streamEvents({ sessionId }, controller.signal)) {
    if (frame.case === "event") {
      console.log(frame.value);
    }
  }
} catch (error) {
  if (!(controller.signal.aborted && error instanceof StigmerError && error.code === "cancelled")) {
    throw error;
  }
} finally {
  clearTimeout(timeout);
}
```

## Error Handling

All SDK operations throw `StigmerError` with structured error codes:

```typescript
import { StigmerError, isNotFound, isRetryable } from "@stigmer/client";

try {
  const agent = await stigmer.agent.get("nonexistent");
} catch (err) {
  if (isNotFound(err)) {
    console.log("Agent not found");
  } else if (isRetryable(err)) {
    console.log("Transient error, retry later");
  } else if (err instanceof StigmerError) {
    console.log(`Error [${err.code}]: ${err.message}`);
  }
}
```

Error codes: `not-found`, `permission-denied`, `unauthenticated`, `invalid-argument`, `already-exists`, `resource-exhausted`, `failed-precondition`, `internal`, `unavailable`, `cancelled`, `unknown`.

## Transport Protocol

The SDK supports two transport protocols. Both are supported by the Stigmer server.

```typescript
// gRPC-Web (default) — compact binary protocol
const stigmer = new Stigmer({
  baseUrl: "https://api.stigmer.ai",
  apiKey: process.env.STIGMER_API_KEY, // "stk_…"
});

// Connect protocol — HTTP/JSON, easier to debug with browser devtools
const stigmer = new Stigmer({
  baseUrl: "https://api.stigmer.ai",
  apiKey: process.env.STIGMER_API_KEY, // "stk_…"
  transport: "connect",
});
```

## Configuration

```typescript
interface StigmerConfig {
  baseUrl: string;
  apiKey?: string;                    // Static API key (mutually exclusive with getAccessToken)
  getAccessToken?: () => string | null | Promise<string | null>;  // Dynamic token provider
  onUnauthenticated?: () => void;     // Called once on UNAUTHENTICATED (code 16)
  transport?: "grpc-web" | "connect"; // Default: "grpc-web"
  executionTarget?: "local" | "cloud"; // Default execution target — see "Local Execution"
}
```

Exactly one of `apiKey` or `getAccessToken` must be provided.

For a CI job or a script, use a [service account's](https://stigmer.ai/docs/guides/authentication/service-accounts) API key, not a person's: it keeps working when that person leaves and works only in its own organization.

## Local Execution

Agent runs execute in the cloud by default — the Stigmer server provisions a sandbox with a runner. To execute runs on the client (a desktop app, CLI, or self-hosted deployment), set the execution target.

### Selecting the target

```typescript
// App-level default for every session
const stigmer = new Stigmer({
  baseUrl: "https://api.stigmer.ai",
  getAccessToken: () => authStore.getToken(),
  executionTarget: "local", // "local" | "cloud"; omit to let the server decide
});

// A per-call executionTarget takes precedence over the app-level default
const session = await stigmer.session.create({
  name: "q3-variances",
  org: "my-org",
  agentRef: { org: "my-org", slug: "variance-reporter" },
  executionTarget: "cloud",
});
```

### `RunnerAdapter`

For local execution, the client owns the runner lifecycle. `@stigmer/client` exports the `RunnerAdapter` type so non-React hosts (Node scripts, custom frameworks) can implement it:

```typescript
import type { RunnerAdapter } from "@stigmer/client";

const adapter: RunnerAdapter = {
  onSessionOpened: async (sessionId) => { /* start a worker for this session */ },
  onSessionClosed: async (sessionId) => { /* stop it */ },
};
```

If your runner backend already exposes `addSession` / `removeSession` (a `RunnerWorkerHost`) — the in-process `createStigmerRunnerManager`, the desktop's embedded-runner context, or your own API — skip the hand-wiring and let `createRunnerAdapter` build the adapter:

```typescript
import { createRunnerAdapter } from "@stigmer/client";

const adapter = createRunnerAdapter(myRunnerHost);
```

A Session has no terminal phase, so its worker is tied to whether the session is **open**: attach on `onSessionOpened`, detach on `onSessionClosed` (and keep both idempotent — `onSessionOpened` may fire again on re-open).

The SDK does not invoke these methods on its own in a non-React host — you wire the adapter to your own open/close code paths. In React apps, `@stigmer/react-sdk` does this wiring automatically: pass `executionTarget` and `runnerAdapter` to `StigmerProvider` and the SDK hooks invoke the adapter at the right lifecycle points.

See the [`@stigmer/react-sdk` local execution docs](../react/README.md#local-execution) and the [runner embedding guide](https://stigmer.ai/docs/runners/embedding) for the full desktop (local) and web (cloud) walkthrough.

## Code Generation

The resource clients in `src/gen/` are generated from protobuf service schemas. To regenerate after proto changes:

```bash
cd sdk/typescript
make codegen
```

Handwritten code lives in `src/` (outside `src/gen/`): `config.ts`, `transport.ts`, `stigmer.ts`, `search.ts`, `index.ts`, and `internal/`.
