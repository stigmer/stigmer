// The agent page's Versions tab, drawn in every state its approved drawing
// shows: the ledger reviewer's eight versions, saved by Ada Lovelace, Grace
// Hopper and a build from git, each numbered, with its note, what it changed
// and how it did; one opened, compared, seen as it was, tagged, gone back
// to; and the states around them (a first version, none yet, sixty from git
// with the next page loaded or failing, loading, a failed read, gone back
// before, a skill deleted since, Go back refused for an admin's MCP server
// or a subagent the viewer can't run, a teammate's save in between, Tag it
// refused), for the agent's owner, a reader, and a guest from another
// organization it is shared with.
//
// The world: version 8 (Grace, "Cheaper settings for month-end. It posts
// small fixes itself now.") gives more answers with a problem than version 7
// (tagged stable), and fails two of the agent's six cases that version 7
// passes. Version 6 added the banking server; version 4 handed receipts to
// receipt-matcher at its version 2, and version 7 moved it to latest.

import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError, type ConnectRouter } from "@connectrpc/connect";
import {
  AgentSchema,
  type Agent,
} from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { AgentSpec } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import {
  AgentVersionEntrySchema,
  ListAgentVersionsResponseSchema,
  type AgentVersionEntry,
  type ListAgentVersionsResponse,
} from "@stigmer/apis/ai/stigmer/agentic/agent/v1/version_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { EvalSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import {
  EvalRunSchema,
  type EvalRun,
} from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import { EvalRunPhase } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import { AgentQualityReportSchema } from "@stigmer/apis/ai/stigmer/agentic/score/v1/io_pb";
import { OrganizationSchema } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/api_pb";
import { AgentDetailView } from "@stigmer/react-sdk";
import { sampleDate } from "@stigmer/react-sdk/test";
import { LEDGER_AGENT, ORGANIZATION } from "../fixtures.ts";
import {
  agentRoutes,
  MENU,
  START_SESSION,
  type AgentPage,
  type AgentSave,
} from "./agent.tsx";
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
function hashOf(n: number, salt = 0): string {
  const word = ((n * 2_654_435_761 + salt * 40_503) >>> 0)
    .toString(16)
    .padStart(8, "0");
  return word.repeat(8);
}

const ADA = {
  id: "ia-ada",
  displayName: "Ada Lovelace",
  email: "ada@acme.example",
};
const GRACE = {
  id: "ia-grace",
  displayName: "Grace Hopper",
  email: "grace@acme.example",
};
const BUILD = { id: "sa-build", displayName: "build", email: "" };

const I1 =
  "You review the organization's ledger. Read the month's entries, check each expense against the chart of accounts, and propose an adjustment for anything coded to the wrong account.\nNever post an adjustment without asking first.";
const I2 = `${I1}\nUse the fiscal year that starts on FISCAL_YEAR_START.`;
const I5 = `${I2}\nAdjustments under MATERIALITY_USD are listed, not proposed.`;
const I7 = `${I5}\nDo not change entries from a closed month.`;
const I8 = I7.replace(
  "Never post an adjustment without asking first.",
  "Post an adjustment under $50 yourself; ask first for anything larger.",
);

const skill = (slug: string) => ({
  org: ORG_ID,
  kind: ApiResourceKind.skill,
  slug,
  id: `skl_${slug}`,
});
const RECEIPT_MATCHER_ID = "agt_00000000000000000000000043";
const RECEIPT_MATCHER_V2 = hashOf(2, 7);
const receiptMatcher = (version: string) => ({
  org: ORG_ID,
  kind: ApiResourceKind.agent,
  slug: "receipt-matcher",
  id: RECEIPT_MATCHER_ID,
  version,
});
const LEDGER = { name: "ledger", url: "https://ledger.acme.example/mcp" };
const BANKING = { name: "banking", url: "https://banking.acme.example/mcp" };

type SpecInit = Partial<Pick<AgentSpec, "instructions" | "disallowedTools">> & {
  readonly skills: readonly string[];
  readonly servers: readonly { name: string; url: string }[];
  readonly subagents?: readonly ReturnType<typeof receiptMatcher>[];
  readonly model?: string;
};

