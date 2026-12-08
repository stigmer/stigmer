/**
 * Pins "Make a test case" on a completed run in a thread: the button opens
 * and closes the panel; Save waits for the sentence of what a good answer
 * does and sends it as the PASS line with the FAIL line, under a case name
 * from the request (a name the eval holds taking "-2"); a run of an agent
 * saves to the agent's own eval, made by slug when the organization has
 * none, and with other evals a picker offers them, the agent's own first,
 * and "A new eval…" by name; who may save is asked first and a refusal is
 * said as who may; the files and earlier turns that go with the test are
 * listed; after a save, the agent's editors run that one case at once and
 * read the verdict and each try's reason in place, anyone else reads who
 * can run it, and a run of the default assistant offers no run; the folder
 * download sends both sentences and lists what the case leaves out. A run
 * with no request offers no test case.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { create } from "@bufbuild/protobuf";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { EvalSchema, type Eval } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import {
  EvalCaseArchiveSchema,
  type AddEvalCaseFromRunRequest,
  type BuildEvalCaseFromRunRequest,
  type ListEvalsRequest,
} from "@stigmer/apis/ai/stigmer/agentic/eval/v1/io_pb";
import { EvalRunSchema, type EvalRun } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import { EvalRunPhase, EvalRunTryState } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import { FileSchema } from "@stigmer/apis/ai/stigmer/agentic/file/v1/api_pb";
import type { CheckMyPermissionInput } from "@stigmer/apis/ai/stigmer/iam/grant/v1/io_pb";
import { RunSchema, type Run } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import { RunPhase } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import { ScoreListSchema } from "@stigmer/apis/ai/stigmer/agentic/score/v1/io_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { StigmerError, type EvalRunInput, type Turn } from "@stigmer/client";
import { StigmerContext } from "@stigmer/react-core";
import { FetchCacheContext } from "@stigmer/react-core/internal";
import { MessageThread } from "../../run/MessageThread";
import { samples } from "@stigmer/react-core/test";

const download = vi.hoisted(() => ({
  downloadBinaryFile: vi.fn(),
  downloadTextFile: vi.fn(),
}));
vi.mock("../../internal/download.js", () => download);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const ARCHIVE = new Uint8Array([80, 75, 5, 6]);
const REQUEST = "Write the Q3 variance report";
const CASE = "write-the-q3-variance-report";
const PASS = "writes the variance report as a file, with every account over 10% flagged";

function thread(options: { message?: string; agentId?: string; fileIds?: string[] } = {}): {
  turns: readonly Turn[];
  runs: Run[];
} {
  const message = options.message ?? REQUEST;
  const runs = [
    create(RunSchema, {
      metadata: { id: "run_1", org: "org_acme" },
      spec: { message, target: { case: "sessionId", value: "ses_1" }, fileIds: options.fileIds ?? [] },
      status: { phase: RunPhase.RUN_COMPLETED, agentId: options.agentId ?? "agt_1" },
    }),
  ];
  return { turns: samples.fold(samples.turnEvents({ runId: "run_1", message, reply: "Which would you prefer?" })).turns, runs };
}

function anEval(id: string, slug: string): Eval {
  return create(EvalSchema, { metadata: { id, slug, org: "org_acme" } });
}

function finished(passed: boolean): EvalRun {
  const reasons = ["criteria: answered in chat and wrote no report file", "criteria: asked which option to use", ""];
  return create(EvalRunSchema, {
    metadata: { id: "evr_1", org: "org_acme" },
    status: {
      phase: EvalRunPhase.completed,
      triesTotal: 3,
      triesFinished: 3,
      evals: [
        {
          evalId: "evs_own",
          evalSlug: "variance-reporter-evals",
          cases: [
            {
              caseName: CASE,
              targets: [
                {
                  passed,
                  withPlugin: {
                    tries: [0, 1, 2].map((index) => ({
                      index,
                      runId: `run_try_${index}`,
                      state: EvalRunTryState.graded,
                      failure: passed ? "" : (reasons[index] ?? "") || "criteria: wrote no report file",
                    })),
                  },
                },
              ],
            },
          ],
        },
      ],
    },
  });
}

interface Options {
  readonly evals?: Eval[];
  /** Relations the viewer lacks, as "kind:relation". */
  readonly denied?: readonly string[];
  /** Case names the eval holds already. */
  readonly taken?: readonly string[];
  readonly refuseAdd?: Error;
  readonly result?: EvalRun;
}

