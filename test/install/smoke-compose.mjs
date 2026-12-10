#!/usr/bin/env node

/**
 * The compose-stack gate smoke — the ONE smoke,
 * shared by three consumers so their proofs cannot drift:
 *
 *   - local dev:        make smoke-compose            (build-from-source)
 *   - PR CI:            ci.compose-stack.yaml         (build-from-source)
 *   - the release lane: release.npm-libs.yaml runs it against the PUSHED
 *                       image tags on native amd64 AND arm64 runners
 *                       before `latest` moves and the compose pin bumps
 *
 * What one pass proves, in order:
 *   1. `docker compose up` from this clean tree reaches a healthy server
 *      (the image HEALTHCHECK via compose depends_on, then the real
 *      health service answering SERVING over Connect JSON);
 *   2. the console is served on the unified port (/config.json contract +
 *      / answers HTML) — the one-origin console must survive the compose
 *      topology;
 *   3. the artifact file server is published and answering on 7235 (the
 *      0.0.0.0 bind + port publish — a 404 from it IS the proof of life);
 *   4. the env file's STIGMER_PUBLIC_URL reached the server through the
 *      compose file: its boot line derives the MCP OAuth callback from that
 *      address (from "public-origin"), not from the file's default (#1486);
 *   5. the server made its one organization, `stigmer`, at its first start
 *      and says it fills it; and an organization nobody made is refused by
 *      name: an agent create naming one answers "Organization not found"
 *      instead of storing it (#1484);
 *   6. one END-TO-END AGENT RUN answered by a model: it travels server →
 *      Temporal → runner → COMPLETED, so it is the line that matters — the
 *      runner container polled the queue and executed real work. The stack
 *      is configured the way the guide tells a user to (ANTHROPIC_API_KEY
 *      and ANTHROPIC_BASE_URL in the env file), pointed at a fake Anthropic
 *      API on this host (test/install/lib/fake-model.mjs), and the run must
 *      complete with the fake's reply as its last message;
 *   7. the runner wrote to its artifact store, the volume it shares with
 *      the server: no turn degraded with an "[artifact-storage]" warning;
 *   8. the runner found the Claude engine its runner layer carries and
 *      logged it ready at the version this checkout pins
 *      (test/install/lib/claude-engine.mjs);
 *   9. the runner sent the run's traces where the env file's tracing lines
 *      told it to (stigmer#3376): the stack's `.env` carries the tracing
 *      guide's endpoint, protocol (http/json) and login, pointed at a fake
 *      collector on this host (test/support/src/fake-otlp-collector.ts),
 *      and at least one span must arrive with the login and none without
 *      it. That proves the compose file passes the settings through, the
 *      login travels as the runner's secret, and the shipped image loads
 *      its exporter; the span tree is the run-traces conformance suite's;
 *  10. clean teardown (`docker compose down --volumes`).
 *
 * Then, from source (`--build`) only, the same stack a second time, started
 * by the Docker Compose page itself (docs/guides/self-hosting/docker-compose.mdx):
 * its Install section's lines run as written, in a fresh folder, through
 * `bash`, read by test/install/lib/doc-steps.mjs, so a page edit that breaks
 * a step breaks this smoke. The reader's work is done the reader's way: each
 * generated key is pasted into the `.env` line its comment names, and those
 * names must be exactly the settings docker-compose.yml requires; the
 * model's two lines are the fake's. The harness performs the clone (this
 * checkout's compose file and `.env` template) and adds three of Compose's
 * own settings to the reader's `.env` so the page's bare `docker compose up
 * -d` starts the images built above under a project of its own
 * (install-compose.mjs, `createPageComposeStack`); the CLI is this
 * checkout's, in a home of its own. The page's `stigmer run` line must print
 * the model's reply, and must return by itself, exit 0, when a person types
 * it on a terminal (test/install/lib/pty-run.py; stigmer#2595 is the same
 * bug on the quickstart). The page's health check, its `docker compose ps`
 * line, must print the states its text block shows, elapsed times set aside
 * (test/install/lib/table-excerpt.mjs), rerun until it does as a reader
 * would. Probes 1 to 8 then hold on the page's stack, probe
 * 4 against the compose file's default address, which the Install steps
 * leave in place; the page sets no tracing, so probe 9 is the first
 * stack's alone. The published mode skips the page's run: it has no source
 * images to run the page on, and the release's pages are the merged ones.
 *
 * Usage:
 *   node test/install/smoke-compose.mjs --build
 *       Builds both images from source via docker-compose.dev.yml. Both
 *       images COPY staged inputs: the server image a prebuilt slim tree
 *       (`make build-server build-web` and `node backend/services/
 *       stigmer-server/scripts/bundle-slim.mjs`), the runner image the CLI
 *       tarballs it installs (`make stage-compose-runner-cli`). `make
 *       smoke-compose` does all of it.
 *
 *   node test/install/smoke-compose.mjs --published --version=vX.Y.Z
 *       Pulls the published ghcr.io images at that tag (the release
 *       lane's mode; requires the tags to exist).
 *
 *   --keep    leave the stack running (skip teardown) for debugging; the
 *             fake model stops with this process, so agent runs then fail.
 *             With --build the page's run is skipped, since both stacks
 *             publish the same ports.
 *   --page=<file>   run the page's Install steps from <file> instead of
 *             docs/guides/self-hosting/docker-compose.mdx (a scratch copy
 *             with a step broken is how the page run is shown red).
 *   --fake-model=error   the fake answers every model call with an error,
 *             so step 7 must fail — the red-first check of that step.
 *
 * How the stack is brought up and torn down (the env file, the override,
 * the source build) is test/install/lib/install-compose.mjs, the one boot the
 * upgrade rehearsal shares. The stack publishes fixed host ports 7234/7235
 * (the product contract), so this smoke refuses to start if they are
 * occupied — stop any running `stigmer up` or compose stack first. Keys are
 * generated fresh per run; a developer's real .env is never read.
 *
 * Plain node + docker CLI, no dependencies — runnable everywhere CI is.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { docSteps, firstFence, sectionOf } from "./lib/doc-steps.mjs";
import { composeStatus, excerptDiff, parseTable } from "./lib/table-excerpt.mjs";
import { spawnCommand } from "./lib/install-cli.mjs";
import {
  assertArtifactLane,
  assertConsoleServed,
  assertMissingOrganizationRefused,
  readSingleOrganization,
  assertOAuthCallbackFromPublicOrigin,
  assertPortFree,
  runAgentToReply,
  waitForServing,
} from "./lib/stigmer-smoke.mjs";
import { fakeModelEnv, parseFakeModelArg, startFakeModel } from "./lib/fake-model.mjs";
import {
  COMPOSE_ARTIFACT_PORT,
  COMPOSE_PAGE,
  COMPOSE_PUBLIC_URL,
  COMPOSE_SERVER_PORT,
  SOURCE_IMAGES,
  createComposeStack,
  createPageComposeStack,
  installStagedCli,
  pasteIntoEnv,
  requiredComposeSettings,
  settingNamedBy,
} from "./lib/install-compose.mjs";
import { LAYER_ENGINES, assertClaudeReady } from "./lib/claude-engine.mjs";
import { COLLECTOR_LOGIN, FakeOtlpCollector } from "../support/src/fake-otlp-collector.ts";

// First boot pulls/starts six containers, runs Temporal's schema and namespace
// steps, and waits for the server's start-period; generous on shared CI hosts.
const SERVER_HEALTHY_TIMEOUT_MS = 240_000;
// The end-to-end run additionally needs the runner's worker to connect
// (it restarts until Temporal answers) and the first task-queue poll.
const RUN_COMPLETED_TIMEOUT_MS = 240_000;
// A page line: `docker compose up -d` on local images, a CLI command.
const PAGE_COMMAND_TIMEOUT_MS = 300_000;
/** How long the page's health check may take to print the excerpt's states, rerun as a reader would. */
const PAGE_STATES_TIMEOUT_MS = 180_000;
/** The wait between two runs of the page's health check. */
const PAGE_STATES_POLL_MS = 3_000;
// The runner's batch exporter sends every 5 s by default (Compose carries no
// OTEL_BSP_SCHEDULE_DELAY), and its exports retry: the bound leaves room for both.
const TRACES_TIMEOUT_MS = 30_000;
const TRACES_POLL_MS = 500;
// After the first span, one more batch interval and some, so an export the
// agent's side sends in a later batch is read too before refusals are counted.
const TRACES_SETTLE_MS = 7_000;
const PTY_RUN = fileURLToPath(new URL("./lib/pty-run.py", import.meta.url));
// The address the compose file gives the server when .env sets none, as the Install steps leave it.
const COMPOSE_DEFAULT_PUBLIC_URL = `http://localhost:${COMPOSE_SERVER_PORT}`;

