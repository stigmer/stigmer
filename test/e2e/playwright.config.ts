import { defineConfig, devices } from "@playwright/test";
import {
  OIDC_AUDIENCE,
  OIDC_CONSOLE_CLIENT_ID,
  OIDC_ISSUER,
  OIDC_STACK,
} from "./fixtures/oidc";

/**
 * E2E tests for the Stigmer web console, split into three tiers:
 *
 * - **smoke**: lightweight checks that work against any deployment (including
 *   production behind auth). Validates page loads, absence of error banners,
 *   and HTTP status codes. Run post-deploy via `make test-e2e-smoke`.
 *
 * - **functional**: the console's journeys over data each spec seeds, asserted
 *   unconditionally, against the full local stack global-setup boots. Run via
 *   `make test-e2e`, and in CI by ci.e2e-interactive.yaml's e2e-functional job.
 *
 * - **interactive**: tests that require the full backend stack (stigmer-server,
 *   Temporal, unified runner). Create real resources via API, verify they render
 *   correctly, and exercise complete user flows. No Makefile target — run
 *   `npm run test:interactive` in test/e2e (global-setup boots the stack
 *   when nothing is listening on the API port).
 *
 * - **interactive-approval**: the HITL approval/disclosure flow, made
 *   deterministic by a mock LLM proxy wired into the runner (opt-in via
 *   STIGMER_E2E_MOCK_LLM). The proxy is a single shared FIFO, so this project
 *   runs SERIAL (`fullyParallel: false`; `make test-e2e-approval` pins
 *   `--workers=1`). Specs skip gracefully when the mock control URL is absent.
 *   Run via `make test-e2e-approval`.
 *
 * - **no-providers**: a laptop whose runner reaches no model provider: the
 *   console's Models & providers and the launcher's connect step, and the
 *   server's refusal at create (opt-in via STIGMER_E2E_NO_PROVIDERS, its own
 *   stack). Run via `make test-e2e-no-providers`.
 *
 * - **console-login**: the served console signing in to an authenticated
 *   self-hosted server (stigmer#924), against test/support's hermetic OIDC
 *   issuer run as a process (opt-in via
 *   STIGMER_E2E_OIDC). One Playwright invocation boots exactly one stack, so
 *   this is its own invocation: `make test-e2e-console-login`. The spec skips
 *   visibly without the flag.
 *
 * - **first-hour**: a developer's first hour, sign-up to the agent's first
 *   tool call, as one person across the specs in `tests/first-hour`, on the
 *   OIDC stack with the mock model and an OAuth tool server, or on a deployed
 *   Stigmer (helpers/first-hour/target.ts). Run via `make test-e2e-first-hour`, and
 *   in CI by ci.first-hour.yaml.
 *
 * - **plugin-manage**: every way to manage a plugin (add, change address,
 *   save a key, sign in and again, use from an agent, remove, and the way to
 *   a new name), in the console and from the terminal, on the first-hour
 *   stack after the journey, with a browser and a CLI of its own
 *   (fixtures/plugin-manage.ts). Local stack only. Run in the same
 *   invocation as first-hour.
 *
 * Override the target with STIGMER_E2E_BASE_URL for staging or local.
 * When no STIGMER_E2E_BASE_URL is set, Playwright auto-starts the local
 * dev server and defaults to http://localhost:3000.
 */
const isExternalTarget = !!process.env.STIGMER_E2E_BASE_URL;
const baseURL = process.env.STIGMER_E2E_BASE_URL ?? "http://localhost:3000";

