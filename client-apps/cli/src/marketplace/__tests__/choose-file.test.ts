// Asking which marketplace file to read: nothing to choose asks nothing, a
// terminal offers the lists that can be read, and every way of getting no
// answer (no terminal, data output, the input ended) refuses toward --file
// rather than picking for the person.

import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import type { MarketplaceFileSummary } from "@stigmer/plugin-package";
import { type ChooseFileStreams, chooseMarketplaceFile } from "../choose-file.js";

const SOURCE = { type: "github", repo: "cursor/plugins", ref: "main" } as const;
const CLAUDE: MarketplaceFileSummary = { path: ".claude-plugin/marketplace.json", dialect: "claude", plugins: 2, problems: [] };
const CURSOR: MarketplaceFileSummary = { path: ".cursor-plugin/marketplace.json", dialect: "cursor", plugins: 345, problems: [] };
const BROKEN: MarketplaceFileSummary = { path: ".agents/plugins/marketplace.json", dialect: "codex", problems: ["it is not JSON"] };

/** A terminal (or not) that answers the question with `reply`, or ends its input when there is none. */
function terminal(isTTY: boolean, reply?: string): { streams: ChooseFileStreams; shown: () => string } {
  const stdin = Object.assign(new PassThrough(), { isTTY });
  const stderr = Object.assign(new PassThrough(), { isTTY });
  let shown = "";
  let answered = false;
  stderr.on("data", (chunk: Buffer) => {
    shown += chunk.toString("utf8");
    if (answered || !shown.includes("Which one?")) return;
    answered = true;
    if (reply === undefined) stdin.end();
    else stdin.write(`${reply}\n`);
  });
  return { streams: { stdin: stdin as unknown as NodeJS.ReadStream, stderr }, shown: () => shown };
}

const REFUSAL =
  /^github\.com\/cursor\/plugins@main has 2 plugin lists, and they offer different plugins[\s\S]*Cursor's list, 345 plugins[\s\S]*stigmer marketplace add cursor\/plugins@main --file <file>$/;

describe("chooseMarketplaceFile", () => {
  it("asks nothing when there is nothing to choose", async () => {
    const { streams, shown } = terminal(true, "1");
    expect(await chooseMarketplaceFile(SOURCE, [], "human", streams)).toBeUndefined();
    expect(shown()).toBe("");
  });

  it("offers each list with its count on a terminal and returns the file picked", async () => {
    const { streams, shown } = terminal(true, "2");
    expect(await chooseMarketplaceFile(SOURCE, [CLAUDE, CURSOR], "human", streams)).toBe(CURSOR.path);
    expect(shown()).toContain("1. Claude Code's list, 2 plugins (.claude-plugin/marketplace.json)");
    expect(shown()).toContain("2. Cursor's list, 345 plugins (.cursor-plugin/marketplace.json)");
  });

  it("says a list cannot be read and never offers it", async () => {
    const { streams, shown } = terminal(true, "2");
    expect(await chooseMarketplaceFile(SOURCE, [BROKEN, CLAUDE, CURSOR], "human", streams)).toBe(CURSOR.path);
    expect(shown()).toContain("(Codex's list, cannot be read (.agents/plugins/marketplace.json))");
    expect(shown()).toContain("[1-2]");
  });

  it.each([
    ["no terminal", false, "human"],
    ["data output on a terminal", true, "json"],
  ])("refuses toward --file without asking: %s", async (_case, isTTY, format) => {
    const { streams, shown } = terminal(isTTY, "1");
    await expect(chooseMarketplaceFile(SOURCE, [CLAUDE, CURSOR], format, streams)).rejects.toThrow(REFUSAL);
    expect(shown()).toBe("");
  });

  it("refuses when the input ends unanswered", async () => {
    const { streams } = terminal(true);
    await expect(chooseMarketplaceFile(SOURCE, [CLAUDE, CURSOR], "human", streams)).rejects.toThrow(REFUSAL);
  });
});
