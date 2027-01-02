/**
 * Pins the git workspace source: the clone-in-place flow (a named commit
 * checked out on its branch, fetched by id when no branch holds it, a
 * reused clone never reset, a commit that is not 7 to 64 hex digits refused
 * before any git command runs), default-branch
 * resolution, idempotent reuse, and where a repository's token goes — to
 * the runner's own repository alone, for a github.com URL only, with the
 * clone filled from the runner's bundles and none of its commands carrying
 * a token or an environment (#2095) — plus shell quoting, error
 * sanitization, multi-entry subdirectories and git excludes. The runner's
 * repository is a stand-in here; runner-git.test.ts pins it against real
 * git.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockWorkspaceBackend } from "../../../__test-utils__/mock-workspace.js";
import { fakeRunnerRepository, type FakeRunnerRepository } from "../../../__test-utils__/fake-runner-repository.js";
import { provisionGit } from "../sources/git.js";
import type { RunnerRepository } from "../runner-git.js";
import { WorkspaceProvisionError } from "../types.js";
import { runtimeGitEnv } from "../runtime-git.js";

const runnerGit = vi.hoisted(() => ({ withRunnerRepository: vi.fn() }));
vi.mock("../runner-git.js", () => runnerGit);

/** The runner's repository the next clone with a token opens. */
let repository: FakeRunnerRepository;

/** Opens `fake` for every clone with a token from now on. */
function useRepository(fake: FakeRunnerRepository): void {
  repository = fake;
  runnerGit.withRunnerRepository.mockImplementation(
    async (_clone: string, _url: string, _token: string, use: (r: RunnerRepository) => Promise<unknown>) => use(repository),
  );
}

/**
 * Command-routing mock for `backend.execute`.
 *
 * The git source clones in place via a sequence of git commands
 * (init → remote add → fetch → [set-head → symbolic-ref] → checkout
 * → [cat-file → fetch → reset]) followed
 * by metadata extraction and optional credential setup. Rather than couple each
 * test to the exact call order, we route responses by command content and let
 * tests inspect `mock.calls` for the assertions they care about.
 */
function routingExecute(opts: {
  branch?: string;
  sha?: string;
  defaultRef?: string;
  fail?: (cmd: string) => Error | undefined;
} = {}) {
  // The origin the clone was given, as git would store it.
  let origin = "";
  return vi.fn(async (cmd: string, _options?: { cwd?: string; env?: Record<string, string> }) => {
    const failErr = opts.fail?.(cmd);
    if (failErr) throw failErr;
    const setOrigin = /^git remote (?:add|set-url) origin '(.*)'$/.exec(cmd);
    if (setOrigin !== null) origin = setOrigin[1]!;
    if (cmd === "git --version") return "git version 2.39.5\n";
    if (cmd === "git rev-parse --absolute-git-dir") return "/workspace/.git\n";
    if (cmd.startsWith("git for-each-ref")) return "3333333333333333333333333333333333333333\n";
    if (cmd.includes("rev-parse --abbrev-ref")) return opts.branch ?? "main\n";
    if (cmd.includes("rev-parse HEAD")) return opts.sha ?? "abc123\n";
    if (cmd.includes("symbolic-ref")) return opts.defaultRef ?? "origin/main\n";
    return "";
  });
}

function calls(backend: ReturnType<typeof mockWorkspaceBackend>): string[] {
  return (backend.execute as ReturnType<typeof vi.fn>).mock.calls.map(
    (args: unknown[]) => args[0] as string,
  );
}

function makeOptions(overrides: Record<string, unknown> = {}) {
  return {
    url: "https://github.com/org/repo.git",
    branch: "main",
    backend: mockWorkspaceBackend({ execute: routingExecute() }),
    isLocalMode: true,
    ...overrides,
  };
}

