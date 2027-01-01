/**
 * isTextFile decides whether a File's content is read as text: a `text/*`
 * media type always is; otherwise the filename's extension decides, matched
 * case-insensitively against the known text ones. getTextRenderMode picks
 * how a text body is drawn: by extension, then by media type.
 */
import { describe, expect, it } from "vitest";
import { create } from "@bufbuild/protobuf";
import { FileSchema } from "@stigmer/apis/ai/stigmer/agentic/file/v1/api_pb";
import { getTextRenderMode, isTextFile } from "../text-content";

function file(filename: string, mimeType = "") {
  return create(FileSchema, { spec: { filename, mimeType } });
}

describe("isTextFile", () => {
  it("treats a text media type as text, whatever the name", () => {
    expect(isTextFile(file("NOTES", "text/plain"))).toBe(true);
  });

  it("treats a file with a known text extension as text, in any case", () => {
    expect(isTextFile(file("agent.yaml"))).toBe(true);
    expect(isTextFile(file("README.MD"))).toBe(true);
  });

  it("refuses a file with no extension or an unknown one", () => {
    expect(isTextFile(file("Makefile"))).toBe(false);
    expect(isTextFile(file("photo.png", "image/png"))).toBe(false);
  });
});

describe("getTextRenderMode", () => {
  it("draws Markdown, YAML, JSON and CSV by their extensions", () => {
    expect(getTextRenderMode("SKILL.md")).toBe("markdown");
    expect(getTextRenderMode("agent.yml")).toBe("yaml");
    expect(getTextRenderMode("plugin.json")).toBe("json");
    expect(getTextRenderMode("references/accounts.CSV")).toBe("csv");
  });

  it("draws a source file the highlighter has a grammar for as code, anything else as text", () => {
    expect(getTextRenderMode("scripts/lookup_account.py")).toBe("code");
    expect(getTextRenderMode("main.go")).toBe("code");
    expect(getTextRenderMode("notes.txt")).toBe("text");
    expect(getTextRenderMode("Makefile")).toBe("text");
  });

  it("falls back to the media type when the name says nothing", () => {
    expect(getTextRenderMode("export", "text/csv")).toBe("csv");
    expect(getTextRenderMode("data", "application/json")).toBe("json");
  });
});
