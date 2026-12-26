// The coding-agent plugin as each tool reads it (coding-agents/plugin, built
// by scripts/build.mjs into dist/plugin): one plugin named `stigmer` under
// the Claude Code, Cursor and Codex manifests, each stamped with the
// package's version (a release's is stamped at publish, where
// scripts/publish-libs.test.mjs proves it); its front door
// (skills/stigmer/SKILL.md), its setup guide (skills/stigmer-setup/SKILL.md),
// its runs skill (skills/stigmer-run/SKILL.md), its integration skill
// (skills/stigmer-integrate/SKILL.md), its build skill
// (skills/stigmer-build/SKILL.md), its operate skill
// (skills/stigmer-operate/SKILL.md), each description within the 1,024
// characters a tool reads of it,
// the bundled `stigmer mcp-server` and Claude Code's guard hook read with no
// warning but that Cursor's guard is not run there, by `@stigmer/plugin-package`, which knows all three dialects; each tool's marketplace file offering that
// one plugin at the repository's root; what the plugin directories show (one
// image inside the plugin, the name Stigmer, https links only, one
// description everywhere, the hosts it reaches); and dist/index.js exporting the guide
// without its frontmatter, as `stigmer coding-agent` prints it, and no
// version of its own. The build's
// own pack check (npm keeps every staged file, dot-folders included) runs in
// beforeAll, so a file npm would drop fails this suite. The guide's last
// step names a console address, so the page it names must exist. Its step 0
// brings an older installed plugin up to the release as it does the command
// line (the update lines themselves are held across the guide, the README
// and the docs by test/install/coding-agent-plugin-install.test.mjs).

import { cpSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { inMemoryPluginFiles, readMarketplace, readPluginPackage } from "@stigmer/plugin-package";
import { beforeAll, describe, expect, it } from "vitest";
import { build, npmCommand, packOmissions, tarballPath } from "../scripts/build.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const built = join(root, "dist", "plugin");
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version: string };

const MARKETPLACES = [".claude-plugin/marketplace.json", ".cursor-plugin/marketplace.json", ".agents/plugins/marketplace.json"];
const MANIFESTS = [".claude-plugin/plugin.json", ".cursor-plugin/plugin.json", ".codex-plugin/plugin.json"];

function tree(dir: string): Map<string, string> {
  const files = new Map<string, string>();
  const walk = (at: string): void => {
    for (const name of readdirSync(at)) {
      const path = join(at, name);
      if (statSync(path).isDirectory()) walk(path);
      else files.set(relative(dir, path), readFileSync(path, "utf8"));
    }
  };
  walk(dir);
  return files;
}

/** A SKILL.md's `description: >` block as YAML folds it: its lines joined by single spaces. */
function foldedDescription(skill: string): string {
  const lines = skill.split("\n");
  const at = lines.findIndex((line) => line.startsWith("description:"));
  if (at === -1) return "";
  const inline = lines[at].slice("description:".length).trim();
  if (inline !== ">" && inline !== ">-") return inline;
  const body: string[] = [];
  for (const line of lines.slice(at + 1)) {
    if (!line.startsWith(" ")) break;
    body.push(line.trim());
  }
  return body.join(" ").trim();
}

/** A guide's prose with its line breaks folded, so a rule is held wherever it wraps. */
function oneLine(text: string): string {
  return text.replace(/\s+/g, " ");
}

let files: Map<string, string>;

beforeAll(() => {
  expect(build(root).version).toBe(version);
  files = tree(built);
});