describe("provisionGit", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(console, "log").mockImplementation(() => {});
    runnerGit.withRunnerRepository.mockReset();
    useRepository(fakeRunnerRepository());
  });

  // ── Clone-in-place command flow ───────────────────────────────────

  it("returns GIT_REPO source type", async () => {
    const result = await provisionGit(makeOptions());
    expect(result.sourceType).toBe("git_repo");
  });

  it("clones in place (init/remote/fetch/checkout) instead of git clone", async () => {
    const backend = mockWorkspaceBackend({ rootDir: "/workspace", execute: routingExecute() });
    await provisionGit(makeOptions({ backend, branch: "develop" }));

    const cmds = calls(backend);
    // A plain `git clone` is what breaks on a non-empty mount — it must be gone.
    expect(cmds.some((c) => c.startsWith("git clone") || c.includes(" clone "))).toBe(false);

    expect(cmds[0]).toContain("git init");
    expect(cmds[0]).toContain("/workspace");
    expect(cmds.some((c) => c.includes("git remote add origin"))).toBe(true);
    expect(cmds.some((c) => c.includes("git fetch"))).toBe(true);
    expect(cmds.some((c) => c.includes("git checkout 'develop'"))).toBe(true);
  });

  it("describes the clone by repo URL and branch, never by its commit", async () => {
    const backend = mockWorkspaceBackend({
      execute: routingExecute({ branch: "main\n", sha: "sha789\n" }),
    });
    const result = await provisionGit(makeOptions({ backend }));
    expect(result.workspaceDescription).toContain("github.com/org/repo.git");
    expect(result.workspaceDescription).toContain("(branch: main)");
    // The Stigmer harness's system prompt carries this text on every turn; write-back
    // commits move HEAD every approved turn, so a commit here would change it.
    expect(result.workspaceDescription).not.toContain("sha789");
    expect(result.gitMetadata?.baseCommit, "the commit stays in the metadata write-back reads").toBe("sha789");
  });

  // ── Default-branch resolution ─────────────────────────────────────

  it("resolves the default branch when no branch is requested", async () => {
    const backend = mockWorkspaceBackend({
      execute: routingExecute({ defaultRef: "origin/trunk\n", branch: "trunk\n" }),
    });
    await provisionGit(makeOptions({ backend, branch: "" }));

    const cmds = calls(backend);
    expect(cmds.some((c) => c.includes("git remote set-head origin --auto"))).toBe(true);
    expect(cmds.some((c) => c.includes("symbolic-ref"))).toBe(true);
    expect(cmds.some((c) => c.includes("git checkout 'trunk'"))).toBe(true);
  });

  it("skips checkout when the remote exposes no default branch (empty repo)", async () => {
    const backend = mockWorkspaceBackend({
      execute: routingExecute({
        // symbolic-ref fails on an empty remote → resolveDefaultBranch returns ""
        fail: (cmd) => (cmd.includes("symbolic-ref") ? new Error("no HEAD") : undefined),
      }),
    });
    await provisionGit(makeOptions({ backend, branch: "" }));

    const cmds = calls(backend);
    expect(cmds.some((c) => c.includes("git checkout"))).toBe(false);
  });

  // ── A named commit ────────────────────────────────────────────────

  it("puts the branch at a named commit a fetched branch holds, fetching nothing more", async () => {
    const backend = mockWorkspaceBackend({ execute: routingExecute() });
    await provisionGit(makeOptions({ backend, branch: "main", commit: "c0ffee1" }));

    const cmds = calls(backend);
    expect(cmds.filter((c) => c.startsWith("git fetch"))).toEqual(["git fetch --quiet origin"]);
    expect(cmds).toContain("git reset --quiet --hard 'c0ffee1'");
    expect(cmds.indexOf("git checkout 'main'")).toBeLessThan(cmds.indexOf("git reset --quiet --hard 'c0ffee1'"));
  });

  it("fetches a named commit by id when no branch holds it, then checks it out", async () => {
    const backend = mockWorkspaceBackend({
      execute: routingExecute({ fail: (cmd) => (cmd.startsWith("git cat-file") ? new Error("missing") : undefined) }),
    });
    await provisionGit(makeOptions({ backend, branch: "main", commit: "c0ffee1" }));

    const cmds = calls(backend);
    expect(cmds.indexOf("git fetch --quiet origin 'c0ffee1'")).toBeGreaterThan(-1);
    expect(cmds.indexOf("git fetch --quiet origin 'c0ffee1'")).toBeLessThan(cmds.indexOf("git reset --quiet --hard 'c0ffee1'"));
    expect(runnerGit.withRunnerRepository, "a clone without a token never opens the runner's repository").not.toHaveBeenCalled();
  });

  it("with a token, has the runner fetch a named commit no branch holds and hands it over leaving no ref", async () => {
    const backend = mockWorkspaceBackend({
      execute: routingExecute({ fail: (cmd) => (cmd.startsWith("git cat-file") ? new Error("missing") : undefined) }),
    });
    await provisionGit(makeOptions({ backend, branch: "main", commit: "c0ffee1", token: "ghp_commit" }));

    expect(repository.fetch).toHaveBeenLastCalledWith(["+c0ffee1:refs/stigmer/commit"]);
    expect(repository.sendBundle).toHaveBeenLastCalledWith(
      ["refs/stigmer/commit"],
      ["3333333333333333333333333333333333333333"],
      expect.stringMatching(/^\/workspace\/\.git\/stigmer-incoming-[0-9a-f]{16}\.bundle$/),
    );
    const cmds = calls(backend);
    const fromBundle = cmds.findIndex((c) => /^git fetch --quiet '\/workspace\/\.git\/stigmer-incoming-[0-9a-f]{16}\.bundle' 'refs\/stigmer\/commit'$/.test(c));
    expect(fromBundle, "the clone fetches the commit from the runner's bundle, into FETCH_HEAD alone").toBeGreaterThan(-1);
    expect(fromBundle).toBeLessThan(cmds.indexOf("git reset --quiet --hard 'c0ffee1'"));
    expect(cmds.some((c) => c.startsWith("git fetch --quiet origin"))).toBe(false);
  });

  it("refuses a commit that is not hex digits before any git command runs", async () => {
    for (const commit of ["--upload-pack=x", "c0ffee", "HEAD~1", "c0ffee1 --hard"]) {
      const backend = mockWorkspaceBackend({ execute: routingExecute() });
      const err = await provisionGit(makeOptions({ backend, commit })).then(() => undefined, (e: unknown) => e);
      expect(err, commit).toBeInstanceOf(WorkspaceProvisionError);
      expect((err as Error).message).toContain("is not a commit id");
      expect(backend.execute, commit).not.toHaveBeenCalled();
    }
  });

  it("hands an accepted full commit id to git as one quoted argument", async () => {
    const sha = "0123456789abcdef0123456789ABCDEF01234567";
    const backend = mockWorkspaceBackend({
      execute: routingExecute({ fail: (cmd) => (cmd.startsWith("git cat-file") ? new Error("missing") : undefined) }),
    });
    await provisionGit(makeOptions({ backend, branch: "main", commit: sha }));

    expect(calls(backend).filter((c) => c.includes(sha))).toEqual([
      `git cat-file -e '${sha}^{commit}'`,
      `git fetch --quiet origin '${sha}'`,
      `git reset --quiet --hard '${sha}'`,
    ]);
  });

  it("leaves a reused clone where the agent's work put it: no named commit is checked out again", async () => {
    const backend = mockWorkspaceBackend({ execute: routingExecute(), exists: vi.fn(async () => true) });
    await provisionGit(makeOptions({ backend, branch: "main", commit: "c0ffee1" }));

    expect(calls(backend).some((c) => c.includes("reset") || c.includes("git fetch"))).toBe(false);
  });

  // ── Idempotent re-clone ───────────────────────────────────────────

  it("skips clone when .git already exists", async () => {
    const backend = mockWorkspaceBackend({
      exists: vi.fn().mockResolvedValue(true),
      execute: routingExecute(),
    });

    const result = await provisionGit(makeOptions({ backend }));
    expect(result.sourceType).toBe("git_repo");
    const fresh = await provisionGit(
      makeOptions({ backend: mockWorkspaceBackend({ execute: routingExecute() }) }),
    );
    expect(result.workspaceDescription, "a reused clone is described exactly as a fresh one").toBe(fresh.workspaceDescription);

    expect(calls(backend).some((c) => c.includes("git init"))).toBe(false);
    expect(calls(backend).some((c) => c.includes("git fetch"))).toBe(false);
  });

  // ── The repository's token ────────────────────────────────────────

  const TOKEN = "ghp_secret123";

  /** Every (command, env) the backend ran. */
  function runs(backend: ReturnType<typeof mockWorkspaceBackend>): Array<{ cmd: string; env?: Record<string, string> }> {
    return (backend.execute as ReturnType<typeof vi.fn>).mock.calls.map((args: unknown[]) => ({
      cmd: args[0] as string,
      env: (args[1] as { env?: Record<string, string> } | undefined)?.env,
    }));
  }

  it("with a token, has the runner fetch, and fills the clone from its bundle: no clone command carries a token or an environment", async () => {
    const backend = mockWorkspaceBackend({ execute: routingExecute() });
    await provisionGit(makeOptions({ backend, branch: "", token: TOKEN }));

    expect(runnerGit.withRunnerRepository).toHaveBeenCalledWith("/tmp/test-workspace", "https://github.com/org/repo.git", TOKEN, expect.any(Function));
    expect(repository.fetch).toHaveBeenCalledWith(["+refs/heads/*:refs/heads/*", "+refs/tags/*:refs/tags/*"], { prune: true });
    expect(repository.sendBundle).toHaveBeenCalledWith(["--branches", "--tags"], [], expect.stringMatching(/stigmer-incoming-[0-9a-f]{16}\.bundle$/));
    const cmds = calls(backend);
    expect(cmds.some((c) => /^git fetch --quiet '\/workspace\/\.git\/stigmer-incoming-[0-9a-f]{16}\.bundle' '\+refs\/heads\/\*:refs\/remotes\/origin\/\*' '\+refs\/tags\/\*:refs\/tags\/\*'$/.test(c))).toBe(true);
    expect(cmds, "the default branch is recorded as set-head --auto would").toContain("git symbolic-ref refs/remotes/origin/HEAD 'refs/remotes/origin/main'");
    expect(cmds).toContain("git checkout 'main'");
    expect(cmds.some((c) => /^rm -f -- '\/workspace\/\.git\/stigmer-incoming-/.test(c)), "the handoff file is removed").toBe(true);
    expect(cmds.some((c) => c.includes("origin --auto") || c.startsWith("git fetch --quiet origin"))).toBe(false);
    for (const run of runs(backend)) {
      expect(run.cmd).not.toContain(TOKEN);
      // The clone's commands carry only the runtime's git settings (hooks and
      // fsmonitor off, stigmer#2962), never a token.
      expect(run.env).toEqual(runtimeGitEnv());
    }
    expect(calls(backend)).toContain("git remote add origin 'https://github.com/org/repo.git'");
  });

  it("with a token, leaves an empty repository's clone empty: nothing crosses and nothing is checked out", async () => {
    useRepository(fakeRunnerRepository({ defaultBranch: async () => "", sendBundle: async () => false }));
    const backend = mockWorkspaceBackend({ execute: routingExecute() });
    await provisionGit(makeOptions({ backend, branch: "", token: TOKEN }));

    const cmds = calls(backend);
    expect(cmds.some((c) => c.startsWith("git fetch"))).toBe(false);
    expect(cmds.some((c) => c.startsWith("git checkout") || c.startsWith("git symbolic-ref"))).toBe(false);
  });

  it("writes no file holding the token: no credential store, no helper", async () => {
    const backend = mockWorkspaceBackend({ execute: routingExecute() });
    const result = await provisionGit(makeOptions({ backend, token: TOKEN, isLocalMode: false, writeBack: true }));

    const written = (backend.writeFile as ReturnType<typeof vi.fn>).mock.calls.map((args: unknown[]) => String(args[1]));
    for (const content of written) expect(content).not.toContain(TOKEN);
    expect(calls(backend).some((c) => c.includes("credential.helper"))).toBe(false);
    expect(result.gitMetadata?.writeBackReady, "a cloud clone with a token may be written back").toBe(true);
  });

  it("is ready for write-back only in cloud mode with a token", async () => {
    const ready = async (overrides: Record<string, unknown>) =>
      (await provisionGit(makeOptions(overrides))).gitMetadata?.writeBackReady;
    expect(await ready({ token: TOKEN, writeBack: false })).toBe(false);
    expect(await ready({ writeBack: true })).toBe(false);
    expect(await ready({ token: TOKEN, writeBack: true })).toBe(true);
  });

  it("strips credentials a GitHub URL already carries from the remote", async () => {
    const backend = mockWorkspaceBackend({ execute: routingExecute() });
    await provisionGit(makeOptions({ backend, url: "https://someone:pw@github.com/org/repo.git", token: TOKEN }));

    expect(calls(backend)).toContain("git remote add origin 'https://github.com/org/repo.git'");
  });

  it("clones a public repository on an older git: no token, no floor", async () => {
    const execute = vi.fn(async (cmd: string) => (cmd === "git --version" ? "git version 2.30.2\n" : ""));
    const backend = mockWorkspaceBackend({ execute });

    await provisionGit(makeOptions({ backend }));

    expect(calls(backend)).toContain("git fetch --quiet origin");
  });

  // A URL that only mentions github.com is not GitHub: the token would travel
  // to whichever host the URL names.
  const lookalikes = [
    ["a longer host", "https://github.com.example.net/org/repo.git"],
    ["github.com in the path", "https://example.net/github.com/org/repo.git"],
    ["github.com as the userinfo", "https://github.com@example.net/org/repo.git"],
    ["plain http", "http://github.com/org/repo.git"],
  ];

  it.each(lookalikes)("never hands the token to git for %s", async (_label, url) => {
    const backend = mockWorkspaceBackend({ execute: routingExecute() });
    const result = await provisionGit(makeOptions({ backend, url, token: TOKEN, writeBack: true }));

    for (const run of runs(backend)) {
      expect(run.cmd).not.toContain(TOKEN);
      // The clone's commands carry only the runtime's git settings (hooks and
      // fsmonitor off, stigmer#2962), never a token.
      expect(run.env).toEqual(runtimeGitEnv());
    }
    expect(runnerGit.withRunnerRepository).not.toHaveBeenCalled();
    expect(result.gitMetadata!.writeBackReady).toBe(false);
  });

  // ── Shell quoting ─────────────────────────────────────────────────

  it("passes a URL holding a quote to git as one argument", async () => {
    const backend = mockWorkspaceBackend({ execute: routingExecute() });
    await provisionGit(makeOptions({
      backend,
      url: "https://gitlab.com/org/repo';touch pwned;'.git",
    }));

    const remoteAdd = calls(backend).find((c) => c.includes("git remote add origin"));
    expect(remoteAdd).toBe("git remote add origin 'https://gitlab.com/org/repo'\\'';touch pwned;'\\''.git'");
  });

  it("passes a branch holding a quote to git as one argument", async () => {
    const backend = mockWorkspaceBackend({ execute: routingExecute() });
    await provisionGit(makeOptions({ backend, branch: "main';touch pwned;'" }));

    const checkout = calls(backend).find((c) => c.startsWith("git checkout"));
    expect(checkout).toBe("git checkout 'main'\\'';touch pwned;'\\'''");
  });

  // ── Token sanitization in errors ──────────────────────────────────

  it("sanitizes token in error messages", async () => {
    const backend = mockWorkspaceBackend({
      execute: routingExecute({
        fail: (cmd) => (cmd.includes("git fetch")
          ? new Error(
            "fatal: unable to access 'https://x-access-token:ghp_secret@github.com/org/repo.git': Could not resolve host",
          )
          : undefined),
      }),
    });

    try {
      await provisionGit(makeOptions({
        backend,
        token: "ghp_secret",
      }));
      expect.unreachable("provisionGit should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(WorkspaceProvisionError);
      expect((err as Error).message).not.toContain("ghp_secret");
      expect((err as Error).message).toContain("***");
    }
  });

  it("leaves a clone another turn began in the same folder alone", async () => {
    const backend = mockWorkspaceBackend({
      execute: routingExecute({
        fail: (cmd) => (cmd.startsWith("git remote add") ? new Error("remote origin already exists") : undefined),
      }),
    });

    await expect(provisionGit(makeOptions({ backend }))).rejects.toThrow("remote origin already exists");
    expect(calls(backend).some((c) => c.includes("rm "))).toBe(false);
  });

  it("reports the clone's own error when its removal fails too", async () => {
    const backend = mockWorkspaceBackend({
      execute: routingExecute({
        fail: (cmd) => (cmd.startsWith("git fetch") ? new Error("could not resolve host") : cmd.includes("rm -rf .git") ? new Error("busy") : undefined),
      }),
    });

    await expect(provisionGit(makeOptions({ backend }))).rejects.toThrow("could not resolve host");
  });

  it("marks clone errors as transient", async () => {
    const backend = mockWorkspaceBackend({
      execute: routingExecute({
        fail: (cmd) => (cmd.includes("git fetch") ? new Error("network timeout") : undefined),
      }),
    });

    try {
      await provisionGit(makeOptions({ backend }));
      expect.unreachable("provisionGit should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(WorkspaceProvisionError);
      expect((err as WorkspaceProvisionError).transient).toBe(true);
    }
  });

  // ── targetSubdir (multi-entry) ────────────────────────────────────

  it("clones into targetSubdir when provided", async () => {
    const backend = mockWorkspaceBackend({ rootDir: "/workspace", execute: routingExecute() });
    (backend.exists as ReturnType<typeof vi.fn>).mockResolvedValue(false);

    const result = await provisionGit(makeOptions({
      backend,
      targetSubdir: "frontend",
    }));

    const initCmd = calls(backend).find((c) => c.includes("git init"));
    expect(initCmd!).toContain("/workspace/frontend");
    expect(result.rootDir).toBe("/workspace/frontend");
  });

  it("checks .git existence in targetSubdir", async () => {
    const backend = mockWorkspaceBackend({ execute: routingExecute() });
    (backend.exists as ReturnType<typeof vi.fn>).mockResolvedValue(false);

    await provisionGit(makeOptions({ backend, targetSubdir: "app" }));

    expect(backend.exists).toHaveBeenCalledWith("app/.git");
  });

  // ── Git excludes ──────────────────────────────────────────────────

  it("adds .stigmer and lost+found to git excludes", async () => {
    const backend = mockWorkspaceBackend({
      execute: routingExecute(),
      readFile: vi.fn().mockResolvedValue("# existing\n"),
    });

    await provisionGit(makeOptions({ backend }));

    expect(backend.writeFile).toHaveBeenCalledWith(
      ".git/info/exclude",
      expect.stringContaining(".stigmer"),
    );
    expect(backend.writeFile).toHaveBeenCalledWith(
      ".git/info/exclude",
      expect.stringContaining("lost+found"),
    );
  });

  it("does not rewrite excludes when all entries already present", async () => {
    const backend = mockWorkspaceBackend({
      execute: routingExecute(),
      readFile: vi.fn().mockResolvedValue("# existing\n.stigmer\nlost+found\n"),
    });

    await provisionGit(makeOptions({ backend }));

    expect(backend.writeFile).not.toHaveBeenCalled();
  });

  it("adds only the missing exclude entry", async () => {
    const backend = mockWorkspaceBackend({
      execute: routingExecute(),
      readFile: vi.fn().mockResolvedValue("# existing\n.stigmer\n"),
    });

    await provisionGit(makeOptions({ backend }));

    const excludeWrite = (backend.writeFile as ReturnType<typeof vi.fn>).mock.calls.find(
      (args: unknown[]) => (args[0] as string).includes(".git/info/exclude"),
    );
    expect(excludeWrite).toBeDefined();
    const written = excludeWrite![1] as string;
    expect(written).toContain("lost+found");
    // .stigmer was already present, so it must appear exactly once (not re-appended).
    expect(written.match(/\.stigmer/g)?.length ?? 0).toBe(1);
    expect(written.match(/lost\+found/g)?.length ?? 0).toBe(1);
  });

  // ── Git metadata extraction ───────────────────────────────────────

  it("extracts branch and commit from git commands", async () => {
    const backend = mockWorkspaceBackend({
      execute: routingExecute({ branch: "feature\n", sha: "deadbeef\n" }),
    });

    const result = await provisionGit(makeOptions({ backend }));

    expect(result.gitMetadata!.branch).toBe("feature");
    expect(result.gitMetadata!.baseCommit).toBe("deadbeef");
    expect(result.gitMetadata!.repoUrl).toBe("https://github.com/org/repo.git");
  });

  it("strips token from git metadata repoUrl", async () => {
    const result = await provisionGit(makeOptions({
      url: "https://x-access-token:ghp_xxx@github.com/org/repo.git",
    }));

    expect(result.gitMetadata!.repoUrl).toBe("https://github.com/org/repo.git");
  });

  it("handles failed git metadata extraction gracefully", async () => {
    const backend = mockWorkspaceBackend({
      execute: routingExecute({
        fail: (cmd) => (cmd.includes("rev-parse") ? new Error("not a git repo") : undefined),
      }),
    });

    const result = await provisionGit(makeOptions({ backend }));
    expect(result.gitMetadata!.branch).toBe("");
    expect(result.gitMetadata!.baseCommit).toBe("");
  });
});
