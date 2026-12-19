/**
 * A registry for the @stigmer scope that serves this checkout's packed
 * packages, so a coding agent walked against this checkout installs the
 * packages it is walking (the door walk, test/install/coding-agent-door.mjs,
 * without `--published`). The app's own .npmrc routes the scope here
 * (`@stigmer:registry=<url>`), the way a consumer of any other registry
 * routes it; every other package still comes from npm's registry.
 *
 * It answers the two reads npm makes: a package's document (its versions,
 * with `latest` the one packed version) and the tarball itself. The
 * document is built from each tarball's own package.json, its `dist` naming
 * the tarball here and carrying its sha512 integrity, so npm checks the
 * bytes it installs. A name it does not hold answers 404, as a registry
 * does for a package it lacks; or, given an `upstream` registry, that
 * registry's own document for it, as a scoped mirror falls through to its
 * uplink. The door walk names npm's, so `npm view @stigmer/cli version` in
 * the app reads the newest release, as on a person's machine (the setup
 * guide compares the command line and the plugin with it), while the
 * packages packed here still come from here. The document is relayed as npm
 * answered it, its tarballs at npm's own addresses. Plain Node, no
 * dependencies.
 */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";

/** Each tarball in `packDir`, read: its package.json, its file name and its bytes. Pure over the folder. */
export function readPacks(packDir) {
  return readdirSync(packDir)
    .filter((name) => name.endsWith(".tgz"))
    .map((file) => {
      const path = join(packDir, file);
      const manifest = JSON.parse(execFileSync("tar", ["-xzOf", path, "package/package.json"], { encoding: "utf8" }));
      return { file, manifest, bytes: readFileSync(path) };
    });
}

/** The registry document npm reads for one package: its one version, `latest`, the tarball here and its integrity. Pure. */
export function packument(pack, baseUrl) {
  const { manifest, file, bytes } = pack;
  const integrity = `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
  const shasum = createHash("sha1").update(bytes).digest("hex");
  return {
    name: manifest.name,
    "dist-tags": { latest: manifest.version },
    versions: {
      [manifest.version]: { ...manifest, dist: { tarball: `${baseUrl}/-/${file}`, integrity, shasum } },
    },
  };
}

/** Answers `res` with `url`'s status and JSON body; a failed read is a 502 naming it. */
function relay(url, res) {
  fetch(url, { headers: { accept: "application/json" } })
    .then(async (answer) => {
      const body = await answer.text();
      res.writeHead(answer.status, { "content-type": "application/json" });
      res.end(body);
    })
    .catch((error) => {
      res.writeHead(502, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: `${url}: ${error instanceof Error ? error.message : String(error)}` }));
    });
}

/**
 * Serves the tarballs in `packDir` as the @stigmer scope's registry, any
 * other name from `upstream` when given; resolves with its `url` and `close`.
 */
export async function startPackRegistry(packDir, { upstream } = {}) {
  const packs = readPacks(packDir);
  let baseUrl = "";
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url ?? "/", "http://registry").pathname);
    const tarball = path.startsWith("/-/") ? packs.find((pack) => `/-/${pack.file}` === path) : undefined;
    if (tarball !== undefined) {
      res.writeHead(200, { "content-type": "application/octet-stream" });
      res.end(tarball.bytes);
      return;
    }
    const pack = packs.find((candidate) => `/${candidate.manifest.name}` === path);
    if (pack === undefined && upstream !== undefined) {
      relay(new URL(encodeURIComponent(path.slice(1)).replace(/^%40/, "@"), upstream), res);
      return;
    }
    if (pack === undefined) {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "not found" }));
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(packument(pack, baseUrl)));
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  return {
    url: `${baseUrl}/`,
    names: packs.map((pack) => pack.manifest.name),
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
