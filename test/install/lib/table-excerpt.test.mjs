// Pins how a page's excerpt of a table is held to a command's real output
// (table-excerpt.mjs): rows split at the header's column starts, so a value
// with a space stays one value; Docker's status without its elapsed time;
// rows matched by their key both ways; ignored and normalized columns. The
// last cases read the two self-hosting pages' own excerpts, so an excerpt
// the smokes could not compare fails here before any stack boots. Run via
// `npm run test:scripts`.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { firstFence } from "./doc-steps.mjs";
import { composeStatus, excerptDiff, parseTable } from "./table-excerpt.mjs";

const page = (name) => readFileSync(fileURLToPath(new URL(`../../../docs/guides/self-hosting/${name}.mdx`, import.meta.url)), "utf8");

test("a row splits at its header's column starts, so a value holding a space stays one value", () => {
  const table = [
    "NAME      PHASE   VERSION   EDITION       URL   MESSAGE                  AGE",
    "stigmer   Ready   v0.4.1    open source         ready; reach it with x   7m",
    "",
  ].join("\n");
  assert.deepEqual(parseTable(table), {
    header: ["NAME", "PHASE", "VERSION", "EDITION", "URL", "MESSAGE", "AGE"],
    rows: [{ NAME: "stigmer", PHASE: "Ready", VERSION: "v0.4.1", EDITION: "open source", URL: "", MESSAGE: "ready; reach it with x", AGE: "7m" }],
  });
  assert.throws(() => parseTable("\n\n"), /no table/);
});

test("Docker's status keeps the state and the health, never the elapsed time", () => {
  assert.equal(composeStatus("Up 2 minutes (healthy)"), "Up (healthy)");
  assert.equal(composeStatus("Up About a minute"), "Up");
  assert.equal(composeStatus("Up 3 seconds (health: starting)"), "Up (health: starting)");
  assert.equal(composeStatus("Exited (0) 3 minutes ago"), "Exited (0)");
  assert.equal(composeStatus("Exited (1) About a minute ago"), "Exited (1)");
  assert.equal(composeStatus("Restarting (1) 5 seconds ago"), "Restarting (1) 5 seconds ago");
});

test("an excerpt agrees with output that differs only in what is set aside", () => {
  const shown = ["SERVICE      STATUS", "postgres     Up 2 minutes (healthy)", "setup        Exited (0) 2 minutes ago"].join("\n");
  const printed = ["SERVICE    STATUS", "setup      Exited (0) 9 seconds ago", "postgres   Up About a minute (healthy)"].join("\n");
  assert.deepEqual(excerptDiff(shown, printed, { key: "SERVICE", normalize: { STATUS: composeStatus } }), []);
});

test("a state, a missing row and an extra row each fail, named by row and column", () => {
  const shown = ["SERVICE    STATUS", "postgres   Up 2 minutes (healthy)", "server     Up 2 minutes (healthy)"].join("\n");
  const printed = ["SERVICE    STATUS", "postgres   Up 2 minutes (health: starting)", "runner     Up 2 minutes"].join("\n");
  assert.deepEqual(excerptDiff(shown, printed, { key: "SERVICE", normalize: { STATUS: composeStatus } }), [
    'SERVICE postgres: STATUS is "Up (health: starting)" in the output, "Up (healthy)" on the page',
    "SERVICE server: the page shows it, the output has no such row",
    "SERVICE runner: the output prints it, the page leaves it out",
  ]);
});

test("an ignored column is not compared, and a column the output lacks is named", () => {
  const shown = ["NAME      VERSION   AGE   PHASE", "stigmer   v0.4.1    7m    Ready"].join("\n");
  assert.deepEqual(excerptDiff(shown, ["NAME      VERSION   AGE   PHASE", "stigmer   v9        1h    Ready"].join("\n"), { key: "NAME", ignore: ["VERSION", "AGE"] }), []);
  assert.deepEqual(excerptDiff(shown, ["NAME      VERSION   AGE", "stigmer   v0.4.1    7m"].join("\n"), { key: "NAME", ignore: ["VERSION", "AGE"] }), [
    "the output has no column PHASE (its header: NAME VERSION AGE)",
  ]);
});

test("an excerpt with no column to match rows by is refused, naming the column", () => {
  assert.throws(() => excerptDiff("STATUS\nUp", "SERVICE   STATUS\npostgres  Up", { key: "SERVICE" }), /the excerpt has no SERVICE column to match rows by/);
});

test("the Docker Compose page's excerpt is the two-column table its health check prints, every service healthy or done", () => {
  const { header, rows } = parseTable(firstFence(page("docker-compose"), "Install", "text"));
  assert.deepEqual(header, ["SERVICE", "STATUS"]);
  assert.ok(rows.length > 0);
  for (const row of rows) assert.match(composeStatus(row.STATUS), /^(Up|Up \(healthy\)|Exited \(0\))$/, row.SERVICE);
});

test("the Kubernetes page's excerpt is the Ready row of its Stigmer, in the page's namespace", () => {
  const { header, rows } = parseTable(firstFence(page("kubernetes"), "Install", "text"));
  assert.deepEqual(header, ["NAME", "PHASE", "VERSION", "EDITION", "URL", "BACKUP", "MESSAGE", "AGE"]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].NAME, "stigmer");
  assert.equal(rows[0].PHASE, "Ready");
  assert.match(rows[0].MESSAGE, /kubectl -n stigmer port-forward/);
  assert.equal(rows[0].URL, "http://localhost:7234");
});
