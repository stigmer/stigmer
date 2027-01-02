/**
 * Pins two versions of a skill compared as a reader meets them: the bar's
 * counts, the tree of changed files marked M, A and D with the unchanged
 * hidden, each file's diff by its kind (one column, side by side remembered,
 * Markdown rendered, a CSV by rows), an unchanged file shown whole, an added
 * script's note, N and P between changed files, only the changed files read,
 * the too-large state with both archives to download, and its failures.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor, within } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { strToU8, zipSync } from "fflate";
import { StigmerError, type Stigmer } from "@stigmer/client";
import { StigmerContext } from "@stigmer/react-core";
import { SkillCompareView, type SkillComparePair, type SkillCompareViewProps } from "../SkillCompareView";
import { DIFF_LAYOUT_STORAGE_KEY } from "../../internal/package-compare/remembered-layout";
import type { SkillUser } from "../skill-users";

const V2: Record<string, string> = {
  "SKILL.md": "# Chart of accounts\n\nTravel is 6400.\nMeals are 6400.\n",
  "references/accounts.csv": "vendor,account\nSkyline Air,6400\nCorner Bistro,6400",
  "references/policy.md": "# Policy\n\nReceipts over 75.\n",
  "scripts/old_lookup.py": "print('6400')\n",
};

const V3: Record<string, string> = {
  "SKILL.md": "# Chart of accounts\n\nTravel is 6410.\nMeals are 6400.\nBills paid ahead are 1400.\n",
  "references/accounts.csv": "vendor,account\nSkyline Air,6410\nCorner Bistro,6400\nHarbor Hotel,6410",
  "references/policy.md": "# Policy\n\nReceipts over 75.\n",
  "scripts/lookup_account.py": "import csv\nprint('6410')\n",
};

const VERSIONS = { h2: V2, h3: V3 } as Record<string, Record<string, string>>;
const CODE_UNIMPLEMENTED = 12;

interface Backend {
  /** Each version's files, in place of the drawn two. */
  readonly versions?: Record<string, Record<string, string>>;
  readonly listFails?: boolean;
  readonly readFails?: string;
  /** A file whose read answers only after the others. */
  readonly slow?: string;
  /** Reported sizes, as a huge version reports them. */
  readonly sizeBytes?: number;
}

function client(backend: Backend = {}) {
  const versions = backend.versions ?? VERSIONS;
  let listFailures = backend.listFails === true ? 1 : 0;
  let readFailures = backend.readFails !== undefined ? 2 : 0;
  const skill = {
    listFiles: vi.fn(async ({ versionHash }: { versionHash: string }) => {
      if (listFailures > 0) {
        listFailures -= 1;
        throw new Error("the file list didn't answer");
      }
      return {
        files: Object.entries(versions[versionHash]!).map(([path, text]) => ({
          path,
          sizeBytes: BigInt(backend.sizeBytes ?? text.length),
          executable: path.startsWith("scripts/"),
          sha256: `${path}:${text}`,
        })),
      };
    }),
    readFile: vi.fn(async ({ versionHash, path }: { versionHash: string; path: string }) => {
      if (path === backend.slow) await new Promise((resolve) => setTimeout(resolve, 50));
      if (path === backend.readFails && readFailures > 0) {
        readFailures -= 1;
        throw new Error("the file didn't answer");
      }
      return { content: strToU8(versions[versionHash]![path] ?? "") };
    }),
    getArtifactDownloadUrl: vi.fn().mockRejectedValue(new StigmerError("unknown", "unimplemented", CODE_UNIMPLEMENTED)),
    getArtifact: vi.fn(async ({ artifactStorageKey }: { artifactStorageKey: string }) => ({
      artifact: zipSync(Object.fromEntries(Object.entries(artifactStorageKey.endsWith("2.zip") ? V2 : V3).map(([path, text]) => [path, strToU8(text)]))),
    })),
  };
  return { stigmer: { skill } as unknown as Stigmer, skill };
}

