/**
 * Git write-back coordinator for the session's git repositories.
 *
 * Commits the workspace's changes to the session's write-back branch, pushes,
 * and keeps one pull request open per session. The branch and PR are
 * SESSION-scoped (`stigmer/<session-id>`): a session is one workstream, so
 * every approved turn appends commits to the same branch and the same PR —
 * mirroring how hosted coding agents present a session's deliverable.
 * Execution-scoped branches were a modeling bug: each turn branched off the
 * previous turn's branch, leaving a trail of superseded PRs.
 *
 * Because the branch outlives any single execution, every git/GitHub step is
 * idempotent across coordinator instances: the branch is checked out if it
 * already exists (locally, or on the remote after a sandbox re-provision), and
 * an already-open PR for the branch is adopted instead of re-created.
 *
 * It runs ONCE per turn, at the end: the turn runtime calls `finalize()`
 * (`harness/run-turn.ts`) — in capture mode on the APPROVED tree after the
 * review decisions reconcile, so speculative mid-turn edits never reach
 * GitHub; on a non-capture git turn on whatever the turn left in the tree.
 * Until #1096 an incremental path also existed — `onFileModified`,
 * a commit-and-push per file-modifying tool call on non-capture turns — and
 * was reachable in no supported posture (every git workspace with artifact
 * storage is a capture workspace, `shared/filereview/capture.ts`
 * `deriveCaptureMode`); it went with the Stigmer harness's stream loop that called it.
 *
 * Entries are written back in sequence, one cycle each; nothing here runs
 * concurrently with itself.
 *
 * The repository's token never reaches the clone (#2095): with a token, the
 * network half of a cycle runs in the runner's own repository for the clone
 * (`runner-git.ts`), held under its lock for the whole cycle. A session
 * branch that lives only on GitHub is fetched there and handed to the clone
 * as a bundle; the clone's commit is handed back as a bundle the clone
 * makes, and the runner pushes exactly `refs/heads/<session branch>`, never
 * forced, whatever the clone's configuration says. The commit reported is
 * the one the runner pushed. Without a token the clone's own git talks to
 * origin, as before.
 */

import { create } from "@bufbuild/protobuf";
import {
  WorkspaceWriteBackPhase,
  WorkspaceWriteBackSchema,
  type WorkspaceWriteBack,
} from "@stigmer/apis/ai/stigmer/agentic/run/v1/writeback_pb";
import { GitWriteBackMode } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import type { SessionResource } from "@stigmer/apis/ai/stigmer/agentic/session/v1/resource_pb";
import type { WorkspaceBackend, ProvisionResult } from "./types.js";
import { gitCommitAsAgent } from "./git-identity.js";
import { runtimeGitEnv } from "./runtime-git.js";
import { cloneHaves, cloneTrackingTips, fetchFromRunner, pushThroughRunner, shellQuote } from "./clone-handoff.js";
import { withRunnerRepository, type RunnerRepository } from "./runner-git.js";
import { repositoryTokenFor, type RepositoryToken } from "../run-values.js";

/**
 * Where a write-back record is registered: the one member of the turn's
 * transcript builder this coordinator needs (`harness/transcript/builder.ts`
 * `addWriteBack`, which owns the upsert-by-entry rule — each git-backed
 * workspace entry carries at most one record, progressing through phases).
 * Declared here as the narrow view this consumer needs, never the whole
 * builder, so `shared/` keeps importing nothing from `harness/` (the
 * `SessionProvisionConfig` rule: a shared helper is handed a narrowed view,
 * never the other way round).
 */
export interface WriteBackSink {
  addWriteBack(wb: WorkspaceWriteBack): void;
}

const WRITE_BACK_ENABLED_MODES = new Set([
  GitWriteBackMode.GIT_WRITE_BACK_MODE_UNSPECIFIED,
  GitWriteBackMode.GIT_WRITE_BACK_BRANCH_AND_PR,
]);

const GITHUB_API = "https://api.github.com";

interface EntryState {
  branchReady: boolean;
  prCreated: boolean;
  prUrl: string;
  prNumber: number;
  commitCount: number;
  lastCommitSha: string;
  githubOwner: string;
  githubRepo: string;
}

