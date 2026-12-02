// Holds the door walk's registry for this checkout's packed packages
// (lib/pack-registry.mjs): it serves each tarball's own package.json as the
// package's one version, `latest`, with the tarball's address and its
// sha512 integrity, serves the tarball's bytes, and answers 404 for a name
// it does not hold, as a registry does.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { startPackRegistry } from "./pack-registry.mjs";

test("serves a packed package's document and its bytes, and nothing else", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pack-registry-"));
  const packs = join(dir, "packs");
  mkdirSync(join(dir, "package"), { recursive: true });
  mkdirSync(packs);
  writeFileSync(join(dir, "package", "package.json"), JSON.stringify({ name: "@stigmer/demo", version: "0.0.0-door", dependencies: { "@stigmer/apis": "0.0.0-door" } }));
  execFileSync("tar", ["-czf", join(packs, "stigmer-demo-0.0.0-door.tgz"), "-C", dir, "package"]);
  const registry = await startPackRegistry(packs);
  try {
    assert.deepEqual(registry.names, ["@stigmer/demo"]);
    const doc = await (await fetch(`${registry.url}@stigmer%2fdemo`)).json();
    assert.deepEqual(doc["dist-tags"], { latest: "0.0.0-door" });
    const version = doc.versions["0.0.0-door"];
    assert.deepEqual(version.dependencies, { "@stigmer/apis": "0.0.0-door" });
    const bytes = Buffer.from(await (await fetch(version.dist.tarball)).arrayBuffer());
    assert.deepEqual(bytes, readFileSync(join(packs, "stigmer-demo-0.0.0-door.tgz")));
    assert.equal(version.dist.integrity, `sha512-${createHash("sha512").update(bytes).digest("base64")}`);
    assert.equal((await fetch(`${registry.url}@stigmer%2fother`)).status, 404);
  } finally {
    await registry.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