const USERS: SkillUser[] = [
  { id: "a", org: "o", slug: "ledger", name: "Ledger reviewer", follow: { kind: "newest" }, hasComputer: true },
  { id: "b", org: "o", slug: "close", name: "Month-end close", follow: { kind: "newest" }, hasComputer: false },
];

function wrapperFor(stigmer: Stigmer) {
  return ({ children }: { children: ReactNode }) => <StigmerContext.Provider value={stigmer}>{children}</StigmerContext.Provider>;
}

function Host(props: Partial<SkillCompareViewProps> & { readonly onPair?: (pair: SkillComparePair) => void }) {
  const [pair, setPair] = useState<SkillComparePair>({ from: "h2", to: "h3" });
  return (
    <SkillCompareView
      skillId="skl_1"
      name="chart-of-accounts"
      versions={[
        { hash: "h3", label: "Version 3", message: "Adds bills paid ahead", artifactStorageKey: "skills/coa/3.zip" },
        { hash: "h2", label: "Version 2", artifactStorageKey: "skills/coa/2.zip" },
      ]}
      pair={pair}
      onPairChange={(next) => {
        props.onPair?.(next);
        setPair(next);
      }}
      users={USERS}
      {...props}
    />
  );
}

function renderCompare(backend: Backend = {}, props: Partial<SkillCompareViewProps> & { readonly onPair?: (pair: SkillComparePair) => void } = {}) {
  const { stigmer, skill } = client(backend);
  render(<Host {...props} />, { wrapper: wrapperFor(stigmer) });
  return { skill };
}