function client(options: Options = {}) {
  const builds: BuildEvalCaseFromRunRequest[] = [];
  const adds: AddEvalCaseFromRunRequest[] = [];
  const starts: EvalRunInput[] = [];
  const mock = {
    score: {
      listBySession: vi.fn(async () => create(ScoreListSchema, { entries: [], nextPageToken: "" })),
      create: vi.fn(),
      get: vi.fn(),
      update: vi.fn(),
    },
    identityAccount: {
      whoAmI: vi.fn(async () => ({ metadata: { id: "ida_me" }, spec: { idpId: "" } })),
    },
    agent: {
      get: vi.fn(async (id: string) => create(AgentSchema, { metadata: { id, slug: "variance-reporter", org: "org_acme" } })),
    },
    file: {
      get: vi.fn(async (id: string) => create(FileSchema, { metadata: { id }, spec: { filename: id === "file_ledger" ? "ledger.csv" : "notes.txt" } })),
    },
    grant: {
      checkMyPermission: vi.fn(async (input: CheckMyPermissionInput) => ({
        isAuthorized: !(options.denied ?? []).includes(`${input.resource?.kind}:${input.relation}`),
      })),
    },
    eval: {
      list: vi.fn(async (_req: ListEvalsRequest) => ({ entries: options.evals ?? [], nextPageToken: "" })),
      buildCaseFromRun: vi.fn(async (req: BuildEvalCaseFromRunRequest) => {
        builds.push(req);
        return create(EvalCaseArchiveSchema, {
          caseName: CASE,
          artifact: ARCHIVE,
          digest: "d".repeat(64),
          notes: ["scan.pdf (12 MB) is too large to keep with the case, so the case runs without it"],
        });
      }),
      addCaseFromRun: vi.fn(async (req: AddEvalCaseFromRunRequest) => {
        adds.push(req);
        if (options.refuseAdd !== undefined) throw options.refuseAdd;
        if ((options.taken ?? []).includes(req.caseName)) {
          throw new StigmerError("already-exists", `eval already holds case ${req.caseName}`, 6);
        }
        const slug = req.eval?.slug !== "" ? (req.eval?.slug ?? "") : req.eval?.id === "evs_2" ? "finance-evals" : "variance-reporter-evals";
        return anEval(req.eval?.id !== "" ? (req.eval?.id ?? "") : "evs_own", slug);
      }),
    },
    evalrun: {
      create: vi.fn(async (input: EvalRunInput) => {
        starts.push(input);
        return create(EvalRunSchema, { metadata: { id: "evr_1", org: "org_acme" }, status: { phase: EvalRunPhase.pending } });
      }),
      get: vi.fn(async () => options.result ?? finished(false)),
    },
  };
  return { mock, builds, adds, starts };
}

function wrap(mock: unknown) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <FetchCacheContext.Provider value={null}>
        <StigmerContext.Provider value={mock as never}>{children}</StigmerContext.Provider>
      </FetchCacheContext.Provider>
    );
  };
}

async function openPanel(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole("button", { name: "Make a test case" }));
  return screen.getByRole("region", { name: "Make a test case" });
}

function writePass(panel: HTMLElement, text = PASS): void {
  fireEvent.change(within(panel).getByRole("textbox", { name: /What should a good answer do\?/ }), { target: { value: text } });
}

async function save(panel: HTMLElement): Promise<void> {
  const button = within(panel).getByRole("button", { name: "Save the test" });
  await waitFor(() => expect(button).toHaveProperty("disabled", false));
  fireEvent.click(button);
}

