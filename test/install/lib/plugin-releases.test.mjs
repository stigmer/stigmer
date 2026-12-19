// The pure parts of the plugin's releases (plugin-releases.mjs): a release
// found by the reconcile's own commit subject in the history of
// stigmer/coding-agent-plugin (its log as of 2026-12-08, cut to the
// releases and one commit of another kind), the newest and the one before
// it, and where Claude Code 2.1.330 and Codex 0.161.0 keep their copies of
// the marketplace, in the shapes their `plugin marketplace list --json`
// print. The installs themselves run in the reconcile lane and the door walk.

import assert from "node:assert/strict";
import { test } from "node:test";

import { claudeMarketplaceRoot, codexMarketplaceRoot, newestRelease, previousRelease, releaseCommit, releasedVersions, repositoryUrl } from "./plugin-releases.mjs";

const LOG = [
  "5a9a83044fd294dc0756017c4d111d8e4bf6bb4a Update the plugin to 0.4.3",
  "bc0f186d72c0eb26adfe35a2443c7e2d183a9ad7 Update the plugin to 0.4.2",
  "0000000000000000000000000000000000000abc Add the README's listing image",
  "557da06db0285eb7f47fcd0f85bc6a34b03ae2f0 Update the plugin to 0.4.1",
  "",
].join("\n");

test("a release is the reconcile's commit for it, newest first, and nothing else", () => {
  assert.deepEqual(
    releasedVersions(LOG).map((release) => release.version),
    ["0.4.3", "0.4.2", "0.4.1"],
  );
  assert.equal(releaseCommit(LOG, "0.4.2"), "bc0f186d72c0eb26adfe35a2443c7e2d183a9ad7");
  assert.throws(() => releaseCommit(LOG, "0.3.9"), /no release 0\.3\.9 \(its releases: 0\.4\.3, 0\.4\.2, 0\.4\.1\)/);
  assert.throws(() => releaseCommit("", "0.4.2"), /its releases: none/);
  // A subject that only starts like a release's is not one.
  assert.deepEqual(releasedVersions("bc0f186d72c0eb26adfe35a2443c7e2d183a9ad7 Update the plugin to 0.4.2 by hand"), []);
});

test("the newest release and the one before it, where an older install starts", () => {
  assert.equal(newestRelease(LOG), "0.4.3");
  assert.equal(previousRelease(LOG), "0.4.2");
  assert.throws(() => newestRelease(""), /holds no release commit/);
  assert.throws(() => previousRelease("5a9a83044fd294dc0756017c4d111d8e4bf6bb4a Update the plugin to 0.4.3"), /fewer than two releases/);
});

test("each tool's copy of the marketplace is read from its own list, never guessed", () => {
  const claude = JSON.stringify([
    { name: "other", source: "github", repo: "o/r", installLocation: "/h/.claude/plugins/marketplaces/other" },
    { name: "stigmer", source: "github", repo: "stigmer/coding-agent-plugin", installLocation: "/h/.claude/plugins/marketplaces/stigmer" },
  ]);
  assert.equal(claudeMarketplaceRoot(claude), "/h/.claude/plugins/marketplaces/stigmer");
  assert.throws(() => claudeMarketplaceRoot("[]"), /no stigmer marketplace/);
  assert.throws(() => claudeMarketplaceRoot("{}"), /expected an array/);
  const codex = JSON.stringify({
    marketplaces: [{ name: "stigmer", root: "/c/.tmp/marketplaces/stigmer", marketplaceSource: { sourceType: "git", source: "https://github.com/stigmer/coding-agent-plugin.git" } }],
  });
  assert.equal(codexMarketplaceRoot(codex), "/c/.tmp/marketplaces/stigmer");
  assert.throws(() => codexMarketplaceRoot(JSON.stringify({ marketplaces: [] })), /no stigmer marketplace/);
  assert.throws(() => codexMarketplaceRoot("[]"), /expected a `marketplaces` array/);
});

test("owner/repo is cloned from GitHub; a URL as given", () => {
  assert.equal(repositoryUrl("stigmer/coding-agent-plugin"), "https://github.com/stigmer/coding-agent-plugin");
  assert.equal(repositoryUrl("https://example.test/x.git"), "https://example.test/x.git");
});
