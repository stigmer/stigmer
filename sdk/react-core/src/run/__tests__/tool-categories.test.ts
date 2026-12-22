/**
 * Presentation metadata from a kind the caller already holds
 * (`resolveToolCategoryFromKind`): a known kind decides the label and the
 * primary argument whatever the tool is called, and the kind `unknown`
 * falls back to the name (and MCP slug) the way `resolveToolCategory` does.
 */
import { describe, it, expect } from "vitest";
import {
  extractIntentFromPreview,
  extractPrimaryArgFromPreview,
  extractShellIntentFromPreview,
  parseArgsPreview,
  resolveToolCategory,
  resolveToolCategoryFromKind,
} from "../tool-categories";

describe("resolveToolCategoryFromKind", () => {
  it("honors a known kind over the tool's name", () => {
    expect(resolveToolCategoryFromKind("shell", "run_it")).toEqual({
      category: "shell",
      label: "Shell",
      primaryArgField: "command",
      fallbackArgFields: [],
      intentArgField: "description",
    });
    expect(resolveToolCategoryFromKind("mcp", "apply_mcp_server", "stigmer").label).toBe("Apply MCP Server");
  });

  it("resolves the kind `unknown` by name and MCP slug", () => {
    expect(resolveToolCategoryFromKind("unknown", "read_file").category).toBe("read");
    expect(resolveToolCategoryFromKind("unknown", "read_file")).toEqual(resolveToolCategory("read_file"));
    expect(resolveToolCategoryFromKind("unknown", "lookup", "tools")).toEqual(resolveToolCategory("lookup", "tools"));
    expect(resolveToolCategoryFromKind("unknown", "lookup", "tools").category).toBe("mcp");
    expect(resolveToolCategoryFromKind("unknown", "made_up").category).toBe("unknown");
  });
});

describe("parseArgsPreview", () => {
  it("returns the object for valid JSON object strings", () => {
    expect(parseArgsPreview('{"path":"a.ts","n":1}')).toEqual({ path: "a.ts", n: 1 });
  });

  it("returns null for empty, invalid, null, primitive, or array JSON", () => {
    expect(parseArgsPreview("")).toBeNull();
    expect(parseArgsPreview("{invalid")).toBeNull();
    expect(parseArgsPreview("null")).toBeNull();
    expect(parseArgsPreview('"str"')).toBeNull();
    expect(parseArgsPreview("42")).toBeNull();
    expect(parseArgsPreview('["a"]')).toBeNull();
  });
});

describe("extractPrimaryArgFromPreview", () => {
  it("extracts the primary arg using name or explicit kind resolution", () => {
    expect(extractPrimaryArgFromPreview("read_file", '{"path":"src/index.ts"}')).toBe("src/index.ts");
    expect(extractPrimaryArgFromPreview("run_it", '{"command":"pnpm test"}', undefined, "shell")).toBe("pnpm test");
    expect(extractPrimaryArgFromPreview("read_file", '{"file_path":"fallback.ts"}')).toBe("fallback.ts");
    expect(extractPrimaryArgFromPreview("read_file", '{"other":"x"}')).toBeNull();
  });

  it("returns null for empty, invalid, null, primitive, or array previews", () => {
    for (const preview of ["", "{bad", "null", "123", '["a"]']) {
      expect(extractPrimaryArgFromPreview("read_file", preview)).toBeNull();
    }
  });
});

describe("extractIntentFromPreview", () => {
  it("extracts a non-empty intent for shell tools only", () => {
    expect(
      extractIntentFromPreview("shell", '{"description":"Run tests","command":"pnpm test"}'),
    ).toBe("Run tests");
    expect(
      extractIntentFromPreview("run_it", '{"description":"Run tests"}', undefined, "shell"),
    ).toBe("Run tests");
    expect(
      extractIntentFromPreview("shell", '{"description":""}'),
    ).toBeNull();
    expect(
      extractIntentFromPreview("read_file", '{"description":"Not an intent"}'),
    ).toBeNull();
  });

  it("returns null for empty, invalid, null, primitive, or array previews", () => {
    for (const preview of ["", "{bad", "null", '"hi"', '["a"]']) {
      expect(extractIntentFromPreview("shell", preview)).toBeNull();
    }
  });
});

describe("extractShellIntentFromPreview", () => {
  it("extracts shell intent using name or explicit kind resolution", () => {
    expect(
      extractShellIntentFromPreview("shell", '{"description":"Build project","command":"pnpm build"}'),
    ).toBe("Build project");
    expect(
      extractShellIntentFromPreview("run_it", '{"description":"Build project"}', undefined, "shell"),
    ).toBe("Build project");
    expect(
      extractShellIntentFromPreview("read_file", '{"description":"Not shell"}'),
    ).toBeNull();
  });

  it("returns null for empty, invalid, null, primitive, or array previews", () => {
    for (const preview of ["", "{bad", "null", "true", '["a"]']) {
      expect(extractShellIntentFromPreview("shell", preview)).toBeNull();
    }
  });
});
