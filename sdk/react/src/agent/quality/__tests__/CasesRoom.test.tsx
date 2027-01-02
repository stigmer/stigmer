/**
 * Pins Quality's Cases room and the pop-ups it opens, each rendered with
 * its props over a partial client:
 * - `caseRowsOf`: the agent's own cases first, then its plugins'; failing
 *   first within each, then not run, then passing; "Passed|Failed on
 *   <older version>" from the newest older version that ran a case the
 *   current one didn't; "can't run" for an unsupported case, and for an
 *   own or a plugin's case that checks a file or runs a scaffold on an
 *   agent with no computer; running, try
 *   by try, for a case a going run on the current version holds and
 *   hasn't finished (every case before the run lists any), and a case it
 *   finished with the result it found; a case folder the push couldn't
 *   read, once, by its folder; a plugin's case found by the plugin's id or
 *   its slug. `filterOf` on every branch;
 * - the room: its line; Find a case, by the name in words or the folder's;
 *   each filter with its count; the own group and "Came with its
 *   plugins", each with "N of M that ran pass"; a long group cut to 8
 *   with Show all; each row's result words ("Failed 2 of 3: <why>"); an
 *   unreadable row that can't be opened; a row opening its case; every
 *   banner (a case just made with Run this one, Running with what it runs
 *   and Cancel, stopped at the limit or cancelled with Run the other N,
 *   couldn't start in the server's sentence); the More menu (Download as
 *   a folder; Upload a folder for an editor only; History); Add a case;
 *   an editor's empty Cases (the three ways), a reader's, a guest's;
 *   loading and a failed read that says nothing was lost;
 * - `CaseDialog`: titled in words with the folder's name under it, and the
 *   conversation it came from; an own case's parts from its files, the
 *   files it brings; that the cases changed since the run it shows; its
 *   tries on this version with Open; its footer (Download, Remove with its
 *   confirm step and the version message, Change its instructions on a
 *   failing case, Run just this one); a plugin's case's footer line; can't
 *   run; not run yet; a run that skipped the case; loading and a failed
 *   read;
 * - `WriteCaseDialog`, `UploadCasesDialog` (a folder or a zip picked
 *   through the hidden inputs, the Adds/Keeps/Removes preview, Download
 *   first, Upload and remove N, what the folder's preview found wrong) and
 *   `CasesHistoryDialog` (each version, the current one marked, Download
 *   per version, Show earlier versions, a message split into the change
 *   and the conversation it came from); Write a case's version message;
 * - a download that fails (the folder from More or from Add a case, one
 *   case, Download first, a past version) leaves the room or the pop-up
 *   as it was; Add a case and History close; an editor's empty Cases
 *   opens Upload a folder in place.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { Code } from "@connectrpc/connect";
import { zipSync } from "fflate";
import { StigmerError } from "@stigmer/client";
import { AgentSchema, type Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { EvalSchema, type Eval } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import { type EvalCaseSummarySchema, EvalFindingSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/status_pb";
import { ApiResourceAuditSchema } from "@stigmer/apis/ai/stigmer/commons/apiresource/status_pb";
import { EvalVersionEntrySchema, ListEvalVersionsResponseSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/io_pb";
import type { EvalRun } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import { EvalRunTargetSchema } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/spec_pb";
import { EvalRunCaseSchema, EvalRunPartialReason, EvalRunPhase, EvalRunTryState } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import { PluginEvalSuiteCaseSchema } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/status_pb";
import { Computer } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import type { EvalCase } from "@stigmer/plugin-package";
import { agentHasNoEvals } from "../../../eval/__tests__/no-evals";
import type { UseAgentEvalsReturn } from "../../../eval/useAgentEvals";
import { suggestWrittenCaseName } from "../../../eval/useWriteEvalCase";
import { agentEvalRunWith } from "../../../eval-run/__tests__/eval-fixture.agent";
import { ACME_ID, orgWrapper } from "../../../organization/__tests__/org-fixture";
import { caseKeyOf, type VersionCaseResult, type VersionEval } from "../../../score/quality-view";
import { CaseDialog, type CaseDialogProps, type OpenedCase } from "../CaseDialog";
import { CasesHistoryDialog, UploadCasesDialog, WriteCaseDialog } from "../CaseEditDialogs";
import { CasesRoom, GROUP_ALL_UP_TO, GROUP_CUT, cantRunWordsOf, caseRowsOf, filterOf, type CaseRow, type CasesRoomProps } from "../CasesRoom";
import type { PluginCases } from "../useCaseReads";

const mocks = vi.hoisted(() => ({
  downloadAll: {
    download: vi.fn(async () => ({ bytes: new Uint8Array(), digest: "" })),
    isDownloading: false,
    error: null as Error | null,
    clearError: vi.fn(),
  },
  downloadCase: {
    download: vi.fn(async () => ({ bytes: new Uint8Array(), digest: "" })),
    isDownloading: false,
    error: null as Error | null,
    clearError: vi.fn(),
  },
  detail: {
    evalCase: null as EvalCase | null,
    isLoading: false,
    error: null as Error | null,
    refetch: vi.fn(),
  },
  detailAsked: [] as (readonly [string, string])[],
}));

// Both downloads save a zip through the browser; what the room asks of them is what is pinned.
vi.mock("../../../eval/useDownloadAgentEvals.js", async (importActual) => ({
  ...(await importActual<typeof import("../../../eval/useDownloadAgentEvals.js")>()),
  useDownloadAgentEvals: () => mocks.downloadAll,
}));
vi.mock("../../../eval/useDownloadEvalCase.js", async (importActual) => ({
  ...(await importActual<typeof import("../../../eval/useDownloadEvalCase.js")>()),
  useDownloadEvalCase: () => mocks.downloadCase,
}));
// A conversation's title is read from its session; the pop-up is pinned on how it says it.
vi.mock("../../../score/useConversationTitle.js", () => ({
  useConversationTitle: (sessionId: string) => ({ text: sessionId === "" ? "" : "June close, first pass", known: sessionId !== "" }),
}));
// A case's files come in the evals' archive; the pop-up is pinned on what they say.
vi.mock("../useCaseReads.js", async (importActual) => ({
  ...(await importActual<typeof import("../useCaseReads.js")>()),
  useCaseDetail: (agentId: string, caseName: string) => {
    mocks.detailAsked.push([agentId, caseName]);
    return agentId !== "" && caseName !== "" ? mocks.detail : { evalCase: null, isLoading: false, error: null, refetch: () => undefined };
  },
}));

beforeAll(() => {
  if (!("ResizeObserver" in globalThis)) {
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});
beforeEach(() => {
  mocks.downloadAll.error = null;
  mocks.downloadCase.error = null;
  mocks.detail.evalCase = LATE_INVOICE;
  mocks.detail.isLoading = false;
  mocks.detail.error = null;
  mocks.detailAsked.length = 0;
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const V1 = "1".repeat(64);
const V2 = "2".repeat(64);
const V3 = "3".repeat(64);
const NAMES: Readonly<Record<string, string>> = { [V1]: "Version 1", [V2]: "Version 2", [V3]: "Version 3" };
const labelOf = (hash: string) => NAMES[hash] ?? hash.slice(0, 8);

const LATE_INVOICE: EvalCase = {
  name: "late-invoice",
  dir: "evals/late-invoice",
  tags: [],
  prompt: "Accrue July's electricity. The bill hasn't come yet.\n",
  runs: 3,
  maxTurns: 10,
  timeoutSeconds: 300,
  allowedTools: ["Read"],
  env: {},
  plugins: [],
  context: { addDirs: ["files"] },
  files: ["evals/late-invoice/prompt.md", "evals/late-invoice/files/june.pdf", "evals/late-invoice/files/bills/may.pdf"],
  graders: [
    {
      name: "criteria",
      path: "evals/late-invoice/graders/criteria.md",
      weight: 1,
      check: {
        type: "llm",
        criteria: "PASS if the response does this: Proposes one accrual for July.",
        focus: { kind: "last_message" },
      },
    },
  ],
  mocks: [{ server: "ledger-api", tools: [{ tool: "post_entry" }] }] as unknown as EvalCase["mocks"],
  replays: false,
};

function agentOf(): Agent {
  return create(AgentSchema, { metadata: { id: "agt_1", org: ACME_ID, slug: "ledger", name: "ledger" }, status: { versionHash: V3 } });
}

function evalsOf(cases: readonly (string | MessageInitShape<typeof EvalCaseSummarySchema>)[]): Eval {
  return create(EvalSchema, {
    metadata: { id: "evs_1", org: ACME_ID },
    status: {
      caseCount: cases.length,
      cases: cases.map((entry) => (typeof entry === "string" ? { caseName: entry } : entry)),
      caseSources: [{ caseName: "late-invoice", runId: "run_x", addedAt: timestampFromDate(new Date("2026-07-18T09:00:00Z")) }],
    },
  });
}

function evalsReturn(evals: Eval | null, more: Partial<UseAgentEvalsReturn> = {}): UseAgentEvalsReturn {
  return { evals, caseCount: evals?.status?.caseCount ?? 0, isLoading: false, error: null, refetch: vi.fn(), ...more };
}

function pluginOf(pluginId: string, slug: string, cases: readonly (string | MessageInitShape<typeof PluginEvalSuiteCaseSchema>)[]): PluginCases {
  return {
    pluginId,
    slug,
    cases: cases.map((entry) => create(PluginEvalSuiteCaseSchema, typeof entry === "string" ? { caseName: entry } : entry)),
  };
}

function own(caseName: string, passed: boolean, runId = "evr_3"): VersionCaseResult {
  return { set: "agent", plugin: "", caseName, passed, tries: 3, triesPassed: passed ? 3 : 1, why: passed ? "" : "put it in April", runId };
}

function theirs(plugin: string, caseName: string, passed: boolean, runId = "evr_3"): VersionCaseResult {
  return { set: "plugin", plugin, caseName, passed, tries: 3, triesPassed: passed ? 3 : 0, why: "", runId };
}

function versionEval(cases: readonly VersionCaseResult[]): VersionEval {
  return { rate: null, runId: cases[0]?.runId ?? "", cases };
}

/** The world most tests stand in: four own cases and a plugin's three, with results on two versions. */
const OWN_CASES = ["late-invoice", "two-currencies", "accrual-reversal", { caseName: "needs-plugin", unsupported: "plugins" }] as const;
const PAYROLL = pluginOf("plg_1", "payroll", ["pays-on-friday", "holiday-pay", "overtime"]);
const RESULTS: ReadonlyMap<string, VersionEval> = new Map([
  [
    V3,
    versionEval([
      own("late-invoice", false),
      own("two-currencies", true),
      theirs("payroll", "pays-on-friday", false),
      theirs("plg_1", "holiday-pay", true),
    ]),
  ],
  [V2, versionEval([own("accrual-reversal", true, "evr_2"), own("late-invoice", true, "evr_2"), theirs("plg_1", "overtime", false, "evr_2")])],
]);

