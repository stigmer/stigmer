// The Maven cache writer saves, in main's scope, the exact keys the Java lanes restore.
// Run via `node --test scripts/maven-cache-keys.test.mjs` (wired into `npm run test:scripts`).
//
// setup-java names a Maven cache by the hash of its `cache-dependency-path`
// files. A pull request's save stays in its own ref, so the only entry a pull
// request can restore is one ci.maven-cache.yaml writes on main. When a lane's
// path list and the writer's matrix entry for it differ, the two hash to
// different keys, the writer fills a key nobody reads, and the lane downloads
// its whole Maven repository from Central on every run again, which is the
// failure #3286 removed. Nothing goes red when that happens, so this test holds
// the lists equal: every lane that restores a Maven cache has a matrix entry
// with the same path list, and every matrix entry names such a lane.

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import { parse } from "yaml";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const workflows = join(root, ".github", "workflows");
const writerFile = "ci.maven-cache.yaml";

/** setup-java's own pattern when `cache: maven` names no `cache-dependency-path`. */
const mavenDefault = ["**/pom.xml"];

/** A `cache-dependency-path` value as setup-java reads it: one pattern a line, trimmed, blanks dropped. */
function patterns(value) {
  return value === undefined ? mavenDefault : String(value).split("\n").map((line) => line.trim()).filter((line) => line !== "");
}

/** Every setup-java step with `cache: maven` in a `ci.*` workflow other than the writer, by lane name. */
function readers() {
  const found = new Map();
  for (const file of readdirSync(workflows).filter((f) => /^ci\..*\.ya?ml$/.test(f) && f !== writerFile).sort()) {
    const doc = parse(readFileSync(join(workflows, file), "utf8"));
    for (const job of Object.values(doc?.jobs ?? {})) {
      for (const step of job?.steps ?? []) {
        if (!String(step?.uses ?? "").startsWith("actions/setup-java@") || step.with?.cache !== "maven") continue;
        const lane = file.replace(/^ci\./, "").replace(/\.ya?ml$/, "");
        assert.ok(!found.has(lane), `${file} restores a Maven cache in more than one step; the writer keys one entry per lane`);
        found.set(lane, patterns(step.with["cache-dependency-path"]));
      }
    }
  }
  return found;
}

/** The writer's matrix entries, by lane name. */
function written() {
  const doc = parse(readFileSync(join(workflows, writerFile), "utf8"));
  const include = doc.jobs.write.strategy.matrix.include;
  return new Map(include.map((entry) => [entry.lane, patterns(entry.paths)]));
}

test("every lane that restores a Maven cache has a writer entry with its exact path list", () => {
  const lanes = readers();
  const entries = written();
  assert.ok(lanes.size > 0, "no ci.* workflow restores a Maven cache; this guard reads nothing");
  for (const [lane, paths] of lanes) {
    assert.ok(entries.has(lane), `ci.${lane} restores a Maven cache, and ${writerFile} has no matrix entry for it`);
    assert.deepEqual(entries.get(lane), paths, `${writerFile}'s entry for ${lane} must list the lane's cache-dependency-path, in its order`);
  }
});

test("every writer entry names a lane that restores a Maven cache", () => {
  const lanes = readers();
  for (const lane of written().keys()) {
    assert.ok(lanes.has(lane), `${writerFile} writes a key for ${lane}, and no ci.${lane} workflow restores a Maven cache`);
  }
});

test("the writer's push trigger covers every file a written key hashes", () => {
  const doc = parse(readFileSync(join(workflows, writerFile), "utf8"));
  const triggers = doc.on.push.paths;
  for (const [lane, paths] of written()) {
    for (const path of paths) {
      const covered = triggers.includes(path) || (path.endsWith("pom.xml") && triggers.includes("**/pom.xml"));
      assert.ok(covered, `${writerFile}'s entry for ${lane} hashes ${path}, which its push paths miss, so a merge that changes it leaves the key empty`);
    }
  }
});
