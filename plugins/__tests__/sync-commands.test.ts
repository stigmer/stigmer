/**
 * The two commands the refresh lane runs after the audit, whole: the sync
 * over a temporary catalogue and a vendor tree on disk in place of the
 * checkout, and the pull request body it leads to. No `git`, no network.
 *
 * Pins: a sync from an audit updates the plugin we carry, copies a new
 * passing one, and changes nothing on a second run; a `--strike` takes one
 * out; a `--strike` without an audit, and the `--add` the sync no longer
 * has, stop the command with a sentence and leave the catalogue as it was; the body command reads the audit's directory and
 * the pins before and after from disk, and says which inputs it is missing.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { digestOfFolder } from "../scripts/lib/catalogue-tree.js";
import { readVendorPins, type VendorPins, writeVendorPins } from "../scripts/lib/vendor-pins.js";

const OLD = "a".repeat(40);
const HEAD = "b".repeat(40);
const CURSOR = { name: "cursor-plugins", repo: "cursor/plugins", marketplace: ".cursor-plugin/marketplace.json" };
const argv = process.argv;

let scratch: string;
let catalogue: string;
let vendor: string;
let auditDir: string;

function write(root: string, path: string, text: string): void {
  const full = join(root, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
}

/** A skill plugin as Cursor lays one out; `version` is what an update moves. */
function plugin(root: string, name: string, version: string): void {
  write(root, `${name}/.cursor-plugin/plugin.json`, JSON.stringify({ name, version, description: `${name}.`, skills: "./skills/" }));
  write(root, `${name}/skills/${name}/SKILL.md`, `---\nname: ${name}\ndescription: ${name}.\n---\n\nDo it.\n`);
  write(root, `${name}/LICENSE`, "MIT License\n");
}

beforeEach(async () => {
  scratch = mkdtempSync(join(tmpdir(), "stigmer-sync-commands-"));
  catalogue = join(scratch, "plugins");
  vendor = join(scratch, "vendor");
  auditDir = join(scratch, "audit");
  plugin(catalogue, "thermos", "1.0.0");
  plugin(vendor, "thermos", "1.1.0");
  plugin(vendor, "gong", "1.0.0");
  const pins: VendorPins = {
    sources: { [CURSOR.name]: { repo: CURSOR.repo, marketplace: CURSOR.marketplace, commit: OLD } },
    plugins: [{ name: "thermos", source: CURSOR.name, path: "thermos", licence: "LICENSE", digest: await digestOfFolder(join(catalogue, "thermos")) }],
    struck: [],
  };
  writeVendorPins(join(catalogue, "vendor.json"), pins);
  writeVendorPins(join(scratch, "before.json"), pins);
  write(catalogue, "marketplace.json", JSON.stringify({ name: "stigmer", description: "The catalogue.", owner: { name: "Stigmer" }, plugins: [] }));
  const entries = await Promise.all(
    ["thermos", "gong"].map(async (name) => ({
      entry: { source: CURSOR, commit: HEAD, name, dir: name, catalogueDescription: `${name}.`, licence: { licence: "mit", path: `${name}/LICENSE` }, read: { ok: true, hookEvents: [], warnings: [], digest: await digestOfFolder(join(vendor, name)) } },
      verdict: { kind: "vendor" },
    })),
  );
  write(auditDir, "audit.json", JSON.stringify({ catalogues: [{ source: CURSOR, commit: HEAD, entries: [], dropped: [] }], verdicts: { entries } }));
  write(auditDir, "audit.md", "# Vendor catalogue audit\n\n## Summary\n\nTwo entries.\n");

  vi.resetModules();
  vi.doMock("../scripts/lib/catalogue-tree.js", async (original) => ({ ...(await original<typeof import("../scripts/lib/catalogue-tree.js")>()), CATALOGUE_ROOT: catalogue }));
  vi.doMock("../scripts/lib/git-tree.js", async (original) => ({ ...(await original<typeof import("../scripts/lib/git-tree.js")>()), checkoutTree: (source: { ref: string }) => ({ source, dir: vendor, commit: source.ref }) }));
});

afterEach(() => {
  process.argv = argv;
  vi.restoreAllMocks();
  vi.doUnmock("../scripts/lib/catalogue-tree.js");
  vi.doUnmock("../scripts/lib/git-tree.js");
  rmSync(scratch, { recursive: true, force: true });
});

/** Run a script of `scripts/sync/` as the command it is: its own path as `argv[1]`, what it printed, and its exit code. */
async function command(script: "main" | "refresh-body", ...args: readonly string[]): Promise<{ readonly out: string; readonly err: string; readonly code: number }> {
  const printed = { out: "", err: "", code: 0 };
  vi.spyOn(process.stdout, "write").mockImplementation((text) => ((printed.out += String(text)), true));
  vi.spyOn(process.stderr, "write").mockImplementation((text) => ((printed.err += String(text)), true));
  vi.spyOn(process, "exit").mockImplementation((code) => ((printed.code = Number(code)), undefined as never));
  const url = new URL(`../scripts/sync/${script}.ts`, import.meta.url);
  process.argv = ["node", fileURLToPath(url), ...args];
  vi.resetModules();
  try {
    await (script === "main" ? import("../scripts/sync/main.js") : import("../scripts/sync/refresh-body.js"));
  } finally {
    vi.mocked(process.stdout.write).mockRestore();
    vi.mocked(process.stderr.write).mockRestore();
    vi.mocked(process.exit).mockRestore();
  }
  return printed;
}

