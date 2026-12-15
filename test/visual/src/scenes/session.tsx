// The session view's scenes: the real `SessionViewer`, as the console and an
// embedding product draw it, over a state of the scenario catalogue, for
// each person who looks at it: the builder at work in the console (with the
// inspector), the end user inside a customer's product (the conversation
// alone), a chat link's guest, a reviewer reading a conversation they
// cannot take part in, and a teammate who sends messages but leaves
// approvals and file decisions to the conversation's owner.
//
// The viewer loads the conversation itself, so a scene answers the calls it
// makes from a replay (a catalogue scenario, or a session a story scene
// builds from the kit's samples): the session, its event log, then a follow that
// replays the events, opens the thoughts the scenario has begun, sends the
// liveness preview it holds, and stays open as a live stream does; its runs, the Files its turns
// returned and, for one opened, its first bytes. Beside them it answers what the console's viewer reads around
// the conversation, as for its owner: the person and their organization,
// permission to act in the session (a teammate's framing refuses the
// owner's `can_edit`), the session's agent, no scores, the organization's
// evals (none unless a scene names them), no My vault yet, and a server that predates the server-info fields (the panel
// asks). A guest skips the organization reads; the router answers only
// what is asked. A scene that draws more than one conversation (two
// customers' panels side by side) names the others, and each call is then
// answered from the session it asks for, by its id, with every session's
// organization in the person's list.
import { Code, ConnectError, type ConnectRouter, type HandlerContext } from "@connectrpc/connect";
import { clone, create, type MessageInitShape } from "@bufbuild/protobuf";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { AgentStatusSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/status_pb";
import type { File as StigmerFile } from "@stigmer/apis/ai/stigmer/agentic/file/v1/api_pb";
import { AgentQueryController } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/query_pb";
import { FileQueryController } from "@stigmer/apis/ai/stigmer/agentic/file/v1/query_pb";
import { RunSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import { FileChangeKind, InteractionMode, RunPhase } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import { FileChangeProgressSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/filereview_pb";
import { RunCommandController } from "@stigmer/apis/ai/stigmer/agentic/run/v1/command_pb";
import { RunQueryController } from "@stigmer/apis/ai/stigmer/agentic/run/v1/query_pb";
import { GetSessionUsageReportOutputSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/io_pb";
import { RecalledMemoriesSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/spec_pb";
import { WorkspaceWriteBackPhase, WorkspaceWriteBackSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/writeback_pb";
import { ScoreQueryController } from "@stigmer/apis/ai/stigmer/agentic/score/v1/query_pb";
import { ScoreSchema, type Score } from "@stigmer/apis/ai/stigmer/agentic/score/v1/api_pb";
import { ScoreSource, ScoreState } from "@stigmer/apis/ai/stigmer/agentic/score/v1/enum_pb";
import { EvalSchema, type Eval } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import { EvalCommandController } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/command_pb";
import { EvalQueryController } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/query_pb";
import { SessionEvalCaseSchema, type SessionEvalCase } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/io_pb";
import { EvalRunSchema, type EvalRun } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import { EvalRunCommandController } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/command_pb";
import { EvalRunQueryController } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/query_pb";
import { EvalRunPhase, EvalRunTryState } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import { SessionSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/api_pb";
import { SessionStatusSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/status_pb";
import { SessionEventSchema, type SessionEvent } from "@stigmer/apis/ai/stigmer/agentic/session/v1/event_pb";
import { ContentBlockSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/event_content_pb";
import {
  StreamSessionEventsResponseSchema,
  type StreamSessionEventsRequest,
} from "@stigmer/apis/ai/stigmer/agentic/session/v1/io_pb";
import { SessionQueryController } from "@stigmer/apis/ai/stigmer/agentic/session/v1/query_pb";
import { VaultQueryController } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/query_pb";
import { GrantQueryController } from "@stigmer/apis/ai/stigmer/iam/grant/v1/query_pb";
import { IdentityAccountQueryController } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/query_pb";
import { RoutineSchema } from "@stigmer/apis/ai/stigmer/agentic/routine/v1/api_pb";
import { RoutineQueryController } from "@stigmer/apis/ai/stigmer/agentic/routine/v1/query_pb";
import { PlatformQueryController } from "@stigmer/apis/ai/stigmer/platform/v1/server_info_pb";
import { OrganizationQueryController } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/query_pb";
import { ApiResourceAuditSchema } from "@stigmer/apis/ai/stigmer/commons/apiresource/status_pb";
import { FilePreviewModal, SessionInspector, SessionViewer, type SessionAudience } from "@stigmer/react-sdk";
import {
  endingStories,
  sampleInstant,
  samples,
  scenarios,
  stepStories,
  type EndingStoryName,
  type Scenario,
  type ScenarioName,
  type StepStoryName,
} from "@stigmer/react-sdk/test";
import { ACCOUNT } from "../fixtures.ts";
import { LiveConversation } from "../live-server.ts";
import type { Drawing } from "./drawing.ts";

/** The organization the scenarios' session lives in, as the person's organization list names it. */
export const SESSION_ORG = samples.organization({ id: samples.session().metadata!.org, slug: samples.session().metadata!.org });

/** What a returned File holds when the inspector opens it: the audit the finished turn wrote. */
const AUDIT_REPORT = new TextEncoder().encode(
  "# Invoice rounding audit\n\nFourteen invoices were a cent off. Each rounded every line before the total.\n\n| Invoice | Billed | Correct |\n| --- | --- | --- |\n| INV-1042 | 118.07 | 118.06 |\n| INV-1057 | 64.31 | 64.30 |\n",
);

/** What the scenes replay to the viewer: the parts of a scenario its calls read. */
export type SessionReplay = Pick<Scenario, "session" | "events" | "runs" | "files" | "liveness" | "loadError" | "outputs" | "drafts">;

/** How the host frames the viewer: who looks, and whether it passes the builder's inspector. */
export interface Framing {
  readonly audience?: SessionAudience;
  /** The console's framing: the inspector beside the conversation. */
  readonly inspector?: boolean;
  /**
   * Who looks, beyond the audience: a teammate (`participant`) may send
   * messages but not stop the turn, approve its calls or decide its file
   * edits, which are the owner's (`can_edit`). The owner by default.
   */
  readonly role?: "participant";
  /**
   * How tall the view is drawn, in pixels; the viewport's height by
   * default. A scene that opens steps is drawn tall enough to hold the whole
   * turn, so its thread never scrolls: a click on a row in a scrolling
   * thread races the thread's own pinning to its newest content.
   */
  readonly height?: number;
  /**
   * The console's routes for an eval run and a run, so the test made from
   * an answer offers See the run and each try links to its conversation.
   * None by default: the words stay words.
   */
  readonly links?: boolean;
}

/**
 * A conversation that grows while the viewer follows it: the docs' scripted
 * server (src/live-server.ts) appends to it as a reader sends, approves and
 * stops.
 */
export interface LiveFeed {
  /** The events after log place `after`, once there are any; never resolves after `signal` aborts. */
  readonly after: (after: bigint, signal: AbortSignal) => Promise<readonly SessionEvent[]>;
}

/**
 * The follow: every event after the client's place, the thoughts the
 * scenario has begun, its liveness preview and what its running commands
 * printed so far, then open until the
 * viewer leaves; with a live feed, each event
 * the feed appends as it comes. The client's call settles on the first
 * frame, so a scenario with no events would hold the scene unsettled; none
 * drawn here has none.
 */
async function* follow(scenario: SessionReplay, request: StreamSessionEventsRequest, context: HandlerContext, live?: LiveFeed) {
  let after = request.afterSeq ?? 0n;
  for (const event of scenario.events) {
    if (event.seq <= after) continue;
    yield samples.eventFrame(event);
    after = event.seq;
  }
  for (const draft of scenario.drafts ?? []) yield samples.draftFrame(draft.id, draft.kind);
  if (scenario.liveness !== undefined) {
    yield create(StreamSessionEventsResponseSchema, { frame: { case: "stigmerRunLiveness", value: scenario.liveness } });
  }
  for (const output of scenario.outputs ?? []) yield samples.toolOutputDeltaFrame(output.toolUseId, output.delta);
  if (live === undefined) {
    await new Promise((resolve) => context.signal.addEventListener("abort", resolve));
    return;
  }
  while (!context.signal.aborted) {
    for (const event of await live.after(after, context.signal)) {
      yield samples.eventFrame(event);
      after = event.seq;
    }
  }
}

/** A follow that sends nothing and stays open until the viewer leaves. */
async function* held(context: HandlerContext): AsyncGenerator<never> {
  await new Promise((resolve) => context.signal.addEventListener("abort", resolve));
}

/** The scenario's events after the client's place, then a dropped connection. */
async function* dropping(scenario: SessionReplay, request: StreamSessionEventsRequest) {
  const after = request.afterSeq ?? 0n;
  for (const event of scenario.events) {
    if (event.seq > after) yield samples.eventFrame(event);
  }
  throw new ConnectError("the connection dropped", Code.Unavailable);
}

/** `answer`, or the refusal of a scenario whose session cannot load (the server is unreachable). */
function loadable<T>(scenario: SessionReplay, answer: T): T {
  if (scenario.loadError !== null) throw new ConnectError(scenario.loadError.message, Code.Unavailable);
  return answer;
}

/** Who answers the session: the samples' agent unless a scene names its own, and the other sessions a scene draws. */
export interface Answering {
  readonly agent?: Agent;
  /** Further conversations the scene draws beside `scenario`, each answered by its session's id. */
  readonly others?: readonly SessionReplay[];
  /** What the follow streams after `scenario`'s events, for a conversation the docs' scripted server grows. */
  readonly live?: LiveFeed;
  /** The relations the person is refused on the session (`can_edit` for a teammate); every other check is allowed. */
  readonly refused?: readonly string[];
  /** Files a turn's message carried, read by id (`get`), whose download address is `url` (an image's preview). */
  readonly attachments?: readonly { readonly file: StigmerFile; readonly url: string }[];
  /** How the server refuses a message the person sends: a send that never reached it, or a refusal it gave. */
  readonly sendRefusal?: ConnectError;
  /** The session's usage report, for the panel's Usage view; unanswered (the view's empty state) when omitted. */
  readonly usage?: MessageInitShape<typeof GetSessionUsageReportOutputSchema>;
  /**
   * How the follow behaves, beyond answering the events: `held` sends
   * nothing and stays open (a turn that hasn't started, so the view's connect
   * timeout shows); `drops` sends the events, then drops, and every reopen
   * is held (a connection that keeps failing to come back, so the view
   * says it reconnects). The draw leaves the follow out of its idle count
   * for both (`Drawing.uncounted`).
   */
  readonly stream?: "held" | "drops";
  /** The organization's evals, as "Make a test case" lists them; none when omitted. */
  readonly evals?: readonly Eval[];
  /** The conversation's scores, as the answers' ratings read them; none when omitted. */
  readonly scores?: readonly Score[];
  /**
   * "Make a test case" saved and run: a save answers with the eval it named
   * (made when the organization had none of that name), and the one-case
   * eval run it starts reads as `evalRun` every time.
   */
  readonly testCase?: { readonly evalRun: EvalRun };
  /**
   * The tests the server lists as made from the conversation's answers
   * (`listCasesBySession`), as after a reload; without it the call answers
   * Unimplemented, which the kit reads as no tests, as an older server's.
   */
  readonly tests?: readonly SessionEvalCase[];
}

/** The calls the viewer makes for `scenario`, answered as for the session's owner. */
export function sessionRoutes(scenario: SessionReplay, { agent = samples.agent(), others = [], live, refused = [], attachments = [], sendRefusal, usage, stream, evals = [], testCase, scores = [], tests }: Answering = {}) {
  const replays = [scenario, ...others];
  // With one conversation every call is answered from it, whatever id it
  // names, as the scenes always have; with more, from the one it names.
  const replayOf = (sessionId: string): SessionReplay => {
    if (others.length === 0) return scenario;
    const replay = replays.find((candidate) => candidate.session?.metadata?.id === sessionId);
    if (replay === undefined) throw new ConnectError(`no session ${sessionId}`, Code.NotFound);
    return replay;
  };
  const organizations =
    others.length === 0
      ? [SESSION_ORG]
      : [...new Set(replays.map((replay) => replay.session?.metadata?.org ?? ""))].map((org) => samples.organization({ id: org, slug: org }));
  // The follows a `drops` scene has opened: the first is answered, then drops.
  let follows = 0;
  return (router: ConnectRouter) => {
    router.service(SessionQueryController, {
      get: (request) => {
        const replay = replayOf(request.value);
        return loadable(replay, replay.session!);
      },
      listEvents: (request) => {
        const replay = replayOf(request.sessionId);
        return loadable(replay, samples.sessionEventList(replay.events));
      },
      streamEvents: (request, context) => {
        const replay = replayOf(request.sessionId);
        // A held stream sends nothing and stays open, as a turn that hasn't
        // started does; a dropping one answers once, then drops, and every
        // reopen is held, so the view keeps reconnecting.
        if (stream === "held" || (stream === "drops" && follows > 0)) return held(context);
        follows += 1;
        if (stream === "drops") return dropping(loadable(replay, replay), request);
        return follow(loadable(replay, replay), request, context, replay === scenario ? live : undefined);
      },
    });
    router.service(RunQueryController, {
      listBySession: (request) => samples.runList([...replayOf(request.sessionId).runs]),
      getSessionUsageReport: (request) => {
        if (usage === undefined) throw new ConnectError("no usage report in this scene", Code.Unimplemented);
        return create(GetSessionUsageReportOutputSchema, { ...usage, sessionId: request.sessionId });
      },
      get: (request) => {
        const run = replays.flatMap((replay) => replay.runs).find((candidate) => candidate.metadata?.id === request.value);
        if (run === undefined) throw new ConnectError(`no run ${request.value}`, Code.NotFound);
        return run;
      },
    });
    router.service(FileQueryController, {
      // A list by turn alone names no session: its Files are the turn's, wherever they live.
      list: (request) => ({
        entries:
          others.length > 0 && request.sessionId === ""
            ? replays.flatMap((replay) => replay.files).filter((file) => file.status?.runId === request.runId)
            : [...replayOf(request.sessionId).files],
      }),
      // A File opened in the inspector reads its first bytes.
      getContent: () => ({ data: AUDIT_REPORT, truncated: false }),
      // A file a message carried: its record, and where its bytes are (an inline address; the page reads no network).
      get: (request) => {
        const attachment = attachments.find((candidate) => candidate.file.metadata?.id === request.value);
        if (attachment === undefined) throw new ConnectError(`no file ${request.value}`, Code.NotFound);
        return attachment.file;
      },
      getDownloadUrl: (request) => ({ url: attachments.find((candidate) => candidate.file.metadata?.id === request.value)?.url ?? "" }),
    });
    if (sendRefusal !== undefined) {
      router.service(RunCommandController, {
        sendMessage: () => {
          throw sendRefusal;
        },
      });
    }
    router.service(ScoreQueryController, { listBySession: () => ({ entries: [...scores] }) });
    router.service(EvalQueryController, {
      list: () => ({ entries: [...evals], nextPageToken: "" }),
      // The agent's own eval is asked for by its slug: held when the scene lists it.
      getByReference: (request) => {
        const held = evals.find((entry) => entry.metadata?.slug === request.slug);
        if (held === undefined) throw new ConnectError(`no eval ${request.slug}`, Code.NotFound);
        return held;
      },
      ...(tests === undefined ? {} : { listCasesBySession: () => ({ entries: [...tests] }) }),
    });
    if (testCase !== undefined) {
      router.service(EvalCommandController, {
        addCaseFromRun: (request) =>
          evals.find((entry) => entry.metadata?.id === request.eval?.id) ??
          create(EvalSchema, {
            metadata: { id: "evl_00000000000000000000000095", slug: request.eval?.slug ?? "", org: request.eval?.org ?? "" },
          }),
      });
      router.service(EvalRunCommandController, {
        create: () => create(EvalRunSchema, { metadata: testCase.evalRun.metadata, status: { phase: EvalRunPhase.pending } }),
      });
      router.service(EvalRunQueryController, { get: () => testCase.evalRun });
    }
    router.service(AgentQueryController, { getByReference: () => agent, get: () => agent });
    router.service(OrganizationQueryController, { listMine: () => samples.organizationList(organizations) });
    router.service(IdentityAccountQueryController, { whoAmI: () => ACCOUNT });
    router.service(GrantQueryController, { checkMyPermission: (request) => ({ isAuthorized: !refused.includes(request.relation) }) });
    router.service(PlatformQueryController, { getServerInfo: () => ({}) });
    router.service(RoutineQueryController, {
      get: (request) => create(RoutineSchema, { metadata: { id: request.value, name: "Nightly billing check", slug: "nightly-billing-check", org: SESSION_ORG.metadata!.id } }),
    });
    router.service(VaultQueryController, {
      getMine: () => {
        throw new ConnectError("no My vault yet", Code.NotFound);
      },
    });
  };
}

/** The session view over the `name` state, framed as given (an embed's by default: the conversation alone). */
export function sessionScene(name: ScenarioName, framing: Framing = {}): Drawing {
  return sessionDrawing(scenarios[name], framing);
}

/**
 * The finished turn with "Make a test case" pressed: the panel open under
 * the answer's scores, over an organization with no evals, or with two
 * (`evals`).
 */
export function sessionTestCaseScene(evals: readonly Eval[] = [], agent: Agent = samples.agent()): Drawing {
  return sessionDrawing(scenarios.finished, { inspector: true }, { evals, agent });
}

/** How a scene's one-case eval run of "Make a test case" stands: its three tries running, or ended. */
export type TestCaseRun = "running" | "passed" | "failed";

/**
 * "Make a test case" saved to the agent's own eval and run at once: the
 * three tries `run` names, read in place under the answer; `links` gives
 * the console's routes (See the run, each try).
 */
export function sessionTestCaseRunScene(run: TestCaseRun, links = false): Drawing {
  // The panel saves the case under the conversation's title
  // (stigmer/stigmer#3741), so the run's case carries that name, or the
  // panel finds no case of its own in the run and says the test did not run.
  const caseName = caseNameOf(scenarios.finished.session?.spec?.subject ?? "");
  return sessionDrawing(
    scenarios.finished,
    { inspector: true, links },
    { testCase: { evalRun: testCaseEvalRun(run, WRAPPING_TRY_FAILURES, caseName, true) } },
  );
}

/**
 * The test made from the finished turn's answer, as the server lists it
 * after a reload (stigmer/stigmer#3690): saved and never run, its run
 * running, or its run ended. The line rests under the answer; `links` gives
 * the console's routes (See the run, each try).
 */
export function sessionTestAfterReloadScene(run: TestCaseRun | "saved", links = false): Drawing {
  const finished = scenarios.finished;
  const evalRun = testCaseEvalRun(run === "saved" ? "running" : run);
  const test = create(SessionEvalCaseSchema, {
    evalId: "evl_00000000000000000000000095",
    evalSlug: "variance-reporter-evals",
    caseName: TEST_CASE_NAME,
    runId: finished.runs.at(-1)?.metadata?.id ?? "",
    latestEvalRunId: run === "saved" ? "" : (evalRun.metadata?.id ?? ""),
  });
  return sessionDrawing(finished, { inspector: true, links }, { testCase: { evalRun }, tests: [test] });
}

/**
 * The case "Make a test case" names from the finished scenario's request,
 * as the server and the panel name it: its words, lower-case, joined by
 * dashes while the name stays within 48 characters.
 */
export const TEST_CASE_NAME = caseNameOf(scenarios.finished.runs[0]?.spec?.message ?? "");

function caseNameOf(request: string): string {
  let name = "";
  for (const word of request.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ")) {
    const next = name === "" ? word : `${name}-${word}`;
    if (next.length > 48) break;
    name = next;
  }
  return name;
}

/** Why each failed try of a test case failed, as the server writes it with the try. */
const TRY_FAILURES = [
  "criteria: answered in chat and wrote no audit file.",
  "criteria: asked which invoices to check; no audit file.",
  "criteria: wrote a summary in chat and no audit file.",
];

/**
 * The same tries with the second reason long enough to wrap over several
 * lines in the panel, so the failed scene, whose "Try N" are links to each
 * try's run, shows every cell of a try's row starting at the top beside it
 * (stigmer/stigmer#3771).
 */
const WRAPPING_TRY_FAILURES = [
  TRY_FAILURES[0] ?? "",
  "criteria: asked which invoices to check before starting, then listed every variance in chat with its amount and its budget line, and never wrote the audit file the request asked for, so the person has nothing to open, send or keep.",
  TRY_FAILURES[2] ?? "",
];

function testCaseEvalRun(
  run: TestCaseRun,
  failures: readonly string[] = TRY_FAILURES,
  caseName: string = TEST_CASE_NAME,
  tryRuns = false,
): EvalRun {
  const states =
    run === "running"
      ? [EvalRunTryState.graded, EvalRunTryState.running, EvalRunTryState.pending]
      : [EvalRunTryState.graded, EvalRunTryState.graded, EvalRunTryState.graded];
  return create(EvalRunSchema, {
    metadata: { id: "evr_00000000000000000000000096", org: SESSION_ORG.metadata!.id },
    status: {
      phase: run === "running" ? EvalRunPhase.running : EvalRunPhase.completed,
      triesTotal: 3,
      triesFinished: run === "running" ? 1 : 3,
      evals: [
        {
          cases: [
            {
              caseName,
              targets: [
                {
                  passed: run === "passed",
                  withPlugin: {
                    // A try's index counts from 1, as the server's does.
                    tries: states.map((state, index) => ({
                      index: index + 1,
                      state,
                      failure: run === "failed" ? (failures[index] ?? "") : "",
                      // Each started try's own run, which "Try N" links to when the scene has links.
                      runId: tryRuns && state !== EvalRunTryState.pending ? `run_0000000000000000000000009${index + 1}` : "",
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

/**
 * The finished turn's answer rated at rest: Ada's thumbs down with her
 * note, the pointer elsewhere, so its row stays shown with the thumb
 * filled and the note under it with Edit (stigmer/stigmer#3668).
 */
export function sessionRatedScene(): Drawing {
  const finished = scenarios.finished;
  const runId = finished.runs.at(-1)?.metadata?.id ?? "";
  const rating = create(ScoreSchema, {
    metadata: { id: "scr_00000000000000000000000201", org: SESSION_ORG.metadata!.id },
    spec: {
      runId,
      sessionId: finished.session?.metadata?.id ?? "",
      metric: "feedback",
      source: ScoreSource.human,
      value: { case: "passed", value: false },
      comment: "It never wrote the variance report; it only asked which option I prefer.",
    },
    status: { state: ScoreState.graded, audit: { specAudit: { createdBy: { id: ACCOUNT.metadata?.id ?? "" } } } },
  });
  return sessionDrawing(finished, { inspector: true }, { scores: [rating] });
}

/** A finished session whose next message never reached the server: the scene types it and sends it. */
export function sessionSendFailedScene(): Drawing {
  return sessionDrawing(scenarios.completed, { inspector: true }, { sendRefusal: new ConnectError("fetch failed", Code.Unavailable) });
}

/** The session view over the ending turn `name`, framed as given, its server answering as `answering` names. */
export function endingStoryScene(name: EndingStoryName, framing: Framing = {}, answering: Answering = {}): Drawing {
  return sessionDrawing(endingStories[name], framing, answering);
}

/** The session view over the step turn `name`, framed as given. */
export function stepStoryScene(name: StepStoryName, framing: Framing = {}): Drawing {
  return sessionDrawing(stepStories[name], framing);
}

/**
 * The session view before its session exists, as a host draws it while the
 * session is being made: no id yet, so it reads nothing and says it starts.
 */
export function sessionStartingScene(): Drawing {
  const drawing = sessionDrawing(scenarios.empty, { inspector: true });
  return {
    ...drawing,
    render: () => (
      <div style={{ height: "calc(100vh - 48px)" }}>
        <SessionViewer sessionId="" org={samples.session().metadata!.org} inspector={<SessionInspector />} />
      </div>
    ),
  };
}

/** The owner a teammate's framing names: the person who started the conversation. */
const OWNER_NAME = "Maya Okafor";

/**
 * The session view over the `busy` state while the turn's edits are still
 * being made: the run's status carries the live count of files changed so
 * far, which the view draws above the composer until the turn ends.
 */
export function sessionFileProgressScene(): Drawing {
  const busy = scenarios.busy;
  const entry = (path: string, linesAdded: number, linesRemoved: number) => ({
    pathBefore: path,
    pathAfter: path,
    kind: FileChangeKind.MODIFY,
    linesAdded,
    linesRemoved,
  });
  const runs = busy.runs.map((run) => {
    const changing = clone(RunSchema, run);
    if (changing.status !== undefined) {
      changing.status.fileChangeProgress = create(FileChangeProgressSchema, {
        changeSetId: `${run.metadata!.id}:1`,
        filesChanged: 2,
        linesAdded: 10,
        linesRemoved: 5,
        entries: [entry("src/billing/invoice.ts", 6, 3), entry("src/billing/credit-note.ts", 4, 2)],
        capturedAt: sampleInstant(60_000),
      });
    }
    return changing;
  });
  return sessionDrawing({ ...busy, runs }, { inspector: true });
}

/** The plan the Plan-mode turn wrote, as its last message and as the File it returned. */
const ROUNDING_PLAN = [
  "# Round invoices once, at the total",
  "",
  "1. Keep full precision in `lineTotal`; stop rounding each line.",
  "2. Round `invoiceTotal` half-even to the cent.",
  "3. Apply the same rule to credit notes.",
  "4. Add tests for the half-cent cases from last month's audit.",
].join("\n");

/**
 * The session view over a finished Plan-mode turn: the agent read the code,
 * wrote its plan, and returned it as a File, so the thread shows the plan's
 * card with Build, which implements it in a new turn.
 */
export function sessionPlanBuildScene(): Drawing {
  const message = "Plan how invoices should round. Don't change anything yet.";
  const events = samples
    .turnEvents({
      message,
      tools: [
        { name: "grep", input: { pattern: "round(", path: "src/billing" }, result: "src/billing/invoice.ts:41\nsrc/billing/credit-note.ts:18" },
        { name: "read_file", input: { path: "src/billing/invoice.ts" }, result: "export function lineTotal(line: Line): Cents {" },
      ],
      reply: ROUNDING_PLAN,
    })
    .map((event, index) => ({ ...event, seq: BigInt(index + 1) }));
  const run = samples.run({ phase: RunPhase.RUN_COMPLETED, message });
  run.spec!.interactionMode = InteractionMode.PLAN;
  const plan = samples.outputFile("round-invoices-once_3f9a1c.plan.md", { mimeType: "text/markdown", sizeBytes: 312n });
  return sessionDrawing(
    { session: samples.session({ subject: "Plan invoice rounding" }), events, runs: [run], files: [plan], liveness: undefined, loadError: null },
    { inspector: true },
  );
}

/** The session as a teammate reads it: started by someone else, whose name the view gives. */
function startedByOwner(session: SessionReplay["session"]): SessionReplay["session"] {
  if (session === null) return null;
  const theirs = clone(SessionSchema, session);
  theirs.status ??= create(SessionStatusSchema);
  theirs.status.audit = create(ApiResourceAuditSchema, { specAudit: { createdBy: { id: "acc_owner", displayName: OWNER_NAME } } });
  return theirs;
}

/** The session view over `replay`, framed as given; `answering` names what the scene's server answers beyond the replay. */
export function sessionDrawing(source: SessionReplay, framing: Framing = {}, answering: Answering = {}): Drawing {
  const participant = framing.role === "participant";
  const replay = participant ? { ...source, session: startedByOwner(source.session) } : source;
  const session = replay.session ?? samples.session();
  return {
    inOrganization: true,
    ...(answering.stream === undefined ? {} : { uncounted: ["streamEvents"] }),
    routes: sessionRoutes(replay, participant ? { ...answering, refused: ["can_edit"] } : answering),
    liveRoutes: () => new LiveConversation(replay).routes(),
    render: () => (
      <div style={{ height: framing.height === undefined ? "calc(100vh - 48px)" : `${framing.height}px` }}>
        <SessionViewer
          sessionId={session.metadata!.id}
          org={session.metadata!.org}
          audience={framing.audience}
          inspector={framing.inspector ? <SessionInspector /> : undefined}
          agentHref={(agent) => `/library/agents/${agent.org}/${agent.slug}`}
          onOpenEvalRun={framing.links ? () => undefined : undefined}
          onNavigateToRun={framing.links ? () => undefined : undefined}
        />
      </div>
    ),
  };
}

// ---------------------------------------------------------------------------
// The viewer's quieter parts: how a settled review, a compacted context,
// recalled memories, a message's attachments, a plan being written, the
// panel's write-back and usage views, the file preview window and the two
// strips a conversation's settings raise look, each drawn over a session
// built from the kit's samples.
// ---------------------------------------------------------------------------

/** The demo run, the turn every scene below draws. */
const RUN_ID = samples.run().metadata!.id;

/** The demo session's events, numbered 1.. in order, as the log holds them. */
function logged(events: readonly SessionEvent[]): SessionEvent[] {
  return events.map((event, index) => ({ ...event, seq: BigInt(index + 1) }));
}

/** An event of the demo session under the demo run. */
function sessionEvent(init: SessionEventInit, runId: string = RUN_ID): SessionEvent {
  return create(SessionEventSchema, { sessionId: samples.session().metadata!.id, runId, threadId: "", event: init });
}

type SessionEventInit = MessageInitShape<typeof SessionEventSchema>["event"];

/** The review set a finished turn recorded, with the decisions and outcomes given after it. */
const REVIEW_SET_EVENT_ID = `${RUN_ID}.review.cs-1`;

/** A finished turn's events with its review set placed just before its final status, as a turn's review lands before it ends. */
function withReviewBeforeEnd(turn: readonly SessionEvent[], review: SessionEvent): SessionEvent[] {
  return [...turn.slice(0, -1), review, turn.at(-1)!];
}

/**
 * The session view after its owner undid two of a turn's three edits: one
 * put back, one whose put-back failed, and a changed image (a binary file,
 * no line counts) still standing.
 */
export function sessionFileUndoneScene(): Drawing {
  const message = "Invoices are off by a cent. Can you fix the rounding?";
  const file = (id: string, path: string, change: string, linesAdded: number, linesRemoved: number, reviewable = "complete") => ({
    fileChangeId: id,
    path,
    previousPath: "",
    change,
    digest: `fd-${id}`,
    linesAdded,
    linesRemoved,
    reviewable,
  });
  const undo = (id: string, fileChangeId: string) =>
    sessionEvent({
      case: "stigmerFileReviewDecided",
      value: { id, changeSetId: "cs-1", scope: "file", fileChangeId, action: "undo", expectedDigest: `fd-${fileChangeId}`, origin: "person", processedAt: sampleInstant(80_000) },
    });
  const events = logged([
    ...withReviewBeforeEnd(samples.turnEvents({
      message,
      tools: [
        { name: "read_file", input: { path: "src/billing/invoice.ts" }, result: "export function lineTotal(line: Line): Cents {" },
        { name: "edit_file", input: { path: "src/billing/invoice.ts" }, result: "1 edit applied" },
        { name: "write_file", input: { path: "src/billing/rounding.ts" }, result: "Wrote 30 lines" },
        { name: "write_file", input: { path: "docs/invoice-sample.png" }, result: "Wrote 18 KB" },
      ],
      reply: "Invoices now round once, at the total. I added a rounding helper and redrew the sample invoice.",
      durationMs: 42_000,
    }), sessionEvent({
      case: "stigmerFileReviewChanges",
      value: {
        id: REVIEW_SET_EVENT_ID,
        changeSetId: "cs-1",
        aggregateDigest: "agg-1",
        files: [
          file("f1", "src/billing/invoice.ts", "modified", 12, 4),
          file("f2", "src/billing/rounding.ts", "added", 30, 0),
          file("f3", "docs/invoice-sample.png", "modified", 0, 0, "binary"),
        ],
      },
    })),
    undo(`${RUN_ID}.undo-f1`, "f1"),
    undo(`${RUN_ID}.undo-f2`, "f2"),
    sessionEvent({
      case: "stigmerFileReviewReconciled",
      value: { id: `${REVIEW_SET_EVENT_ID}.r.${RUN_ID}.undo-f1`, changeSetId: "cs-1", undonePaths: ["src/billing/invoice.ts"], processedAt: sampleInstant(82_000) },
    }),
    sessionEvent({
      case: "stigmerFileReviewReconciled",
      value: {
        id: `${REVIEW_SET_EVENT_ID}.r.${RUN_ID}.undo-f2`,
        changeSetId: "cs-1",
        undonePaths: [],
        failure: "reconcile_failed",
        failureDetail: "src/billing/rounding.ts could not be removed: the file is open in another process",
        processedAt: sampleInstant(83_000),
      },
    }),
  ]);
  const run = samples.run({ phase: RunPhase.RUN_COMPLETED, message });
  const session = samples.session({ subject: "Fix invoice rounding" });
  session.spec!.fileReview = true;
  // Drawn tall enough that the whole turn shows above the review: the thread never scrolls.
  return sessionDrawing({ session, events, runs: [run], files: [], liveness: undefined, loadError: null }, { inspector: true, height: 1300 });
}

/** The memories the turn recalled, as the run records them. */
const RECALLED_FACTS = [
  { memoryId: "mem-rounding", content: "Invoices round half-even to the cent, at the total only." },
  { memoryId: "mem-tests", content: "Billing tests live beside the code: src/billing/__tests__." },
  { memoryId: "mem-credit", content: "Credit notes follow the invoice's rounding rule." },
];

/**
 * The session view over a turn that recalled three of the agent's
 * memories, chosen by meaning, and whose context was compacted part-way:
 * the earlier messages summarized to make room.
 */
export function sessionCompactedScene(): Drawing {
  const message = "Apply the same rounding fix to credit notes.";
  const [user, running, ...rest] = samples.turnEvents({
    message,
    tools: [
      { name: "read_file", input: { path: "src/billing/credit-note.ts" }, result: "export function creditTotal(note: CreditNote): Cents {" },
      {
        name: "edit_file",
        input: {
          path: "src/billing/credit-note.ts",
          old_string: "  const lines = note.lines.map(roundLine);\n  return sum(lines);",
          new_string: "  // Round once, at the total, as invoices do.\n  const exact = note.lines.map(lineAmount);\n  const total = sum(exact);\n  return roundHalfEven(total);",
        },
        result: "1 edit applied",
      },
    ],
    reply: "Credit notes now round once, at the total, as invoices do.",
    durationMs: 36_000,
  });
  const events = logged([
    user!,
    running!,
    sessionEvent({
      case: "stigmerMemoryRecalled",
      value: {
        id: `${RUN_ID}.memory`,
        processedAt: sampleInstant(1_000),
        selectionActive: true,
        injectedMemoryIds: RECALLED_FACTS.map((fact) => fact.memoryId),
        embeddingModel: "text-embedding-3-small",
      },
    }),
    rest[0]!,
    rest[1]!,
    sessionEvent({ case: "agentThreadContextCompacted", value: { id: `${RUN_ID}.compacted`, processedAt: sampleInstant(18_000) } }),
    ...withReviewBeforeEnd(rest.slice(2), sessionEvent({
      case: "stigmerFileReviewChanges",
      value: {
        id: REVIEW_SET_EVENT_ID,
        changeSetId: "cs-1",
        aggregateDigest: "agg-1",
        files: [{ fileChangeId: "f1", path: "src/billing/credit-note.ts", previousPath: "", change: "modified", digest: "fd-f1", linesAdded: 4, linesRemoved: 2, reviewable: "complete" }],
      },
    })),
  ]);
  const run = samples.run({ phase: RunPhase.RUN_COMPLETED, message });
  run.status!.recalledMemories = create(RecalledMemoriesSchema, { enabled: true, facts: RECALLED_FACTS });
  const session = samples.session({ subject: "Round credit notes" });
  session.spec!.fileReview = true;
  return sessionDrawing(
    { session, events, runs: [run], files: [], liveness: undefined, loadError: null },
    { inspector: true, height: 1100 },
  );
}

/** A small picture of an invoice, drawn inline: the image a person attached. */
const INVOICE_IMAGE = `data:image/svg+xml;base64,${btoa(
  '<svg xmlns="http://www.w3.org/2000/svg" width="112" height="112" viewBox="0 0 112 112"><rect width="112" height="112" fill="#f4f4f5"/><rect x="18" y="14" width="76" height="84" rx="4" fill="#ffffff" stroke="#d4d4d8"/><rect x="28" y="26" width="34" height="6" rx="2" fill="#a1a1aa"/><rect x="28" y="44" width="56" height="4" rx="2" fill="#d4d4d8"/><rect x="28" y="54" width="56" height="4" rx="2" fill="#d4d4d8"/><rect x="28" y="64" width="40" height="4" rx="2" fill="#d4d4d8"/><rect x="58" y="80" width="26" height="6" rx="2" fill="#52525b"/></svg>',
)}`;

/**
 * The session view over a turn whose message carried two files: a
 * screenshot of the invoice that was a cent off, and the ledger it came
 * from.
 */
export function sessionAttachmentsScene(): Drawing {
  const message = "This invoice is a cent off. The ledger's attached too.";
  const screenshot = samples.outputFile("inv-1042.png", { mimeType: "image/png", sizeBytes: 48_213n, outputPath: "given/inv-1042.png" });
  const ledger = samples.outputFile("ledger-october.csv", { mimeType: "text/csv", sizeBytes: 9_412n, outputPath: "given/ledger-october.csv" });
  const block = (type: "image" | "document", file: StigmerFile) =>
    create(ContentBlockSchema, { type, title: file.spec!.filename, source: { type: "file", fileId: file.metadata!.id } });
  const events = logged(
    samples.turnEvents({
      message,
      tools: [{ name: "read_file", input: { path: "ledger-october.csv" }, result: "INV-1042,118.07" }],
      reply: "INV-1042 rounds each line before the total, so it lands a cent high. The ledger shows thirteen more like it.",
      durationMs: 8_000,
    }),
  );
  const run = samples.run({ phase: RunPhase.RUN_COMPLETED, message });
  run.status!.messageFiles = [block("image", screenshot), block("document", ledger)];
  return sessionDrawing(
    { session: samples.session({ subject: "Invoice a cent off" }), events, runs: [run], files: [], liveness: undefined, loadError: null },
    { inspector: true },
    { attachments: [{ file: screenshot, url: INVOICE_IMAGE }, { file: ledger, url: "" }] },
  );
}

/**
 * The session view while a Plan-mode turn writes its plan: the thread's
 * live plan card, and the panel's plan document it opens on its own.
 */
export function sessionPlanWritingScene(): Drawing {
  const message = "Plan how invoices should round. Don't change anything yet.";
  const partial = ROUNDING_PLAN.split("\n").slice(0, 4).join("\n");
  const events = logged(
    samples.turnEvents({
      message,
      phase: "running",
      tools: [{ name: "grep", input: { pattern: "round(", path: "src/billing" }, result: "src/billing/invoice.ts:41\nsrc/billing/credit-note.ts:18" }],
      reply: partial,
    }),
  );
  const run = samples.run({ phase: RunPhase.RUN_IN_PROGRESS, message });
  run.spec!.interactionMode = InteractionMode.PLAN;
  return sessionDrawing({ session: samples.session({ subject: "Plan invoice rounding" }), events, runs: [run], files: [], liveness: undefined, loadError: null }, { inspector: true });
}

/** The finished scenario with its turn's work pushed to the session's branch and opened as a pull request. */
function finishedWithWriteBack(): SessionReplay {
  const finished = scenarios.finished;
  const runs = finished.runs.map((run) => {
    const pushed = clone(RunSchema, run);
    pushed.status!.workspaceWriteBacks = [
      create(WorkspaceWriteBackSchema, {
        workspaceEntryName: "billing-service",
        branchName: "stigmer/fix-invoice-rounding",
        baseBranch: "main",
        commitSha: "3f9a1c2e8b7d4a6f0c1e2d3b4a5f6e7d8c9b0a1f",
        pullRequestUrl: "https://github.com/acme/billing-service/pull/482",
        pullRequestNumber: 482,
        diffSummary: "2 files changed, 18 insertions(+), 6 deletions(-)",
        phase: WorkspaceWriteBackPhase.WORKSPACE_WRITE_BACK_PR_CREATED,
      }),
    ];
    return pushed;
  });
  // Its edit is one the owner can still undo: the session keeps a review set.
  const session = clone(SessionSchema, finished.session!);
  session.spec!.fileReview = true;
  const review = sessionEvent({
    case: "stigmerFileReviewChanges",
    value: {
      id: REVIEW_SET_EVENT_ID,
      changeSetId: "cs-1",
      aggregateDigest: "agg-1",
      files: [{ fileChangeId: "f1", path: "src/billing/invoice.ts", previousPath: "", change: "modified", digest: "fd-f1", linesAdded: 12, linesRemoved: 4, reviewable: "complete" }],
    },
  });
  return { ...finished, session, runs, events: logged(withReviewBeforeEnd(finished.events, review)) };
}

/** The session view over the finished turn with the panel open on where its work was pushed. */
export function sessionPullRequestsScene(): Drawing {
  return sessionDrawing(finishedWithWriteBack(), { inspector: true });
}

/**
 * The session view over the finished scenario as an app's user reads it:
 * no panel, so a File the turn made opens in the preview window.
 */
export function sessionFilePreviewScene(): Drawing {
  return sessionDrawing(scenarios.finished, { audience: "endUser" });
}

/**
 * The same File in the preview window for a member of the organization,
 * the window the Library opens: beside Copy and Download, Delete (Add as
 * skill is a skill archive's, never a Markdown file's).
 */
export function sessionFilePreviewMemberScene(): Drawing {
  const finished = scenarios.finished;
  const file = finished.files.find((candidate) => candidate.spec?.filename === "invoice-audit.md") ?? finished.files[0]!;
  return {
    inOrganization: true,
    routes: sessionRoutes(finished),
    render: () => (
      <FilePreviewModal file={file} org={finished.session!.metadata!.org} isTerminal open onClose={() => {}} onDeleted={() => {}} />
    ),
  };
}

/**
 * The finished session with the panel open on its usage: two turns on two
 * models, so the total, By turn and By model all draw.
 */
export function sessionUsageScene(): Drawing {
  const finished = scenarios.finished;
  const runId = finished.runs[0]?.metadata?.id ?? RUN_ID;
  return sessionDrawing(finished, { inspector: true }, {
    usage: {
      runCount: 2,
      totalUsage: { inputTokens: 52_400n, outputTokens: 9_810n, totalTokens: 62_210n, cacheReadInputTokens: 18_200n, workingSeconds: 112n, llmCallCount: 11, primaryModel: "claude-sonnet-4-6", primaryProvider: "anthropic" },
      runs: [
        { runId: "run_00000000000000000000000090", primaryModel: "claude-haiku-4-5", inputTokens: 16_100n, outputTokens: 4_900n, totalTokens: 21_000n, workingSeconds: 38n },
        { runId, primaryModel: "claude-sonnet-4-6", inputTokens: 36_300n, outputTokens: 4_910n, totalTokens: 41_210n, workingSeconds: 74n, isEstimated: true },
      ],
      modelBreakdown: [
        { model: "claude-sonnet-4-6", provider: "anthropic", inputTokens: 36_300n, outputTokens: 4_910n, totalTokens: 41_210n, callCount: 7 },
        { model: "claude-haiku-4-5", provider: "anthropic", inputTokens: 16_100n, outputTokens: 4_900n, totalTokens: 21_000n, callCount: 4 },
      ],
    },
  });
}

/** The long turn at work after its connection dropped and keeps failing to come back: the view says it reconnects. */
export function sessionReconnectingScene(): Drawing {
  return sessionDrawing(scenarios.busy, { inspector: true }, { stream: "drops" });
}

/** A turn the agent hasn't started: the follow stays silent past the view's connect timeout, so the strip says so with Try again. */
export function sessionNotStartedScene(): Drawing {
  return sessionDrawing(scenarios["waiting-for-sandbox"], { inspector: true }, { stream: "held" });
}

/**
 * The session view over the long turn with auto-approve armed for it: the
 * strip above the composer says so and offers the way off.
 */
export function sessionAutoApproveScene(): Drawing {
  const busy = scenarios.busy;
  const runs = busy.runs.map((run) => {
    const armed = clone(RunSchema, run);
    armed.spec!.autoApproveAll = true;
    return armed;
  });
  return sessionDrawing({ ...busy, runs }, { inspector: true });
}

/**
 * The session view over the finished scenario after the agent's author
 * saved a newer version: the conversation keeps the one it started on, and
 * the strip above the composer offers the move.
 */
export function sessionAgentVersionScene(): Drawing {
  const finished = scenarios.finished;
  const session = clone(SessionSchema, finished.session!);
  session.status ??= create(SessionStatusSchema);
  session.status.agentId = "agt_00000000000000000000000001";
  session.status.agentVersionHash = "1a2b3c".repeat(10) + "1a2b";
  const agent = samples.agent({ name: "Billing fixer", slug: "billing-fixer" });
  agent.status = create(AgentStatusSchema, { versionHash: "4d5e6f".repeat(10) + "4d5e" });
  return sessionDrawing({ ...finished, session }, { inspector: true }, { agent });
}