function parseArgs() {
  let mode = "";
  let version = "";
  let keep = false;
  let fakeModel = "reply";
  let page = COMPOSE_PAGE;
  for (const arg of process.argv.slice(2)) {
    let m;
    const fakeModelMode = parseFakeModelArg(arg);
    if (fakeModelMode !== undefined) fakeModel = fakeModelMode;
    else if (arg === "--build") mode = "build";
    else if (arg === "--published") mode = mode === "" ? "published" : mode;
    else if ((m = arg.match(/^--version=(.+)$/)) !== null) version = m[1].replace(/^v/, "");
    else if (arg === "--keep") keep = true;
    else if ((m = arg.match(/^--page=(.+)$/)) !== null) page = resolve(m[1]);
    else fail(`unknown argument: ${arg}`);
  }
  if (mode === "") fail("pass exactly one of --build or --published");
  if (mode === "published" && version === "") {
    fail("--published requires --version=vX.Y.Z (the pushed image tag)");
  }
  if (mode !== "build" && page !== COMPOSE_PAGE) fail("--page applies only with --build");
  return { release: mode === "build" ? { kind: "build" } : { kind: "published", version }, keep, fakeModel, page };
}

function fail(message) {
  console.error(`smoke-compose: ${message}`);
  process.exit(1);
}

