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
 * does for a package it lacks. Plain Node, no dependencies.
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

/** Serves the tarballs in `packDir` as the @stigmer scope's registry; resolves with its `url` and `close`. */
export async function startPackRegistry(packDir) {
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
