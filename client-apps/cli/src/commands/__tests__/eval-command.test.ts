// Command-level contract for an eval's two file verbs, `stigmer push eval
// <folder> --name <slug>` and `stigmer download eval <ref>[@<version>]`,
// against a real Connect backend over h2c that records every push and
// serves one stored archive.
//
// Push: the folder's archive (run output left out) reaches the server under
// the slug --name gives, into the context organization; --tag is sent only
// when given, never the flag's `latest` default; --dry-run prints the
// reading and what the push would change and sends nothing, and says why it
// shows no change when the eval cannot be read; a push that removes cases
// the eval holds is refused, naming them and --force, and pushed with
// --force; a first push says the eval is new; --force on another kind is
// refused; a missing --name, a `latest` tag, a
// child-organization level, a skill-only flag, a plugin folder and a folder
// where no case loads are refused before any call; the pushed version's
// message and the server's findings are printed. Download: the version the reference names is
// resolved, its archive checked against its digest and unzipped into a new
// directory; a non-empty directory and an archive that does not match its
// digest are refused, and an archive entry that would climb out of the
// directory is refused before anything is written; a reference with an
// empty version and an output path that is a file are refused.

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
import { EvalSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import { EvalCommandController } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/command_pb";
import { EvalArchiveSchema, type PushEvalRequest } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/io_pb";
import { EvalQueryController } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/query_pb";
import type { ApiResourceReference } from "@stigmer/apis/ai/stigmer/commons/apiresource/io_pb";
import { ApiResourceVisibility } from "@stigmer/apis/ai/stigmer/commons/apiresource/enum_pb";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ExitCode } from "../../errors/index.js";
import { extractArchive } from "../../resources/eval.js";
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

interface Backend {
  readonly port: number;
  readonly pushes: PushEvalRequest[];
  readonly references: ApiResourceReference[];
  /** What the inline download answers with. */
  archive: Uint8Array<ArrayBufferLike>;
  /** The eval's current version as getByReference lists it; "none" is NotFound, "down" Unavailable. */
  head: { readonly cases: readonly string[]; readonly caseCount: number } | "none" | "down";
  close(): Promise<void>;
}