interface EligibleEntry {
  readonly provisionResult: ProvisionResult;
  /**
   * The branch the workspace entry names (`branch` on its git repository
   * resource): the base when set. Empty means the repository's default
   * branch, which only the clone can tell (`baseBranchOf`).
   */
  readonly namedBranch: string;
  readonly rootDir: string;
  readonly entryName: string;
  /**
   * The repository's own token from the run's values: used by the runner's
   * own git for this entry (`runner-git.ts`) and the GitHub PR API, nothing
   * else. Empty when the run has none.
   */
  readonly githubToken: string;
}

/**
 * One entry's git: `exec` runs a command in the clone, as the agent host
 * does, never with a credential; `repository` is the runner's own for the
 * clone when the entry has a token, and `null` when the clone talks to
 * origin itself.
 */
interface EntryGit {
  readonly exec: (cmd: string) => Promise<string>;
  readonly repository: RunnerRepository | null;
}

export class WriteBackCoordinator {
  private readonly writeBacks: WriteBackSink;
  private readonly executionId: string;
  private readonly workspaceBackend: WorkspaceBackend;
  private readonly branchName: string;

  private readonly eligible = new Map<string, EligibleEntry>();
  private readonly state = new Map<string, EntryState>();

  constructor(opts: {
    writeBacks: WriteBackSink;
    executionId: string;
    /** The owning session's id — the branch/PR are session-scoped. */
    sessionId: string;
    /** The run's repository tokens; each entry takes its own by name and URL. */
    repositories: readonly RepositoryToken[];
    provisionResults: readonly ProvisionResult[];
    /** The session's resources; each git repository's write-back mode and token are read by its name. */
    resources: readonly SessionResource[];
    workspaceBackend: WorkspaceBackend;
  }) {
    this.writeBacks = opts.writeBacks;
    this.executionId = opts.executionId;
    this.workspaceBackend = opts.workspaceBackend;
    // The FULL session id: a truncated ULID is timestamp-dominated, so two
    // sessions created near-simultaneously would collide on a short prefix.
    this.branchName = `stigmer/${opts.sessionId}`;

    this.initEligibleEntries(opts.provisionResults, opts.resources, opts.repositories);
  }

  get hasEligibleEntries(): boolean {
    return this.eligible.size > 0;
  }

  /**
   * Commits and pushes every eligible workspace entry's uncommitted changes —
   * THE write-back, once per turn (see the header). An entry's failure is
   * recorded on its own write-back row and logged; it never throws, and it
   * never stops the next entry.
   */
  async finalize(): Promise<void> {
    for (const entryName of this.eligible.keys()) {
      try {
        await this.writeBackEntry(entryName);
      } catch (err) {
        console.warn(
          `[WriteBack] execution=${this.executionId} entry=${entryName} — ` +
          `finalize error: ${err}`,
        );
      }
    }
  }

  // ── Initialization ──────────────────────────────────────────────────

  private initEligibleEntries(
    provisionResults: readonly ProvisionResult[],
    resources: readonly SessionResource[],
    repositories: readonly RepositoryToken[],
  ): void {
    const modeMap = new Map<string, GitWriteBackMode>();
    const branchMap = new Map<string, string>();
    const tokenMap = new Map<string, string>();
    for (const entry of resources) {
      if (entry.resource.case === "gitRepository") {
        modeMap.set(entry.name, entry.resource.value.writeBackMode);
        branchMap.set(entry.name, entry.resource.value.branch);
        tokenMap.set(entry.name, repositoryTokenFor(repositories, entry.name, entry.resource.value.url) ?? "");
      }
    }

    for (const pr of provisionResults) {
      if (pr.sourceType !== "git_repo") continue;
      if (!pr.gitMetadata) continue;
      if (!pr.gitMetadata.writeBackReady) continue;

      const mode = modeMap.get(pr.entryName) ?? GitWriteBackMode.GIT_WRITE_BACK_MODE_UNSPECIFIED;
      if (!WRITE_BACK_ENABLED_MODES.has(mode)) continue;

      this.eligible.set(pr.entryName, {
        provisionResult: pr,
        namedBranch: branchMap.get(pr.entryName) ?? "",
        rootDir: pr.rootDir,
        entryName: pr.entryName,
        githubToken: tokenMap.get(pr.entryName) ?? "",
      });

      this.state.set(pr.entryName, {
        branchReady: false,
        prCreated: false,
        prUrl: "",
        prNumber: 0,
        commitCount: 0,
        lastCommitSha: "",
        githubOwner: "",
        githubRepo: "",
      });
    }

    if (this.eligible.size > 0) {
      console.log(
        `[WriteBack] execution=${this.executionId} — coordinator initialized with ` +
        `${this.eligible.size} eligible workspace(s): ${[...this.eligible.keys()].join(", ")}`,
      );
    }
  }

