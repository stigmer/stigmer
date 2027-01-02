import { describe, it, expect } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { zipSync, strToU8 } from "fflate";
import { useSkillUpload } from "../useSkillUpload";

const SKILL_MD = "---\nname: my-skill\ndescription: A test skill\n---\n# My Skill\n";

/** Build a real ZIP (fflate, the same library the hook unpacks with) as a File. */
function zipFile(files: Record<string, Uint8Array>): File {
  return new File([zipSync(files)], "skill.zip", { type: "application/zip" });
}

async function process(files: Record<string, Uint8Array>) {
  const { result } = renderHook(() => useSkillUpload());
  await act(() => result.current.processFile(zipFile(files)));
  return result;
}

describe("useSkillUpload", () => {
  it("accepts a root SKILL.md and produces a preview", async () => {
    const result = await process({
      "SKILL.md": strToU8(SKILL_MD),
      "references/schema.md": strToU8("# Schema"),
    });

    expect(result.current.validationError).toBeNull();
    expect(result.current.preview?.name).toBe("my-skill");
    expect(result.current.preview?.description).toBe("A test skill");
    expect(result.current.artifact).not.toBeNull();
  });

  // The layout contract is root-only on both editions (#452). The
  // preview exists to catch the "zipped the folder instead of its contents"
  // mistake BEFORE upload — accepting nested here and failing at push is the
  // exact confusion issue #684 pins.
  it("rejects a nested-only SKILL.md with the zip-the-contents hint", async () => {
    const result = await process({
      "my-skill/SKILL.md": strToU8(SKILL_MD),
      "my-skill/references/schema.md": strToU8("# Schema"),
    });

    expect(result.current.preview).toBeNull();
    expect(result.current.artifact).toBeNull();
    expect(result.current.problem).toEqual({ kind: "nested", folder: "my-skill" });
    expect(result.current.validationError).toBe("SKILL.md is one folder down, in my-skill/. Zip the folder's contents, not the folder itself.");
  });

  it("detects a deeply nested SKILL.md for the hint (any depth, server parity)", async () => {
    const result = await process({
      "wrapper/my-skill/SKILL.md": strToU8(SKILL_MD),
    });

    expect(result.current.preview).toBeNull();
    expect(result.current.problem).toEqual({ kind: "nested", folder: "wrapper/my-skill" });
  });

  it("rejects an archive with no SKILL.md anywhere with the plain root-level message", async () => {
    const result = await process({
      "README.md": strToU8("# Not a skill"),
    });

    expect(result.current.preview).toBeNull();
    expect(result.current.problem).toEqual({ kind: "no-skill-md" });
    expect(result.current.validationError).toBe(
      "There's no SKILL.md at the top of this .zip. A skill package starts with its SKILL.md; put it at the top of the folder you zip.",
    );
  });

  it("keeps the chosen file's name and each file's bytes, folders left out", async () => {
    const result = await process({ "SKILL.md": strToU8(SKILL_MD), "references/": new Uint8Array(), "references/schema.md": strToU8("# Schema") });
    expect(result.current.preview?.fileName).toBe("skill.zip");
    expect([...(result.current.preview?.contents.keys() ?? [])]).toEqual(["SKILL.md", "references/schema.md"]);
  });

  it("says a file it couldn't unzip in the library's words, and clears on reset", async () => {
    const { result } = renderHook(() => useSkillUpload());
    const broken = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]);
    await act(() => result.current.processFile(new File([broken], "broken.zip")));
    expect(result.current.problem?.kind).toBe("unreadable");
    expect(result.current.validationError).toMatch(/^This \.zip couldn't be read\. It says: .+\. Zip the skill's folder again, then choose the new \.zip\.$/);
    act(() => result.current.reset());
    expect(result.current.problem).toBeNull();
  });
});
