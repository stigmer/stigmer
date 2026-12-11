/**
 * The compose stack as an install a script can bring up, move to another
 * release, and take down: the one place that knows how this repository's
 * docker-compose.yml is started, shared by the compose smoke
 * (test/install/smoke-compose.mjs) and the upgrade rehearsal
 * (test/install/rehearse-upgrade.mjs), so the two can never boot it differently.
 * It also owns the source build of the two images, which the Helm smoke loads
 * into kind: one build path for every source-built install.
 *
 * A stack is configured the way the self-hosting guide tells a user to: one
 * env file (fresh keys, STIGMER_VERSION for a published release, the model's
 * ANTHROPIC_API_KEY and ANTHROPIC_BASE_URL, and STIGMER_PUBLIC_URL, the
 * address clients reach the stack on), the compose file, and, for a
 * source build, docker-compose.dev.yml on top. One override file maps
 * host.docker.internal into the runner so it can reach a model on this host.
 * Nothing test-only lands in the tree. The env file is passed with --env-file, so a
 * developer's own .env is never read.
 *
 * An upgrade is the guide's: the release's compose file in place of the old
 * one (`git pull`), STIGMER_VERSION moved, then `docker compose pull` and
 * `up -d` under the same project, whose named volumes carry the data.
 *
 * The page boot (`createPageComposeStack`) is the second way a stack starts
 * here: the Docker Compose page's own Install steps, run as a reader runs
 * them in a folder of their own, on the images the source boot built. The
 * page's `.env` is the reader's (the template copied, each generated key
 * pasted into its line, the model's two lines); the harness adds three of
 * Compose's own settings to it, so the page's bare `docker compose up -d`
 * starts the source images under a project of the run's own:
 * STIGMER_VERSION (a run-local tag the source images are re-tagged to),
 * COMPOSE_FILE (the compose file plus the host-gateway override) and
 * COMPOSE_PROJECT_NAME. The reader's CLI is this checkout's, installed from
 * the tarballs the runner image installs (`installStagedCli`).
 *
 * Plain node and the docker CLI, no dependencies, like its neighbours.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
const serverRoot = join(repoRoot, "backend", "services", "stigmer-server");
const runnerCliStage = join(repoRoot, "backend", "services", "runner", "stage", "cli");

/** The compose file of this checkout: what `git pull` gives a user who is on it. */
export const CHECKOUT_COMPOSE_FILE = join(repoRoot, "docker-compose.yml");
const DEV_OVERLAY_FILE = join(repoRoot, "docker-compose.dev.yml");

/** The Docker Compose self-hosting page, whose Install section the page boot runs. */
export const COMPOSE_PAGE = join(repoRoot, "docs", "guides", "self-hosting", "docker-compose.mdx");

/** The two files of a reader's clone that the page's Install steps touch (the compose file mounts nothing relative). */
const CLONED_FILES = Object.freeze(["docker-compose.yml", ".env.example"]);

/** The product's fixed host ports, published by docker-compose.yml. */
export const COMPOSE_SERVER_PORT = 7234;
export const COMPOSE_ARTIFACT_PORT = 7235;

/**
 * The STIGMER_PUBLIC_URL a stack is configured with: the address the scripts
 * reach it on, so every link the server mints still answers, and not the
 * compose file's own default (http://localhost:7234), so a stack that loses
 * the variable on its way to the server mints the default and shows it.
 */
export const COMPOSE_PUBLIC_URL = `http://127.0.0.1:${COMPOSE_SERVER_PORT}`;

/** The tags docker-compose.dev.yml gives the two source-built images. */
export const SOURCE_IMAGES = Object.freeze({
  server: "stigmer-server:compose-dev",
  runner: "stigmer-runner:compose-dev",
});

/**
 * The dev server image COPYs dist-slim-<arch>/; stage it from the dist-slim
 * tree bundle-slim.mjs produced for THIS machine (the smoke-docker-image.mjs
 * staging contract).
 */
export function stageServerTree(log) {
  const distSlim = join(serverRoot, "dist-slim");
  if (!existsSync(join(distSlim, "main.js"))) {
    throw new Error(
      "dist-slim/main.js not found — build it first:\n" +
        "  make build-server build-web && " +
        "cd backend/services/stigmer-server && node scripts/bundle-slim.mjs",
    );
  }
  const arch = process.arch === "x64" ? "amd64" : process.arch === "arm64" ? "arm64" : "";
  if (arch === "") throw new Error(`unsupported host arch "${process.arch}"`);
  const staged = join(serverRoot, `dist-slim-${arch}`);
  log(`staging dist-slim/ -> dist-slim-${arch}/`);
  rmSync(staged, { recursive: true, force: true });
  cpSync(distSlim, staged, { recursive: true });
}