/** An eval run on `hash` that graded late-invoice with `lateInvoice`, two-currencies passing, and payroll's pays-on-friday failing. */
function ranOn(id: string, hash: string, opts: { readonly phase?: EvalRunPhase; readonly lateInvoice?: number } = {}): EvalRun {
  return agentEvalRunWith([{ slug: "payroll", cases: [{ name: "pays-on-friday", score: 0 }] }], {
    id,
    version: hash,
    phase: opts.phase ?? EvalRunPhase.completed,
    evals: [
      {
        slug: "ledger",
        cases: [
          { name: "late-invoice", score: opts.lateInvoice ?? 0 },
          { name: "two-currencies", score: 1 },
        ],
      },
    ],
  });
}

/** `run` with `caseName` listed among its own cases as one it didn't run. */
function withNotRun(run: EvalRun, caseName: string, reason = "the cost limit was reached"): EvalRun {
  run.status?.evals[0]?.cases.push(create(EvalRunCaseSchema, { caseName, notRunReason: reason }));
  return run;
}

/** `run` with `caseName` listed among its own cases as the server leaves a case a stopped run never reached: every try pending, no not-run reason. */
function withUnreached(run: EvalRun, caseName: string): EvalRun {
  run.status?.evals[0]?.cases.push(
    create(EvalRunCaseSchema, {
      caseName,
      targets: [
        {
          withPlugin: {
            gradedTries: 0,
            tries: [1, 2, 3].map((index) => ({ index, state: EvalRunTryState.pending })),
          },
        },
      ],
    }),
  );
  return run;
}

const HEAD_DIGEST = "d".repeat(64);
const JUDGE = "---\ntype: llm\n---\n\nPASS if the reply follows the refund policy.\n";

function clientOf(runs: readonly EvalRun[] = [ranOn("evr_3", V3), ranOn("evr_2", V2, { lateInvoice: 1 })]) {
  const byId = new Map(runs.map((run) => [run.metadata?.id ?? "", run]));
  return {
    eval: {
      addCase: vi.fn(async (request: { readonly caseName: string }) => evalsOf([request.caseName])),
      removeCase: vi.fn(async (request: { readonly caseName: string }) => evalsOf([request.caseName])),
      listVersions: vi.fn(async (request: { readonly pageToken: string }) =>
        create(ListEvalVersionsResponseSchema, {
          entries:
            request.pageToken === ""
              ? [
                  create(EvalVersionEntrySchema, {
                    digest: "b".repeat(64),
                    message: "Added Late invoice, from the conversation June close, first pass",
                    isCurrent: true,
                    pushedAt: timestampFromDate(new Date("2026-07-18T09:00:00Z")),
                  }),
                  create(EvalVersionEntrySchema, { digest: "a".repeat(64), pushedAt: timestampFromDate(new Date("2026-07-01T09:00:00Z")) }),
                ]
              : [],
          nextPageToken: "",
        }),
      ),
      getByAgent: vi.fn(async () =>
        create(EvalSchema, {
          metadata: { id: "evs_1" },
          status: { cases: [{ caseName: "refund-within-policy" }, { caseName: "escalates-angry-customer" }], caseCount: 2, digest: HEAD_DIGEST },
        }),
      ),
      push: vi.fn(async () => create(EvalSchema, { metadata: { id: "evs_1" } })),
    },
    evalrun: {
      get: vi.fn(async (id: string) => {
        const run = byId.get(id);
        if (run === undefined) throw new Error(`no eval run ${id}`);
        return run;
      }),
      cancel: vi.fn(async (id: string) => byId.get(id) ?? runs[0]),
    },
  };
}

type Client = ReturnType<typeof clientOf>;

function renderRoom(props: Partial<CasesRoomProps> = {}, client: Client = clientOf()) {
  const calls = {
    onOpenCase: vi.fn(),
    onRunEvals: vi.fn(),
    onRunOne: vi.fn(),
    onChanged: vi.fn(),
    onNavigateToRun: vi.fn(),
  };
  const all: CasesRoomProps = {
    agent: agentOf(),
    viewer: { guest: false },
    canEdit: true,
    evals: evalsReturn(evalsOf(OWN_CASES)),
    plugins: { plugins: [PAYROLL], isLoading: false },
    results: RESULTS,
    versions: [V3, V2, V1],
    current: V3,
    labelOf,
    latest: undefined,
    openCase: undefined,
    ...calls,
    ...props,
  };
  const view = render(<CasesRoom {...all} />, { wrapper: orgWrapper(client) });
  return { ...view, ...calls, client };
}

function rowsIn(region: string): HTMLElement[] {
  return within(screen.getByRole("region", { name: region }))
    .getAllByRole("button")
    .filter((button) => !(button.textContent ?? "").startsWith("Show all"));
}

function rowNames(region: string): string[] {
  return rowsIn(region).map((row) => row.querySelector("span > span")?.textContent ?? "");
}

describe("caseRowsOf", () => {
  const input = {
    agent: agentOf(),
    evals: evalsOf(OWN_CASES),
    plugins: [PAYROLL],
    results: RESULTS,
    versions: [V3, V2, V1],
    current: V3,
    running: undefined,
  };

  it("puts the agent's own cases first, failing first within each, then not run, then passing", () => {
    expect(caseRowsOf(input).map((row) => [row.set, row.caseName])).toEqual([
      ["agent", "late-invoice"],
      ["agent", "accrual-reversal"],
      ["agent", "needs-plugin"],
      ["agent", "two-currencies"],
      ["plugin", "pays-on-friday"],
      ["plugin", "overtime"],
      ["plugin", "holiday-pay"],
    ]);
  });

  it("keys an own case by its name and a plugin's by the plugin's id, saying where each came from", () => {
    const rows = caseRowsOf(input);
    const late = rows.find((row) => row.caseName === "late-invoice");
    const friday = rows.find((row) => row.caseName === "pays-on-friday");
    expect(late).toMatchObject({ key: caseKeyOf("agent", "", "late-invoice"), from: "From a conversation, 2026-07-18", pluginId: "", pluginSlug: "" });
    expect(rows.find((row) => row.caseName === "two-currencies")?.from).toBe("From files in git");
    expect(friday).toMatchObject({ key: caseKeyOf("plugin", "plg_1", "pays-on-friday"), from: "Came with the plugin payroll", pluginId: "plg_1", pluginSlug: "payroll" });
  });

  it("finds a plugin's result by the plugin's id or by its slug", () => {
    const rows = caseRowsOf(input);
    expect(rows.find((row) => row.caseName === "pays-on-friday")?.result).toEqual(theirs("payroll", "pays-on-friday", false));
    expect(rows.find((row) => row.caseName === "holiday-pay")?.result).toEqual(theirs("plg_1", "holiday-pay", true));
    expect(rows.find((row) => row.caseName === "overtime")?.older).toEqual({ hash: V2, passed: false });
    const bySlugOnly = caseRowsOf({ ...input, results: new Map([[V2, versionEval([theirs("payroll", "overtime", true, "evr_2")])]]) });
    expect(bySlugOnly.find((row) => row.caseName === "overtime")?.older).toEqual({ hash: V2, passed: true });
  });

  it("says how a case the current version didn't run did on the newest older version that ran it", () => {
    const results = new Map([...RESULTS, [V1, versionEval([own("accrual-reversal", false, "evr_1")])]]);
    const rows = caseRowsOf({ ...input, results });
    const reversal = rows.find((row) => row.caseName === "accrual-reversal");
    expect(reversal?.result).toBeUndefined();
    expect(reversal?.older).toEqual({ hash: V2, passed: true });
    expect(rows.find((row) => row.caseName === "late-invoice")?.older).toBeUndefined();
    expect(rows.find((row) => row.caseName === "needs-plugin")?.older).toBeUndefined();
  });

  it("names what an unsupported case needs, and counts it as not run even with a result", () => {
    const results = new Map([[V3, versionEval([own("needs-plugin", true)])]]);
    const rows = caseRowsOf({
      ...input,
      plugins: [pluginOf("plg_2", "tax", [{ caseName: "files-vat", unsupported: "plugins" }])],
      results,
    });
    const needs = rows.find((row) => row.caseName === "needs-plugin");
    expect(needs?.cant).toBe("It runs with another plugin, which Stigmer doesn\u2019t do yet.");
    expect(needs !== undefined && filterOf(needs)).toBe("not-run");
    expect(rows.find((row) => row.caseName === "files-vat")?.cant).toBe("It runs with another plugin, which Stigmer doesn\u2019t do yet.");
    expect(rows.find((row) => row.caseName === "late-invoice")?.cant).toBe("");
  });

  it("marks running the own cases a going run on the current version holds and hasn't finished", () => {
    const going = withNotRun(ranOn("evr_4", V3, { phase: EvalRunPhase.running }), "needs-plugin", "plugins aren't run yet");
    const attempt = going.status?.evals[0]?.cases.find((test) => test.caseName === "two-currencies")?.targets[0]?.withPlugin?.tries[0];
    if (attempt !== undefined) attempt.state = EvalRunTryState.running;
    const rows = caseRowsOf({ ...input, running: going });
    const running = rows.filter((row) => row.set === "agent" && row.running);
    expect(running.map((row) => row.caseName)).toEqual(["two-currencies"]);
    expect(running[0]?.progress).toBe("Running, 1 of 2 tries done");
    // A case it finished counts with the result it found.
    expect(rows.find((row) => row.caseName === "late-invoice")?.result?.runId).toBe("evr_4");
  });

  it("keeps the version's own results while a going run runs on another model, its finished cases not counted", () => {
    const going = withNotRun(ranOn("evr_4", V3, { phase: EvalRunPhase.running }), "needs-plugin", "plugins aren't run yet");
    going.spec?.targets.push(create(EvalRunTargetSchema, { modelName: "claude-opus-4.8" }));
    const rows = caseRowsOf({ ...input, running: going });
    const before = caseRowsOf(input);
    for (const caseName of ["late-invoice", "pays-on-friday"]) {
      expect(rows.find((row) => row.caseName === caseName)?.result?.runId).not.toBe("evr_4");
      expect(rows.find((row) => row.caseName === caseName)?.result).toEqual(before.find((row) => row.caseName === caseName)?.result);
    }
  });

  it("marks every own case running until the going run lists its cases", () => {
    const going = ranOn("evr_4", V3, { phase: EvalRunPhase.running });
    if (going.status?.evals[0] !== undefined) going.status.evals[0].cases = [];
    const running = caseRowsOf({ ...input, running: going }).filter((row) => row.set === "agent" && row.running);
    expect(running.map((row) => row.caseName).sort()).toEqual(["accrual-reversal", "late-invoice", "needs-plugin", "two-currencies"]);
    expect(running.every((row) => row.progress === "Waiting its turn")).toBe(true);
  });

  it("marks running a plugin's cases the going run runs and hasn't finished, all of them before it lists any", () => {
    const going = ranOn("evr_4", V3, { phase: EvalRunPhase.running });
    const listed = caseRowsOf({ ...input, running: going }).filter((row) => row.set === "plugin" && row.running);
    expect(listed).toEqual([]);
    if (going.status?.plugins[0] !== undefined) going.status.plugins[0].cases = [];
    const unlisted = caseRowsOf({ ...input, running: going })
      .filter((row) => row.set === "plugin" && row.running)
      .map((row) => row.caseName);
    expect(unlisted.sort()).toEqual(["holiday-pay", "overtime", "pays-on-friday"]);
  });

  it("lists a case folder the push couldn't read, once, by its folder, as not run", () => {
    const evals = evalsOf(["late-invoice"]);
    if (evals.status !== undefined) {
      evals.status.findings = [
        create(EvalFindingSchema, { kind: "eval-case-invalid", message: "case.yaml: runs must be a whole number", path: "evals/broken-one/case.yaml" }),
        create(EvalFindingSchema, { kind: "eval-case-invalid", message: "a grader has no type", path: "evals/broken-one/graders/judge.md" }),
        create(EvalFindingSchema, { kind: "eval-case-invalid", message: "it is listed", path: "evals/late-invoice/prompt.md" }),
        create(EvalFindingSchema, { kind: "eval-suite-invalid", message: "not a case", path: "evals/mocks" }),
      ];
    }
    const rows = caseRowsOf({ ...input, evals, plugins: [] });
    const broken = rows.filter((row) => row.unreadable !== "");
    expect(broken.map((row) => [row.caseName, row.from, row.unreadable])).toEqual([
      ["broken-one", "From files in git", "case.yaml: runs must be a whole number."],
    ]);
    expect(filterOf(broken[0] as CaseRow)).toBe("not-run");
  });

  it("marks no plugin case running when the going run leaves that plugin out", () => {
    const going = ranOn("evr_4", V3, { phase: EvalRunPhase.running });
    if (going.status !== undefined) going.status.plugins = [];
    expect(caseRowsOf({ ...input, running: going }).some((row) => row.set === "plugin" && row.running)).toBe(false);
  });

  it("marks no plugin case running when the going run lists that plugin as not selected", () => {
    const going = ranOn("evr_4", V3, { phase: EvalRunPhase.running });
    for (const source of going.status?.plugins ?? []) {
      source.notRunReason = "not selected";
      source.cases = [];
    }
    expect(caseRowsOf({ ...input, running: going }).some((row) => row.set === "plugin" && row.running)).toBe(false);
  });

  it("marks nothing running for a run on another version, or none", () => {
    expect(caseRowsOf({ ...input, running: ranOn("evr_4", V2, { phase: EvalRunPhase.running }) }).some((row) => row.running)).toBe(false);
    expect(caseRowsOf(input).some((row) => row.running)).toBe(false);
  });

  it("has no rows for an agent with no evals and no plugin cases", () => {
    expect(caseRowsOf({ ...input, evals: null, plugins: [] })).toEqual([]);
  });
});

