// Goldens of what the docs' plugin pages show the reader's terminal printing:
// each page's commands run whole, through the real program, against the
// scripted plugin server the command suites use (plugin-backend.ts), and
// what the reader's terminal shows (stderr, where a result prints) is frozen
// as `__goldens__/docs-<page>-<what>.txt`. The docs site holds every output
// fence that names one of these files equal to it
// (site/src/lib/__tests__/docs-output.test.ts), so a change to what these
// commands print fails there until the page moves with it.
//
// The pages' examples are fixtures written here, named for their pages:
// `thermos` (docs/plugins/install-a-plugin.mdx), the `acme/agent-plugins`
// repository served as GitHub serves it, a zipball and raw files
// (docs/plugins/install-from-a-marketplace.mdx), and a folder shaped like
// Anthropic's hookify (docs/plugins/use-hooks.mdx). The official catalogue
// is the real one: from a checkout it is the repository's `plugins/` tree,
// the tree `@stigmer/plugins` publishes, so its count and its `linear`
// entry are what a release offers; turbo.json lists `plugins/**` among this
// suite's inputs, which the first test below makes visible to
// scripts/turbo-inputs.test.mjs.
//
// The scripted server is the boundary, as routes are for console pictures:
// its answer to a push carries what the server records for the package the
// CLI sent (the digest of the archive it actually sent, and the skills,
// agents, servers, variables and warnings `@stigmer/plugin-package` reads
// from it), and only the IDs are invented, written in full. A server's
// OAuth sign-in is the server's own probe; the answer for `linear` carries
// it as the server reports a remote that asks for one. Every byte the CLI
// adds is real. Colour is off; the vendor sources answer 404, as in
// install.test.ts.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { create } from "@bufbuild/protobuf";
import { PluginDialect as PluginDialectProto } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/spec_pb";
import { type Plugin, PluginSchema } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/api_pb";
import { HookFormat } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/hooks_pb";
import type { PluginDialect } from "@stigmer/plugin-package";
import { zipSync } from "fflate";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { expectGolden } from "../../__test-utils__/golden.js";
import { ExitCode } from "../../errors/index.js";
import { rawFileUrl, zipballUrl } from "../../marketplace/github.js";
import { resolveOfficialMarketplace } from "../../marketplace/official.js";
import { type PreparedPluginPush, preparePluginPush } from "../../resources/plugin.js";
import { type PluginBackend, runCli, startPluginBackend, type TestHome, useTestHome } from "../__test-utils__/plugin-backend.js";

const here = dirname(fileURLToPath(import.meta.url));

let backend: PluginBackend;
let home: TestHome;
let work: string;
let noColor: string | undefined;

beforeAll(async () => {
  noColor = process.env.NO_COLOR;
  process.env.NO_COLOR = "1";
  backend = await startPluginBackend(create(PluginSchema, {}));
});

afterAll(async () => {
  await backend.close();
  if (noColor === undefined) delete process.env.NO_COLOR;
  else process.env.NO_COLOR = noColor;
});

beforeEach(() => {
  backend.pushes.length = 0;
  home = useTestHome(backend.port);
  work = mkdtempSync(join(tmpdir(), "stigmer-docs-goldens-"));
  vi.stubGlobal("fetch", servingGitHub);
});

afterEach(() => {
  vi.unstubAllGlobals();
  home.restore();
  rmSync(work, { recursive: true, force: true });
});

// ─── The fixtures, named for their pages ─────────────────────────────────────

type Tree = Record<string, string>;

