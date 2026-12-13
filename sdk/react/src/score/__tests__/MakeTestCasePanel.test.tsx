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
 * download sends both sentences and lists what the case leaves out. The
 * agent's own eval is found by its slug, past the listed pages too, and one
 * the viewer may not read is said as who may add to it; every page of the
 * evals is offered, the next read when asked for, a next page that fails
 * shown; Save waits for the answer to who may save, and a check that fails
 * says so; a run that can no longer be read says so. A run with no request
 * offers no test case.
 *
 * The answer remembers its test: a new test is named after the
 * conversation's title and said in words; a test the server lists for the
 * answer rests under it as a line (saved, running with one mark per try,
 * failed or passed with its first failing check's reason, not run with
 * why; See the run and Run it again), and "Open the test" reopens it on its
 * result, never a blank form; a run started from the line is followed at
 * once and invites no second run; a run not read yet shows a neutral line
 * and one that cannot be read says so; the title is read again while the
 * conversation holds only its placeholder, which never names a test; a
 * server that cannot list tests shows the answer as before.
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
  type SessionEvalCase,
  SessionEvalCaseSchema,
} from "@stigmer/apis/ai/stigmer/agentic/eval/v1/io_pb";
import { EvalRunSchema, type EvalRun } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import { EvalRunPhase, EvalRunTryState } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import { FileSchema } from "@stigmer/apis/ai/stigmer/agentic/file/v1/api_pb";
import type { CheckMyPermissionInput } from "@stigmer/apis/ai/stigmer/iam/grant/v1/io_pb";
import { RunSchema, type Run } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import { RunPhase } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import { ScoreSchema } from "@stigmer/apis/ai/stigmer/agentic/score/v1/api_pb";
import { ScoreListSchema, type ScoreList } from "@stigmer/apis/ai/stigmer/agentic/score/v1/io_pb";
import { ScoreSource, ScoreState } from "@stigmer/apis/ai/stigmer/agentic/score/v1/enum_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { PENDING_SUBJECT, StigmerError, type EvalRunInput, type Turn } from "@stigmer/client";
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
                    tries: [1, 2, 3].map((index) => ({
                      index,
                      runId: `run_try_${index}`,
                      state: EvalRunTryState.graded,
                      failure: passed ? "" : (reasons[index - 1] ?? "") || "criteria: wrote no report file",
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
  /** The first page of the organization's evals. */
  readonly evals?: Eval[];
  /** Evals the organization holds past the listed pages. */
  readonly unlisted?: Eval[];
  /** Slugs of evals the organization holds that the viewer may not read. */
  readonly unreadable?: readonly string[];
  /** Relations the viewer lacks, as "kind:relation". */
  readonly denied?: readonly string[];
  /** Case names the eval holds already. */
  readonly taken?: readonly string[];
  readonly refuseAdd?: Error;
  readonly refuseBuild?: Error;
  readonly refuseRun?: Error;
  readonly result?: EvalRun;
  /** The tests the server lists as made from the conversation's answers. */
  readonly tests?: SessionEvalCase[];
  /** The tests read fails with this (UNIMPLEMENTED on an older server). */
  readonly testsFail?: Error;
  /** The conversation's title. */
  readonly title?: string;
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
    session: { get: vi.fn(async () => ({ spec: { subject: options.title ?? "" } })) },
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
      listCasesBySession: vi.fn(async () => {
        if (options.testsFail !== undefined) throw options.testsFail;
        return { entries: options.tests ?? [] };
      }),
      list: vi.fn(async (_req: ListEvalsRequest) => ({ entries: options.evals ?? [], nextPageToken: "" })),
      getByReference: vi.fn(async (ref: { readonly org: string; readonly slug: string }) => {
        if ((options.unreadable ?? []).includes(ref.slug)) throw new StigmerError("permission-denied", "unauthorized", 7);
        const held = [...(options.evals ?? []), ...(options.unlisted ?? [])].find((entry) => entry.metadata?.slug === ref.slug);
        if (held === undefined) throw new StigmerError("not-found", `eval ${ref.slug} not found`, 5);
        return held;
      }),
      buildCaseFromRun: vi.fn(async (req: BuildEvalCaseFromRunRequest) => {
        builds.push(req);
        if (options.refuseBuild !== undefined) throw options.refuseBuild;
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
        if (options.refuseRun !== undefined) throw options.refuseRun;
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
    expect(await within(panel).findByText(/Saved to/)).toBeDefined();
    expect(adds.map((req) => [req.runId, req.eval?.kind, req.eval?.org, req.eval?.slug, req.eval?.id, req.caseName, req.passWhen, req.failWhen])).toEqual([
      ["run_1", ApiResourceKind.eval, "org_acme", "variance-reporter-evals", "", CASE, PASS, "it only asked which option I prefer"],
    ]);
    expect(within(panel).getByText(PASS)).toBeDefined();
    expect(within(panel).getByText("FAIL")).toBeDefined();
    expect(within(panel).getByText("it only asked which option I prefer")).toBeDefined();
  });

  it("shows no FAIL row for a test saved with What went wrong left empty, since the case may hold none", async () => {
    const { mock, adds } = client();
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(mock) });
    const panel = await openPanel();
    writePass(panel);
    await save(panel);
    await within(panel).findByText(/Saved to/);
    expect(adds.map((req) => [req.passWhen, req.failWhen])).toEqual([[PASS, ""]]);
    expect(within(panel).getByText("PASS")).toBeDefined();
    expect(within(panel).queryByText("FAIL")).toBeNull();
    expect(within(panel).queryByText(/as the case records it/)).toBeNull();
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
    await within(panel).findByText(/Saved to/);
    expect(adds.map((req) => [req.eval?.id, req.eval?.slug])).toEqual([["evs_2", ""]]);
    cleanup();

    const named = client({ evals: [anEval("evs_2", "finance-evals")] });
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(named.mock) });
    const again = await openPanel();
    fireEvent.change(await within(again).findByRole("combobox", { name: "Saved to" }), { target: { value: "__new__" } });
    fireEvent.change(within(again).getByRole("textbox", { name: /The new eval's name/ }), { target: { value: "q3-evals" } });
    writePass(again);
    await save(again);
    await within(again).findByText(/Saved to/);
    expect(named.adds.map((req) => [req.eval?.id, req.eval?.slug])).toEqual([["", "q3-evals"]]);
  });

  it("names the case after the request, stepping past a name the eval holds", async () => {
    const { mock, adds } = client({ taken: [CASE] });
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(mock) });
    const panel = await openPanel();
    writePass(panel);
    await save(panel);
    expect(await within(panel).findByText(new RegExp(` as ${CASE}-2$`))).toBeDefined();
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
    expect(within(panel).getByText("answered in chat and wrote no report file")).toBeDefined();
    expect(starts.map((input) => [input.org, input.agentId, input.caseGlob, input.maxCostUsd, input.cases?.[0]?.eval?.id])).toEqual([
      ["org_acme", "agt_1", CASE, 2, "evs_own"],
    ]);
    expect(within(panel).getByRole("button", { name: "Run it again" })).toBeDefined();
  });

  it("starts the case again when asked, once the run has ended", async () => {
    const { mock, starts } = client();
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(mock) });
    const panel = await openPanel();
    writePass(panel);
    await save(panel);
    fireEvent.click(await within(panel).findByRole("button", { name: "Run it now" }));
    fireEvent.click(await within(panel).findByRole("button", { name: "Run it again" }));
    await waitFor(() => expect(starts).toHaveLength(2));
    expect(starts.map((input) => input.caseGlob)).toEqual([CASE, CASE]);
  });

  it("says a run the server refuses in who may run it, and any other in its own words", async () => {
    const denied = client({ refuseRun: new StigmerError("permission-denied", "unauthorized", 7) });
    const { unmount } = render(<MessageThread {...thread()} runScores />, { wrapper: wrap(denied.mock) });
    let panel = await openPanel();
    writePass(panel);
    await save(panel);
    fireEvent.click(await within(panel).findByRole("button", { name: "Run it now" }));
    expect(await within(panel).findByText("Only editors of variance-reporter can run its tests.")).toBeDefined();
    unmount();

    const broken = client({ refuseRun: new StigmerError("unavailable", "the server is restarting", 14) });
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(broken.mock) });
    panel = await openPanel();
    writePass(panel);
    await save(panel);
    fireEvent.click(await within(panel).findByRole("button", { name: "Run it now" }));
    expect(await within(panel).findByText("The test could not be started: the server is restarting")).toBeDefined();
  });

  it("numbers the tries as the server does, from 1", async () => {
    const { mock } = client();
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(mock) });
    const panel = await openPanel();
    writePass(panel);
    await save(panel);
    fireEvent.click(await within(panel).findByRole("button", { name: "Run it now" }));
    const tries = await within(panel).findByRole("list", { name: "Tries" });
    expect(within(tries).getAllByText(/^Try \d$/).map((label) => label.textContent)).toEqual(["Try 1", "Try 2", "Try 3"]);
  });

  it("fills What went wrong from a note read after the panel opened, until the person types in it", async () => {
    const { mock } = client();
    let answer: (scores: ScoreList) => void = () => {};
    mock.score.listBySession = vi.fn(() => new Promise<ScoreList>((resolve) => (answer = resolve)));
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(mock) });
    const panel = await openPanel();
    const field = within(panel).getByRole("textbox", { name: /What went wrong/ });
    expect(field).toHaveProperty("value", "");
    const rating = create(ScoreSchema, {
      metadata: { id: "scr_mine" },
      spec: { runId: "run_1", sessionId: "ses_1", metric: "feedback", source: ScoreSource.human, value: { case: "passed", value: false }, comment: "it wrote no report file" },
      status: { state: ScoreState.graded, audit: { specAudit: { createdBy: { id: "ida_me" } } } },
    });
    answer(create(ScoreListSchema, { entries: [rating], nextPageToken: "" }));
    await waitFor(() => expect(field).toHaveProperty("value", "it wrote no report file"));
    fireEvent.change(field, { target: { value: "" } });
    expect(field).toHaveProperty("value", "");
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
    // Save's own status region stands empty beside the download's note.
    const note = await within(panel).findByText(/^Downloaded /);
    expect(note.getAttribute("role")).toBe("status");
    expect(note.textContent).toBe(
      `Downloaded ${CASE}.zip. Unzip it into your evals/ folder, then push the folder.`,
    );
    expect(builds.map((req) => [req.runId, req.passWhen, req.failWhen])).toEqual([["run_1", PASS, ""]]);
    expect(download.downloadBinaryFile).toHaveBeenCalledWith(ARCHIVE, `${CASE}.zip`, "application/zip");
    expect(within(panel).getByRole("list", { name: "What the case leaves out" }).textContent).toContain("scan.pdf");
  });

  it("says a download that fails, and downloads nothing", async () => {
    const { mock } = client({ refuseBuild: new StigmerError("unavailable", "the server is restarting", 14) });
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(mock) });
    const panel = await openPanel();
    writePass(panel);
    fireEvent.click(within(panel).getByRole("button", { name: "Download as a folder" }));
    expect(await within(panel).findByText("The case could not be downloaded: the server is restarting")).toBeDefined();
    expect(download.downloadBinaryFile).not.toHaveBeenCalled();
  });

  it("saves nothing when the form is sent before it may be, by Enter in a field", async () => {
    const { mock, adds } = client();
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(mock) });
    const panel = await openPanel();
    const field = within(panel).getByRole("textbox", { name: /What should a good answer do\?/ });
    const form = field.closest("form");
    expect(form).not.toBeNull();
    if (form !== null) fireEvent.submit(form);
    await within(panel).findByText("Write what a good answer does to save.");
    expect(adds).toEqual([]);
    expect(mock.eval.addCaseFromRun).not.toHaveBeenCalled();
  });

  it("shows a list of evals that fails, never as no evals", async () => {
    const { mock } = client();
    mock.eval.list.mockImplementation(() => Promise.reject(new Error("[unavailable] the list is down")));
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(mock) });
    const panel = await openPanel();
    expect(await within(panel).findByText("The organization's evals could not be listed: [unavailable] the list is down")).toBeDefined();
  });

  it("finds the agent's own eval by its slug past the listed pages, and asks to edit it, not to make one", async () => {
    const { mock, adds } = client({
      evals: [anEval("evs_2", "finance-evals")],
      unlisted: [anEval("evs_own", "variance-reporter-evals")],
      denied: ["organization:can_create_eval"],
    });
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(mock) });
    const panel = await openPanel();
    const picker = await within(panel).findByRole("combobox", { name: "Saved to" });
    expect(within(picker).getAllByRole("option")[0]?.textContent).toBe("variance-reporter-evals (this agent's)");
    expect(within(panel).queryByText(/Only people who may create agents/)).toBeNull();
    writePass(panel);
    await save(panel);
    await within(panel).findByText(/Saved to/);
    expect(adds.map((req) => [req.eval?.id, req.eval?.slug])).toEqual([["evs_own", ""]]);
  });

  it("says an own eval the viewer may not read is for its editors, and does not save", async () => {
    const { mock, adds } = client({ unreadable: ["variance-reporter-evals"] });
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(mock) });
    const panel = await openPanel();
    expect(await within(panel).findByText("Only editors of variance-reporter-evals can add to it.")).toBeDefined();
    writePass(panel);
    expect(within(panel).getByRole("button", { name: "Save the test" })).toHaveProperty("disabled", true);
    expect(adds).toEqual([]);
  });

  it("shows an own eval that could not be read", async () => {
    const { mock } = client();
    mock.eval.getByReference.mockImplementation(() => Promise.reject(new Error("[unavailable] evals are down")));
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(mock) });
    const panel = await openPanel();
    expect(await within(panel).findByText("This agent's eval could not be read: [unavailable] evals are down")).toBeDefined();
  });

  it("offers every page of the organization's evals, the next read when asked for, an empty first page too", async () => {
    const { mock, adds } = client();
    mock.eval.list.mockImplementation(async (req: ListEvalsRequest) =>
      req.pageToken === ""
        ? { entries: [], nextPageToken: "page_2" }
        : { entries: [anEval("evs_2", "finance-evals")], nextPageToken: "" },
    );
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(mock) });
    const panel = await openPanel();
    fireEvent.click(await within(panel).findByRole("button", { name: "Load more evals" }));
    const picker = within(panel).getByRole("combobox", { name: "Saved to" });
    await waitFor(() =>
      expect(within(picker).getAllByRole("option").map((option) => option.textContent)).toEqual([
        "variance-reporter-evals (this agent's, new)",
        "finance-evals",
        "A new eval…",
      ]),
    );
    expect(within(panel).queryByRole("button", { name: "Load more evals" })).toBeNull();
    fireEvent.change(picker, { target: { value: "evs_2" } });
    writePass(panel);
    await save(panel);
    await within(panel).findByText(/Saved to/);
    expect(adds.map((req) => req.eval?.id)).toEqual(["evs_2"]);
  });

  it("shows a next page that fails", async () => {
    const { mock } = client();
    mock.eval.list.mockImplementation(async (req: ListEvalsRequest) => {
      if (req.pageToken !== "") throw new Error("[unavailable] page two is down");
      return { entries: [anEval("evs_2", "finance-evals")], nextPageToken: "page_2" };
    });
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(mock) });
    const panel = await openPanel();
    fireEvent.click(await within(panel).findByRole("button", { name: "Load more evals" }));
    expect(await within(panel).findByText("More evals could not be listed: [unavailable] page two is down")).toBeDefined();
  });

  it("holds Save until who may save is answered, and says a check that fails", async () => {
    const { mock } = client();
    let answer: (value: { isAuthorized: boolean }) => void = () => undefined;
    mock.grant.checkMyPermission.mockImplementation(
      (input: CheckMyPermissionInput) =>
        input.relation === "can_create_eval"
          ? new Promise((resolve) => {
              answer = resolve;
            })
          : Promise.resolve({ isAuthorized: true }),
    );
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(mock) });
    const panel = await openPanel();
    await within(panel).findByText(/A new eval for this agent/);
    writePass(panel);
    expect(within(panel).getByRole("button", { name: "Save the test" })).toHaveProperty("disabled", true);
    answer({ isAuthorized: true });
    await waitFor(() => expect(within(panel).getByRole("button", { name: "Save the test" })).toHaveProperty("disabled", false));
    cleanup();

    const failing = client();
    failing.mock.grant.checkMyPermission.mockImplementation((input: CheckMyPermissionInput) =>
      input.relation === "can_create_eval" ? Promise.reject(new Error("[unavailable] the check is down")) : Promise.resolve({ isAuthorized: true }),
    );
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(failing.mock) });
    const again = await openPanel();
    expect(await within(again).findByText(/Who may save here could not be checked: \[unavailable\] the check is down/)).toBeDefined();
    expect(within(again).queryByText(/Only people who may create agents/)).toBeNull();
    writePass(again);
    expect(within(again).getByRole("button", { name: "Save the test" })).toHaveProperty("disabled", true);
    expect(within(again).getByRole("button", { name: "Try again" })).toBeDefined();
  });

  it("says a run that can no longer be read, in place of its progress", async () => {
    const { mock } = client();
    mock.evalrun.get.mockImplementation(() => Promise.reject(new StigmerError("not-found", "eval run evr_1 not found", 5)));
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(mock) });
    const panel = await openPanel();
    writePass(panel);
    await save(panel);
    fireEvent.click(await within(panel).findByRole("button", { name: "Run it now" }));
    expect(await within(panel).findByText(/The test's run could not be read: .*eval run evr_1 not found/)).toBeDefined();
    expect(within(panel).queryByText(/starting the first try/)).toBeNull();
  });

  it("offers no test case for a run with no request", async () => {
    render(<MessageThread {...thread({ message: "" })} runScores />, { wrapper: wrap(client().mock) });
    await screen.findByRole("button", { name: "Good answer" });
    expect(screen.queryByRole("button", { name: "Make a test case" })).toBeNull();
  });
});