/**
 * The dev runner image installs the CLI tarballs staged under
 * backend/services/runner/stage/cli (scripts/stage-compose-runner-cli.mjs)
 * and asserts their version against the STIGMER_CLI_VERSION build-arg, which
 * docker-compose.dev.yml requires.
 */
export function stagedRunnerCliVersion() {
  const versionFile = join(runnerCliStage, "VERSION");
  if (!existsSync(versionFile)) {
    throw new Error(
      "backend/services/runner/stage/cli is not staged — run `make stage-compose-runner-cli` " +
        "(or `node scripts/stage-compose-runner-cli.mjs`) first",
    );
  }
  return readFileSync(versionFile, "utf8").trim();
}

/**
 * Both images from source through docker-compose.dev.yml, tagged
 * {@link SOURCE_IMAGES}. The build needs no stack: the three required keys
 * are placeholders, and only the staged CLI's version is a real build input.
 */
export function buildSourceImages({ log }) {
  stageServerTree(log);
  log("docker compose build (server + runner from source)");
  execFileSync("docker", ["compose", "-f", CHECKOUT_COMPOSE_FILE, "-f", DEV_OVERLAY_FILE, "build"], {
    cwd: repoRoot,
    stdio: "inherit",
    env: {
      ...process.env,
      POSTGRES_PASSWORD: "unused",
      STIGMER_ENCRYPTION_KEY: "unused",
      STIGMER_RUNNER_TOKEN_KEY: "unused",
      STIGMER_CLI_VERSION: stagedRunnerCliVersion(),
    },
  });
  return SOURCE_IMAGES;
}

/**
 * The compose file a release shipped, written into `dir`: what a user's clone
 * at that tag holds. A shallow checkout carries no tags, so the tag is
 * fetched first when it is not already here.
 */
export function composeFileAtRelease(version, dir) {
  const tag = `v${version}`;
  const known = spawnSync("git", ["rev-parse", "--quiet", "--verify", `refs/tags/${tag}`], { cwd: repoRoot });
  if (known.status !== 0) {
    execFileSync("git", ["fetch", "--quiet", "--depth=1", "origin", "tag", tag], { cwd: repoRoot, stdio: "inherit" });
  }
  const file = join(dir, `docker-compose.${tag}.yml`);
  writeFileSync(file, execFileSync("git", ["show", `${tag}:docker-compose.yml`], { cwd: repoRoot, encoding: "utf8" }));
  return file;
}

/**
 * The env file a stack runs with, as text: the same keys on every write, so
 * an upgrade keeps the database password and the encryption keys; the public
 * address; the published version or the staged CLI version the release
 * needs; the model; and, only when `tracing` is given, the tracing guide's
 * lines pointing the runner at a collector (`{ endpoint, protocol, headers }`),
 * which a compose file from before it carried them would never pass on.
 */
export function composeEnvText({ keys, publicUrl, release, runnerCliVersion, model, tracing }) {
  const lines = [
    `POSTGRES_PASSWORD=${keys.postgresPassword}`,
    `STIGMER_ENCRYPTION_KEY=${keys.encryptionKey}`,
    `STIGMER_RUNNER_TOKEN_KEY=${keys.runnerTokenKey}`,
    `STIGMER_PUBLIC_URL=${publicUrl}`,
  ];
  if (release.kind === "published") lines.push(`STIGMER_VERSION=v${release.version}`);
  else lines.push(`STIGMER_CLI_VERSION=${runnerCliVersion}`);
  lines.push(`ANTHROPIC_API_KEY=${model.ANTHROPIC_API_KEY}`, `ANTHROPIC_BASE_URL=${model.ANTHROPIC_BASE_URL}`);
  if (tracing !== undefined) {
    lines.push(
      `OTEL_EXPORTER_OTLP_ENDPOINT=${tracing.endpoint}`,
      `OTEL_EXPORTER_OTLP_PROTOCOL=${tracing.protocol}`,
      `OTEL_EXPORTER_OTLP_HEADERS=${tracing.headers}`,
    );
  }
  return `${lines.join("\n")}\n`;
}