function writeTree(root: string, tree: Tree): string {
  for (const [path, content] of Object.entries(tree)) {
    const full = join(root, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return root;
}

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

const skill = (name: string, description: string, body: string): string => `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n`;

/** docs/plugins/install-a-plugin.mdx: a Cursor plugin with two skills, a GitHub server, a reviewer naming a model Stigmer does not know, and the variable the server reads. */
const THERMOS: Tree = {
  ".cursor-plugin/plugin.json": json({
    name: "thermos",
    version: "1.2.0",
    description: "Reviews pull requests and triages issues on GitHub",
    skills: "./skills/",
    agents: "./agents/",
    mcpServers: "./mcp.json",
    variables: {
      type: "object",
      properties: { GITHUB_TOKEN: { type: "string", description: "A GitHub token that can read your repositories" } },
      required: ["GITHUB_TOKEN"],
    },
  }),
  "mcp.json": json({
    mcpServers: {
      github: { type: "http", url: "https://api.githubcopilot.com/mcp/", headers: { Authorization: "Bearer ${GITHUB_TOKEN}" } },
    },
  }),
  "skills/code-review/SKILL.md": skill(
    "code-review",
    "Reviews a pull request's diff for bugs, missing tests and unclear names.",
    "Read the diff, then the files it touches. Name each problem with its file and line.",
  ),
  "skills/triage/SKILL.md": skill("triage", "Labels a new issue and asks for what is missing.", "Read the issue. Pick one label. Ask for a reproduction when there is none."),
  "agents/reviewer.md": "---\nname: reviewer\ndescription: Reviews one pull request with the code-review skill.\nmodel: grok-4.6\n---\n\nReview the pull request you are given. Use the code-review skill.\n",
  "README.md": "# thermos\n\nReviews pull requests and triages issues on GitHub.\n",
  ".gitignore": "*.log\nnotes/\n",
  "debug.log": "a local log\n",
  "notes/todo.md": "- a local note\n",
};

/** The other plugins the acme marketplace offers, each with one skill: names no real catalogue offers. */
const ACME_OTHERS: readonly (readonly [string, string])[] = [
  ["ledger", "Reads a customer's ledger and proposes entries"],
  ["invoicer", "Drafts invoices from a ledger's open entries"],
  ["standup", "Writes the team's standup from yesterday's commits"],
  ["oncall", "Summarises the night's alerts for whoever is on call"],
  ["changelog", "Writes a release's changelog from its merged pull requests"],
  ["roadmap", "Keeps the roadmap page in step with the issues"],
  ["hiring", "Screens applications against a role's must-haves"],
  ["contracts", "Flags the clauses a contract changes from the template"],
  ["support", "Drafts replies to support tickets from the help centre"],
  ["releases", "Checks a release against its checklist"],
  ["payroll", "Reconciles a payroll run against the ledger"],
];

/** docs/plugins/install-from-a-marketplace.mdx: the repository `acme/agent-plugins`, a Cursor marketplace of 12 plugins. */
const ACME_REPOSITORY: Tree = {
  ".cursor-plugin/marketplace.json": json({
    name: "acme-plugins",
    owner: { name: "Acme" },
    metadata: { description: "Acme's agent plugins" },
    plugins: [
      { name: "thermos", source: "plugins/thermos" },
      ...ACME_OTHERS.map(([name]) => ({ name, source: `plugins/${name}` })),
    ],
  }),
  "plugins/thermos/.cursor-plugin/plugin.json": json({
    name: "thermos",
    version: "1.0.0",
    description: "Keeps long-running agent sessions warm",
    skills: "./skills/",
    agents: "./agents/",
  }),
  "plugins/thermos/skills/thermos-warmup/SKILL.md": skill(
    "thermos-warmup",
    "Opens a session with the context a long task needs.",
    "Read the task's notes and the files they name before the first step.",
  ),
  "plugins/thermos/skills/thermos-checkin/SKILL.md": skill(
    "thermos-checkin",
    "Checks in on a long-running session and says what is left.",
    "List what is done, what is next and what is blocked.",
  ),
  "plugins/thermos/agents/thermos.md": "---\nname: thermos\ndescription: Runs a long task with its warm-up and check-ins.\n---\n\nWarm up first, then check in after every step.\n",
  ...Object.fromEntries(
    ACME_OTHERS.flatMap(([name, description]) => [
      [`plugins/${name}/.cursor-plugin/plugin.json`, json({ name, version: "1.0.0", description, skills: "./skills/" })],
      [`plugins/${name}/skills/${name}/SKILL.md`, skill(name, `${description}.`, `${description}.`)],
    ]),
  ),
};

/**
 * docs/plugins/use-hooks.mdx: a folder shaped like Anthropic's hookify, as
 * anthropics/claude-plugins-official holds it at 669039194fe2 (its manifest
 * and hooks/hooks.json as published; its skill, subagent and one command
 * with their frontmatter as published and short bodies), so `validate`
 * reads what it reads there. Not vendored: if upstream adds a hook, the
 * page and this golden both still say what this folder holds.
 */
const HOOKIFY_SHAPED: Tree = {
  ".claude-plugin/plugin.json": json({
    name: "hookify",
    description: "Easily create hooks to prevent unwanted behaviors by analyzing conversation patterns",
    version: "0.1.1",
    author: { name: "Anthropic", email: "support@anthropic.com" },
  }),
  "hooks/hooks.json": json({
    description: "Hookify plugin - User-configurable hooks from .local.md files",
    hooks: Object.fromEntries(
      ["PreToolUse", "PostToolUse", "Stop", "UserPromptSubmit"].map((event) => [
        event,
        [{ hooks: [{ type: "command", command: `python3 "\${CLAUDE_PLUGIN_ROOT}/hooks/${event.toLowerCase()}.py"`, timeout: 10 }] }],
      ]),
    ),
  }),
  "hooks/pretooluse.py": "# Checks a tool call against the .local.md rules.\n",
  "hooks/posttooluse.py": "# Checks a tool result against the .local.md rules.\n",
  "hooks/stop.py": "# Checks the end of a turn against the .local.md rules.\n",
  "hooks/userpromptsubmit.py": "# Checks a prompt against the .local.md rules.\n",
  "skills/writing-rules/SKILL.md":
    '---\nname: writing-hookify-rules\ndescription: This skill should be used when the user asks to "create a hookify rule", "write a hook rule", "configure hookify", "add a hookify rule", or needs guidance on hookify rule syntax and patterns.\nversion: 0.1.0\n---\n\n# Writing Hookify Rules\n',
  "agents/conversation-analyzer.md":
    '---\nname: conversation-analyzer\ndescription: Use this agent when analyzing conversation transcripts to find behaviors worth preventing with hooks. Typical triggers include the /hookify command being invoked without arguments, or the user explicitly asking to look back at the current conversation and surface mistakes that should be prevented in the future. See "When to invoke" in the agent body for worked scenarios.\nmodel: inherit\ncolor: yellow\ntools: ["Read", "Grep"]\n---\n\nRead the conversation and name the behaviors a rule should prevent.\n',
  "commands/hookify.md": "---\ndescription: Create hooks to prevent unwanted behaviors\n---\n\nWrite a rule for the behavior the user names.\n",
};

// ─── GitHub, as the marketplace page's repository is served ──────────────────

const ACME = { repo: "acme/agent-plugins" } as const;

/** The repository's zipball as codeload serves it: one top directory named for the repository and commit. */
function acmeZipball(): Uint8Array {
  const encoder = new TextEncoder();
  return zipSync(
    Object.fromEntries(Object.entries(ACME_REPOSITORY).map(([path, content]) => [`agent-plugins-4e1c2a9/${path}`, encoder.encode(content)])),
    { level: 6 },
  );
}

/** The global fetch: acme's zipball and raw files, 404 for every other raw file (the vendor sources), anything else refused. */
async function servingGitHub(input: RequestInfo | URL): Promise<Response> {
  const url = String(input);
  if (url === zipballUrl(ACME)) {
    const bytes = acmeZipball();
    return new Response(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, { status: 200 });
  }
  const raw = Object.entries(ACME_REPOSITORY).find(([path]) => rawFileUrl(ACME, path) === url);
  if (raw !== undefined) return new Response(raw[1], { status: 200 });
  if (url.startsWith("https://raw.githubusercontent.com/")) return new Response("Not Found", { status: 404 });
  throw new Error(`unexpected network request in test: ${url}`);
}

// ─── The server's answer, from the package the CLI sent ──────────────────────

const DIALECTS: Readonly<Record<PluginDialect, PluginDialectProto>> = {
  "agent-plugins": PluginDialectProto.AGENT_PLUGINS,
  claude: PluginDialectProto.CLAUDE,
  cursor: PluginDialectProto.CURSOR,
  codex: PluginDialectProto.CODEX,
};

/**
 * What the server answers a push of `prepared` with: the package's own
 * skills, agents, servers, variables, hooks and warnings, the digest of the
 * archive sent, and the ID given. `signIn` names the servers whose remote
 * asks for an OAuth sign-in, as the server's probe reports them.
 */
function answerFor(prepared: PreparedPluginPush, id: string, signIn: readonly string[] = []): Plugin {
  const pkg = prepared.plugin;
  return create(PluginSchema, {
    metadata: { id, slug: pkg.name, org: "acme" },
    spec: { name: pkg.name, ...(pkg.version !== undefined && { version: pkg.version }), dialect: DIALECTS[pkg.dialect] },
    status: {
      digest: prepared.digest,
      skills: pkg.skills.map((s) => ({ name: s.name, description: s.description ?? "", path: s.dir })),
      agents: pkg.subAgents.map((a) => ({ name: a.name, description: a.description ?? "", instructions: a.instructions })),
      mcpServers: pkg.mcpServers.map((server) => ({
        name: server.name,
        transport:
          server.transport === "http"
            ? { case: "http" as const, value: { url: server.url, headers: server.headers } }
            : { case: "stdio" as const, value: { command: server.command, args: [...server.args] } },
        env: [...server.env],
        ...(signIn.includes(server.name) && { signIn: { oauthOnly: true } }),
      })),
      env: Object.fromEntries(
        pkg.variables.map((v) => [v.name, { isSecret: v.isSecret, optional: v.optional, description: v.description ?? "" }]),
      ),
      ...(pkg.hooks !== undefined && {
        hooks: {
          format: pkg.hooks.format === "cursor" ? HookFormat.CURSOR : HookFormat.CLAUDE_CODE,
          groups: pkg.hooks.groups.map((group) => ({
            event: group.event,
            matcher: group.matcher,
            handlers: group.handlers.map((h) => ({ command: h.command, args: [...h.args], ...(h.timeoutSeconds !== undefined && { timeoutSeconds: h.timeoutSeconds }) })),
          })),
        },
      }),
      warnings: prepared.warnings.map((w) => ({ kind: w.kind, message: w.message, path: w.path ?? "" })),
    },
  });
}

/** Run `stigmer <args>`, expecting success, and give what the reader's terminal shows. */
async function shown(args: readonly string[]): Promise<string> {
  const outcome = await runCli(args);
  expect(outcome.message).toBe("");
  expect(outcome.exitCode).toBe(ExitCode.Success);
  return outcome.stderr;
}

// ─── The pages ───────────────────────────────────────────────────────────────

describe("docs/plugins/install-a-plugin.mdx", () => {
  it("checks the folder: stigmer validate -f ./thermos", async () => {
    const dir = writeTree(join(work, "thermos"), THERMOS);
    await expectGolden(await shown(["validate", "-f", dir]), "docs-install-a-plugin-validate");
  });

  it("installs it: stigmer push plugin ./thermos", async () => {
    const dir = writeTree(join(work, "thermos"), THERMOS);
    backend.answer = answerFor(await preparePluginPush(dir), "plg_01kbx3m7q9t2v5w8y0z4c6d1fh");
    await expectGolden(await shown(["push", "plugin", dir]), "docs-install-a-plugin-push");
    expect(backend.pushes).toHaveLength(1);
  });
});

describe("docs/plugins/install-from-a-marketplace.mdx", () => {
  it("reads the real catalogue, the repository's plugins/ tree", () => {
    expect(resolveOfficialMarketplace().dir).toBe(resolve(here, "../../../../../plugins"));
  });

  it("shows the official catalogue: stigmer marketplace show stigmer", async () => {
    await expectGolden(await shown(["marketplace", "show", "stigmer"]), "docs-install-from-a-marketplace-show-stigmer");
  });

  it("installs from it: stigmer install linear", async () => {
    const official = resolveOfficialMarketplace().dir;
    backend.answer = answerFor(await preparePluginPush(join(official, "linear")), "plg_01kbx3n2r8s4t6v9w1y3z5a7c9", ["linear"]);
    await expectGolden(await shown(["install", "linear"]), "docs-install-from-a-marketplace-install-linear");
    expect(backend.pushes).toHaveLength(1);
  });

  it("adds, shows and installs from the company's marketplace: acme/agent-plugins", async () => {
    await expectGolden(await shown(["marketplace", "add", "acme/agent-plugins"]), "docs-install-from-a-marketplace-add");
    await expectGolden(await shown(["marketplace", "show", "acme-plugins"]), "docs-install-from-a-marketplace-show-acme");

    const checkout = writeTree(join(work, "agent-plugins"), ACME_REPOSITORY);
    backend.answer = answerFor(await preparePluginPush(join(checkout, "plugins/thermos")), "plg_01kbx3p5k7m9n1q3r5s7t9v1w3");
    await expectGolden(await shown(["install", "acme-plugins/thermos"]), "docs-install-from-a-marketplace-install-thermos");
    expect(backend.pushes).toHaveLength(1);
  });
});

describe("docs/plugins/use-hooks.mdx", () => {
  it("counts the hooks per event: stigmer validate -f on a hookify-shaped folder", async () => {
    const dir = writeTree(join(work, "hookify"), HOOKIFY_SHAPED);
    await expectGolden(await shown(["validate", "-f", dir]), "docs-use-hooks-validate");
  });
});