describe("the plugin", () => {
  it("is one plugin named stigmer under all three manifests, at the package's version", () => {
    for (const manifest of MANIFESTS) {
      const json = JSON.parse(files.get(manifest) ?? "{}") as { name?: string; version?: string };
      expect(json.name, manifest).toBe("stigmer");
      expect(json.version, manifest).toBe(version);
    }
  });

  // Claude Code and the Agent Skills format read at most 1,024 characters of
  // a skill's description; past that, the routing words at its end are cut.
  it("keeps every skill's description within 1,024 characters", () => {
    const skills = [...files.keys()].filter((path) => /^skills\/[^/]+\/SKILL\.md$/.test(path));
    expect(skills.length).toBeGreaterThan(5);
    for (const path of skills) {
      const description = foldedDescription(files.get(path) ?? "");
      expect(description.length, `${path} has no description`).toBeGreaterThan(0);
      expect(description.length, `${path}'s description is ${description.length} characters`).toBeLessThanOrEqual(1024);
    }
  });

  // Stigmer runs one format's hooks, Claude Code's here, and says so about
  // Cursor's: the plugin carries both on purpose, one guard per tool.
  it("reads with no error and one warning, that Cursor's guard is not Stigmer's to run: the front door, the setup guide, the runs, integration, build and operate skills, the bundled MCP server and the guard", () => {
    const outcome = readPluginPackage(inMemoryPluginFiles(files));
    expect(outcome.warnings.map((warning) => [warning.kind, warning.path])).toEqual([["hooks-format-not-run", "hooks/cursor-hooks.json"]]);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.plugin.name).toBe("stigmer");
    expect(outcome.plugin.skills.map((skill) => skill.name).sort()).toEqual([
      "stigmer",
      "stigmer-build",
      "stigmer-integrate",
      "stigmer-operate",
      "stigmer-run",
      "stigmer-setup",
    ]);
    expect(JSON.parse(files.get(".mcp.json") ?? "{}")).toEqual({
      mcpServers: { stigmer: { command: "stigmer", args: ["mcp-server"] } },
    });
    expect(outcome.plugin.mcpServers.map((server) => server.name)).toEqual(["stigmer"]);
    expect(outcome.plugin.hooks?.format).toBe("claude-code");
    expect(outcome.plugin.hooks?.groups.map((group) => [group.event, group.handlers.map((h) => [h.command, ...h.args])])).toEqual([
      ["PreToolUse", [["node", "${CLAUDE_PLUGIN_ROOT}/hooks/guard.mjs"]]],
      ["PreToolUse", [["node", "${CLAUDE_PLUGIN_ROOT}/hooks/guard.mjs"]]],
    ]);
  });

  it.each(MARKETPLACES)("%s offers the one plugin at the repository's root", (marketplace) => {
    const only = new Map([...files].filter(([path]) => !MARKETPLACES.includes(path) || path === marketplace));
    const outcome = readMarketplace(inMemoryPluginFiles(only));
    expect(outcome.warnings).toEqual([]);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.marketplace.name).toBe("stigmer");
    expect(outcome.marketplace.plugins.map((entry) => entry.name)).toEqual(["stigmer"]);
  });
});

// What the directories show: Anthropic's reads `icon` and the four link
// fields from Claude Code's manifest, Cursor's Marketplace `displayName` and
// `logo`, Codex `interface`. One image, one description, every link https.
describe("the listings", () => {
  const manifest = (path: string): Record<string, unknown> => JSON.parse(files.get(path) ?? "{}") as Record<string, unknown>;
  const claude = (): Record<string, unknown> => manifest(".claude-plugin/plugin.json");
  const cursor = (): Record<string, unknown> => manifest(".cursor-plugin/plugin.json");
  const codexInterface = (): Record<string, unknown> => manifest(".codex-plugin/plugin.json").interface as Record<string, unknown>;

  it("names one image, and the image is in the plugin", () => {
    const images = [claude().icon, cursor().logo, codexInterface().logo, codexInterface().composerIcon];
    expect(new Set(images)).toEqual(new Set(["./assets/logo.png"]));
    expect(statSync(join(built, "assets", "logo.png")).size).toBeGreaterThan(0);
  });

  it("shows the name Stigmer in every tool", () => {
    expect([claude().displayName, cursor().displayName, codexInterface().displayName]).toEqual(["Stigmer", "Stigmer", "Stigmer"]);
  });

  it("links only https pages", () => {
    const links = [
      ...["homepage", "documentationUrl", "supportUrl", "privacyPolicyUrl"].map((field) => claude()[field]),
      cursor().homepage,
      manifest(".codex-plugin/plugin.json").homepage,
      codexInterface().websiteURL,
      codexInterface().privacyPolicyURL,
    ];
    for (const link of links) expect(link).toMatch(/^https:\/\/[^\s]+$/);
  });

  it("says what it does in one text: the three manifests, both marketplace entries and Codex's long description", () => {
    const text = claude().description;
    expect(typeof text).toBe("string");
    const entry = (path: string): unknown => (manifest(path).plugins as { description?: string }[])[0]?.description;
    expect([
      cursor().description,
      manifest(".codex-plugin/plugin.json").description,
      entry(".claude-plugin/marketplace.json"),
      entry(".cursor-plugin/marketplace.json"),
      codexInterface().longDescription,
    ]).toEqual(Array(5).fill(text));
  });

  it("declares the hosts it reaches, stigmer.ai", () => {
    expect(claude().network).toEqual({ hosts: ["stigmer.ai", "*.stigmer.ai"] });
  });
});