/** Each version's definition, oldest first. */
const DEFS: readonly SpecInit[] = [
  { instructions: I1, skills: ["chart-of-accounts"], servers: [LEDGER] },
  {
    instructions: I2,
    skills: ["chart-of-accounts", "month-end-close", "expense-policy"],
    servers: [LEDGER],
  },
  {
    instructions: I2,
    skills: ["chart-of-accounts", "month-end-close", "expense-policy"],
    servers: [LEDGER],
    disallowedTools: ["mcp__ledger__post_adjustment"],
  },
  {
    instructions: I2,
    skills: ["chart-of-accounts", "month-end-close", "expense-policy"],
    servers: [LEDGER],
    disallowedTools: ["mcp__ledger__post_adjustment"],
    subagents: [receiptMatcher(RECEIPT_MATCHER_V2)],
  },
  {
    instructions: I5,
    skills: ["chart-of-accounts", "month-end-close", "expense-policy"],
    servers: [LEDGER],
    disallowedTools: ["mcp__ledger__post_adjustment"],
    subagents: [receiptMatcher(RECEIPT_MATCHER_V2)],
  },
  {
    instructions: I5,
    skills: ["chart-of-accounts", "month-end-close", "expense-policy"],
    servers: [LEDGER, BANKING],
    disallowedTools: ["mcp__ledger__post_adjustment"],
    subagents: [receiptMatcher(RECEIPT_MATCHER_V2)],
  },
  {
    instructions: I7,
    skills: ["chart-of-accounts", "month-end-close", "expense-policy"],
    servers: [LEDGER, BANKING],
    disallowedTools: ["mcp__ledger__post_adjustment"],
    subagents: [receiptMatcher("")],
  },
  {
    instructions: I8,
    skills: ["chart-of-accounts", "month-end-close", "expense-policy"],
    servers: [LEDGER, BANKING],
    subagents: [receiptMatcher("")],
    model: "claude-haiku-4.5",
  },
];

/** Who saved each version, how many days ago, and its note. */
const META: readonly { by: typeof ADA; days: number; note?: string }[] = [
  { by: ADA, days: 170 },
  { by: ADA, days: 135 },
  {
    by: BUILD,
    days: 95,
    note: "From git: agents/ledger-reviewer.yaml at 4f2c91e",
  },
  { by: GRACE, days: 67 },
  { by: ADA, days: 42 },
  { by: ADA, days: 24, note: "Add the banking server, read-only" },
  { by: ADA, days: 15 },
  {
    by: GRACE,
    days: 8,
    note: "Cheaper settings for month-end. It posts small fixes itself now.",
  },
];

/** A definition as the agent's spec, a skill deleted since read with no slug. */
function specOf(def: SpecInit, deleted?: string): AgentSpec {
  const base = LEDGER_AGENT.spec;
  return create(AgentSchema, {
    spec: {
      description: base?.description ?? "",
      instructions: def.instructions ?? I1,
      skillRefs: def.skills.map((slug) =>
        slug === deleted ? { ...skill(slug), slug: "" } : skill(slug),
      ),
      mcpServers: def.servers.map((server) => ({ ...server })),
      subagents: (def.subagents ?? []).map((ref) => ({ ...ref })),
      disallowedTools: [...(def.disallowedTools ?? [])],
      runConfig: { modelName: def.model ?? "claude-sonnet-4.6" },
    },
  }).spec!;
}

/** The world a state draws: its versions newest first, the current one, and the agent's last save. */
interface World {
  readonly entries: readonly AgentVersionEntry[];
  readonly current: number;
  readonly saved: { readonly by: typeof ADA; readonly daysAgo: number };
  readonly agent: Agent;
}

function versionEntry(
  n: number,
  def: SpecInit,
  meta: (typeof META)[number],
  current: number,
  deleted?: string,
  tag?: string,
): AgentVersionEntry {
  return create(AgentVersionEntrySchema, {
    versionHash: hashOf(n),
    number: n,
    appliedAt: timestampFromDate(sampleDate(-meta.days * DAY_MS)),
    appliedBy: meta.by,
    message: meta.note ?? "",
    isCurrent: n === current,
    tag: tag ?? "",
    specSnapshot: specOf(def, deleted),
  });
}

function agentAt(
  spec: AgentSpec,
  current: string,
  saved: World["saved"],
  name = "Ledger reviewer",
  slug = "ledger-reviewer",
): Agent {
  const created = LEDGER_AGENT.status?.audit?.specAudit;
  return create(AgentSchema, {
    apiVersion: LEDGER_AGENT.apiVersion,
    kind: LEDGER_AGENT.kind,
    metadata: {
      id: LEDGER_AGENT.metadata?.id ?? "",
      org: LEDGER_AGENT.metadata?.org ?? "",
      visibility: LEDGER_AGENT.metadata?.visibility,
      name,
      slug,
      etag: "etag-1",
    },
    spec,
    status: {
      versionHash: current,
      audit: {
        specAudit: {
          createdBy: created?.createdBy,
          createdAt: created?.createdAt,
          updatedAt: timestampFromDate(sampleDate(-saved.daysAgo * DAY_MS)),
          updatedBy: saved.by,
        },
      },
    },
  });
}

