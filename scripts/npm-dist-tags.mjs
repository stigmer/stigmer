#!/usr/bin/env node
/**
 * npm-dist-tags.mjs: a release's npm tags say what they mean, on every
 * package the release publishes, and the release run checks it.
 *
 * Why. A person who types `npm install -g @stigmer/cli@next` gets whatever the
 * `next` tag points at, and npm never moves a tag by itself: a publish moves
 * only the tag it names (`latest`, or `next` for a version with a `-`,
 * publish-libs.mjs and the release lane). So a tag a publish stopped naming
 * stays where it was for ever. In 2026-12, `@stigmer/cli@next` still installed
 * 3.1.0, a deprecated build of the product before its relaunch, and eighteen
 * packages still carried a `dev` tag from 2026-10, though dev builds publish to
 * Stigmer's own registry, not npm's (release.dev.yaml).
 *
 * The rule, per package, read from npm's own record of it:
 *   - `latest` stands: it is the release, and a package without one is a fault
 *     this script cannot repair;
 *   - `next` may stand only on a prerelease (a version with a `-`) that is newer
 *     than `latest` and not deprecated. Order alone is not enough: 3.1.0 ranks
 *     above 0.4.2, so it is the mark and the deprecation that refuse it;
 *   - `dev` never stands on npm's registry;
 *   - any other tag is not judged.
 *
 * Which packages: every one a release publishes, from the lanes' own lists
 * (mirror-npm-release.mjs's `releaseSet`, which reads publish-libs.mjs's
 * PACKAGES and publish-standalone.mjs's STANDALONE_PACKAGES), plus the two
 * slim artifacts the release lane builds with bundle-slim.mjs and the
 * per-platform packages each one's `latest` names as optional dependencies,
 * so no second list is kept by hand.
 *
 * Usage:
 *   node scripts/npm-dist-tags.mjs             report, exit 1 on any refused tag
 *   node scripts/npm-dist-tags.mjs --repair    remove every refused tag
 *                                              (`npm dist-tag rm`), then report
 * The release lane runs `--repair` with the publish token, then the check as
 * its last step, so a tag that could not be removed fails the release run.
 * A tag is removed only while `npm dist-tag ls` still shows it on the version
 * the rule refused, so a tag a publish moved meanwhile is left alone.
 */

import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { releaseSet } from "./mirror-npm-release.mjs";

export const REGISTRY = "https://registry.npmjs.org/";

/**
 * The slim artifacts the release lane publishes from bundle-slim.mjs
 * (backend/services/runner and backend/services/stigmer-server), whose
 * per-platform packages are read from their own optional dependencies.
 * npm-dist-tags.test.mjs holds each name to the script that writes it.
 */
export const SLIM_PACKAGES = ["@stigmer/runner-slim", "@stigmer/server-slim"];

/** `major.minor.patch[-pre]` as its parts, or undefined for anything else. */
function parse(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/.exec(version);
  if (match === null) return undefined;
  return { core: [Number(match[1]), Number(match[2]), Number(match[3])], pre: match[4]?.split(".") ?? [] };
}

/** Semver's order of two versions: negative when `a` is older. Unparseable versions sort first. */
export function compareVersions(a, b) {
  const x = parse(a);
  const y = parse(b);
  if (x === undefined || y === undefined) return x === y ? 0 : x === undefined ? -1 : 1;
  for (let i = 0; i < 3; i++) if (x.core[i] !== y.core[i]) return x.core[i] - y.core[i];
  if (x.pre.length === 0 || y.pre.length === 0) return y.pre.length - x.pre.length;
  for (let i = 0; i < Math.min(x.pre.length, y.pre.length); i++) {
    const [p, q] = [x.pre[i], y.pre[i]];
    if (p === q) continue;
    const [pn, qn] = [/^\d+$/.test(p), /^\d+$/.test(q)];
    if (pn && qn) return Number(p) - Number(q);
    if (pn !== qn) return pn ? -1 : 1;
    return p < q ? -1 : 1;
  }
  return x.pre.length - y.pre.length;
}

/**
 * The tags the rule refuses on one package, each with why, from its
 * `dist-tags` and its versions' deprecations (`deprecated[version]` is the
 * message, or absent). Pure.
 * @param {Record<string, string>} distTags
 * @param {Record<string, string | undefined>} deprecated
 * @returns {{ tag: string, version: string | undefined, why: string, repairable: boolean }[]}
 */
export function refusedTags(distTags, deprecated) {
  const refused = [];
  const latest = distTags.latest;
  if (latest === undefined) refused.push({ tag: "latest", version: undefined, why: "the package has no latest tag", repairable: false });
  const next = distTags.next;
  if (next !== undefined) {
    if (!next.includes("-")) refused.push({ tag: "next", version: next, why: `next is ${next}, not a prerelease`, repairable: true });
    else if (deprecated[next] !== undefined) refused.push({ tag: "next", version: next, why: `next is ${next}, which is deprecated`, repairable: true });
    else if (latest !== undefined && compareVersions(next, latest) <= 0) {
      refused.push({ tag: "next", version: next, why: `next is ${next}, not newer than latest ${latest}`, repairable: true });
    }
  }
  if (distTags.dev !== undefined) {
    refused.push({ tag: "dev", version: distTags.dev, why: `dev is ${distTags.dev}; dev builds are never tagged on npm's registry`, repairable: true });
  }
  return refused;
}

