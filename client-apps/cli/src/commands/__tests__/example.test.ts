// `stigmer example list|get` (commands/example.ts) over the real catalogue
// (`@stigmer/examples` and its `apps` entry): the list names every example's
// job and agent, the skills, then the apps apart from them; `get` writes an
// example's manifest and samples (or a skill's SKILL.md) into the folder,
// says the apply and run commands with the example's own message and
// samples, writes an app's whole tree with its folders and says the commands
// to run in it, and never overwrites a file without `--force`.

import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EXAMPLES, SKILLS, exampleById, skillById } from "@stigmer/examples";
import { APPS, appById } from "@stigmer/examples/apps";
import { describe, expect, it } from "vitest";
import { CliExitError } from "../../errors/index.js";
import { exampleListResult, skillRefsLines, writeApp, writeExample, writeSkill } from "../example.js";

const invoice = exampleById("invoice-match");
const spreadsheet = skillById("spreadsheet-export");

describe("exampleListResult", () => {
  it("names each example's job, what goes in and out, and its agent, then the skills", () => {
    const result = exampleListResult(EXAMPLES, SKILLS);
    expect(result.message).toBe(`${EXAMPLES.length} example agents`);
    const invoiceSection = result.sections.find((s) => s.title === "invoice-match — Invoice match");
    expect(invoiceSection?.fields).toContainEqual({ key: "Agent", value: "invoice-matcher" });
    expect(invoiceSection?.fields).toContainEqual({ key: "For", value: "a procurement tool" });
    expect(result.sections.at(-1)?.fields).toContainEqual({ key: "spreadsheet-export", value: "Spreadsheet export" });
    expect(result.hints[0]).toBe("Write one into this repository:  stigmer example get <id>");
  });

  it("lists the apps last, in a section of their own, never among the agent examples", () => {
    const result = exampleListResult(EXAMPLES, SKILLS, APPS);
    const apps = result.sections.at(-1);
    expect(apps?.title).toBe("Apps");
    expect(apps?.fields.map((field) => field.key)).toEqual(APPS.map((app) => app.id));
    expect(apps?.fields[0]?.value).toMatch(/^Order desk, for a shop: /);
    expect(result.sections.some((section) => section.title.startsWith("order-desk"))).toBe(false);
  });
});

describe("writeApp", () => {
  const orderDesk = appById("order-desk");

  it("writes every file of the app, keeping its folders, and says the commands to run in it", () => {
    const root = mkdtempSync(join(tmpdir(), "stigmer-app-"));
    const dir = join(root, "shop");
    const result = writeApp(orderDesk!, dir, false);
    for (const file of orderDesk!.files) expect(readFileSync(join(dir, file.path), "utf8")).toBe(file.text);
    expect(orderDesk!.files.some((file) => file.path.includes("/")), "the app has a nested file").toBe(true);
    expect(result.hints.slice(1, 1 + orderDesk!.next.length)).toEqual([...orderDesk!.next]);
    expect(result.hints[0]).toMatch(/^cd /);
  });

  it("refuses to overwrite a file already there, and overwrites with force", () => {
    const dir = mkdtempSync(join(tmpdir(), "stigmer-app-"));
    writeFileSync(join(dir, "README.md"), "the person's own README\n");
    expect(() => writeApp(orderDesk!, dir, false)).toThrow(CliExitError);
    expect(readFileSync(join(dir, "README.md"), "utf8")).toBe("the person's own README\n");
    writeApp(orderDesk!, dir, true);
    expect(readFileSync(join(dir, "README.md"), "utf8")).toBe(orderDesk!.files.find((file) => file.path === "README.md")!.text);
  });
});

describe("writeExample", () => {
  it("writes the manifest and samples, and says how to apply and run it on them", () => {
    const dir = join(mkdtempSync(join(tmpdir(), "stigmer-example-")), "stigmer", "invoice-match");
    const result = writeExample(invoice!, dir, false);
    expect(readFileSync(join(dir, "invoice-matcher.yaml"), "utf8")).toBe(invoice!.manifest.text);
    for (const sample of invoice!.samples) expect(readFileSync(join(dir, sample.name), "utf8")).toBe(sample.text);
    expect(result.hints[0]).toMatch(/^Make the agent:  stigmer apply -f .*invoice-matcher\.yaml$/);
    expect(result.hints[1]).toContain(`stigmer run invoice-matcher -m ${JSON.stringify(invoice!.message)}`);
    expect(result.hints[1]).toContain("invoice-4471.csv");
    expect(result.hints[1]).toContain("--download stigmer-output/");
  });

  it("refuses to overwrite a file already there, and overwrites with force", () => {
    const dir = mkdtempSync(join(tmpdir(), "stigmer-example-"));
    writeFileSync(join(dir, "invoice-matcher.yaml"), "edited by the person\n");
    expect(() => writeExample(invoice!, dir, false)).toThrow(CliExitError);
    expect(readFileSync(join(dir, "invoice-matcher.yaml"), "utf8")).toBe("edited by the person\n");
    writeExample(invoice!, dir, true);
    expect(readFileSync(join(dir, "invoice-matcher.yaml"), "utf8")).toBe(invoice!.manifest.text);
  });
});

describe("writeSkill", () => {
  it("writes SKILL.md and says how to push it", () => {
    const dir = join(mkdtempSync(join(tmpdir(), "stigmer-skill-")), "spreadsheet-export");
    const result = writeSkill(spreadsheet!, dir, false);
    expect(readFileSync(join(dir, "SKILL.md"), "utf8")).toBe(spreadsheet!.text);
    expect(result.hints[0]).toMatch(/^Push it to your organization:  stigmer push skill /);
    expect(result.hints[1]).toBe("Then add these lines under the agent's spec: and apply it again:");
  });

  it("gives the exact skill_refs lines, indented as the hint renders them under spec:", () => {
    const dir = join(mkdtempSync(join(tmpdir(), "stigmer-skill-")), "spreadsheet-export");
    const result = writeSkill(spreadsheet!, dir, false);
    // The renderer indents each hint two spaces, so the YAML reads as it sits
    // under `spec:` in the manifest.
    expect(result.hints[2]).toBe(skillRefsLines("spreadsheet-export"));
    expect(`  ${skillRefsLines("spreadsheet-export")}`.split("\n")).toEqual([
      "  skill_refs:",
      "    - kind: skill",
      "      slug: spreadsheet-export",
    ]);
  });
});
