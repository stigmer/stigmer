// Conformance suite for the Eval domain.
// Domain: agentic / eval — an agent's test cases: every agent keeps one set
// of evals, an evals/ folder in Claude Code's plugin-eval format pushed
// whole through the agent and versioned by the archive's digest. The
// contract pinned here, on every edition:
//   - a push naming the agent makes its evals, linked to it, with their
//     cases, their tags and the servers their mocks stand in for in their
//     status; get answers them by the id eval runs stamp;
//   - a re-push of the same bytes returns them unchanged; a re-push naming
//     a tag moves the tag and adds no version; a changed folder is a second
//     version, with its message, in the history;
//   - a push names the version it was prepared against: one prepared
//     against another version than the current one (or against none when
//     the agent has evals) is refused FAILED_PRECONDITION naming both, and
//     the same push forced is stored;
//   - getByAgent reads them at their head, by tag and by digest; an agent
//     with no evals answers NotFound saying so;
//   - a download, inline and over the transfer lane, is the bytes that were
//     pushed, at the head and at an older version; a push staged through an
//     upload URL is the same version as an inline one;
//   - addCase writes a case from fields (the question as its prompt, which
//     lists no tools, and the PASS and FAIL lines as its rubric) onto the
//     agent's evals as a new version, makes them on their first case, and
//     refuses a case name they hold;
//   - removeCase writes a version without the case, refuses a case they do
//     not hold, and removing the last case leaves a version with no case,
//     the history kept;
//   - the agent's delete removes its evals;
//   - an archive that is not a zip, a folder where no case loads, the tag
//     `latest` and a push naming no agent are refused before any write;
//   - the runner's door to its run's eval case answers no person, by link
//     or inline: a signed-in person's own credential is refused.
//
// Out of scope here: who may push, read and download (the evals cells of
// role-enforcement.conformance.test.ts, on the enforcing lane), a case
// added from a run (eval-case-from-run.conformance.test.ts and its
// execution twin), and running the evals (the eval run suites).
import { Code } from "@connectrpc/connect";
import { unzipSync } from "fflate";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { expectGrpcCode } from "../contract/errors";
import type { ConformanceClients } from "../harness/clients";
import { FixtureTracker } from "../harness/fixtures";
import { makeAgent } from "../support/agents";
import { lastMessageGrader } from "../support/eval-runs";
import {
  agentEvalsAt,
  agentHasNoEvalsMessage,
  agentRefOfAgent,
  digestOf,
  evalArchive,
  evalCaseExistsMessage,
  evalCaseMissingMessage,
  evalCaseRemovedMessage,
  evalCaseWrittenMessage,
  evalFolderArchive,
  evalReplacesStaleMessage,
  oneCaseEvalArchive,
  pushAgentEvals,
  type AgentEvalsPushOptions,
  WORKING_AGENT_EVAL_CASES,
  workingAgentEvalFiles,
} from "../support/evals";
import { uniqueName } from "../support/naming";
import { createTarget, type TargetProfile } from "../targets";
import type { TenancyContext } from "../targets/target";

let target: TargetProfile;
let clients: ConformanceClients;
let tenancy: TenancyContext;
const fixtures = new FixtureTracker();

beforeAll(async () => {
  target = createTarget();
  await target.setup();
  clients = target.clients();
  tenancy = await target.provisionTenancy();
});

afterEach(async () => {
  await fixtures.cleanup();
});

afterAll(async () => {
  if (tenancy !== undefined) {
    await target.cleanupTenancy(tenancy);
  }
  await target?.teardown();
});

/** An agent in the file's tenancy, deleted (with its evals) at the end of the test. */
async function newAgent(prefix = "evs-agent"): Promise<Agent> {
  const agent = await clients.agentCommand.create(makeAgent({ org: tenancy.org, name: uniqueName(prefix) }));
  fixtures.defer(() =>
    clients.agentCommand.delete({ value: agent.metadata!.id }).then(
      () => undefined,
      () => undefined,
    ),
  );
  return agent;
}

function push(agent: Agent, archive: Uint8Array, opts: AgentEvalsPushOptions = {}) {
  return pushAgentEvals(clients, agent, archive, opts);
}

