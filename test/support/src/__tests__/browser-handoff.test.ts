// The browser hand-off (../browser-handoff.ts) run as the CLI runs BROWSER:
// a shell word list, the address appended, each address landing on its own
// line in the order opened, and a path the word list cannot quote refused.
// Domain: test support (shared CLI stand-ins).
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { browserHandoff } from "../browser-handoff.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("browserHandoff", () => {
  it("hands every address the CLI opens to the test, in order", () => {
    const dir = mkdtempSync(join(tmpdir(), "handoff-test-"));
    dirs.push(dir);
    const handoff = browserHandoff(dir);
    expect(handoff.opened()).toEqual([]);
    for (const url of ["https://id.example.test/authorize?client_id=cli&state=a", "https://app.example.test/models"]) {
      execFileSync("sh", ["-c", `${handoff.browser} "$1"`, "sh", url]);
    }
    expect(handoff.opened()).toEqual(["https://id.example.test/authorize?client_id=cli&state=a", "https://app.example.test/models"]);
  });

  it("refuses a path BROWSER's word list cannot quote", () => {
    const dir = mkdtempSync(join(tmpdir(), 'handoff-"test-'));
    dirs.push(dir);
    expect(() => browserHandoff(dir)).toThrow(/double quote/);
  });
});