function log(step) {
  console.log(`smoke-compose: ${step}`);
}

async function main() {
  const { release, keep, fakeModel, page } = parseArgs();
  const runsPage = release.kind === "build" && !keep;
  // The page must parse before anything starts: a page the harness cannot run fails here.
  const pageSource = runsPage ? readFileSync(page, "utf8") : "";
  const pageSteps = runsPage ? docSteps(sectionOf(pageSource, "Install"), { comments: true }) : [];
  // What the page shows its health check printing: its Install section's one text block.
  const pageStates = runsPage ? firstFence(pageSource, "Install", "text") : "";
  if (runsPage) parseTable(pageStates);

  await assertPortFree(COMPOSE_SERVER_PORT);
  await assertPortFree(COMPOSE_ARTIFACT_PORT);

  // The model the stack is configured with: the fake on this host, which the
  // runner container reaches through the gateway name the override maps.
  const fake = await startFakeModel({ host: "0.0.0.0", mode: fakeModel });
  const model = fakeModelEnv(fake, "host.docker.internal");
  // Where the runner sends its traces: the tracing guide's lines in the
  // stack's .env, pointed at a fake collector on this host.
  const collector = new FakeOtlpCollector();
  await collector.start({ host: "0.0.0.0" });
  const tracing = {
    endpoint: collector.endpoint("host.docker.internal"),
    protocol: "http/json",
    headers: `authorization=${encodeURIComponent(COLLECTOR_LOGIN)}`,
  };

  let failed = false;
  const stack = createComposeStack({ model, tracing, log });
  try {
    await stack.start(release);
    await probe(stack, { publicUrl: COMPOSE_PUBLIC_URL, fake, collector });
    log("PASS");
  } catch (error) {
    failed = true;
    console.error(`smoke-compose: FAIL — ${error instanceof Error ? error.message : String(error)}`);
    console.error(stack.diagnostics());
  } finally {
    await stack.stop({ keep: keep && !failed });
  }

  if (!failed && runsPage) {
    const pageStack = createPageComposeStack({ images: SOURCE_IMAGES, model, log });
    try {
      await runThePage(pageSteps, pageStack, fake, pageStates);
      await probe(pageStack, { publicUrl: COMPOSE_DEFAULT_PUBLIC_URL, fake });
      log("the page's stack: PASS");
    } catch (error) {
      failed = true;
      console.error(`smoke-compose: the page's Install steps: FAIL — ${error instanceof Error ? error.message : String(error)}`);
      console.error(pageStack.diagnostics());
    } finally {
      await pageStack.stop();
    }
  }
  await fake.close();
  await collector.close();
  process.exit(failed ? 1 : 0);
}