/** The working agent's folder, with one case's notes changed when `change` is given. */
function workingAgentArchive(change?: string): Uint8Array {
  const files = workingAgentEvalFiles();
  if (change !== undefined) {
    files["repo-question/notes.md"] = new TextEncoder().encode(change);
  }
  return evalArchive(files);
}

describe("Eval conformance — push and versions", () => {
  it("[rpc:EvalCommandController.push] [rpc:EvalQueryController.get] pushes the working agent's evals/ folder as the agent's evals: their cases, their tags and their mocked servers", async () => {
    const agent = await newAgent();
    const archive = workingAgentArchive();
    const pushed = await push(agent, archive, { message: "first push" });

    expect(pushed.kind).toBe("Eval");
    expect(pushed.metadata?.id).toMatch(/^evs_/);
    expect(pushed.metadata?.org).toBe(tenancy.org);
    expect(pushed.metadata?.name).toBe("Evals");
    expect(pushed.spec?.agentId).toBe(agent.metadata!.id);
    expect(pushed.metadata?.version?.id).toBe(digestOf(archive));
    expect(pushed.metadata?.version?.message).toBe("first push");
    const status = pushed.status!;
    expect(status.digest).toBe(digestOf(archive));
    expect(status.caseCount).toBe(WORKING_AGENT_EVAL_CASES.length);
    expect(status.cases.map((c) => c.caseName)).toEqual([...WORKING_AGENT_EVAL_CASES]);
    expect(status.caseTags).toEqual(["quality"]);
    expect(status.findings).toEqual([]);
    expect(status.mockServers).toEqual(["orders-api"]);

    const got = await clients.evalQuery.get({ value: pushed.metadata!.id });
    expect(got.status?.digest).toBe(status.digest);
    expect(got.spec?.agentId).toBe(agent.metadata!.id);
  });

  it("[rpc:EvalCommandController.push] [rpc:EvalQueryController.listVersions] returns the evals unchanged for the same bytes, moves a tag without a version, and records a changed folder as a second version", async () => {
    const agent = await newAgent();
    const v1 = workingAgentArchive();
    const first = await push(agent, v1, { message: "v1" });

    const again = await push(agent, v1, { replaces: digestOf(v1), message: "ignored" });
    expect(again).toEqual(first);

    const tagged = await push(agent, v1, { replaces: digestOf(v1), tag: "stable" });
    expect(tagged.spec?.tag).toBe("stable");
    expect(tagged.status?.digest).toBe(digestOf(v1));
    expect((await clients.evalQuery.listVersions({ agent: agentRefOfAgent(agent) })).entries).toHaveLength(1);

    const v2 = workingAgentArchive("a note beside the case");
    const second = await push(agent, v2, { replaces: digestOf(v1), message: "v2" });
    expect(second.metadata?.id).toBe(first.metadata?.id);
    expect(second.status?.digest).toBe(digestOf(v2));
    expect(second.metadata?.version?.previousVersionId).toBe(digestOf(v1));

    const history = await clients.evalQuery.listVersions({ agent: agentRefOfAgent(agent) });
    expect(history.entries.map((e) => [e.digest, e.tag, e.isCurrent, e.message])).toEqual([
      [digestOf(v2), "", true, "v2"],
      [digestOf(v1), "stable", false, "v1"],
    ]);
  });

  it("[rpc:EvalCommandController.push] refuses a push prepared against another version than the current one, naming both, and stores it forced", async () => {
    const agent = await newAgent();
    const v1 = oneCaseEvalArchive("What is the refund window?");
    await push(agent, v1);
    const v2 = oneCaseEvalArchive("What is the returns window?");
    await push(agent, v2, { replaces: digestOf(v1) });

    const stale = await expectGrpcCode(
      () => push(agent, oneCaseEvalArchive("Prepared against v1."), { replaces: digestOf(v1) }),
      Code.FailedPrecondition,
      "a push prepared against an older version",
    );
    expect(stale.rawMessage).toBe(evalReplacesStaleMessage(digestOf(v1), digestOf(v2)));
    const blind = await expectGrpcCode(
      () => push(agent, oneCaseEvalArchive("Prepared against nothing.")),
      Code.FailedPrecondition,
      "a push prepared against no evals, onto an agent that has them",
    );
    expect(blind.rawMessage).toBe(evalReplacesStaleMessage("", digestOf(v2)));
    expect((await clients.evalQuery.getByAgent(agentEvalsAt(agent))).status?.digest, "nothing was written").toBe(digestOf(v2));

    const v3 = oneCaseEvalArchive("Forced over v2.");
    const forced = await push(agent, v3, { replaces: digestOf(v1), force: true });
    expect(forced.status?.digest).toBe(digestOf(v3));
    expect(forced.metadata?.version?.previousVersionId).toBe(digestOf(v2));
  });

  it("[rpc:EvalQueryController.getByAgent] reads the agent's evals at their head, by tag and by digest; an agent with none answers NotFound saying so", async () => {
    const agent = await newAgent();
    const empty = await expectGrpcCode(
      () => clients.evalQuery.getByAgent(agentEvalsAt(agent)),
      Code.NotFound,
      "getByAgent of an agent with no evals",
    );
    expect(empty.rawMessage).toContain(agentHasNoEvalsMessage(agent.metadata!.slug));

    const v1 = oneCaseEvalArchive("What does the refund policy say?");
    const v2 = oneCaseEvalArchive("What does the returns policy say?");
    await push(agent, v1, { tag: "stable" });
    await push(agent, v2, { replaces: digestOf(v1) });

    expect((await clients.evalQuery.getByAgent(agentEvalsAt(agent))).status?.digest).toBe(digestOf(v2));
    const byTag = await clients.evalQuery.getByAgent(agentEvalsAt(agent, "stable"));
    expect(byTag.status?.digest).toBe(digestOf(v1));
    expect(byTag.spec?.tag).toBe("stable");
    expect((await clients.evalQuery.getByAgent(agentEvalsAt(agent, digestOf(v2)))).status?.digest).toBe(digestOf(v2));
    await expectGrpcCode(
      () => clients.evalQuery.getByAgent(agentEvalsAt(agent, "0".repeat(64))),
      Code.NotFound,
      "getByAgent at a digest the evals never held",
    );
  });
});

