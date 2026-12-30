// The read verbs' JSON and YAML: protojson field names and omitted defaults,
// YAML that parses back to the same value as the JSON, and long text printed
// the way it was written, so a file `get -o yaml` printed can be edited and
// applied without its first diff being a reflowed paragraph.

import { create } from "@bufbuild/protobuf";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { ApiResourceKindMetaSchema } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { parse as parseYaml } from "yaml";
import { describe, expect, it } from "vitest";
import {
  protoToJsonValue,
  renderProtoJson,
  renderProtoListJson,
  renderProtoListYaml,
  renderProtoYaml,
} from "../proto.js";

// A small, stable generated message exercising snake_case fields (display_name,
// id_prefix, is_versioned) and default-omission (group/version/tier enums = 0).
function sampleMeta() {
  return create(ApiResourceKindMetaSchema, {
    name: "Agent",
    displayName: "Agent",
    idPrefix: "agt",
    isVersioned: true,
  });
}

describe("renderProtoJson — protojson parity", () => {
  it("uses proto (snake_case) field names", () => {
    const parsed = JSON.parse(renderProtoJson(ApiResourceKindMetaSchema, sampleMeta()));
    expect(parsed).toEqual({
      name: "Agent",
      display_name: "Agent",
      id_prefix: "agt",
      is_versioned: true,
    });
  });

  it("omits unpopulated (default-valued) fields", () => {
    const parsed = JSON.parse(renderProtoJson(ApiResourceKindMetaSchema, sampleMeta()));
    expect(parsed).not.toHaveProperty("group");
    expect(parsed).not.toHaveProperty("tier");
    expect(parsed).not.toHaveProperty("authorization");
  });

  it("pretty-prints with a trailing newline", () => {
    const rendered = renderProtoJson(ApiResourceKindMetaSchema, sampleMeta());
    expect(rendered.endsWith("\n")).toBe(true);
    expect(rendered).toContain('  "name": "Agent"');
  });
});

describe("renderProtoYaml — round-trips through the same JSON value", () => {
  it("yields the same field names and values as the JSON renderer", () => {
    const meta = sampleMeta();
    const fromYaml = parseYaml(renderProtoYaml(ApiResourceKindMetaSchema, meta));
    expect(fromYaml).toEqual(protoToJsonValue(ApiResourceKindMetaSchema, meta));
  });
});

// An instruction as a person writes it: paragraphs, a blank line between them,
// and one line far wider than any terminal. `get -o yaml` prints a file people
// edit and apply again, so the instruction must come back line for line.
const WRITTEN_INSTRUCTIONS = [
  "You review pull requests for the payments team.",
  "",
  "Read the diff first, then the tests that cover it, and say which changed lines no test reaches; name each file and line so the author can jump straight to it without searching the repository.",
  "",
  "Never approve a change on your own.",
].join("\n");

function writtenAgent() {
  return create(AgentSchema, {
    apiVersion: "agentic.stigmer.ai/v1",
    kind: "Agent",
    metadata: { name: "reviewer", slug: "reviewer" },
    spec: { instructions: WRITTEN_INSTRUCTIONS },
  });
}

/** Asserts a rendered document keeps the instruction as written. */
function expectWrittenInstructions(rendered: string): void {
  expect(rendered).toMatch(/instructions: \|-\n/);
  for (const line of WRITTEN_INSTRUCTIONS.split("\n").filter((l) => l !== "")) {
    expect(rendered).toContain(`  ${line}\n`);
  }
}

describe("renderProtoYaml — prints long text the way it was written", () => {
  it("keeps a multi-line instruction as a literal block, each line unbroken", () => {
    const rendered = renderProtoYaml(AgentSchema, writtenAgent());
    expectWrittenInstructions(rendered);
    expect(parseYaml(rendered)).toEqual(protoToJsonValue(AgentSchema, writtenAgent()));
  });

  it("does the same inside a list", () => {
    const rendered = renderProtoListYaml(AgentSchema, [writtenAgent()]);
    expectWrittenInstructions(rendered);
    expect(parseYaml(rendered)).toEqual([protoToJsonValue(AgentSchema, writtenAgent())]);
  });
});

describe("list renderers", () => {
  it("renders a JSON array of messages", () => {
    const parsed = JSON.parse(
      renderProtoListJson(ApiResourceKindMetaSchema, [sampleMeta(), sampleMeta()]),
    );
    expect(Array.isArray(parsed)).toBe(true);
    expect(parsed).toHaveLength(2);
    expect(parsed[0].id_prefix).toBe("agt");
  });

  it("renders a YAML array equal to the JSON-value array", () => {
    const items = [sampleMeta()];
    const fromYaml = parseYaml(renderProtoListYaml(ApiResourceKindMetaSchema, items));
    expect(fromYaml).toEqual(items.map((m) => protoToJsonValue(ApiResourceKindMetaSchema, m)));
  });
});
