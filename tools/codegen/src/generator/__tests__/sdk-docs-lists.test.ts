// Generate the SDK resource pages from the real API schemas to pin bullet
// boundaries, wrapped lines, and paragraph breaks in RPC descriptions.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";
import { runSDKDocsGeneration } from "../sdk-docs.js";

it("preserves the separate error reasons in the Agent update description", () => {
  const output = mkdtempSync(join(tmpdir(), "codegen-docs-lists-"));
  try {
    runSDKDocsGeneration(resolve(__dirname, "../../../schemas"), output, resolve(__dirname, "../../../../../apis"));
    const agent = readFileSync(join(output, "agent.mdx"), "utf8");
    const update = agent.split("\n### update\n\n")[1]?.split("\n\n<SDKTabs>")[0];

    expect(update?.split("\n\n")).toEqual([
      expect.stringMatching(/^Update an agent: [^\n]+$/),
      expect.stringMatching(/^resource\.metadata\.id [^\n]+$/),
      expect.stringMatching(/^An update is refused with ABORTED [^\n]+$/),
      "- ETAG_MISMATCH — resource.metadata.etag is set and the agent changed since that etag was read: " +
        "read it again and make the change again. No metadata.\n" +
        "- WRITE_CONFLICT — the agent kept changing while the update was being saved: try again. No metadata.",
    ]);
  } finally {
    rmSync(output, { recursive: true, force: true });
  }
});
