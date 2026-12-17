/**
 * The sync's decisions and renderings over fixtures, and its tree copy over
 * a temporary directory; no `git`, no network.
 *
 * Pins: every `vendor` verdict is a row at the audit's commits, the ones
 * new to us included, minus the struck, a folder whose licence is the
 * repository's rather than its own, a read that warns in a way a copy may
 * not, a name Stigmer authors and a path of the catalogue's own; a name is
 * vendored from one source, the one we carry it from until it is struck
 * there (its failing entry reads as a removal, never as a move), whatever
 * order the audit listed the sources in; an entry the reader
 * dropped keeps the reader's reason; strikes carry forward and a `--strike` joins them; each
 * source keeps the marketplace file it names; the tree plan copies
 * every row, deletes a row that is gone, and refuses a row that would land
 * on a folder the sync did not write; a source's commit stays where it was
 * when neither its bytes nor its rows moved; the marketplace order is by
 * name, rendered one entry per line; the notice
 * names every source, commit, folder, path and licence file; the refresh
 * pull request's body lists what was added, updated and removed apart, each
 * removal with its reason cut to a line and inert, then the added plugins
 * that carry hooks or scripts with what they carry, then the
 * report's decision sections in the report's order, never the catalogue
 * tables, and stays under GitHub's cap by cutting the added list; a copied tree is
 * byte-identical, executable bits included, and a re-copy is detected as
 * unchanged.
 */

import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import type { AuditRun } from "../scripts/audit/report.js";
import type { VendorPins, VendorPluginRow } from "../scripts/lib/vendor-pins.js";
import { readMarketplaceHead, renderMarketplace } from "../scripts/sync/marketplace.js";
import { renderNotice } from "../scripts/sync/notice.js";
import { marketplaceOrder, pinsFromAudit, planTree, settleCommits, whyNotVendored } from "../scripts/sync/plan.js";
import { renderRefreshBody } from "../scripts/sync/refresh-body.js";
import { copyTree, listTree, treesDiffer } from "../scripts/sync/tree.js";

const SHA_A = "a".repeat(40);
const SHA_B = "b".repeat(40);
const SHA_C = "c".repeat(40);
const DIGEST = "d".repeat(64);

const CURSOR = { name: "cursor-plugins", repo: "cursor/plugins", marketplace: ".cursor-plugin/marketplace.json" };
const CODEX = { name: "codex-plugins", repo: "openai/plugins", marketplace: ".agents/plugins/marketplace.json" };
const CURSOR_PIN = { repo: CURSOR.repo, marketplace: CURSOR.marketplace };
const CODEX_PIN = { repo: CODEX.repo, marketplace: CODEX.marketplace };

/** An audit run reduced to what `pinsFromAudit` reads: the catalogues' commits and the verdicts' entries. */
function audit(
  entries: readonly { source: typeof CURSOR; name: string; dir: string; licencePath?: string; description?: string; detail?: string; warnings?: readonly string[]; hookEvents?: readonly string[]; verdict: "vendor" | "exclude" }[],
): AuditRun {
  const run = {
    generatedAt: "2026-09-19T00:00:00.000Z",
    catalogues: [
      { source: CURSOR, commit: SHA_A, marketplacePath: ".cursor-plugin/marketplace.json", dialect: "cursor", entries: [], dropped: [], rootLicence: { licence: "none" } },
      { source: CODEX, commit: SHA_B, marketplacePath: ".agents/plugins/marketplace.json", dialect: "codex", entries: [], dropped: [], rootLicence: { licence: "none" } },
    ],
    verdicts: {
      entries: entries.map((e) => ({
        entry: {
          source: e.source,
          commit: e.source === CURSOR ? SHA_A : SHA_B,
          name: e.name,
          dir: e.dir,
          ...(e.description !== undefined && { catalogueDescription: e.description }),
          licence: e.licencePath === undefined ? { licence: "none" } : { licence: "mit", path: e.licencePath },
          read: {
            ok: true,
            dialect: "cursor",
            skills: [],
            subAgents: [],
            servers: [],
            variables: [],
            hookEvents: e.hookEvents ?? [],
            ignored: [],
            warnings: (e.warnings ?? []).map((kind) => ({ kind, message: `${e.name} warns ${kind}` })),
            digest: DIGEST,
            filesIncluded: 1,
          },
        },
        servers: [],
        verdict: e.verdict === "vendor" ? { kind: "vendor" } : { kind: "exclude", failures: [{ rule: "3-servers-reachable", detail: e.detail ?? `${e.name}'s server answered nothing` }] },
        flags: { personalAccount: false, inferredVariables: [], vendorAuthHint: false },
      })),
      authoredCandidates: [],
      preRegisteredVendors: [],
    },
    probes: [],
  };
  return run as unknown as AuditRun;
}

