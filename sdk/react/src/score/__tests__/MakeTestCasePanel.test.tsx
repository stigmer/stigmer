/**
 * Pins "Make a test case" on a completed run in a thread: the button opens
 * and closes the panel; Save waits for the sentence of what a good answer
 * does and sends it as the PASS line with the FAIL line, under a case name
 * from the request (a name the agent's cases hold taking "-2"), naming no
 * eval: the case joins the cases of the agent the run ran; who may save
 * (an editor of the agent) is asked first and a refusal is said as who
 * may; the files and earlier turns that go with the test are listed; after
 * a save, the agent's editors run that one case at once from the agent's
 * own cases and read the verdict and each try's reason in place, and
 * anyone else reopening it reads who can run it; a conversation that ran
 * no agent, or ran in another organization than its agent's, offers the
 * download alone and says why; the folder download sends both sentences
 * and lists what the case leaves out. Save waits for the answer to who may
 * save, and a check that fails says so; a run that can no longer be read
 * says so. A run with no request offers no test case.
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
 *
 * Every save writes the version's message ("Added <Title>, from the
 * conversation <title>"). In Quality's pop-up (`variant="dialog"`) the
 * panel asks what was asked, where What went wrong came from (your note,
 * the AI judge, or someone else's thumbs down whose note stays theirs),
 * where the case is saved and what goes with it, with Download as a
 * folder, Cancel and Save the case; a save hands the case's name to the
 * host. `wentWrongHintOf` and `goesWithWordsOf` on every branch.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { create } from "@bufbuild/protobuf";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { EvalSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import {
  EvalCaseArchiveSchema,
  type AddEvalCaseFromRunRequest,
  type BuildEvalCaseFromRunRequest,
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
import { PENDING_SUBJECT, StigmerError, type EvalRunInput, type Turn } from "@stigmer/client";
import { StigmerContext } from "@stigmer/react-core";
import { FetchCacheContext } from "@stigmer/react-core/internal";
import { MessageThread } from "../../run/MessageThread";
import { MakeTestCasePanel, goesWithWordsOf, wentWrongHintOf } from "../MakeTestCasePanel";
import type { WentWrong } from "../test-case-view";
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
                      score: passed ? 1 : 0,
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
  /** The organization the run's agent belongs to; the run's own when omitted. */
  readonly agentOrg?: string;
  /** Relations the viewer lacks, as "kind:relation". */
  readonly denied?: readonly string[];
  /** Case names the agent's cases hold already. */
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
      get: vi.fn(async (id: string) =>
        create(AgentSchema, { metadata: { id, slug: "variance-reporter", org: options.agentOrg ?? "org_acme" } }),
      ),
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
          throw new StigmerError("already-exists", `the agent's evals already hold case ${req.caseName}`, 6);
        }
        return create(EvalSchema, { metadata: { id: "evs_own", org: "org_acme" }, spec: { agentId: "agt_1" } });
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

  it("saves only with a sentence of what a good answer does, to the agent's cases, naming no eval", async () => {
    const { mock, adds } = client();
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(mock) });
    const panel = await openPanel();
    expect(await within(panel).findByText(/^This agent's cases\. Later tests from variance-reporter's conversations join them\.$/)).toBeDefined();
    expect(within(panel).getByText("Everyone in this organization who can view variance-reporter will see this conversation.")).toBeDefined();
    expect(within(panel).getByRole("button", { name: "Save the test" })).toHaveProperty("disabled", true);
    expect(within(panel).getByText("Write what a good answer does to save.")).toBeDefined();
    writePass(panel, `  ${PASS}\n`);
    fireEvent.change(within(panel).getByRole("textbox", { name: /What went wrong/ }), {
      target: { value: "it only asked which option I prefer" },
    });
    await save(panel);
    expect(await within(panel).findByRole("heading", { name: `Saved to this agent's cases as ${CASE}` })).toBeDefined();
    expect(adds.map((req) => [req.runId, req.caseName, req.passWhen, req.failWhen, req.message])).toEqual([
      ["run_1", CASE, PASS, "it only asked which option I prefer", "Added Write the q3 variance report, from a conversation"],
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

  it("names the case after the request, stepping past a name the agent's cases hold", async () => {
    const { mock, adds } = client({ taken: [CASE] });
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(mock) });
    const panel = await openPanel();
    writePass(panel);
    await save(panel);
    expect(await within(panel).findByText(new RegExp(` as ${CASE}-2$`))).toBeDefined();
    expect(adds.map((req) => req.caseName)).toEqual([CASE, `${CASE}-2`]);
  });

  it("says who may save before the form is used, as editors of the agent, and a refusal in those words", async () => {
    const { mock } = client({ denied: ["agent:can_edit"] });
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(mock) });
    const panel = await openPanel();
    expect(await within(panel).findByText("Only editors of variance-reporter can add tests to it.")).toBeDefined();
    writePass(panel);
    expect(within(panel).getByRole("button", { name: "Save the test" })).toHaveProperty("disabled", true);
    expect(mock.grant.checkMyPermission).toHaveBeenCalledWith(
      expect.objectContaining({ relation: "can_edit", resource: expect.objectContaining({ kind: "agent", id: "agt_1" }) }),
    );
    expect(mock.grant.checkMyPermission).not.toHaveBeenCalledWith(expect.objectContaining({ relation: "can_create_eval" }));
    cleanup();

    const refused = client({ refuseAdd: new StigmerError("permission-denied", "unauthorized", 7) });
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(refused.mock) });
    const again = await openPanel();
    writePass(again);
    await save(again);
    expect((await within(again).findByRole("alert")).textContent).toBe("Only editors of variance-reporter can add tests to it.");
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
    expect(starts.map((input) => [input.org, input.agentId, input.caseGlob, input.maxCostUsd, input.cases])).toEqual([
      ["org_acme", "agt_1", CASE, 2, [{ agentEvals: {} }]],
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

  it("tells someone who may not edit the agent, reopening its test, who can run it", async () => {
    const { mock } = client({ denied: ["agent:can_edit"], tests: [aTest("")] });
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(mock) });
    fireEvent.click(await screen.findByRole("button", { name: "Open the test" }));
    const panel = screen.getByRole("region", { name: "The test" });
    expect(await within(panel).findByText("An editor of variance-reporter can run it from the agent's Quality tab, under Cases.")).toBeDefined();
    expect(within(panel).queryByRole("button", { name: "Run it now" })).toBeNull();
  });

  it("offers a conversation that ran no agent the download alone, and says why", async () => {
    const { mock, adds, builds } = client();
    render(<MessageThread {...thread({ agentId: "" })} runScores />, { wrapper: wrap(mock) });
    const panel = await openPanel();
    expect(within(panel).getByText(/^This conversation ran no agent, so the test has no agent's cases to join\./)).toBeDefined();
    expect(within(panel).queryByRole("button", { name: "Save the test" })).toBeNull();
    writePass(panel);
    fireEvent.click(within(panel).getByRole("button", { name: "Download as a folder" }));
    await within(panel).findByText(/^Downloaded /);
    expect(builds.map((req) => [req.runId, req.passWhen])).toEqual([["run_1", PASS]]);
    expect(adds).toEqual([]);
    expect(mock.agent.get).not.toHaveBeenCalled();
    expect(mock.grant.checkMyPermission).not.toHaveBeenCalledWith(expect.objectContaining({ relation: "can_edit" }));
  });

  it("offers a conversation in another organization than its agent's the download alone, never the agent's cases", async () => {
    const { mock, adds } = client({ agentOrg: "org_parent" });
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(mock) });
    const panel = await openPanel();
    expect(
      await within(panel).findByText(/^This conversation ran in another organization than the agent's, so the test cannot join the agent's cases\./),
    ).toBeDefined();
    expect(within(panel).queryByRole("button", { name: "Save the test" })).toBeNull();
    expect(within(panel).queryByText(/This agent's cases\./)).toBeNull();
    expect(within(panel).getByRole("button", { name: "Download as a folder" })).toBeDefined();
    expect(adds).toEqual([]);
    expect(mock.grant.checkMyPermission).not.toHaveBeenCalledWith(
      expect.objectContaining({ relation: "can_edit", resource: expect.objectContaining({ kind: "agent" }) }),
    );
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

  it("holds Save until who may save is answered, and says a check that fails", async () => {
    const { mock } = client();
    let answer: (value: { isAuthorized: boolean }) => void = () => undefined;
    mock.grant.checkMyPermission.mockImplementation(
      (input: CheckMyPermissionInput) =>
        input.relation === "can_edit"
          ? new Promise((resolve) => {
              answer = resolve;
            })
          : Promise.resolve({ isAuthorized: true }),
    );
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(mock) });
    const panel = await openPanel();
    await within(panel).findByText(/^This agent's cases\./);
    writePass(panel);
    expect(within(panel).getByRole("button", { name: "Save the test" })).toHaveProperty("disabled", true);
    answer({ isAuthorized: true });
    await waitFor(() => expect(within(panel).getByRole("button", { name: "Save the test" })).toHaveProperty("disabled", false));
    cleanup();

    const failing = client();
    failing.mock.grant.checkMyPermission.mockImplementation((input: CheckMyPermissionInput) =>
      input.relation === "can_edit" ? Promise.reject(new Error("[unavailable] the check is down")) : Promise.resolve({ isAuthorized: true }),
    );
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(failing.mock) });
    const again = await openPanel();
    expect(await within(again).findByText(/Who may save here could not be checked: \[unavailable\] the check is down/)).toBeDefined();
    expect(within(again).queryByText(/Only editors of/)).toBeNull();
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
  return create(SessionEvalCaseSchema, { evalId: "evs_own", caseName: CASE, runId: "run_1", latestEvalRunId });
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
    await within(panel).findByText(/^This agent's cases\./);
    await waitFor(() => expect(mock.session.get).toHaveBeenCalled());
    writePass(panel);
    await save(panel);
    const heading = await within(panel).findByRole("heading", { name: "Saved to this agent's cases as Overall Budget Status Check" });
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
    await within(panel).findByText(/^This agent's cases\./);
    await waitFor(() => expect(mock.session.get.mock.calls.length).toBeGreaterThan(1));
    writePass(panel);
    await save(panel);
    expect(await within(panel).findByRole("heading", { name: "Saved to this agent's cases as Overall Budget Status Check" })).toBeDefined();
    expect(adds.map((req) => req.caseName)).toEqual(["overall-budget-status-check"]);
  });

  it("names the test from the request while the conversation has only the placeholder, never auto-created-session", async () => {
    const { mock, adds } = client({ title: PENDING_SUBJECT });
    render(<MessageThread {...thread()} runScores />, { wrapper: wrap(mock) });
    const panel = await openPanel();
    await within(panel).findByText(/^This agent's cases\./);
    writePass(panel);
    await save(panel);
    expect(await within(panel).findByRole("heading", { name: `Saved to this agent's cases as ${CASE}` })).toBeDefined();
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
    expect(within(line).getByText(`· Overall Budget Status Check (${CASE})`)).toBeDefined();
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

describe("Make a case, in Quality's pop-up", () => {
  function renderDialog(mock: unknown, more: { readonly othersThumbsDown?: boolean; readonly wentWrong?: WentWrong } = {}) {
    const onMade = vi.fn();
    const onCancel = vi.fn();
    render(
      <MakeTestCasePanel
        runId="run_1"
        org="org_acme"
        request={REQUEST}
        agentId="agt_1"
        fileIds={["file_ledger"]}
        earlierTurns={2}
        wentWrong={more.wentWrong ?? null}
        title="June close, first pass"
        variant="dialog"
        onMade={onMade}
        onCancel={onCancel}
        {...(more.othersThumbsDown !== undefined ? { othersThumbsDown: more.othersThumbsDown } : {})}
      />,
      { wrapper: wrap(mock) },
    );
    return { panel: screen.getByRole("region", { name: "Make a case" }), onMade, onCancel };
  }

  it("asks what a good answer does under what was asked, says where it is saved, and hands the saved case to the host", async () => {
    const { mock, adds } = client();
    const { panel, onMade, onCancel } = renderDialog(mock);
    expect(within(panel).getByText("It was asked")).toBeDefined();
    expect(within(panel).getByText(REQUEST)).toBeDefined();
    expect(within(panel).getByText("This is the case\u2019s pass line. One sentence is enough.")).toBeDefined();
    expect(within(panel).getByText("Say what went wrong in your own words. The case fails an answer that does this again.")).toBeDefined();
    expect(within(panel).getByText("Saved with this agent, in its evals")).toBeDefined();
    expect(within(panel).getByText(/^the question, its file and the turns before it\./)).toBeDefined();
    expect(within(panel).getByRole("button", { name: "Download as a folder" })).toBeDefined();
    fireEvent.click(within(panel).getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);

    fireEvent.change(within(panel).getByRole("textbox", { name: /What should a good answer do\?/ }), { target: { value: PASS } });
    const button = within(panel).getByRole("button", { name: "Save the case" });
    await waitFor(() => expect(button).toHaveProperty("disabled", false));
    fireEvent.click(button);
    await waitFor(() => expect(onMade).toHaveBeenCalledWith(adds[0]?.caseName));
    expect(adds[0]?.message).toBe(`Added June close first pass, from the conversation June close, first pass`);
  });

  it("starts What went wrong as a sentence, the judge's reason capitalised, and saves it so", async () => {
    const { mock, adds } = client();
    const { panel } = renderDialog(mock, { wentWrong: { text: "it gave the invoice date as July 3", from: "judge" } });
    const field = within(panel).getByRole("textbox", { name: /What went wrong/ }) as HTMLTextAreaElement;
    expect(field.value).toBe("It gave the invoice date as July 3");
    fireEvent.change(within(panel).getByRole("textbox", { name: /What should a good answer do\?/ }), { target: { value: PASS } });
    const button = within(panel).getByRole("button", { name: "Save the case" });
    await waitFor(() => expect(button).toHaveProperty("disabled", false));
    fireEvent.click(button);
    await waitFor(() => expect(adds[0]?.failWhen).toBe("It gave the invoice date as July 3"));
  });

  it("downloads the case as a folder from the pop-up", async () => {
    const { mock, builds } = client();
    const { panel } = renderDialog(mock);
    fireEvent.change(within(panel).getByRole("textbox", { name: /What should a good answer do\?/ }), { target: { value: PASS } });
    fireEvent.click(within(panel).getByRole("button", { name: "Download as a folder" }));
    await waitFor(() => expect(builds.map((req) => [req.runId, req.passWhen])).toEqual([["run_1", PASS]]));
  });

  it("asks for someone else's thumbs down in the person's own words", () => {
    const { panel } = renderDialog(client().mock, { othersThumbsDown: true });
    expect(
      within(panel).getByText(
        "Someone marked this down. Their note stays with them, so say what went wrong in your own words. The case fails an answer that does this again.",
      ),
    ).toBeDefined();
  });
});

describe("wentWrongHintOf and goesWithWordsOf", () => {
  it("says where What went wrong came from", () => {
    expect(wentWrongHintOf({ text: "x", from: "note" }, false)).toBe("From your note. The case fails an answer that does this again.");
    expect(wentWrongHintOf({ text: "x", from: "judge" }, true)).toBe("From the AI judge. The case fails an answer that does this again.");
    expect(wentWrongHintOf(null, false)).toBe("Say what went wrong in your own words. The case fails an answer that does this again.");
  });

  it("lists what goes with the case", () => {
    expect(goesWithWordsOf(0, 0)).toBe("the question.");
    expect(goesWithWordsOf(1, 0)).toBe("the question and its file.");
    expect(goesWithWordsOf(3, 4)).toBe("the question, its files and the turns before it.");
  });
});
