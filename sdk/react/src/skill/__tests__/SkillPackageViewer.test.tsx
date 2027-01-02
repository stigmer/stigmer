/**
 * Pins the skill's package viewer as a reader meets it: SKILL.md open first
 * with its header read as a table, the folders saying what they are for, a
 * script marked and its note naming which agents can run it, a file read one
 * at a time, lines picked with their link, go to file, find, search all files
 * (the archive read once), the keys that open them, and its failures.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor, within, act } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { strToU8, zipSync } from "fflate";
import { StigmerError, type Stigmer } from "@stigmer/client";
import { StigmerContext } from "@stigmer/react-core";
import { SkillPackageViewer, computerWords, type SkillFileAddress, type SkillPackageViewerProps } from "../SkillPackageViewer";
import type { SkillUser } from "../skill-users";

const SKILL_MD = [
  "---",
  "name: chart-of-accounts",
  'description: "How Acme numbers its accounts."',
  "---",
  "",
  "# Chart of accounts",
  "",
  "Look the vendor up in `references/accounts.csv`.",
  "",
  "## Finding an account",
  "",
  "Travel is 6410.",
].join("\n");

const FILES: Record<string, string> = {
  "SKILL.md": SKILL_MD,
  "references/accounts.csv": "vendor,account\nSkyline Air,6410\nCorner Bistro,6420",
  "scripts/lookup_account.py": 'import csv\nprint("6410")',
};

const CODE_UNIMPLEMENTED = 12;

interface Backend {
  readonly files?: Record<string, string>;
  readonly listFails?: boolean;
  readonly readFails?: string;
  readonly archiveFails?: boolean;
}

function client(backend: Backend = {}) {
  const files = backend.files ?? FILES;
  let listFailures = backend.listFails === true ? 1 : 0;
  let readFailures = backend.readFails !== undefined ? 1 : 0;
  let archiveFailures = backend.archiveFails === true ? 1 : 0;
  const skill = {
    listFiles: vi.fn(async () => {
      if (listFailures > 0) {
        listFailures -= 1;
        throw new Error("the file list didn't answer");
      }
      return { files: Object.entries(files).map(([path, text]) => ({ path, sizeBytes: BigInt(text.length), executable: path.startsWith("scripts/") })) };
    }),
    readFile: vi.fn(async ({ path }: { path: string }) => {
      if (path === backend.readFails && readFailures > 0) {
        readFailures -= 1;
        throw new Error("the file didn't answer");
      }
      return { content: strToU8(files[path] ?? "") };
    }),
    getArtifactDownloadUrl: vi.fn().mockRejectedValue(new StigmerError("unknown", "unimplemented", CODE_UNIMPLEMENTED)),
    getArtifact: vi.fn(async () => {
      if (archiveFailures > 0) {
        archiveFailures -= 1;
        throw new Error("the archive didn't answer");
      }
      return { artifact: zipSync(Object.fromEntries(Object.entries(files).map(([path, text]) => [path, strToU8(text)]))) };
    }),
  };
  return { stigmer: { skill } as unknown as Stigmer, skill };
}

const USERS: SkillUser[] = [
  { id: "a", org: "o", slug: "ledger", name: "Ledger reviewer", follow: { kind: "newest" }, hasComputer: true },
  { id: "b", org: "o", slug: "variance", name: "Variance Reporter", follow: { kind: "tag", tag: "stable" }, hasComputer: true },
  { id: "c", org: "o", slug: "close", name: "Month-end close", follow: { kind: "newest" }, hasComputer: false },
];

function renderViewer(props: Partial<SkillPackageViewerProps> = {}, backend: Backend = {}) {
  const { stigmer, skill } = client(backend);
  const wrapper = ({ children }: { children: ReactNode }) => <StigmerContext.Provider value={stigmer}>{children}</StigmerContext.Provider>;
  const view = render(
    <SkillPackageViewer
      skillId="skl_1"
      name="chart-of-accounts"
      versionLabel="Version 3"
      artifactStorageKey="skills/coa.zip"
      users={USERS}
      fileHref={({ path, lines }) => `https://console/skills/coa?file=${path}${lines ? `#L${lines.from}-L${lines.to}` : ""}`}
      {...props}
    />,
    { wrapper },
  );
  return { ...view, skill };
}

let writeText: ReturnType<typeof vi.fn>;
beforeEach(() => {
  writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const treeButton = (name: string | RegExp) => within(screen.getByRole("tree", { name: "Files" })).getByRole("button", { name });

describe("SkillPackageViewer", () => {
  it("opens SKILL.md first, its header read as a table, under a bar that names the package", async () => {
    renderViewer();
    expect(await screen.findByRole("heading", { name: "Chart of accounts" })).toBeTruthy();
    // The bar names it, and so does the header card's name.
    expect(screen.getAllByText("chart-of-accounts")).toHaveLength(2);
    expect(screen.getByText("Version 3")).toBeTruthy();
    expect(screen.getByText(/^3 files in 2 folders · /)).toBeTruthy();
    expect(screen.getByText("How Acme numbers its accounts.")).toBeTruthy();
    expect(screen.getByText("Every agent that names this skill always has this line.")).toBeTruthy();
    expect(screen.getByText("12 lines · Markdown")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Download .zip" })).toBeTruthy();
  });

  it("says what each folder is for, an empty one with none, and marks the script", async () => {
    renderViewer();
    await screen.findByRole("heading", { name: "Chart of accounts" });
    const tree = screen.getByRole("tree", { name: "Files" });
    expect(within(tree).getByText("what it teaches; read when a task matches")).toBeTruthy();
    expect(within(tree).getByText("read when SKILL.md points to them")).toBeTruthy();
    expect(within(tree).getByText("code it runs, only with a computer")).toBeTruthy();
    expect(within(tree).getByText("none: templates or files it hands back")).toBeTruthy();
    expect(within(tree).getByRole("img", { name: "Runs only with a computer" })).toBeTruthy();
    expect(within(tree).getAllByRole("treeitem")[0]!.textContent).toContain("SKILL.md");

    fireEvent.click(treeButton(/^assets\//));
    expect(screen.getByText("assets/ holds nothing in this version")).toBeTruthy();
    expect(screen.getByText(/A skill's assets are files it hands back as they are/)).toBeTruthy();
    expect(screen.getByText("empty folder")).toBeTruthy();
  });

  it("reads a file only when it is opened, and says when a script runs and which agents can run it", async () => {
    const { skill, container } = renderViewer();
    await screen.findByRole("heading", { name: "Chart of accounts" });
    expect(skill.readFile).toHaveBeenCalledTimes(1);

    fireEvent.click(treeButton(/^lookup_account\.py/));
    expect(await screen.findByText("2 lines · Python")).toBeTruthy();
    expect(skill.readFile).toHaveBeenLastCalledWith({ skillId: "skl_1", versionHash: "", path: "scripts/lookup_account.py" });
    expect(screen.getByText("Runs only for an agent with a computer.")).toBeTruthy();
    expect(screen.getByText(/Ledger reviewer and Variance Reporter have a computer; Month-end close doesn’t\./)).toBeTruthy();
    expect(container.querySelector(".hljs-keyword")).toBeTruthy();

    fireEvent.click(treeButton(/^SKILL\.md/));
    await screen.findByRole("heading", { name: "Chart of accounts" });
    expect(skill.readFile).toHaveBeenCalledTimes(2);
  });

  it("switches a file between Preview and Source, a CSV between Table and Source, each with its note", async () => {
    renderViewer();
    await screen.findByRole("heading", { name: "Chart of accounts" });
    fireEvent.click(screen.getByRole("tab", { name: "Source" }));
    expect(screen.queryByRole("heading", { name: "Chart of accounts" })).toBeNull();
    expect(screen.getByText(/is the one line every agent that names this skill always has/)).toBeTruthy();

    fireEvent.click(treeButton(/^accounts\.csv/));
    expect(await screen.findByText("2 rows · CSV")).toBeTruthy();
    expect(screen.getByRole("table")).toBeTruthy();
    expect(screen.getByText("A reference: the agent opens it when SKILL.md points to it.")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Source" }));
    expect(screen.queryByRole("table")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Table" }));
    expect(screen.getByRole("table")).toBeTruthy();
  });

  it("wraps lines, copies the file and its link, and downloads it", async () => {
    const createObjectURL = vi.fn(() => "blob:x");
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
    const { container } = renderViewer();
    await screen.findByRole("heading", { name: "Chart of accounts" });
    fireEvent.click(screen.getByRole("tab", { name: "Source" }));

    fireEvent.click(screen.getByRole("button", { name: "Wrap lines" }));
    expect(screen.getByRole("button", { name: "Wrap lines" }).getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelector(".stg\\:whitespace-pre-wrap")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Copy the file" }));
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith(SKILL_MD));
    // The pressed control says the copy landed, and a status line announces it.
    expect(await screen.findByRole("button", { name: "Copied" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Copied");
    fireEvent.click(screen.getByRole("button", { name: "Copy a link to this file" }));
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith("https://console/skills/coa?file=SKILL.md"));
    expect(await screen.findByRole("button", { name: "Link copied" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy the file" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Link copied");
    fireEvent.click(screen.getByRole("button", { name: "Download the file" }));
    expect(createObjectURL).toHaveBeenCalledTimes(1);
  });

  it("picks a line, then a run with shift, and copies the run's link and its lines; L copies the link too", async () => {
    const onOpenFileChange = vi.fn();
    const { container } = renderViewer({ onOpenFileChange });
    await screen.findByRole("heading", { name: "Chart of accounts" });
    fireEvent.click(screen.getByRole("tab", { name: "Source" }));

    fireEvent.click(screen.getByRole("button", { name: "Line 2" }));
    expect(screen.getByText("Line 2")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Line 3" }), { shiftKey: true });
    expect(onOpenFileChange).toHaveBeenLastCalledWith({ path: "SKILL.md", lines: { from: 2, to: 3 } });
    expect(screen.getByText("Lines 2 to 3")).toBeTruthy();
    expect(container.querySelectorAll(".stg\\:bg-primary-subtle")).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith("https://console/skills/coa?file=SKILL.md#L2-L3"));
    // The picked lines' button and the header's link button both say so.
    expect(await screen.findAllByRole("button", { name: "Link copied" })).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Copy lines" }));
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith(`name: chart-of-accounts\ndescription: "How Acme numbers its accounts."`));
    expect(await screen.findByRole("button", { name: "Copied" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy link" })).toBeTruthy();

    writeText.mockClear();
    fireEvent.keyDown(screen.getByRole("region", { name: "SKILL.md" }), { key: "l" });
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("https://console/skills/coa?file=SKILL.md#L2-L3"));

    fireEvent.click(screen.getByRole("button", { name: "Clear the picked lines" }));
    expect(screen.queryByText("Lines 2 to 3")).toBeNull();
  });

  it("opens where the host's address points, and the first file for a path the version doesn't hold", async () => {
    const { rerender } = renderViewer({ openFile: { path: "SKILL.md", lines: { from: 2, to: 3 } } });
    expect(await screen.findByText("Lines 2 to 3")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Source" }).getAttribute("aria-selected")).toBe("true");

    rerender(
      <SkillPackageViewer skillId="skl_1" name="chart-of-accounts" openFile={{ path: "gone.md" } satisfies SkillFileAddress} />,
    );
    expect(await screen.findByRole("heading", { name: "Chart of accounts" })).toBeTruthy();
  });

  it("goes to a file by its path, then to a heading inside a file already read, by keys or the pointer", async () => {
    renderViewer();
    await screen.findByRole("heading", { name: "Chart of accounts" });
    fireEvent.keyDown(screen.getByRole("region", { name: "SKILL.md" }), { key: "p", metaKey: true });
    const dialog = screen.getByRole("group", { name: "Go to a file or a heading" });
    const input = within(dialog).getByRole("textbox", { name: "Go to file" });

    fireEvent.change(input, { target: { value: "zzz" } });
    expect(within(dialog).getByText("No file or heading holds “zzz”.")).toBeTruthy();

    fireEvent.change(input, { target: { value: "acc" } });
    const options = within(dialog).getAllByRole("button");
    expect(options.map((option) => option.textContent)).toEqual([
      "references/accounts.csvCSV",
      "scripts/lookup_account.pyPython",
      "SKILL.md# Chart of accounts",
      "SKILL.md## Finding an account",
    ]);
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowUp" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    // The fourth: SKILL.md's "Finding an account", opened at its line in Source.
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.queryByRole("group", { name: "Go to a file or a heading" })).toBeNull();
    expect(screen.getByRole("tab", { name: "Source" }).getAttribute("aria-selected")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: /go to file/ }));
    fireEvent.mouseEnter(within(screen.getByRole("group", { name: "Go to a file or a heading" })).getAllByRole("button")[1]!);
    fireEvent.keyDown(within(screen.getByRole("group", { name: "Go to a file or a heading" })).getByRole("textbox"), { key: "Escape" });
    expect(screen.queryByRole("group", { name: "Go to a file or a heading" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /^Go to file/ }));
    fireEvent.click(within(screen.getByRole("group", { name: "Go to a file or a heading" })).getByRole("button", { name: /accounts\.csv/ }));
    expect(await screen.findByText("2 rows · CSV")).toBeTruthy();
  });

  it("finds in the open file, counting and stepping through the matches, by keys or the pointer", async () => {
    renderViewer();
    await screen.findByRole("heading", { name: "Chart of accounts" });
    fireEvent.click(screen.getByRole("button", { name: /find in this file/ }));
    const input = screen.getByRole("textbox", { name: "Find in this file" });
    expect(screen.getByRole("tab", { name: "Source" }).getAttribute("aria-selected")).toBe("true");

    fireEvent.change(input, { target: { value: "account" } });
    expect(screen.getByText("1 of 5")).toBeTruthy();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByText("2 of 5")).toBeTruthy();
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(screen.getByText("1 of 5")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Previous match" }));
    expect(screen.getByText("5 of 5")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Next match" }));
    expect(screen.getByText("1 of 5")).toBeTruthy();
    fireEvent.keyDown(input, { key: "a" });

    fireEvent.change(input, { target: { value: "nothing here" } });
    expect(screen.getByText("No matches")).toBeTruthy();
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: "Close find" }));
    expect(screen.queryByRole("textbox", { name: "Find in this file" })).toBeNull();

    fireEvent.keyDown(screen.getByRole("region", { name: "SKILL.md" }), { key: "f", ctrlKey: true });
    expect(screen.getByRole("textbox", { name: "Find in this file" })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Find in this file" }), { key: "Escape" });
    expect(screen.queryByRole("textbox", { name: "Find in this file" })).toBeNull();
  });

  it("marks every match through the CSS highlight registry where the browser has one", async () => {
    const registry = new Map<string, unknown>();
    vi.stubGlobal("CSS", { highlights: registry });
    vi.stubGlobal(
      "Highlight",
      class {
        readonly ranges: unknown[];
        constructor(...ranges: unknown[]) {
          this.ranges = ranges;
        }
      },
    );
    renderViewer();
    await screen.findByRole("heading", { name: "Chart of accounts" });
    fireEvent.click(screen.getByRole("button", { name: /find in this file/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Find in this file" }), { target: { value: "account" } });
    await waitFor(() => expect((registry.get("stg-find") as { ranges: unknown[] } | undefined)?.ranges.length).toBeGreaterThan(0));
    fireEvent.change(screen.getByRole("textbox", { name: "Find in this file" }), { target: { value: "" } });
    await waitFor(() => expect(registry.has("stg-find")).toBe(false));
    vi.unstubAllGlobals();
  });

  it("searches all files from the archive, read once, with case and whole-word rules, and opens a match at its line", async () => {
    const { skill } = renderViewer();
    await screen.findByRole("heading", { name: "Chart of accounts" });
    fireEvent.click(screen.getByRole("button", { name: "Search all files" }));
    const search = screen.getByRole("search");
    const input = within(search).getByRole("textbox", { name: "Search all files" });
    fireEvent.change(input, { target: { value: "6410" } });
    expect(await within(search).findByText("3 matches in 3 files")).toBeTruthy();

    fireEvent.change(input, { target: { value: "travel" } });
    expect(within(search).getByText("1 match in 1 file")).toBeTruthy();
    fireEvent.click(within(search).getByRole("button", { name: "Match case" }));
    expect(within(search).getByText("No matches")).toBeTruthy();
    fireEvent.click(within(search).getByRole("button", { name: "Match case" }));
    fireEvent.click(within(search).getByRole("button", { name: "Whole word" }));
    expect(within(search).getByText("1 match in 1 file")).toBeTruthy();
    fireEvent.click(within(search).getByRole("button", { name: "Whole word" }));

    fireEvent.change(input, { target: { value: "6420" } });
    fireEvent.click(within(search).getByRole("button", { name: /Corner Bistro/ }));
    expect(await screen.findByText("2 rows · CSV")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Source" }).getAttribute("aria-selected")).toBe("true");

    fireEvent.keyDown(screen.getByRole("region", { name: "references/accounts.csv" }), { key: "f", metaKey: true, shiftKey: true });
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Search all files" }), { key: "Escape" });
    expect(screen.queryByRole("search")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /search all files/ }));
    fireEvent.click(screen.getByRole("button", { name: "Close search" }));
    expect(skill.getArtifact).toHaveBeenCalledTimes(1);
  });

  it("says when every file can't be read to search them, and reads again on Try again", async () => {
    const { skill } = renderViewer({}, { archiveFails: true });
    await screen.findByRole("heading", { name: "Chart of accounts" });
    fireEvent.click(screen.getByRole("button", { name: "Search all files" }));
    expect(screen.getByText("Reading every file…")).toBeTruthy();
    expect(await screen.findByText("Couldn’t read every file to search them")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Try again/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Search all files" }), { target: { value: "6410" } });
    expect(await screen.findByText("3 matches in 3 files")).toBeTruthy();
    expect(skill.getArtifact).toHaveBeenCalledTimes(2);
  });

  it("downloads the version's archive as a zip named for the skill", async () => {
    const createObjectURL = vi.fn(() => "blob:zip");
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
    renderViewer();
    await screen.findByRole("heading", { name: "Chart of accounts" });
    fireEvent.click(screen.getByRole("button", { name: "Download .zip" }));
    await waitFor(() => expect(createObjectURL).toHaveBeenCalledTimes(1));
  });

  it("offers the other versions under Compare with…, and no archive acts without an archive", async () => {
    const onCompareWith = vi.fn();
    renderViewer({ artifactStorageKey: null, compareChoices: [{ id: "h2", label: "Version 2" }], onCompareWith });
    await screen.findByRole("heading", { name: "Chart of accounts" });
    expect(screen.queryByRole("button", { name: "Download .zip" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Search all files" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Compare with…" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Version 2" }));
    expect(onCompareWith).toHaveBeenCalledWith({ id: "h2", label: "Version 2" });
  });

  it("says the package is being read, then that it couldn't be, with Try again", async () => {
    const { skill } = renderViewer({}, { listFails: true });
    expect(screen.getByText("Reading the package…")).toBeTruthy();
    expect(await screen.findByText("Couldn’t read chart-of-accounts’s package")).toBeTruthy();
    expect(screen.getByText("The skill itself is fine: agents still read it.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Try again/ }));
    expect(await screen.findByRole("heading", { name: "Chart of accounts" })).toBeTruthy();
    expect(skill.listFiles).toHaveBeenCalledTimes(2);
  });

  it("says when one file can't be read, and reads it again on Try again", async () => {
    renderViewer({}, { readFails: "SKILL.md" });
    expect(await screen.findByText("Couldn’t read SKILL.md")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Try again/ }));
    expect(await screen.findByRole("heading", { name: "Chart of accounts" })).toBeTruthy();
  });

  it("shows the list and goes back to it on a phone", async () => {
    renderViewer();
    await screen.findByRole("heading", { name: "Chart of accounts" });
    const tree = screen.getByRole("tree", { name: "Files" }).parentElement!;
    expect(tree.className).toContain("stg:hidden");
    fireEvent.click(screen.getByRole("button", { name: "Back to the files" }));
    expect(tree.className).not.toContain("stg:hidden");
    fireEvent.click(treeButton(/^SKILL\.md/));
    expect(tree.className).toContain("stg:hidden");
  });

  it("reads nothing for a skill without an id", () => {
    const { skill } = renderViewer({ skillId: "" });
    expect(skill.listFiles).not.toHaveBeenCalled();
  });

  it("draws SKILL.md whole when it has no front matter", async () => {
    renderViewer({}, { files: { "SKILL.md": "# Bare" } });
    expect(await screen.findByRole("heading", { name: "Bare" })).toBeTruthy();
    expect(screen.queryByText("Every agent that names this skill always has this line.")).toBeNull();
  });

  it("ignores keys that open nothing here", async () => {
    renderViewer({ artifactStorageKey: null });
    await screen.findByRole("heading", { name: "Chart of accounts" });
    const region = screen.getByRole("region", { name: "SKILL.md" });
    fireEvent.keyDown(region, { key: "f", metaKey: true, shiftKey: true });
    fireEvent.keyDown(region, { key: "l" });
    fireEvent.keyDown(region, { key: "Escape" });
    expect(screen.queryByRole("search")).toBeNull();
    act(() => undefined);
  });
});

describe("SkillPackageViewer — the rarer packages and keys", () => {
  it("opens the first file inside a folder when the package has no SKILL.md, and a root file other than SKILL.md carries no note", async () => {
    renderViewer({}, { files: { "references/guide.md": "# Guide\n\nRead this.", "scripts/run.py": "print(1)" } });
    expect(await screen.findByRole("heading", { name: "Guide" })).toBeTruthy();
    cleanup();

    renderViewer({}, { files: { "SKILL.md": SKILL_MD, "NOTES.txt": "a note" } });
    await screen.findByRole("heading", { name: "Chart of accounts" });
    fireEvent.click(treeButton(/^NOTES\.txt/));
    expect(await screen.findByText("a note")).toBeTruthy();
    expect(screen.queryByText(/the agent opens it when SKILL\.md points to it/)).toBeNull();
    expect(screen.queryByText(/Runs only for an agent with a computer/)).toBeNull();
  });

  it("opens the first folder of a package that holds no file, saying it is empty", async () => {
    renderViewer({}, { files: {} });
    expect(await screen.findByText(/references\/ holds nothing in this version/)).toBeTruthy();
  });

  it("opens no search without an archive, and no find while the file is still being read", async () => {
    const { skill } = renderViewer({ artifactStorageKey: "" });
    await screen.findByRole("heading", { name: "Chart of accounts" });
    const body = screen.getByRole("region", { name: "SKILL.md" });
    fireEvent.keyDown(body, { key: "f", metaKey: true, shiftKey: true });
    expect(screen.queryByRole("search")).toBeNull();

    skill.readFile.mockImplementationOnce(() => new Promise(() => {}));
    fireEvent.click(treeButton(/^accounts\.csv/));
    fireEvent.keyDown(screen.getByRole("region", { name: "references/accounts.csv" }), { key: "f", metaKey: true });
    expect(screen.queryByRole("textbox", { name: "Find in this file" })).toBeNull();
  });

  it("looks for headings only in the Markdown files already read", async () => {
    renderViewer();
    await screen.findByRole("heading", { name: "Chart of accounts" });
    fireEvent.click(treeButton(/^accounts\.csv/));
    expect(await screen.findByText("2 rows · CSV")).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("region", { name: "references/accounts.csv" }), { key: "p", metaKey: true });
    const dialog = screen.getByRole("group", { name: "Go to a file or a heading" });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Go to file" }), { target: { value: "vendor" } });
    expect(within(dialog).getByText("No file or heading holds “vendor”.")).toBeTruthy();
  });
});

describe("computerWords", () => {
  const user = (name: string, hasComputer: boolean): SkillUser => ({ id: name, org: "o", slug: name, name, follow: { kind: "newest" }, hasComputer });

  it("names which agents that use the skill can run its scripts", () => {
    expect(computerWords([])).toBe("");
    expect(computerWords([user("A", true)])).toBe("A, the one agent that uses it, has one.");
    expect(computerWords([user("A", true), user("B", true)])).toBe("Every agent that uses it has one.");
    expect(computerWords([user("A", false)])).toBe("A, the one agent that uses it, doesn’t.");
    expect(computerWords([user("A", false), user("B", false)])).toBe("None of the agents that use it has one.");
    expect(computerWords([user("A", true), user("B", false), user("C", false)])).toBe("A has a computer; B and C don’t.");
  });
});

describe("the address's lines and the find marks", () => {
  const LONG = Array.from({ length: 30 }, (_, i) => `line_${i + 1} = ${i + 1}`).join("\n");
  const LONG_FILES = { ...FILES, "scripts/long.py": LONG };

  // jsdom draws no layout and has no scrollIntoView: a spy stands in, and its
  // calls' `this` says which row was scrolled to.
  function stubScroll() {
    const scrollIntoView = vi.fn();
    Object.defineProperty(Element.prototype, "scrollIntoView", { value: scrollIntoView, configurable: true });
    return scrollIntoView;
  }
  const scrolledTo = (spy: ReturnType<typeof vi.fn>) => spy.mock.contexts.map((row) => (row as Element).getAttribute("data-line"));
  const rowMarked = (line: number) => document.querySelector(`[data-line="${line}"]`)?.className.includes("stg:bg-primary-subtle") === true;

  afterEach(() => {
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    vi.unstubAllGlobals();
  });

  it("scrolls a link to lines into view", async () => {
    const scroll = stubScroll();
    renderViewer({ openFile: { path: "scripts/long.py", lines: { from: 20, to: 22 } } }, { files: LONG_FILES });
    await screen.findByRole("button", { name: "Line 20" });
    await waitFor(() => expect(scrolledTo(scroll)).toContain("20"));
  });

  it("leaves a run picked by hand where it is", async () => {
    const scroll = stubScroll();
    renderViewer({}, { files: LONG_FILES });
    await screen.findByRole("heading", { name: "Chart of accounts" });
    fireEvent.click(treeButton(/long\.py/));
    fireEvent.click(await screen.findByRole("button", { name: "Line 5" }));
    expect(rowMarked(5)).toBe(true);
    expect(scroll).not.toHaveBeenCalled();
  });

  it("scrolls to lines the host moves to, and never marks a line found in one file inside another", async () => {
    const scroll = stubScroll();
    const { stigmer } = client({ files: LONG_FILES });
    function Host() {
      const [open, setOpen] = useState<SkillFileAddress | undefined>(undefined);
      return (
        <StigmerContext.Provider value={stigmer}>
          <button type="button" onClick={() => setOpen({ path: "scripts/long.py" })}>
            to long.py
          </button>
          <button type="button" onClick={() => setOpen({ path: "scripts/long.py", lines: { from: 25, to: 25 } })}>
            to line 25
          </button>
          <SkillPackageViewer
            skillId="skl_1"
            name="chart-of-accounts"
            versionLabel="Version 3"
            artifactStorageKey="skills/coa.zip"
            users={USERS}
            openFile={open}
            onOpenFileChange={setOpen}
          />
        </StigmerContext.Provider>
      );
    }
    render(<Host />);
    await screen.findByRole("heading", { name: "Chart of accounts" });
    fireEvent.click(screen.getByRole("button", { name: /find in this file/ }));
    const input = screen.getByRole("textbox", { name: "Find in this file" });
    fireEvent.change(input, { target: { value: "6410" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(rowMarked(12)).toBe(true));

    fireEvent.click(screen.getByRole("button", { name: "to long.py" }));
    await screen.findByRole("region", { name: "scripts/long.py" });
    await screen.findByRole("button", { name: "Line 12" });
    expect(rowMarked(12)).toBe(false);

    scroll.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "to line 25" }));
    await waitFor(() => expect(scrolledTo(scroll)).toContain("25"));
  });

  it("opens the first file for an address naming a folder that holds files", async () => {
    renderViewer({ openFile: { path: "references/" } });
    expect(await screen.findByRole("heading", { name: "Chart of accounts" })).toBeTruthy();
    expect(screen.queryByText(/holds nothing in this version/)).toBeNull();
  });

  it("marks matches in the file's text, never in its line numbers", async () => {
    const registry = new Map<string, unknown>();
    vi.stubGlobal("CSS", { highlights: registry });
    vi.stubGlobal(
      "Highlight",
      class {
        readonly ranges: Range[];
        constructor(...ranges: Range[]) {
          this.ranges = ranges;
        }
      },
    );
    renderViewer({ openFile: { path: "scripts/long.py" } }, { files: LONG_FILES });
    await screen.findByRole("button", { name: "Line 1" });
    fireEvent.click(screen.getByRole("button", { name: /find in this file/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Find in this file" }), { target: { value: "2" } });
    const ranges = () => (registry.get("stg-find") as { ranges: Range[] } | undefined)?.ranges ?? [];
    await waitFor(() => expect(ranges().length).toBeGreaterThan(0));
    expect(ranges().every((range) => range.startContainer.parentElement?.closest("[data-gutter]") === null)).toBe(true);
    expect(ranges()).toHaveLength((LONG.match(/2/g) ?? []).length);
  });
});
