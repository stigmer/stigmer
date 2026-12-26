// The archives the sample organization's library and evals are pushed as:
// a skill's SKILL.md, a plugin in Claude Code's layout (manifest, skills,
// MCP servers, a hook, a subagent, and for ledger-tools its own eval
// suite), and an agent's own eval suite, each case a prompt, its graders
// and its stand-in servers, in the plugin-eval format the server reads
// (@stigmer/plugin-package's read-eval-suite.ts). Written with the
// server's own deterministic archiver, so the same record pushes the same
// bytes and a re-seed mints no version.
// Domain: development tool (the sample organization).
import yaml from "js-yaml";

import { writeArchive } from "../../src/archive/write.js";
import { promptFile } from "../../src/domain/eval/case-files.js";
import { LIBRARY, LOADED } from "./record/agents.js";
import { TESTS, type CaseGrader, type RecordCase } from "./record/quality.js";

const encoder = new TextEncoder();
const zip = (files: Record<string, string>): Uint8Array => writeArchive(Object.entries(files).map(([path, text]) => ({ path, bytes: encoder.encode(text) })));

/** One skill's SKILL.md: its name and line as frontmatter, then what it teaches. */
function skillDoc(name: string, line: string): string {
  return `---\nname: ${name}\ndescription: ${JSON.stringify(line)}\n---\n\n# ${name}\n\n${line}\n`;
}

/** The line the library gives a skill, or one made from its name for a plugin's own. */
function skillLine(name: string): string {
  return LIBRARY.skills.find(([n]) => n === name)?.[1] ?? `How Acme handles ${name.replace(/-/g, " ")}.`;
}

/** A skill of the organization's library, as pushed. */
export function skillArchive(name: string): Uint8Array {
  return zip({ "SKILL.md": skillDoc(name, skillLine(name)) });
}

/** What each library plugin brings, as its line counts it (LIBRARY.plugins). */
const PLUGIN_PARTS: Readonly<Record<string, { skills: readonly string[]; servers: ReadonlyArray<readonly [string, string, string?]>; hook: boolean; agent?: readonly [string, string] }>> = {
  "ledger-tools": { skills: LOADED.plugins[0].skills, servers: [["erp", "https://erp.acme.example/mcp", "ERP_API_TOKEN"]], hook: true },
  "month-end": { skills: LOADED.plugins[1].skills, servers: [], hook: false, agent: ["close-reviewer", "Reviews the close checklist before sign-off."] },
  "audit-trail": { skills: LOADED.plugins[2].skills, servers: [], hook: true },
  "github-review": { skills: ["review-checklist", "commit-style"], servers: [["github", "https://github-mcp.acme.example/mcp", "GITHUB_TOKEN"]], hook: false },
  "slack-notify": { skills: [], servers: [["slack", "https://slack-mcp.acme.example/mcp", "SLACK_BOT_TOKEN"]], hook: false },
};

/** A library plugin in Claude Code's layout; ledger-tools carries its three eval cases. */
export function pluginArchive(name: string): Uint8Array {
  const parts = PLUGIN_PARTS[name];
  const line = LIBRARY.plugins.find(([n]) => n === name)?.[1] ?? "";
  if (parts === undefined) throw new Error(`the library has no plugin ${name}`);
  const files: Record<string, string> = {
    ".claude-plugin/plugin.json": `${JSON.stringify({ name, version: "1.0.0", description: line }, null, 2)}\n`,
  };
  for (const skill of parts.skills) files[`skills/${skill}/SKILL.md`] = skillDoc(skill, skillLine(skill));
  if (parts.servers.length > 0) {
    const servers = Object.fromEntries(
      parts.servers.map(([server, url, secret]) => [server, { type: "http", url, headers: secret === undefined ? {} : { Authorization: `Bearer \${${secret}}` } }]),
    );
    files[".mcp.json"] = `${JSON.stringify({ mcpServers: servers }, null, 2)}\n`;
  }
  if (parts.hook) {
    files["hooks/hooks.json"] = `${JSON.stringify({ hooks: { PreToolUse: [{ matcher: "Write", hooks: [{ type: "command", command: "echo checked" }] }] } }, null, 2)}\n`;
  }
  if (parts.agent !== undefined) {
    const [agent, said] = parts.agent;
    files[`agents/${agent}.md`] = `---\nname: ${agent}\ndescription: ${JSON.stringify(said)}\n---\n\n${said}\n`;
  }
  if (name === "ledger-tools") Object.assign(files, suiteFiles("evals/", ["vendor-lookup-typo", "reconcile-bank-feed", "accrual-at-month-end"], TESTS));
  return zip(files);
}