const PREVIOUS: VendorPins = {
  sources: { "cursor-plugins": { ...CURSOR_PIN, commit: SHA_C } },
  plugins: [{ name: "thermos", source: "cursor-plugins", path: "thermos", licence: "LICENSE", digest: DIGEST }],
  struck: [{ source: "cursor-plugins", name: "orchestrate", reason: "carries a .gitignore" }],
};

describe("pinsFromAudit", () => {
  const run = audit([
    { source: CURSOR, name: "thermos", dir: "thermos", licencePath: "thermos/LICENSE", verdict: "vendor" },
    { source: CURSOR, name: "gong", dir: "third_party/gong", licencePath: "third_party/gong/LICENSE.txt", description: "Calls and deals.", verdict: "vendor" },
    { source: CURSOR, name: "orchestrate", dir: "orchestrate", licencePath: "orchestrate/LICENSE", verdict: "vendor" },
    { source: CURSOR, name: "root-licensed", dir: "third_party/root-licensed", licencePath: "LICENSE", verdict: "vendor" },
    { source: CURSOR, name: "excluded", dir: "excluded", licencePath: "excluded/LICENSE", verdict: "exclude" },
    { source: CODEX, name: "superpowers", dir: "plugins/superpowers", licencePath: "plugins/superpowers/LICENSE", verdict: "vendor" },
    { source: CODEX, name: "thermos", dir: "plugins/thermos", licencePath: "plugins/thermos/LICENSE", verdict: "vendor" },
  ]);

  const row = (name: string, source: string, path: string, licence = "LICENSE"): VendorPluginRow => ({ name, source, path, licence, digest: DIGEST });
  const THERMOS = row("thermos", "cursor-plugins", "thermos");
  const GONG = row("gong", "cursor-plugins", "third_party/gong", "LICENSE.txt");
  const SUPERPOWERS = row("superpowers", "codex-plugins", "plugins/superpowers");

  it("updates the rows we carry and adds every new passing entry, at the audit's commits", () => {
    const { pins, skipped } = pinsFromAudit(run, PREVIOUS);
    expect(pins.sources).toEqual({ "cursor-plugins": { ...CURSOR_PIN, commit: SHA_A }, "codex-plugins": { ...CODEX_PIN, commit: SHA_B } });
    expect(pins.plugins).toEqual([THERMOS, GONG, SUPERPOWERS]);
    expect(skipped).toEqual([
      { source: "cursor-plugins", name: "orchestrate", reason: "struck" },
      { source: "cursor-plugins", name: "root-licensed", reason: "its licence is the repository's root file, not the folder's; a copy could not carry the text that permits it" },
      { source: "codex-plugins", name: "thermos", reason: "'thermos' is already vendored from cursor-plugins; strike one of the two" },
    ]);
    expect(pins.struck).toEqual(PREVIOUS.struck);
  });

  it("drops a row the audit no longer passes", () => {
    const carried: VendorPins = { ...PREVIOUS, plugins: [...PREVIOUS.plugins, row("excluded", "cursor-plugins", "excluded"), row("gone", "cursor-plugins", "gone")] };
    expect(pinsFromAudit(run, carried).pins.plugins).toEqual([THERMOS, GONG, SUPERPOWERS]);
  });

  it("keeps a name with the source we carry it from even when the audit lists another first, and moves it once ours is struck", () => {
    const carried: VendorPins = { ...PREVIOUS, plugins: [SUPERPOWERS] };
    const both = audit([
      { source: CURSOR, name: "superpowers", dir: "superpowers", licencePath: "superpowers/LICENSE", verdict: "vendor" },
      { source: CODEX, name: "superpowers", dir: "plugins/superpowers", licencePath: "plugins/superpowers/LICENSE", verdict: "vendor" },
    ]);
    const kept = pinsFromAudit(both, carried);
    expect(kept.pins.plugins).toEqual([SUPERPOWERS]);
    expect(kept.skipped).toEqual([{ source: "cursor-plugins", name: "superpowers", reason: "'superpowers' is already vendored from codex-plugins; strike one of the two" }]);
    const moved = pinsFromAudit(both, carried, { strikes: [{ source: "codex-plugins", name: "superpowers", reason: "Cursor's copy instead" }] });
    expect(moved.pins.plugins).toEqual([row("superpowers", "cursor-plugins", "superpowers")]);
  });

  it("drops a carried name whose source fails rather than move it to another vendor's copy", () => {
    const carried: VendorPins = { ...PREVIOUS, plugins: [SUPERPOWERS] };
    const failing = audit([
      { source: CURSOR, name: "superpowers", dir: "superpowers", licencePath: "superpowers/LICENSE", verdict: "vendor" },
      { source: CODEX, name: "superpowers", dir: "plugins/superpowers", licencePath: "plugins/superpowers/LICENSE", verdict: "exclude" },
    ]);
    const { pins, skipped } = pinsFromAudit(failing, carried);
    expect(pins.plugins).toEqual([]);
    expect(skipped).toEqual([{ source: "cursor-plugins", name: "superpowers", reason: "'superpowers' is already vendored from codex-plugins; strike one of the two" }]);
    expect(whyNotVendored(failing, skipped, "codex-plugins", "superpowers")).toBe("the audit excludes it: superpowers's server answered nothing");
  });

  it("leaves out a read that warns in a way a copy may not, with the reader's words, and keeps one a copy cannot avoid", () => {
    const warned = audit([
      { source: CURSOR, name: "meta-ads", dir: "meta-ads", licencePath: "meta-ads/LICENSE", warnings: ["mcp-server-auth-ignored"], verdict: "vendor" },
      { source: CURSOR, name: "createos", dir: "createos", licencePath: "createos/LICENSE", warnings: ["variable-inferred", "hook-event-not-run"], verdict: "vendor" },
    ]);
    const { pins, skipped } = pinsFromAudit(warned, { ...PREVIOUS, plugins: [] });
    expect(pins.plugins.map((r) => r.name)).toEqual(["createos"]);
    expect(skipped).toEqual([{ source: "cursor-plugins", name: "meta-ads", reason: "its read warns in a way a vendored copy may not: meta-ads warns mcp-server-auth-ignored" }]);
  });

  it("leaves out a name that is a path of the catalogue's own", () => {
    const named = audit([{ source: CURSOR, name: "scripts", dir: "scripts", licencePath: "scripts/LICENSE", verdict: "vendor" }]);
    const { pins, skipped } = pinsFromAudit(named, { ...PREVIOUS, plugins: [] }, { reserved: new Set(["scripts", "vendor.json"]) });
    expect(pins.plugins).toEqual([]);
    expect(skipped).toEqual([{ source: "cursor-plugins", name: "scripts", reason: "'scripts' is a path of the catalogue's own, not a plugin's" }]);
  });

  it("vendors a new name two sources list from the first the audit lists", () => {
    const both = audit([
      { source: CURSOR, name: "gong", dir: "gong", licencePath: "gong/LICENSE", verdict: "vendor" },
      { source: CODEX, name: "gong", dir: "plugins/gong", licencePath: "plugins/gong/LICENSE", verdict: "vendor" },
    ]);
    const { pins, skipped } = pinsFromAudit(both, { ...PREVIOUS, plugins: [] });
    expect(pins.plugins).toEqual([row("gong", "cursor-plugins", "gong")]);
    expect(skipped).toEqual([{ source: "codex-plugins", name: "gong", reason: "'gong' is already vendored from cursor-plugins; strike one of the two" }]);
  });

  it("says why an entry the vendor lists and the reader does not offer is not a row", () => {
    const dropped = audit([]);
    const message = "plugin 'moved' in '.cursor-plugin/marketplace.json' has source 'git-subdir', a form Stigmer does not fetch; not offered";
    const run = {
      ...dropped,
      catalogues: dropped.catalogues.map((catalogue) => (catalogue.source.name === "cursor-plugins" ? { ...catalogue, dropped: [{ source: CURSOR, subject: "moved", finding: { kind: "entry-source-unsupported", message } }] } : catalogue)),
    };
    const { skipped } = pinsFromAudit(run, PREVIOUS);
    expect(whyNotVendored(run, skipped, "cursor-plugins", "moved")).toBe(`the reader does not offer it: ${message}`);
    expect(whyNotVendored(run, skipped, "codex-plugins", "moved")).toBe("the audit read no such entry");
  });

  it("an entry graded vendor without a successful read is never a row, and says so", () => {
    const unread = { ...run, verdicts: { ...run.verdicts, entries: run.verdicts.entries.map((judged) => ({ ...judged, entry: { ...judged.entry, read: { ok: false as const, kind: "refused" as const, errors: [], warnings: [] } } })) } };
    const { pins, skipped } = pinsFromAudit(unread, PREVIOUS);
    expect(pins.plugins).toEqual([]);
    expect(skipped).toContainEqual({ source: "cursor-plugins", name: "thermos", reason: "the audit graded it vendor without a successful read; the report and the verdict disagree" });
  });

  it("leaves out a name we author, and says so", () => {
    const { pins, skipped } = pinsFromAudit(run, PREVIOUS, { authored: new Set(["gong"]) });
    expect(pins.plugins.map((r) => r.name)).toEqual(["thermos", "superpowers"]);
    expect(skipped).toContainEqual({ source: "cursor-plugins", name: "gong", reason: "Stigmer authors a plugin named 'gong'" });
  });

  it("a --strike joins the carried strikes and removes its row, the later reason winning", () => {
    const { pins } = pinsFromAudit(run, PREVIOUS, {
      strikes: [
        { source: "cursor-plugins", name: "thermos", reason: "authored instead" },
        { source: "cursor-plugins", name: "gong", reason: "not wanted" },
        { source: "cursor-plugins", name: "orchestrate", reason: "a newer reason" },
      ],
    });
    expect(pins.plugins.map((r) => `${r.source}/${r.name}`)).toEqual(["codex-plugins/superpowers", "codex-plugins/thermos"]);
    expect(pins.struck).toEqual([
      { source: "cursor-plugins", name: "orchestrate", reason: "a newer reason" },
      { source: "cursor-plugins", name: "thermos", reason: "authored instead" },
      { source: "cursor-plugins", name: "gong", reason: "not wanted" },
    ]);
  });
});

