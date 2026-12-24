/**
 * Pins skill discovery across the dialects (the fixed `skills/` children,
 * declared paths that are a skill or a directory of skills, Claude's root
 * single skill) and the frontmatter check's relaxations (name defaulted to
 * the directory, name differing from the directory, description missing, a
 * colon left unquoted in a one-line value),
 * plus the per-skill file listing the installer builds archives from, which
 * leaves the eval suite out and keeps the files of skills declared in
 * `evals/`, where the suite then is not.
 */

import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";

import { parseFrontmatter, parseVendorFrontmatter } from "../frontmatter.js";
import { claudePlugin, cursorPlugin, openPlugin, withFile } from "../testing.js";
import { accepted, kindsOf, read } from "../__test-utils__/read.js";

describe("discovery", () => {
  it("reads the immediate children of skills/ that hold SKILL.md, and lists each skill's files", () => {
    const files = openPlugin({
      skills: [
        { name: "alpha", description: "A", files: { "scripts/run.sh": "echo", "references/REF.md": "ref" } },
        { name: "beta", description: "B" },
      ],
    });
    files.set("skills/not-a-skill/README.md", "no SKILL.md here");
    files.set("skills/alpha/nested/deeper/SKILL.md", "---\nname: deeper\ndescription: d\n---\nbody");
    const plugin = accepted(read(files));
    expect(plugin.skills.map((s) => s.name)).toEqual(["alpha", "beta"]);
    expect(plugin.skills[0]).toMatchObject({
      dir: "skills/alpha",
      files: ["skills/alpha/SKILL.md", "skills/alpha/nested/deeper/SKILL.md", "skills/alpha/references/REF.md", "skills/alpha/scripts/run.sh"],
    });
  });

  it("reads a declared directory of skills and a declared path that is itself a skill", () => {
    const files = claudePlugin({ manifest: { skills: ["./extra/", "./solo"] } });
    files.set("extra/one/SKILL.md", "---\nname: one\ndescription: d\n---\nbody");
    files.set("solo/SKILL.md", "---\nname: solo\ndescription: d\n---\nbody");
    files.set("skills/base/SKILL.md", "---\nname: base\ndescription: d\n---\nbody");
    const plugin = accepted(read(files));
    expect(plugin.skills.map((s) => s.dir)).toEqual(["extra/one", "skills/base", "solo"]);
  });

  it("reads a root SKILL.md as a single skill when nothing else declares skills", () => {
    const files = claudePlugin({ name: "solo-skill" });
    files.set("SKILL.md", "---\nname: solo-skill\ndescription: d\n---\nbody");
    files.set("README.md", "readme");
    const plugin = accepted(read(files));
    expect(plugin.skills).toHaveLength(1);
    expect(plugin.skills[0]).toMatchObject({ name: "solo-skill", dir: "" });
    expect(plugin.skills[0]?.files).toContain("README.md");
  });

  it("leaves the eval suite out of a root skill's files: evals/, and the manifest's experimental.evals", () => {
    const files = claudePlugin({ name: "solo-skill", manifest: { experimental: { evals: "quality/evals" } } });
    files.set("SKILL.md", "---\nname: solo-skill\ndescription: d\n---\nbody");
    files.set("README.md", "readme");
    files.set("evals/c/prompt.md", "the case");
    files.set("quality/evals/c/prompt.md", "the moved case");
    files.set("quality/notes.md", "kept");
    files.set("evalsx/kept.md", "a sibling whose name only starts like the suite");
    const files0 = accepted(read(files)).skills[0]?.files ?? [];
    expect(files0).toEqual(expect.arrayContaining(["SKILL.md", "README.md", "quality/notes.md", "evalsx/kept.md"]));
    expect(files0.filter((path) => path.startsWith("evals/") || path.startsWith("quality/evals/"))).toEqual([]);
  });

  it("leaves evals/ out of a root skill when the manifest's experimental.evals is unusable", () => {
    const files = claudePlugin({ name: "solo-skill", manifest: { experimental: { evals: "../outside" } } });
    files.set("SKILL.md", "---\nname: solo-skill\ndescription: d\n---\nbody");
    files.set("evals/c/prompt.md", "the case");
    expect(accepted(read(files)).skills[0]?.files.filter((path) => path.startsWith("evals/"))).toEqual([]);
  });

  it.each([
    ["skills", undefined],
    ["skills/alpha", undefined],
    ["skills/alpha/references", undefined],
    ["extra/one", ["./extra/"]],
  ])("strips nothing from a skill when experimental.evals %j overlaps the skills", (evals, skills) => {
    const files = claudePlugin({ manifest: { experimental: { evals }, ...(skills !== undefined && { skills }) } });
    for (const dir of ["skills/alpha", "extra/one"]) {
      files.set(`${dir}/SKILL.md`, `---\nname: ${dir.split("/")[1] ?? ""}\ndescription: d\n---\nbody`);
      files.set(`${dir}/references/REF.md`, "ref");
    }
    const listed = accepted(read(files)).skills.map((s) => s.files);
    expect(listed).toContainEqual(["skills/alpha/SKILL.md", "skills/alpha/references/REF.md"]);
    if (skills !== undefined) expect(listed).toContainEqual(["extra/one/SKILL.md", "extra/one/references/REF.md"]);
  });

  it("keeps every file of skills declared under evals/ while the suite stays at its default", () => {
    const files = claudePlugin({ manifest: { skills: ["./evals/", "./evals-solo"] } });
    files.set("evals/one/SKILL.md", "---\nname: one\ndescription: d\n---\nbody");
    files.set("evals/one/references/REF.md", "ref");
    files.set("evals-solo/SKILL.md", "---\nname: evals-solo\ndescription: d\n---\nbody");
    const skills = accepted(read(files)).skills;
    expect(skills.find((s) => s.name === "one")?.files).toEqual(["evals/one/SKILL.md", "evals/one/references/REF.md"]);
  });

  it("leaves a skill's own evals/ directory out of its files", () => {
    const files = openPlugin({ skills: [{ name: "alpha", description: "A", files: { "evals/evals.json": "{}", "references/REF.md": "ref" } }] });
    expect(accepted(read(files)).skills[0]?.files).toEqual(["skills/alpha/SKILL.md", "skills/alpha/references/REF.md"]);
  });

  it("does not read a root SKILL.md when skills/ exists", () => {
    const files = openPlugin({ skills: [{ name: "a", description: "d" }] });
    files.set("SKILL.md", "---\nname: root\ndescription: d\n---\nbody");
    expect(accepted(read(files)).skills.map((s) => s.name)).toEqual(["a"]);
  });

  it("warns on a declared skills path that names nothing", () => {
    const outcome = read(cursorPlugin({ manifest: { skills: "./missing/" } }));
    expect(kindsOf(outcome)).toEqual({ errors: [], warnings: ["path-missing"] });
  });
});