function aTest(latestEvalRunId: string): SessionEvalCase {
  return create(SessionEvalCaseSchema, { evalId: "evs_own", evalSlug: "variance-reporter-evals", caseName: CASE, runId: "run_1", latestEvalRunId });
}

function running(done: number): EvalRun {
  const run = finished(false);
  run.status!.phase = EvalRunPhase.running;
  run.status!.costUsd = 0.02;
  const tries = run.status!.evals[0]!.cases[0]!.targets[0]!.withPlugin!.tries;
  tries.forEach((entry, at) => {
    entry.state = at < done ? EvalRunTryState.graded : at === done ? EvalRunTryState.running : EvalRunTryState.unspecified;
    if (at >= done) entry.failure = "";
  });
  return run;
}

describe("the answer remembers its test", () => {
  it("names a new test after the conversation's title, and says so in words", async () => {
    const { mock, adds } = client({ title: "Overall Budget Status Check" });
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(mock) });
    const panel = await openPanel();
    await within(panel).findByText(/A new eval for this agent/);
    await waitFor(() => expect(mock.session.get).toHaveBeenCalled());
    writePass(panel);
    await save(panel);
    const heading = await within(panel).findByRole("heading", { name: "Saved to variance-reporter-evals as Overall Budget Status Check" });
    expect(heading).toBeDefined();
    expect(adds.map((req) => req.caseName)).toEqual(["overall-budget-status-check"]);
    // The saved test is read again, so the answer remembers it.
    await waitFor(() => expect(mock.eval.listCasesBySession.mock.calls.length).toBeGreaterThan(1));
  });

  it("reads the title again while the conversation still holds the placeholder, and names the test after the title written meanwhile", async () => {
    const { mock, adds } = client();
    mock.session.get
      .mockImplementationOnce(async () => ({ spec: { subject: PENDING_SUBJECT } }))
      .mockImplementation(async () => ({ spec: { subject: "Overall Budget Status Check" } }));
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(mock) });
    await waitFor(() => expect(mock.session.get).toHaveBeenCalledTimes(1));
    const panel = await openPanel();
    await within(panel).findByText(/A new eval for this agent/);
    await waitFor(() => expect(mock.session.get.mock.calls.length).toBeGreaterThan(1));
    writePass(panel);
    await save(panel);
    expect(await within(panel).findByRole("heading", { name: "Saved to variance-reporter-evals as Overall Budget Status Check" })).toBeDefined();
    expect(adds.map((req) => req.caseName)).toEqual(["overall-budget-status-check"]);
  });

  it("names the test from the request while the conversation has only the placeholder, never auto-created-session", async () => {
    const { mock, adds } = client({ title: PENDING_SUBJECT });
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(mock) });
    const panel = await openPanel();
    await within(panel).findByText(/A new eval for this agent/);
    writePass(panel);
    await save(panel);
    expect(await within(panel).findByRole("heading", { name: `Saved to variance-reporter-evals as ${CASE}` })).toBeDefined();
    expect(adds.map((req) => req.caseName)).toEqual([CASE]);
  });

  it("reads a failed test under the answer after a reload, with See the run and Run it again, and Open the test reopens it", async () => {
    const onOpenEvalRun = vi.fn();
    const onNavigateToRun = vi.fn();
    const { mock, starts } = client({ tests: [aTest("evr_1")], title: "Overall Budget Status Check" });
    render(<MessageThread {...thread()} runScores onOpenEvalRun={onOpenEvalRun} onNavigateToRun={onNavigateToRun} />, { wrapper: wrap(mock) });
    const line = await screen.findByRole("group", { name: "The test made from this answer" });
    await within(line).findByText("Test failed on 3 of 3 tries");
    // The case was named from the request, so its name stands beside the title.
    expect(within(line).getByText(`· Overall Budget Status Check (${CASE}), in variance-reporter-evals`)).toBeDefined();
    // The failing check's own name leads its reason; nothing credits the judge.
    expect(within(line).getByText("answered in chat and wrote no report file")).toBeDefined();
    expect(within(line).queryByText(/The judge/)).toBeNull();
    fireEvent.click(within(line).getByRole("button", { name: "See the run" }));
    expect(onOpenEvalRun).toHaveBeenCalledWith("agt_1", "evr_1");
    fireEvent.click(await within(line).findByRole("button", { name: "Run it again" }));
    await waitFor(() => expect(starts.map((input) => input.caseGlob)).toEqual([CASE]));

    fireEvent.click(screen.getByRole("button", { name: "Open the test" }));
    const panel = screen.getByRole("region", { name: "The test" });
    expect(within(panel).queryByRole("textbox")).toBeNull();
    expect(within(panel).queryByText("PASS")).toBeNull();
    expect(await within(panel).findByText("Failed on 3 of 3 tries")).toBeDefined();
    fireEvent.click(within(panel).getByRole("button", { name: "Try 1" }));
    expect(onNavigateToRun).toHaveBeenCalledWith("run_try_1");
    onOpenEvalRun.mockClear();
    fireEvent.click(within(panel).getByRole("button", { name: "See the run" }));
    expect(onOpenEvalRun).toHaveBeenCalledWith("agt_1", "evr_1");
    expect(screen.queryByRole("group", { name: "The test made from this answer" })).toBeNull();
  });

  it("reads a test still running after a reload, one mark per try and the cost so far", async () => {
    const { mock } = client({ tests: [aTest("evr_1")], result: running(2) });
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(mock) });
    const line = await screen.findByRole("group", { name: "The test made from this answer" });
    expect(await within(line).findByText("Test running: 2 of 3 tries done")).toBeDefined();
    expect(within(line).getByRole("img", { name: "Try 1 done, try 2 done, try 3 running" })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Open the test" }));
    const panel = screen.getByRole("region", { name: "The test" });
    expect(await within(panel).findByText("Running: 2 of 3 tries done")).toBeDefined();
    expect(within(panel).getByText("$0.02 so far")).toBeDefined();
    expect(within(panel).getByText("You can leave or reload this page. The result stays under this answer.")).toBeDefined();
  });

  it("offers Run it now on a test saved and never run, and keeps the words without the host's routes", async () => {
    const { mock } = client({ tests: [aTest("")] });
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(mock) });
    const line = await screen.findByRole("group", { name: "The test made from this answer" });
    expect(await within(line).findByText("Test saved")).toBeDefined();
    expect(await within(line).findByRole("button", { name: "Run it now" })).toBeDefined();
    expect(within(line).queryByRole("button", { name: "See the run" })).toBeNull();
  });

  it("shows an answer as before on a server that cannot list tests", async () => {
    const unimplemented = Object.assign(new Error("[unimplemented] listCasesBySession"), { connectCode: 12 });
    const { mock } = client({ testsFail: unimplemented });
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(mock) });
    expect(await screen.findByRole("button", { name: "Make a test case" })).toBeDefined();
    await waitFor(() => expect(mock.eval.listCasesBySession).toHaveBeenCalled());
    expect(screen.queryByRole("group", { name: "The test made from this answer" })).toBeNull();
  });

  it("reads a passed test under the answer, with no reason", async () => {
    const { mock } = client({ tests: [aTest("evr_1")], result: finished(true) });
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(mock) });
    const line = await screen.findByRole("group", { name: "The test made from this answer" });
    expect(await within(line).findByText("Test passed on 3 of 3 tries")).toBeDefined();
    expect(within(line).queryByText(/criteria/)).toBeNull();
  });

  it("says a test that did not run, with why, and offers Run it again", async () => {
    const notRun = create(EvalRunSchema, {
      metadata: { id: "evr_1", org: "org_acme" },
      status: { phase: EvalRunPhase.failed, error: "the organization's model key was refused" },
    });
    const { mock, starts } = client({ tests: [aTest("evr_1")], result: notRun });
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(mock) });
    const line = await screen.findByRole("group", { name: "The test made from this answer" });
    expect(await within(line).findByText("Test did not run")).toBeDefined();
    expect(within(line).getByText("the organization's model key was refused")).toBeDefined();
    fireEvent.click(await within(line).findByRole("button", { name: "Run it again" }));
    await waitFor(() => expect(starts.map((input) => input.caseGlob)).toEqual([CASE]));
  });

  it("runs a saved test from its line, follows the new run at once, and offers no second run while it runs", async () => {
    const { mock, starts } = client({ tests: [aTest("")], result: running(1) });
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(mock) });
    const line = await screen.findByRole("group", { name: "The test made from this answer" });
    fireEvent.click(await within(line).findByRole("button", { name: "Run it now" }));
    await waitFor(() => expect(starts).toHaveLength(1));
    expect(starts[0]?.caseGlob).toBe(CASE);
    // The tests read still lists the test unrun; the line follows the run it started.
    expect(await within(line).findByText("Test running: 1 of 3 tries done")).toBeDefined();
    expect(within(line).queryByRole("button", { name: /Run it/ })).toBeNull();
  });

  it("says a test's run that cannot be read, never running, and shows a neutral line while it is read", async () => {
    const refused = client({ tests: [aTest("evr_1")] });
    refused.mock.evalrun.get.mockImplementation(() => Promise.reject(new StigmerError("not-found", "eval run evr_1 not found", 5)));
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(refused.mock) });
    const line = await screen.findByRole("group", { name: "The test made from this answer" });
    expect(await within(line).findByText("The test's run could not be read")).toBeDefined();
    expect(within(line).getByText(/eval run evr_1 not found/)).toBeDefined();
    expect(within(line).queryByText(/Test running/)).toBeNull();
    cleanup();

    const pending = client({ tests: [aTest("evr_1")] });
    pending.mock.evalrun.get.mockImplementation(() => new Promise<EvalRun>(() => undefined));
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(pending.mock) });
    const reading = await screen.findByRole("group", { name: "The test made from this answer" });
    expect(within(reading).getByText("Test")).toBeDefined();
    expect(within(reading).queryByText(/Test running/)).toBeNull();
    expect(within(reading).queryByRole("button", { name: /Run it/ })).toBeNull();
  });
});
