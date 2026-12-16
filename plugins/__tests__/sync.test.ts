/**
 * The sync's decisions and renderings over fixtures, and its tree copy over
 * a temporary directory; no `git`, no network.
 *
 * Pins: an audit's `vendor` verdicts keep the rows we already carry, at the
 * audit's commits, minus the struck and minus a folder whose licence is the
 * repository's rather than its own; a passing entry we do not carry is a
 * candidate, never a row, until `--add` names it, and an `--add` that
 * cannot be honoured is refused with the reason, whatever order the
 * audit listed the sources in; an entry the reader dropped keeps the
 * reader's reason; a name is vendored from one source; strikes carry forward and a `--strike` joins them; each
 * source keeps the marketplace file it names; the tree plan copies
 * every row, deletes a row that is gone, and refuses a row that would land
 * on a folder the sync did not write; a source's commit stays where it was
 * when neither its bytes nor its rows moved; the marketplace order is by
 * name, rendered one entry per line; the notice
 * names every source, commit, folder, path and licence file; the refresh
 * pull request's body lists what was added, updated and removed apart, each
 * removal with its reason, then the candidates, every vendor's and server's
 * word in both cut to a line and inert, then the
 * report's decision sections in the report's order, never the catalogue
 * tables, and stays under GitHub's cap; a copied tree is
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
import { marketplaceOrder, pinsFromAudit, planTree, settleCommits } from "../scripts/sync/plan.js";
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
function audit(entries: readonly { source: typeof CURSOR; name: string; dir: string; licencePath?: string; description?: string; detail?: string; verdict: "vendor" | "exclude" }[]): AuditRun {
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
          read: { ok: true, dialect: "cursor", skills: [], subAgents: [], servers: [], variables: [], hookEvents: [], ignored: [], warnings: [], digest: DIGEST, filesIncluded: 1 },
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

  it("updates the rows we carry at the audit's commits and returns a new passing entry as a candidate, not a row", () => {
    const { pins, skipped, candidates } = pinsFromAudit(run, PREVIOUS);
    expect(pins.sources).toEqual({ "cursor-plugins": { ...CURSOR_PIN, commit: SHA_A }, "codex-plugins": { ...CODEX_PIN, commit: SHA_B } });
    expect(pins.plugins).toEqual([THERMOS]);
    expect(candidates).toEqual([
      { source: "cursor-plugins", name: "gong", description: "Calls and deals." },
      { source: "codex-plugins", name: "superpowers", description: "" },
    ]);
    expect(skipped).toEqual([
      { source: "cursor-plugins", name: "orchestrate", reason: "struck" },
      { source: "cursor-plugins", name: "root-licensed", reason: "its licence is the repository's root file, not the folder's; a copy could not carry the text that permits it" },
      { source: "codex-plugins", name: "thermos", reason: "'thermos' is already vendored from cursor-plugins; strike one of the two" },
    ]);
    expect(pins.struck).toEqual(PREVIOUS.struck);
  });

  it("drops a row the audit no longer passes", () => {
    const carried: VendorPins = { ...PREVIOUS, plugins: [...PREVIOUS.plugins, row("excluded", "cursor-plugins", "excluded"), row("gone", "cursor-plugins", "gone")] };
    expect(pinsFromAudit(run, carried).pins.plugins).toEqual([THERMOS]);
  });

  it("--add makes a passing entry a row, and it is no longer a candidate", () => {
    const { pins, candidates } = pinsFromAudit(run, PREVIOUS, { add: ["cursor-plugins/gong", "codex-plugins/superpowers"] });
    expect(pins.plugins).toEqual([THERMOS, GONG, SUPERPOWERS]);
    expect(candidates).toEqual([]);
  });

  it("an --add that cannot be honoured is refused with why", () => {
    const add = (name: string) => () => pinsFromAudit(run, PREVIOUS, { add: [name] });
    expect(add("cursor-plugins/orchestrate")).toThrow("--add cursor-plugins/orchestrate: struck");
    expect(add("cursor-plugins/excluded")).toThrow("--add cursor-plugins/excluded: the audit excludes it: excluded's server answered nothing");
    expect(add("cursor-plugins/nowhere")).toThrow("--add cursor-plugins/nowhere: the audit read no such entry");
    expect(add("codex-plugins/thermos")).toThrow("--add codex-plugins/thermos: 'thermos' is already vendored from cursor-plugins; strike one of the two");
  });

  it("an --add of a name we carry from another source is refused even when the audit lists that source first, and goes through once ours is struck", () => {
    const carried: VendorPins = { ...PREVIOUS, plugins: [THERMOS, SUPERPOWERS] };
    const both = audit([
      { source: CURSOR, name: "superpowers", dir: "superpowers", licencePath: "superpowers/LICENSE", verdict: "vendor" },
      { source: CODEX, name: "superpowers", dir: "plugins/superpowers", licencePath: "plugins/superpowers/LICENSE", verdict: "vendor" },
    ]);
    const add = ["cursor-plugins/superpowers"];
    expect(() => pinsFromAudit(both, carried, { add })).toThrow("--add cursor-plugins/superpowers: 'superpowers' is already vendored from codex-plugins; strike one of the two");
    const { pins } = pinsFromAudit(both, carried, { add, strikes: [{ source: "codex-plugins", name: "superpowers", reason: "Cursor's copy instead" }] });
    expect(pins.plugins).toEqual([row("superpowers", "cursor-plugins", "superpowers")]);
  });

  it("one new name added from two sources at once is refused", () => {
    const both = audit([
      { source: CURSOR, name: "gong", dir: "gong", licencePath: "gong/LICENSE", verdict: "vendor" },
      { source: CODEX, name: "gong", dir: "plugins/gong", licencePath: "plugins/gong/LICENSE", verdict: "vendor" },
    ]);
    expect(() => pinsFromAudit(both, PREVIOUS, { add: ["cursor-plugins/gong", "codex-plugins/gong"] })).toThrow("--add codex-plugins/gong: 'gong' is already vendored from cursor-plugins; strike one of the two");
  });

  it("an entry the vendor lists and the reader does not offer is refused with the reader's reason", () => {
    const dropped = audit([]);
    const message = "plugin 'moved' in '.cursor-plugin/marketplace.json' has source 'git-subdir', a form Stigmer does not fetch; not offered";
    const run = {
      ...dropped,
      catalogues: dropped.catalogues.map((catalogue) => (catalogue.source.name === "cursor-plugins" ? { ...catalogue, dropped: [{ source: CURSOR, subject: "moved", finding: { kind: "entry-source-unsupported", message } }] } : catalogue)),
    };
    expect(() => pinsFromAudit(run, PREVIOUS, { add: ["cursor-plugins/moved"] })).toThrow(`--add cursor-plugins/moved: the reader does not offer it: ${message}`);
    expect(() => pinsFromAudit(run, PREVIOUS, { add: ["codex-plugins/moved"] })).toThrow("--add codex-plugins/moved: the audit read no such entry");
  });

  it("an entry graded vendor without a successful read is never a row, and says so", () => {
    const unread = { ...run, verdicts: { ...run.verdicts, entries: run.verdicts.entries.map((judged) => ({ ...judged, entry: { ...judged.entry, read: { ok: false as const, kind: "refused" as const, errors: [], warnings: [] } } })) } };
    const { pins, skipped } = pinsFromAudit(unread, PREVIOUS);
    expect(pins.plugins).toEqual([]);
    expect(skipped).toContainEqual({ source: "cursor-plugins", name: "thermos", reason: "the audit graded it vendor without a successful read; the report and the verdict disagree" });
  });

  it("a name we author is not a candidate", () => {
    expect(pinsFromAudit(run, PREVIOUS, { authored: new Set(["gong"]) }).candidates.map((c) => c.name)).toEqual(["superpowers"]);
  });

  it("a --strike joins the carried strikes and removes its row and its candidacy, the later reason winning", () => {
    const { pins, candidates } = pinsFromAudit(run, PREVIOUS, {
      strikes: [
        { source: "cursor-plugins", name: "thermos", reason: "authored instead" },
        { source: "cursor-plugins", name: "gong", reason: "not wanted" },
        { source: "cursor-plugins", name: "orchestrate", reason: "a newer reason" },
      ],
    });
    expect(pins.plugins).toEqual([]);
    expect(candidates.map((c) => `${c.source}/${c.name}`)).toEqual(["codex-plugins/superpowers", "codex-plugins/thermos"]);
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

  it("lists the passing entries nobody added, as text GitHub will not act on, without the struck and the authored", () => {
    expect(body).toContain("## New plugins that pass, not added (1)");
    expect(body).toContain("```text\ncursor-plugins/gong  Fixes #12 for @someone ```\n```");
    expect(body).not.toContain("cursor-plugins/linear");
    expect(body).not.toContain("cursor-plugins/orchestrate");
  });

  it("carries the decision sections in the report's order and leaves the catalogue tables out", () => {
    expect(body.indexOf("## New plugins")).toBeLessThan(body.indexOf("## Summary"));
    expect(body.indexOf("## Summary")).toBeLessThan(body.indexOf("## Rule 5 flags"));
    expect(body.indexOf("## Rule 5 flags")).toBeLessThan(body.indexOf("## Endpoints to author"));
    expect(body).not.toContain("a very long table");
  });

  it("says when nothing moved", () => {
    expect(renderRefreshBody({ report, audit: run, before, after: before, authored: new Set(), runUrl: "" })).toContain("No vendored plugin moved.");
  });

  it("cuts the new-plugins list before the body crosses GitHub's cap, and says how many it left out", () => {
    const many = audit(Array.from({ length: 900 }, (_, i) => ({ source: CURSOR, name: `plugin-${i}`, dir: `plugin-${i}`, licencePath: `plugin-${i}/LICENSE`, description: "x".repeat(400), verdict: "vendor" as const })));
    const long = renderRefreshBody({ report, audit: many, before, after: before, authored: new Set(), runUrl: "" });
    expect(long.length).toBeLessThanOrEqual(65_536);
    expect(long).toContain("## New plugins that pass, not added (900)");
    expect(long).toMatch(/\n\d+ more are in the run's `audit\.md`\./);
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
