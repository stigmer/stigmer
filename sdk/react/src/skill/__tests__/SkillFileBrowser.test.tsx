import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { zipSync, strToU8 } from "fflate";
import { StigmerError, type Stigmer } from "@stigmer/client";
import { StigmerContext } from "@stigmer/react-core";
import { SkillFileBrowser } from "../SkillFileBrowser";

function wrapperFor(stigmer: Stigmer) {
  return ({ children }: { children: ReactNode }) => (
    <StigmerContext.Provider value={stigmer}>{children}</StigmerContext.Provider>
  );
}

/** Connect's Unimplemented code — what a pre-transfer-lane server answers. */
const CODE_UNIMPLEMENTED = 12;

/**
 * Builds a real ZIP (via fflate, the same library the unpacker uses) and a
 * Stigmer client whose `skill.getArtifact` serves it — so tests exercise the
 * genuine fetch → unzip → browse path instead of stubbing the unpacker.
 * The download-URL mint answers Unimplemented (a pre-transfer-lane server),
 * pinning that the browser degrades to the unary lane it always used.
 */
function makeStigmerServing(files: Record<string, Uint8Array>) {
  const getArtifact = vi.fn().mockResolvedValue({ artifact: zipSync(files) });
  const getArtifactDownloadUrl = vi
    .fn()
    .mockRejectedValue(new StigmerError("unknown", "unimplemented", CODE_UNIMPLEMENTED));
  return { skill: { getArtifact, getArtifactDownloadUrl } } as unknown as Stigmer;
}

function renderBrowser(stigmer: Stigmer) {
  return render(<SkillFileBrowser artifactStorageKey="skills/test/pkg.zip" />, {
    wrapper: wrapperFor(stigmer),
  });
}

const PLACEHOLDER = "Choose a file to read it.";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("SkillFileBrowser", () => {
  it("renders SKILL.md content without any click for a single-file package", async () => {
    // A content lookup memoized against a frozen getter would leave a
    // one-file package stuck on the placeholder forever.
    const stigmer = makeStigmerServing({
      "SKILL.md": strToU8("# Docs Skill\n\nAnswers questions about Stigmer."),
    });
    renderBrowser(stigmer);

    expect(
      await screen.findByRole("heading", { name: "Docs Skill" }),
    ).toBeTruthy();
    expect(screen.queryByText(PLACEHOLDER)).toBeNull();
  });

  it("draws SKILL.md's preview without its front matter", async () => {
    const stigmer = makeStigmerServing({
      "SKILL.md": strToU8("---\nname: docs\ndescription: Answers questions.\n---\n\n# Docs Skill\n\nBody."),
    });
    renderBrowser(stigmer);
    expect(await screen.findByRole("heading", { name: "Docs Skill" })).toBeTruthy();
    expect(screen.queryByText(/description: Answers questions/)).toBeNull();
    expect(screen.getAllByRole("heading").map((heading) => heading.textContent)).toEqual(["Docs Skill"]);
  });

  it("prefers SKILL.md as the default in a multi-file package and switches on click", async () => {
    const stigmer = makeStigmerServing({
      "SKILL.md": strToU8("# Manifest"),
      "scripts/validate.py": strToU8('print("validated")'),
    });
    const { container } = renderBrowser(stigmer);

    expect(await screen.findByRole("heading", { name: "Manifest" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "validate.py" }));
    await waitFor(() => expect(container.querySelector("[data-line='1']")?.textContent).toContain('print("validated")'));
    expect(screen.queryByRole("heading", { name: "Manifest" })).toBeNull();
  });

  it("says what the package holds, and draws each file by its kind with its facts", async () => {
    const stigmer = makeStigmerServing({
      "SKILL.md": strToU8("# Manifest"),
      "references/template.md": strToU8("# Template"),
      "scripts/validate.py": strToU8('print("validated")\n'),
    });
    renderBrowser(stigmer);
    expect(await screen.findByRole("heading", { name: "Manifest" })).toBeTruthy();
    expect(screen.getByText(/^3 files in 2 folders · /)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "validate.py" }));
    expect(await screen.findByText("1 line · Python")).toBeTruthy();
    expect(screen.queryByRole("tablist", { name: "View mode" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "template.md" }));
    expect(await screen.findByRole("heading", { name: "Template" })).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Source" }));
    expect(screen.getByText("# Template")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Template" })).toBeNull();
  });

  it("heads the tree with SKILL.md, before its folders", async () => {
    const stigmer = makeStigmerServing({
      "SKILL.md": strToU8("# Skill"),
      "references/notes.md": strToU8("# Notes"),
      "scripts/run.py": strToU8("print('hi')"),
    });
    renderBrowser(stigmer);

    const items = await screen.findAllByRole("treeitem");
    expect(items[0]!.textContent).toContain("SKILL.md");
  });

  it("goes to a file by a part of its path", async () => {
    const stigmer = makeStigmerServing({
      "references/notes.md": strToU8("# Notes"),
      "SKILL.md": strToU8("# Skill"),
      "scripts/run.py": strToU8("print('hi')"),
    });
    renderBrowser(stigmer);
    await screen.findByRole("heading", { name: "Skill" });

    fireEvent.click(screen.getByRole("button", { name: /^Go to file/ }));
    const input = within(screen.getByRole("dialog", { name: "Go to a file or a heading" })).getByRole("textbox", { name: "Go to file" });
    fireEvent.change(input, { target: { value: "note" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(await screen.findByRole("heading", { name: "Notes" })).toBeTruthy();
  });

  it("counts every folder the tree draws, nested ones included", async () => {
    const stigmer = makeStigmerServing({
      "SKILL.md": strToU8("# Skill"),
      "a/b/c.md": strToU8("# Deep"),
    });
    renderBrowser(stigmer);

    expect(await screen.findByText(/^2 files in 2 folders · /)).toBeTruthy();
  });

  it("opens the tree's first file when there is no root SKILL.md: a root file before the folders", async () => {
    const stigmer = makeStigmerServing({
      "beta.md": strToU8("# Beta"),
      "alpha/inner.md": strToU8("# Inner Alpha"),
    });
    renderBrowser(stigmer);

    expect(await screen.findByRole("heading", { name: "Beta" })).toBeTruthy();
    expect(screen.getAllByRole("treeitem")[0]!.textContent).toContain("beta.md");
  });

  it("shows an empty file as (empty) content, not the placeholder", async () => {
    const stigmer = makeStigmerServing({
      "SKILL.md": strToU8("# Manifest"),
      "notes.txt": new Uint8Array(0),
    });
    renderBrowser(stigmer);

    await screen.findByRole("heading", { name: "Manifest" });
    fireEvent.click(screen.getByRole("button", { name: "notes.txt" }));
    await screen.findByText("0 lines · Text");

    // The viewer switched away from the manifest and, despite the file's
    // empty content, did not regress to the "select a file" placeholder.
    expect(screen.queryByRole("heading", { name: "Manifest" })).toBeNull();
    expect(screen.queryByText(PLACEHOLDER)).toBeNull();
  });

  it("searches every file of the package it already holds", async () => {
    const stigmer = makeStigmerServing({
      "SKILL.md": strToU8("# Manifest\n\nRuns validate."),
      "scripts/validate.py": strToU8('print("validate")'),
    });
    renderBrowser(stigmer);
    await screen.findByRole("heading", { name: "Manifest" });

    fireEvent.click(screen.getByRole("button", { name: "Search all files" }));
    fireEvent.change(await screen.findByRole("textbox", { name: "Search all files" }), { target: { value: "validate" } });
    expect(await screen.findByText("2 matches in 2 files")).toBeTruthy();
  });
});