  // ── Core Write-Back Cycle ───────────────────────────────────────────

  /**
   * One write-back cycle for an entry: branch → commit → push → PR → status.
   *
   * Failure semantics are split by what actually succeeded (the phases are
   * facts, not a single verdict):
   *  - branch/commit/push failure → FAILED (the work did not reach GitHub);
   *  - PR failure after a successful push → PUSHED with the PR error carried
   *    in `error` — the branch is live and usable, and saying "failed" for a
   *    pushed branch would be dishonest (the original cloud regression).
   */
  private async writeBackEntry(entryName: string): Promise<void> {
    const entry = this.eligible.get(entryName)!;
    const entryState = this.state.get(entryName)!;
    const rootDir = entry.rootDir;

    const exec = async (cmd: string): Promise<string> => {
      return this.workspaceBackend.execute(`cd ${rootDir} && ${cmd}`, { env: runtimeGitEnv() });
    };
    const baseBranch = await this.baseBranchOf(entry, exec);
    const cycle = async (repository: RunnerRepository | null): Promise<void> => {
      const git: EntryGit = { exec, repository };
      if (!entryState.branchReady) {
        await this.ensureBranch(entryName, entryState, git);
      }
      await this.commitAndPush(entryName, entryState, git);
    };

    try {
      const hasChanges = await this.hasChanges(exec);
      if (!hasChanges) return;

      if (entry.githubToken === "") {
        await cycle(null);
      } else {
        await withRunnerRepository(rootDir, entry.provisionResult.gitMetadata!.repoUrl, entry.githubToken, cycle);
      }
    } catch (err) {
      console.warn(
        `[WriteBack] execution=${this.executionId} entry=${entryName} — ` +
        `commit/push error: ${err}`,
      );
      const wb = create(WorkspaceWriteBackSchema, {
        workspaceEntryName: entryName,
        baseBranch,
        branchName: entryState.branchReady ? this.branchName : "",
        phase: WorkspaceWriteBackPhase.WORKSPACE_WRITE_BACK_FAILED,
        error: String(err),
      });
      if (entryState.prCreated) {
        wb.pullRequestUrl = entryState.prUrl;
        wb.pullRequestNumber = entryState.prNumber;
      }
      this.writeBacks.addWriteBack(wb);
      return;
    }

    let prError = "";
    if (!entryState.prCreated) {
      try {
        await this.ensurePr(entryName, entryState, entry, baseBranch);
      } catch (err) {
        console.warn(
          `[WriteBack] execution=${this.executionId} entry=${entryName} — ` +
          `PR error (branch is pushed): ${err}`,
        );
        prError = String(err);
      }
    }

    await this.updateStatus(entryName, entryState, baseBranch, exec, prError);
  }