// Probes 1 to 9 (the header's list) on a started stack: the source boot's,
// or the page's, whose public address is the compose file's default and
// which sets no tracing (no `collector`, so no probe 9).
async function probe(stack, { publicUrl, fake, collector }) {
  const { baseUrl } = stack;

  // 1. The server healthy — through compose depends_on this also proves
  // Postgres answered pg_isready and the image HEALTHCHECK went green.
  log("waiting for the server health service (SERVING)...");
  await waitForServing(baseUrl, SERVER_HEALTHY_TIMEOUT_MS);
  log("health service: SERVING");

  // 2. The console lane through the compose topology: the one
  // trusted-local /config.json document (test/install/lib/stigmer-smoke.mjs).
  await assertConsoleServed(baseUrl);
  log("console lane: /config.json contract + / html both answer");

  // 3. The artifact file server on its published port.
  await assertArtifactLane(stack.artifactUrl);
  log("artifact file server: answering on the published port");

  // 4. The public address the env file gave the stack, as the server took it.
  const callback = assertOAuthCallbackFromPublicOrigin(stack.logs("stigmer-server"), publicUrl);
  log(`public address: the server derived its OAuth callback ${callback.redirectUri} from ${callback.from}`);

  // 5. The server made its one organization, and nothing may be stored under
  // one nobody made.
  const orgId = await readSingleOrganization(baseUrl);
  log(`organization 'stigmer' made by the server at its first start (${orgId})`);
  const refusal = await assertMissingOrganizationRefused(baseUrl);
  log(`missing organization: refused (HTTP ${refusal.status} ${refusal.code}: ${refusal.message})`);

  // 6. The end-to-end agent run — the line that matters: it only completes
  // if the runner container connected to Temporal and polled the queue, and
  // the model path a user configures answered.
  const run = await runAgentToReply(baseUrl, RUN_COMPLETED_TIMEOUT_MS, { expectText: fake.replyText, log });
  log(`agent run: execution ${run.executionId} COMPLETED with the model's reply (${fake.requests()} model calls)`);

  // 7. The runner could write its artifact store, the volume it shares with
  // the server (the server's user owns it): with every capability dropped
  // but the ones it keeps, a missing DAC_OVERRIDE leaves the turn without
  // file capture, which the reply alone does not show.
  const unavailable = stack.logs("stigmer-runner").split("\n").filter((line) => /\[artifact-storage\] (unavailable|local path not writable)/.test(line));
  if (unavailable.length > 0) throw new Error(`the runner's artifact store was not writable: ${unavailable[0]}`);
  log("artifact store: the runner wrote to the shared volume");

  // 8. The runner found the Claude engine its runner layer carries.
  log(`claude: ${assertClaudeReady(stack.logs("stigmer-runner"), LAYER_ENGINES)}`);

  // 9. The runner sent the run's traces to the env file's collector, with
  // its login: at least one span, and no export refused.
  if (collector !== undefined) log(`traces: ${await assertTracesArrived(collector)}`);
}

