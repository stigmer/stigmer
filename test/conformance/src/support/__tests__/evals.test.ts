// Pins the eval suites' fixtures (support/evals.ts): the working agent's
// evals/ folder reads, rooted at the folder, through the library's own
// pushed-eval reader (`readEvalFolder`, the server's push) as exactly the
// cases the suites name, with nothing it cannot read; the one-case folder
// reads as one loadable case; a folder of authored cases reads them at its
// root with its mocks' servers; the archive is deterministic, so one file
// map is one digest, and the digest is the archive's SHA-256; the
// references name the agent by id in its organization, and the server's
// sentences about an agent's evals read as the server writes them. Nothing
// here starts a server.
import { createHash } from "node:crypto";
import { create } from "@bufbuild/protobuf";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { readEvalFolder } from "@stigmer/plugin-package";
import { inMemoryPluginFiles } from "@stigmer/plugin-package/testing";
import { unzipSync } from "fflate";
import { lastMessageGrader } from "../eval-runs";
import { describe, expect, it } from "vitest";
import {
  EVAL_CASE_NO_AGENT,
  EVAL_CASE_OTHER_ORGANIZATION,
  WORKING_AGENT_EVAL_CASES,
  agentEvalsAt,
  agentHasNoEvalsMessage,
  evalReplacesStaleMessage,
  caseArchiveText,
  digestOf,
  evalArchive,
  evalCaseExistsMessage,
  evalCaseMissingMessage,
  evalCaseRemovedMessage,
  evalCaseWrittenMessage,
  evalCaseVersionMessage,
  evalFolderArchive,
  oneCaseEvalArchive,
  pushAgentEvals,
  workingAgentEvalFiles,
} from "../evals";
import type { ConformanceClients } from "../../harness/clients";

/** The folder an archive holds, as the server's reader sees it. */
function readArchive(archive: Uint8Array): ReturnType<typeof readEvalFolder> {
  return readEvalFolder(inMemoryPluginFiles(new Map(Object.entries(unzipSync(archive)))));
}

describe("the eval fixtures", () => {
  it("read the working agent's folder as the cases the suites name, rooted at the folder", () => {
    const suite = readEvalFolder(inMemoryPluginFiles(new Map(Object.entries(workingAgentEvalFiles()))));
    expect(suite.dir).toBe("");
    expect(suite.findings).toEqual([]);
    expect(suite.cases.map((evalCase) => evalCase.name)).toEqual([...WORKING_AGENT_EVAL_CASES]);
    expect(readArchive(evalArchive(workingAgentEvalFiles())).cases).toHaveLength(WORKING_AGENT_EVAL_CASES.length);
  });

  it("make a one-case folder that loads, its prompt as given", () => {
    const suite = readArchive(oneCaseEvalArchive("What is the refund window?"));
    expect(suite.findings).toEqual([]);
    expect(suite.cases.map((evalCase) => [evalCase.dir, evalCase.prompt.trim()])).toEqual([
      ["answers", "What is the refund window?"],
    ]);
  });

  it("make a folder of authored cases at its root, its mocks beside them", () => {
    const suite = readArchive(
      evalFolderArchive(
        [
          { name: "first", prompt: "One.", graders: [lastMessageGrader("says-done", "^DONE")] },
          { name: "second", prompt: "Two.", graders: [lastMessageGrader("says-done", "^DONE")] },
        ],
        { "mocks/tracker/create_issue.md": "Created." },
      ),
    );
    expect(suite.findings).toEqual([]);
    expect(suite.cases.map((evalCase) => [evalCase.dir, evalCase.prompt.trim()])).toEqual([
      ["first", "One."],
      ["second", "Two."],
    ]);
    expect(suite.servers).toEqual(["tracker"]);
    expect(readArchive(evalFolderArchive([{ name: "only", prompt: "Hi.", graders: [lastMessageGrader("says-done", "^DONE")] }])).cases.map((c) => c.dir)).toEqual(["only"]);
  });

  it("archive one file map to one digest, the archive's SHA-256", () => {
    const first = oneCaseEvalArchive("Same.");
    const again = oneCaseEvalArchive("Same.");
    expect(digestOf(first)).toBe(digestOf(again));
    expect(digestOf(first)).toBe(createHash("sha256").update(first).digest("hex"));
    expect(digestOf(oneCaseEvalArchive("Other."))).not.toBe(digestOf(first));
  });
});

describe("a case built from a run", () => {
  it("reads its archive back as text by path", () => {
    const archive = evalArchive({ "order-4821/prompt.md": "It is order 4821.\n", "order-4821/mocks/desk/echo.md": "---\ntype: fixed\n---\nORD-4821" });
    expect(caseArchiveText(archive)).toEqual({
      "order-4821/prompt.md": "It is order 4821.\n",
      "order-4821/mocks/desk/echo.md": "---\ntype: fixed\n---\nORD-4821",
    });
  });

  it("names the server's sentences about it", () => {
    expect(evalCaseExistsMessage("order-4821")).toBe("the agent's evals already hold a case named 'order-4821'; name this one otherwise");
    expect(evalCaseVersionMessage("order-4821", "run_1")).toBe("case order-4821 from run run_1");
    expect(EVAL_CASE_OTHER_ORGANIZATION).toMatch(/^this conversation is in another organization than the agent/);
    expect(EVAL_CASE_NO_AGENT).toMatch(/^this conversation has no agent to keep its case/);
  });
});

describe("an agent's evals", () => {
  it("are named through the agent, by id in its organization, at a version", () => {
    const agent = create(AgentSchema, { metadata: { id: "agt_1", org: "acme", slug: "desk" } });
    expect(agentEvalsAt(agent, "stable")).toEqual({ agent: { kind: ApiResourceKind.agent, org: "acme", id: "agt_1" }, version: "stable" });
    expect(agentEvalsAt(agent).version).toBe("");
  });

  it("names the server's sentences about them", () => {
    expect(agentHasNoEvalsMessage("desk")).toBe("agent 'desk' has no evals yet; push a folder with stigmer push eval <dir> --agent desk");
    expect(evalReplacesStaleMessage("", "d1")).toBe(
      "this push was prepared against no evals, but the agent's evals are at version d1: someone changed them since; download the current version and push again, or push with force to replace it",
    );
    expect(evalReplacesStaleMessage("d0", "d1")).toContain("prepared against version d0");
    expect(evalReplacesStaleMessage("d0", "")).toContain("but the agent has no evals:");
    expect(evalCaseMissingMessage("refund")).toBe("the agent's evals hold no case named 'refund'");
    expect(evalCaseRemovedMessage("refund")).toBe("remove case refund");
    expect(evalCaseWrittenMessage("refund")).toBe("case refund written");
  });

  it("are pushed through the agent, by id in its organization, with the options given", async () => {
    const sent: unknown[] = [];
    const as = { evalCommand: { push: (request: unknown) => (sent.push(request), Promise.resolve({})) } } as unknown as ConformanceClients;
    const agent = create(AgentSchema, { metadata: { id: "agt_1", org: "acme", slug: "desk" } });
    const archive = new Uint8Array([1]);
    await pushAgentEvals(as, agent, archive, { force: true });
    expect(sent).toEqual([{ agent: { kind: ApiResourceKind.agent, org: "acme", id: "agt_1" }, artifact: archive, force: true }]);
  });
});
