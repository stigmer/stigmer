/**
 * Pins how the SDK resource docs format Protocol Buffers' well-known types
 * `FieldMask` and `Duration`. Neither is a Stigmer input type, so they must
 * appear without the `Input` suffix and without a link, while Stigmer's own
 * message types (such as `VaultInput`) keep their `Input` suffix and link.
 *
 * The generator runs over the real schemas and API tree into a temporary
 * directory, and these cases read what it wrote.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { runSDKDocsGeneration } from "../sdk-docs.js";

const SCHEMAS = path.resolve(__dirname, "../../../schemas");
const APIS = path.resolve(__dirname, "../../../../../apis");

describe("SDK docs well-known protobuf types", () => {
  let root: string;

  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "codegen-docs-wkt-"));
    runSDKDocsGeneration(SCHEMAS, root, APIS);
  });

  afterAll(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("never emits FieldMaskInput or DurationInput on any generated page", () => {
    const pages = fs.readdirSync(root).filter((name) => name.endsWith(".mdx"));
    expect(pages.length).toBeGreaterThan(0);

    for (const page of pages) {
      const content = fs.readFileSync(path.join(root, page), "utf8");
      expect(content, page).not.toContain("FieldMaskInput");
      expect(content, page).not.toContain("DurationInput");
    }
  });

  it("formats updateMask as FieldMask with no link while keeping VaultInput linked", () => {
    const vault = fs.readFileSync(path.join(root, "vault.mdx"), "utf8");
    expect(vault).toContain('    updateMask: { type: "FieldMask", description: ');
    expect(vault).toContain(
      '    resource: { type: "VaultInput", description: "The vault carrying the new values, named by metadata.id.", typeDescriptionLink: "#vaultinput" },\n',
    );

    const updateMaskLine = vault.split("\n").find((line) => line.startsWith("    updateMask:"));
    expect(updateMaskLine).toBeDefined();
    expect(updateMaskLine).not.toContain("typeDescriptionLink");
  });

  it("formats avgDuration as Duration with no link", () => {
    const run = fs.readFileSync(path.join(root, "run.mdx"), "utf8");
    expect(run).toContain('    avgDuration: { type: "Duration", description: ');

    const avgDurationLine = run.split("\n").find((line) => line.startsWith("    avgDuration:"));
    expect(avgDurationLine).toBeDefined();
    expect(avgDurationLine).not.toContain("typeDescriptionLink");
  });
});