describe("Eval conformance — downloads", () => {
  it("[rpc:EvalQueryController.download] returns the bytes that were pushed, at the head and at an older digest", async () => {
    const agent = await newAgent();
    const v1 = workingAgentArchive();
    const v2 = workingAgentArchive("changed");
    await push(agent, v1);
    await push(agent, v2, { replaces: digestOf(v1) });

    const head = await clients.evalQuery.download(agentEvalsAt(agent));
    expect(head.digest).toBe(digestOf(v2));
    expect(Buffer.from(head.artifact).equals(Buffer.from(v2)), "the head's archive verbatim").toBe(true);
    const old = await clients.evalQuery.download(agentEvalsAt(agent, digestOf(v1)));
    expect(old.digest).toBe(digestOf(v1));
    expect(Buffer.from(old.artifact).equals(Buffer.from(v1)), "the older version's archive verbatim").toBe(true);
    const none = await newAgent("evs-none");
    await expectGrpcCode(
      () => clients.evalQuery.download(agentEvalsAt(none)),
      Code.NotFound,
      "download of an agent's evals when it has none",
    );
  });

  it("[rpc:EvalQueryController.getDownloadUrl] serves a version's bytes over the transfer lane", async (ctx) => {
    if (!target.capabilities.skillArtifactTransferLane) return ctx.skip();
    const agent = await newAgent();
    const v1 = workingAgentArchive();
    await push(agent, v1, { tag: "stable" });
    await push(agent, workingAgentArchive("later"), { replaces: digestOf(v1) });

    const minted = await clients.evalQuery.getDownloadUrl(agentEvalsAt(agent, "stable"));
    expect(minted.digest).toBe(digestOf(v1));
    expect(minted.sizeBytes).toBe(BigInt(v1.length));
    const response = await fetch(minted.url);
    expect(response.ok, `download GET succeeds (HTTP ${response.status})`).toBe(true);
    expect(Buffer.from(await response.arrayBuffer()).equals(Buffer.from(v1)), "the tagged version verbatim").toBe(true);
  });

  it("[rpc:EvalCommandController.createArtifactUploadUrl] [rpc:EvalCommandController.push] stores a staged push exactly as an inline one", async (ctx) => {
    if (!target.capabilities.skillArtifactTransferLane) return ctx.skip();
    const agent = await newAgent();
    const archive = workingAgentArchive();
    const minted = await clients.evalCommand.createArtifactUploadUrl({
      agent: agentRefOfAgent(agent),
      sizeBytes: BigInt(archive.length),
    });
    expect(minted.url).toMatch(/^https?:\/\//);
    expect(minted.artifactUploadRef).not.toBe("");
    const put = await fetch(minted.url, {
      method: "PUT",
      body: Buffer.from(archive),
      headers: { "content-type": "application/zip" },
    });
    expect(put.ok, `staging PUT succeeds (HTTP ${put.status})`).toBe(true);

    const staged = await clients.evalCommand.push({ agent: agentRefOfAgent(agent), artifactUploadRef: minted.artifactUploadRef });
    expect(staged.status?.digest).toBe(digestOf(archive));
    // Content addressing must not care how the bytes travelled.
    const inline = await push(agent, archive, { replaces: digestOf(archive) });
    expect(inline).toEqual(staged);
  });
});

describe("Eval conformance — writing a case", () => {
  const written = {
    prompt: "Write release notes for the rename.",
    passWhen: "names the renamed flag",
    failWhen: "invents a flag",
  };

  it("[rpc:EvalCommandController.addCase] makes the agent's evals on their first case: the question as a prompt listing no tools, and the rubric", async () => {
    const agent = await newAgent();
    const made = await clients.evalCommand.addCase({ agent: agentRefOfAgent(agent), ...written });
    const caseName = "write-release-notes-for-the-rename";
    expect(made.spec?.agentId).toBe(agent.metadata?.id);
    expect(made.status?.cases.map((c) => c.caseName)).toEqual([caseName]);
    expect(made.metadata?.version?.message).toBe(evalCaseWrittenMessage(caseName));

    const archive = await clients.evalQuery.download({ agent: agentRefOfAgent(agent) });
    const decoder = new TextDecoder();
    const files = Object.fromEntries(Object.entries(unzipSync(archive.artifact)).map(([path, bytes]) => [path, decoder.decode(bytes)]));
    expect(files).toEqual({
      [`${caseName}/prompt.md`]: "---\n---\nWrite release notes for the rename.\n",
      [`${caseName}/graders/criteria.md`]:
        "---\ntype: llm\n---\n\nPASS if the response does this: names the renamed flag.\nFAIL if the response does this: invents a flag.\n",
    });
  });

  it("[rpc:EvalCommandController.addCase] adds onto the current version and refuses a case name the evals hold", async () => {
    const agent = await newAgent();
    const one = evalFolderArchive([{ name: "first", prompt: "Write release notes for the dropped flag.", graders: [lastMessageGrader("says-done", "DONE")] }]);
    await push(agent, one);

    const added = await clients.evalCommand.addCase({ agent: agentRefOfAgent(agent), ...written, caseName: "second" });
    expect(added.status?.cases.map((c) => c.caseName).sort()).toEqual(["first", "second"]);
    expect(added.metadata?.version?.previousVersionId).toBe(digestOf(one));

    const taken = await expectGrpcCode(
      () => clients.evalCommand.addCase({ agent: agentRefOfAgent(agent), ...written, caseName: "first" }),
      Code.AlreadyExists,
      "writing a case under a name the evals hold",
    );
    expect(taken.rawMessage).toContain(evalCaseExistsMessage("first"));
  });
});

describe("Eval conformance — removing a case", () => {
  const graders = [lastMessageGrader("says-done", "DONE")];

  it("[rpc:EvalCommandController.removeCase] writes a version without the case, refuses a case the evals do not hold, and leaves a version with no case when the last goes", async () => {
    const agent = await newAgent();
    const two = evalFolderArchive([
      { name: "first", prompt: "Write release notes for the rename.", graders },
      { name: "second", prompt: "Write release notes for the dropped flag.", graders },
    ]);
    await push(agent, two);

    const one = await clients.evalCommand.removeCase({ agent: agentRefOfAgent(agent), caseName: "first" });
    expect(one.status?.cases.map((c) => c.caseName)).toEqual(["second"]);
    expect(one.metadata?.version?.message).toBe(evalCaseRemovedMessage("first"));
    expect(one.metadata?.version?.previousVersionId).toBe(digestOf(two));

    const missing = await expectGrpcCode(
      () => clients.evalCommand.removeCase({ agent: agentRefOfAgent(agent), caseName: "first" }),
      Code.NotFound,
      "removing a case the evals no longer hold",
    );
    expect(missing.rawMessage).toContain(evalCaseMissingMessage("first"));

    const none = await clients.evalCommand.removeCase({ agent: agentRefOfAgent(agent), caseName: "second", message: "start over" });
    expect(none.status?.caseCount).toBe(0);
    expect(none.status?.cases).toEqual([]);
    expect(none.metadata?.version?.message).toBe("start over");
    const history = await clients.evalQuery.listVersions({ agent: agentRefOfAgent(agent) });
    expect(history.entries.map((e) => e.isCurrent)).toEqual([true, false, false]);
    expect(history.entries.at(-1)?.digest, "the history is kept").toBe(digestOf(two));
  });

  it("[rpc:EvalCommandController.removeCase] answers NotFound for an agent with no evals", async () => {
    const agent = await newAgent();
    await expectGrpcCode(
      () => clients.evalCommand.removeCase({ agent: agentRefOfAgent(agent), caseName: "first" }),
      Code.NotFound,
      "removing a case from an agent with no evals",
    );
  });
});

describe("Eval conformance — the agent's delete", () => {
  it("[rpc:AgentCommandController.delete] removes the agent's evals; a read by their id then answers NotFound", async () => {
    const agent = await clients.agentCommand.create(makeAgent({ org: tenancy.org, name: uniqueName("evs-gone") }));
    const pushed = await push(agent, oneCaseEvalArchive("Gone soon."));
    await clients.agentCommand.delete({ value: agent.metadata!.id });
    await expectGrpcCode(() => clients.evalQuery.get({ value: pushed.metadata!.id }), Code.NotFound, "get after the agent's delete");
  });
});

describe("Eval conformance — the runner's door", () => {
  it("[rpc:RunEvalCaseController.getArchiveDownloadUrl] [rpc:RunEvalCaseController.getArchive] a person's own credential is no runner's: a run's eval case is refused, by link and inline", async () => {
    const link = await expectGrpcCode(
      () => clients.runEvalCase.getArchiveDownloadUrl({ runId: "run_01conformancenotarunner" }),
      Code.PermissionDenied,
      "an eval case link with a signed-in person's credential",
    );
    expect(link.rawMessage).toBe("only the runner acting for this run may fetch its eval case");
    const inline = await expectGrpcCode(
      () => clients.runEvalCase.getArchive({ runId: "run_01conformancenotarunner" }),
      Code.PermissionDenied,
      "an eval case inline with a signed-in person's credential",
    );
    expect(inline.rawMessage).toBe("only the runner acting for this run may fetch its eval case");
  });
});

describe("Eval conformance — refusals before any write", () => {
  it("refuses bytes that are not an archive, a folder where no case loads, the tag latest and a push naming no agent", async () => {
    const agent = await newAgent();
    await expectGrpcCode(
      () => push(agent, new TextEncoder().encode("not a zip")),
      Code.InvalidArgument,
      "not a zip",
    );
    const caseless = await expectGrpcCode(
      () => push(agent, evalArchive({ "c/prompt.md": "No grader." })),
      Code.InvalidArgument,
      "a folder where no case loads",
    );
    expect(caseless.rawMessage).toContain("no case in the folder loads");
    await expectGrpcCode(
      () => push(agent, oneCaseEvalArchive("Tagged."), { tag: "latest" }),
      Code.InvalidArgument,
      "the tag latest",
    );
    await expectGrpcCode(
      () => clients.evalCommand.push({ artifact: oneCaseEvalArchive("Whose?") }),
      Code.InvalidArgument,
      "a push naming no agent",
    );
    await expectGrpcCode(() => clients.evalQuery.getByAgent(agentEvalsAt(agent)), Code.NotFound, "nothing was written");
  });
});
