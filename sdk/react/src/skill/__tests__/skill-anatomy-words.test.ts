/**
 * Pins the skill page's small sentences: a package's file count names its
 * folders only when it has some, and a version's source names its
 * repository whether the remote is https or ssh.
 */
import { describe, it, expect } from "vitest";
import { filesWords, repositoryName } from "../SkillAnatomy.js";

describe("filesWords", () => {
  it("counts files alone when nothing sits in a folder, else files and folders", () => {
    expect(filesWords(1, 0)).toBe("1 file");
    expect(filesWords(4, 2)).toBe("4 in 2 folders");
  });
});

describe("repositoryName", () => {
  it("names the repository from an https, an scp-style ssh or an ssh URL", () => {
    expect(repositoryName("https://github.com/acme/finance-skills.git")).toBe("github.com/acme/finance-skills");
    expect(repositoryName("git@github.com:acme/finance-skills.git")).toBe("github.com/acme/finance-skills");
    expect(repositoryName("ssh://git@gitlab.example/acme/skills")).toBe("gitlab.example/acme/skills");
  });
});