/**
 * Wait, bounded, for the collector to hold a span, then one more batch
 * interval; fail on any export that came without the login. Resolves what
 * arrived: the span count, how long it took, and which processes sent them
 * (the runner, and the agent's side when the run's engine has one).
 */
async function assertTracesArrived(collector) {
  const started = Date.now();
  while (collector.spans().length === 0 && collector.refused() === 0) {
    if (Date.now() - started > TRACES_TIMEOUT_MS) {
      throw new Error(`no span reached the collector within ${TRACES_TIMEOUT_MS / 1000} s: the runner did not export with the env file's tracing lines`);
    }
    await new Promise((resolve) => setTimeout(resolve, TRACES_POLL_MS));
  }
  const waited = Date.now() - started;
  if (collector.refused() === 0) await new Promise((resolve) => setTimeout(resolve, TRACES_SETTLE_MS));
  if (collector.refused() > 0) {
    throw new Error(`${collector.refused()} export(s) reached the collector without the login: the env file's OTEL_EXPORTER_OTLP_HEADERS did not travel with them`);
  }
  const processes = [...new Set(collector.spans().map((span) => span.process || "runner"))].sort();
  return `${collector.spans().length} span(s) with the login, the first after ${(waited / 1000).toFixed(1)} s, from ${processes.join(" and ")}; none refused`;
}