describe("planTree", () => {
  const next: VendorPins = {
    sources: { "cursor-plugins": { ...CURSOR_PIN, commit: SHA_A } },
    plugins: [{ name: "gong", source: "cursor-plugins", path: "third_party/gong", licence: "LICENSE", digest: DIGEST }],
    struck: [],
  };

  it("copies every next row and deletes a previous row that is gone and still on disk", () => {
    expect(planTree(PREVIOUS, next, new Set(["assistant", "thermos"]))).toEqual({ copies: next.plugins, deletions: ["thermos"] });
    expect(planTree(PREVIOUS, next, new Set(["assistant"])).deletions).toEqual([]);
  });

  it("refuses a row that would land on a folder the sync did not write", () => {
    expect(() => planTree(PREVIOUS, next, new Set(["gong"]))).toThrow(
      "'gong' from cursor-plugins would replace a folder the sync did not write (an authored plugin, or a directory added by hand); rename the authored plugin or strike the entry",
    );
  });
});

describe("settleCommits", () => {
  const next: VendorPins = { ...PREVIOUS, sources: { "cursor-plugins": { ...CURSOR_PIN, commit: SHA_A } } };

  it("keeps a source's commit when neither its bytes nor its rows moved, and moves it otherwise", () => {
    expect(settleCommits(PREVIOUS, next, new Set()).sources["cursor-plugins"]?.commit).toBe(SHA_C);
    expect(settleCommits(PREVIOUS, next, new Set(["cursor-plugins"])).sources["cursor-plugins"]?.commit).toBe(SHA_A);
    const withRow: VendorPins = { ...next, plugins: [...next.plugins, { name: "gong", source: "cursor-plugins", path: "third_party/gong", licence: "LICENSE", digest: DIGEST }] };
    expect(settleCommits(PREVIOUS, withRow, new Set()).sources["cursor-plugins"]?.commit).toBe(SHA_A);
    const fresh: VendorPins = { ...next, sources: { ...next.sources, "codex-plugins": { ...CODEX_PIN, commit: SHA_B } } };
    expect(settleCommits(PREVIOUS, fresh, new Set()).sources["codex-plugins"]?.commit).toBe(SHA_B);
  });
});