describe("the pack check", () => {
  it("fails the build, naming each staged file npm would drop", () => {
    const copy = mkdtempSync(join(tmpdir(), "coding-agent-plugin-"));
    cpSync(join(root, "package.json"), join(copy, "package.json"));
    cpSync(join(root, "plugin"), join(copy, "plugin"), { recursive: true });
    writeFileSync(join(copy, "plugin", ".npmignore"), "README.md\n");
    expect(() => build(copy)).toThrow(/npm would leave out of the tarball: .*dist\/plugin\/README\.md/);
  });


  it("names every staged file a tarball listing lacks", () => {
    expect(packOmissions(["dist/plugin/.mcp.json", "dist/index.js"], ["dist/index.js"])).toEqual(["dist/plugin/.mcp.json"]);
    expect(packOmissions(["dist/index.js"], ["dist/index.js", "package.json"])).toEqual([]);
  });

  it("compares in npm's `/` spelling, so a Windows path is not a false omission (stigmer/stigmer#3174)", () => {
    expect(tarballPath("dist\\plugin\\.mcp.json", "\\")).toBe("dist/plugin/.mcp.json");
    expect(tarballPath("dist/plugin/.mcp.json", "/")).toBe("dist/plugin/.mcp.json");
    expect(packOmissions([tarballPath("dist\\index.js", "\\")], ["dist/index.js"])).toEqual([]);
  });
});