// The page's Install steps, in its order, in the reader's folder: the
// harness's lines performed, every other line run as written. Then the
// page's health check prints what its text block shows (`states`).
async function runThePage(steps, stack, fake, states) {
  log(`the page's Install steps: ${steps.length} steps, in ${stack.workDir}`);
  const home = join(stack.workDir, "home");
  mkdirSync(home, { recursive: true });
  const cliBin = installStagedCli(join(stack.workDir, "cli"), { log });
  // A home of its own for the CLI; Docker keeps the machine's own config
  // (Docker Desktop's compose plugin and context live under ~/.docker).
  const shell = {
    ...stack.env,
    HOME: home,
    DOCKER_CONFIG: stack.env.DOCKER_CONFIG ?? join(homedir(), ".docker"),
    PATH: `${cliBin}:${stack.env.PATH ?? ""}`,
  };
  let cwd = stack.workDir;
  let started = false;
  const pasted = [];
  const ran = new Map();

  const run = async (line) => {
    log(`$ ${line}`);
    const result = await spawnCommand(["bash", "-c", 'cd "$0" || exit 1; eval "$1"'], [cwd, line], shell, PAGE_COMMAND_TIMEOUT_MS).done;
    if (result.error !== undefined || result.status !== 0) {
      throw new Error(
        `the page's command failed: ${line} (${result.error?.message ?? `exit ${result.status}`})\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
      );
    }
    return result.stdout;
  };

  for (const step of steps) {
    if (step.kind === "harness") {
      if (step.performs === "checkout") stack.checkout();
      else if (step.performs === "cwd") cwd = stack.folder;
      else throw new Error(`the page's line \`${step.line}\` is the harness's (${step.performs}), which the compose page run does not perform`);
    } else if (step.kind === "file") {
      log(`write ${step.path}`);
      mkdirSync(dirname(join(cwd, step.path)), { recursive: true });
      writeFileSync(join(cwd, step.path), step.content);
    } else if (settingNamedBy(step.comment) !== undefined) {
      // "Paste each value into its line": the comment above the line names it.
      const name = settingNamedBy(step.comment);
      const value = (await run(step.line)).trim();
      if (value === "" || value.includes("\n")) throw new Error(`\`${step.line}\` printed no one-line value for ${name}`);
      const envFile = join(cwd, ".env");
      writeFileSync(envFile, pasteIntoEnv(readFileSync(envFile, "utf8"), name, value));
      pasted.push(name);
      log(`pasted its output into .env's ${name} line`);
    } else {
      if (step.line.startsWith("docker compose ") && !started) {
        const required = requiredComposeSettings(readFileSync(join(cwd, "docker-compose.yml"), "utf8"));
        const missing = required.filter((name) => !pasted.includes(name));
        const extra = pasted.filter((name) => !required.includes(name));
        if (missing.length > 0 || extra.length > 0) {
          throw new Error(
            `the page fills ${pasted.join(", ") || "no settings"}; docker-compose.yml requires ${required.join(", ")}` +
              (missing.length > 0 ? ` (missing: ${missing.join(", ")})` : "") +
              (extra.length > 0 ? ` (not required: ${extra.join(", ")})` : ""),
          );
        }
        stack.configure();
      }
      if (step.line.startsWith("stigmer ") && !started) {
        throw new Error(`the page runs \`${step.line}\` before it starts the stack`);
      }
      ran.set(step.line, await run(step.line));
      if (step.line.startsWith("docker compose up") && !started) {
        started = true;
        // The page's "give it a few minutes": the CLI lines wait for the server.
        log("waiting for the server health service (SERVING)...");
        await waitForServing(stack.baseUrl, SERVER_HEALTHY_TIMEOUT_MS);
      }
    }
  }

  await assertPageStates(ran, run, states);

  const runLine = [...ran.keys()].find((line) => line.startsWith("stigmer run "));
  if (runLine === undefined) throw new Error("the page's Install steps run no Agent (no `stigmer run` line)");
  if (!ran.get(runLine).includes(fake.replyText)) {
    throw new Error(`\`${runLine}\` did not print the model's reply:\n${ran.get(runLine)}`);
  }
  log(`the page's run line printed the model's reply`);

  // The run line as a person types it: on a terminal it must return by itself.
  const env = { ...shell, TERM: "xterm-256color" };
  delete env.CI;
  delete env.CONTINUOUS_INTEGRATION;
  log(`$ ${runLine}   (on a terminal)`);
  const typed = await spawnCommand(
    ["python3", PTY_RUN, "--timeout", "120", "--cols", "100", "--"],
    ["bash", "-c", 'cd "$0" || exit 1; eval "$1"', cwd, runLine],
    env,
    PAGE_COMMAND_TIMEOUT_MS,
  ).done;
  if (typed.status !== 0) {
    throw new Error(
      `on a terminal, \`${runLine}\` exited ${typed.status ?? typed.error?.message}` +
        (typed.status === 124 ? " (still running at the timeout: it waits at the reply box, and the page never says how to leave)" : "") +
        `:\n${typed.stdout.slice(-3000)}\n${typed.stderr}`,
    );
  }
  if (!typed.stdout.includes(fake.replyText)) throw new Error(`on a terminal, \`${runLine}\` did not show the model's reply`);
  log("on a terminal the run line returned by itself, exit 0, with the model's reply");
}

/**
 * The page's health check (its `docker compose ps` line) prints the states
 * its text block shows, compared by lib/table-excerpt.mjs with the elapsed
 * times set aside: rerun until it does, as a reader reruns it while the
 * stack settles, and fail naming each row that never matched.
 */
async function assertPageStates(ran, run, states) {
  const check = [...ran.keys()].find((line) => line.startsWith("docker compose ps"));
  if (check === undefined) throw new Error("the page's Install steps have no health check (no `docker compose ps` line)");
  const deadline = Date.now() + PAGE_STATES_TIMEOUT_MS;
  let printed = ran.get(check);
  for (;;) {
    const problems = excerptDiff(states, printed, { key: "SERVICE", normalize: { STATUS: composeStatus } });
    if (problems.length === 0) break;
    if (Date.now() > deadline) {
      throw new Error(`\`${check}\` never printed the page's states:\n  ${problems.join("\n  ")}\nit printed:\n${printed}`);
    }
    await new Promise((resolve) => setTimeout(resolve, PAGE_STATES_POLL_MS));
    printed = await run(check);
  }
  log(`the page's health check printed the states its text block shows`);
}

await main();
