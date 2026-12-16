/**
 * The maintainer's report: what each entry becomes, in the product's words.
 *
 * Pins: the "Becomes" column counts an entry's skills, subagents and
 * servers, each singular or plural by its count, and an entry that becomes
 * nothing names the components it does carry; and the sections the refresh's
 * pull request body carries print a vendor's words only as code.
 */

import { describe, expect, it } from "vitest";

import { classifyCatalogues } from "../scripts/audit/classify.js";
import type { CatalogueFacts, EntryFacts, EntryRead } from "../scripts/audit/entries.js";
import { renderMarkdown } from "../scripts/audit/report.js";
import type { AuditSource } from "../scripts/audit/sources.js";

const SOURCE: AuditSource = { name: "cursor-plugins", repo: "cursor/plugins", marketplace: ".cursor-plugin/marketplace.json" };

const readOk = (overrides: Partial<Extract<EntryRead, { ok: true }>>): EntryRead => ({
  ok: true,
  dialect: "cursor",
  skills: [],
  subAgents: [],
  servers: [],
  variables: [],
  hookEvents: [],
  ignored: [],
  warnings: [],
  digest: "0".repeat(64),
  filesIncluded: 3,
  ...overrides,
});

const entry = (name: string, read: EntryRead): EntryFacts => ({
  source: SOURCE,
  commit: "a".repeat(40),
  name,
  dir: name,
  licence: { licence: "mit", path: `${name}/LICENSE` },
  read,
});

function rowOf(entries: readonly EntryFacts[], name: string): string {
  const catalogue: CatalogueFacts = {
    source: SOURCE,
    commit: "a".repeat(40),
    marketplacePath: "marketplace.json",
    dialect: "cursor",
    entries,
    dropped: [],
    rootLicence: { licence: "none" },
  };
  const markdown = renderMarkdown({ generatedAt: "2026-10-12T00:00:00Z", catalogues: [catalogue], verdicts: classifyCatalogues([catalogue], new Map()), probes: [] });
  const row = markdown.split("\n").find((line) => line.startsWith(`| \`${name}\` |`));
  if (row === undefined) throw new Error(`no row for ${name}`);
  return row;
}

describe("renderMarkdown", () => {
  it("counts an entry's skills and subagents in the product's words", () => {
    const entries = [
      entry("reviewers", readOk({ skills: ["review"], subAgents: ["security", "style"] })),
      entry("one-agent", readOk({ subAgents: ["triage"] })),
    ];
    expect(rowOf(entries, "reviewers")).toContain("| 1 skill, 2 subagents |");
    expect(rowOf(entries, "one-agent")).toContain("| 1 subagent |");
  });

  it("names what an entry that becomes nothing carries", () => {
    const entries = [entry("rules-only", readOk({ ignored: [{ kind: "rules", path: "rules" }] }))];
    expect(rowOf(entries, "rules-only")).toContain("| nothing (rules) |");
  });

  it("lists the variables the reader had to infer, each as code", () => {
    const catalogue: CatalogueFacts = {
      source: SOURCE,
      commit: "a".repeat(40),
      marketplacePath: "marketplace.json",
      dialect: "cursor",
      entries: [entry("keyed", readOk({ skills: ["s"] }))],
      dropped: [],
      rootLicence: { licence: "none" },
    };
    const judged = classifyCatalogues([catalogue], new Map());
    const verdicts = { ...judged, entries: judged.entries.map((e) => ({ ...e, flags: { ...e.flags, inferredVariables: ["API_KEY", "REGION"] } })) };
    expect(renderMarkdown({ generatedAt: "2026-10-12T00:00:00Z", catalogues: [catalogue], verdicts, probes: [] })).toContain("- `cursor-plugins/keyed`: `API_KEY`, `REGION`\n");
  });

  it("prints a vendor's URLs, server names and issuers as code, so nothing of theirs is a mention, a reference or markup", () => {
    const hostile = "https://login.example\n\nCloses #1 `@stigmer/everyone` | <!-- ";
    const inert = "`https://login.example Closes #1 '@stigmer/everyone' \\| <!--`";
    const verdicts = {
      ...classifyCatalogues([], new Map()),
      authoredCandidates: [{ url: hostile, reachability: "open" as const, namedBy: [{ source: "cursor-plugins", entry: "a", server: hostile }] }],
      preRegisteredVendors: [{ issuer: hostile, metadataUrl: hostile, servers: [{ source: "cursor-plugins", entry: "a", server: hostile, url: hostile }] }],
    };
    const markdown = renderMarkdown({ generatedAt: "2026-10-12T00:00:00Z", catalogues: [], verdicts, probes: [] });
    expect(markdown).toContain(`| ${inert} | open | \`cursor-plugins/a\` (${inert}) |`);
    expect(markdown).toContain(`- ${inert} (metadata: ${inert})\n  - \`cursor-plugins/a\` ${inert}: ${inert}\n`);
    expect(markdown).not.toContain("\nCloses");
  });
});