  /**
   * The branch the pull request merges into, the same on every turn of the
   * session: the branch the workspace entry names, else the repository's
   * default branch, which the clone records as `refs/remotes/origin/HEAD`
   * (`sources/git.ts`). Never read from where HEAD sits: from the second
   * turn on, the copy is on the session branch itself (#4289). Only when
   * origin/HEAD cannot be read does it fall back to the branch the copy was
   * on when the turn was provisioned.
   */
  private async baseBranchOf(
    entry: EligibleEntry,
    exec: (cmd: string) => Promise<string>,
  ): Promise<string> {
    if (entry.namedBranch) return entry.namedBranch;
    const originHead = await exec("git symbolic-ref --short refs/remotes/origin/HEAD").catch(() => "");
    return originHead.trim().replace(/^origin\//, "") || entry.provisionResult.gitMetadata!.branch;
  }

  // ── Git Operations ──────────────────────────────────────────────────

  private async hasChanges(exec: (cmd: string) => Promise<string>): Promise<boolean> {
    const diff = await exec("git diff --stat").catch(() => "");
    const staged = await exec("git diff --cached --stat").catch(() => "");
    if (diff.trim() || staged.trim()) return true;

    const untracked = await exec("git ls-files --others --exclude-standard").catch(() => "");
    return untracked.trim().length > 0;
  }

  /**
   * Put the working tree on the session branch, wherever the branch already
   * lives. Three cases, in order:
   *  1. HEAD is already on it — a later turn in the same workspace (the common
   *     multi-turn path; the previous turn's cycle left HEAD there).
   *  2. It exists locally or on the remote — a re-provisioned workspace whose
   *     clone lost the local branch. Checked out (tracking the remote ref when
   *     that is the only copy). The checkout carries this turn's uncommitted
   *     changes along; if they collide with the branch's prior commits git
   *     refuses, and the error surfaces as an honest FAILED record — we never
   *     force (-B) over the session's pushed history.
   *  3. Neither — the session's first write-back creates it.
   */
  private async ensureBranch(
    entryName: string,
    entryState: EntryState,
    { exec, repository }: EntryGit,
  ): Promise<void> {
    const current = (await exec("git branch --show-current").catch(() => "")).trim();
    if (current === this.branchName) {
      entryState.branchReady = true;
      return;
    }

    const localRef = await exec(
      `git rev-parse --verify --quiet refs/heads/${this.branchName}`,
    ).then((out) => out.trim(), () => "");

    if (localRef) {
      await exec(`git checkout ${this.branchName}`);
    } else {
      // An empty answer is "no such branch"; a failure (refused, too old a
      // git) is a failure, never read as no branch.
      const onRemote = repository === null
        ? await this.fetchBranchFromOrigin(exec)
        : await this.fetchBranchThroughRunner(repository, exec);
      if (onRemote) {
        await exec(`git checkout -b ${this.branchName} origin/${this.branchName}`);
      } else {
        await exec(`git checkout -b ${this.branchName}`);
      }
    }

    entryState.branchReady = true;
    console.log(
      `[WriteBack] execution=${this.executionId} entry=${entryName} — ` +
      `on branch ${this.branchName}`,
    );
  }

  /** The session branch from origin, fetched by the clone itself (no token): whether origin has it. */
  private async fetchBranchFromOrigin(exec: (cmd: string) => Promise<string>): Promise<boolean> {
    const remoteRef = (await exec(`git ls-remote --heads origin ${this.branchName}`)).trim();
    if (remoteRef) await exec(`git fetch origin ${this.branchName}`);
    return remoteRef !== "";
  }

  /**
   * The session branch from GitHub, fetched by the runner and handed to the
   * clone as `refs/remotes/origin/<branch>`: whether GitHub has it. When the
   * clone already holds its tip, no bundle crosses and the ref is set.
   */
  private async fetchBranchThroughRunner(
    repository: RunnerRepository,
    exec: (cmd: string) => Promise<string>,
  ): Promise<boolean> {
    if (!(await repository.hasRemoteBranch(this.branchName))) return false;
    const ref = `refs/heads/${this.branchName}`;
    await repository.fetch([`+${ref}:${ref}`]);
    await repository.holdCommits(await cloneTrackingTips(exec));
    const sent = await fetchFromRunner(repository, exec, {
      revisions: [ref],
      haves: await cloneHaves(exec),
      refspecs: [`+${ref}:refs/remotes/origin/${this.branchName}`],
    });
    if (!sent) {
      await exec(`git update-ref refs/remotes/origin/${this.branchName} ${await repository.commitOf(ref)}`);
    }
    return true;
  }

  private async commitAndPush(
    entryName: string,
    entryState: EntryState,
    { exec, repository }: EntryGit,
  ): Promise<void> {
    await exec("git add -A");
    // Committed as the agent identity: the cloud sandbox has no git identity
    // configured (a bare commit fails with "Author identity unknown"), and in
    // local mode the agent's work should not be attributed to the host user.
    // The execution id in the message links each commit back to its turn.
    await exec(gitCommitAsAgent(`agent changes (${this.executionId})`));

    entryState.commitCount++;
    const shaOutput = await exec("git rev-parse HEAD");
    entryState.lastCommitSha = shaOutput.trim();

    if (repository === null) {
      // Always -u: idempotent whether this push creates the remote branch or
      // appends to it, and it (re-)establishes tracking after a re-provision.
      await exec(`git push -u origin ${this.branchName}`);
    } else {
      entryState.lastCommitSha = await this.pushViaRunner(repository, exec, entryState.lastCommitSha);
      // The clone reads as `push -u` would have left it.
      await exec(`git update-ref refs/remotes/origin/${this.branchName} ${entryState.lastCommitSha}`);
      await exec(`git branch --set-upstream-to=origin/${this.branchName}`);
    }

    console.log(
      `[WriteBack] execution=${this.executionId} entry=${entryName} — ` +
      `commit pushed to ${this.branchName} (sha=${entryState.lastCommitSha.slice(0, 12)})`,
    );
  }

  /**
   * Pushes the clone's session branch through the runner's repository and
   * returns the commit pushed. The runner first holds the clone's
   * remote-tracking tips (fetching by id those it lacks: a repository
   * rebuilt since the clone, a base branch moved on since), so the clone's
   * bundle leaves out what both sides have and stays the size of the turn's
   * work. A tip the runner already holds (a turn whose push landed before a
   * crash) is pushed from there, with no bundle.
   */
  private async pushViaRunner(
    repository: RunnerRepository,
    exec: (cmd: string) => Promise<string>,
    head: string,
  ): Promise<string> {
    await repository.holdCommits(await cloneTrackingTips(exec));
    if (await repository.hasCommit(head)) return repository.pushCommit(head, this.branchName);
    return pushThroughRunner(repository, exec, (path, content) => this.workspaceBackend.writeFile(path, content), this.branchName);
  }

  // ── GitHub PR ───────────────────────────────────────────────────────

  /**
   * Ensure one open PR exists for the session branch: adopt an already-open
   * one (a prior turn — possibly a prior coordinator instance — created it),
   * else create it. Runs only after a successful push; a thrown error here is
   * reported as PUSHED + error, never FAILED.
   */
  private async ensurePr(
    entryName: string,
    entryState: EntryState,
    entry: EligibleEntry,
    baseBranch: string,
  ): Promise<void> {
    const meta = entry.provisionResult.gitMetadata!;
    if (!entryState.githubOwner) {
      const { owner, repo } = parseGithubRepo(meta.repoUrl);
      entryState.githubOwner = owner;
      entryState.githubRepo = repo;
    }

    if (!entry.githubToken) {
      throw new Error(
        "No GitHub token available to open a pull request. The branch " +
        `'${this.branchName}' was pushed — open the PR manually, or give the ` +
        "repository a token so PRs are created automatically.",
      );
    }

    const existing = await this.findOpenPr(entryState, entry.githubToken);
    if (existing) {
      entryState.prCreated = true;
      entryState.prUrl = existing.url;
      entryState.prNumber = existing.number;
      console.log(
        `[WriteBack] execution=${this.executionId} entry=${entryName} — ` +
        `adopted open PR #${existing.number}: ${existing.url}`,
      );
      return;
    }

    const shortSessionId = this.branchName.replace(/^stigmer\//, "");
    const prBody =
      `Automated pull request from a Stigmer agent session.\n\n` +
      `**Session:** \`${shortSessionId}\`\n` +
      `**Workspace:** \`${entryName}\`\n\n` +
      `Each approved turn appends its commits to this pull request.\n`;

    const resp = await fetch(
      `${GITHUB_API}/repos/${entryState.githubOwner}/${entryState.githubRepo}/pulls`,
      {
        method: "POST",
        headers: githubHeaders(entry.githubToken),
        body: JSON.stringify({
          title: `Stigmer agent changes (${shortSessionId})`,
          body: prBody,
          head: this.branchName,
          base: baseBranch,
        }),
      },
    );

    if (!resp.ok) {
      const body = await resp.text();
      throw new Error(`GitHub API error (HTTP ${resp.status}): ${body}`);
    }

    const data = await resp.json() as { html_url?: string; number?: number };
    entryState.prCreated = true;
    entryState.prUrl = data.html_url ?? "";
    entryState.prNumber = data.number ?? 0;

    console.log(
      `[WriteBack] execution=${this.executionId} entry=${entryName} — ` +
      `PR #${entryState.prNumber} created: ${entryState.prUrl}`,
    );
  }

  /** The open PR whose head is the session branch, if one exists. */
  private async findOpenPr(
    entryState: EntryState,
    githubToken: string,
  ): Promise<{ url: string; number: number } | null> {
    const head = `${entryState.githubOwner}:${this.branchName}`;
    const resp = await fetch(
      `${GITHUB_API}/repos/${entryState.githubOwner}/${entryState.githubRepo}` +
      `/pulls?head=${encodeURIComponent(head)}&state=open`,
      { headers: githubHeaders(githubToken) },
    );

    if (!resp.ok) {
      const body = await resp.text();
      throw new Error(`GitHub API error listing PRs (HTTP ${resp.status}): ${body}`);
    }

    const data = await resp.json() as Array<{ html_url?: string; number?: number }>;
    const pr = data[0];
    if (!pr) return null;
    return { url: pr.html_url ?? "", number: pr.number ?? 0 };
  }

  // ── Status Reporting ────────────────────────────────────────────────

  private async updateStatus(
    entryName: string,
    entryState: EntryState,
    baseBranch: string,
    exec: (cmd: string) => Promise<string>,
    prError: string,
  ): Promise<void> {
    // Quoted: a named base is the workspace entry's own text, not yet a ref git has vetted.
    const summaryOutput = await exec(
      `git diff --stat ${shellQuote(`${baseBranch}...HEAD`)}`,
    ).catch(() => "");

    const phase = entryState.prCreated
      ? WorkspaceWriteBackPhase.WORKSPACE_WRITE_BACK_PR_CREATED
      : WorkspaceWriteBackPhase.WORKSPACE_WRITE_BACK_PUSHED;

    const wb = create(WorkspaceWriteBackSchema, {
      workspaceEntryName: entryName,
      branchName: this.branchName,
      baseBranch,
      commitSha: entryState.lastCommitSha,
      pullRequestUrl: entryState.prUrl,
      pullRequestNumber: entryState.prNumber,
      diffSummary: summaryOutput.trim(),
      phase,
      // Non-empty only for a PUSHED record whose PR step failed: the branch
      // is live, and the error tells the user why there is no PR link yet.
      error: prError,
    });

    this.writeBacks.addWriteBack(wb);
  }

}

// ── Helpers ───────────────────────────────────────────────────────────

/**
 * Extract GitHub owner and repo from a clone URL.
 * Keep dots in HTTPS and SSH repository names. Strip only a final .git and optional slash.
 */
export function parseGithubRepo(repoUrl: string): { owner: string; repo: string } {
  const match = repoUrl.match(/github\.com[/:]([^/]+)\/([\w.-]+)\/?$/);
  if (match) {
    const repo = match[2].replace(/\.git$/, "");
    if (repo && repo !== "." && repo !== "..") return { owner: match[1], repo };
  }
  throw new Error(`Cannot parse GitHub owner/repo from URL: ${repoUrl}`);
}

/** The GitHub API headers for one repository's token. */
function githubHeaders(githubToken: string): Record<string, string> {
  return {
    "Authorization": `Bearer ${githubToken}`,
    "Accept": "application/vnd.github+json",
    "Content-Type": "application/json",
  };
}
