/**
 * Pins the code examples on the SDK resource pages to what each SDK takes.
 * Java reaches a resource through the client's field (`client.agent`), not
 * a method. A method input that is a protobuf message is built in the
 * package the SDK's own client names it from (Go `agentv1`, Python
 * `version_pb2`, Java's `newBuilder()`), while the SDK's own inputs keep
 * `stigmer.` and `builder()`, and a resource reference passes by value in
 * Go. Every value is a literal of its field's type: an enum's first named
 * value as each language spells it, `0n` for a TypeScript int64, empty
 * bytes, a Go list or map of pointers. "Client Access" shows each
 * language's imports block (a `prelude` fence) holding what the page's
 * examples import, and no example names an id or an input it never
 * declares. A list names the page's example organization and no page
 * token; a Go stream checks the error that opens it and reads to io.EOF
 * with no shadowed `err`; a Python input the package does not export is
 * imported from its generated module.
 *
 * The generator runs over the real schemas and API tree into a temporary
 * directory, and these cases read what it wrote; `DocImports` and
 * `protoCapCamel` are checked on their own.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  DocImports,
  parseProtoEnumNumbers,
  parseProtoFieldEnumRule,
  protoCapCamel,
  resolveFieldEnumValue,
  selectEnumValue,
} from "../sdk-docs-examples.js";
import { runSDKDocsGeneration } from "../sdk-docs.js";

const SCHEMAS = path.resolve(__dirname, "../../../schemas");
const APIS = path.resolve(__dirname, "../../../../../apis");

/** Every fence of a page: its info line and its body. */
function fences(page: string): { info: string; body: string }[] {
  return [...page.matchAll(/^```([^\n]*)\n([\s\S]*?)^```$/gm)].map((m) => ({ info: m[1], body: m[2] }));
}