describe("the marketplace rendering", () => {
  it("orders every name by name", () => {
    expect(marketplaceOrder(new Set(["zoom", "linear", "gong"]))).toEqual(["gong", "linear", "zoom"]);
  });

  it("keeps the head a person wrote and renders one entry per line", () => {
    const head = { name: "stigmer", description: "The catalogue.", owner: { name: "Stigmer", url: "https://stigmer.ai" } };
    const text = renderMarketplace(head, new Set(["linear", "gong"]));
    expect(text).toBe(
      [
        "{",
        '  "name": "stigmer",',
        '  "description": "The catalogue.",',
        '  "owner": {"name":"Stigmer","url":"https://stigmer.ai"},',
        '  "plugins": [',
        '    { "name": "gong", "source": "./gong" },',
        '    { "name": "linear", "source": "./linear" }',
        "  ]",
        "}",
        "",
      ].join("\n"),
    );
    expect(readMarketplaceHead(text, "marketplace.json")).toEqual(head);
  });
});

describe("renderNotice", () => {
  it("names every source with its commit and every folder with its path and licence file", () => {
    const pins: VendorPins = {
      sources: { "cursor-plugins": { ...CURSOR_PIN, commit: SHA_A }, "codex-plugins": { ...CODEX_PIN, commit: SHA_B }, empty: { repo: "x/y", marketplace: "marketplace.json", commit: SHA_C } },
      plugins: [
        { name: "thermos", source: "cursor-plugins", path: "thermos", licence: "LICENSE", digest: DIGEST },
        { name: "gong", source: "cursor-plugins", path: "third_party/gong", licence: "LICENSE.txt", digest: DIGEST },
        { name: "superpowers", source: "codex-plugins", path: "plugins/superpowers", licence: "LICENSE", digest: DIGEST },
      ],
      struck: [],
    };
    const notice = renderNotice(pins);
    expect(notice).toContain("Source:  https://github.com/cursor/plugins\nCommit:  " + SHA_A);
    expect(notice).toContain("  gong/     <- third_party/gong/  (LICENSE.txt)\n  thermos/  <- thermos/  (LICENSE)");
    expect(notice).toContain("Source:  https://github.com/openai/plugins\nCommit:  " + SHA_B);
    expect(notice).toContain("  superpowers/  <- plugins/superpowers/  (LICENSE)");
    expect(notice).not.toContain("x/y");
    expect(notice.endsWith("\n")).toBe(true);
  });
});