describe("the guide", () => {
  it("is exported without its frontmatter, as stigmer coding-agent prints it", async () => {
    const exported = (await import(join(root, "dist", "index.js"))) as Record<string, unknown>;
    expect(Object.keys(exported).sort()).toEqual(["GUIDE", "PLUGIN_REPOSITORY", "SKILLS"]);
    const { GUIDE, PLUGIN_REPOSITORY } = exported as { GUIDE: string; PLUGIN_REPOSITORY: string };
    expect(GUIDE.startsWith("# Set up Stigmer for this project\n")).toBe(true);
    expect(GUIDE).not.toMatch(/^name: stigmer$/m);
    expect(PLUGIN_REPOSITORY).toBe("stigmer/coding-agent-plugin");
  });

  it("exports every other skill by its short name, without its frontmatter, as stigmer coding-agent <skill> prints it", async () => {
    const { SKILLS } = (await import(join(root, "dist", "index.js"))) as { SKILLS: Record<string, string> };
    const folders = readdirSync(join(root, "plugin", "skills")).filter((name) => name !== "stigmer-setup").sort();
    expect(Object.keys(SKILLS).sort()).toEqual(folders.map((name) => (name === "stigmer" ? "stigmer" : name.replace(/^stigmer-/, ""))).sort());
    for (const folder of folders) {
      const name = folder === "stigmer" ? "stigmer" : folder.replace(/^stigmer-/, "");
      const text = SKILLS[name] ?? "";
      expect(text.startsWith("# "), `${name} starts at its heading`).toBe(true);
      expect(text).not.toMatch(/^name: /m);
      expect(files.get(`skills/${folder}/SKILL.md`) ?? "").toContain(text.trimEnd());
    }
    expect(Object.isFrozen(SKILLS)).toBe(true);
  });

  it("names no key-shaped value and never asks for a key in the chat", () => {
    const guide = files.get("skills/stigmer-setup/SKILL.md") ?? "";
    expect(guide).not.toMatch(/sk-ant-|stk_[A-Za-z0-9]{8}/);
    expect(guide).toContain("Never print, echo or ask for a key");
    // A route that hands out tokens is checked by its status alone, so no user's token lands in the transcript.
    expect(guide).toContain("read its status code alone");
    // The env file holding the key is never opened: a read lands it in the transcript.
    expect(guide).toContain("Once the env\n  file holds a key, never open, read or print it");
  });

  it("updates an older command line before anything else, in the front door's words, naming the Node.js versions it runs on", () => {
    const guide = files.get("skills/stigmer-setup/SKILL.md") ?? "";
    const frontDoor = files.get("skills/stigmer/SKILL.md") ?? "";
    const step0 = guide.slice(guide.indexOf("## 0."), guide.indexOf("## 1."));
    expect(step0).toContain("compare it with `npm view @stigmer/cli version`");
    for (const line of ["`brew upgrade stigmer/tap/stigmer`", "`npm install -g @stigmer/cli@latest`"]) {
      expect(step0).toContain(line);
      expect(frontDoor).toContain(line);
    }
    // The words name the versions the CLI's package accepts.
    const cli = JSON.parse(readFileSync(join(root, "..", "client-apps", "cli", "package.json"), "utf8")) as { engines: { node: string } };
    expect(cli.engines.node).toBe(">=22.19.0 <23 || >=24");
    expect(step0).toContain("Node.js 22 (22.19 or newer) or Node.js 24 or\nnewer");
  });

  it("brings an older installed plugin up to the release, after reading each tool's own version, and tells rather than asks (stigmer#3682)", () => {
    const guide = files.get("skills/stigmer-setup/SKILL.md") ?? "";
    const step0 = guide.slice(guide.indexOf("## 0."), guide.indexOf("## 1."));
    const plugin = step0.slice(step0.indexOf("Then the plugin"));
    // Each tool's installed version, read where that tool keeps it.
    expect(plugin).toContain("`claude plugin list --json`, the `version` of the entry whose\n  `id` is `stigmer@stigmer`");
    expect(plugin).toContain("`codex plugin list --json`, the `version` of the `installed` entry\n  whose `pluginId` is `stigmer@stigmer`");
    expect(plugin).toContain("`~/.cursor/plugins/local/stigmer/.cursor-plugin/plugin.json`");
    // The same newest release as the command line's: the plugin carries its version.
    expect(plugin).toContain("compare it with the same\n`npm view @stigmer/cli version`");
    // Older: said in one line, then updated as this step's own act, with no question.
    expect(plugin).toContain("When it is older, say so in one line");
    expect(plugin).toContain("This update is this step's own, like the command line's");
    expect(plugin).toContain("so don't ask first");
    // The repository can lag a release by hours: the update that changes nothing is met in words.
    expect(plugin).toContain("When it is still older, say in one line that the\nplugin's update follows a release within a few hours");
    // A read that finds nothing, or fails (the eval bank runs the plugin from a folder), is today's install question.
    const install = plugin.indexOf("When there is no plugin, or the read fails, it isn't here.");
    expect(install).toBeGreaterThan(plugin.indexOf("When it is older"));
    expect(plugin.indexOf("Install it?")).toBeGreaterThan(install);
    expect(plugin).toContain("a plugin installed or updated now serves your tool\nfrom its next session");
  });

  it("passes on the help line the command line prints, in the words it prints it", () => {
    const guide = files.get("skills/stigmer-setup/SKILL.md") ?? "";
    expect(guide).toContain("a `Stuck? …` line");
    expect(guide).toContain("`stigmer auth whoami`");
    const handle = readFileSync(join(root, "..", "client-apps", "cli", "src", "errors", "handle.ts"), "utf8");
    expect(handle).toContain("`Stuck? ${");
    const whoami = readFileSync(join(root, "..", "client-apps", "cli", "src", "commands", "auth", "whoami.ts"), "utf8");
    expect(whoami).toContain("helpLine(");
  });

  it("never routes a key through the coding agent: no `!` command, the console's key page instead (stigmer#3229)", () => {
    const guide = files.get("skills/stigmer-setup/SKILL.md") ?? "";
    // `!` runs a command inside Claude Code, which has no terminal for a
    // hidden prompt, and led a person to type the key into the chat.
    expect(guide).not.toMatch(/`!\s*stigmer/);
    expect(guide).toContain("never suggest typing it, or a command that asks for it,\ninto this chat");
    expect(guide).toContain("`<console>/models`");
    const page = join(root, "..", "client-apps", "web", "src", "app", "models", "page.tsx");
    expect(statSync(page).isFile()).toBe(true);
  });

  it("defines <console> in step 1, before any step uses it", () => {
    const guide = files.get("skills/stigmer-setup/SKILL.md") ?? "";
    const defined = guide.indexOf("written here as\n`<console>`");
    expect(defined).toBeGreaterThan(guide.indexOf("## 1. Where it runs"));
    expect(defined).toBeLessThan(guide.indexOf("## 2."));
    expect(guide.indexOf("<console>/")).toBeGreaterThan(defined);
  });

  it("asks where the key goes in the command line's own words", () => {
    const guide = files.get("skills/stigmer-setup/SKILL.md") ?? "";
    expect(guide).toContain("`stigmer provider-key set <provider> < /dev/null`");
    const cli = readFileSync(join(root, "..", "client-apps", "cli", "src", "resources", "provider-key.ts"), "utf8");
    for (const words of ["Add it in the console: ", "the console's Models & providers page", "This server's runners use the keys whoever runs them gives them"]) {
      expect(guide).toContain(words);
      expect(cli).toContain(words);
    }
    expect(cli).toMatch(/LOCAL_KEYS_FIX =\s*"[^"]*`stigmer setup`/);
    // The states it waits for, as the list prints them, on Stigmer Cloud and on `stigmer up`.
    for (const state of ["connected", "set on this machine"]) {
      expect(guide).toContain(`"${state}"`);
      expect(cli).toContain(`return "${state}"`);
    }
  });

  it("gives skill_refs its exact shape where a skill is turned on, the build skill (stigmer#3233)", () => {
    const build = files.get("skills/stigmer-build/SKILL.md") ?? "";
    expect(build).toContain("  skill_refs:\n    - kind: skill\n      slug: spreadsheet-export\n");
  });

  it("sends the last step to a console page that exists", () => {
    const guide = files.get("skills/stigmer-setup/SKILL.md") ?? "";
    const path = /<console>(\/settings\/[a-z-]+)/.exec(guide)?.[1];
    expect(path).toBe("/settings/bring-others-in");
    const page = join(root, "..", "client-apps", "web", "src", "app", ...(path ?? "").split("/").filter(Boolean), "page.tsx");
    expect(statSync(page).isFile()).toBe(true);
  });

  // A developer whose only key was Google's was asked for an Anthropic one,
  // and an agent that names no model runs on Claude whatever key there is
  // (stigmer#4015).
  it("asks in step 1 which provider the person's key is from, once, and says a subscription isn't a key", () => {
    const guide = files.get("skills/stigmer-setup/SKILL.md") ?? "";
    const question = "Which do you have an API key with: Anthropic, OpenAI or Google (Gemini)? A Claude or ChatGPT subscription isn't an API key.";
    expect(oneLine(guide).split(question)).toHaveLength(2);
    const step1 = oneLine(guide.slice(guide.indexOf("## 1."), guide.indexOf("## 2.")));
    expect(step1).toContain(question);
    expect(step1).toContain("Google may use what you send, so no customers' data");
    // The environment is looked at without printing what it holds.
    expect(step1).toContain("`printenv GEMINI_API_KEY > /dev/null && echo set`");
  });

  it("says where the model key goes once, in step 1, and stays quiet when no key will be asked for (stigmer#3633)", () => {
    const guide = files.get("skills/stigmer-setup/SKILL.md") ?? "";
    const step1 = oneLine(guide.slice(guide.indexOf("## 1."), guide.indexOf("## 2.")));
    expect(step1).toContain("You'll paste your model key once, at the end, in a page I open, never here.");
    // Silent where step 6 will ask nothing: a ready provider, runners with their own keys, a key already in the environment.
    expect(step1).toContain("**A provider is ready**");
    expect(step1).toContain('**It reads "not known"**');
    expect(step1.match(/say nothing about the key/g)).toHaveLength(2);
    for (const name of ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY"]) expect(step1).toContain(`\`${name}\``);
  });

  it("writes the agent for the provider in step 3: the engine beside the model, each model one the catalogue has there", () => {
    const guide = files.get("skills/stigmer-setup/SKILL.md") ?? "";
    const step3 = guide.slice(guide.indexOf("## 3."), guide.indexOf("## 4."));
    expect(step3).toContain("  harness: HARNESS_STIGMER\n  run_config:\n    model_name: <model>\n");
    const registry = JSON.parse(
      readFileSync(join(root, "..", "backend", "services", "stigmer-server", "src", "modelcatalog", "data", "model-registry.json"), "utf8"),
    ) as { models: { id: string; provider: string; harness: string }[] };
    const providers = { gpt: "openai", gemini: "google" } as const;
    const named = [...new Set([...guide.matchAll(/`((gpt|gemini)-[a-z0-9.-]+)`/g)].map((match) => match[1] ?? ""))];
    expect(named.sort()).toEqual(["gemini-3.5-flash-lite", "gemini-4-hydrogen", "gpt-4o"]);
    for (const id of named) {
      const provider = id.startsWith("gpt") ? providers.gpt : providers.gemini;
      expect(registry.models.some((model) => model.id === id && model.provider === provider && model.harness === "stigmer"), id).toBe(true);
    }
  });

  it("asks for the model key last, once, and on \"skip\" leaves out the run and says what is left (stigmer#3633)", () => {
    const guide = files.get("skills/stigmer-setup/SKILL.md") ?? "";
    const step6 = guide.slice(guide.indexOf("## 6."), guide.indexOf("## 7."));
    expect(oneLine(step6)).toContain("this is the only step that asks for it");
    expect(oneLine(step6)).toContain('Say "done" and I\'ll test it, or "skip" to finish now.');
    const skip = step6.slice(step6.indexOf('- **"skip"**'), step6.indexOf("The key is checked"));
    expect(skip).toContain("leave out step 7");
    expect(skip).toContain("Then go to step 8.");
    // What is left is named for the person, not run: no ndjson run line, which is step 7's.
    expect(skip).not.toContain("-o ndjson");
    expect(skip).toContain("`stigmer run <slug> -m");
    // Every earlier step leaves the key alone: no key is set before step 6.
    expect(guide.slice(0, guide.indexOf("## 6.")).match(/stigmer provider-key set|stigmer setup --api-key/g)).toBeNull();
  });

  it("puts no key on a command line and prints none: a hidden prompt, or stdin", () => {
    const guide = files.get("skills/stigmer-setup/SKILL.md") ?? "";
    expect(guide).toContain("`read -rs GEMINI_API_KEY && export GEMINI_API_KEY`");
    expect(guide).not.toMatch(/(ANTHROPIC|OPENAI|GEMINI)_API_KEY=/);
    // Every printenv of a key goes to a pipe or to nowhere.
    const reads = [...guide.matchAll(/`printenv ([^`]*)`/g)].map((match) => match[1] ?? "");
    expect(reads.length).toBeGreaterThan(1);
    for (const read of reads) expect(read).toMatch(/^\S+ (\| stigmer |> \/dev\/null )/);
  });

  // On `stigmer up` an OpenAI or Google key lives only in the shell that
  // started Stigmer: a restart from the coding agent's shell would drop it.
  it("restarts Stigmer after \"done\" only for a key stigmer setup saved, never for one the person's own shell holds", () => {
    const guide = files.get("skills/stigmer-setup/SKILL.md") ?? "";
    const step6 = guide.slice(guide.indexOf("## 6."), guide.indexOf("## 7."));
    const done = oneLine(step6.slice(step6.indexOf('- **"done"**'), step6.indexOf('- **"skip"**')));
    expect(done).toContain("For a key `stigmer setup` saved, first run `stigmer down` and `stigmer up`");
    expect(done).toContain("For an OpenAI or Google key the person has already restarted it: don't run `stigmer down` or `stigmer up` again from here, which would drop the key");
  });

  it("tells the person before Claude Code asks to turn the plugin on, and that either answer is fine (stigmer#3632)", () => {
    const guide = files.get("skills/stigmer-setup/SKILL.md") ?? "";
    const step0 = guide.slice(guide.indexOf("## 0."), guide.indexOf("## 1."));
    // The install's bullet: step 0's first Claude Code bullets read and update an installed plugin.
    const install = step0.indexOf("- Claude Code: `claude plugin install");
    const claudeCode = step0.slice(install, step0.indexOf("- Codex:", install));
    expect(install).toBeGreaterThan(-1);
    expect(claudeCode).toContain("ask whether to turn the plugin on");
    expect(claudeCode).toContain("Either answer is fine: this setup doesn't need it in this session.");
  });

  it("invalidates chat tokens through the app's existing sign-out form", () => {
    const guide = files.get("skills/stigmer-setup/SKILL.md") ?? "";
    const step = guide.slice(guide.indexOf("## 4."), guide.indexOf("## 5.")).replace(/\s+/g, " ");
    expect(step).toContain("Keep the app's sign-out form, action and method");
    expect(step).toContain("onSubmit={() => tokens.invalidate()}");
    expect(step).toContain("Don't add a second form or put a form inside a paragraph");
  });

  it("has the app's own look set where the app is dark, since the handover writes light (stigmer#3627)", () => {
    const guide = files.get("skills/stigmer-setup/SKILL.md") ?? "";
    const step4 = guide.slice(guide.indexOf("## 4."), guide.indexOf("## 5."));
    expect(step4).toContain('The handover writes `colorMode="light"`');
    expect(step4).toContain("when the app has a dark\n   theme");
  });

  // The page the handover writes is as tall as the window: under an app's own
  // top bar, its message box would end below the screen (stigmer#3610).
  it("has the chat go in the space the app's layout leaves, not the whole window's height, in both guides", () => {
    const where = "in the space their layout leaves for the page, in a box with a height; under a top bar that is not the whole window's height.";
    for (const folder of ["stigmer-setup", "stigmer-integrate"]) {
      expect(oneLine(files.get(`skills/${folder}/SKILL.md`) ?? ""), folder).toContain(`on the page where their users would use the agent, ${where}`);
    }
  });

  // A token route that trusts an unchecked cookie or token lets anyone act as
  // anyone, and the coding agent is the one who writes that line (stigmer#4009).
  it("has the token route return only a user the backend has verified, and says what to do when the route can't check or nothing checks", () => {
    const rule = "a user the backend has verified";
    const never = "an ID from a cookie or token it hasn't checked";

    const setup = files.get("skills/stigmer-setup/SKILL.md") ?? "";
    expect(oneLine(setup.slice(setup.indexOf("## 2."), setup.indexOf("## 3.")))).toContain("where the backend checks who is signed in");
    const step4 = oneLine(setup.slice(setup.indexOf("## 4."), setup.indexOf("## 5.")));
    expect(step4).toContain(`Return only ${rule}`);
    expect(step4).toContain(`Never return ${never}`);
    expect(step4).toContain("When the route's own server can't check it, send the user's token to their backend that can");
    expect(step4).toContain("When nothing in the app checks (a demo sign-in, as in the sample shop), use its session read as it is, and tell the person");

    const integrate = files.get("skills/stigmer-integrate/SKILL.md") ?? "";
    const chat = oneLine(integrate.slice(integrate.indexOf("### Put the chat in their React app")));
    expect(chat).toContain(`returning only ${rule}, never ${never}`);
    expect(chat).toContain("When nothing in the app checks (a demo sign-in), use its session read as it is and say so.");
  });
});

describe("npmCommand", () => {
  it("runs the npm that runs the build through this Node, so Windows never spawns a bare npm (stigmer/stigmer#3174)", () => {
    expect(npmCommand({ npm_execpath: "C:\\npm\\bin\\npm-cli.js" }, "C:\\node\\node.exe")).toEqual([
      "C:\\node\\node.exe",
      ["C:\\npm\\bin\\npm-cli.js"],
    ]);
  });

  it("falls back to a bare npm only outside an npm script", () => {
    expect(npmCommand({}, "/usr/bin/node")).toEqual(["npm", []]);
    expect(npmCommand({ npm_execpath: "" }, "/usr/bin/node")).toEqual(["npm", []]);
  });
});