export default defineConfig({
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  // No screenshots here: how the console's components look is the kit's
  // gallery's (test/visual), drawn in one pinned browser and compared in CI.
  // No retries anywhere: a spec that passes on its second try has failed, and
  // a flaky one is quarantined by name on an issue instead
  // (scripts/test-integrity.mjs refuses a config that retries).
  retries: 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: process.env.CI
    ? [
        ["html", { open: "never" }],
        ["junit", { outputFile: "test-results/junit.xml" }],
      ]
    : "html",

  use: {
    baseURL,
    // With no retries the failed run is the only run, so every test records
    // and only a failure keeps its trace, which CI uploads with the report.
    // A retry-keyed mode here would never record anything.
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },

  projects: [
    {
      name: "smoke",
      testDir: "./tests/smoke",
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "functional",
      testDir: "./tests/functional",
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "interactive",
      testDir: "./tests/interactive",
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "interactive-approval",
      testDir: "./tests/interactive-approval",
      // The file-write GATE-CARD specs need the file-gate stack — they are the
      // sibling project below, run as a separate invocation with its own boot.
      testIgnore: /tool-card-ux\.spec\.ts/,
      // The mock LLM proxy is a single shared FIFO queue, so the gated specs
      // must not interleave. `make test-e2e-approval` additionally pins
      // `--workers=1` to enforce single-consumer ordering across files.
      fullyParallel: false,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      // The file-write gate-card surface: same spec dir, FILE-GATE stack
      // (STIGMER_E2E_FILE_GATES boots the runner with no artifact store, so
      // writes gate pre-execution — the only shape where the gate's file-diff
      // card exists). Separate project because one Playwright invocation boots
      // exactly one stack: `make test-e2e-approval` runs the two projects as
      // two invocations with their respective boots.
      name: "interactive-approval-gate",
      testDir: "./tests/interactive-approval",
      testMatch: /tool-card-ux\.spec\.ts/,
      fullyParallel: false,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      // The OIDC stack shape: global-setup boots the issuer and the server
      // in the posture; webServer gives `next dev` the matching NEXT_PUBLIC_*
      // (below). Serial — one person signs in to one fresh server.
      name: "console-login",
      testDir: "./tests/console-login",
      fullyParallel: false,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      // The same OIDC stack with the mock model (STIGMER_E2E_MOCK_LLM): an
      // app built from exactly what the agent page's In your app tab hands
      // over. It needs the organization as console-login leaves it, before
      // the embedding tutorial turns account creation on and signs a person
      // in, so it runs between the two.
      name: "in-your-app",
      testDir: "./tests/in-your-app",
      fullyParallel: false,
      dependencies: ["console-login"],
      use: { ...devices["Desktop Chrome"] },
    },
    {
      // The same OIDC stack with the mock model (STIGMER_E2E_MOCK_LLM):
      // the embedding tutorial run from its page, as a person signed in to
      // the reader's app. Runs in the same invocation as console-login,
      // after in-your-app.
      name: "embed-tutorial",
      testDir: "./tests/embed-tutorial",
      fullyParallel: false,
      dependencies: ["in-your-app"],
      use: { ...devices["Desktop Chrome"] },
    },
    {
      // A developer's first hour, sign-up to the agent's first tool call
      // (tests/first-hour): the OIDC stack with the mock model, booted
      // fresh for this project alone, so its sign-up is the server's first
      // (`make test-e2e-first-hour`); or a deployed Stigmer, named by
      // STIGMER_E2E_JOURNEY_TARGET with STIGMER_E2E_BASE_URL at its console
      // (helpers/first-hour/target.ts). One person walks the specs in
      // order, in one worker.
      name: "first-hour",
      testDir: "./tests/first-hour",
      fullyParallel: false,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      // Every way to manage a plugin, in the console and from the terminal
      // (tests/plugin-manage), on the first-hour stack after the journey:
      // the stack's one person in a browser and a CLI of their own, with
      // plugins and agents of their own, so the journey's are untouched.
      name: "plugin-manage",
      testDir: "./tests/plugin-manage",
      fullyParallel: false,
      dependencies: ["first-hour"],
      use: { ...devices["Desktop Chrome"] },
    },
    {
      // The single-organization stack shape: global-setup boots the shipped
      // server entry (one organization, made by the server) with nothing
      // seeded; the console as a laptop runs it.
      name: "single-org",
      testDir: "./tests/single-org",
      use: { ...devices["Desktop Chrome"] },
    },
    {
      // The no-provider stack shape: the single-organization laptop with its
      // server told its runners reach no model provider
      // (fixtures/no-providers.ts), so the console's readiness faces show
      // before any run, and the server refuses one.
      name: "no-providers",
      testDir: "./tests/no-providers",
      use: { ...devices["Desktop Chrome"] },
    },
  ],

  globalSetup: "./global-setup.ts",
  globalTeardown: "./global-teardown.ts",

  webServer: !isExternalTarget
    ? {
        command: "npm run dev -w client-apps/web",
        cwd: "../..",
        url: "http://localhost:3000",
        // A dev server already on :3000 was started in the developer's own
        // auth mode; the OIDC shape needs its own, so it never reuses one.
        reuseExistingServer: !OIDC_STACK,
        timeout: 60_000,
        // A local e2e stack runs in OSS no-auth mode against the e2e server,
        // regardless of a developer's personal client-apps/web/.env (which may
        // point at prod Auth0/OIDC) — or, under STIGMER_E2E_OIDC, in OIDC mode
        // against the hermetic issuer, with the same coordinates global-setup
        // gives the server (fixtures/oidc.ts). @next/env does not override
        // variables that are already present in process.env, so these win over
        // the .env file. Only applies to the locally-spawned dev server —
        // external targets (STIGMER_E2E_BASE_URL) skip webServer entirely.
        env: {
          NEXT_PUBLIC_API_URL: `http://localhost:${process.env.STIGMER_E2E_API_PORT ?? "7234"}`,
          ...(OIDC_STACK
            ? {
                NEXT_PUBLIC_AUTH_MODE: "oidc",
                NEXT_PUBLIC_OIDC_ISSUER: OIDC_ISSUER,
                NEXT_PUBLIC_OIDC_CLIENT_ID: OIDC_CONSOLE_CLIENT_ID,
                NEXT_PUBLIC_OIDC_AUDIENCE: OIDC_AUDIENCE,
              }
            : { NEXT_PUBLIC_AUTH_MODE: "disabled" }),
        },
      }
    : undefined,

  outputDir: "test-results",
});