describe("frontmatter", () => {
  it("accepts optional and vendor frontmatter keys silently", () => {
    const files = openPlugin({
      skills: [{ name: "a", description: "d", frontmatter: { license: "MIT", metadata: { author: "x" }, "allowed-tools": "Bash", "disable-model-invocation": true, icon: "bulb" } }],
    });
    expect(kindsOf(read(files))).toEqual({ errors: [], warnings: [] });
  });

  it("names a skill after its directory when the frontmatter has no name, with a warning", () => {
    const files = withFile(openPlugin(), "skills/from-dir/SKILL.md", "---\ndescription: d\n---\nbody");
    const outcome = read(files);
    expect(kindsOf(outcome).warnings).toEqual(["skill-name-defaulted"]);
    expect(accepted(outcome).skills[0]?.name).toBe("from-dir");
  });

  it("reads an unquoted colon in a one-line value as text, as the vendors do, with no warning", () => {
    const outcome = read(
      withFile(
        openPlugin(),
        "skills/compat/SKILL.md",
        "---\nname: compat\ndescription:  Run the full pass: scanner score, \"startup\" # and a: fix \nlicense: MIT\n---\nbody",
      ),
    );
    expect(kindsOf(outcome)).toEqual({ errors: [], warnings: [] });
    expect(accepted(outcome).skills[0]).toMatchObject({
      name: "compat",
      description: 'Run the full pass: scanner score, "startup" # and a: fix',
    });
  });

  it.each([
    ["a bad indent", "name: compat\n  description: d"],
    ["an unclosed list", "name: compat\ndescription: a pass: b\ntools: [Read"],
    ["a value over two lines", "name: compat\ndescription: a pass: b\n  and more"],
    ["a quoted value with more after it", 'name: compat\ndescription: "a" pass: b'],
  ])("still refuses %s, with YAML's own error", (_what, frontmatter) => {
    let detail = "";
    try {
      parseYaml(frontmatter);
    } catch (error) {
      detail = (error as Error).message;
    }
    expect(detail).not.toBe("");
    expect(parseVendorFrontmatter(frontmatter)).toEqual({ ok: false, detail });
    const outcome = read(withFile(openPlugin(), "skills/compat/SKILL.md", `---\n${frontmatter}\n---\nbody`));
    expect(kindsOf(outcome).errors).toEqual(["skill-frontmatter-unreadable"]);
  });

  it("keeps a trailing comment out of a value whose only colon is in the comment", () => {
    const frontmatter = "name: my-skill # note: kebab\ndescription: Run the pass: score";
    expect(parseVendorFrontmatter(frontmatter)).toEqual({ ok: true, fields: { name: "my-skill", description: "Run the pass: score" } });
  });

  it("reads a very long line of colons that ends in a line separator without backtracking", () => {
    const text = "x: ".repeat(350_000);
    const started = performance.now();
    const parsed = parseVendorFrontmatter(`name: compat\ndescription: ${text}\u2028`);
    expect(performance.now() - started).toBeLessThan(30_000);
    expect(parsed).toEqual({ ok: true, fields: { name: "compat", description: text.trim() } });
  }, 60_000);

  it("leaves the strict read, which eval files use, refusing an unquoted colon", () => {
    expect(parseFrontmatter("description: Run the pass: score")).toMatchObject({ ok: false });
  });

  it("warns when the name differs from the directory and when the description is missing", () => {
    const files = openPlugin({ skills: [{ name: "real-name", dir: "other-dir" }] });
    const outcome = read(files);
    expect(kindsOf(outcome).warnings).toEqual(["skill-description-missing", "skill-name-differs-from-directory"]);
    expect(accepted(outcome).skills[0]).toMatchObject({ name: "real-name", dir: "skills/other-dir" });
  });

  it("accepts Stigmer's dot-scoped names, a superset of the Agent Skills rule", () => {
    const plugin = accepted(read(openPlugin({ skills: [{ name: "platform.my-skill", description: "d" }] })));
    expect(plugin.skills[0]?.name).toBe("platform.my-skill");
  });
});
