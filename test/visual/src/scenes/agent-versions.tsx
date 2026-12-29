// The agent page's Versions tab, drawn in every state its approved drawing
// shows, on the drawing's own world: the ledger reviewer's eight versions,
// saved by Ada Lovelace, Grace Hopper and a build from git, each numbered,
// with its note, what it changed and how it did; one opened, compared, seen
// as it was, tagged, gone back to; and the states around them (a first
// version, none yet, twelve, sixty from git with the next page loaded or
// failing, loading, a failed read, gone back before, a skill deleted since,
// Go back refused for an admin's MCP server or a subagent the viewer can't
// run, a teammate's save in between, Tag it refused), for the agent's
// owner, a reader, and a guest from another organization it is shared with.
//
// The world, dated as the drawing dates it against the samples' day
// (2026-07-20): version 7 (tagged stable) is the overview's loaded agent.
// Version 8 (Grace, Jul 16, "Cheaper settings for month-end. It posts small
// fixes itself now.") lets it post small fixes, turns thinking off and caps
// a message at $0.50, and does worse: 14 answers, 4 with a problem, 3 of 5
// cases, against version 7's 26, 2 and 4 of 5. Each older version takes a
// step back toward the first, Feb 3's: one skill, one server, no computer.
// Every count is the drawing's own.