async function startEvalBackend(): Promise<Backend> {
  const sessions = new Set<ServerHttp2Session>();
  const state = {
    pushes: [] as PushEvalRequest[],
    references: [] as ApiResourceReference[],
    archive: STORED as Uint8Array<ArrayBufferLike>,
    head: { cases: ["refund"], caseCount: 1 } as Backend["head"],
  };
  const stored = () => {
    const head = state.head;
    if (head === "none") throw new ConnectError("eval not found", Code.NotFound);
    if (head === "down") throw new ConnectError("connection refused", Code.Unavailable);
    return create(EvalSchema, {
      metadata: { id: "evs_1", org: "acme", slug: "support" },
      spec: { tag: "stable" },
      status: { digest: STORED_DIGEST, caseCount: head.caseCount, cases: head.cases.map((caseName) => ({ caseName })) },
    });
  };
  const routes = (router: ConnectRouter) => {
    router.service(EvalCommandController, {
      push: (req) => {
        state.pushes.push(req);
        // A real server keeps the push's message on the version, and lists
        // the cases that do not load as findings.
        return create(EvalSchema, {
          metadata: {
            id: "evs_1",
            org: "acme",
            slug: req.slug,
            visibility: ApiResourceVisibility.visibility_org,
            version: { id: "b".repeat(64), message: req.message },
          },
          spec: { tag: req.tag },
          status: {
            digest: "b".repeat(64),
            caseCount: 1,
            findings: req.slug === "with-findings" ? [{ kind: "eval-case-invalid", path: "broken", message: "broken: the case has no graders" }] : [],
          },
        });
      },
    });
    router.service(EvalQueryController, {
      getByReference: (ref) => {
        state.references.push(ref);
        return stored();
      },
      // No transfer lane on this server: the CLI reads the archive inline.
      getDownloadUrl: () => {
        throw new ConnectError("eval artifact transfer lane is not configured on this server", Code.FailedPrecondition);
      },
      download: () => create(EvalArchiveSchema, { artifact: state.archive, digest: STORED_DIGEST }),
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
    references: state.references,
    get archive() {
      return state.archive;
    },
    get head() {
      return state.head;
    },
    set head(next: Backend["head"]) {
      state.head = next;
    },
    set archive(next: Uint8Array<ArrayBufferLike>) {
      state.archive = next;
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
  backend.references.length = 0;
  backend.archive = STORED;
  backend.head = { cases: ["refund"], caseCount: 1 };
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
  it("pushes the folder under --name into the context organization, sending no tag it was not given", async () => {
    const outcome = await runCli(["push", "eval", evalsFolder(), "--name", "support", "-m", "9c2e4b7", "--json"]);
    expect(outcome.message).toBe("");
    expect(outcome.exitCode).toBe(ExitCode.Success);
    const pushed = backend.pushes[0]!;
    expect([pushed.org, pushed.slug, pushed.tag, pushed.message]).toEqual(["acme", "support", "", "9c2e4b7"]);
    expect(pushed.visibility).toBe(ApiResourceVisibility.api_resource_visibility_unspecified);
    expect(JSON.parse(outcome.stdout).message).toBe("Pushed eval 'support' (1 case)");
  });

  it("sends --tag and --visibility when given", async () => {
    const outcome = await runCli(["push", "eval", evalsFolder(), "--name", "support", "--tag", "stable", "--visibility", "private", "--json"]);
    expect(outcome.exitCode).toBe(ExitCode.Success);
    expect(backend.pushes[0]?.tag).toBe("stable");
    expect(backend.pushes[0]?.visibility).toBe(ApiResourceVisibility.visibility_private);
  });

  it("prints the reading on --dry-run and sends nothing; results/ is not part of it", async () => {
    const outcome = await runCli(["push", "eval", evalsFolder(), "--name", "support", "--dry-run", "--json"]);
    expect(outcome.exitCode).toBe(ExitCode.Success);
    expect(backend.pushes).toEqual([]);
    const payload = JSON.parse(outcome.stdout);
    expect(payload.message).toBe("Dry run: eval 'support' would hold 1 case");
    expect(payload.data.cases).toEqual([{ name: "refund", path: "refund", tags: [] }]);
    expect(payload.data.mockServers).toEqual(["billing"]);
    expect(payload.data.findings).toEqual([]);
    expect(payload.data.change).toMatchObject({ exists: true, held: 1, holds: 1, removed: [], added: [] });
  });

  it("refuses a push that removes cases the eval holds, naming them and --force, and sends nothing", async () => {
    backend.head = { cases: ["refund", "exchange", "late-delivery"], caseCount: 3 };
    const outcome = await runCli(["push", "eval", evalsFolder(), "--name", "support"]);
    expect(outcome.exitCode).toBe(ExitCode.Usage);
    expect(outcome.message).toContain("eval 'support' holds 3 cases; this push holds 1: removes exchange, late-delivery");
    expect(outcome.message).toContain("push again with --force to remove them");
    expect(outcome.message).toContain("stigmer download eval support");
    expect(backend.pushes).toEqual([]);
  });

  it("pushes a removal with --force, printing what it changed", async () => {
    backend.head = { cases: ["refund", "exchange"], caseCount: 2 };
    const outcome = await runCli(["push", "eval", evalsFolder(), "--name", "support", "--force", "--json"]);
    expect(outcome.exitCode).toBe(ExitCode.Success);
    expect(backend.pushes).toHaveLength(1);
    expect(JSON.parse(outcome.stdout).data.change).toMatchObject({ removed: ["exchange"], held: 2, holds: 1 });
  });

  it("shows a removal on --dry-run as needing --force, and a first push as a new eval", async () => {
    backend.head = { cases: ["exchange"], caseCount: 1 };
    const removal = await runCli(["push", "eval", evalsFolder(), "--name", "support", "--dry-run"]);
    expect(removal.exitCode).toBe(ExitCode.Success);
    const printed = removal.stdout + removal.stderr;
    expect(printed).toContain("eval 'support' holds 1 case; this push holds 1: removes exchange; adds refund");
    expect(printed).toContain("needs --force");
    backend.head = "none";
    const first = await runCli(["push", "eval", evalsFolder(), "--name", "support", "--json"]);
    expect(first.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(first.stdout).data.change).toMatchObject({ exists: false, holds: 1, added: ["refund"] });
  });

  it("prints the folder on --dry-run when the eval cannot be read, saying why it shows no change", async () => {
    backend.head = "down";
    const outcome = await runCli(["push", "eval", evalsFolder(), "--name", "support", "--dry-run", "--json"]);
    expect(outcome.exitCode).toBe(ExitCode.Success);
    const payload = JSON.parse(outcome.stdout);
    expect(payload.message).toBe("Dry run: eval 'support' would hold 1 case");
    expect(payload.data.changeUnknown).toContain("the eval could not be read");
    expect(backend.pushes).toEqual([]);
  });

  it("refuses --force on a push that is not an eval's", async () => {
    const outcome = await runCli(["push", "skill", work, "--force"]);
    expect(outcome.exitCode).toBe(ExitCode.Usage);
    expect(outcome.message).toContain("--force removes an eval's cases");
  });

  it.each([
    [["--json"], "push eval needs --name <slug>"],
    [["--name", "support", "--tag", "latest"], "an eval's tag cannot be 'latest'"],
    [["--name", "support", "--visibility", "child-orgs"], "invalid --visibility 'child-orgs' for an eval"],
    [["--name", "support", "--git-url", "https://example.com/r.git"], "cannot be combined with: --git-url"],
    [["--name", "Support"], "invalid --name 'Support'"],
  ])("refuses %j before any call", async (flags, message) => {
    const outcome = await runCli(["push", "eval", evalsFolder(), ...flags]);
    expect(outcome.exitCode).toBe(ExitCode.Usage);
    expect(outcome.message).toContain(message);
    expect(backend.pushes).toEqual([]);
  });

  it("refuses a plugin folder, naming its evals/ folder", async () => {
    const plugin = join(work, "plugin");
    mkdirSync(join(plugin, ".claude-plugin"), { recursive: true });
    writeFileSync(join(plugin, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "p" }));
    const outcome = await runCli(["push", "eval", plugin, "--name", "support"]);
    expect(outcome.exitCode).toBe(ExitCode.Usage);
    expect(outcome.message).toContain(`push ${join(plugin, "evals")} instead`);
  });

  it.each([
    [["--archive", "x.zip"], "--archive"],
    [["--git-ref", "main"], "--git-ref"],
    [["--subdir", "evals"], "--subdir"],
  ])("refuses the skill-only flag %j", async (flags, named) => {
    const outcome = await runCli(["push", "eval", evalsFolder(), "--name", "support", ...flags]);
    expect(outcome.exitCode).toBe(ExitCode.Usage);
    expect(outcome.message).toContain(`cannot be combined with: ${named}`);
    expect(backend.pushes).toEqual([]);
  });

  it("sends the organization level for --visibility org", async () => {
    const outcome = await runCli(["push", "eval", evalsFolder(), "--name", "support", "--visibility", "org", "--json"]);
    expect(outcome.exitCode).toBe(ExitCode.Success);
    expect(backend.pushes[0]?.visibility).toBe(ApiResourceVisibility.visibility_org);
  });

  it("prints the version's message and the cases the server could not load", async () => {
    const outcome = await runCli(["push", "eval", evalsFolder(), "--name", "with-findings", "-m", "9c2e4b7", "--json"]);
    expect(outcome.exitCode).toBe(ExitCode.Success);
    const payload = JSON.parse(outcome.stdout);
    expect(payload.message).toBe("Pushed eval 'with-findings' (1 case) with 1 case finding");
    expect(payload.data.eval.metadata.version.message).toBe("9c2e4b7");
    expect(payload.data.eval.status.findings[0].message).toBe("broken: the case has no graders");
  });

  it("lists the findings of a folder whose other cases load on --dry-run", async () => {
    const dir = evalsFolder();
    mkdirSync(join(dir, "broken"));
    writeFileSync(join(dir, "broken", "prompt.md"), "No grader here.");
    const outcome = await runCli(["push", "eval", dir, "--name", "support", "--dry-run", "--json"]);
    expect(outcome.exitCode).toBe(ExitCode.Success);
    expect(JSON.parse(outcome.stdout).data.findings.map((f: { path: string }) => f.path)).toEqual(["broken"]);
    expect(backend.pushes).toEqual([]);
  });

  it("refuses a folder where no case loads, naming why, and one that holds no case", async () => {
    const broken = join(work, "broken-evals");
    mkdirSync(join(broken, "c"), { recursive: true });
    writeFileSync(join(broken, "c", "prompt.md"), "No grader here.");
    const noLoad = await runCli(["push", "eval", broken, "--name", "support"]);
    expect(noLoad.exitCode).toBe(ExitCode.Usage);
    expect(noLoad.message).toContain("no case in the folder loads, 1 problem found:\n  - c: ");

    const empty = join(work, "empty-evals");
    mkdirSync(empty);
    writeFileSync(join(empty, "README.md"), "notes");
    const none = await runCli(["push", "eval", empty, "--name", "support"]);
    expect(none.exitCode).toBe(ExitCode.Usage);
    expect(none.message).toContain("the folder holds no case");
    expect(backend.pushes).toEqual([]);
  });

  it("names the types that push for an unknown one", async () => {
    const outcome = await runCli(["push", "widget", work]);
    expect(outcome.exitCode).toBe(ExitCode.Usage);
    expect(outcome.message).toContain("Available types: skill, plugin, eval");
  });

  it("refuses --name on another kind", async () => {
    const outcome = await runCli(["push", "skill", work, "--name", "x"]);
    expect(outcome.exitCode).toBe(ExitCode.Usage);
    expect(outcome.message).toContain("--name names an eval");
  });
});

describe("stigmer download eval", () => {
  it("resolves the version named, checks the archive against its digest and unzips it into a new directory", async () => {
    const out = join(work, "copy");
    const outcome = await runCli(["download", "eval", "support@stable", "--output-dir", out, "--json"]);
    expect(outcome.message).toBe("");
    expect(outcome.exitCode).toBe(ExitCode.Success);
    expect(backend.references[0]?.slug).toBe("support");
    expect(backend.references[0]?.org).toBe("acme");
    expect(backend.references[0]?.version).toBe("stable");
    for (const [path, text] of Object.entries(CASES)) {
      expect(readFileSync(join(out, path), "utf8")).toBe(text);
    }
    expect(JSON.parse(outcome.stdout).data).toMatchObject({ slug: "support", digest: STORED_DIGEST, files: 3 });
  });

  it("refuses a reference that names no version after '@'", async () => {
    const outcome = await runCli(["download", "eval", "support@", "--output-dir", join(work, "copy")]);
    expect(outcome.exitCode).toBe(ExitCode.Usage);
    expect(outcome.message).toContain("names no version after '@'");
    expect(backend.references).toEqual([]);
  });

  it("refuses an output path that is a file", async () => {
    const out = join(work, "a-file");
    writeFileSync(out, "mine");
    const outcome = await runCli(["download", "eval", "support", "--output-dir", out]);
    expect(outcome.exitCode).toBe(ExitCode.Usage);
    expect(outcome.message).toContain("exists and is not a directory");
    expect(readFileSync(out, "utf8")).toBe("mine");
  });

  it("refuses a directory that is not empty", async () => {
    const out = join(work, "busy");
    mkdirSync(out);
    writeFileSync(join(out, "mine.txt"), "keep me");
    const outcome = await runCli(["download", "eval", "support", "--output-dir", out]);
    expect(outcome.exitCode).toBe(ExitCode.Usage);
    expect(outcome.message).toContain("is not empty");
    expect(readFileSync(join(out, "mine.txt"), "utf8")).toBe("keep me");
  });

  it("refuses an archive that does not match its digest, writing nothing", async () => {
    backend.archive = zipSync({ "refund/prompt.md": encoder.encode("Changed in flight.") });
    const out = join(work, "tampered");
    const outcome = await runCli(["download", "eval", "support", "--output-dir", out]);
    expect(outcome.exitCode).not.toBe(ExitCode.Success);
    expect(outcome.message).toContain("does not match its digest");
    expect(existsSync(join(out, "refund"))).toBe(false);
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