/**
 * One package's npm record, abbreviated (dist-tags, and each version's
 * deprecation and optional dependencies), or undefined when npm has none.
 */
export async function readRecord(name, { registry = REGISTRY, fetchImpl = fetch } = {}) {
  const url = `${registry}${name.replaceAll("/", "%2f")}`;
  const response = await fetchImpl(url, { headers: { accept: "application/vnd.npm.install-v1+json" }, signal: AbortSignal.timeout(30_000) });
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error(`${url} answered HTTP ${response.status}`);
  const body = await response.json();
  const deprecated = {};
  const optional = {};
  for (const [version, manifest] of Object.entries(body.versions ?? {})) {
    if (typeof manifest.deprecated === "string") deprecated[version] = manifest.deprecated;
    optional[version] = Object.keys(manifest.optionalDependencies ?? {});
  }
  return { distTags: body["dist-tags"] ?? {}, deprecated, optional };
}

/** Every package a release publishes, the slim artifacts' platform packages read from their own latest. */
export async function packageSet({ read = readRecord, names = releaseSet() } = {}) {
  const all = new Set(names);
  for (const slim of SLIM_PACKAGES) {
    all.add(slim);
    const record = await read(slim);
    const latest = record?.distTags.latest;
    for (const name of latest === undefined ? [] : (record?.optional[latest] ?? [])) {
      if (name.startsWith(`${slim}-`)) all.add(name);
    }
  }
  return [...all].sort();
}

/** What the rule finds across `names`: a line per refused tag, and the ones it can repair. */
export async function findings(names, { read = readRecord } = {}) {
  const out = [];
  for (const name of names) {
    const record = await read(name);
    if (record === undefined) {
      out.push({ name, tag: "latest", version: undefined, why: "the package is not on the registry", repairable: false });
      continue;
    }
    for (const refused of refusedTags(record.distTags, record.deprecated)) out.push({ name, ...refused });
  }
  return out;
}

/**
 * `npm dist-tag ls`'s answer as a tag map: one `tag: version` per line. Pure.
 * @param {string} text
 * @returns {Record<string, string>}
 */
export function parseDistTagLs(text) {
  const tags = {};
  for (const raw of text.split("\n")) {
    const match = /^\s*([^:\s]+):\s*(\S+)\s*$/.exec(raw);
    if (match !== null) tags[match[1]] = match[2];
  }
  return tags;
}

/**
 * The refused tags still safe to remove: repairable, and still standing on the
 * version the rule refused when read again just now (`liveTagsOf(name)`), so a
 * tag a publish moved since the first read is never removed with it.
 * @param {{ name: string, tag: string, version: string | undefined, repairable: boolean }[]} found
 * @param {(name: string) => Record<string, string>} liveTagsOf
 */
export function removals(found, liveTagsOf) {
  const out = [];
  for (const finding of found) {
    if (!finding.repairable) continue;
    if (liveTagsOf(finding.name)[finding.tag] !== finding.version) continue;
    out.push({ name: finding.name, tag: finding.tag, version: finding.version });
  }
  return out;
}

/** The tags npm holds for `name` now, read with the CLI that removes them. */
function liveTagsOf(name) {
  return parseDistTagLs(execFileSync("npm", ["dist-tag", "ls", name, `--registry=${REGISTRY}`], { encoding: "utf8" }));
}

function line(finding) {
  return `${finding.name}: ${finding.why}`;
}

async function main(argv) {
  const { values } = parseArgs({ args: argv, options: { repair: { type: "boolean", default: false } } });
  const names = await packageSet();
  let found = await findings(names);
  if (values.repair) {
    const remove = removals(found, liveTagsOf);
    for (const finding of found.filter((f) => f.repairable)) {
      if (!remove.some((r) => r.name === finding.name && r.tag === finding.tag)) {
        console.log(`skipping ${finding.name}@${finding.tag}: it moved since it was read`);
      }
    }
    for (const { name, tag, version } of remove) {
      console.log(`removing ${name}@${tag} (on ${version})`);
      execFileSync("npm", ["dist-tag", "rm", name, tag, `--registry=${REGISTRY}`], { stdio: "inherit" });
    }
    // npm serves a tag's removal a little after it answers the removal.
    found = await findings(names);
    for (let tries = 0; tries < 6 && found.some((f) => f.repairable); tries++) {
      await new Promise((resolve) => setTimeout(resolve, 10_000));
      found = await findings(names);
    }
  }
  console.log(`npm-dist-tags: ${names.length} packages read; ${found.length} refused tag(s)`);
  for (const finding of found) console.log(`  ${line(finding)}`);
  return found.length === 0 ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      console.error(`npm-dist-tags: ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 2;
    },
  );
}