describe("renderRefreshBody", () => {
  const report = [
    "# Vendor catalogue audit",
    "",
    "## Summary",
    "",
    "| Catalogue | Vendor |",
    "",
    "## cursor-plugins: `cursor/plugins` at `abc`",
    "",
    "| a very long table |",
    "",
    "## Endpoints to author",
    "",
    "| https://mcp.linear.app/mcp | oauth | `codex-plugins/linear` |",
    "",
    "## Rule 5 flags: excluded on a word, for you to move",
    "",
    "- `cursor-plugins/gmail`",
    "",
  ].join("\n");
  const row = (name: string, digest = DIGEST): VendorPluginRow => ({ name, source: "cursor-plugins", path: name, licence: "LICENSE", digest });
  const run = audit([
    { source: CURSOR, name: "thermos", dir: "thermos", licencePath: "thermos/LICENSE", verdict: "vendor" },
    { source: CURSOR, name: "gong", dir: "gong", licencePath: "gong/LICENSE", description: "Fixes #12 for\n@someone ```", verdict: "vendor" },
    { source: CURSOR, name: "attio", dir: "attio", licencePath: "attio/LICENSE", verdict: "exclude" },
    { source: CURSOR, name: "linear", dir: "linear", licencePath: "linear/LICENSE", verdict: "vendor" },
    { source: CURSOR, name: "orchestrate", dir: "orchestrate", licencePath: "orchestrate/LICENSE", verdict: "vendor" },
  ]);
  const before: VendorPins = { ...PREVIOUS, plugins: [row("thermos"), row("calendly"), row("attio"), row("advisor")] };
  const after: VendorPins = { ...PREVIOUS, plugins: [row("thermos", "e".repeat(64)), row("brex"), row("advisor")] };
  const body = renderRefreshBody({ report, audit: run, before, after, authored: new Set(["linear"]), runUrl: "https://github.com/stigmer/stigmer/actions/runs/1" });

  it("lists added, updated and removed apart, each removal with its reason", () => {
    expect(body).toContain("Run: https://github.com/stigmer/stigmer/actions/runs/1");
    expect(body).toContain(
      [
        "### Removed (2)",
        "",
        "- `attio` (`cursor-plugins`): `the audit excludes it: attio's server answered nothing`",
        "- `calendly` (`cursor-plugins`): `the audit read no such entry`",
        "",
        "### Updated (1)",
        "",
        "- `thermos` (`cursor-plugins`)",
        "",
        "### Added (1)",
        "",
        "- `brex` (`cursor-plugins`)",
      ].join("\n"),
    );
    expect(body).not.toContain("advisor");
  });

  it("shows a removal's reason on one line, inert and cut, whatever a vendor's server answered", () => {
    const removing = (detail: string): string => {
      const judged = audit([{ source: CURSOR, name: "attio", dir: "attio", licencePath: "attio/LICENSE", detail, verdict: "exclude" }]);
      return renderRefreshBody({ report, audit: judged, before, after: { ...before, plugins: before.plugins.filter((r) => r.name !== "attio") }, authored: new Set(), runUrl: "" });
    };
    expect(removing("no\n\nCloses #1 `@stigmer/everyone`\n\n<!-- ")).toContain("\n- `attio` (`cursor-plugins`): `the audit excludes it: no Closes #1 '@stigmer/everyone' <!--`\n");
    const long = removing("x".repeat(70_000));
    expect(long).toMatch(/\n- `attio` \(`cursor-plugins`\): `the audit excludes it: x+…`\n/);
    expect(long.length).toBeLessThan(5_000);
  });

  it("says when a row is gone though the audit passes it, so a hand deletion does not read as the vendor's", () => {
    const { plugins } = before;
    const removed = renderRefreshBody({ report, audit: run, before, after: { ...before, plugins: plugins.filter((r) => r.name !== "thermos") }, authored: new Set(), runUrl: "" });
    expect(removed).toContain("- `thermos` (`cursor-plugins`): `the audit passes it`");
  });

  it("lists each added plugin that carries hooks or scripts, with what it carries, inert", () => {
    const hooked = audit([
      { source: CURSOR, name: "brex", dir: "brex", licencePath: "brex/LICENSE", hookEvents: ["PreToolUse"], verdict: "vendor" },
      { source: CURSOR, name: "zeta", dir: "zeta", licencePath: "zeta/LICENSE", verdict: "vendor" },
      { source: CURSOR, name: "quiet", dir: "quiet", licencePath: "quiet/LICENSE", verdict: "vendor" },
    ]);
    const withCode: VendorPins = { ...before, plugins: [...before.plugins, row("brex"), row("zeta"), row("quiet")] };
    const files = new Map([
      ["brex", [{ path: "README.md", executable: false }]],
      ["zeta", [{ path: "bin/run", executable: true }, { path: "a.py", executable: false }, { path: "b.sh", executable: false }, { path: "c.JS", executable: false }, { path: "`x`.ts", executable: false }]],
      ["quiet", [{ path: "skills/a/SKILL.md", executable: false }, { path: "Makefile.", executable: false }, { path: ".tsx", executable: false }]],
    ]);
    const listed = renderRefreshBody({ report, audit: hooked, before, after: withCode, authored: new Set(), runUrl: "", addedFiles: files });
    expect(listed).toContain(
      [
        "## Added plugins that run code (2)",
        "",
        "Read these before the merge: a hook runs on users' tool calls, a script in their sandboxes.",
        "",
        "- `brex` (`cursor-plugins`): `hooks on PreToolUse`",
        "- `zeta` (`cursor-plugins`): `scripts 'x'.ts, a.py, b.sh and 2 more`",
      ].join("\n"),
    );
    expect(listed.indexOf("### Added")).toBeLessThan(listed.indexOf("## Added plugins that run code"));
    expect(listed.indexOf("## Added plugins that run code")).toBeLessThan(listed.indexOf("## Summary"));
    expect(body).toContain("## Added plugins that run code\n\nNone: no added plugin carries a hook or a script.");
  });

  it("lists at most a hundred added plugins that run code, and says how many more, so the body stays under the cap", () => {
    const names = Array.from({ length: 130 }, (_, i) => `hooked-${String(i).padStart(3, "0")}`);
    const many = audit(names.map((name) => ({ source: CURSOR, name, dir: name, licencePath: `${name}/LICENSE`, hookEvents: ["PreToolUse", "PostToolUse"], verdict: "vendor" as const })));
    const files = new Map(names.map((name) => [name, [{ path: `${"x".repeat(200)}.sh`, executable: true }]]));
    const long = renderRefreshBody({ report, audit: many, before, after: { ...before, plugins: [...before.plugins, ...names.map((name) => row(name))] }, authored: new Set(), runUrl: "", addedFiles: files });
    expect(long).toContain("## Added plugins that run code (130)");
    expect(long).toContain("- `hooked-099` (`cursor-plugins`): `hooks on PreToolUse, PostToolUse; scripts");
    expect(long).not.toContain("- `hooked-100` (`cursor-plugins`): `hooks");
    expect(long).toContain("\n\n30 more are not listed here; read their folders in the diff.\n");
    expect(long.length).toBeLessThanOrEqual(65_536);
  });

  it("has no list of plugins left out for a person to add", () => {
    expect(body).not.toContain("not added");
    expect(body).not.toContain("--add");
  });

  it("carries the decision sections in the report's order and leaves the catalogue tables out", () => {
    expect(body.indexOf("### Added")).toBeLessThan(body.indexOf("## Summary"));
    expect(body.indexOf("## Summary")).toBeLessThan(body.indexOf("## Rule 5 flags"));
    expect(body.indexOf("## Rule 5 flags")).toBeLessThan(body.indexOf("## Endpoints to author"));
    expect(body).not.toContain("a very long table");
  });

  it("says when nothing moved", () => {
    expect(renderRefreshBody({ report, audit: run, before, after: before, authored: new Set(), runUrl: "" })).toContain("No vendored plugin moved.");
  });

  it("cuts the added list before the body crosses GitHub's cap, and says how many it left out", () => {
    const many = Array.from({ length: 3_000 }, (_, i) => row(`plugin-${"x".repeat(20)}-${i}`));
    const long = renderRefreshBody({ report, audit: run, before, after: { ...before, plugins: [...before.plugins, ...many] }, authored: new Set(), runUrl: "" });
    expect(long.length).toBeLessThanOrEqual(65_536);
    expect(long).toContain("### Added (3000)");
    expect(long).toMatch(/\n\n\d+ more are in `plugins\/vendor\.json`'s diff\.\n/);
    expect(long).toContain("## Endpoints to author");
  });
});

describe("the tree copy", () => {
  const scratch: string[] = [];
  afterEach(() => {
    for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
  });
  const temp = (): string => {
    const dir = mkdtempSync(join(tmpdir(), "stigmer-sync-test-"));
    scratch.push(dir);
    return dir;
  };

  it("copies files, bytes and executable bits, replaces what was there, and a re-copy reads as unchanged", () => {
    const source = temp();
    mkdirSync(join(source, "skills", "run"), { recursive: true });
    writeFileSync(join(source, "plugin.json"), '{"name":"x"}');
    writeFileSync(join(source, "skills", "run", "go.sh"), "#!/bin/sh\n");
    chmodSync(join(source, "skills", "run", "go.sh"), 0o755);
    const destination = join(temp(), "x");
    mkdirSync(destination, { recursive: true });
    writeFileSync(join(destination, "stale.txt"), "from an earlier commit");

    copyTree(source, destination);
    expect(listTree(destination).map((file) => [file.path, file.executable])).toEqual([
      ["plugin.json", false],
      ["skills/run/go.sh", true],
    ]);
    expect(readFileSync(join(destination, "skills", "run", "go.sh"), "utf8")).toBe("#!/bin/sh\n");
    expect(statSync(join(destination, "skills", "run", "go.sh")).mode & 0o111).not.toBe(0);
    expect(treesDiffer(source, destination)).toBe(false);

    chmodSync(join(destination, "skills", "run", "go.sh"), 0o644);
    expect(treesDiffer(source, destination)).toBe(true);
    copyTree(source, destination);
    writeFileSync(join(destination, "plugin.json"), '{"name":"y"}');
    expect(treesDiffer(source, destination)).toBe(true);
  });
});
