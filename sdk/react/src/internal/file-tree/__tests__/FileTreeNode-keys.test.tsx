/**
 * The tree's rows move by the keyboard and carry their notes: the arrow keys,
 * Home and End walk the visible rows of the nearest tree; Right opens a folder
 * and then steps into it; Left closes it; a tree that follows focus opens each
 * file it lands on. A noted row shows its note under its name (a folder's with
 * its slash), and an empty folder with a note can be picked.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FileTreeNode, type TreeRowNote } from "../FileTreeNode";
import type { TreeNode } from "../tree-node";

afterEach(cleanup);

const NODES: TreeNode[] = [
  { name: "SKILL.md", path: "SKILL.md" },
  { name: "references", path: "references/", children: [{ name: "accounts.csv", path: "references/accounts.csv" }] },
  { name: "assets", path: "assets/", children: [] },
];

function Tree({ onSelect = vi.fn(), followFocus = false, noteFor }: { onSelect?: (path: string) => void; followFocus?: boolean; noteFor?: (node: TreeNode) => TreeRowNote | undefined }) {
  return (
    <ul role="tree" aria-label="Files">
      {NODES.map((node) => (
        <FileTreeNode key={node.path} node={node} selectedPath="" onSelect={onSelect} depth={0} followFocus={followFocus} noteFor={noteFor} />
      ))}
    </ul>
  );
}

const row = (name: RegExp) => screen.getByRole("button", { name });

describe("FileTreeNode — the keyboard", () => {
  it("walks the visible rows with the arrows, Home and End, and stops at either end", () => {
    render(<Tree />);
    row(/^SKILL\.md/).focus();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(row(/^references/));
    fireEvent.keyDown(document.activeElement!, { key: "End" });
    expect(document.activeElement).toBe(row(/^assets/));
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(row(/^assets/));
    fireEvent.keyDown(document.activeElement!, { key: "Home" });
    expect(document.activeElement).toBe(row(/^SKILL\.md/));
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    expect(document.activeElement).toBe(row(/^SKILL\.md/));
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    expect(document.activeElement).toBe(row(/^SKILL\.md/));
  });

  it("closes a folder with Left, opens it with Right, then steps into it; Right on a file does nothing", () => {
    render(<Tree />);
    const folder = row(/^references/);
    folder.focus();
    expect(screen.getByText("accounts.csv")).toBeTruthy();
    fireEvent.keyDown(folder, { key: "ArrowLeft" });
    expect(screen.queryByText("accounts.csv")).toBeNull();
    fireEvent.keyDown(folder, { key: "ArrowLeft" });
    expect(screen.queryByText("accounts.csv")).toBeNull();
    fireEvent.keyDown(folder, { key: "ArrowRight" });
    expect(screen.getByText("accounts.csv")).toBeTruthy();
    expect(document.activeElement).toBe(folder);
    fireEvent.keyDown(folder, { key: "ArrowRight" });
    expect(document.activeElement).toBe(row(/^accounts\.csv/));
    fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });
    expect(document.activeElement).toBe(row(/^accounts\.csv/));
  });

  it("leaves other keys to the page", () => {
    render(<Tree />);
    const first = row(/^SKILL\.md/);
    first.focus();
    const event = new KeyboardEvent("keydown", { key: "a", bubbles: true, cancelable: true });
    first.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(first);
  });

  it("opens each file it lands on when the tree follows focus, never a folder", () => {
    const onSelect = vi.fn();
    render(<Tree onSelect={onSelect} followFocus />);
    row(/^SKILL\.md/).focus();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(onSelect).toHaveBeenLastCalledWith("references/accounts.csv");
  });

  it("moves nowhere outside a tree", () => {
    render(
      <ul>
        <FileTreeNode node={NODES[0]!} selectedPath="" onSelect={vi.fn()} depth={0} />
      </ul>,
    );
    const only = row(/^SKILL\.md/);
    only.focus();
    fireEvent.keyDown(only, { key: "ArrowDown" });
    expect(document.activeElement).toBe(only);
  });
});

describe("FileTreeNode — notes", () => {
  it("shows a row's note under its name, a folder's name with its slash, and lets an empty noted folder be picked", () => {
    const onSelect = vi.fn();
    const noteFor = (node: TreeNode): TreeRowNote | undefined =>
      node.path === "assets/" ? { text: "none: files it hands back" } : node.path === "SKILL.md" ? { text: "what it teaches", mark: <span>mark</span> } : undefined;
    render(<Tree onSelect={onSelect} noteFor={noteFor} />);
    expect(screen.getByText("what it teaches")).toBeTruthy();
    expect(screen.getByText("mark")).toBeTruthy();
    expect(screen.getByText("assets/")).toBeTruthy();
    expect(screen.getByText("references")).toBeTruthy();
    fireEvent.click(row(/^assets/));
    expect(onSelect).toHaveBeenLastCalledWith("assets/");
  });
});