describe("the SDK resource pages' examples", () => {
  let root: string;
  const read = (slug: string) => fs.readFileSync(path.join(root, `${slug}.mdx`), "utf8");

  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "codegen-docs-examples-"));
    runSDKDocsGeneration(SCHEMAS, root, APIS);
  });

  afterAll(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("reaches a resource in Java through the client's field, as GeneratedClient declares it", () => {
    const agent = read("agent");
    expect(agent).toContain('Agent agent = client.agent.get("agt_01j5q3k7m8r2s4tnz2hfp0q0c3");');
    expect(read("channel-app")).toContain("client.channelapp.get(");
    for (const file of fs.readdirSync(root).filter((f) => f.endsWith(".mdx"))) {
      const java = fences(fs.readFileSync(path.join(root, file), "utf8")).filter((f) => f.info.startsWith("java"));
      for (const fence of java) expect(fence.body, file).not.toMatch(/client\.\w+\(\)\./);
    }
  });

  it("builds a protobuf input in the package the SDK's own client names it from", () => {
    const agent = read("agent");
    expect(agent).toContain("agentVersionEntry, err := client.Agent.GetVersion(ctx, &agentv1.GetAgentVersionInput{");
    expect(agent).toContain("agent_version_entry = client.agents.get_version(version_pb2.GetAgentVersionInput(");
    expect(agent).toContain("AgentVersionEntry agentVersionEntry = client.agent.getVersion(GetAgentVersionInput.newBuilder()");
    expect(agent).toContain("const agentVersionEntry = await stigmer.agent.getVersion({");
    expect(agent).toContain("client.Agent.Rename(ctx, &apiresource.RenameInput{");
    expect(agent).toContain("client.agents.rename(apiresource_io_pb2.RenameInput(");
  });

  it("keeps the SDK's own inputs under stigmer and builder(), and passes a Go resource reference by value", () => {
    const agent = read("agent");
    expect(agent).toContain("agent, err := client.Agent.Apply(ctx, &stigmer.AgentInput{");
    expect(agent).toContain("Agent agent = client.agent.apply(AgentInput.builder()");
    expect(agent).toContain("agent = client.agents.apply(AgentInput(");
    expect(agent).toContain('agent, err := client.Agent.GetByReference(ctx, stigmer.ResourceRef{Org: "acme", Slug: "my-agent"})');
    expect(agent).toContain('Agent agent = client.agent.getByReference(ResourceRef.of("acme", "my-agent"));');
    expect(agent).toContain("    .runConfig(AgentInput.RunConfigInput.builder().build())");
  });

  it("writes each value as a literal of its field's type", () => {
    const agent = read("agent");
    expect(agent).toContain("  harness: Harness.STIGMER,");
    expect(agent).toContain("  Harness:         sessionv1.Harness_HARNESS_STIGMER,");
    expect(agent).toContain("    harness=session_enum_pb2.HARNESS_STIGMER,");
    expect(agent).toContain("    .harness(Harness.HARNESS_STIGMER)");
    expect(agent).toContain("  Hooks:           []*stigmer.HookSourceInput{},");
    expect(agent).toContain("  Env:             map[string]*stigmer.EnvVarDeclarationInput{},");
    expect(read("eval")).toContain("  sizeBytes: 0n,");
    expect(read("eval")).toContain("    .setArtifact(ByteString.EMPTY)");
    expect(read("grant")).toContain("  AfterSequence: proto.Int64(0),");
  });

  it("sets one member of a oneof, and builds the message itself where the TypeScript client takes it", () => {
    const file = read("file");
    expect(file).toContain("const file = await stigmer.file.upload(create(UploadFileInputSchema, {");
    expect(file).toContain('  source: { case: "data", value: new Uint8Array() },');
    expect(file).toContain("  Source:    &filev1.UploadFileInput_Data{Data: []byte{}},");
    const upload = fences(file).find((f) => f.body.includes("stigmer.file.upload("));
    expect(upload?.body).not.toContain("uploadRef");
  });

  it("shows each language's imports once, in Client Access, as a prelude fence", () => {
    const agent = read("agent");
    const access = agent.slice(agent.indexOf("## Client Access"), agent.indexOf("## Methods"));
    expect(access).toContain('```typescript prelude\nimport { Computer, Harness } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";');
    expect(access).toContain('```go prelude\nimport (\n\tstigmer "go.stigmer.ai/sdk"\n\tagentv1 "go.stigmer.ai/sdk/proto/ai/stigmer/agentic/agent/v1"');
    expect(access).toContain("```python prelude\nfrom stigmer import AgentInput, ResourceRef, RunConfigInput\n");
    expect(access).toContain("from ai.stigmer.agentic.agent.v1 import io_pb2, version_pb2\n");
    expect(access).toContain("```java prelude\nimport ai.stigmer.agentic.agent.v1.Agent;\n");
    expect(access).toContain("import ai.stigmer.sdk.gen.AgentInput;\n");
    const preludes = fences(agent).filter((f) => f.info.endsWith(" prelude"));
    expect(preludes.map((f) => f.info)).toEqual(["typescript prelude", "go prelude", "python prelude", "java prelude"]);
  });

  it("lists in the page's example organization, from the first page", () => {
    const list = fences(read("agent")).filter((f) => /\.(list|List)\(/.test(f.body));
    expect(list).toHaveLength(4);
    for (const fence of list) {
      expect(fence.body).toMatch(/[oO]rg[:=]\s*"acme"|\.setOrg\("acme"\)/);
      expect(fence.body).not.toMatch(/page_?[tT]oken/);
    }
  });

  it("checks a Go stream's opening error and reads it to io.EOF without shadowing err", () => {
    const session = read("session");
    const stream = fences(session).find((f) => f.info === "go" && f.body.includes("client.Session.StreamEvents("));
    expect(stream?.body).toMatch(/^stream, err := client\.Session\.StreamEvents\(ctx, &sessionv1\.StreamSessionEventsRequest\{/);
    expect(stream?.body).toContain("\nif err != nil {\n    log.Fatal(err)\n}\nfor {\n    streamSessionEventsResponse, recvErr := stream.Recv()\n");
    expect(stream?.body).toContain("    if errors.Is(recvErr, io.EOF) {\n        break\n    }\n");
    expect(stream?.body.match(/err :=/g)).toHaveLength(1);
    expect(session).toMatch(/```go prelude\nimport \(\n\t"errors"\n\t"io"\n\t"log"\n\n\tstigmer "go\.stigmer\.ai\/sdk"/);
  });

  it("imports every Python input from the package, never from its generated module", () => {
    expect(read("team")).toContain("from stigmer import DeleteResourceInput, ResourceRef, TeamInput\n");
    expect(read("agent")).toContain("from stigmer import AgentInput, ResourceRef, RunConfigInput\n");
    for (const file of fs.readdirSync(root).filter((f) => f.endsWith(".mdx"))) {
      expect(fs.readFileSync(path.join(root, file), "utf8"), file).not.toContain("stigmer._gen");
    }
  });

  it("says a tab opens with its imports only where the language imports anything", () => {
    expect(read("agent")).toContain("Where a language's examples import anything, its tab opens with those imports.");
  });

  it("names no id or input an example does not declare", () => {
    for (const file of fs.readdirSync(root).filter((f) => f.endsWith(".mdx"))) {
      for (const fence of fences(fs.readFileSync(path.join(root, file), "utf8"))) {
        expect(fence.body, `${file}: ${fence.body}`).not.toMatch(/[(,=]\s*(id|input)\)/);
      }
    }
  });

  it("honors enum not_in validation rules in generated resource examples (RunSpec.approval_mode)", () => {
    const run = read("run");
    const exampleBodies = fences(run)
      .filter((f) => !f.info.endsWith(" prelude"))
      .map((f) => f.body)
      .join("\n");
    expect(exampleBodies).toContain("  approvalMode: ApprovalMode.UNATTENDED,");
    expect(exampleBodies).toContain("  ApprovalMode:           runv1.ApprovalMode_APPROVAL_MODE_UNATTENDED,");
    expect(exampleBodies).toContain("    approval_mode=enum_pb2.APPROVAL_MODE_UNATTENDED,");
    expect(exampleBodies).toContain("    .approvalMode(ApprovalMode.APPROVAL_MODE_UNATTENDED)");
    expect(exampleBodies).not.toContain("ApprovalMode.INTERACTIVE");
    expect(exampleBodies).not.toContain("APPROVAL_MODE_INTERACTIVE");
  });
});

describe("enum validation rule selection", () => {
  const SAMPLE_ENUM_PROTO = `
/* Block comment ignored during parsing. */
enum Mode {
  option allow_alias = true;
  MODE_UNSPECIFIED = 0;
  MODE_FIRST = 1 [deprecated = true];
  MODE_SECOND = 2;
  MODE_THIRD = 3;
}
`;
  const SAMPLE_MSG_PROTO = `
message Other {
  Mode mode = 1 [(buf.validate.field).enum = { in: [3] }];
}

message Target {
  message Nested {
    Mode mode = 1 [(buf.validate.field).enum = { not_in: [2] }];
  }
  string meta = 1 [(ext) = { mode = 99 [x] }];
  Mode mode = 2 [(buf.validate.field).enum = {
    defined_only: true
    not_in: [1]
  }];
  Mode allow_only = 3 [(buf.validate.field).enum = {
    defined_only: true
    in: [3]
  }];
  Mode dotted_rule = 4 [(buf.validate.field).enum.not_in = 1];
  Mode const_block = 5 [(buf.validate.field).enum = { const: 2 }];
  Mode const_dotted = 6 [(buf.validate.field).enum.const = 2];
  Mode dotted_in = 7 [(buf.validate.field).enum.in = [2, 3]];
}
`;

  it("skips values listed in not_in and picks the next allowed enum value", () => {
    const numbers = parseProtoEnumNumbers(SAMPLE_ENUM_PROTO, "Mode");
    const rule = parseProtoFieldEnumRule(SAMPLE_MSG_PROTO, "Target", "mode");
    expect(rule).toEqual({ notIn: [1] });
    expect(selectEnumValue("pkg.Mode", ["MODE_FIRST", "MODE_SECOND", "MODE_THIRD"], numbers, rule)).toBe("MODE_SECOND");
  });

  it("keeps to the in list when a field declares one", () => {
    const numbers = parseProtoEnumNumbers(SAMPLE_ENUM_PROTO, "Mode");
    const rule = parseProtoFieldEnumRule(SAMPLE_MSG_PROTO, "Target", "allow_only");
    expect(rule).toEqual({ in: [3] });
    expect(selectEnumValue("pkg.Mode", ["MODE_FIRST", "MODE_SECOND", "MODE_THIRD"], numbers, rule)).toBe("MODE_THIRD");
  });

  it("supports dotted (buf.validate.field).enum options", () => {
    const numbers = parseProtoEnumNumbers(SAMPLE_ENUM_PROTO, "Mode");
    const rule = parseProtoFieldEnumRule(SAMPLE_MSG_PROTO, "Target", "dotted_rule");
    expect(rule).toEqual({ notIn: [1] });
    expect(selectEnumValue("pkg.Mode", ["MODE_FIRST", "MODE_SECOND", "MODE_THIRD"], numbers, rule)).toBe("MODE_SECOND");

    const inRule = parseProtoFieldEnumRule(SAMPLE_MSG_PROTO, "Target", "dotted_in");
    expect(inRule).toEqual({ in: [2, 3] });
    expect(selectEnumValue("pkg.Mode", ["MODE_FIRST", "MODE_SECOND", "MODE_THIRD"], numbers, inRule)).toBe("MODE_SECOND");
  });

  it("supports block and dotted const enum options", () => {
    const numbers = parseProtoEnumNumbers(SAMPLE_ENUM_PROTO, "Mode");
    const blockRule = parseProtoFieldEnumRule(SAMPLE_MSG_PROTO, "Target", "const_block");
    expect(blockRule).toEqual({ in: [2] });
    expect(selectEnumValue("pkg.Mode", ["MODE_FIRST", "MODE_SECOND", "MODE_THIRD"], numbers, blockRule)).toBe("MODE_SECOND");

    const dottedRule = parseProtoFieldEnumRule(SAMPLE_MSG_PROTO, "Target", "const_dotted");
    expect(dottedRule).toEqual({ in: [2] });
    expect(selectEnumValue("pkg.Mode", ["MODE_FIRST", "MODE_SECOND", "MODE_THIRD"], numbers, dottedRule)).toBe("MODE_SECOND");
  });

  it("throws when validation rules disallow every named enum value or enum numbers are missing", () => {
    const numbers = parseProtoEnumNumbers(SAMPLE_ENUM_PROTO, "Mode");
    expect(selectEnumValue("pkg.Mode", ["MODE_FIRST", "MODE_SECOND"], numbers, null)).toBe("MODE_FIRST");
    expect(() => selectEnumValue("pkg.Mode", [], numbers, null)).toThrow(/lists no named value/);
    expect(() => selectEnumValue("pkg.Mode", ["MODE_FIRST", "MODE_SECOND"], numbers, { notIn: [1, 2] })).toThrow(
      /no named value allowed/,
    );
    expect(() => selectEnumValue("pkg.Mode", ["MODE_FIRST", "MODE_SECOND"], new Map(), { notIn: [1] })).toThrow(
      /no named value allowed/,
    );
  });

  it("handles missing declarations, malformed blocks, and unresolved enum files", () => {
    expect(parseProtoEnumNumbers(SAMPLE_ENUM_PROTO, "Missing")).toEqual(new Map());
    expect(parseProtoFieldEnumRule(SAMPLE_MSG_PROTO, "Missing", "mode")).toBeNull();
    expect(
      parseProtoFieldEnumRule("message Bad { Mode m = 1 [(buf.validate.field).enum = { ]; }", "Bad", "m"),
    ).toBeNull();
    expect(
      resolveFieldEnumValue({ kind: "string", enumType: "pkg.Mode", enumValues: ["MODE_FIRST", "MODE_SECOND"] }),
    ).toBe("MODE_FIRST");
    expect(() =>
      resolveFieldEnumValue(
        { kind: "string", enumType: "ai.stigmer.missing.v1.NoSuchEnum", enumValues: ["VAL_A"] },
        { protoFile: "apis/ai/stigmer/agentic/run/v1/spec.proto", messageName: "RunSpec", fieldName: "approval_mode" },
      ),
    ).toThrow(/no \.proto declares enum/);
  });
});

describe("DocImports", () => {
  it("writes a Java class by its qualified name when another holds its simple name", () => {
    const imports = new DocImports();
    expect(imports.javaType("ai.stigmer.agentic.plugin.v1.GetArtifactRequest")).toBe("GetArtifactRequest");
    expect(imports.javaType("ai.stigmer.agentic.skill.v1.GetArtifactRequest")).toBe("ai.stigmer.agentic.skill.v1.GetArtifactRequest");
    expect(imports.render("java")).toBe("import ai.stigmer.agentic.plugin.v1.GetArtifactRequest;");
  });

  it("refuses one Go alias for two packages", () => {
    const imports = new DocImports();
    imports.goPackage("agentv1", "go.stigmer.ai/sdk/proto/ai/stigmer/agentic/agent/v1");
    expect(() => imports.goPackage("agentv1", "go.stigmer.ai/sdk/proto/other/agent/v1")).toThrow(/names both/);
  });

  it("puts the Python SDK's imports before the protobuf modules, and binds an aliased module by its alias", () => {
    const imports = new DocImports();
    expect(imports.pyName("ai.stigmer.commons.apiresource", "io_pb2 as apiresource_io_pb2")).toBe("apiresource_io_pb2");
    imports.pyName("stigmer", "TeamInput");
    imports.pyName("stigmer", "ResourceRef");
    expect(imports.render("python")).toBe(
      "from stigmer import ResourceRef, TeamInput\nfrom ai.stigmer.commons.apiresource import io_pb2 as apiresource_io_pb2",
    );
  });

  it("renders nothing for a language whose examples import nothing", () => {
    expect(new DocImports().render("typescript")).toBeNull();
  });
});

describe("protoCapCamel", () => {
  it("spells a field as protoc does for Go and Java", () => {
    expect(protoCapCamel("version_hash")).toBe("VersionHash");
    expect(protoCapCamel("ipv4_address")).toBe("Ipv4Address");
    expect(protoCapCamel("v2_api")).toBe("V2Api");
  });
});
