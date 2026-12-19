// Command-level contract for an agent's evals' three verbs, `stigmer push
// eval <folder> --agent <agent>`, `stigmer download eval --agent <agent>
// [--version <tag|digest>]` and `stigmer get eval --agent <agent>`, against
// a real Connect backend over h2c that records every push and every read of
// the agent's evals and serves one stored archive.
//
// Push: the folder's archive (run output left out) reaches the server as
// the evals of the agent --agent names (a slug in the context organization,
// or an id), naming the version it read as `replaces` (empty when the agent
// had none) and no force; --tag is sent only when given, never the flag's
// `latest` default; --dry-run prints the reading and what the push would
// change and sends nothing, and says why it shows no change when the evals
// cannot be read or the agent is not there (a NotFound without the
// no-evals reason); a push that removes cases the evals hold is refused,
// naming them, the download and --force, and pushed with --force, which
// the request carries; a push the server refuses because the evals moved
// on (its EVALS_CHANGED reason) reads as the download or --force, and any
// other precondition as the server said it; a first push says the agent has no
// evals yet; --force on another kind is refused; a missing --agent, a
// `latest` tag, --visibility, a skill-only flag, a plugin folder and a
// folder where no case loads are refused before any call; the pushed
// version's message and the server's findings are printed. Download: the
// version --version names is resolved by the agent, its archive checked
// against its digest and unzipped into a new directory; a reference in
// place of --agent, no --agent, --agent on another kind, a non-empty
// directory, an output path that is a file and an archive that does not
// match its digest are refused, and an archive entry that would climb out
// of the directory is refused before anything is written. Get: the evals
// are read by the agent at the version named, printed whole as JSON, and
// drawn with their agent, cases and versions; a reference in place of
// --agent is refused.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createHttp2Server, type Http2Server, type ServerHttp2Session } from "node:http2";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError, type ConnectRouter } from "@connectrpc/connect";
import { connectNodeAdapter } from "@connectrpc/connect-node";
import { unzipSync, zipSync } from "fflate";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { ErrorInfoSchema } from "@stigmer/apis/google/rpc/error_details_pb";
import { AgentQueryController } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/query_pb";
import { EvalSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import { EvalCommandController } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/command_pb";
import {
  EvalArchiveSchema,
  ListEvalVersionsResponseSchema,
  type AgentEvalsRef,
  type PushEvalRequest,
} from "@stigmer/apis/ai/stigmer/agentic/eval/v1/io_pb";
import { EvalQueryController } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/query_pb";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ExitCode, UsageError } from "../../errors/index.js";
import { agentReference, extractArchive } from "../../resources/eval.js";
import { runCli, type TestHome, useTestHome } from "../__test-utils__/plugin-backend.js";

const JUDGE = "---\ntype: llm\n---\n\nPASS if the reply follows the refund policy.\n";
const CASES: Record<string, string> = {
  "refund/prompt.md": "Can I return shoes I bought last week?",
  "refund/graders/judge.md": JUDGE,
  "mocks/billing/refund.md": "Refunded.",
};

const encoder = new TextEncoder();
const STORED = zipSync(Object.fromEntries(Object.entries(CASES).map(([path, text]) => [path, encoder.encode(text)])));
const STORED_DIGEST = createHash("sha256").update(STORED).digest("hex");
const AGENT_ID = "agt_01support";

interface Backend {
  readonly port: number;
  readonly pushes: PushEvalRequest[];
  /** Every read of the agent's evals: getByAgent's, and the downloads'. */
  readonly reads: AgentEvalsRef[];
  /** What the inline download answers with. */
  archive: Uint8Array<ArrayBufferLike>;
  /** The current version as getByAgent lists it; "none" is the no-evals NotFound, "gone" an agent not there, "down" Unavailable. */
  head: { readonly cases: readonly string[]; readonly caseCount: number } | "none" | "gone" | "down";
  /** Whether a push that names a version is refused as no longer current. */
  moved: boolean;
  /** Whether a push is refused because the server has no transfer lane, a precondition that is not the evals moving on. */
  laneMissing: boolean;
  close(): Promise<void>;
}

async function startEvalBackend(): Promise<Backend> {
  const sessions = new Set<ServerHttp2Session>();
  const state = {
    pushes: [] as PushEvalRequest[],
    reads: [] as AgentEvalsRef[],
    archive: STORED as Uint8Array<ArrayBufferLike>,
    head: { cases: ["refund"], caseCount: 1 } as Backend["head"],
    moved: false,
    laneMissing: false,
  };
  const reasoned = (message: string, code: Code, reason: string, metadata: Record<string, string>) =>
    new ConnectError(message, code, undefined, [{ desc: ErrorInfoSchema, value: create(ErrorInfoSchema, { reason, domain: "stigmer.ai", metadata }) }]);
  const stored = () => {
    const head = state.head;
    if (head === "none") throw reasoned("the agent has no evals yet", Code.NotFound, "AGENT_HAS_NO_EVALS", { agent: AGENT_ID });
    if (head === "gone") throw new ConnectError("agent not found: support-desk", Code.NotFound);
    if (head === "down") throw new ConnectError("connection refused", Code.Unavailable);
    return create(EvalSchema, {
      metadata: { id: "evs_1", org: "acme", slug: "agt-01support-evals", version: { message: "first cases" } },
      spec: { tag: "stable", agentId: AGENT_ID },
      status: { digest: STORED_DIGEST, caseCount: head.caseCount, cases: head.cases.map((caseName) => ({ caseName, path: caseName })) },
    });
  };
  const routes = (router: ConnectRouter) => {
    router.service(EvalCommandController, {
      push: (req) => {
        state.pushes.push(req);
        if (state.laneMissing) {
          throw new ConnectError("eval artifact transfer lane is not configured on this server", Code.FailedPrecondition);
        }
        if (state.moved && !req.force) {
          throw reasoned(`replaces is not the current version: the current one is ${"c".repeat(64)}`, Code.FailedPrecondition, "EVALS_CHANGED", {
            current: "c".repeat(64),
          });
        }
        // A real server keeps the push's message on the version, and lists
        // the cases that do not load as findings.
        return create(EvalSchema, {
          metadata: { id: "evs_1", org: "acme", slug: "agt-01support-evals", version: { id: "b".repeat(64), message: req.message } },
          spec: { tag: req.tag, agentId: AGENT_ID },
          status: {
            digest: "b".repeat(64),
            caseCount: 1,
            findings:
              req.agent?.slug === "with-findings" ? [{ kind: "eval-case-invalid", path: "broken", message: "broken: the case has no graders" }] : [],
          },
        });
      },
    });
    router.service(EvalQueryController, {
      getByAgent: (req) => {
        state.reads.push(req);
        return stored();
      },
      listVersions: () =>
        create(ListEvalVersionsResponseSchema, {
          entries: [
            { digest: STORED_DIGEST, tag: "stable", isCurrent: true, message: "first cases", pushedBy: { displayName: "Ada" } },
            { digest: "d".repeat(64), message: "a draft" },
          ],
        }),
      // No transfer lane on this server: the CLI reads the archive inline.
      getDownloadUrl: () => {
        throw new ConnectError("eval artifact transfer lane is not configured on this server", Code.FailedPrecondition);
      },
      download: (req) => {
        state.reads.push(req);
        return create(EvalArchiveSchema, { artifact: state.archive, digest: STORED_DIGEST });
      },
    });
    router.service(AgentQueryController, {
      get: () => create(AgentSchema, { metadata: { id: AGENT_ID, org: "acme", slug: "support-desk", name: "Support desk" } }),
    });
  };
  const server: Http2Server = createHttp2Server(connectNodeAdapter({ routes }));
  server.on("session", (session) => {
    sessions.add(session);
    session.on("close", () => sessions.delete(session));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    port: (server.address() as AddressInfo).port,
    pushes: state.pushes,
    reads: state.reads,
    get archive() {
      return state.archive;
    },
    set archive(next: Uint8Array<ArrayBufferLike>) {
      state.archive = next;
    },
    get head() {
      return state.head;
    },
    set head(next: Backend["head"]) {
      state.head = next;
    },
    get moved() {
      return state.moved;
    },
    set moved(next: boolean) {
      state.moved = next;
    },
    get laneMissing() {
      return state.laneMissing;
    },
    set laneMissing(next: boolean) {
      state.laneMissing = next;
    },
    close: async () => {
      for (const session of sessions) session.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

let backend: Backend;
let home: TestHome;
let work: string;

beforeAll(async () => {
  backend = await startEvalBackend();
});

afterAll(async () => {
  await backend.close();
});

beforeEach(() => {
  backend.pushes.length = 0;
  backend.reads.length = 0;
  backend.archive = STORED;
  backend.head = { cases: ["refund"], caseCount: 1 };
  backend.moved = false;
  backend.laneMissing = false;
  home = useTestHome(backend.port);
  work = mkdtempSync(join(tmpdir(), "stigmer-eval-command-"));
});

afterEach(() => {
  home.restore();
  rmSync(work, { recursive: true, force: true });
});

/** An evals/ folder holding the cases, plus a run's output under results/. */
function evalsFolder(): string {
  const dir = join(work, "evals");
  for (const [path, text] of Object.entries({ ...CASES, "results/run-1/aggregate-result.json": "{}" })) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

describe("stigmer push eval", () => {
  it("pushes the folder as the evals of --agent in the context organization, naming the version it read and no tag it was not given", async () => {
    const outcome = await runCli(["push", "eval", evalsFolder(), "--agent", "support-desk", "-m", "9c2e4b7", "--json"]);
    expect(outcome.message).toBe("");
    expect(outcome.exitCode).toBe(ExitCode.Success);
    const pushed = backend.pushes[0]!;
    expect([pushed.agent?.org, pushed.agent?.slug, pushed.tag, pushed.message]).toEqual(["acme", "support-desk", "", "9c2e4b7"]);
    expect([pushed.replaces, pushed.force]).toEqual([STORED_DIGEST, false]);
    expect(backend.reads.map((read) => [read.agent?.org, read.agent?.slug])).toEqual([["acme", "support-desk"]]);
    expect(JSON.parse(outcome.stdout).message).toBe("Pushed support-desk's evals (1 case)");
  });

  it("names an agent by id as it is", async () => {
    const outcome = await runCli(["push", "eval", evalsFolder(), "--agent", AGENT_ID, "--json"]);
    expect(outcome.exitCode).toBe(ExitCode.Success);
    expect([backend.pushes[0]?.agent?.id, backend.pushes[0]?.agent?.slug]).toEqual([AGENT_ID, ""]);
  });

  it("sends --tag when given", async () => {
    const outcome = await runCli(["push", "eval", evalsFolder(), "--agent", "support-desk", "--tag", "stable", "--json"]);
    expect(outcome.exitCode).toBe(ExitCode.Success);
    expect(backend.pushes[0]?.tag).toBe("stable");
  });

  it("prints the reading on --dry-run and sends nothing; results/ is not part of it", async () => {
    const outcome = await runCli(["push", "eval", evalsFolder(), "--agent", "support-desk", "--dry-run", "--json"]);
    expect(outcome.exitCode).toBe(ExitCode.Success);
    expect(backend.pushes).toEqual([]);
    const payload = JSON.parse(outcome.stdout);
    expect(payload.message).toBe("Dry run: support-desk's evals would hold 1 case");
    expect(payload.data.agent).toBe("support-desk");
    expect(payload.data.cases).toEqual([{ name: "refund", path: "refund", tags: [] }]);
    expect(payload.data.mockServers).toEqual(["billing"]);
    expect(payload.data.findings).toEqual([]);
    expect(payload.data.change).toMatchObject({ exists: true, held: 1, holds: 1, removed: [], added: [] });
  });

  it("refuses a push that removes cases the evals hold, naming them, the download and --force, and sends nothing", async () => {
    backend.head = { cases: ["refund", "exchange", "late-delivery"], caseCount: 3 };
    const outcome = await runCli(["push", "eval", evalsFolder(), "--agent", "support-desk"]);
    expect(outcome.exitCode).toBe(ExitCode.Usage);
    expect(outcome.message).toContain("support-desk's evals hold 3 cases; this push holds 1: removes exchange, late-delivery");
    expect(outcome.message).toContain("push again with --force to remove them");
    expect(outcome.message).toContain("stigmer download eval --agent support-desk --output-dir <folder>");
    expect(backend.pushes).toEqual([]);
  });

  it("pushes a removal with --force, which the request carries, printing what it changed", async () => {
    backend.head = { cases: ["refund", "exchange"], caseCount: 2 };
    const outcome = await runCli(["push", "eval", evalsFolder(), "--agent", "support-desk", "--force", "--json"]);
    expect(outcome.exitCode).toBe(ExitCode.Success);
    expect(backend.pushes.map((pushed) => [pushed.replaces, pushed.force])).toEqual([[STORED_DIGEST, true]]);
    expect(JSON.parse(outcome.stdout).data.change).toMatchObject({ removed: ["exchange"], held: 2, holds: 1 });
  });

  it("shows a removal on --dry-run as needing --force, and a first push as the agent's first evals, replacing nothing", async () => {
    backend.head = { cases: ["exchange"], caseCount: 1 };
    const removal = await runCli(["push", "eval", evalsFolder(), "--agent", "support-desk", "--dry-run"]);
    expect(removal.exitCode).toBe(ExitCode.Success);
    const printed = removal.stdout + removal.stderr;
    expect(printed).toContain("support-desk's evals hold 1 case; this push holds 1: removes exchange; adds refund");
    expect(printed).toContain("needs --force");
    backend.head = "none";
    const first = await runCli(["push", "eval", evalsFolder(), "--agent", "support-desk", "--json"]);
    expect(first.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(first.stdout).data.change).toMatchObject({ exists: false, holds: 1, added: ["refund"] });
    expect(backend.pushes.map((pushed) => pushed.replaces)).toEqual([""]);
  });

  it("reads a refusal because the evals moved on after the push read them as the download or --force", async () => {
    backend.moved = true;
    const outcome = await runCli(["push", "eval", evalsFolder(), "--agent", "support-desk"]);
    expect(outcome.exitCode).toBe(ExitCode.Usage);
    expect(outcome.message).toContain(`support-desk's evals changed after this push read them: replaces is not the current version: the current one is ${"c".repeat(64)}`);
    expect(outcome.message).toContain("stigmer download eval --agent support-desk --output-dir <folder>");
    expect(outcome.message).toContain("or push again with --force to replace the current version");
    const forced = await runCli(["push", "eval", evalsFolder(), "--agent", "support-desk", "--force", "--json"]);
    expect(forced.exitCode).toBe(ExitCode.Success);
    expect(backend.pushes.map((pushed) => pushed.force)).toEqual([false, true]);
  });

  it("reads any other precondition of the push as the server said it, never as the evals having moved on", async () => {
    backend.laneMissing = true;
    const outcome = await runCli(["push", "eval", evalsFolder(), "--agent", "support-desk"]);
    expect(outcome.exitCode).not.toBe(ExitCode.Success);
    expect(outcome.message).toContain("eval artifact transfer lane is not configured on this server");
    expect(outcome.message).not.toContain("changed after this push read them");
    expect(outcome.message).not.toContain("--force");
  });

  it("prints the folder on --dry-run when the evals cannot be read, saying why it shows no change", async () => {
    backend.head = "down";
    const outcome = await runCli(["push", "eval", evalsFolder(), "--agent", "support-desk", "--dry-run", "--json"]);
    expect(outcome.exitCode).toBe(ExitCode.Success);
    const payload = JSON.parse(outcome.stdout);
    expect(payload.message).toBe("Dry run: support-desk's evals would hold 1 case");
    expect(payload.data.changeUnknown).toContain("the agent's evals could not be read");
    expect(backend.pushes).toEqual([]);
  });

  it("never reads an agent that is not there as one with no evals yet on --dry-run", async () => {
    backend.head = "gone";
    const outcome = await runCli(["push", "eval", evalsFolder(), "--agent", "support-desk", "--dry-run", "--json"]);
    expect(outcome.exitCode).toBe(ExitCode.Success);
    const payload = JSON.parse(outcome.stdout);
    expect(payload.data.changeUnknown).toContain("the agent's evals could not be read (agent not found: support-desk)");
    expect(outcome.stdout).not.toContain("has no evals yet");
    expect(backend.pushes).toEqual([]);
  });

  it("refuses --force on a push that is not an agent's evals'", async () => {
    const outcome = await runCli(["push", "skill", work, "--force"]);
    expect(outcome.exitCode).toBe(ExitCode.Usage);
    expect(outcome.message).toContain("--force replaces an agent's eval cases");
  });

  it.each([
    [["--json"], "push eval needs --agent <agent>"],
    [["--agent", "support-desk", "--tag", "latest"], "an eval's tag cannot be 'latest'"],
    [["--agent", "support-desk", "--visibility", "private"], "cannot be combined with: --visibility"],
    [["--agent", "support-desk", "--git-url", "https://example.com/r.git"], "cannot be combined with: --git-url"],
  ])("refuses %j before any call", async (flags, message) => {
    const outcome = await runCli(["push", "eval", evalsFolder(), ...flags]);
    expect(outcome.exitCode).toBe(ExitCode.Usage);
    expect(outcome.message).toContain(message);
    expect(backend.pushes).toEqual([]);
    expect(backend.reads).toEqual([]);
  });

  it("refuses a plugin folder, naming its evals/ folder", async () => {
    const plugin = join(work, "plugin");
    mkdirSync(join(plugin, ".claude-plugin"), { recursive: true });
    writeFileSync(join(plugin, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "p" }));
    const outcome = await runCli(["push", "eval", plugin, "--agent", "support-desk"]);
    expect(outcome.exitCode).toBe(ExitCode.Usage);
    expect(outcome.message).toContain(`push ${join(plugin, "evals")} instead`);
  });

  it.each([
    [["--archive", "x.zip"], "--archive"],
    [["--git-ref", "main"], "--git-ref"],
    [["--subdir", "evals"], "--subdir"],
  ])("refuses the skill-only flag %j", async (flags, named) => {
    const outcome = await runCli(["push", "eval", evalsFolder(), "--agent", "support-desk", ...flags]);
    expect(outcome.exitCode).toBe(ExitCode.Usage);
    expect(outcome.message).toContain(`cannot be combined with: ${named}`);
    expect(backend.pushes).toEqual([]);
  });

  it("prints the version's message and the cases the server could not load", async () => {
    const outcome = await runCli(["push", "eval", evalsFolder(), "--agent", "with-findings", "-m", "9c2e4b7", "--json"]);
    expect(outcome.exitCode).toBe(ExitCode.Success);
    const payload = JSON.parse(outcome.stdout);
    expect(payload.message).toBe("Pushed with-findings's evals (1 case) with 1 case finding");
    expect(payload.data.eval.metadata.version.message).toBe("9c2e4b7");
    expect(payload.data.eval.status.findings[0].message).toBe("broken: the case has no graders");
  });

  it("lists the findings of a folder whose other cases load on --dry-run", async () => {
    const dir = evalsFolder();
    mkdirSync(join(dir, "broken"));
    writeFileSync(join(dir, "broken", "prompt.md"), "No grader here.");
    const outcome = await runCli(["push", "eval", dir, "--agent", "support-desk", "--dry-run", "--json"]);
    expect(outcome.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(outcome.stdout).data.findings.map((f: { path: string }) => f.path)).toEqual(["broken"]);
    expect(backend.pushes).toEqual([]);
  });

  it("refuses a folder where no case loads, naming why, and one that holds no case", async () => {
    const broken = join(work, "broken-evals");
    mkdirSync(join(broken, "c"), { recursive: true });
    writeFileSync(join(broken, "c", "prompt.md"), "No grader here.");
    const noLoad = await runCli(["push", "eval", broken, "--agent", "support-desk"]);
    expect(noLoad.exitCode).toBe(ExitCode.Usage);
    expect(noLoad.message).toContain("no case in the folder loads, 1 problem found:\n  - c: ");

    const empty = join(work, "empty-evals");
    mkdirSync(empty);
    writeFileSync(join(empty, "README.md"), "notes");
    const none = await runCli(["push", "eval", empty, "--agent", "support-desk"]);
    expect(none.exitCode).toBe(ExitCode.Usage);
    expect(none.message).toContain("the folder holds no case");
    expect(backend.pushes).toEqual([]);
  });

  it("names the types that push for an unknown one", async () => {
    const outcome = await runCli(["push", "widget", work]);
    expect(outcome.exitCode).toBe(ExitCode.Usage);
    expect(outcome.message).toContain("Available types: skill, plugin, eval");
  });

  it("refuses --agent on another kind", async () => {
    const outcome = await runCli(["push", "skill", work, "--agent", "x"]);
    expect(outcome.exitCode).toBe(ExitCode.Usage);
    expect(outcome.message).toContain("--agent names the agent whose evals a push holds");
    const folder = join(work, "a-plugin");
    mkdirSync(join(folder, ".claude-plugin"), { recursive: true });
    writeFileSync(join(folder, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "p" }));
    const plugin = await runCli(["push", "plugin", folder, "--agent", "x"]);
    expect(plugin.exitCode).toBe(ExitCode.Usage);
    expect(plugin.message).toContain("--agent names the agent whose evals a push holds; a plugin takes its name from its own files");
  });
});

describe("stigmer download eval", () => {
  it("resolves the version named by the agent, checks the archive against its digest and unzips it into a new directory", async () => {
    const out = join(work, "copy");
    const outcome = await runCli(["download", "eval", "--agent", "support-desk", "--version", "stable", "--output-dir", out, "--json"]);
    expect(outcome.message).toBe("");
    expect(outcome.exitCode).toBe(ExitCode.Success);
    expect(backend.reads.map((read) => [read.agent?.org, read.agent?.slug, read.version])).toEqual([
      ["acme", "support-desk", "stable"],
      ["acme", "support-desk", STORED_DIGEST],
    ]);
    for (const [path, text] of Object.entries(CASES)) {
      expect(readFileSync(join(out, path), "utf8")).toBe(text);
    }
    expect(JSON.parse(outcome.stdout).data).toMatchObject({ agent: "support-desk", digest: STORED_DIGEST, tag: "stable", files: 3 });
  });

  it.each([
    [["download", "eval", "support-desk"], "an agent's evals are named by the agent: stigmer download eval --agent support-desk"],
    [["download", "eval"], "download eval needs --agent <agent>"],
    [["download", "session", "ses_1", "--agent", "support-desk"], "--agent applies to `download eval`"],
    [["download", "file"], "download file needs the file's reference"],
  ])("refuses %j before any call", async (args, message) => {
    const outcome = await runCli(args);
    expect(outcome.exitCode).toBe(ExitCode.Usage);
    expect(outcome.message).toContain(message);
    expect(backend.reads).toEqual([]);
  });

  it("refuses an output path that is a file", async () => {
    const out = join(work, "a-file");
    writeFileSync(out, "mine");
    const outcome = await runCli(["download", "eval", "--agent", "support-desk", "--output-dir", out]);
    expect(outcome.exitCode).toBe(ExitCode.Usage);
    expect(outcome.message).toContain("exists and is not a directory");
    expect(readFileSync(out, "utf8")).toBe("mine");
  });

  it("refuses a directory that is not empty", async () => {
    const out = join(work, "busy");
    mkdirSync(out);
    writeFileSync(join(out, "mine.txt"), "keep me");
    const outcome = await runCli(["download", "eval", "--agent", "support-desk", "--output-dir", out]);
    expect(outcome.exitCode).toBe(ExitCode.Usage);
    expect(outcome.message).toContain("is not empty");
    expect(readFileSync(join(out, "mine.txt"), "utf8")).toBe("keep me");
  });

  it("refuses an archive that does not match its digest, writing nothing", async () => {
    backend.archive = zipSync({ "refund/prompt.md": encoder.encode("Changed in flight.") });
    const out = join(work, "tampered");
    const outcome = await runCli(["download", "eval", "--agent", "support-desk", "--output-dir", out]);
    expect(outcome.exitCode).not.toBe(ExitCode.Success);
    expect(outcome.message).toContain("does not match its digest");
    expect(existsSync(join(out, "refund"))).toBe(false);
  });
});

describe("stigmer get eval", () => {
  it("reads the evals by the agent at the version named and prints them whole as JSON", async () => {
    const outcome = await runCli(["get", "eval", "--agent", "support-desk", "--version", "stable", "-o", "json"]);
    expect(outcome.message).toBe("");
    expect(outcome.exitCode).toBe(ExitCode.Success);
    expect(backend.reads.map((read) => [read.agent?.org, read.agent?.slug, read.version])).toEqual([["acme", "support-desk", "stable"]]);
    expect(JSON.parse(outcome.stdout)).toMatchObject({ spec: { tag: "stable", agent_id: AGENT_ID }, status: { digest: STORED_DIGEST } });
  });

  it("draws the evals with their agent, cases and versions", async () => {
    const outcome = await runCli(["get", "eval", "--agent", "support-desk"]);
    expect(outcome.exitCode).toBe(ExitCode.Success);
    expect(outcome.stdout).toContain("Support desk's evals");
    expect(outcome.stdout).toMatch(/^ {2}refund$/m);
    expect(outcome.stdout).toContain(`${STORED_DIGEST.slice(0, 12)} (current)`);
    expect(outcome.stdout).toContain("a draft");
  });

  it.each([
    [["get", "eval", "support-desk"], "an agent's evals are named by the agent: stigmer get eval --agent support-desk"],
    [["get", "eval"], "get eval needs --agent <agent>"],
    [["get", "agent", "x", "--agent", "y"], "--agent applies to `get eval`"],
    [["get", "eval", "--agent", "support-desk", "--version-history"], "--version-history shows an agent's history"],
    [["get", "agent"], "get agent needs the agent's reference"],
  ])("refuses %j before any call", async (args, message) => {
    const outcome = await runCli(args);
    expect(outcome.exitCode).toBe(ExitCode.Usage);
    expect(outcome.message).toContain(message);
    expect(backend.reads).toEqual([]);
  });
});

describe("agentReference", () => {
  it("refuses a blank agent before reading anything", async () => {
    const untouched = {} as Parameters<typeof agentReference>[0];
    await expect(agentReference(untouched, "  ", "acme", [])).rejects.toThrow(UsageError);
    await expect(agentReference(untouched, "  ", "acme", [])).rejects.toThrow("--agent names the agent whose evals these are");
  });
});

describe("extractArchive", () => {
  it("writes the files and passes over the archive's directory entries", () => {
    const out = join(work, "with-dirs");
    const archive = zipSync({ "empty-dir": {}, "refund/prompt.md": encoder.encode("Hi.") });
    expect(Object.keys(unzipSync(archive))).toContain("empty-dir/");
    expect(extractArchive(archive, out)).toBe(1);
    expect(readFileSync(join(out, "refund", "prompt.md"), "utf8")).toBe("Hi.");
  });

  it.each([["../outside.md"], ["a/../../outside.md"], ["/etc/evil.md"], ["x/.."]])(
    "refuses an entry %j that would land outside the directory, before writing anything",
    (name) => {
      const out = join(work, "target");
      mkdirSync(out);
      const archive = zipSync({ "ok.md": encoder.encode("fine"), [name]: encoder.encode("escaped") });
      expect(() => extractArchive(archive, out)).toThrow(/nothing was written/);
      expect(existsSync(join(out, "ok.md"))).toBe(false);
      expect(existsSync(join(work, "outside.md"))).toBe(false);
    },
  );
});
