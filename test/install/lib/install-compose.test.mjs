// Pins what the compose driver writes for a stack: the env file keeps the
// same keys across an upgrade, names the address clients reach the stack on
// (STIGMER_PUBLIC_URL), and carries STIGMER_VERSION only for a
// published release (a source build carries the staged CLI's version
// instead); the tracing guide's lines are written only for a stack asked to
// trace, and the compose file passes each of them to the runner; the
// override maps host.docker.internal into the runner; and
// `docker compose ps --format json` is read in both of the shapes compose
// has printed. For the page boot: a reader's generated key goes into the one
// empty `.env.example` line its comment names, and the settings a reader must
// fill are read from the compose file's `${NAME:?...}` refusals. Run via
// `npm run test:scripts`.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  CHECKOUT_COMPOSE_FILE,
  COMPOSE_PUBLIC_URL,
  composeEnvText,
  composeOverrideText,
  pasteIntoEnv,
  requiredComposeSettings,
  serviceImages,
  settingNamedBy,
} from "./install-compose.mjs";

const KEYS = { postgresPassword: "pw", encryptionKey: "ek", runnerTokenKey: "rk" };
const PUBLIC_URL = COMPOSE_PUBLIC_URL;
const MODEL = { ANTHROPIC_API_KEY: "sk-fake", ANTHROPIC_BASE_URL: "http://host.docker.internal:4000" };

test("a published release's env file sets the public address, STIGMER_VERSION with the tag's v, and the model", () => {
  assert.equal(
    composeEnvText({ keys: KEYS, publicUrl: PUBLIC_URL, release: { kind: "published", version: "3.41.0" }, runnerCliVersion: "", model: MODEL }),
    [
      "POSTGRES_PASSWORD=pw",
      "STIGMER_ENCRYPTION_KEY=ek",
      "STIGMER_RUNNER_TOKEN_KEY=rk",
      "STIGMER_PUBLIC_URL=http://127.0.0.1:7234",
      "STIGMER_VERSION=v3.41.0",
      "ANTHROPIC_API_KEY=sk-fake",
      "ANTHROPIC_BASE_URL=http://host.docker.internal:4000",
      "",
    ].join("\n"),
  );
});

test("a source build's env file carries the staged CLI version and no STIGMER_VERSION, with the same keys", () => {
  const text = composeEnvText({ keys: KEYS, publicUrl: PUBLIC_URL, release: { kind: "build" }, runnerCliVersion: "0.0.0-dev.abc1234", model: MODEL });
  assert.match(text, /^POSTGRES_PASSWORD=pw\nSTIGMER_ENCRYPTION_KEY=ek\nSTIGMER_RUNNER_TOKEN_KEY=rk\nSTIGMER_PUBLIC_URL=http:\/\/127\.0\.0\.1:7234\n/);
  assert.match(text, /\nSTIGMER_CLI_VERSION=0\.0\.0-dev\.abc1234\n/);
  assert.doesNotMatch(text, /STIGMER_VERSION=/);
});

test("a stack asked to trace gets the tracing guide's lines after the model, and one not asked gets none", () => {
  const tracing = { endpoint: "http://host.docker.internal:4318", protocol: "http/json", headers: "authorization=Bearer%20x" };
  const traced = composeEnvText({ keys: KEYS, publicUrl: PUBLIC_URL, release: { kind: "build" }, runnerCliVersion: "0.0.0-dev.abc1234", model: MODEL, tracing });
  assert.match(
    traced,
    /\nANTHROPIC_BASE_URL=http:\/\/host\.docker\.internal:4000\nOTEL_EXPORTER_OTLP_ENDPOINT=http:\/\/host\.docker\.internal:4318\nOTEL_EXPORTER_OTLP_PROTOCOL=http\/json\nOTEL_EXPORTER_OTLP_HEADERS=authorization=Bearer%20x\n$/,
  );
  const plain = composeEnvText({ keys: KEYS, publicUrl: PUBLIC_URL, release: { kind: "published", version: "3.41.0" }, runnerCliVersion: "", model: MODEL });
  assert.doesNotMatch(plain, /OTEL_/);
});

test("the compose file passes the runner each tracing setting the guide names, empty when .env sets none", () => {
  const compose = readFileSync(CHECKOUT_COMPOSE_FILE, "utf8");
  const runner = compose.slice(compose.indexOf("\n  stigmer-runner:\n"));
  for (const name of [
    "OTEL_EXPORTER_OTLP_ENDPOINT",
    "OTEL_EXPORTER_OTLP_PROTOCOL",
    "OTEL_EXPORTER_OTLP_HEADERS",
    "OTEL_INSTRUMENTATION_GENAI_CAPTURE_MESSAGE_CONTENT",
  ]) {
    assert.ok(runner.includes(`      ${name}: \${${name}:-}\n`), `the runner's environment does not pass ${name}`);
  }
});

test("the override maps the host gateway into the runner", () => {
  assert.equal(
    composeOverrideText(),
    'services:\n  stigmer-runner:\n    extra_hosts:\n      - "host.docker.internal:host-gateway"\n',
  );
});

test("docker compose ps --format json is read as one object per line and as one array", () => {
  const rows = [
    { Service: "stigmer-server", Image: "ghcr.io/stigmer/stigmer-server:v3.41.0" },
    { Service: "postgres", Image: "postgres:16.15" },
  ];
  const want = { "stigmer-server": "ghcr.io/stigmer/stigmer-server:v3.41.0", postgres: "postgres:16.15" };
  assert.deepEqual(serviceImages(rows.map((row) => JSON.stringify(row)).join("\n")), want);
  assert.deepEqual(serviceImages(JSON.stringify(rows)), want);
  assert.deepEqual(serviceImages(""), {});
});

test("the settings a compose file refuses to start without are read in its order, once each", () => {
  const text = 'a: "${A:?missing}"\nb: ${B:-x}\nc: ${C:?missing}\nd: ${A:?again}\n';
  assert.deepEqual(requiredComposeSettings(text), ["A", "C"]);
  // This checkout's compose file requires the three keys the page generates.
  assert.deepEqual(requiredComposeSettings(readFileSync(CHECKOUT_COMPOSE_FILE, "utf8")), [
    "POSTGRES_PASSWORD",
    "STIGMER_ENCRYPTION_KEY",
    "STIGMER_RUNNER_TOKEN_KEY",
  ]);
});

test("a page comment names the .env line its command's output goes in, or none", () => {
  assert.equal(settingNamedBy("POSTGRES_PASSWORD, internal to the stack"), "POSTGRES_PASSWORD");
  assert.equal(settingNamedBy("STIGMER_ENCRYPTION_KEY"), "STIGMER_ENCRYPTION_KEY");
  assert.equal(settingNamedBy("generate a key"), undefined);
  assert.equal(settingNamedBy(undefined), undefined);
});

test("a value is pasted into its one empty line, and a template without that line refuses", () => {
  const template = "# POSTGRES_PASSWORD\nPOSTGRES_PASSWORD=\n#ANTHROPIC_API_KEY=\n";
  assert.equal(pasteIntoEnv(template, "POSTGRES_PASSWORD", "abc"), "# POSTGRES_PASSWORD\nPOSTGRES_PASSWORD=abc\n#ANTHROPIC_API_KEY=\n");
  assert.throws(() => pasteIntoEnv(template, "ANTHROPIC_API_KEY", "k"), /has 0 empty `ANTHROPIC_API_KEY=` lines/);
  assert.throws(() => pasteIntoEnv("A=\nA=\n", "A", "v"), /has 2 empty `A=` lines/);
});
