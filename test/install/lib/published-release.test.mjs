// Pins which artifacts make a release an install's upgrade base
// (test/install/lib/published-release.mjs): the images, the all-in-one image
// and the CLI's packages each install pulls, under the tags the
// release pushes them with; that a 404 manifest or a version npm does not
// list is "not published" while every other answer throws, so an outage
// never moves a base; and that the first missing artifact is the one named.
// The registries are fakes. Run via `npm run test:scripts`.

import assert from "node:assert/strict";
import { test } from "node:test";

import { CLI_PACKAGES, npmPublished, ociPublished, releaseArtifacts, unpublishedArtifact } from "./published-release.mjs";

test("each install pulls its own artifacts, images at v<version>", () => {
  const images = ["ghcr.io/stigmer/stigmer-server:v3.41.0", "ghcr.io/stigmer/stigmer-runner:v3.41.0"];
  assert.deepEqual(releaseArtifacts("compose", "3.41.0"), { oci: images, npm: [] });
  assert.deepEqual(releaseArtifacts("all-in-one", "3.41.0"), { oci: ["ghcr.io/stigmer/stigmer:v3.41.0"], npm: [] });
  assert.deepEqual(releaseArtifacts("cli", "3.41.0"), { oci: [], npm: [...CLI_PACKAGES] });
  assert.throws(() => releaseArtifacts("desktop", "3.41.0"), /no published artifacts are known for "desktop"/);
});

/** A ghcr.io that hands out a token, then answers the manifest HEAD with `status`. */
function registry(status, { tokenStatus = 200 } = {}) {
  const asked = [];
  const fetchImpl = async (url, init = {}) => {
    asked.push({ url: String(url), method: init.method ?? "GET", authorization: init.headers?.authorization });
    if (String(url).startsWith("https://ghcr.io/token")) {
      return new Response(JSON.stringify({ token: "anon" }), { status: tokenStatus });
    }
    return new Response(null, { status });
  };
  return { fetchImpl, asked };
}

test("a manifest that answers is published, with the anonymous token on the HEAD", async () => {
  const { fetchImpl, asked } = registry(200);
  assert.equal(await ociPublished("ghcr.io/stigmer/stigmer-server:v3.41.0", { fetchImpl }), true);
  assert.deepEqual(asked, [
    { url: "https://ghcr.io/token?scope=repository:stigmer/stigmer-server:pull", method: "GET", authorization: undefined },
    { url: "https://ghcr.io/v2/stigmer/stigmer-server/manifests/v3.41.0", method: "HEAD", authorization: "Bearer anon" },
  ]);
});

test("a 404 manifest is not published; any other answer, a refused token or a bad reference throws", async () => {
  assert.equal(await ociPublished("ghcr.io/stigmer/stigmer:v3.41.0", registry(404)), false);
  await assert.rejects(ociPublished("ghcr.io/stigmer/stigmer:v3.41.0", registry(503)), /ghcr\.io answered HTTP 503 for ghcr\.io\/stigmer\/stigmer:v3\.41\.0/);
  await assert.rejects(ociPublished("ghcr.io/stigmer/stigmer:v3.41.0", registry(200, { tokenStatus: 401 })), /refused an anonymous token .*HTTP 401/);
  await assert.rejects(ociPublished("ghcr.io/stigmer/stigmer:v3.41.0", registry(200, { tokenStatus: 404 })), /refused an anonymous token .*HTTP 404/);
  await assert.rejects(ociPublished("docker.io/library/postgres:16", registry(200)), /not a ghcr\.io image reference/);
});

test("each registry timeout names the operation and image while keeping the cause", async () => {
  const image = "ghcr.io/stigmer/stigmer:v3.41.0";
  const timeout = new DOMException("The operation was aborted due to timeout", "TimeoutError");
  const timeOut = () => {
    throw timeout;
  };
  const failHead = async (url) => {
    if (url.includes("/token?")) return new Response(JSON.stringify({ token: "anonymous-secret" }));
    throw timeout;
  };
  for (const [operation, fetchImpl] of [
    ["token request", timeOut],
    ["token response body", async () => ({ ok: true, json: timeOut })],
    ["manifest HEAD", failHead],
  ]) {
    await assert.rejects(ociPublished(image, { fetchImpl }), (error) => {
      assert.ok(error.message.includes(operation), error.message);
      assert.ok(error.message.includes(image), error.message);
      assert.match(error.message, /timed out after 30s/);
      assert.doesNotMatch(error.message, /anonymous-secret/);
      assert.equal(error.cause, timeout);
      return true;
    });
  }
});

test("an AbortError reading a token body is a timeout when its request has timed out", async (t) => {
  const abort = new DOMException("The operation was aborted", "AbortError");
  const timeout = new DOMException("The operation was aborted due to timeout", "TimeoutError");
  t.mock.method(AbortSignal, "timeout", () => AbortSignal.abort(timeout));
  const fetchImpl = async () => ({
    ok: true,
    async json() {
      throw abort;
    },
  });
  await assert.rejects(ociPublished("ghcr.io/stigmer/stigmer:v3.41.0", { fetchImpl }), {
    message: "reading the anonymous token response body for ghcr.io/stigmer/stigmer:v3.41.0 timed out after 30s",
    cause: abort,
  });
});

test("registry failures other than a timeout keep their diagnostics", async () => {
  const failure = new SyntaxError("token response is not JSON");
  const fetchImpl = async () => ({
    ok: true,
    async json() {
      throw failure;
    },
  });
  await assert.rejects(ociPublished("ghcr.io/stigmer/stigmer:v3.41.0", { fetchImpl }), (error) => error === failure);
});

test("npm's answer: installable is published, an unlisted version is not, any other gap throws", async () => {
  assert.equal(await npmPublished("@stigmer/cli", "3.41.0", { gapOf: async () => null }), true);
  assert.equal(await npmPublished("@stigmer/cli", "3.42.0", { gapOf: async () => "not listed in its install document" }), false);
  await assert.rejects(
    npmPublished("@stigmer/cli", "3.42.0", { gapOf: async () => "registry unreachable: ENOTFOUND" }),
    /npm cannot say whether @stigmer\/cli@3\.42\.0 is published: registry unreachable: ENOTFOUND/,
  );
});

test("the first unpublished artifact is named, images before packages; none means the release is a base", async () => {
  const oci = async (reference) => !reference.includes("stigmer-runner");
  const npm = async (name) => name !== "@stigmer/runner-slim";
  assert.equal(await unpublishedArtifact("compose", "3.41.0", { oci, npm }), "ghcr.io/stigmer/stigmer-runner:v3.41.0");
  assert.equal(await unpublishedArtifact("cli", "3.41.0", { oci, npm }), "@stigmer/runner-slim@3.41.0");
  assert.equal(await unpublishedArtifact("all-in-one", "3.41.0", { oci, npm }), undefined);
});