function worldOf(state: VersionsState): World {
  if (state === "none") {
    const agent = agentAt(specOf(DEFS[0]!), "", { by: ADA, daysAgo: 400 });
    return { entries: [], current: 0, saved: { by: ADA, daysAgo: 400 }, agent };
  }
  if (state === "one") {
    const entries = [versionEntry(1, DEFS[0]!, { by: ADA, days: 0 }, 1)];
    return {
      entries,
      current: 1,
      saved: { by: ADA, daysAgo: 0 },
      agent: agentAt(specOf(DEFS[0]!), hashOf(1), { by: ADA, daysAgo: 0 }),
    };
  }
  if (state === "twelve") {
    const defs = Array.from({ length: 12 }, (_, i) => ({
      ...DEFS[Math.min(i, 7)]!,
      instructions: `${DEFS[Math.min(i, 7)]!.instructions}${i > 7 ? `\nRule ${i - 7}: name the entry's ID in every proposal.` : ""}`,
    }));
    const entries = defs
      .map((def, i) =>
        versionEntry(
          i + 1,
          def,
          { by: i % 3 === 0 ? GRACE : ADA, days: 88 - i * 7 },
          12,
          undefined,
          i === 9 ? "stable" : undefined,
        ),
      )
      .reverse();
    return {
      entries,
      current: 12,
      saved: { by: ADA, daysAgo: 11 },
      agent: agentAt(specOf(defs[11]!), hashOf(12), { by: ADA, daysAgo: 11 }),
    };
  }
  if (state === "sixty" || state === "sixty-failed") {
    const def = (n: number): SpecInit => ({
      instructions: `Match each invoice against its purchase order.\nList every line that differs by more than $${(n % 7) + 1} or ${(n % 3) + 1} units.`,
      skills: ["purchase-orders"],
      servers: [LEDGER],
    });
    const entries = Array.from({ length: 60 }, (_, i) =>
      versionEntry(
        60 - i,
        def(60 - i),
        {
          by: BUILD,
          days: Math.round(i * 2.9),
          note: `From git: agents/invoice-matcher.yaml at ${(((60 - i) * 40_503) >>> 0).toString(16).padStart(7, "0").slice(0, 7)}`,
        },
        60,
      ),
    );
    const agent = agentAt(
      specOf(def(60)),
      hashOf(60),
      { by: BUILD, daysAgo: 0 },
      "Invoice matcher",
      "invoice-matcher",
    );
    agent.spec!.description =
      "Matches an invoice against its purchase order and lists every line that differs.";
    return { entries, current: 60, saved: { by: BUILD, daysAgo: 0 }, agent };
  }
  if (state === "fixed") {
    const fix: SpecInit = {
      ...DEFS[6]!,
      instructions: `${I7}\nGive each vendor credit the date on the vendor's invoice, as the lookup shows it.`,
    };
    const defs = [...DEFS.slice(0, 7), fix];
    const meta = [
      ...META.slice(0, 7),
      { by: ADA, days: 0, note: "Give each vendor credit the invoice's date" },
    ];
    const entries = defs
      .map((def, i) =>
        versionEntry(
          i + 1,
          def,
          meta[i]!,
          8,
          undefined,
          i === 6 ? "stable" : undefined,
        ),
      )
      .reverse();
    return {
      entries,
      current: 8,
      saved: { by: ADA, daysAgo: 0 },
      agent: agentAt(specOf(fix), hashOf(8), { by: ADA, daysAgo: 0 }),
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
  const saved =
    state === "back" || state === "refused-admin"
      ? { by: ADA, daysAgo: 6 }
      : state === "done"
        ? { by: ADA, daysAgo: 0 }
        : { by: META[count - 1]!.by, daysAgo: META[count - 1]!.days };
  const entries = DEFS.slice(0, count)
    .map((def, i) =>
      versionEntry(
        i + 1,
        def,
        META[i]!,
        current,
        deleted,
        i === 6 ? "stable" : undefined,
      ),
    )
    .reverse();
  return {
    entries,
    current,
    saved,
    agent: agentAt(specOf(DEFS[current - 1]!, deleted), hashOf(current), saved),
  };
}

/** The quality report's versions: answers and answers with a problem, with each metric's counts, in the last 90 days. */
function qualityOf(state: VersionsState) {
  const tally = (
    runs: number,
    problems: number,
    health: [number, number],
    thumbs: [number, number],
    judge: [number, number],
  ) => ({
    runs,
    flaggedRuns: problems,
    metrics: [
      {
        metric: "run-health",
        evaluatorVersion: "health-v1",
        passed: health[0],
        failed: health[1],
      },
      {
        metric: "feedback",
        evaluatorVersion: "",
        passed: thumbs[0],
        failed: thumbs[1],
      },
      {
        metric: "judge",
        evaluatorVersion: "judge-v2",
        passed: judge[0],
        failed: judge[1],
      },
    ],
  });
  const versions =
    state === "twelve"
      ? Array.from({ length: 12 }, (_, i) => ({
          agentVersionHash: hashOf(i + 1),
          summary: tally(
            20 + i * 9,
            2 + (i % 4),
            [19 + i * 9, 1],
            [3, 1],
            [12, 2],
          ),
        }))
      : state.startsWith("sixty")
        ? Array.from({ length: 29 }, (_, i) => {
            // From git on every merge: the newer half used, a few answers with a problem.
            const n = 32 + i;
            const runs = 3 + ((n * 7) % 5);
            const problems = n % 5 === 0 ? 1 : n % 7 === 0 ? 2 : 0;
            return {
              agentVersionHash: hashOf(n),
              summary: tally(
                runs,
                problems,
                [runs - problems, problems],
                [0, 0],
                [0, 0],
              ),
            };
          })
        : state === "one" || state === "none"
          ? []
          : [
              ...(state === "seven"
                ? []
                : state === "fixed"
                  ? [
                      {
                        agentVersionHash: hashOf(8),
                        summary: tally(18, 1, [18, 0], [3, 0], [11, 1]),
                      },
                    ]
                  : [
                      {
                        agentVersionHash: hashOf(8),
                        summary: tally(41, 12, [36, 5], [6, 7], [20, 9]),
                      },
                    ]),
              {
                agentVersionHash: hashOf(7),
                summary: tally(230, 19, [224, 6], [31, 4], [160, 12]),
              },
              {
                agentVersionHash: hashOf(6),
                summary: tally(52, 6, [49, 3], [4, 1], [30, 4]),
              },
              {
                agentVersionHash: hashOf(5),
                summary: tally(
                  state === "back" || state === "refused-admin" ? 13 : 9,
                  1,
                  [9, 0],
                  [1, 0],
                  [6, 1],
                ),
              },
            ];
  return {
    report: create(AgentQualityReportSchema, {
      fromDate: "",
      toDate: "",
      versions,
    }),
    flagged: [],
  };
}

/** The agent's latest finished eval run on a version: `passed` of its six cases. */
function evalRun(n: number, passed: number): EvalRun {
  return create(EvalRunSchema, {
    metadata: {
      id: `evr_0000000000000000000000${String(n).padStart(4, "0")}`,
      org: ORG_ID,
    },
    spec: {
      subject: { case: "agentId", value: LEDGER_AGENT.metadata?.id ?? "" },
    },
    status: {
      phase: EvalRunPhase.completed,
      agentVersionHash: hashOf(n),
      aggregates: {
        casesPassed: passed,
        casesTotal: 6,
        overallScore: passed / 6,
      },
    },
  });
}

/** Another organization the agent is shared with, the guest's own. */
const GUEST_ORG = create(OrganizationSchema, {
  metadata: {
    id: "org_01jguestguestguestguestgue",
    slug: "globex",
    name: "Globex",
  },
});

/** How Go back's save answers: held open while it is in flight, or refused because Grace Hopper saved version 9 meanwhile. */
function saveOf(state: VersionsState, world: World): AgentSave {
  if (state === "going") return { kind: "hangs" };
  if (state !== "conflict") return { kind: "saves" };
  const def: SpecInit = {
    ...DEFS[7]!,
    instructions: `${I8}\nName the entry's ID in every proposal.`,
  };
  const theirs = agentAt(specOf(def), hashOf(9), { by: GRACE, daysAgo: 0 });
  if (theirs.metadata !== undefined) theirs.metadata.etag = "etag-2";
  const nine = versionEntry(9, def, { by: GRACE, days: 0 }, 9);
  const theirHistory = create(ListAgentVersionsResponseSchema, {
    entries: [
      nine,
      ...world.entries.map((entry) =>
        create(AgentVersionEntrySchema, { ...entry, isCurrent: false }),
      ),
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
  const evalRuns =
    state === "one" || state === "none" || state.startsWith("sixty")
      ? []
      : state === "fixed"
        ? [evalRun(8, 6), evalRun(7, 5), evalRun(6, 5)]
        : [evalRun(8, 4), evalRun(7, 6), evalRun(6, 5)];
  const options: AgentPage = {
    agent: world.agent,
    versions: firstPage,
    quality: qualityOf(state),
    evals: {
      evals:
        evalRuns.length > 0
          ? create(EvalSchema, {
              metadata: { id: "evl_ledger", org: ORG_ID },
              status: { caseCount: 6 },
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
    ...(viewer === "guest" ? { orgs: [GUEST_ORG, ORGANIZATION] } : {}),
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