describe("filterOf", () => {
  const base: CaseRow = {
    key: "k",
    set: "agent",
    caseName: "late-invoice",
    pluginId: "",
    pluginSlug: "",
    from: "From files in git",
    cant: "",
    unreadable: "",
    result: own("late-invoice", true),
    older: undefined,
    running: false,
    progress: "",
  };

  it("files a row by its result on the current version", () => {
    expect(filterOf(base)).toBe("passing");
    expect(filterOf({ ...base, result: own("late-invoice", false) })).toBe("failing");
    expect(filterOf({ ...base, result: undefined })).toBe("not-run");
  });

  it("files a running row and one that can't run as not run, whatever result it holds", () => {
    expect(filterOf({ ...base, running: true })).toBe("not-run");
    expect(filterOf({ ...base, cant: "Stigmer doesn\u2019t run plugins yet." })).toBe("not-run");
  });
});

describe("the Cases room", () => {
  it("counts a file check as not run only when the agent has no computer", () => {
    const evals = evalsOf([{ caseName: "late-invoice", checksFiles: true }, "two-currencies"]);
    const { unmount } = renderRoom({ evals: evalsReturn(evals) });
    expect(rowsIn("This agent's own")[0]?.textContent).toContain("Failed 2 of 3");
    unmount();

    const agent = create(AgentSchema, { spec: { computer: Computer.NONE } });
    renderRoom({ agent, evals: evalsReturn(evals) });
    const [file, reply] = rowsIn("This agent's own");
    expect(file?.textContent).toContain("Can't run. It checks a file the agent makes, and this agent has no computer to make one on.");
    expect(reply?.textContent).toContain("Passed 3 of 3");
    expect(within(screen.getByRole("region", { name: "This agent's own" })).getByText("1 of 1 that ran pass")).toBeTruthy();
  });

  it("says an own case with a scaffold can't run when the agent has no computer", () => {
    const evals = evalsOf([{ caseName: "late-invoice", runsScaffold: true }, "two-currencies"]);
    const { unmount } = renderRoom({ evals: evalsReturn(evals) });
    expect(rowsIn("This agent's own")[0]?.textContent).toContain("Failed 2 of 3");
    unmount();

    const agent = create(AgentSchema, { spec: { computer: Computer.NONE } });
    renderRoom({ agent, evals: evalsReturn(evals) });
    const [scaffold, reply] = rowsIn("This agent's own");
    expect(scaffold?.textContent).toContain("Can't run. It runs a setup script first, and this agent has no computer to run it on.");
    expect(reply?.textContent).toContain("Passed 3 of 3");
  });

  it("says a plugin's case that checks a file or runs a scaffold can't run when the agent has no computer", () => {
    const plugins = {
      plugins: [pluginOf("plg_1", "payroll", [{ caseName: "pays-on-friday", checksFiles: true }, { caseName: "holiday-pay", runsScaffold: true }, "overtime"])],
      isLoading: false,
    };
    const { unmount } = renderRoom({ plugins });
    expect(screen.queryByText(/has no computer/)).toBeNull();
    unmount();

    const agent = create(AgentSchema, { spec: { computer: Computer.NONE } });
    renderRoom({ agent, plugins });
    const words = rowsIn("Came with its plugins").map((row) => row.textContent ?? "");
    expect(words.filter((text) => text.includes("Can't run. It checks a file the agent makes, and this agent has no computer to make one on."))).toHaveLength(1);
    expect(words.filter((text) => text.includes("Can't run. It runs a setup script first, and this agent has no computer to run it on."))).toHaveLength(1);
    expect(words.filter((text) => text.includes("no computer"))).toHaveLength(2);
  });

  it("says what a case is and how many are its own and its plugins'", () => {
    renderRoom();
    expect(screen.getByText("Each is one question with what a good answer does. 4 are this agent\u2019s own; 3 came with its plugins, counted apart.")).toBeTruthy();
  });

  it("says when none of the cases are its own", () => {
    renderRoom({ evals: evalsReturn(null), plugins: { plugins: [pluginOf("plg_1", "payroll", ["pays-on-friday"])], isLoading: false } });
    expect(screen.getByText("Each is one question with what a good answer does. None of its own yet; 1 came with its plugins, counted apart.")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "This agent's own" })).toBeNull();
    expect(screen.queryByRole("button", { name: "More" })).toBeNull();
  });

  it("lists the own cases, then the plugins' apart with why they count apart", () => {
    renderRoom();
    expect(rowNames("This agent's own")).toEqual(["Late invoice", "Accrual reversal", "Needs plugin", "Two currencies"]);
    const theirsRegion = screen.getByRole("region", { name: "Came with its plugins" });
    expect(rowNames("Came with its plugins")).toEqual(["Pays on friday", "Overtime", "Holiday pay"]);
    expect(within(theirsRegion).getByText(/Written for the plugin, not for this agent/)).toBeTruthy();
    expect(within(theirsRegion).getAllByText("Came with the plugin payroll")).toHaveLength(3);
  });

  it("says each group's cases passing of those that ran, and none ran when none did", () => {
    const { unmount } = renderRoom();
    expect(within(screen.getByRole("region", { name: "This agent's own" })).getByText("1 of 2 that ran pass")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Came with its plugins" })).getByText("1 of 2 that ran pass")).toBeTruthy();
    unmount();
    renderRoom({ results: new Map() });
    expect(within(screen.getByRole("region", { name: "This agent's own" })).getByText("None ran on this version")).toBeTruthy();
  });

  it("says a case that ran and wasn't graded on the current version, with why, never not run", () => {
    const results = new Map(RESULTS);
    results.set(V3, {
      ...versionEval(RESULTS.get(V3)?.cases ?? []),
      notGraded: [{ set: "agent", plugin: "", caseName: "accrual-reversal", why: "the judge's answer couldn't be read.", runId: "evr_3" }],
    });
    renderRoom({ results });
    const reversal = rowsIn("This agent's own").find((row) => (row.textContent ?? "").startsWith("Accrual reversal"));
    expect(reversal?.textContent).toContain("Not graded on version 3: the judge's answer couldn't be read");
    expect(reversal?.textContent).not.toContain("Not run on this version");
    expect(reversal?.textContent).toContain("Passed on version 2");
    expect(screen.getByRole("button", { name: "Not graded 1" })).toBeTruthy();
    expect(screen.getByText(/that ran pass, 1 not graded$/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Not graded 1" }));
    expect(rowNames("This agent's own")).toEqual(["Accrual reversal"]);
  });

  it("offers Not graded among the filters only while a case is", () => {
    renderRoom();
    expect(screen.queryByRole("button", { name: /^Not graded/ })).toBeNull();
    expect(screen.getByRole("button", { name: /^Not run/ })).toBeTruthy();
  });

  it("words each row's result on the current version", () => {
    renderRoom();
    const [late, reversal, needs, two] = rowsIn("This agent's own");
    expect(late?.textContent).toContain("Failed 2 of 3: put it in April");
    expect(reversal?.textContent).toContain("Not run on this version");
    expect(reversal?.textContent).toContain("Passed on version 2");
    expect(needs?.textContent).toContain("Can't run. It runs with another plugin, which Stigmer doesn\u2019t do yet.");
    expect(two?.textContent).toContain("Passed 3 of 3");
    expect(rowsIn("Came with its plugins")[1]?.textContent).toContain("Failed on version 2");
  });

  it("filters by result, each filter with its count, and says None when nothing is left", () => {
    renderRoom();
    const filters = screen.getByRole("group", { name: "Which cases" });
    expect(within(filters).getAllByRole("button").map((button) => button.textContent)).toEqual(["All 7", "Failing 2", "Not run 3", "Passing 2"]);
    expect(within(filters).getByRole("button", { name: "All 7" }).getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(within(filters).getByRole("button", { name: "Failing 2" }));
    expect(within(filters).getByRole("button", { name: "Failing 2" }).getAttribute("aria-pressed")).toBe("true");
    expect(rowNames("This agent's own")).toEqual(["Late invoice"]);
    expect(rowNames("Came with its plugins")).toEqual(["Pays on friday"]);
    expect(screen.queryByText("1 of 2 that ran pass")).toBeNull();

    fireEvent.click(within(filters).getByRole("button", { name: "Not run 3" }));
    expect(rowNames("This agent's own")).toEqual(["Accrual reversal", "Needs plugin"]);
    expect(rowNames("Came with its plugins")).toEqual(["Overtime"]);

    fireEvent.click(within(filters).getByRole("button", { name: "Passing 2" }));
    expect(rowNames("This agent's own")).toEqual(["Two currencies"]);
    expect(rowNames("Came with its plugins")).toEqual(["Holiday pay"]);

    fireEvent.change(screen.getByPlaceholderText("Find a case"), { target: { value: "late" } });
    expect(screen.queryByRole("region", { name: "This agent's own" })).toBeNull();
    expect(screen.getByText("None.")).toBeTruthy();
  });

  it("finds a case by any part of its name, in words or as its folder's, whatever its case", () => {
    renderRoom();
    const find = screen.getByLabelText("Find a case");
    fireEvent.change(find, { target: { value: "  PAY " } });
    expect(screen.queryByRole("region", { name: "This agent's own" })).toBeNull();
    expect(rowNames("Came with its plugins")).toEqual(["Pays on friday", "Holiday pay"]);
    fireEvent.change(find, { target: { value: "on fri" } });
    expect(rowNames("Came with its plugins")).toEqual(["Pays on friday"]);
    fireEvent.change(find, { target: { value: "on-fri" } });
    expect(rowNames("Came with its plugins")).toEqual(["Pays on friday"]);
    expect(screen.queryByText("1 of 2 that ran pass")).toBeNull();
  });

  it(`shows up to ${GROUP_ALL_UP_TO} cases of a group, and past that ${GROUP_CUT} with Show all`, () => {
    const ten = Array.from({ length: GROUP_ALL_UP_TO }, (_, index) => `case-${index + 1}`);
    const { unmount } = renderRoom({ evals: evalsReturn(evalsOf(ten)), plugins: { plugins: [], isLoading: false } });
    expect(rowsIn("This agent's own")).toHaveLength(GROUP_ALL_UP_TO);
    expect(screen.queryByRole("button", { name: /^Show all/ })).toBeNull();
    unmount();

    const eleven = [...ten, "case-11"];
    renderRoom({ evals: evalsReturn(evalsOf(eleven)), plugins: { plugins: [], isLoading: false } });
    expect(rowsIn("This agent's own")).toHaveLength(GROUP_CUT);
    fireEvent.click(screen.getByRole("button", { name: "Show all 11" }));
    expect(rowsIn("This agent's own")).toHaveLength(11);
    expect(screen.queryByRole("button", { name: /^Show all/ })).toBeNull();
  });

  it("opens an own case by its name and a plugin's by its key", () => {
    const { onOpenCase } = renderRoom();
    fireEvent.click(rowsIn("This agent's own")[0] as HTMLElement);
    expect(onOpenCase).toHaveBeenLastCalledWith("late-invoice");
    fireEvent.click(rowsIn("Came with its plugins")[0] as HTMLElement);
    expect(onOpenCase).toHaveBeenLastCalledWith(caseKeyOf("plugin", "plg_1", "pays-on-friday"));
  });

  it("draws the open case in its pop-up, an own one by name and a plugin's by key, and closes it", async () => {
    const { onOpenCase, unmount } = renderRoom({ openCase: "late-invoice" });
    const dialog = screen.getByRole("dialog", { name: "Late invoice" });
    expect(within(dialog).getByText(/From a conversation, 2026-07-18/)).toBeTruthy();
    fireEvent.click(within(dialog).getAllByRole("button", { name: "Close" }).at(-1) as HTMLElement);
    expect(onOpenCase).toHaveBeenLastCalledWith(undefined);
    unmount();

    renderRoom({ openCase: caseKeyOf("plugin", "plg_1", "pays-on-friday") });
    const theirsDialog = screen.getByRole("dialog", { name: "Pays on friday" });
    expect(within(theirsDialog).getByText("Comes with the plugin payroll. It changes when the plugin does.")).toBeTruthy();
    expect(await within(theirsDialog).findByText(/^Try 1: failed\./)).toBeTruthy();
  });

  it("offers an editor Add a case and Run evals, and a reader neither", () => {
    const { onRunEvals, unmount } = renderRoom();
    fireEvent.click(screen.getByRole("button", { name: "Run evals" }));
    expect(onRunEvals).toHaveBeenCalledTimes(1);
    expect(onRunEvals.mock.calls[0]).toEqual([]);
    expect(screen.getByRole("button", { name: "Add a case" })).toBeTruthy();
    unmount();
    renderRoom({ canEdit: false });
    expect(screen.queryByRole("button", { name: "Add a case" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Run evals" })).toBeNull();
    expect(screen.getByRole("region", { name: "This agent's own" })).toBeTruthy();
  });

  it("opens Add a case with its three ways, Needs a look and the folder's download among them", () => {
    const onFromAnswer = vi.fn();
    renderRoom({ onFromAnswer });
    fireEvent.click(screen.getByRole("button", { name: "Add a case" }));
    const ways = screen.getByRole("dialog", { name: "Add a case" });
    expect(within(ways).getByText("stigmer push eval ./evals --agent ledger")).toBeTruthy();
    fireEvent.click(within(ways).getByRole("button", { name: "Download the folder" }));
    expect(mocks.downloadAll.download).toHaveBeenCalledTimes(1);
    fireEvent.click(within(ways).getByRole("button", { name: "See what needs a look" }));
    expect(onFromAnswer).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog", { name: "Add a case" })).toBeNull();
  });

  it("says where to make a case from an answer when Needs a look can't be opened", () => {
    renderRoom();
    fireEvent.click(screen.getByRole("button", { name: "Add a case" }));
    const ways = screen.getByRole("dialog", { name: "Add a case" });
    expect(within(ways).getByText("Under an answer in a conversation, press Make a case.")).toBeTruthy();
    fireEvent.click(within(ways).getByRole("button", { name: "Upload a folder" }));
    expect(screen.getByRole("dialog", { name: "Upload a folder" })).toBeTruthy();
  });

  it("closes Add a case, and keeps the room when the folder's download from it fails", async () => {
    mocks.downloadAll.download.mockRejectedValueOnce(new Error("the archive's digest didn't match"));
    renderRoom();
    fireEvent.click(screen.getByRole("button", { name: "Add a case" }));
    const ways = screen.getByRole("dialog", { name: "Add a case" });
    fireEvent.click(within(ways).getByRole("button", { name: "Download the folder" }));
    await waitFor(() => expect(mocks.downloadAll.download).toHaveBeenCalledTimes(1));
    fireEvent.click(within(ways).getAllByRole("button", { name: "Close" }).at(-1) as HTMLElement);
    expect(screen.queryByRole("dialog", { name: "Add a case" })).toBeNull();
    expect(screen.getByRole("region", { name: "This agent's own" })).toBeTruthy();
  });

  it("shows a case folder the push couldn't read as a row that can't be opened, with the push's sentence", () => {
    const evals = evalsOf(["late-invoice"]);
    if (evals.status !== undefined) {
      evals.status.findings = [create(EvalFindingSchema, { kind: "eval-case-invalid", message: "runs must be a whole number", path: "evals/broken-one/case.yaml" })];
    }
    renderRoom({ evals: evalsReturn(evals), plugins: { plugins: [], isLoading: false } });
    const row = rowsIn("This agent's own").find((each) => (each.textContent ?? "").startsWith("Broken one"));
    expect(row?.textContent).toBe("Broken oneFrom files in gitCan't be read. runs must be a whole number.");
    expect((row as HTMLButtonElement).disabled).toBe(true);
  });

  it("says a case just made is saved and should fail, with Run this one, until a run goes", () => {
    const { onRunOne, unmount } = renderRoom({ justMade: "never-wrote-the-report" });
    const banner = screen.getByRole("status");
    expect(banner.textContent).toBe(
      "Saved as a case. It asks the same question, so on this version it should fail. Run it to be sure.Run this one",
    );
    fireEvent.click(within(banner).getByRole("button", { name: "Run this one" }));
    expect(onRunOne).toHaveBeenCalledWith("never-wrote-the-report");
    unmount();
    renderRoom({ justMade: "never-wrote-the-report", latest: ranOn("evr_4", V3, { phase: EvalRunPhase.running }) });
    expect(screen.getByRole("status").textContent).toContain("Running all 3");
  });

  describe("the banner", () => {
    it("says a run on the current version is going, with Cancel for an editor that cancels it", async () => {
      const going = ranOn("evr_4", V3, { phase: EvalRunPhase.running });
      if (going.status !== undefined) going.status.triesFinished = 1;
      const client = clientOf([going]);
      const { onChanged } = renderRoom({ latest: going }, client);
      const banner = screen.getByRole("status");
      expect(banner.textContent).toBe(
        "Running all 3: 2 of its own, 1 from its plugins. 1 of 4 tries done, $1.50 so far. You can leave this page.Cancel",
      );
      expect(screen.queryByRole("button", { name: "Run evals" })).toBeNull();
      fireEvent.click(within(banner).getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
      expect(client.evalrun.cancel).toHaveBeenCalledWith("evr_4");
    });

    it("says each case of a going run try by try, a case it finished with its new result, and one it doesn't hold as before", () => {
      const going = ranOn("evr_4", V3, { phase: EvalRunPhase.running });
      const two = going.status?.evals[0]?.cases.find((test) => test.caseName === "two-currencies");
      const attempt = two?.targets[0]?.withPlugin?.tries[0];
      if (attempt !== undefined) attempt.state = EvalRunTryState.running;
      renderRoom({ latest: going });
      const rows = rowsIn("This agent's own").map((row) => row.textContent ?? "");
      expect(rows.find((row) => row.startsWith("Two currencies"))).toContain("Running, 1 of 2 tries done");
      expect(rows.find((row) => row.startsWith("Late invoice"))).toContain("Failed 1 of 1");
      expect(rows.find((row) => row.startsWith("Accrual reversal"))).toContain("Not run on this version");
      expect(within(screen.getByRole("region", { name: "This agent's own" })).getByText("0 of 1 that ran pass")).toBeTruthy();
    });

    it("says a case waits its turn while every try of it is pending", () => {
      const going = ranOn("evr_4", V3, { phase: EvalRunPhase.running });
      for (const test of going.status?.evals[0]?.cases ?? []) {
        for (const attempt of test.targets[0]?.withPlugin?.tries ?? []) attempt.state = EvalRunTryState.pending;
      }
      renderRoom({ latest: going });
      const rows = rowsIn("This agent's own").map((row) => row.textContent ?? "");
      expect(rows.find((row) => row.startsWith("Late invoice"))).toContain("Waiting its turn");
    });

    it("says a run that couldn't start in the server's sentence, as a sentence", () => {
      const failed = agentEvalRunWith([], { id: "evr_4", version: V3, phase: EvalRunPhase.failed });
      if (failed.status !== undefined) failed.status.error = "the cases' files could not be read";
      renderRoom({ latest: failed });
      expect(screen.getByRole("status").textContent).toContain(
        "The cases' files could not be read. Nothing ran and nothing was charged. The results below are from before.",
      );
    });

    it("says why a cancel failed", async () => {
      const going = ranOn("evr_4", V3, { phase: EvalRunPhase.running });
      const client = clientOf([going]);
      client.evalrun.cancel.mockRejectedValueOnce(new Error("the run already finished"));
      const { onChanged } = renderRoom({ latest: going }, client);
      fireEvent.click(within(screen.getByRole("status")).getByRole("button", { name: "Cancel" }));
      expect(await within(screen.getByRole("status")).findByText("the run already finished")).toBeTruthy();
      expect(onChanged).not.toHaveBeenCalled();
    });

    it("offers a reader no Cancel", () => {
      renderRoom({ latest: ranOn("evr_4", V3, { phase: EvalRunPhase.running }), canEdit: false });
      expect(screen.getByRole("status").textContent).toContain("Running all 3");
      expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    });

    it("says a run stopped at its limit, that what finished counts, and offers to run the others", () => {
      const stopped = withNotRun(ranOn("evr_4", V3, { phase: EvalRunPhase.partial }), "accrual-reversal");
      if (stopped.status !== undefined) stopped.status.partialReason = EvalRunPartialReason.cost_ceiling;
      const { onRunEvals } = renderRoom({ latest: stopped });
      const banner = screen.getByRole("status");
      expect(banner.textContent).toContain("Stopped at the $5 limit. 2 of 3 cases ran, and what they found counts. 1 didn\u2019t run.");
      fireEvent.click(within(banner).getByRole("button", { name: "Run the other 1" }));
      expect(onRunEvals).toHaveBeenCalledWith(["accrual-reversal"]);
    });

    it("counts a case the run never reached, every try pending and no reason, as not run", () => {
      const stopped = withUnreached(ranOn("evr_4", V3, { phase: EvalRunPhase.partial }), "accrual-reversal");
      if (stopped.status !== undefined) stopped.status.partialReason = EvalRunPartialReason.cost_ceiling;
      const { onRunEvals } = renderRoom({ latest: stopped });
      const banner = screen.getByRole("status");
      expect(banner.textContent).toContain("Stopped at the $5 limit. 2 of 3 cases ran, and what they found counts. 1 didn\u2019t run.");
      fireEvent.click(within(banner).getByRole("button", { name: "Run the other 1" }));
      expect(onRunEvals).toHaveBeenCalledWith(["accrual-reversal"]);
    });

    it("says the last run was cancelled, in the singular when one case had finished", () => {
      const cancelled = agentEvalRunWith([], {
        id: "evr_4",
        version: V3,
        phase: EvalRunPhase.partial,
        evals: [{ slug: "ledger", cases: [{ name: "late-invoice", score: 1 }] }],
      });
      withNotRun(cancelled, "two-currencies", "cancelled");
      withNotRun(cancelled, "accrual-reversal", "cancelled");
      if (cancelled.status !== undefined) cancelled.status.partialReason = EvalRunPartialReason.cancelled;
      renderRoom({ latest: cancelled });
      const banner = screen.getByRole("status");
      expect(banner.textContent).toContain("The last eval run was cancelled. 1 case had finished, and what it found counts. 2 didn\u2019t run.");
      expect(within(banner).getByRole("button", { name: "Run the other 2" })).toBeTruthy();
    });

    it("offers no rerun when every case of a stopped run finished, nor to a reader", () => {
      const { unmount } = renderRoom({ latest: ranOn("evr_4", V3, { phase: EvalRunPhase.partial }) });
      expect(screen.getByRole("status").textContent).toContain("0 didn\u2019t run.");
      expect(screen.queryByRole("button", { name: /^Run the other/ })).toBeNull();
      unmount();
      renderRoom({ latest: withNotRun(ranOn("evr_4", V3, { phase: EvalRunPhase.partial }), "accrual-reversal"), canEdit: false });
      expect(screen.queryByRole("button", { name: /^Run the other/ })).toBeNull();
    });

    it("says the last run couldn't start, why, and offers Try again", () => {
      const failed = ranOn("evr_4", V3, { phase: EvalRunPhase.failed });
      if (failed.status !== undefined) failed.status.error = "No provider key for the model";
      const { onRunEvals } = renderRoom({ latest: failed });
      const banner = screen.getByRole("status");
      expect(banner.textContent).toContain(
        "The last eval run couldn\u2019t start. No provider key for the model. Nothing ran and nothing was charged. The results below are from before.",
      );
      fireEvent.click(within(banner).getByRole("button", { name: "Try again" }));
      expect(onRunEvals.mock.calls[0]).toEqual([]);
    });

    it("offers no Try again when the agent has none of its own cases", () => {
      renderRoom({
        latest: ranOn("evr_4", V3, { phase: EvalRunPhase.failed }),
        evals: evalsReturn(null),
      });
      expect(screen.getByRole("status").textContent).toContain("The last eval run couldn\u2019t start. Nothing ran and nothing was charged.");
      expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    });

    it("says nothing of a finished run, or of a run on another version", () => {
      const { unmount } = renderRoom({ latest: ranOn("evr_3", V3) });
      expect(screen.queryByRole("status")).toBeNull();
      unmount();
      renderRoom({ latest: ranOn("evr_4", V2, { phase: EvalRunPhase.failed }) });
      expect(screen.queryByRole("status")).toBeNull();
    });
  });

  describe("More", () => {
    function openMore() {
      fireEvent.click(screen.getByRole("button", { name: "More" }));
      return screen.getByRole("menu");
    }

    function itemNames(menu: HTMLElement): string[] {
      return within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.querySelector("span")?.textContent ?? "");
    }

    it("offers an editor the download, the upload and the history", () => {
      renderRoom();
      const more = screen.getByRole("button", { name: "More" });
      expect(more.getAttribute("aria-expanded")).toBe("false");
      const menu = openMore();
      expect(more.getAttribute("aria-expanded")).toBe("true");
      expect(itemNames(menu)).toEqual(["Download as a folder", "Upload a folder", "History"]);
      expect(within(menu).getByText("All 4 of its own, as files, for a team that keeps them in git.")).toBeTruthy();
    });

    it("offers a reader the download and the history only", () => {
      renderRoom({ canEdit: false });
      expect(itemNames(openMore())).toEqual(["Download as a folder", "History"]);
    });

    it("downloads the folder, closing the menu", () => {
      renderRoom();
      fireEvent.click(within(openMore()).getByRole("menuitem", { name: /^Download as a folder/ }));
      expect(mocks.downloadAll.download).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("menu")).toBeNull();
    });

    it("keeps the room when the folder's download fails", async () => {
      mocks.downloadAll.download.mockRejectedValueOnce(new Error("the archive's digest didn't match"));
      renderRoom();
      fireEvent.click(within(openMore()).getByRole("menuitem", { name: /^Download as a folder/ }));
      await waitFor(() => expect(mocks.downloadAll.download).toHaveBeenCalledTimes(1));
      expect(screen.queryByRole("menu")).toBeNull();
      expect(screen.getByRole("region", { name: "This agent's own" })).toBeTruthy();
    });

    it("closes History", () => {
      renderRoom();
      fireEvent.click(within(openMore()).getByRole("menuitem", { name: /^History/ }));
      const history = screen.getByRole("dialog", { name: "History of its evals" });
      fireEvent.click(within(history).getAllByRole("button", { name: "Close" }).at(-1) as HTMLElement);
      expect(screen.queryByRole("dialog", { name: "History of its evals" })).toBeNull();
    });

    it("shows why a download failed", () => {
      mocks.downloadAll.error = new Error("the archive's digest didn't match");
      renderRoom();
      expect(screen.getByRole("alert").textContent).toContain("the archive's digest didn't match");
    });

    it("opens Upload a folder and History", () => {
      renderRoom();
      fireEvent.click(within(openMore()).getByRole("menuitem", { name: /^Upload a folder/ }));
      expect(screen.getByRole("dialog", { name: "Upload a folder" })).toBeTruthy();
      fireEvent.click(within(screen.getByRole("dialog", { name: "Upload a folder" })).getAllByRole("button", { name: /^(Cancel|Close)$/ }).at(-1) as HTMLElement);
      fireEvent.click(within(openMore()).getByRole("menuitem", { name: /^History/ }));
      expect(screen.getByRole("dialog", { name: "History of its evals" })).toBeTruthy();
    });

    it("closes on Escape and on a press outside it", () => {
      renderRoom();
      openMore();
      fireEvent.keyDown(document, { key: "Escape" });
      expect(screen.queryByRole("menu")).toBeNull();
      openMore();
      fireEvent.mouseDown(document.body);
      expect(screen.queryByRole("menu")).toBeNull();
    });
  });

  it("offers an editor with no cases the three ways in place, and saves a written case and runs it", async () => {
    const client = clientOf();
    const { onChanged, onRunOne } = renderRoom({ evals: evalsReturn(null), plugins: { plugins: [], isLoading: false } }, client);
    const inPlace = (text: string) => screen.getAllByText(text).filter((element) => element.closest("dialog") === null);
    expect(inPlace("Write one")).toHaveLength(1);
    expect(inPlace("From files in git")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Download the folder" })).toBeNull();
    expect(screen.queryByRole("button", { name: "More" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Run evals" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Write a case" }));
    const write = screen.getByRole("dialog", { name: "Write a case" });
    fireEvent.change(within(write).getByLabelText("What someone asks"), { target: { value: "Is account 4100 over budget?" } });
    fireEvent.change(within(write).getByLabelText("What a good answer does"), { target: { value: "Names account 4100 as over budget." } });
    fireEvent.click(within(write).getByRole("button", { name: "Save and run it" }));
    const name = suggestWrittenCaseName("Is account 4100 over budget?");
    await waitFor(() => expect(onRunOne).toHaveBeenCalledWith(name));
    expect(onChanged).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Write a case" })).toBeNull());
  });

  it("opens Upload a folder from an editor's empty Cases, offering no download of a folder it doesn't have", () => {
    renderRoom({ evals: evalsReturn(null), plugins: { plugins: [], isLoading: false } });
    expect(screen.queryByRole("button", { name: "Download the folder" })).toBeNull();
    const inPlace = screen.getAllByRole("button", { name: "Upload a folder" }).filter((button) => button.closest("dialog") === null);
    fireEvent.click(inPlace[0] as HTMLElement);
    expect(screen.getByRole("dialog", { name: "Upload a folder" })).toBeTruthy();
  });

  it("tells a reader with no cases who can add them", () => {
    renderRoom({ canEdit: false, evals: evalsReturn(null), plugins: { plugins: [], isLoading: false } });
    expect(screen.getByText("No cases yet.")).toBeTruthy();
    expect(screen.getByText("Someone who can edit this agent can add them.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Write a case" })).toBeNull();
  });

  it("tells a guest the cases are the owner's, offering nothing", () => {
    const { unmount } = renderRoom({ viewer: { guest: true, owner: "globex", here: "acme" } });
    expect(screen.getByText("This agent\u2019s cases belong to globex, so they aren\u2019t shown in acme.")).toBeTruthy();
    expect(screen.getByText("Ask the person who shared it how it does on them.")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "This agent's own" })).toBeNull();
    expect(screen.queryByRole("button", { name: "More" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add a case" })).toBeNull();
    unmount();
    renderRoom({ viewer: { guest: true } });
    expect(screen.getByText("This agent\u2019s cases belong to the organization that owns it, so they aren\u2019t shown in your organization.")).toBeTruthy();
  });

  it("says it is loading the cases while the evals or the plugins' cases are read", () => {
    const { container, unmount } = renderRoom({ evals: evalsReturn(null, { isLoading: true }) });
    expect(screen.getByText("Loading the cases")).toBeTruthy();
    expect(container.querySelector("[aria-busy=true]")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Add a case" })).toBeNull();
    unmount();
    renderRoom({ plugins: { plugins: [], isLoading: true } });
    expect(screen.getByText("Loading the cases")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "This agent's own" })).toBeNull();
  });

  it("says the cases couldn't be read, that nothing was lost, with Try again", () => {
    const evals = evalsReturn(null, { error: new Error("the server is away") });
    renderRoom({ evals });
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("Couldn\u2019t read the cases.");
    expect(alert.textContent).toContain("Nothing was lost: only this read failed. The rest of Quality doesn\u2019t depend on it.");
    expect(alert.textContent).toContain("the server is away");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(evals.refetch).toHaveBeenCalledTimes(1);
  });

  it("says the results couldn't be read, never that the cases didn't run, with Try again", () => {
    const retry = vi.fn();
    renderRoom({ results: new Map(), resultsFailed: { error: new Error("the server is away"), retry } });
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("Couldn\u2019t read the cases\u2019 results.");
    expect(alert.textContent).toContain("Nothing was lost: only this read failed.");
    expect(screen.queryByText(/Not run on this version/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });
});

describe("CaseDialog", () => {
  const OWN: OpenedCase = { set: "agent", caseName: "late-invoice", from: "From a conversation, 2026-07-18", runId: "evr_3" };
  const PLUGIN: OpenedCase = { set: "plugin", caseName: "pays-on-friday", pluginSlug: "payroll", from: "Came with the plugin payroll", runId: "evr_3" };

  function renderCase(props: Partial<CaseDialogProps> = {}, client: Client = clientOf()) {
    const calls = { onClose: vi.fn(), onRunOne: vi.fn(), onChanged: vi.fn(), onNavigateToRun: vi.fn() };
    const view = render(<CaseDialog agentId="agt_1" opened={OWN} canEdit going={false} {...calls} {...props} />, { wrapper: orgWrapper(client) });
    return { ...view, ...calls, client };
  }

  it("draws nothing when no case is open", () => {
    renderCase({ opened: null });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("reads an own case's parts from its files, titled in words with its folder's name under it", () => {
    renderCase();
    const dialog = screen.getByRole("dialog", { name: "Late invoice" });
    expect(mocks.detailAsked.at(-1)).toEqual(["agt_1", "late-invoice"]);
    expect(within(dialog).getByText(/From a conversation, 2026-07-18/).textContent).toBe("late-invoice \u00b7 From a conversation, 2026-07-18");
    expect(within(dialog).getByText("What it asks")).toBeTruthy();
    expect(within(dialog).getByText("Accrue July's electricity. The bill hasn't come yet.")).toBeTruthy();
    expect(within(dialog).getByText("What a good answer does")).toBeTruthy();
    expect(within(dialog).getByText("Proposes one accrual for July.")).toBeTruthy();
    expect(within(dialog).getByText("How each try is checked")).toBeTruthy();
    expect(within(dialog).getByText("The judge sees only the final answer, not the steps before it.")).toBeTruthy();
    expect(within(dialog).getByText("It may read files.")).toBeTruthy();
    expect(within(dialog).getByText(/^Stand-ins answer for/).textContent).toBe("Stand-ins answer for ledger-api (post_entry), so nothing real is touched.");
    expect(within(dialog).getByText(/^It brings/).textContent).toBe("It brings june.pdf and bills/may.pdf.");
    expect(within(dialog).getByText(/It passes if/).textContent).toBe(
      "An AI judge reads the final answer. It passes if it proposes one accrual for July.",
    );
  });

  it("says it brings no files when its folder lists none to bring", () => {
    mocks.detail.evalCase = { ...LATE_INVOICE, context: { addDirs: [] } };
    renderCase();
    expect(screen.getByText("It brings no files.")).toBeTruthy();
  });

  it("names the conversation a case was made from", () => {
    renderCase({ opened: { ...OWN, conversation: { sessionId: "ses_1", runId: "run_x" } } });
    expect(screen.getByText(/From a conversation/).textContent).toBe(
      "late-invoice \u00b7 From a conversation, 2026-07-18: June close, first pass",
    );
  });

  it("says the agent's cases changed since the run it shows, by the day they were pushed", async () => {
    const run = ranOn("evr_3", V3);
    const audit = create(ApiResourceAuditSchema, { specAudit: { updatedAt: timestampFromDate(new Date("2026-07-20T10:00:00Z")) } });
    const { unmount } = renderCase({ evalsDigest: "f".repeat(64), evalsAudit: audit }, clientOf([run]));
    expect(await screen.findByText("This agent's cases have changed since: files were pushed on 2026-07-20.")).toBeTruthy();
    unmount();
    renderCase({ evalsDigest: run.status?.evals[0]?.evalDigest ?? "", evalsAudit: audit }, clientOf([run]));
    await screen.findByText(/^Try 1/);
    expect(screen.queryByText(/have changed since/)).toBeNull();
  });

  it("offers an editor Change its instructions for a failing case of its own, and goes there", () => {
    const onChangeInstructions = vi.fn();
    const { onClose, unmount } = renderCase({ opened: { ...OWN, passed: false }, onChangeInstructions });
    fireEvent.click(screen.getByRole("button", { name: "Change its instructions" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onChangeInstructions).toHaveBeenCalledTimes(1);
    unmount();
    const { unmount: second } = renderCase({ opened: { ...OWN, passed: true }, onChangeInstructions });
    expect(screen.queryByRole("button", { name: "Change its instructions" })).toBeNull();
    second();
    renderCase({ opened: { ...OWN, passed: false }, onChangeInstructions, canEdit: false });
    expect(screen.queryByRole("button", { name: "Change its instructions" })).toBeNull();
  });

  it("lists the case's tries on this version, a try not graded with why and no Open without a conversation", async () => {
    const run = ranOn("evr_3", V3);
    const attempt = run.status?.evals[0]?.cases[0]?.targets[0]?.withPlugin?.tries[0];
    if (attempt !== undefined) attempt.error = "timed out after 300 s";
    const { onNavigateToRun } = renderCase({}, clientOf([run]));
    const dialog = screen.getByRole("dialog", { name: "Late invoice" });
    expect(await within(dialog).findByText("Try 1: failed. Timed out after 300 s.")).toBeTruthy();
    expect(within(dialog).getByText("Last run on this version: 2026-10-10 05:40 UTC")).toBeTruthy();
    expect(within(dialog).getByText("Try 2: not graded. Platform busy.")).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "Open try 2" })).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Open try 1" }));
    expect(onNavigateToRun).toHaveBeenCalledWith("run_ledger_late-invoice_1");
  });

  it("offers no Open without a way to a conversation", async () => {
    renderCase({ onNavigateToRun: undefined });
    expect(await screen.findByText(/^Try 1: failed\./)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Open try 1" })).toBeNull();
  });

  it("says a case not run on this version yet", () => {
    renderCase({ opened: { ...OWN, runId: "" } });
    const dialog = screen.getByRole("dialog", { name: "Late invoice" });
    expect(within(dialog).getByText("On this version")).toBeTruthy();
    expect(within(dialog).getByText("Not run on this version yet.")).toBeTruthy();
  });

  it("says why a case can't run, offering no run of it", () => {
    renderCase({ opened: { ...OWN, caseName: "needs-plugin", cant: "Stigmer doesn\u2019t run plugins yet.", runId: "" } });
    const dialog = screen.getByRole("dialog", { name: "Needs plugin" });
    expect(within(dialog).getByText("Can't run. Stigmer doesn\u2019t run plugins yet.")).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "Run just this one" })).toBeNull();
  });

  it("says why the run skipped the case, and when no try was graded", async () => {
    const skipped = withNotRun(agentEvalRunWith([], { id: "evr_3", version: V3, evals: [{ slug: "ledger", cases: [] }] }), "late-invoice", "the cost limit was reached");
    const { unmount } = renderCase({}, clientOf([skipped]));
    expect(await screen.findByText("It didn't run: the cost limit was reached.")).toBeTruthy();
    unmount();
    renderCase({}, clientOf([agentEvalRunWith([], { id: "evr_3", version: V3 })]));
    expect(await screen.findByText("No try was graded.")).toBeTruthy();
  });

  it("shows a failed read of the run with Try again", async () => {
    const client = clientOf([]);
    renderCase({}, client);
    expect(await screen.findByText(/no eval run evr_3/)).toBeTruthy();
  });

  it("says it is reading the case's files, and why they couldn't be read", () => {
    mocks.detail.evalCase = null;
    mocks.detail.isLoading = true;
    const { unmount } = renderCase();
    expect(screen.getByText("Reading the case")).toBeTruthy();
    unmount();
    mocks.detail.isLoading = false;
    mocks.detail.error = new Error("The agent's evals hold no case named late-invoice.");
    renderCase();
    expect(screen.getByText("Couldn't read this case's files.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(mocks.detail.refetch).toHaveBeenCalledTimes(1);
  });

  it("downloads an own case", () => {
    renderCase();
    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    expect(mocks.downloadCase.download).toHaveBeenCalledWith("late-invoice");
  });

  it("keeps the pop-up open when an own case's download fails", async () => {
    mocks.downloadCase.download.mockRejectedValueOnce(new Error("the archive's digest didn't match"));
    const { onClose } = renderCase();
    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    await waitFor(() => expect(mocks.downloadCase.download).toHaveBeenCalledWith("late-invoice"));
    expect(screen.getByRole("dialog", { name: "Late invoice" })).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("removes an own case only after its confirm step, then says the evals changed and closes", async () => {
    const { client, onChanged, onClose } = renderCase();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(screen.getByRole("status").textContent).toBe(
      "Removes it from this agent's evals, as a new version. Its past results stay, and the history keeps it.",
    );
    expect(client.eval.removeCase).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Remove Late invoice" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(client.eval.removeCase).toHaveBeenCalledWith(
      expect.objectContaining({ caseName: "late-invoice", message: "Removed Late invoice", agent: expect.objectContaining({ id: "agt_1" }) }),
    );
  });

  it("keeps the pop-up open with why a removal failed", async () => {
    const client = clientOf();
    client.eval.removeCase.mockRejectedValueOnce(new Error("the evals changed meanwhile"));
    const { onChanged, onClose } = renderCase({}, client);
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove Late invoice" }));
    expect(await screen.findByText(/the evals changed meanwhile/)).toBeTruthy();
    expect(onChanged).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("runs just this one, closing", () => {
    const { onRunOne, onClose } = renderCase();
    fireEvent.click(screen.getByRole("button", { name: "Run just this one" }));
    expect(onRunOne).toHaveBeenCalledWith("late-invoice");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("offers no run of one while a run goes", () => {
    renderCase({ going: true });
    expect(screen.queryByRole("button", { name: "Run just this one" })).toBeNull();
  });

  it("offers a reader the download only", () => {
    renderCase({ canEdit: false });
    expect(screen.getByRole("button", { name: "Download" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Run just this one" })).toBeNull();
  });

  it("says a plugin's case comes with its plugin, reading no files, and lists its tries from the plugin's block", async () => {
    renderCase({ opened: PLUGIN });
    const dialog = screen.getByRole("dialog", { name: "Pays on friday" });
    expect(mocks.detailAsked.every(([agentId, caseName]) => agentId === "" && caseName === "")).toBe(true);
    expect(within(dialog).getByText("Comes with the plugin payroll. It changes when the plugin does.")).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "Download" })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Remove" })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Run just this one" })).toBeNull();
    expect(within(dialog).queryByText("What it asks")).toBeNull();
    expect(await within(dialog).findByText("Try 1: failed.")).toBeTruthy();
  });
});

describe("WriteCaseDialog", () => {
  const PROMPT = "Is account 4100 over budget this quarter?";

  function renderWrite(client: Client = clientOf()) {
    const onClose = vi.fn();
    const onSaved = vi.fn();
    render(<WriteCaseDialog open onClose={onClose} agentId="agt_1" onSaved={onSaved} />, { wrapper: orgWrapper(client) });
    const dialog = screen.getByRole("dialog", { name: "Write a case" });
    return { dialog, onClose, onSaved, client };
  }

  function fill(dialog: HTMLElement, fields: { readonly prompt?: string; readonly pass?: string; readonly fail?: string }) {
    if (fields.prompt !== undefined) fireEvent.change(within(dialog).getByLabelText("What someone asks"), { target: { value: fields.prompt } });
    if (fields.pass !== undefined) fireEvent.change(within(dialog).getByLabelText("What a good answer does"), { target: { value: fields.pass } });
    if (fields.fail !== undefined) fireEvent.change(within(dialog).getByLabelText("What it must not do (optional)"), { target: { value: fields.fail } });
  }

  function button(dialog: HTMLElement, name: string): HTMLButtonElement {
    return within(dialog).getByRole("button", { name }) as HTMLButtonElement;
  }

  it("asks the question, what a good answer does, and optionally what it must not do, saying its tools are off", () => {
    const { dialog } = renderWrite();
    expect(within(dialog).getByText("One question for this agent, and what a good answer does.")).toBeTruthy();
    expect(within(dialog).getByText("The case asks this, as a person would.")).toBeTruthy();
    expect(within(dialog).getByPlaceholderText("For example: posts an entry without asking.")).toBeTruthy();
    expect(within(dialog).getByText("Its tools are off in a case written here.")).toBeTruthy();
  });

  it("keeps both saves off until the question and what a good answer does are filled", () => {
    const { dialog } = renderWrite();
    expect(button(dialog, "Save the case").disabled).toBe(true);
    expect(button(dialog, "Save and run it").disabled).toBe(true);
    fill(dialog, { prompt: PROMPT });
    expect(button(dialog, "Save the case").disabled).toBe(true);
    fill(dialog, { pass: "   " });
    expect(button(dialog, "Save the case").disabled).toBe(true);
    fill(dialog, { pass: "Names account 4100 as over budget." });
    expect(button(dialog, "Save the case").disabled).toBe(false);
    expect(button(dialog, "Save and run it").disabled).toBe(false);
  });

  it("says the name it is saved as once the question is typed, and saves under that name", async () => {
    const { dialog, onSaved, onClose, client } = renderWrite();
    expect(within(dialog).queryByText(/^Saved as/)).toBeNull();
    fill(dialog, { prompt: `  ${PROMPT}  `, pass: " Names account 4100 as over budget. ", fail: "Posts an entry." });
    const name = suggestWrittenCaseName(PROMPT);
    expect(within(dialog).getByText(/^Saved as/).textContent).toBe(`Saved as ${name}. Rename`);
    fireEvent.click(button(dialog, "Save the case"));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(name, false));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(client.eval.addCase).toHaveBeenCalledWith(
      expect.objectContaining({
        caseName: name,
        prompt: PROMPT,
        passWhen: "Names account 4100 as over budget.",
        failWhen: "Posts an entry.",
        message: `Wrote ${name.charAt(0).toUpperCase()}${name.slice(1).replace(/-/g, " ")}`,
      }),
    );
  });

  it("saves under a name renamed, and runs it when asked", async () => {
    const { dialog, onSaved, client } = renderWrite();
    fill(dialog, { prompt: PROMPT, pass: "Names account 4100 as over budget." });
    fireEvent.click(within(dialog).getByRole("button", { name: "Rename" }));
    const field = within(dialog).getByLabelText("Its name") as HTMLInputElement;
    expect(field.value).toBe(suggestWrittenCaseName(PROMPT));
    fireEvent.change(field, { target: { value: "budget-4100" } });
    fireEvent.click(button(dialog, "Save and run it"));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith("budget-4100", true));
    expect(client.eval.addCase).toHaveBeenCalledWith(expect.objectContaining({ caseName: "budget-4100", failWhen: "" }));
  });

  it("keeps the form open with why a save was refused", async () => {
    const client = clientOf();
    client.eval.addCase.mockRejectedValueOnce(new StigmerError("already-exists", "a case named budget-4100 already exists", Code.AlreadyExists));
    const { dialog, onSaved, onClose } = renderWrite(client);
    fill(dialog, { prompt: PROMPT, pass: "Names account 4100 as over budget." });
    fireEvent.click(within(dialog).getByRole("button", { name: "Rename" }));
    fireEvent.change(within(dialog).getByLabelText("Its name"), { target: { value: "budget-4100" } });
    fireEvent.click(button(dialog, "Save the case"));
    expect(await within(dialog).findByText("a case named budget-4100 already exists")).toBeTruthy();
    expect(client.eval.addCase).toHaveBeenCalledTimes(1);
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("clears the form on Cancel", () => {
    const { dialog, onClose } = renderWrite();
    fill(dialog, { prompt: PROMPT });
    fireEvent.click(button(dialog, "Cancel"));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect((within(dialog).getByLabelText("What someone asks") as HTMLTextAreaElement).value).toBe("");
  });
});

describe("UploadCasesDialog", () => {
  const ONE_KEPT_ONE_NEW = {
    "refund-within-policy/prompt.md": "Can I return shoes I bought last week?",
    "refund-within-policy/graders/judge.md": JUDGE,
    "over-budget/prompt.md": "Is account 4100 over budget?",
    "over-budget/graders/judge.md": JUDGE,
  };
  const SAME_TWO = {
    "refund-within-policy/prompt.md": "Can I return shoes I bought last week?",
    "refund-within-policy/graders/judge.md": JUDGE,
    "escalates-angry-customer/prompt.md": "This is the third time I've asked!",
    "escalates-angry-customer/graders/judge.md": JUDGE,
  };

  /** Files as an `<input webkitdirectory>` yields them: named under the picked folder. */
  function folderInput(root: string, files: Readonly<Record<string, string>>): File[] {
    return Object.entries(files).map(([path, content]) => {
      const file = new File([new TextEncoder().encode(content)], path.split("/").pop() ?? path);
      Object.defineProperty(file, "webkitRelativePath", { value: `${root}/${path}` });
      return file;
    });
  }

  function renderUpload(client: Client = clientOf()) {
    const onClose = vi.fn();
    const onUploaded = vi.fn();
    render(<UploadCasesDialog open onClose={onClose} agentId="agt_1" onUploaded={onUploaded} />, { wrapper: orgWrapper(client) });
    const dialog = screen.getByRole("dialog", { name: "Upload a folder" });
    return { dialog, onClose, onUploaded, client };
  }

  it("asks for a folder or a zip, each through its own hidden picker", () => {
    const { dialog } = renderUpload();
    expect(within(dialog).getByText("Pick an evals folder, or its .zip.")).toBeTruthy();
    const folder = screen.getByTestId("evals-folder-input");
    const zip = screen.getByTestId("evals-zip-input");
    expect(folder.hasAttribute("webkitdirectory")).toBe(true);
    expect(zip.getAttribute("accept")).toBe(".zip");
    const folderClick = vi.spyOn(folder, "click");
    const zipClick = vi.spyOn(zip, "click");
    fireEvent.click(within(dialog).getByRole("button", { name: "Pick a folder" }));
    expect(folderClick).toHaveBeenCalledTimes(1);
    fireEvent.click(within(dialog).getByRole("button", { name: "Pick a .zip" }));
    expect(zipClick).toHaveBeenCalledTimes(1);
    expect(within(dialog).queryByRole("button", { name: /^Upload/ })).toBeNull();
  });

  it("previews what a folder adds, keeps and removes, offers Download first, and uploads only once the removal is confirmed", async () => {
    const { dialog, onClose, onUploaded, client } = renderUpload();
    fireEvent.change(screen.getByTestId("evals-folder-input"), { target: { files: folderInput("evals", ONE_KEPT_ONE_NEW) } });
    const upload = await within(dialog).findByRole("button", { name: "Upload and remove 1" });
    const body = within(dialog).getByRole("region", { name: "The folder to upload" });
    expect(within(body).getByText("evals")).toBeTruthy();
    expect(within(body).getByText("2 cases \u00b7 from your computer")).toBeTruthy();
    expect(body.textContent).toContain("Adds over-budget");
    expect(body.textContent).toContain("Keeps 1 case");
    expect(body.textContent).toContain("Removes escalates-angry-customer.");
    expect(within(body).getByText(/^Download first to keep them/)).toBeTruthy();
    expect(client.eval.push).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Download first" }));
    expect(mocks.downloadAll.download).toHaveBeenCalledTimes(1);

    fireEvent.click(upload);
    await waitFor(() => expect(onUploaded).toHaveBeenCalledTimes(1));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(client.eval.push).toHaveBeenCalledWith(expect.objectContaining({ replaces: HEAD_DIGEST }));
  });

  it("keeps the preview when Download first fails, still offering the upload", async () => {
    mocks.downloadAll.download.mockRejectedValueOnce(new Error("the archive's digest didn't match"));
    const { dialog, onClose } = renderUpload();
    fireEvent.change(screen.getByTestId("evals-folder-input"), { target: { files: folderInput("evals", ONE_KEPT_ONE_NEW) } });
    fireEvent.click(await within(dialog).findByRole("button", { name: "Download first" }));
    await waitFor(() => expect(mocks.downloadAll.download).toHaveBeenCalledTimes(1));
    expect(within(dialog).getByRole("button", { name: "Upload and remove 1" })).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("lists what the folder's preview found wrong, such as a case that doesn't load", async () => {
    const { dialog } = renderUpload();
    const withBroken = { ...SAME_TWO, "no-graders/prompt.md": "A question with no way to check its answer." };
    fireEvent.change(screen.getByTestId("evals-folder-input"), { target: { files: folderInput("evals", withBroken) } });
    await within(dialog).findByRole("button", { name: "Upload" });
    const body = within(dialog).getByRole("region", { name: "The folder to upload" });
    const findings = within(body).getAllByRole("listitem");
    expect(findings).toHaveLength(1);
    expect(findings[0]?.textContent).toMatch(/^no-graders: graders is required/);
  });

  it("previews a zip, offering a plain Upload when it removes nothing", async () => {
    const { dialog, onUploaded } = renderUpload();
    const encoder = new TextEncoder();
    const zipped = zipSync(Object.fromEntries(Object.entries(SAME_TWO).map(([path, content]) => [`evals/${path}`, encoder.encode(content)])));
    fireEvent.change(screen.getByTestId("evals-zip-input"), { target: { files: [new File([zipped], "evals.zip")] } });
    const upload = await within(dialog).findByRole("button", { name: "Upload" });
    const body = within(dialog).getByRole("region", { name: "The folder to upload" });
    expect(body.textContent).toContain("Keeps 2 cases");
    expect(body.textContent).not.toContain("Adds");
    expect(body.textContent).not.toContain("Removes");
    expect(within(dialog).queryByRole("button", { name: "Download first" })).toBeNull();
    fireEvent.click(upload);
    await waitFor(() => expect(onUploaded).toHaveBeenCalledTimes(1));
  });

  it("shows why a folder was refused", async () => {
    const { dialog } = renderUpload();
    fireEvent.change(screen.getByTestId("evals-zip-input"), { target: { files: [new File([new TextEncoder().encode("not a zip")], "evals.zip")] } });
    expect(await within(dialog).findByRole("alert")).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: /^Upload/ })).toBeNull();
  });

  it("keeps the preview open with why the push was refused", async () => {
    const client = clientOf();
    client.eval.push.mockRejectedValueOnce(new Error("the server is away"));
    const { dialog, onUploaded, onClose } = renderUpload(client);
    fireEvent.change(screen.getByTestId("evals-folder-input"), { target: { files: folderInput("evals", SAME_TWO) } });
    fireEvent.click(await within(dialog).findByRole("button", { name: "Upload" }));
    expect(await within(dialog).findByText(/the server is away/)).toBeTruthy();
    expect(onUploaded).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("CasesHistoryDialog", () => {
  function renderHistory(client: Client = clientOf(), open = true) {
    render(<CasesHistoryDialog open={open} onClose={vi.fn()} agentId="agt_1" />, { wrapper: orgWrapper(client) });
    return client;
  }

  it("lists each version newest first, numbered, the current one marked, each downloadable", async () => {
    renderHistory();
    const dialog = screen.getByRole("dialog", { name: "History of its evals" });
    const items = await within(dialog).findAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]?.textContent).toContain("Added Late invoice current");
    expect(items[0]?.textContent).toContain("2026-07-18 \u00b7 from the conversation June close, first pass \u00b7 version 2");
    expect(items[1]?.textContent).toContain("Pushed");
    expect(items[1]?.textContent).not.toContain("current");
    expect(items[1]?.textContent).toContain("2026-07-01 \u00b7 version 1");
    fireEvent.click(within(items[1] as HTMLElement).getByRole("button", { name: "Download" }));
    expect(mocks.downloadAll.download).toHaveBeenCalledWith({ version: "a".repeat(64) });
  });

  it("keeps the history open when a past version's download fails", async () => {
    mocks.downloadAll.download.mockRejectedValueOnce(new Error("the archive's digest didn't match"));
    renderHistory();
    const dialog = screen.getByRole("dialog", { name: "History of its evals" });
    const items = await within(dialog).findAllByRole("listitem");
    fireEvent.click(within(items[0] as HTMLElement).getByRole("button", { name: "Download" }));
    await waitFor(() => expect(mocks.downloadAll.download).toHaveBeenCalledWith({ version: "b".repeat(64) }));
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(2);
  });

  it("reads earlier versions on Show earlier versions, numbering none until every one is read", async () => {
    const client = clientOf();
    client.eval.listVersions
      .mockResolvedValueOnce(
        create(ListEvalVersionsResponseSchema, {
          entries: [create(EvalVersionEntrySchema, { digest: "c".repeat(64), message: "Newest", isCurrent: true })],
          nextPageToken: "page-2",
        }),
      )
      .mockResolvedValueOnce(
        create(ListEvalVersionsResponseSchema, {
          entries: [create(EvalVersionEntrySchema, { digest: "b".repeat(64), message: "Older" })],
          nextPageToken: "",
        }),
      );
    renderHistory(client);
    const dialog = screen.getByRole("dialog", { name: "History of its evals" });
    const first = await within(dialog).findAllByRole("listitem");
    expect(first).toHaveLength(1);
    expect(first[0]?.textContent).not.toContain("version");
    fireEvent.click(within(dialog).getByRole("button", { name: "Show earlier versions" }));
    await waitFor(() => expect(within(dialog).getAllByRole("listitem")).toHaveLength(2));
    expect(client.eval.listVersions).toHaveBeenLastCalledWith(expect.objectContaining({ pageToken: "page-2" }));
    expect(within(dialog).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      expect.stringContaining("version 2"),
      expect.stringContaining("version 1"),
    ]);
    expect(within(dialog).queryByRole("button", { name: "Show earlier versions" })).toBeNull();
  });

  it("says there is no version yet for an agent with no evals", async () => {
    const client = clientOf();
    client.eval.listVersions.mockRejectedValueOnce(agentHasNoEvals());
    renderHistory(client);
    expect(await screen.findByText("No version yet.")).toBeTruthy();
  });

  it("shows a failed read of the history", async () => {
    const client = clientOf();
    client.eval.listVersions.mockRejectedValue(new Error("the server is away"));
    renderHistory(client);
    expect((await screen.findByRole("alert")).textContent).toContain("the server is away");
  });

  it("reads nothing while closed", () => {
    const client = renderHistory(clientOf(), false);
    expect(client.eval.listVersions).not.toHaveBeenCalled();
  });
});

describe("cantRunWordsOf", () => {
  it("says why a case can't run: another plugin in its own words, any other feature by its name", () => {
    expect(cantRunWordsOf("")).toBe("");
    expect(cantRunWordsOf("plugins")).toBe("It runs with another plugin, which Stigmer doesn\u2019t do yet.");
    expect(cantRunWordsOf("hooks")).toBe("Stigmer doesn\u2019t run hooks yet.");
  });
});