const pinned = (): VendorPins => readVendorPins(join(catalogue, "vendor.json"));
const fromAudit = (): readonly string[] => ["--from-audit", join(auditDir, "audit.json")];

describe("the sync command", () => {
  it("updates the plugin we carry, copies the new one, and a second run changes nothing", async () => {
    const first = await command("main", ...fromAudit());
    expect(first.code, first.err).toBe(0);
    expect(first.err).toContain("  updated thermos/ <- thermos/\n");
    expect(first.err).toContain("  added gong/ <- gong/\n");
    expect(first.err).toContain("synced: 2 folders copied, 0 unchanged, 0 removed; 2 vendored, 0 authored, 0 struck\n");
    expect(readFileSync(join(catalogue, "thermos/.cursor-plugin/plugin.json"), "utf8")).toContain("1.1.0");
    expect(pinned().sources[CURSOR.name]).toEqual({ repo: CURSOR.repo, marketplace: CURSOR.marketplace, commit: HEAD });
    expect(pinned().plugins.map((row) => row.name)).toEqual(["gong", "thermos"]);

    const second = await command("main", ...fromAudit());
    expect(second.err).toContain("synced: 0 folders copied, 2 unchanged, 0 removed");
    expect(second.err).not.toContain("wrote");
  });

  it("never lands a vendor's plugin on the catalogue's own tooling or files, in any case", async () => {
    write(catalogue, "NOTICE", "Notices.\n");
    const audit = JSON.parse(readFileSync(join(auditDir, "audit.json"), "utf8")) as { verdicts: { entries: { entry: { name: string; dir: string; licence: { path: string } } }[] } };
    const [first] = audit.verdicts.entries;
    for (const name of ["scripts", "vendor.json", "notice"]) {
      audit.verdicts.entries.push({ ...first!, entry: { ...first!.entry, name, dir: name, licence: { ...first!.entry.licence, path: `${name}/LICENSE` } } });
    }
    write(auditDir, "audit.json", JSON.stringify(audit));
    const synced = await command("main", ...fromAudit());
    expect(synced.code, synced.err).toBe(0);
    for (const name of ["scripts", "vendor.json", "notice"]) expect(synced.err).toContain(`  left out cursor-plugins/${name}: '${name}' is a path of the catalogue's own, not a plugin's\n`);
    expect(pinned().plugins.map((row) => row.name)).toEqual(["gong", "thermos"]);
    expect(readFileSync(join(catalogue, "NOTICE"), "utf8")).not.toContain("plugins/notice");
  });

  it("--strike takes one out with its reason kept", async () => {
    const struck = await command("main", ...fromAudit(), "--strike", "cursor-plugins/thermos=not wanted");
    expect(struck.code, struck.err).toBe(0);
    expect(struck.err).toContain("  removed thermos/\n");
    expect(pinned().plugins.map((row) => row.name)).toEqual(["gong"]);
    expect(pinned().struck).toEqual([{ source: "cursor-plugins", name: "thermos", reason: "not wanted" }]);
  });

  it.each([
    ["a --strike without an audit", (): readonly string[] => ["--strike", "cursor-plugins/gong=no"], "--strike is applied when the pins are rewritten from an audit"],
    ["--add, which the sync no longer has", (): readonly string[] => [...fromAudit(), "--add", "cursor-plugins/gong"], "Unknown option '--add'"],
  ])("refuses %s, and changes nothing", async (_, args, sentence) => {
    const before = readFileSync(join(catalogue, "vendor.json"), "utf8");
    const refused = await command("main", ...args());
    expect(refused.code).toBe(1);
    expect(refused.err).toContain(`sync: ${sentence}`);
    expect(readFileSync(join(catalogue, "vendor.json"), "utf8")).toBe(before);
  });
});

describe("the refresh-body command", () => {
  it("prints the body from the audit's directory and the pins before and after the sync", async () => {
    await command("main", ...fromAudit());
    const { out } = await command("refresh-body", "--audit", auditDir, "--before", join(scratch, "before.json"), "--run-url", "https://example.test/run/1");
    expect(out).toContain("Run: https://example.test/run/1\n");
    expect(out).toContain("### Updated (1)\n\n- `thermos` (`cursor-plugins`)\n");
    expect(out).toContain("### Added (1)\n\n- `gong` (`cursor-plugins`)\n");
    expect(out).toContain("## Summary\n\nTwo entries.\n");
  });

  it("names the inputs it is missing", async () => {
    await expect(command("refresh-body", "--audit", auditDir)).rejects.toThrow("--audit <dir> and --before <vendor.json> are required");
  });
});