const tree = () => screen.getByRole("tree", { name: "Files" });
const row = (name: RegExp) => within(tree()).getByRole("treeitem", { name });
const pick = (name: RegExp) => fireEvent.click(row(name).querySelector("button")!);

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe("SkillCompareView", () => {
  it("counts what changed on the bar, reading only the changed files", async () => {
    const { skill } = renderCompare();
    await screen.findByRole("tree", { name: "Files" });
    const section = screen.getByRole("region", { name: "chart-of-accounts: Version 2 and Version 3 compared" });
    await waitFor(() => expect(within(section).getByText(/4 of 5 files changed/).textContent).toBe("4 of 5 files changed · +6 −3"));
    expect(screen.getByText("Adds bills paid ahead")).toBeTruthy();
    const read = skill.readFile.mock.calls.map(([input]) => `${input.versionHash}:${input.path}`).sort();
    // The unchanged file isn't read, and neither is a side a file doesn't have.
    expect(read).toEqual([
      "h2:SKILL.md",
      "h2:references/accounts.csv",
      "h2:scripts/old_lookup.py",
      "h3:SKILL.md",
      "h3:references/accounts.csv",
      "h3:scripts/lookup_account.py",
    ]);
  });

  it("lists only the changed files, each marked, until All is picked", async () => {
    renderCompare();
    await screen.findByRole("tree", { name: "Files" });
    expect(row(/^SKILL\.md/).textContent).toContain("M, changed");
    expect(row(/^lookup_account\.py/).textContent).toContain("A, added");
    expect(row(/^old_lookup\.py/).textContent).toContain("D, removed");
    expect(within(tree()).queryByRole("treeitem", { name: /^policy\.md/ })).toBeNull();
    expect(screen.getByText("Changed only. 1 unchanged file hidden.")).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: "All 5" }));
    expect(row(/^policy\.md/)).toBeTruthy();
    expect(screen.queryByText(/unchanged file hidden/)).toBeNull();
  });

  it("opens SKILL.md's changes in one column, then side by side (remembered) and rendered", async () => {
    renderCompare();
    const changes = await screen.findByRole("region", { name: "SKILL.md, its changes" });
    await waitFor(() => expect(within(changes).getAllByText("Bills paid ahead are 1400.").length).toBeGreaterThan(0));
    expect(screen.getByText("lines")).toBeTruthy();
    const layouts = screen.getByRole("radiogroup", { name: "How the changes are drawn" });
    expect(within(layouts).getAllByRole("radio").map((one) => one.textContent)).toEqual(["One column", "Side by side", "Rendered"]);

    fireEvent.click(within(layouts).getByRole("radio", { name: "Side by side" }));
    expect(window.localStorage.getItem(DIFF_LAYOUT_STORAGE_KEY)).toBe("split");
    expect(within(changes).getByRole("table")).toBeTruthy();

    fireEvent.click(within(layouts).getByRole("radio", { name: "Rendered" }));
    expect(within(changes).getByRole("heading", { name: "Chart of accounts" })).toBeTruthy();
    // Rendered isn't remembered: the next comparison opens side by side.
    expect(window.localStorage.getItem(DIFF_LAYOUT_STORAGE_KEY)).toBe("split");
  });

  it("opens side by side when it was last chosen", async () => {
    window.localStorage.setItem(DIFF_LAYOUT_STORAGE_KEY, "split");
    renderCompare();
    const changes = await screen.findByRole("region", { name: "SKILL.md, its changes" });
    await waitFor(() => expect(within(changes).getByRole("table")).toBeTruthy());
  });

  it("draws a CSV's changes by rows, with no layouts to pick", async () => {
    renderCompare();
    await screen.findByRole("tree", { name: "Files" });
    pick(/^accounts\.csv/);
    const changes = await screen.findByRole("region", { name: "references/accounts.csv, its changes" });
    await waitFor(() => expect(within(changes).getAllByRole("row", { name: /Added row/ }).length).toBeGreaterThan(0));
    expect(within(changes).getAllByRole("row", { name: /^Added row/ }).some((one) => one.textContent?.includes("Harbor Hotel"))).toBe(true);
    expect(screen.getByText("rows")).toBeTruthy();
    expect(screen.queryByRole("radiogroup", { name: "How the changes are drawn" })).toBeNull();
  });

  it("says an added script runs only with a computer, naming which agents have one", async () => {
    renderCompare();
    await screen.findByRole("tree", { name: "Files" });
    pick(/^lookup_account\.py/);
    expect(await screen.findByText("Runs only for an agent with a computer.")).toBeTruthy();
    expect(screen.getByText(/Ledger reviewer has a computer; Month-end close doesn’t\./)).toBeTruthy();
    expect(await screen.findByText("added · 2 lines · Python")).toBeTruthy();
  });

  it("shows a removed file as it was, with no script note", async () => {
    renderCompare();
    await screen.findByRole("tree", { name: "Files" });
    pick(/^old_lookup\.py/);
    expect(await screen.findByText("removed · 1 line · Python")).toBeTruthy();
    expect(screen.queryByText("Runs only for an agent with a computer.")).toBeNull();
  });

  it("shows an unchanged file whole, read when it is opened", async () => {
    const { skill } = renderCompare();
    await screen.findByRole("tree", { name: "Files" });
    fireEvent.click(screen.getByRole("radio", { name: "All 5" }));
    pick(/^policy\.md/);
    expect(await screen.findByText("No change from Version 2. Shown whole below.")).toBeTruthy();
    expect(skill.readFile).toHaveBeenCalledWith({ skillId: "skl_1", versionHash: "h3", path: "references/policy.md" });
    // Changed only keeps the open file in the list, though it didn't change.
    fireEvent.click(screen.getByRole("radio", { name: "Changed 4" }));
    expect(row(/^policy\.md/)).toBeTruthy();
  });

  it("steps through the changed files with N and P", async () => {
    renderCompare();
    await screen.findByRole("region", { name: "SKILL.md, its changes" });
    const section = screen.getByRole("region", { name: /compared$/ });
    fireEvent.keyDown(section, { key: "n" });
    expect(await screen.findByRole("region", { name: "references/accounts.csv, its changes" })).toBeTruthy();
    fireEvent.keyDown(section, { key: "p" });
    expect(await screen.findByRole("region", { name: "SKILL.md, its changes" })).toBeTruthy();
    fireEvent.keyDown(section, { key: "p" });
    expect(await screen.findByRole("region", { name: "scripts/old_lookup.py, its changes" })).toBeTruthy();
    // A key with a modifier, or typed into a field, is the browser's.
    fireEvent.keyDown(section, { key: "n", metaKey: true });
    expect(screen.getByRole("region", { name: "scripts/old_lookup.py, its changes" })).toBeTruthy();
  });

  it("goes back to the files from a file on a narrow screen", async () => {
    renderCompare();
    await screen.findByRole("region", { name: "SKILL.md, its changes" });
    fireEvent.click(screen.getByRole("button", { name: "Back to the files" }));
    pick(/^accounts\.csv/);
    expect(await screen.findByRole("region", { name: "references/accounts.csv, its changes" })).toBeTruthy();
  });

  it("wraps, copies a link to the file and downloads it", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const createObjectURL = vi.fn(() => "blob:x");
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
    renderCompare({}, { fileHref: (path) => `https://console/skills/coa?compare=2..3&file=${path}` });
    await screen.findByRole("region", { name: "SKILL.md, its changes" });
    const wrap = screen.getByRole("button", { name: "Wrap lines" });
    expect(wrap.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(wrap);
    expect(wrap.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Copy a link to this file's changes" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("https://console/skills/coa?compare=2..3&file=SKILL.md"));
    expect(await screen.findByRole("button", { name: "Link copied" })).toBeTruthy();
    const download = screen.getByRole("button", { name: "Download the file" });
    await waitFor(() => expect((download as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(download);
    expect(createObjectURL).toHaveBeenCalled();
  });

  it("keeps the open file in the host's address when it has one", async () => {
    const onOpenFileChange = vi.fn();
    renderCompare({}, { openFile: "references/accounts.csv", onOpenFileChange });
    expect(await screen.findByRole("region", { name: "references/accounts.csv, its changes" })).toBeTruthy();
    pick(/^SKILL\.md/);
    expect(onOpenFileChange).toHaveBeenCalledWith("SKILL.md");
    // The host hasn't moved its address: the file stays.
    expect(screen.getByRole("region", { name: "references/accounts.csv, its changes" })).toBeTruthy();
  });

  it("compares other versions when a picker changes", async () => {
    const onPair = vi.fn();
    renderCompare({}, { onPair });
    await screen.findByRole("tree", { name: "Files" });
    fireEvent.change(screen.getByRole("combobox", { name: "Compare from" }), { target: { value: "h3" } });
    expect(onPair).toHaveBeenCalledWith({ from: "h3", to: "h3" });
    await waitFor(() => expect(screen.getByText(/0 of 4 files changed/)).toBeTruthy());
    // Nothing changed: every file is listed and the first is shown whole.
    expect(await screen.findByText("No change from Version 3. Shown whole below.")).toBeTruthy();
    // N has no changed file to go to.
    fireEvent.keyDown(screen.getByRole("region", { name: /compared$/ }), { key: "n" });
    expect(screen.getByRole("region", { name: "SKILL.md, its changes" })).toBeTruthy();
  });

  it("says when the changed files are too large to read at once, offering both archives", async () => {
    const createObjectURL = vi.fn(() => "blob:x");
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
    const { skill } = renderCompare({ sizeBytes: 4 * 1024 * 1024 });
    expect(await screen.findByText("These two versions are too large to compare here")).toBeTruthy();
    expect(screen.getByText(/Their changed files come to 24 MB together/)).toBeTruthy();
    expect(screen.getByText(/^4 of 5 files changed$/)).toBeTruthy();
    expect(skill.readFile).not.toHaveBeenCalled();
    // Everything is listed: a file is compared when it is opened.
    expect(row(/^policy\.md/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Version 2 .zip" }));
    await waitFor(() => expect(skill.getArtifact).toHaveBeenCalledWith(expect.objectContaining({ artifactStorageKey: "skills/coa/2.zip" })));
    pick(/^SKILL\.md/);
    const changes = await screen.findByRole("region", { name: "SKILL.md, its changes" });
    await waitFor(() => expect(within(changes).getAllByText("Bills paid ahead are 1400.").length).toBeGreaterThan(0));
    expect(skill.readFile).toHaveBeenCalledTimes(2);
  });

  it("says a file list that failed, and reads it again on Retry", async () => {
    const { skill } = renderCompare({ listFails: true });
    expect(await screen.findByText("Couldn’t compare chart-of-accounts’s versions")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Retry|Try again/ }));
    expect(await screen.findByRole("tree", { name: "Files" })).toBeTruthy();
    expect(skill.listFiles.mock.calls.length).toBeGreaterThanOrEqual(3);
  });

  it("says a file that failed to read, and reads it again on Retry", async () => {
    renderCompare({ readFails: "SKILL.md" });
    expect(await screen.findByText("Couldn’t read SKILL.md")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Retry|Try again/ }));
    const changes = await screen.findByRole("region", { name: "SKILL.md, its changes" });
    await waitFor(() => expect(within(changes).getAllByText("Bills paid ahead are 1400.").length).toBeGreaterThan(0));
  });

  it("opens each file with its folds closed, whatever was opened in the last", async () => {
    const long = (changed: string) => Array.from({ length: 30 }, (_, i) => (i === 25 ? changed : `line ${i + 1}`)).join("\n");
    renderCompare({ versions: { h2: { "a.md": long("old a"), "b.md": long("old b") }, h3: { "a.md": long("new a"), "b.md": long("new b") } } });
    const fold = await screen.findByRole("button", { name: "22 unchanged lines" });
    fireEvent.click(fold);
    expect(screen.queryByRole("button", { name: "22 unchanged lines" })).toBeNull();
    fireEvent.keyDown(screen.getByRole("region", { name: /compared$/ }), { key: "n" });
    await screen.findByRole("region", { name: "b.md, its changes" });
    expect(await screen.findByRole("button", { name: "22 unchanged lines" })).toBeTruthy();
  });

  it("draws a CSV whose header changed as lines, so the header's change shows", async () => {
    renderCompare({ versions: { h2: { "t.csv": "id,name\n1,a" }, h3: { "t.csv": "id,title\n1,a" } } });
    const changes = await screen.findByRole("region", { name: "t.csv, its changes" });
    await waitFor(() => expect(changes.textContent).toContain("id,title"));
    expect(screen.getByText("lines")).toBeTruthy();
    expect(screen.getByRole("radiogroup", { name: "How the changes are drawn" })).toBeTruthy();
  });

  it("reads nothing of the last versions' files once other versions are picked", async () => {
    const { skill } = renderCompare();
    await screen.findByRole("region", { name: "SKILL.md, its changes" });
    fireEvent.change(screen.getByRole("combobox", { name: "Compare from" }), { target: { value: "h3" } });
    await screen.findByText("No change from Version 3. Shown whole below.");
    // old_lookup.py is only Version 2's: nothing asks Version 3 for it.
    expect(skill.readFile).not.toHaveBeenCalledWith({ skillId: "skl_1", versionHash: "h3", path: "scripts/old_lookup.py" });
  });

  it("reads an unchanged file a link opens once, however many other files arrive", async () => {
    const { skill } = renderCompare({ slow: "references/policy.md" }, { openFile: "references/policy.md" });
    expect(await screen.findByText("No change from Version 2. Shown whole below.")).toBeTruthy();
    await waitFor(() => expect(screen.getByText(/4 of 5 files changed/).textContent).toBe("4 of 5 files changed · +6 −3"));
    expect(skill.readFile.mock.calls.filter(([input]) => input.path === "references/policy.md")).toHaveLength(1);
  });
});
