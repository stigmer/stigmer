/**
 * New agent's page around the form: "Have it as a file?" shows only once
 * the server says this person may create an agent, never while it's asked
 * (the check fails open while pending) and never to someone it refuses; a
 * file that made exactly one agent opens it, and any other file goes back
 * to the list.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ManifestPreviewEntry } from "../../manifest/useApplyManifest.js";
import { NewAgentPage } from "../NewAgentPage";

const gate = vi.hoisted(() => ({ allowed: true, isLoading: false }));
const applied = vi.hoisted(() => ({ entries: [] as unknown[] }));

vi.mock("../useCanCreateAgent.js", () => ({
  useCanCreateAgent: () => gate,
}));
vi.mock("../AgentCreationWizard.js", () => ({
  AgentCreationWizard: () => <p>new agent form</p>,
}));
vi.mock("../../manifest/ApplyManifestDialog.js", () => ({
  ApplyManifestDialog: (props: {
    open: boolean;
    onApplied: (entries: unknown[]) => void;
  }) =>
    props.open ? (
      <button type="button" onClick={() => props.onApplied(applied.entries)}>
        apply the file
      </button>
    ) : null,
}));

afterEach(() => {
  cleanup();
  gate.allowed = true;
  gate.isLoading = false;
  applied.entries = [];
});

function entry(yamlKind: string, slug: string): ManifestPreviewEntry {
  return {
    result: { yamlKind, org: "org-acme", slug, name: slug },
  } as unknown as ManifestPreviewEntry;
}

function renderPage() {
  const onComplete = vi.fn();
  const onCancel = vi.fn();
  render(
    <NewAgentPage org="org-acme" onComplete={onComplete} onCancel={onCancel} />,
  );
  return { onComplete, onCancel };
}

describe("NewAgentPage", () => {
  it("offers the file box once the server says yes", () => {
    renderPage();
    expect(
      screen.getByRole("button", { name: "Have it as a file?" }),
    ).toBeTruthy();
  });

  it("holds the file box back while the server is asked", () => {
    gate.isLoading = true;
    renderPage();
    expect(
      screen.queryByRole("button", { name: "Have it as a file?" }),
    ).toBeNull();
  });

  it("holds the file box back from someone the server refuses", () => {
    gate.allowed = false;
    renderPage();
    expect(
      screen.queryByRole("button", { name: "Have it as a file?" }),
    ).toBeNull();
  });

  it("opens the one agent a file made", () => {
    applied.entries = [entry("Agent", "month-end-reviewer")];
    const { onComplete, onCancel } = renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Have it as a file?" }));
    fireEvent.click(screen.getByRole("button", { name: "apply the file" }));
    expect(onComplete).toHaveBeenCalledWith(
      expect.objectContaining({ slug: "month-end-reviewer" }),
    );
    expect(onCancel).not.toHaveBeenCalled();
  });

  it.each([
    ["one skill", () => [entry("Skill", "ledger-rules")]],
    ["one entry it has no result for", () => [{} as ManifestPreviewEntry]],
  ])("goes back to the list after a file that made %s", (_, made) => {
    applied.entries = made();
    const { onComplete, onCancel } = renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Have it as a file?" }));
    fireEvent.click(screen.getByRole("button", { name: "apply the file" }));
    expect(onCancel).toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
  });

  it("goes back to the list after a file that made anything else", () => {
    applied.entries = [entry("Agent", "a"), entry("Skill", "b")];
    const { onComplete, onCancel } = renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Have it as a file?" }));
    fireEvent.click(screen.getByRole("button", { name: "apply the file" }));
    expect(onCancel).toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
  });
});