import { clone, create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError, type ConnectRouter } from "@connectrpc/connect";
import {
  AgentSchema,
  type Agent,
} from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import {
  AgentSpecSchema,
  type AgentSpec,
} from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import {
  AgentVersionEntrySchema,
  ListAgentVersionsResponseSchema,
  type AgentVersionEntry,
  type ListAgentVersionsResponse,
} from "@stigmer/apis/ai/stigmer/agentic/agent/v1/version_pb";
import { EvalSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import {
  EvalRunSchema,
  type EvalRun,
} from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import { EvalRunPhase, EvalRunTryState } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import { ThinkingMode } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import { AgentQualityReportSchema } from "@stigmer/apis/ai/stigmer/agentic/score/v1/io_pb";
import { Computer } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { ApiResourceAuditActorSchema } from "@stigmer/apis/ai/stigmer/commons/apiresource/status_pb";
import { OrganizationSchema } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/api_pb";
import { AgentDetailView } from "@stigmer/react-sdk";
import { ORGANIZATION } from "../fixtures.ts";
import {
  agentRoutes,
  MENU,
  START_SESSION,
  type AgentPage,
  type AgentSave,
} from "./agent.tsx";
import { bareAgent, loadedAgent, LOADED_READS } from "./agent-anatomy.tsx";
import type { Drawing } from "./drawing.ts";

const DAY_MS = 86_400_000;
const ORG_ID = ORGANIZATION.metadata?.id ?? "";

/** Every drawn state of the Versions tab. */
export type VersionsState =
  | "main"
  | "seven"
  | "one"
  | "none"
  | "twelve"
  | "sixty"
  | "sixty-failed"
  | "fixed"
  | "back"
  | "gone"
  | "going"
  | "done"
  | "refused-admin"
  | "refused-subagent"
  | "conflict"
  | "tag-refused"
  | "loading"
  | "failed";

/** Who is looking: the agent's owner, a person who may only read it, or a guest from another organization it is shared with. */
export type VersionsViewer = "owner" | "reader" | "guest";

/** A version's hash: 64 hex characters from its number, as the server's look. */
export function hashOf(n: number): string {
  const head =
    DRAWN_CODES[n] ??
    `${((n * 2_654_435_761) >>> 0).toString(16)}00000000`.slice(0, 8);
  const code = `${head}${["4d2b", "a1c9", "07ee", "5b3f"][n % 4]}`;
  return `${code}${code}${code}${code}${code}${code}`.slice(0, 64);
}

/** The first eight characters of each version's code, as the drawing shows them. */
const DRAWN_CODES: Readonly<Record<number, string>> = {
  1: "5d1e8c20",
  2: "71b0f4aa",
  3: "0aa7c1d4",
  4: "c44d90be",
  5: "17e6a9b2",
  6: "4b82d0c5",
  7: "9f3c1a7e",
  8: "e20b6f93",
  9: "ab41c7e2",
  10: "bc52d8f3",
  11: "cd63e9a4",
  12: "de74fab5",
};

/** A day of the drawing's, at a time of day (UTC), as the gallery's clock reads it. */
function onDay(day: string, time = "10:00"): Date {
  return new Date(`${day}T${time}:00.000Z`);
}

const PEOPLE = {
  ada: { id: "ia-ada", displayName: "Ada Lovelace", email: "ada@acme.example" },
  grace: {
    id: "ia-grace",
    displayName: "Grace Hopper",
    email: "grace@acme.example",
  },
  // A deploy key has no name: its saves are said by its address.
  build: { id: "sa-build", displayName: "", email: "build@acme.example" },
  deploy: { id: "sa-deploy", displayName: "", email: "deploy@acme.example" },
} as const;
type Saver = (typeof PEOPLE)[keyof typeof PEOPLE];

/** Who saved a version, when, and its note. */
interface Meta {
  readonly day: string;
  readonly time?: string;
  readonly by: Saver;
  readonly note?: string;
}

/** The ledger reviewer's eight versions, as the drawing dates them. */
const META: readonly Meta[] = [
  { day: "2026-02-03", by: PEOPLE.ada },
  { day: "2026-03-10", by: PEOPLE.ada },
  {
    day: "2026-04-20",
    by: PEOPLE.build,
    note: "From git: agents/ledger-reviewer.yaml at 4f2c91e",
  },
  { day: "2026-05-18", by: PEOPLE.grace },
  { day: "2026-06-12", by: PEOPLE.ada },
  {
    day: "2026-06-30",
    by: PEOPLE.ada,
    note: "Add the banking server, read-only",
  },
  { day: "2026-07-09", by: PEOPLE.ada },
  {
    day: "2026-07-16",
    by: PEOPLE.grace,
    note: "Cheaper settings for month-end. It posts small fixes itself now.",
  },
];

/** The twelve-version world: weekly saves from Apr 22, Opus tried at 5 and dropped at 9. */
const TWELVE_META: readonly Meta[] = [
  "2026-04-22",
  "2026-04-29",
  "2026-05-06",
  "2026-05-13",
  "2026-05-20",
  "2026-05-27",
  "2026-06-04",
  "2026-06-11",
  "2026-06-18",
  "2026-06-25",
  "2026-07-02",
  "2026-07-09",
].map((day, i) => {
  const n = i + 1;
  const by =
    n % 4 === 0 ? PEOPLE.build : n % 3 === 0 ? PEOPLE.grace : PEOPLE.ada;
  const note = {
    4: "From git: agents/ledger-reviewer.yaml at 9be20d4",
    5: "Try Opus for the close",
    9: "Back to Sonnet: Opus cost too much",
    12: "From git: agents/ledger-reviewer.yaml at c03a7f1",
  }[n];
  return { day, by, ...(note !== undefined ? { note } : {}) };
});

const POST_RULE =
  "- Never post an adjustment yourself. Propose it and ask first.";
const SMALL_FIXES =
  "- Post an adjustment under $200 yourself. Propose larger ones and ask first.";
const CLOSED_RULE = "- Do not change entries from a closed month.";
const ASK_FIRST =
  "## When to ask first\n- The vendor is new, or the ERP has no record of it.\n- One adjustment would move more than 5% of an account's month.\n- Two accounts would fit equally well.\n\n";

/** receipt-matcher's own version 2, which versions 4 to 6 pin. */
const EXTRA_RULES = [
  "- Name the entry's ID in every proposal.",
  "- Round every amount to the cent.",
  "- Say which month each entry belongs in.",
  "- Quote the vendor's name as the ERP spells it.",
  "- List entries you skipped, and why.",
  "- Put the largest adjustment first.",
];

export const RECEIPT_MATCHER_V2 = "3c7346e3".repeat(8);

/** Each subagent's id, which a stored reference holds. */
const SUBAGENT_IDS: Readonly<Record<string, string>> = {
  "receipt-matcher": "agt_00000000000000000000000043",
  "vendor-checker": "agt_00000000000000000000000044",
};

/** The loaded agent's definition, the drawing's version 7, to step from. */
function seven(): AgentSpec {
  const spec = clone(AgentSpecSchema, loadedAgent().spec!);
  // A stored reference holds its agent's id; the server names it again by slug.
  for (const ref of spec.subagents) ref.id = SUBAGENT_IDS[ref.slug] ?? "";
  return spec;
}

/** Keeps only the hook groups whose matcher `keep` names. */
function keepHooks(spec: AgentSpec, keep: readonly string[]): void {
  for (const hooks of spec.hooks) {
    if (hooks.source.case !== "inline") continue;
    hooks.source.value.groups = hooks.source.value.groups.filter((group) =>
      keep.includes(group.matcher),
    );
  }
  spec.hooks = spec.hooks.filter(
    (hooks) =>
      hooks.source.case !== "inline" || hooks.source.value.groups.length > 0,
  );
}

function dropEnv(spec: AgentSpec, keys: readonly string[]): void {
  for (const key of keys) delete spec.env[key];
}

/** The ledger reviewer's definition at version `n` of the drawing's eight. */
function ledgerSpec(n: number): AgentSpec {
  const spec = seven();
  if (n === 8) {
    spec.instructions = spec.instructions.replace(POST_RULE, SMALL_FIXES);
    spec.disallowedTools = [];
    spec.runConfig!.thinkingMode = ThinkingMode.DISABLED;
    spec.runConfig!.maxCostUsd = 0.5;
    return spec;
  }
  if (n === 7) return spec;
  // Version 6 and older: the 10% rule, receipt-matcher pinned, no run settings past the model, no summary check.
  spec.instructions = spec.instructions.replace("5%", "10%");
  const matcher = spec.subagents.find((ref) => ref.slug === "receipt-matcher");
  if (matcher !== undefined) matcher.version = RECEIPT_MATCHER_V2;
  spec.runConfig = {
    ...spec.runConfig!,
    serviceTier: 0,
    thinkingMode: 0,
    maxCostUsd: 0,
  };
  dropEnv(spec, ["REPORT_FORMAT"]);
  keepHooks(spec, ["Write", "mcp__ledger__propose_adjustment"]);
  if (n === 6) return spec;
  // Version 5 and older: no banking server.
  spec.mcpServers = spec.mcpServers.filter(
    (server) => server.name !== "banking",
  );
  spec.subagents = spec.subagents.filter(
    (ref) => ref.slug !== "vendor-checker",
  );
  spec.tools = spec.tools.filter((tool) => !tool.startsWith("mcp__banking__"));
  dropEnv(spec, ["BANK_CLIENT_SECRET"]);
  if (n === 5) return spec;
  // Version 4 and older: no "When to ask first".
  spec.instructions = spec.instructions.replace(
    ASK_FIRST.replace("5%", "10%"),
    "",
  );
  if (n === 4) return spec;
  // Version 3: one plugin, Sonnet 4.5, no subagent, one hook.
  spec.skillRefs = spec.skillRefs.filter(
    (ref) => ref.slug !== "capitalization-rules",
  );
  spec.plugins = spec.plugins.filter((ref) => ref.slug === "ledger-tools");
  spec.subagents = [];
  spec.runConfig = { ...spec.runConfig!, modelName: "claude-sonnet-4.5" };
  keepHooks(spec, ["mcp__ledger__propose_adjustment"]);
  if (n === 3) return spec;
  // Version 2: no plugin, no computer.
  spec.plugins = [];
  spec.tools = ["Read", "Grep", "mcp__ledger__*"];
  spec.computer = Computer.NONE;
  spec.environmentRef = undefined;
  if (n === 2) return spec;
  // Version 1: the short instructions, one skill, one secret.
  spec.instructions = bareAgent().spec!.instructions;
  spec.skillRefs = spec.skillRefs.filter(
    (ref) => ref.slug === "chart-of-accounts",
  );
  spec.disallowedTools = [];
  dropEnv(spec, ["FISCAL_YEAR_START", "MATERIALITY_USD"]);
  spec.hooks = [];
  return spec;
}

/** The twelve-version world's definition at `n`: a skill added at 3, Opus from 5 to 8, a hook and a setting dropped, a subagent dropped at 11. */
function twelveSpec(n: number): AgentSpec {
  const spec = seven();
  // Every second save adds one rule after the closed-month one.
  spec.instructions = spec.instructions.replace(
    CLOSED_RULE,
    [CLOSED_RULE, ...EXTRA_RULES.slice(0, Math.floor(n / 2))].join("\n"),
  );
  if (n >= 3)
    spec.skillRefs.push({
      ...spec.skillRefs[0]!,
      slug: "vendor-terms",
    });
  if (n >= 5 && n <= 8)
    spec.runConfig = { ...spec.runConfig!, modelName: "claude-opus-4.6" };
  if (n >= 7) keepHooks(spec, ["Write", "mcp__ledger__propose_adjustment"]);
  if (n >= 8) dropEnv(spec, ["REPORT_FORMAT"]);
  if (n >= 11)
    spec.subagents = spec.subagents.filter(
      (ref) => ref.slug !== "vendor-checker",
    );
  return spec;
}

/** The invoice matcher, sixty versions from git: each a new tolerance. */
function invoiceSpec(n: number): AgentSpec {
  return create(AgentSpecSchema, {
    description:
      "Matches an invoice against its purchase order and lists every line that differs.",
    instructions: `Match each invoice against its purchase order.\n\nFor every line, check the quantity, the unit price and the total.\nList every line that differs by more than $${(n % 7) + 1} or ${(n % 3) + 1} units.\nHand back one table: the invoice line, the order line and the difference.`,
    harness: seven().harness,
    computer: Computer.NONE,
    runConfig: { modelName: "claude-sonnet-4.6" },
    skillRefs: [
      { org: ORG_ID, kind: ApiResourceKind.skill, slug: "purchase-orders" },
    ],
    mcpServers: [{ name: "ledger", url: "https://ledger.acme.example/mcp" }],
    tools: ["Read", "mcp__ledger__*"],
    env: {
      LEDGER_API_TOKEN: {
        isSecret: true,
        description: "Reads and proposes entries on the ledger server.",
      },
    },
  });
}

/** A skill deleted since: the server keeps its id and blanks its name. */
function withDeleted(spec: AgentSpec, deleted: string | undefined): AgentSpec {
  if (deleted === undefined) return spec;
  for (const ref of spec.skillRefs)
    if (ref.slug === deleted) {
      ref.id = `skl_${deleted}`;
      ref.slug = "";
    }
  return spec;
}

/** The world a state draws: its versions newest first, the current one, and the agent. */
export interface World {
  readonly entries: readonly AgentVersionEntry[];
  readonly agent: Agent;
  /** The drawing's results table for it, and how many cases the agent has. */
  readonly results: keyof typeof RESULTS | null;
  readonly cases: number;
}

function versionEntry(
  n: number,
  spec: AgentSpec,
  meta: Meta,
  current: number,
  tag?: string,
): AgentVersionEntry {
  return create(AgentVersionEntrySchema, {
    versionHash: hashOf(n),
    number: n,
    appliedAt: timestampFromDate(onDay(meta.day, meta.time)),
    appliedBy: meta.by,
    message: meta.note ?? "",
    isCurrent: n === current,
    tag: tag ?? "",
    specSnapshot: spec,
  });
}

/** `base` at definition `spec`, current at version `current`, last saved at `saved`. */
function agentAt(
  base: Agent,
  spec: AgentSpec,
  current: number,
  saved: Meta,
): Agent {
  const agent = clone(AgentSchema, base);
  agent.spec = clone(AgentSpecSchema, spec);
  if (agent.metadata !== undefined) agent.metadata.etag = "etag-1";
  if (agent.status !== undefined) {
    agent.status.versionHash = current > 0 ? hashOf(current) : "";
    const audit = agent.status.audit?.specAudit;
    if (audit !== undefined) {
      audit.updatedAt = timestampFromDate(onDay(saved.day, saved.time));
      audit.updatedBy = create(ApiResourceAuditActorSchema, saved.by);
    }
  }
  return agent;
}

/** A history of `metas.length` versions from `specOf`, newest first. */
function history(
  specOf: (n: number) => AgentSpec,
  metas: readonly Meta[],
  current: number,
  tags: Readonly<Record<number, string>>,
): AgentVersionEntry[] {
  return metas
    .map((meta, i) =>
      versionEntry(i + 1, specOf(i + 1), meta, current, tags[i + 1]),
    )
    .reverse();
}

/** The versions world `state` draws; Quality draws its states on the same worlds. */
export function worldOf(state: VersionsState): World {
  if (state === "none") {
    const agent = agentAt(bareAgent(), bareAgent().spec!, 0, {
      day: "2026-07-19",
      by: PEOPLE.ada,
    });
    return { entries: [], agent, results: null, cases: 0 };
  }
  if (state === "one") {
    const meta: Meta = { day: "2026-07-20", time: "09:40", by: PEOPLE.ada };
    const spec = bareAgent().spec!;
    return {
      entries: [versionEntry(1, spec, meta, 1)],
      agent: agentAt(bareAgent(), spec, 1, meta),
      results: null,
      cases: 0,
    };
  }
  if (state === "twelve") {
    return {
      entries: history(twelveSpec, TWELVE_META, 12, { 10: "stable" }),
      agent: agentAt(loadedAgent(), twelveSpec(12), 12, TWELVE_META[11]!),
      results: "twelve",
      cases: 36,
    };
  }
  if (state === "sixty" || state === "sixty-failed") {
    const metas: Meta[] = Array.from({ length: 60 }, (_, i) => {
      const n = i + 1;
      const at = new Date(
        onDay("2026-07-20", "11:00").getTime() - (60 - n) * 2.9 * DAY_MS,
      );
      return {
        day: at.toISOString().slice(0, 10),
        by: PEOPLE.deploy,
        note: `From git: agents/invoice-matcher.yaml at ${((n * 40_503) >>> 0).toString(16).padStart(7, "0").slice(0, 7)}`,
      };
    });
    const base = clone(AgentSchema, loadedAgent());
    if (base.metadata !== undefined) {
      base.metadata.id = "agt_00000000000000000000000060";
      base.metadata.name = "Invoice matcher";
      base.metadata.slug = "invoice-matcher";
    }
    const created = base.status?.audit?.specAudit;
    if (created !== undefined)
      created.createdBy = create(ApiResourceAuditActorSchema, PEOPLE.grace);
    if (base.status !== undefined) base.status.serverSignIns = [];
    return {
      entries: history(invoiceSpec, metas, 60, {}),
      agent: agentAt(base, invoiceSpec(60), 60, metas[59]!),
      results: "sixty",
      cases: 0,
    };
  }
  if (state === "fixed") {
    // Version 8 fixes version 7's vendor-credit dates, saved this morning.
    const fix = (n: number) => {
      if (n < 8) return ledgerSpec(n);
      const spec = ledgerSpec(7);
      spec.instructions = spec.instructions.replace(
        CLOSED_RULE,
        `${CLOSED_RULE}\n- Give each vendor credit the date on the vendor's invoice, as the lookup shows it.`,
      );
      return spec;
    };
    const metas = [
      ...META.slice(0, 7),
      {
        day: "2026-07-20",
        time: "08:02",
        by: PEOPLE.ada,
        note: "Give each vendor credit the invoice's date",
      },
    ];
    return {
      entries: history(fix, metas, 8, { 7: "stable" }),
      agent: agentAt(loadedAgent(), fix(8), 8, metas[7]!),
      results: "fixed",
      cases: 6,
    };
  }
  const count = state === "seven" ? 7 : 8;
  const current =
    state === "back" || state === "refused-admin"
      ? 5
      : state === "done"
        ? 7
        : count;
  const deleted = state === "gone" ? "expense-policy" : undefined;
  // Gone back to 5 two days ago; gone back to 7 just now.
  const saved: Meta =
    state === "back" || state === "refused-admin"
      ? { day: "2026-07-18", by: PEOPLE.ada }
      : state === "done"
        ? { day: "2026-07-20", time: "11:00", by: PEOPLE.ada }
        : META[count - 1]!;
  const specOf = (n: number) => withDeleted(ledgerSpec(n), deleted);
  return {
    entries: history(specOf, META.slice(0, count), current, { 7: "stable" }),
    agent: agentAt(loadedAgent(), specOf(current), current, saved),
    results:
      state === "seven"
        ? "seven"
        : state === "back" || state === "refused-admin"
          ? "back"
          : "main",
    cases: 5,
  };
}

/**
 * How each version did, as the drawing counts it: [version, answers,
 * answers with a problem, passed the checks, thumbs up, thumbs down, judged,
 * passed the judge, cases ran, cases passed]. A version not listed wasn't
 * used in the last 90 days and no case ran on it.
 */
const RESULTS = {
  main: [
    [3, 16, 7, 10, 1, 2, 0, 0, 0, 0],
    [4, 20, 6, 15, 2, 2, 0, 0, 0, 0],
    [5, 12, 5, 9, 1, 2, 3, 1, 3, 1],
    [6, 24, 8, 19, 2, 4, 6, 3, 5, 2],
    [7, 26, 2, 24, 3, 1, 6, 6, 5, 4],
    [8, 14, 4, 10, 1, 4, 3, 1, 5, 3],
  ],
  seven: [
    [3, 16, 7, 10, 1, 2, 0, 0, 0, 0],
    [4, 20, 6, 15, 2, 2, 0, 0, 0, 0],
    [5, 12, 5, 9, 1, 2, 3, 1, 3, 1],
    [6, 24, 8, 19, 2, 4, 6, 3, 5, 2],
    [7, 40, 5, 37, 5, 2, 10, 8, 5, 4],
  ],
  fixed: [
    [3, 16, 7, 10, 1, 2, 0, 0, 0, 0],
    [4, 20, 6, 15, 2, 2, 0, 0, 0, 0],
    [5, 12, 5, 9, 1, 2, 3, 1, 3, 1],
    [6, 24, 8, 19, 2, 4, 6, 3, 5, 2],
    [7, 40, 5, 37, 5, 2, 10, 8, 6, 4],
    [8, 2, 0, 2, 1, 0, 1, 1, 6, 6],
  ],
  back: [
    [3, 16, 7, 10, 1, 2, 0, 0, 0, 0],
    [4, 20, 6, 15, 2, 2, 0, 0, 0, 0],
    [5, 15, 6, 11, 1, 3, 3, 1, 3, 1],
    [6, 24, 8, 19, 2, 4, 6, 3, 5, 2],
    [7, 26, 2, 24, 3, 1, 6, 6, 5, 4],
    [8, 11, 3, 8, 1, 3, 3, 1, 5, 3],
  ],
  twelve: [
    [1, 42, 12, 36, 6, 3, 11, 7, 0, 0],
    [2, 36, 9, 32, 4, 2, 9, 6, 0, 0],
    [3, 30, 8, 26, 3, 2, 8, 5, 0, 0],
    [4, 45, 10, 41, 4, 2, 12, 8, 0, 0],
    [5, 39, 9, 35, 4, 2, 10, 7, 0, 0],
    [6, 44, 10, 40, 4, 2, 11, 7, 0, 0],
    [7, 27, 6, 25, 2, 1, 7, 4, 0, 0],
    [8, 42, 9, 39, 3, 2, 11, 7, 0, 0],
    [9, 36, 6, 34, 2, 1, 9, 6, 0, 0],
    [10, 30, 6, 28, 2, 1, 8, 5, 0, 0],
    [11, 45, 7, 43, 2, 1, 12, 8, 0, 0],
    [12, 52, 9, 49, 3, 1, 13, 8, 32, 30],
  ],
  // What a guest in Globex sees: its own organization's answers, version 7's alone.
  guest: [[7, 9, 1, 8, 2, 1, 2, 2, 0, 0]],
  sixty: [
    [32, 7, 0, 7, 0, 0, 0, 0, 0, 0],
    [33, 4, 0, 4, 0, 0, 0, 0, 0, 0],
    [34, 6, 0, 6, 0, 0, 0, 0, 0, 0],
    [35, 3, 1, 3, 0, 1, 0, 0, 0, 0],
    [36, 5, 0, 5, 0, 0, 0, 0, 0, 0],
    [37, 7, 0, 7, 0, 0, 0, 0, 0, 0],
    [38, 4, 0, 4, 0, 0, 0, 0, 0, 0],
    [39, 6, 0, 6, 0, 0, 0, 0, 0, 0],
    [40, 3, 1, 3, 0, 1, 0, 0, 0, 0],
    [41, 5, 0, 5, 0, 0, 0, 0, 0, 0],
    [42, 7, 2, 7, 0, 2, 0, 0, 0, 0],
    [43, 4, 0, 4, 0, 0, 0, 0, 0, 0],
    [44, 6, 0, 6, 0, 0, 0, 0, 0, 0],
    [45, 3, 1, 3, 0, 1, 0, 0, 0, 0],
    [46, 5, 0, 5, 0, 0, 0, 0, 0, 0],
    [47, 7, 0, 7, 0, 0, 0, 0, 0, 0],
    [48, 4, 0, 4, 0, 0, 0, 0, 0, 0],
    [49, 6, 2, 6, 0, 2, 0, 0, 0, 0],
    [50, 3, 1, 3, 0, 1, 0, 0, 0, 0],
    [51, 5, 0, 5, 0, 0, 0, 0, 0, 0],
    [52, 7, 0, 7, 0, 0, 0, 0, 0, 0],
    [53, 4, 0, 4, 0, 0, 0, 0, 0, 0],
    [54, 6, 0, 6, 0, 0, 0, 0, 0, 0],
    [55, 3, 1, 3, 0, 1, 0, 0, 0, 0],
    [56, 5, 2, 5, 0, 2, 0, 0, 0, 0],
    [57, 7, 0, 7, 0, 0, 0, 0, 0, 0],
    [58, 4, 0, 4, 0, 0, 0, 0, 0, 0],
    [59, 6, 0, 6, 0, 0, 0, 0, 0, 0],
    [60, 3, 1, 3, 0, 1, 0, 0, 0, 0],
  ],
} as const;

/** The quality report's versions for `world`: each version's answers and the counts under them. */
function qualityOf(world: World) {
  const rows = world.results === null ? [] : RESULTS[world.results];
  const versions = rows
    .filter((row) => row[1] > 0)
    .map(([n, runs, problems, ok, up, down, judged, judgedOk]) => ({
      agentVersionHash: hashOf(n),
      summary: {
        runs,
        flaggedRuns: problems,
        metrics: [
          {
            metric: "run-health",
            evaluatorVersion: "health-v1",
            passed: ok,
            failed: runs - ok,
          },
          {
            metric: "feedback",
            evaluatorVersion: "",
            passed: up,
            failed: down,
          },
          {
            metric: "judge",
            evaluatorVersion: "judge-v2",
            passed: judgedOk,
            failed: judged - judgedOk,
          },
        ],
      },
    }));
  return {
    report: create(AgentQualityReportSchema, {
      fromDate: "",
      toDate: "",
      versions,
    }),
    flagged: [],
  };
}

/** The agent's latest finished eval run on version `n`: `passed` of the `ran` cases. */
/** The agent's own cases, in the order a version's eval run passes them: the ones that fail come last. */
const RUN_CASES = ["rent-over-budget", "posted-without-asking", "never-wrote-the-report", "two-currencies", "late-invoice", "wrong-invoice-date"];

function evalRun(
  agent: Agent,
  n: number,
  passed: number,
  ran: number,
): EvalRun {
  // Each case's own result, as the server lists it: a version's score is
  // read case by case (score/quality-view.ts), not from the totals.
  const names = Array.from({ length: ran }, (_, index) => RUN_CASES[index] ?? `month-end-check-${index + 1}`);
  const cases = names.map((caseName, index) => {
    const ok = index < passed;
    return {
      caseName,
      targets: [
        {
          passed: ok,
          passK: ok,
          withPlugin: {
            score: ok ? 1 : 0,
            gradedTries: 3,
            perfectRuns: ok ? 3 : 0,
            tries: [1, 2, 3].map((index) => ({ index, state: EvalRunTryState.graded, score: ok ? 1 : 0 })),
          },
        },
      ],
    };
  });
  return create(EvalRunSchema, {
    metadata: {
      id: `evr_0000000000000000000000${String(n).padStart(4, "0")}`,
      org: ORG_ID,
    },
    spec: {
      subject: { case: "agentId", value: agent.metadata?.id ?? "" },
    },
    status: {
      phase: EvalRunPhase.completed,
      agentVersionHash: hashOf(n),
      aggregates: {
        casesPassed: passed,
        casesTotal: ran,
        overallScore: passed / ran,
      },
      evals: [{ evalId: "evl_ledger", cases, aggregates: { casesPassed: passed, casesTotal: ran, overallScore: passed / ran } }],
    },
  });
}

/**
 * Another organization the agent is shared with, the guest's own: Acme's
 * child, whose read names its parent (the server fills it), so a guest
 * reads "acme/ledger-reviewer" and "belong to Acme" without being Acme's.
 */
export const GUEST_ORG = create(OrganizationSchema, {
  metadata: {
    id: "org_01jguestguestguestguestgue",
    slug: "globex",
    name: "Globex",
  },
  spec: { parentOrg: ORGANIZATION.metadata?.id ?? "" },
  status: { parent: { slug: ORGANIZATION.metadata?.slug ?? "", name: ORGANIZATION.metadata?.name ?? "" } },
});

/** How Go back's save answers: held open while it is in flight, or refused because Grace Hopper saved version 9 meanwhile. */
function saveOf(state: VersionsState, world: World): AgentSave {
  if (state === "going") return { kind: "hangs" };
  if (state !== "conflict") return { kind: "saves" };
  const spec = ledgerSpec(8);
  spec.instructions = spec.instructions.replace(
    SMALL_FIXES,
    `${SMALL_FIXES}\n- Name the entry's ID in every proposal.`,
  );
  const meta: Meta = { day: "2026-07-20", time: "10:58", by: PEOPLE.grace };
  const theirs = agentAt(loadedAgent(), spec, 9, meta);
  if (theirs.metadata !== undefined) theirs.metadata.etag = "etag-2";
  const theirHistory = create(ListAgentVersionsResponseSchema, {
    entries: [
      versionEntry(9, spec, meta, 9),
      ...world.entries.map((entry) => {
        const was = clone(AgentVersionEntrySchema, entry);
        was.isCurrent = false;
        return was;
      }),
    ],
  });
  return { kind: "stale", theirs, theirHistory };
}

/** The Versions tab of the ledger reviewer's page in `state`, as `viewer` sees it. */
export function agentVersionsScene(
  state: VersionsState,
  viewer: VersionsViewer = "owner",
): Drawing {
  const world = worldOf(state);
  const org = ORGANIZATION.metadata?.slug ?? "";
  const slug = world.agent.metadata?.slug ?? "";
  const page =
    state === "sixty" || state === "sixty-failed" ? 50 : world.entries.length;
  const firstPage = create(ListAgentVersionsResponseSchema, {
    entries: world.entries.slice(0, page),
    nextPageToken: page < world.entries.length ? "page-2" : "",
  });
  const evalRuns = (world.results === null ? [] : RESULTS[world.results])
    .filter((row) => row[8] > 0)
    .map((row) => evalRun(world.agent, row[0], row[9], row[8]))
    .reverse();
  const options: AgentPage = {
    agent: world.agent,
    versions: firstPage,
    quality: qualityOf(
      viewer === "guest" && world.results === "main"
        ? { ...world, results: "guest" }
        : world,
    ),
    parts: LOADED_READS,
    evals: {
      evals:
        world.cases > 0
          ? create(EvalSchema, {
              metadata: { id: "evl_ledger", org: ORG_ID },
              status: { caseCount: world.cases },
            })
          : null,
      plugins: [],
      evalRuns,
    },
    save: saveOf(state, world),
    versionReads: {
      list: (pageToken) => {
        if (state === "loading")
          return new Promise<ListAgentVersionsResponse>(() => undefined);
        if (state === "failed")
          throw new ConnectError(
            "the agent store did not answer",
            Code.Unavailable,
          );
        if (pageToken === "page-2") {
          if (state === "sixty-failed")
            throw new ConnectError(
              "the agent store did not answer",
              Code.Unavailable,
            );
          return create(ListAgentVersionsResponseSchema, {
            entries: world.entries.slice(page),
          });
        }
        return firstPage;
      },
      get: (versionHash) => {
        if (versionHash === RECEIPT_MATCHER_V2)
          return create(AgentVersionEntrySchema, { versionHash, number: 2 });
        throw new ConnectError("no such version", Code.NotFound);
      },
      tag: () => {
        if (state === "tag-refused")
          throw new ConnectError(
            "you may no longer edit this agent",
            Code.PermissionDenied,
          );
        return world.agent;
      },
    },
    may: (relation) => {
      if (viewer !== "owner") return false;
      if (relation === "can_create_plugin") return state !== "refused-admin";
      if (relation === "can_execute") return state !== "refused-subagent";
      return true;
    },
    ...(viewer === "guest" ? { orgs: [GUEST_ORG] } : {}),
  };
  const routes = agentRoutes(viewer === "owner" ? "owner" : "reader", options);
  return {
    inOrganization: true,
    routes: (router: ConnectRouter) => routes(router),
    ...(state === "loading"
      ? { uncounted: ["listVersions"] }
      : state === "going"
        ? { uncounted: ["update"] }
        : {}),
    render: () => (
      <div
        style={{ maxWidth: "72rem", margin: "0 auto", padding: "2rem 1.5rem" }}
      >
        <AgentDetailView
          headingLevel={1}
          org={org}
          slug={slug}
          editable
          primaryAction={START_SESSION}
          actions={MENU}
        />
      </div>
    ),
  };
}
