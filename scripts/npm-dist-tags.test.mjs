// Tests for scripts/npm-dist-tags.mjs: the rule that judges a package's npm
// tags, and the set of packages it is applied to.
//
// Pinned: the first case is the live tags of 2026-12-04, which the rule must
// refuse (`next` on the deprecated 3.1.0, which semver ranks above 0.4.2, and
// a `dev` tag on npm's registry); a `next` stands only on a newer, live
// prerelease; semver's order with prereleases; and the package set is the
// release lanes' own lists plus the slim artifacts and the platform packages
// their latest names, with each slim name held to the bundler that writes it.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { compareVersions, findings, packageSet, parseDistTagLs, refusedTags, removals, SLIM_PACKAGES } from "./npm-dist-tags.mjs";

test("today's live tags on @stigmer/cli are refused: next on a deprecated 3.1.0, and dev", () => {
  const refused = refusedTags(
    { latest: "0.4.2", next: "3.1.0", dev: "0.1.0-dev.20261017093011.g5d1b6a2c4e7f" },
    { "3.1.0": "This build is from before Stigmer's relaunch; install @stigmer/cli@latest" },
  );
  assert.deepEqual(
    refused.map((r) => [r.tag, r.repairable]),
    [
      ["next", true],
      ["dev", true],
    ],
  );
  assert.match(refused[0].why, /next is 3\.1\.0, not a prerelease/);
});

test("next stands only on a prerelease newer than latest that is not deprecated", () => {
  assert.deepEqual(refusedTags({ latest: "0.4.2", next: "0.5.0-rc.1" }, {}), []);
  assert.match(refusedTags({ latest: "0.4.2", next: "0.4.2-rc.1" }, {})[0].why, /not newer than latest 0\.4\.2/);
  assert.match(refusedTags({ latest: "0.4.2", next: "0.5.0-rc.1" }, { "0.5.0-rc.1": "broken" })[0].why, /deprecated/);
  assert.match(refusedTags({ latest: "0.4.2", next: "0.5.0" }, {})[0].why, /not a prerelease/);
  assert.deepEqual(refusedTags({ latest: "0.4.2" }, {}), []);
});

test("a package with no latest is a fault no removal repairs; other tags are not judged", () => {
  assert.deepEqual(
    refusedTags({ beta: "1.0.0" }, {}).map((r) => [r.tag, r.repairable]),
    [["latest", false]],
  );
  assert.deepEqual(refusedTags({ latest: "0.4.2", mirrored: "0.1.0" }, {}), []);
});

test("semver's order, prereleases below their release", () => {
  assert.ok(compareVersions("3.1.0", "0.4.2") > 0);
  assert.ok(compareVersions("0.5.0-rc.1", "0.4.2") > 0);
  assert.ok(compareVersions("0.4.2-rc.1", "0.4.2") < 0);
  assert.ok(compareVersions("0.5.0-rc.2", "0.5.0-rc.10") < 0);
  assert.ok(compareVersions("0.5.0-alpha", "0.5.0-alpha.1") < 0);
  assert.ok(compareVersions("0.5.0-1", "0.5.0-alpha") < 0);
  assert.equal(compareVersions("0.4.2", "0.4.2"), 0);
});

test("the set is the lanes' packages, the slim artifacts and the platforms each one's latest names", async () => {
  const read = async (name) =>
    name === "@stigmer/runner-slim"
      ? { distTags: { latest: "0.4.2" }, deprecated: {}, optional: { "0.4.2": ["@stigmer/runner-slim-linux-x64", "@stigmer/runner-slim-darwin-arm64", "left-pad"] } }
      : undefined;
  const set = await packageSet({ read, names: ["@stigmer/cli", "@stigmer/apis"] });
  assert.deepEqual(set, ["@stigmer/apis", "@stigmer/cli", "@stigmer/runner-slim", "@stigmer/runner-slim-darwin-arm64", "@stigmer/runner-slim-linux-x64", "@stigmer/server-slim"]);
});

test("the lanes' own lists name the CLI and the server", async () => {
  const set = await packageSet({ read: async () => undefined });
  for (const name of ["@stigmer/cli", "@stigmer/server", "@stigmer/runner", "@stigmer/react-sdk"]) assert.ok(set.includes(name), name);
});

test("each slim name is the one its bundler writes", () => {
  for (const [name, script] of [
    [SLIM_PACKAGES[0], "backend/services/runner/scripts/bundle-slim.mjs"],
    [SLIM_PACKAGES[1], "backend/services/stigmer-server/scripts/bundle-slim.mjs"],
  ]) {
    assert.ok(readFileSync(new URL(`../${script}`, import.meta.url), "utf8").includes(`name: "${name}"`), `${script} writes ${name}`);
  }
});

test("a package missing from the registry is reported, not repaired", async () => {
  const found = await findings(["@stigmer/gone"], { read: async () => undefined });
  assert.deepEqual(found, [{ name: "@stigmer/gone", tag: "latest", version: undefined, why: "the package is not on the registry", repairable: false }]);
});

test("a repair removes a tag only while it still points where the rule refused it", () => {
  const found = [
    { name: "@stigmer/cli", tag: "next", version: "3.1.0", why: "", repairable: true },
    { name: "@stigmer/apis", tag: "dev", version: "0.1.0-dev.1", why: "", repairable: true },
    { name: "@stigmer/gone", tag: "latest", version: undefined, why: "", repairable: false },
  ];
  // The release just moved the CLI's next to its own prerelease; the record read earlier had not caught up.
  const live = { "@stigmer/cli": { latest: "0.5.0", next: "0.5.1-rc.1" }, "@stigmer/apis": { latest: "0.5.0", dev: "0.1.0-dev.1" } };
  assert.deepEqual(removals(found, (name) => live[name] ?? {}), [{ name: "@stigmer/apis", tag: "dev", version: "0.1.0-dev.1" }]);
});

test("npm's own list of a package's tags is read line by line", () => {
  assert.deepEqual(parseDistTagLs("latest: 0.4.2\nnext: 3.1.0\n\ndev: 0.1.0-dev.20261017\n"), { latest: "0.4.2", next: "3.1.0", dev: "0.1.0-dev.20261017" });
});