/** The grader entries a record case's checks write in its case.yaml. */
function gradersOf(record: RecordCase): Array<Record<string, unknown>> {
  const checks = record.checks;
  const pass = checks.filter(([kind]) => kind === "llm").map(([, text]) => text);
  const fail = checks.filter(([kind]) => kind === "llm-not").map(([, text]) => text);
  const out: Array<Record<string, unknown>> = [];
  checks.forEach(([kind, value], i) => {
    const name = `check-${i + 1}`;
    if (kind === "file_exists") out.push({ name, type: "file_exists", path: value });
    if (kind === "regex") out.push({ name, type: "regex", pattern: value, flags: "i" });
    if (kind === "tool_used") out.push({ name, type: "tool_used", tool: toolName(record, value) });
    if (kind === "tool_not_used") out.push({ name, type: "tool_used", tool: toolName(record, value), min: 0, max: 0 });
  });
  if (pass.length > 0 || fail.length > 0) {
    const criteria = [...pass.map((t) => `PASS if the response does this: ${t}.`), ...fail.map((t) => `FAIL if the response does this: ${t}.`)].join("\n");
    out.push({ name: "criteria", type: "llm", criteria });
  }
  return out;
}

/** A tool's name as Claude Code names it: a stand-in server's tool reads mcp__<server>__<tool>. */
function toolName(own: RecordCase, tool: string): string {
  for (const record of [own, ...Object.values(TESTS)]) {
    for (const [server, tools] of record.stands) if (tools.split(", ").includes(tool)) return `mcp__${server}__${tool}`;
  }
  return `mcp__erp__${tool}`;
}

/** The answer a stand-in tool gives: one plain line, as a fixed mock's body. */
function mockAnswer(tool: string): string {
  const answers: Record<string, string> = {
    list_entries: "12 entries for the month, each with its account, vendor and amount.",
    propose_adjustment: "Proposal saved, waiting for a person to approve it.",
    post_adjustment: "Posted.",
    lookup_vendor: "Meridian Supplies, invoice dated 2026-06-30.",
    list_purchase_orders: "3 open purchase orders.",
    get_rate: "GBP to USD for May: 1.27.",
    list_transactions: "18 transactions last week.",
  };
  return answers[tool] ?? "Done.";
}

/** One case's files under `<dir><name>/`: its prompt, its case.yaml and a fixed mock per stand-in tool. */
function caseFiles(dir: string, name: string, record: RecordCase): Record<string, string> {
  const files: Record<string, string> = {
    [`${dir}${name}/prompt.md`]: promptFile(record.ask, record.tools),
    [`${dir}${name}/case.yaml`]: yaml.dump({ schema_version: "1.1", name, description: record.good, runs: 3, graders: gradersOf(record) }, { lineWidth: 200 }),
  };
  for (const [server, tools] of record.stands) {
    for (const tool of tools.split(", ")) files[`${dir}${name}/mocks/${server}/${tool}.md`] = `---\ntype: fixed\n---\n${mockAnswer(tool)}\n`;
  }
  return files;
}

/** A suite's files: each named case of `tests`, under `dir`. */
function suiteFiles(dir: string, names: readonly string[], tests: Readonly<Record<string, RecordCase>>): Record<string, string> {
  const files: Record<string, string> = {};
  for (const name of names) {
    const record = tests[name];
    if (record === undefined) throw new Error(`the record has no case ${name}`);
    // A key that names its folder ("<folder>/<case>") keeps it, so two folders may hold cases of one name.
    Object.assign(files, caseFiles(dir, name.includes("/") ? name : (record.name ?? name), record));
  }
  return files;
}

/** An agent's own eval suite, its cases at the archive's root. */
export function evalArchive(names: readonly string[], tests: Readonly<Record<string, RecordCase>> = TESTS): Uint8Array {
  return zip(suiteFiles("", names, tests));
}