describe("Make a test case", () => {
  it("opens and closes the panel", async () => {
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(client().mock) });
    await openPanel();
    expect(screen.getByRole("button", { name: "Make a test case" }).getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Make a test case" }));
    expect(screen.queryByRole("region", { name: "Make a test case" })).toBeNull();
  });

  it("saves only with a sentence of what a good answer does, to the agent's own eval, made by slug when there is none", async () => {
    const { mock, adds } = client();
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(mock) });
    const panel = await openPanel();
    expect(await within(panel).findByText(/A new eval for this agent/)).toBeDefined();
    expect(within(panel).getByText("variance-reporter-evals")).toBeDefined();
    expect(within(panel).getByRole("button", { name: "Save the test" })).toHaveProperty("disabled", true);
    expect(within(panel).getByText("Write what a good answer does to save.")).toBeDefined();
    writePass(panel, `  ${PASS}\n`);
    fireEvent.change(within(panel).getByRole("textbox", { name: /What went wrong/ }), {
      target: { value: "it only asked which option I prefer" },
    });
    await save(panel);
    expect(await within(panel).findByText(/Saved:/)).toBeDefined();
    expect(adds.map((req) => [req.runId, req.eval?.kind, req.eval?.org, req.eval?.slug, req.eval?.id, req.caseName, req.passWhen, req.failWhen])).toEqual([
      ["run_1", ApiResourceKind.eval, "org_acme", "variance-reporter-evals", "", CASE, PASS, "it only asked which option I prefer"],
    ]);
    expect(within(panel).getByText(PASS)).toBeDefined();
  });

  it("offers the organization's other evals with the agent's own first, and a new eval by name", async () => {
    const { mock, adds } = client({ evals: [anEval("evs_own", "variance-reporter-evals"), anEval("evs_2", "finance-evals")] });
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(mock) });
    const panel = await openPanel();
    const picker = await within(panel).findByRole("combobox", { name: "Saved to" });
    expect(within(picker).getAllByRole("option").map((option) => option.textContent)).toEqual([
      "variance-reporter-evals (this agent's)",
      "finance-evals",
      "A new eval…",
    ]);
    fireEvent.change(picker, { target: { value: "evs_2" } });
    writePass(panel);
    await save(panel);
    await within(panel).findByText(/Saved:/);
    expect(adds.map((req) => [req.eval?.id, req.eval?.slug])).toEqual([["evs_2", ""]]);
    cleanup();

    const named = client({ evals: [anEval("evs_2", "finance-evals")] });
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(named.mock) });
    const again = await openPanel();
    fireEvent.change(await within(again).findByRole("combobox", { name: "Saved to" }), { target: { value: "__new__" } });
    fireEvent.change(within(again).getByRole("textbox", { name: /The new eval's name/ }), { target: { value: "q3-evals" } });
    writePass(again);
    await save(again);
    await within(again).findByText(/Saved:/);
    expect(named.adds.map((req) => [req.eval?.id, req.eval?.slug])).toEqual([["", "q3-evals"]]);
  });

  it("names the case after the request, stepping past a name the eval holds", async () => {
    const { mock, adds } = client({ taken: [CASE] });
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(mock) });
    const panel = await openPanel();
    writePass(panel);
    await save(panel);
    expect(await within(panel).findByText(`${CASE}-2`)).toBeDefined();
    expect(adds.map((req) => req.caseName)).toEqual([CASE, `${CASE}-2`]);
  });

  it("says who may save before the form is used, and a refusal in those words", async () => {
    const { mock } = client({ denied: ["organization:can_create_eval"] });
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(mock) });
    const panel = await openPanel();
    expect(await within(panel).findByText("Only people who may create agents in this organization can make an eval.")).toBeDefined();
    writePass(panel);
    expect(within(panel).getByRole("button", { name: "Save the test" })).toHaveProperty("disabled", true);
    cleanup();

    const refused = client({
      evals: [anEval("evs_own", "variance-reporter-evals")],
      refuseAdd: new StigmerError("permission-denied", "unauthorized", 7),
    });
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(refused.mock) });
    const again = await openPanel();
    writePass(again);
    await save(again);
    expect((await within(again).findByRole("alert")).textContent).toBe("Only editors of variance-reporter-evals can add to it.");
  });

  it("lists the files and earlier turns that go with the test", async () => {
    render(<MessageThread {...thread({ fileIds: ["file_ledger"] })} runScores />, { wrapper: wrap(client().mock) });
    const panel = await openPanel();
    const list = within(panel).getByRole("list", { name: "Goes with the test" });
    expect(await within(list).findByText("ledger.csv")).toBeDefined();
  });

  it("runs the saved case at once for an editor of the agent, and shows the verdict and each try's reason", async () => {
    const { mock, starts } = client();
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(mock) });
    const panel = await openPanel();
    writePass(panel);
    await save(panel);
    fireEvent.click(await within(panel).findByRole("button", { name: "Run it now" }));
    expect(await within(panel).findByText("Failed on 3 of 3 tries")).toBeDefined();
    expect(within(panel).getByText("criteria: answered in chat and wrote no report file")).toBeDefined();
    expect(starts.map((input) => [input.org, input.agentId, input.caseGlob, input.maxCostUsd, input.cases?.[0]?.eval?.id])).toEqual([
      ["org_acme", "agt_1", CASE, 2, "evs_own"],
    ]);
    expect(within(panel).getByRole("button", { name: "Run it again" })).toBeDefined();
  });

  it("shows a passing run as passed", async () => {
    const { mock } = client({ result: finished(true) });
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(mock) });
    const panel = await openPanel();
    writePass(panel);
    await save(panel);
    fireEvent.click(await within(panel).findByRole("button", { name: "Run it now" }));
    expect(await within(panel).findByText("Passed on 3 of 3 tries")).toBeDefined();
  });

  it("tells someone who may not edit the agent who can run it", async () => {
    const { mock } = client({ denied: ["agent:can_edit"] });
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(mock) });
    const panel = await openPanel();
    writePass(panel);
    await save(panel);
    expect(await within(panel).findByText("An editor of variance-reporter can run it from the agent's Evals tab.")).toBeDefined();
    expect(within(panel).queryByRole("button", { name: "Run it now" })).toBeNull();
  });

  it("saves a run of the default assistant to an eval picked, and offers no run", async () => {
    const { mock, adds } = client({ evals: [anEval("evs_2", "finance-evals")] });
    render(<MessageThread {...thread({ agentId: "" })} runScores />, { wrapper: wrap(mock) });
    const panel = await openPanel();
    expect(within(await within(panel).findByRole("combobox", { name: "Saved to" })).getAllByRole("option").map((o) => o.textContent)).toEqual([
      "finance-evals",
      "A new eval…",
    ]);
    writePass(panel);
    await save(panel);
    expect(await within(panel).findByText(/This conversation ran no agent/)).toBeDefined();
    expect(within(panel).queryByRole("button", { name: "Run it now" })).toBeNull();
    expect(adds.map((req) => req.eval?.id)).toEqual(["evs_2"]);
    expect(mock.agent.get).not.toHaveBeenCalled();
  });

  it("downloads the case as a folder with both sentences, and lists what it leaves out", async () => {
    const { mock, builds } = client();
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(mock) });
    const panel = await openPanel();
    writePass(panel);
    fireEvent.click(within(panel).getByRole("button", { name: "Download as a folder" }));
    expect((await within(panel).findByRole("status")).textContent).toBe(
      `Downloaded ${CASE}.zip. Unzip it into your evals/ folder, then push the folder.`,
    );
    expect(builds.map((req) => [req.runId, req.passWhen, req.failWhen])).toEqual([["run_1", PASS, ""]]);
    expect(download.downloadBinaryFile).toHaveBeenCalledWith(ARCHIVE, `${CASE}.zip`, "application/zip");
    expect(within(panel).getByRole("list", { name: "What the case leaves out" }).textContent).toContain("scan.pdf");
  });

  it("shows a list of evals that fails, never as no evals", async () => {
    const { mock } = client();
    mock.eval.list.mockImplementation(() => Promise.reject(new Error("[unavailable] the list is down")));
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(mock) });
    const panel = await openPanel();
    expect(await within(panel).findByText("The organization's evals could not be listed: [unavailable] the list is down")).toBeDefined();
  });

  it("offers no test case for a run with no request", async () => {
    render(<MessageThread {...thread({ message: "" })} runScores />, { wrapper: wrap(client().mock) });
    await screen.findByRole("button", { name: "Good answer" });
    expect(screen.queryByRole("button", { name: "Make a test case" })).toBeNull();
  });
});
