// A skill file's place in an address reads back as it was written: the file
// from `?file=`, the lines from `#L12-L20`, a single line, lines out of order
// put in order, and anything else naming the file alone or nothing; and two
// versions compared, from `?compare=2..3`.

import { describe, expect, it } from "vitest";
import { readSkillCompareAddress, readSkillFileAddress, skillCompareParam, skillFileAddressHash } from "../skill-file-address.js";

describe("readSkillFileAddress", () => {
  it("names no file without a file value", () => {
    expect(readSkillFileAddress(null, "#L2")).toBeUndefined();
    expect(readSkillFileAddress("", "")).toBeUndefined();
  });

  it("names the file alone without a lines hash", () => {
    expect(readSkillFileAddress("SKILL.md", "")).toEqual({ path: "SKILL.md" });
    expect(readSkillFileAddress("SKILL.md", "#top")).toEqual({ path: "SKILL.md" });
  });

  it("reads a run of lines, and one line as a run of one", () => {
    expect(readSkillFileAddress("SKILL.md", "#L12-L20")).toEqual({ path: "SKILL.md", lines: { from: 12, to: 20 } });
    expect(readSkillFileAddress("SKILL.md", "#L7")).toEqual({ path: "SKILL.md", lines: { from: 7, to: 7 } });
  });

  it("puts lines written backwards in order, and drops a line 0", () => {
    expect(readSkillFileAddress("a.py", "#L20-L12")).toEqual({ path: "a.py", lines: { from: 12, to: 20 } });
    expect(readSkillFileAddress("a.py", "#L0")).toEqual({ path: "a.py" });
  });
});

describe("skillFileAddressHash", () => {
  it("writes a run, one line, or nothing", () => {
    expect(skillFileAddressHash({ path: "a", lines: { from: 2, to: 3 } })).toBe("#L2-L3");
    expect(skillFileAddressHash({ path: "a", lines: { from: 4, to: 4 } })).toBe("#L4");
    expect(skillFileAddressHash({ path: "a" })).toBe("");
  });
});

describe("the compare address", () => {
  it("reads two versions by number or hash, and writes them back the same", () => {
    expect(readSkillCompareAddress("2..3")).toEqual({ from: "2", to: "3" });
    expect(readSkillCompareAddress("9F2C41D..3")).toEqual({ from: "9f2c41d", to: "3" });
    expect(skillCompareParam({ from: "2", to: "3" })).toBe("2..3");
  });

  it("names no comparison for a value that isn't two versions", () => {
    expect(readSkillCompareAddress(null)).toBeNull();
    expect(readSkillCompareAddress("")).toBeNull();
    expect(readSkillCompareAddress("2")).toBeNull();
    expect(readSkillCompareAddress("2...3")).toBeNull();
    expect(readSkillCompareAddress("v2..v3")).toBeNull();
  });
});