/**
 * The override file beside a compose file: host.docker.internal mapped into
 * the runner. The compose file passes ANTHROPIC_BASE_URL through from the env
 * file, so the model's address needs nothing here.
 */
export function composeOverrideText() {
  const lines = [
    "services:",
    "  stigmer-runner:",
    "    extra_hosts:",
    '      - "host.docker.internal:host-gateway"',
  ];
  return `${lines.join("\n")}\n`;
}

/**
 * The settings a compose file refuses to start without (`${NAME:?...}`), in
 * the order it first names them: what a reader's `.env` must fill.
 */
export function requiredComposeSettings(composeText) {
  return [...new Set([...composeText.matchAll(/\$\{([A-Z][A-Z0-9_]*):\?/g)].map((match) => match[1]))];
}

/**
 * The `.env` line a page's comment names for a command's output
 * ("POSTGRES_PASSWORD, internal to the stack" names POSTGRES_PASSWORD), or
 * undefined when the comment names none.
 */
export function settingNamedBy(comment) {
  return /^([A-Z][A-Z0-9_]*)\b/.exec(comment ?? "")?.[1];
}

/**
 * `envText` with `value` pasted into `name`'s line, as the page tells a
 * reader to: the template's one empty `NAME=` line. Throws when the template
 * has no such line, or more than one.
 */
export function pasteIntoEnv(envText, name, value) {
  const line = new RegExp(`^${name}=$`, "gm");
  const found = envText.match(line)?.length ?? 0;
  if (found !== 1) throw new Error(`.env.example has ${found} empty \`${name}=\` lines to paste into, not one`);
  return envText.replace(line, `${name}=${value}`);
}

/**
 * The reader's CLI: this checkout's @stigmer/cli and its @stigmer/* closure,
 * the tarballs scripts/stage-compose-runner-cli.mjs staged for the runner
 * image, installed the way that image installs them (one `npm install` into
 * one prefix, so every @stigmer/* edge resolves among the tarballs) into
 * `dir`. Returns the folder holding `stigmer`.
 */
export function installStagedCli(dir, { log }) {
  stagedRunnerCliVersion();
  const pkgs = join(runnerCliStage, "pkgs");
  const tarballs = existsSync(pkgs) ? readdirSync(pkgs).filter((name) => name.endsWith(".tgz")).map((name) => join(pkgs, name)) : [];
  if (tarballs.length === 0) throw new Error(`no CLI tarballs in ${pkgs} (make stage-compose-runner-cli)`);
  log(`installing this checkout's CLI (${tarballs.length} tarballs) into ${dir}`);
  execFileSync("npm", ["install", "--prefix", dir, "--omit=dev", "--no-audit", "--no-fund", ...tarballs], { stdio: "inherit" });
  return join(dir, "node_modules", ".bin");
}

/**
 * A stack started from the Docker Compose page, in a reader's folder of its
 * own, on `images` (the source build's {@link SOURCE_IMAGES}). Nothing runs
 * until the caller runs the page's lines: `checkout` stands in for the
 * clone, `configure` adds the harness's lines to the reader's `.env` before
 * its `docker compose up -d`, and every compose command after that, the
 * reader's and this object's, runs in `folder` and reads that `.env`.
 */
export function createPageComposeStack({ images, model, log }) {
  const workDir = mkdtempSync(join(tmpdir(), "stigmer-compose-page-"));
  const folder = join(workDir, "stigmer");
  const runId = `${Date.now()}`;
  const tag = `page-run-${runId}`;
  const project = `stigmer-page-${runId}`;
  const tagged = Object.values(images).map((image) => `ghcr.io/stigmer/${image.split(":")[0]}:${tag}`);
  let configured = false;

  // Compose reads COMPOSE_* and the stack's settings from the shell before
  // .env, so a caller's own would override the reader's file.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(COMPOSE_|STIGMER_|ANTHROPIC_|OTEL_)/.test(key)));
  const compose = (args, options = {}) => execFileSync("docker", ["compose", ...args], { cwd: folder, env, encoding: "utf8", ...options });

  return {
    workDir,
    /** The reader's clone: where every line after `cd stigmer` runs. */
    folder,
    project,
    /** The environment compose runs with here: the caller's, without the settings `.env` owns. */
    env,
    baseUrl: `http://127.0.0.1:${COMPOSE_SERVER_PORT}`,
    artifactUrl: `http://127.0.0.1:${COMPOSE_ARTIFACT_PORT}`,
    /** The page's `git clone`: the folder with this checkout's files the Install steps touch. */
    checkout() {
      mkdirSync(folder, { recursive: true });
      for (const file of CLONED_FILES) cpSync(join(repoRoot, file), join(folder, file));
      log(`clone: ${CLONED_FILES.join(" and ")} from this checkout in ${folder}`);
    },
    /**
     * The harness's lines in the reader's `.env`, once, before the page
     * starts the stack: the model's (the page's two optional lines, the
     * fake's values) and Compose's three that point the page's bare
     * `docker compose up -d` at the source images under this run's project.
     */
    configure() {
      if (configured) return;
      const envFile = join(folder, ".env");
      if (!existsSync(envFile)) throw new Error("the page started the stack before it made .env");
      for (const [image, target] of Object.values(images).map((image, at) => [image, tagged[at]])) {
        execFileSync("docker", ["tag", image, target]);
      }
      const override = "host-gateway.yml";
      writeFileSync(join(folder, override), composeOverrideText());
      const lines = [
        `ANTHROPIC_API_KEY=${model.ANTHROPIC_API_KEY}`,
        `ANTHROPIC_BASE_URL=${model.ANTHROPIC_BASE_URL}`,
        `STIGMER_VERSION=${tag}`,
        `COMPOSE_FILE=docker-compose.yml${process.platform === "win32" ? ";" : ":"}${override}`,
        `COMPOSE_PROJECT_NAME=${project}`,
      ];
      writeFileSync(envFile, `${readFileSync(envFile, "utf8").trimEnd()}\n\n# Added by the harness (test/install/lib/install-compose.mjs)\n${lines.join("\n")}\n`);
      configured = true;
      log(`.env: the model's two lines, and STIGMER_VERSION=${tag}, COMPOSE_FILE, COMPOSE_PROJECT_NAME=${project}`);
    },
    /** One service's log as compose prints it, without the service prefix. */
    logs(service) {
      return compose(["logs", "--no-log-prefix", "--no-color", service]);
    },
    diagnostics() {
      if (!configured) return "--- the page never started the stack ---";
      const ps = spawnSync("docker", ["compose", "ps", "-a"], { cwd: folder, env, encoding: "utf8" });
      const logs = spawnSync("docker", ["compose", "logs", "--tail", "120"], { cwd: folder, env, encoding: "utf8" });
      return ["--- docker compose ps -a (the page's stack) ---", ps.stdout ?? "", ps.stderr ?? "", "--- docker compose logs (last 120 lines/service) ---", logs.stdout ?? "", logs.stderr ?? ""].join("\n");
    },
    /** `down --volumes` in the reader's folder, the run's tags removed, the folder removed; `keep` leaves all three. */
    async stop({ keep = false } = {}) {
      if (keep) {
        log(`--keep: the page's stack left running (folder ${folder})`);
        return;
      }
      if (configured) {
        spawnSync("docker", ["compose", "down", "--volumes", "--remove-orphans"], { cwd: folder, env, stdio: "inherit" });
        spawnSync("docker", ["image", "rm", ...tagged], { stdio: "ignore" });
      }
      rmSync(workDir, { recursive: true, force: true });
    },
  };
}

function freshKeys() {
  return {
    postgresPassword: randomBytes(24).toString("hex"),
    encryptionKey: randomBytes(32).toString("base64"),
    runnerTokenKey: randomBytes(32).toString("base64"),
  };
}

/**
 * A compose stack configured with `model` (the ANTHROPIC_API_KEY and
 * ANTHROPIC_BASE_URL a user sets) and, when given, `tracing` (the tracing
 * guide's lines; the upgrade rehearsal, which boots older releases' compose
 * files, gives none). Nothing runs until `start`, so a caller
 * holds the stack, and can print its diagnostics and stop it, however far a
 * start got. Waiting for SERVING after `start` or `upgrade` is the caller's,
 * as it is a user's.
 */
export function createComposeStack({ model, tracing, log }) {
  const workDir = mkdtempSync(join(tmpdir(), "stigmer-compose-"));
  const envFile = join(workDir, "stack.env");
  const overrideFile = join(workDir, "host-gateway.yml");
  const project = `stigmer-smoke-${Date.now()}`;
  const keys = freshKeys();
  let files = [];

  const configure = (target, file) => {
    const runnerCliVersion = target.kind === "build" ? stagedRunnerCliVersion() : "";
    writeFileSync(envFile, composeEnvText({ keys, publicUrl: COMPOSE_PUBLIC_URL, release: target, runnerCliVersion, model, tracing }));
    writeFileSync(overrideFile, composeOverrideText());
    // The first file is the project directory, so after a swap to this
    // checkout's file the dev overlay's build contexts resolve against it.
    files = [file, ...(target.kind === "build" ? [DEV_OVERLAY_FILE] : []), overrideFile];
  };
  const composeArgs = () => ["compose", "-p", project, "--env-file", envFile, ...files.flatMap((file) => ["-f", file])];
  // Compose reads a setting from the shell before the env file, so a
  // caller's own tracing settings would send this stack's traces to its tool
  // and stand in for the env file's.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("OTEL_")));
  const compose = (args, options = {}) =>
    execFileSync("docker", [...composeArgs(), ...args], { cwd: repoRoot, env, encoding: "utf8", ...options });

  // Starting and upgrading are the same act in compose: the release's file
  // and version in place, then pull and up -d under the one project.
  const bringUp = (target, file) => {
    if (target.kind === "build") buildSourceImages({ log });
    configure(target, file);
    if (target.kind === "published") {
      log(`pulling published images at v${target.version}`);
      compose(["pull", "--quiet", "stigmer-server", "stigmer-runner"], { stdio: "inherit" });
    }
    log("docker compose up -d");
    compose(["up", "-d"], { stdio: "inherit" });
  };

  return {
    project,
    baseUrl: `http://127.0.0.1:${COMPOSE_SERVER_PORT}`,
    artifactUrl: `http://127.0.0.1:${COMPOSE_ARTIFACT_PORT}`,
    workDir,
    /**
     * Bring the stack up at `release` ({ kind: "build" } or { kind:
     * "published", version: "0.1.0" }) from `composeFile`.
     */
    async start(release, { composeFile = CHECKOUT_COMPOSE_FILE } = {}) {
      bringUp(release, composeFile);
    },
    /** The guide's upgrade: the target's compose file, the version moved, pull, up -d. */
    async upgrade(target, { composeFile = CHECKOUT_COMPOSE_FILE } = {}) {
      bringUp(target, composeFile);
    },
    /** One service's log as compose prints it, without the service prefix: what `docker compose logs` shows a user. */
    logs(service) {
      return compose(["logs", "--no-log-prefix", "--no-color", service]);
    },
    /** The image each running service was created from, by service name. */
    async images() {
      return serviceImages(compose(["ps", "--format", "json"]));
    },
    diagnostics() {
      if (files.length === 0) return "--- the stack was never configured ---";
      // -a: Temporal's two setup steps have exited, and a failed one's exit code is the finding.
      const ps = spawnSync("docker", [...composeArgs(), "ps", "-a"], { env, encoding: "utf8" });
      const logs = spawnSync("docker", [...composeArgs(), "logs", "--tail", "120"], { env, encoding: "utf8" });
      return [
        "--- docker compose ps -a ---",
        ps.stdout ?? "",
        "--- docker compose logs (last 120 lines/service) ---",
        logs.stdout ?? "",
        logs.stderr ?? "",
      ].join("\n");
    },
    /** `down --volumes` and the work directory removed; `keep` leaves both for debugging. */
    async stop({ keep = false } = {}) {
      if (keep) {
        log(`--keep: stack left running (project ${project}; env file ${envFile})`);
        return;
      }
      if (files.length > 0) {
        spawnSync("docker", [...composeArgs(), "down", "--volumes", "--remove-orphans"], { env, stdio: "inherit" });
      }
      rmSync(workDir, { recursive: true, force: true });
    },
  };
}

/**
 * `docker compose ps --format json` as { service: image }. Compose prints one
 * JSON object per line since v2.21 and one array before it; both are read.
 */
export function serviceImages(psJson) {
  const text = psJson.trim();
  if (text === "") return {};
  const rows = text.startsWith("[") ? JSON.parse(text) : text.split("\n").map((line) => JSON.parse(line));
  return Object.fromEntries(rows.map((row) => [row.Service, row.Image]));
}
