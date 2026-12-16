/**
 * The two commands the refresh lane runs after the audit, whole: the sync
 * over a temporary catalogue and a vendor tree on disk in place of the
 * checkout, and the pull request body it leads to. No `git`, no network.
 *
 * Pins: a sync from an audit updates the plugin we carry, lists a new
 * passing one without copying it, and changes nothing on a second run;
 * `--add` copies it and a `--strike` takes one out; `--add` and `--strike`
 * without an audit, an `--add` that is not `source/name`, and an `--add`
 * the audit does not pass each stop the command with a sentence and leave
 * the catalogue as it was; the body command reads the audit's directory and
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
      entry: { source: CURSOR, commit: HEAD, name, dir: name, catalogueDescription: `${name}.`, licence: { licence: "mit", path: `${name}/LICENSE` }, read: { ok: true, digest: await digestOfFolder(join(vendor, name)) } },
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
  it("updates the plugin we carry, lists the new one without copying it, and a second run changes nothing", async () => {
    const first = await command("main", ...fromAudit());
    expect(first.code, first.err).toBe(0);
    expect(first.err).toContain("  updated thermos/ <- thermos/\n");
    expect(first.err).toContain("  passes, not added: cursor-plugins/gong\n");
    expect(first.err).toContain("synced: 1 folder copied, 0 unchanged, 0 removed; 1 vendored, 0 authored, 0 struck\n");
    expect(readFileSync(join(catalogue, "thermos/.cursor-plugin/plugin.json"), "utf8")).toContain("1.1.0");
    expect(pinned().sources[CURSOR.name]).toEqual({ repo: CURSOR.repo, marketplace: CURSOR.marketplace, commit: HEAD });
    expect(pinned().plugins.map((row) => row.name)).toEqual(["thermos"]);

    const second = await command("main", ...fromAudit());
    expect(second.err).toContain("synced: 0 folders copied, 1 unchanged, 0 removed");
    expect(second.err).not.toContain("wrote");
  });

  it("--add copies the new plugin, and --strike takes one out with its reason kept", async () => {
    const added = await command("main", ...fromAudit(), "--add", "cursor-plugins/gong", "--strike", "cursor-plugins/thermos=not wanted");
    expect(added.code, added.err).toBe(0);
    expect(added.err).toContain("  added gong/ <- gong/\n");
    expect(added.err).toContain("  removed thermos/\n");
    expect(pinned().plugins.map((row) => row.name)).toEqual(["gong"]);
    expect(pinned().struck).toEqual([{ source: "cursor-plugins", name: "thermos", reason: "not wanted" }]);
  });

  it.each([
    [["--add", "cursor-plugins/gong"], "--add takes an entry an audit passed; pass --from-audit"],
    [["--strike", "cursor-plugins/gong=no"], "--strike is applied when the pins are rewritten from an audit"],
  ])("refuses %j without an audit, and changes nothing", async (args, sentence) => {
    const before = readFileSync(join(catalogue, "vendor.json"), "utf8");
    const refused = await command("main", ...args);
    expect(refused.code).toBe(1);
    expect(refused.err).toContain(`sync: ${sentence}`);
    expect(readFileSync(join(catalogue, "vendor.json"), "utf8")).toBe(before);
  });

  it.each([
    ["gong", "--add expects 'source/name', got 'gong'"],
    ["cursor-plugins/nowhere", "--add cursor-plugins/nowhere: the audit read no such entry"],
  ])("refuses --add %s, and changes nothing", async (value, sentence) => {
    const before = readFileSync(join(catalogue, "vendor.json"), "utf8");
    const refused = await command("main", ...fromAudit(), "--add", value);
    expect(refused.code).toBe(1);
    expect(refused.err).toBe(`sync: ${sentence}\n`);
    expect(readFileSync(join(catalogue, "vendor.json"), "utf8")).toBe(before);
  });
});

describe("the refresh-body command", () => {
  it("prints the body from the audit's directory and the pins before and after the sync", async () => {
    await command("main", ...fromAudit());
    const { out } = await command("refresh-body", "--audit", auditDir, "--before", join(scratch, "before.json"), "--run-url", "https://example.test/run/1");
    expect(out).toContain("Run: https://example.test/run/1\n");
    expect(out).toContain("### Updated (1)\n\n- `thermos` (`cursor-plugins`)\n");
    expect(out).toContain("```text\ncursor-plugins/gong  gong.\n```");
    expect(out).toContain("## Summary\n\nTwo entries.\n");
  });

  it("names the inputs it is missing", async () => {
    await expect(command("refresh-body", "--audit", auditDir)).rejects.toThrow("--audit <dir> and --before <vendor.json> are required");
  });
});
