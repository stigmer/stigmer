"use client";

/**
 * "Make a test case" on a run, opened under its scores: the person says
 * what a good answer does, Saves, and can run the test at once.
 *
 * Writing: "What should a good answer do?" (required) becomes the case's
 * PASS line (`pass_when`); "What went wrong", prefilled from the person's
 * own thumbs-down note or else the AI judge's failing reason, its FAIL line
 * (`fail_when`). What goes with the test is listed: the files sent in the
 * conversation so far and the turns before this one.
 *
 * Saving (`eval.addCaseFromRun`): the case joins the cases of the agent
 * the conversation ran (its evals, which the server makes on the first
 * save). It is named the way the server suggests, from the conversation's
 * title, else the request, a name the agent's cases hold already taking
 * "-2", "-3"…, so the panel knows the case it made, and is called by the
 * title in words ("Saved to this agent's cases as Overall Budget Status
 * Check"; stigmer/stigmer#3741). Who may save is asked before Save is
 * offered, and Save waits for the answer (an act, so the check fails
 * closed): `can_edit` on the agent; a refusal is said as who may do it,
 * never the raw error, and a check that could not be made says so. The
 * agent's viewers in its organization see the conversation, and the panel
 * says so above Save.
 *
 * Download only: a conversation that ran no agent has no agent's cases to
 * join, and one in another organization than its agent's (a customer
 * organization's conversation with a parent's shared agent) never joins
 * them. There the panel says why and offers the download alone.
 *
 * Running (after a save): "Run it now" starts an eval run of that one
 * case (`case_glob` is the case's name) from the agent's own cases at
 * their current version, on the agent's current version, the case's own
 * number of tries (three by default), with a $2 cost limit; it is offered
 * to the agent's editors
 * (`can_edit` on the agent), and anyone else reads who can run it. The
 * tries fill in as they finish (`useEvalRun` polls), then the verdict
 * shows in place: passed or failed, and each try's reason. While it runs,
 * one mark per try fills as each finishes, with the cost so far. A run
 * that can no longer be read says so, in place of its progress. Where the
 * host has routes for them, "See the run" opens the eval run and each try
 * opens its conversation (stigmer/stigmer#3690); without them the words
 * stay words.
 *
 * Reopening (stigmer/stigmer#3690, the answer remembers its test): given
 * the test the server says was made from this answer (`existing`, read by
 * `eval.listCasesBySession`), the panel opens on that test and its newest
 * eval run, never on a blank form, after a reload or on another device.
 * The PASS and FAIL lines live in the test's own files, so they show only
 * in the session that wrote them; a reopened test shows its result and
 * each try's reason. The FAIL row shows only when the person wrote one:
 * with none, the server writes a FAIL line only from the run's own reasons,
 * which the panel cannot see, so it claims none (stigmer/stigmer#3786).
 *
 * "Download as a folder" stays, as a quiet link, for tests kept in git
 * (the only act where a test cannot be saved): it downloads the same case
 * (`eval.buildCaseFromRun`) with both sentences and lists what the case
 * leaves out.
 *
 * Two shapes, one component (as `RunEvalsForm` is): `inline`, the panel
 * under an answer in the conversation viewer, and `dialog`, Quality's Make
 * a case pop-up, which says it in the case's words: "It was asked" and the
 * request, the case's pass line, where the FAIL line came from (another
 * member's thumbs down keeps its note, so the person says it in their own
 * words), "Saved with this agent, in its evals", what goes with the case,
 * and Download as a folder, Cancel and Save the case at its foot. A save
 * there hands the case's name to the host (`onMade`), which shows it in
 * Cases; without `onMade` the panel turns to the saved case as inline.
 *
 * Pinned by `__tests__/MakeTestCasePanel.test.tsx`; the pure rules by
 * `__tests__/test-case-view.test.ts`. All visual properties flow through
 * `--stgm-*` tokens.
 */

import { useState, type FormEvent } from "react";
import { create } from "@bufbuild/protobuf";
import {
  AddEvalCaseFromRunRequestSchema,
  BuildEvalCaseFromRunRequestSchema,
  type SessionEvalCase,
} from "@stigmer/apis/ai/stigmer/agentic/eval/v1/io_pb";
import { StigmerError } from "@stigmer/client";
import { cn } from "@stigmer/design-tokens";
import { useStigmer } from "@stigmer/react-core";
import { toError, useFetch } from "@stigmer/react-core/internal";
import { useEvalRun } from "../eval-run/useEvalRun.js";
import { formatUsd } from "../eval-run/eval-view.js";
import { useStartEvalRun } from "../eval-run/useStartEvalRun.js";
import { useFile } from "../file/useFile.js";
import { useCheckPermission } from "../grant/useCheckPermission.js";
import { downloadBinaryFile } from "../internal/download.js";
import { UNSTYLED_LIST } from "../internal/element-resets.js";
import { Button } from "../button/Button.js";
import { caseChangeMessageOf } from "../agent/quality/case-words.js";
import { Field, FieldError, SaveButton, TextArea } from "../internal/form/index.js";
import {
  caseNameAttempt,
  defaultCaseNameOf,
  caseRunViewOf,
  downloadOnlyReason,
  MAX_SENTENCE,
  oneLine,
  RUN_IT_NOW_MAX_COST_USD,
  runRefusalText,
  saveRefusalText,
  testNameOf,
  tryMarksLabel,
  tryMarksOf,
  type CaseRunView,
  type TryMark,
  type WentWrong,
} from "./test-case-view.js";

/** How many taken names a save steps past before it says the name is taken. */
const MAX_NAME_ATTEMPTS = 5;

/** Props for {@link MakeTestCasePanel}. */
export interface MakeTestCasePanelProps {
  /** The run the case is made from. */
  readonly runId: string;
  /** The run's organization: the case joins its agent's cases only when this is the agent's organization. */
  readonly org: string;
  /** What the person asked in the run: the case's name comes from it. */
  readonly request: string;
  /** The agent the run ran; empty for the default assistant. */
  readonly agentId: string;
  /** The files sent in the conversation up to the run. */
  readonly fileIds: readonly string[];
  /** How many turns came before the run. */
  readonly earlierTurns: number;
  /** What went wrong, to prefill the FAIL sentence; `null` when nothing says. */
  readonly wentWrong: WentWrong | null;
  /** The conversation's title: the case is named after it, and called by it. Empty falls back to the request. */
  readonly title?: string;
  /** The test the server says was made from this answer: the panel opens on it, never on a blank form. */
  readonly existing?: SessionEvalCase;
  /** Called once a test is saved, so the thread reads its tests again. */
  readonly onSaved?: () => void;
  /** Called once a run of the test starts, so the thread reads its tests again. */
  readonly onStarted?: () => void;
  /** Opens an eval run in the host; without it "See the run" stays words. */
  readonly onOpenEvalRun?: (agentId: string, evalRunId: string) => void;
  /** Opens a run in the host; without it each try stays words. */
  readonly onNavigateToRun?: (runId: string) => void;
  /**
   * The panel's shape: `inline` under an answer, or `dialog` in Quality's
   * Make a case pop-up (the module header).
   * @default "inline"
   */
  readonly variant?: "inline" | "dialog";
  /** In the dialog, whether someone else marked this answer down: their note stays theirs, so the FAIL line is the person's own words. */
  readonly othersThumbsDown?: boolean;
  /** In the dialog, closes it unsaved. */
  readonly onCancel?: () => void;
  /** In the dialog, called with the case's name once it is saved; the host shows it in Cases. */
  readonly onMade?: (caseName: string) => void;
}

/**
 * A case the panel saved or reopened: its name among the agent's cases;
 * its PASS and FAIL lines only in the session that wrote them (empty once
 * reopened, since they live in the test's own files).
 */
interface SavedCase {
  readonly caseName: string;
  readonly pass: string;
  readonly fail: string;
}

/** Makes a test case from a run, saves it, and runs it; or reopens the one made from it (the module header). */
export function MakeTestCasePanel(props: MakeTestCasePanelProps) {
  const { existing, variant = "inline" } = props;
  const [saved, setSaved] = useState<SavedCase | null>(() =>
    existing === undefined
      ? null
      : { caseName: existing.caseName, pass: "", fail: "" },
  );
  return (
    <section
      aria-label={saved === null ? (variant === "dialog" ? "Make a case" : "Make a test case") : "The test"}
      className={cn(
        "stg:flex stg:w-full stg:min-w-0 stg:flex-col stg:gap-4 stg:text-sm stg:text-foreground",
        variant === "inline" && "stg:rounded-md stg:border stg:border-border stg:p-4",
      )}
    >
      {saved === null ? (
        <WriteTheCase
          {...props}
          onSaved={(made) => {
            props.onSaved?.();
            if (variant === "dialog" && props.onMade !== undefined) props.onMade(made.caseName);
            else setSaved(made);
          }}
        />
      ) : (
        <RunTheCase
          org={props.org}
          agentId={props.agentId}
          saved={saved}
          title={props.title ?? ""}
          initialEvalRunId={existing?.caseName === saved.caseName ? existing.latestEvalRunId : ""}
          onStarted={props.onStarted}
          onOpenEvalRun={props.onOpenEvalRun}
          onNavigateToRun={props.onNavigateToRun}
        />
      )}
    </section>
  );
}

/** The agent a run ran, read once: its slug names it, its organization decides whether a test may join its cases. */
function useRunAgent(agentId: string): { readonly slug: string; readonly org: string; readonly isLoading: boolean } {
  const stigmer = useStigmer();
  const { data, isLoading } = useFetch(
    agentId !== "" ? async () => stigmer.agent.get(agentId) : null,
    [agentId, stigmer],
    null,
    { cacheKey: agentId !== "" ? `agent:${agentId}` : undefined },
  );
  return { slug: data?.metadata?.slug ?? "", org: data?.metadata?.org ?? "", isLoading: agentId !== "" && isLoading };
}

function WriteTheCase({
  runId,
  org,
  request,
  agentId,
  fileIds,
  earlierTurns,
  wentWrong,
  title = "",
  onSaved,
  variant = "inline",
  othersThumbsDown = false,
  onCancel,
}: Omit<MakeTestCasePanelProps, "onSaved"> & { readonly onSaved: (saved: SavedCase) => void }) {
  const dialog = variant === "dialog";
  const stigmer = useStigmer();
  const agent = useRunAgent(agentId);
  const [pass, setPass] = useState("");
  // What went wrong follows the note or the judge, which may still be read
  // as the panel opens, until the person types in it; then it is theirs.
  const [typedFail, setFail] = useState<string | null>(null);
  // The pop-up starts it as a sentence, as its pass line is one; the inline
  // panel keeps the words as they came.
  const prefill = wentWrong?.text ?? "";
  const fail = typedFail ?? (dialog ? `${prefill.charAt(0).toUpperCase()}${prefill.slice(1)}` : prefill);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [downloaded, setDownloaded] = useState<{ readonly name: string; readonly notes: readonly string[] } | null>(null);

  const agentName = agent.slug !== "" ? agent.slug : "the agent";
  // Where the test cannot join the agent's cases, the download is the one act.
  const downloadOnly = agent.isLoading ? null : downloadOnlyReason(agentId, org, agent.org);
  // Saving is an act: Save waits for the server's yes, and a check that fails refuses.
  const check = useCheckPermission(
    agentId !== "" && !agent.isLoading && downloadOnly === null ? { kind: "agent", id: agentId } : null,
    "can_edit",
    { fail: "closed" },
  );
  const asking = agent.isLoading || (downloadOnly === null && check.isLoading);
  const checkFailed = downloadOnly === null && !asking && check.error !== null;
  const refusedUpfront =
    downloadOnly !== null || asking || checkFailed || check.allowed === true
      ? null
      : `Only editors of ${agentName} can add tests to it.`;

  const passLine = oneLine(pass);
  const failLine = oneLine(fail);
  const baseName = defaultCaseNameOf(title, request);
  const canSave = passLine !== "" && downloadOnly === null && !asking && check.allowed === true && !busy;

  const onSave = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!canSave) return;
    setBusy(true);
    setError(null);
    try {
      for (let attempt = 0; attempt < MAX_NAME_ATTEMPTS; attempt++) {
        const caseName = caseNameAttempt(baseName, attempt);
        try {
          await stigmer.eval.addCaseFromRun(
            create(AddEvalCaseFromRunRequestSchema, {
              runId,
              caseName,
              passWhen: passLine,
              failWhen: failLine,
              message: caseChangeMessageOf({ act: "added", caseName, conversation: title }),
            }),
          );
          onSaved({ caseName, pass: passLine, fail: failLine });
          return;
        } catch (caught) {
          const failure = toError(caught);
          const taken = failure instanceof StigmerError && failure.code === "already-exists";
          if (!taken || attempt === MAX_NAME_ATTEMPTS - 1) throw failure;
        }
      }
    } catch (caught) {
      setError(saveRefusalText(toError(caught), agentName));
    } finally {
      setBusy(false);
    }
  };

  const onDownload = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const built = await stigmer.eval.buildCaseFromRun(
        create(BuildEvalCaseFromRunRequestSchema, { runId, passWhen: passLine, failWhen: failLine }),
      );
      downloadBinaryFile(built.artifact, `${built.caseName}.zip`, "application/zip");
      setDownloaded({ name: built.caseName, notes: built.notes });
    } catch (caught) {
      setError(`The case could not be downloaded: ${toError(caught).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="stg:flex stg:flex-col stg:gap-4" onSubmit={(event) => void onSave(event)} noValidate>
      {dialog ? (
        <div className="stg:flex stg:flex-col stg:gap-1">
          <p className="stg:m-0 stg:text-xs stg:font-medium stg:text-muted-foreground">It was asked</p>
          <p className="stg:m-0 stg:whitespace-pre-wrap stg:break-words">{request}</p>
        </div>
      ) : (
        <div className="stg:flex stg:flex-col stg:gap-1">
          <h3 className="stg:m-0 stg:text-base stg:font-semibold">Make a test from this answer</h3>
          <p className="stg:text-muted-foreground">
            The test sends the same request, with the conversation before it and its files, and grades the answer
            against what you write here.
          </p>
        </div>
      )}

      <Field
        label="What should a good answer do?"
        hint={dialog ? "This is the case\u2019s pass line. One sentence is enough." : "This is the test's pass line. One sentence is enough."}
      >
        <TextArea
          rows={2}
          required
          maxLength={MAX_SENTENCE}
          value={pass}
          placeholder={
            dialog
              ? "For example: gives the total, and says where each number came from."
              : "For example: writes the variance report as a file, with every account over 10% flagged."
          }
          onChange={(event) => setPass(event.target.value)}
        />
      </Field>

      <Field
        label="What went wrong"
        optional
        hint={dialog ? wentWrongHintOf(wentWrong, othersThumbsDown) : wentWrong?.from === "note"
            ? "From your note. The test fails an answer that does this again."
            : wentWrong?.from === "judge"
              ? "From the AI judge. The test fails an answer that does this again."
              : "The test fails an answer that does this again."
        }
      >
        <TextArea
          rows={2}
          maxLength={MAX_SENTENCE}
          value={fail}
          {...(dialog ? { placeholder: "For example: it left one of them out." } : {})}
          onChange={(event) => setFail(event.target.value)}
        />
      </Field>

      {dialog ? (
        downloadOnly !== null ? (
          <p className="stg:m-0 stg:text-sm">{downloadOnly}</p>
        ) : (
          <div className="stg:flex stg:flex-col stg:gap-1 stg:rounded-md stg:border stg:border-border stg:p-3">
            <p className="stg:m-0">Saved with this agent, in its evals</p>
            <p className="stg:m-0">
              Goes with the case:{" "}
              <span className="stg:text-muted-foreground">
                {goesWithWordsOf(fileIds.length, earlierTurns)} Everyone who can read the cases will see them.
              </span>
            </p>
          </div>
        )
      ) : (
        <GoesWithTheTest fileIds={fileIds} earlierTurns={earlierTurns} />
      )}

      {dialog ? null : downloadOnly !== null ? (
        <p className="stg:text-sm">{downloadOnly}</p>
      ) : (
        <div className="stg:flex stg:flex-col stg:gap-0.5">
          <span className="stg:font-medium">Saved to</span>
          <p>
            This agent&apos;s cases. Later tests from {agentName}&apos;s conversations join them.
          </p>
          <p className="stg:text-xs stg:text-muted-foreground">
            Everyone in this organization who can view {agentName} will see this conversation.
          </p>
        </div>
      )}

      {refusedUpfront !== null && <p className="stg:text-sm">{refusedUpfront}</p>}
      {checkFailed && (
        <FieldError>
          Who may save here could not be checked: {check.error?.message}{" "}
          <Button type="button" variant="ghost" size="xs" onClick={check.refetch}>
            Try again
          </Button>
        </FieldError>
      )}
      {error !== null && <FieldError>{error}</FieldError>}

      {dialog ? (
        <div className="stg:sticky stg:bottom-0 stg:-mx-6 stg:flex stg:flex-wrap stg:items-center stg:gap-2 stg:border-t stg:border-border stg:bg-popover stg:px-6 stg:py-3">
          <Button type="button" variant="ghost" size="xs" disabled={busy} onClick={() => void onDownload()}>
            Download as a folder
          </Button>
          <span className="stg:flex-1" />
          {onCancel !== undefined && (
            <Button type="button" variant="outline" onClick={onCancel}>
              Cancel
            </Button>
          )}
          {downloadOnly === null && <SaveButton saving={busy} saved={false} label="Save the case" disabled={!canSave} />}
        </div>
      ) : downloadOnly !== null ? (
        <div>
          <Button type="button" variant="outline" disabled={busy} onClick={() => void onDownload()}>
            Download as a folder
          </Button>
        </div>
      ) : (
        <div className="stg:flex stg:flex-wrap stg:items-center stg:gap-4">
          {/* The kit's one Save: "Saving…" held until the write answers; the
              panel then turns to the saved case, which says "Saved". */}
          <SaveButton saving={busy} saved={false} label="Save the test" disabled={!canSave} />
          {passLine === "" && (
            <span className="stg:text-xs stg:text-muted-foreground">Write what a good answer does to save.</span>
          )}
          <span className="stg:flex-1" />
          <span className="stg:text-xs stg:text-muted-foreground">
            Keep tests in git?{" "}
            <Button type="button" variant="ghost" size="xs" disabled={busy} onClick={() => void onDownload()}>
              Download as a folder
            </Button>{" "}
            and add it to your evals/ folder.
          </span>
        </div>
      )}

      {downloaded !== null && (
        <div className="stg:flex stg:flex-col stg:gap-1 stg:text-xs stg:text-muted-foreground">
          <p role="status">
            Downloaded {downloaded.name}.zip. Unzip it into your evals/ folder, then push the folder.
          </p>
          {downloaded.notes.length > 0 && (
            <ul aria-label="What the case leaves out" className={cn(UNSTYLED_LIST, "stg:flex stg:flex-col stg:gap-0.5")}>
              {downloaded.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </form>
  );
}

/** Where Make a case's FAIL line came from, and that the case fails an answer that does it again. */
export function wentWrongHintOf(wentWrong: WentWrong | null, othersThumbsDown: boolean): string {
  const from =
    wentWrong?.from === "note"
      ? "From your note."
      : wentWrong?.from === "judge"
        ? "From the AI judge."
        : othersThumbsDown
          ? "Someone marked this down. Their note stays with them, so say what went wrong in your own words."
          : "Say what went wrong in your own words.";
  return `${from} The case fails an answer that does this again.`;
}

/** What goes with a case made from an answer, in words: "the question, its files and the turns before it." */
export function goesWithWordsOf(files: number, earlierTurns: number): string {
  const parts = ["the question"];
  if (files > 0) parts.push(files === 1 ? "its file" : "its files");
  if (earlierTurns > 0) parts.push("the turns before it");
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
  return `${list}.`;
}

/** The files and earlier turns that go with the test. */
function GoesWithTheTest({ fileIds, earlierTurns }: { readonly fileIds: readonly string[]; readonly earlierTurns: number }) {
  if (fileIds.length === 0 && earlierTurns === 0) return null;
  return (
    <div className="stg:flex stg:flex-col stg:gap-1">
      <span className="stg:font-medium">Goes with the test</span>
      <ul aria-label="Goes with the test" className={cn(UNSTYLED_LIST, "stg:flex stg:flex-wrap stg:gap-2")}>
        {fileIds.map((fileId) => (
          <FileChip key={fileId} fileId={fileId} />
        ))}
        {earlierTurns > 0 && (
          <li className="stg:rounded-md stg:border stg:border-border stg:bg-muted stg:px-2 stg:py-1 stg:text-xs">
            The conversation before this answer: {earlierTurns === 1 ? "1 message" : `${earlierTurns} messages`}
          </li>
        )}
      </ul>
    </div>
  );
}

function FileChip({ fileId }: { readonly fileId: string }) {
  const { file } = useFile(fileId);
  return (
    <li className="stg:rounded-md stg:border stg:border-border stg:bg-muted stg:px-2 stg:py-1 stg:text-xs">
      {file?.spec?.filename || "A file sent in the conversation"}
    </li>
  );
}

function RunTheCase({
  org,
  agentId,
  saved,
  title,
  initialEvalRunId,
  onStarted,
  onOpenEvalRun,
  onNavigateToRun,
}: {
  readonly org: string;
  readonly agentId: string;
  readonly saved: SavedCase;
  readonly title: string;
  /** The test's newest eval run when the panel reopens it; empty for none. */
  readonly initialEvalRunId: string;
  readonly onStarted?: () => void;
  readonly onOpenEvalRun?: (agentId: string, evalRunId: string) => void;
  readonly onNavigateToRun?: (runId: string) => void;
}) {
  const [evalRunId, setEvalRunId] = useState(initialEvalRunId);
  const { agentName, mayRun, isStarting, refusal, run } = useStartTest(org, agentId, saved, (started) => {
    setEvalRunId(started);
    onStarted?.();
  });
  const { evalRun, error: readError } = useEvalRun(evalRunId);
  const view: CaseRunView | null = evalRun !== null && evalRunId !== "" ? caseRunViewOf(evalRun, saved.caseName) : null;
  const seeTheRun =
    onOpenEvalRun !== undefined && agentId !== "" && evalRunId !== "" ? () => onOpenEvalRun(agentId, evalRunId) : undefined;
  const onRun = run;

  return (
    <div className="stg:flex stg:flex-col stg:gap-4">
      <h3 className="stg:m-0 stg:text-base stg:font-semibold">
        Saved to this agent&apos;s cases as {testNameOf(title, saved.caseName)}
      </h3>
      {saved.pass !== "" && (
        <dl className="stg:m-0 stg:grid stg:grid-cols-[4rem_minmax(0,1fr)] stg:gap-x-3 stg:gap-y-1 stg:rounded-md stg:border stg:border-border stg:p-3">
          <dt className="stg:font-semibold">PASS</dt>
          <dd className="stg:m-0 stg:min-w-0 stg:break-words">{saved.pass}</dd>
          {saved.fail !== "" && (
            <>
              <dt className="stg:font-semibold">FAIL</dt>
              <dd className="stg:m-0 stg:min-w-0 stg:break-words">{saved.fail}</dd>
            </>
          )}
        </dl>
      )}

      {evalRunId !== "" && readError !== null && (view === null || view.kind === "running") ? (
        <FieldError>
          The test's run could not be read: {readError.message}. It shows in {agentName}'s Quality tab, under Runs.
        </FieldError>
      ) : view === null || view.kind === "running" ? (
        evalRunId === "" ? (
          mayRun.allowed ? (
            <div className="stg:flex stg:flex-wrap stg:items-center stg:gap-4">
              <Button disabled={isStarting} onClick={() => void onRun()}>
                {isStarting ? "Starting…" : "Run it now"}
              </Button>
              <span className="stg:text-xs stg:text-muted-foreground">
                Runs this test on {agentName} as it is now, on your organization's model key, up to $
                {RUN_IT_NOW_MAX_COST_USD}.
              </span>
            </div>
          ) : mayRun.isLoading ? null : (
            <p className="stg:text-muted-foreground">An editor of {agentName} can run it from the agent's Quality tab, under Cases.</p>
          )
        ) : (
          <div role="status" aria-live="polite" className="stg:flex stg:flex-col stg:gap-2">
            <div className="stg:flex stg:flex-wrap stg:items-center stg:gap-3">
              <TryMarks marks={tryMarksOf(view?.tries ?? [], view?.total ?? 0)} />
              <span className="stg:font-medium">
                {view === null || view.finished === 0
                  ? "Running: starting the first try"
                  : `Running: ${view.finished} of ${view.total} tries done`}
              </span>
              <span className="stg:ml-auto stg:text-xs stg:text-muted-foreground">
                {formatUsd(evalRun?.status?.costUsd ?? 0)} so far
              </span>
            </div>
            <p className="stg:text-xs stg:text-muted-foreground">
              You can leave or reload this page. The result stays under this answer.
            </p>
          </div>
        )
      ) : view.kind === "not-run" ? (
        <FieldError>The test did not run: {view.reason}</FieldError>
      ) : (
        <div className="stg:flex stg:flex-col stg:gap-2">
          <p role="status" className="stg:text-base stg:font-semibold">
            {view.passed
              ? `Passed on ${view.passedTries} of ${view.total} tries`
              : `Failed on ${view.total - view.passedTries} of ${view.total} tries`}
          </p>
          <ul aria-label="Tries" className={cn(UNSTYLED_LIST, "stg:flex stg:flex-col stg:rounded-md stg:border stg:border-border")}>
            {view.tries.map((entry) => (
              <li
                key={entry.index}
                className="stg:grid stg:grid-cols-[4rem_minmax(0,1fr)] stg:items-start stg:gap-x-3 stg:gap-y-1 stg:sm:grid-cols-[4rem_6rem_minmax(0,1fr)] stg:border-t stg:border-border stg:px-3 stg:py-2 stg:first:border-t-0"
              >
                {onNavigateToRun !== undefined && entry.runId !== "" ? (
                  <button
                    type="button"
                    onClick={() => onNavigateToRun(entry.runId)}
                    className={cn(QUIET_LINK_CLASSES, "stg:self-start stg:justify-self-start stg:text-muted-foreground")}
                  >
                    Try {entry.index}
                  </button>
                ) : (
                  <span className="stg:text-muted-foreground">Try {entry.index}</span>
                )}
                <span className="stg:font-semibold">{verdictLabel(entry.verdict)}</span>
                <span className="stg:min-w-0 stg:break-words stg:col-span-2 stg:sm:col-span-1">{entry.why}</span>
              </li>
            ))}
          </ul>
          <div className="stg:flex stg:flex-wrap stg:items-center stg:gap-4">
            {mayRun.allowed && (
              <Button variant="outline" disabled={isStarting} onClick={() => void onRun()}>
                Run it again
              </Button>
            )}
            {seeTheRun !== undefined ? (
              <button type="button" onClick={seeTheRun} className={cn(QUIET_LINK_CLASSES, "stg:text-xs")}>
                See the run
              </button>
            ) : (
              <span className="stg:text-xs stg:text-muted-foreground">It also shows in {agentName}'s Quality tab, under Runs.</span>
            )}
          </div>
        </div>
      )}
      {refusal !== null && <FieldError>{refusal}</FieldError>}
    </div>
  );
}

/** Which saved test a run starts: its case's name among the agent's cases. */
export interface TestToRun {
  readonly caseName: string;
}

/** What {@link useStartTest} answers. */
export interface StartTest {
  /** The agent's slug, or "the agent" while it is read. */
  readonly agentName: string;
  /** Whether the viewer may run the agent's tests (`can_edit` on the agent), asked before the act is offered. */
  readonly mayRun: { readonly allowed: boolean; readonly isLoading: boolean };
  readonly isStarting: boolean;
  /** Why the last start was refused, in words; `null` when it was not. */
  readonly refusal: string | null;
  /** Starts an eval run of the one case on the agent as it is now, the case's own tries, up to $2. */
  readonly run: () => Promise<void>;
}

/**
 * "Run it now" and "Run it again", shared by the panel and the answer's
 * test line (RunScores.tsx): one eval run of the test's one case
 * (`case_glob` is its name) from the agent's own cases at their current
 * version, on the run's agent, offered to the agent's editors, refused in
 * words. `onStarted` gets the new eval run's id.
 */
export function useStartTest(
  org: string,
  agentId: string,
  test: TestToRun,
  onStarted: (evalRunId: string) => void,
): StartTest {
  const agent = useRunAgent(agentId);
  const mayRun = useCheckPermission(agentId !== "" ? { kind: "agent", id: agentId } : null, "can_edit", {
    fail: "closed",
  });
  const { start, isStarting } = useStartEvalRun();
  const [refusal, setRefusal] = useState<string | null>(null);
  const run = async (): Promise<void> => {
    setRefusal(null);
    try {
      const started = await start({
        name: "",
        org,
        agentId,
        cases: [{ agentEvals: {} }],
        caseGlob: test.caseName,
        maxCostUsd: RUN_IT_NOW_MAX_COST_USD,
      });
      onStarted(started.metadata?.id ?? "");
    } catch (caught) {
      setRefusal(runRefusalText(toError(caught), agent.slug !== "" ? agent.slug : "this agent"));
    }
  };
  return {
    agentName: agent.slug !== "" ? agent.slug : "the agent",
    mayRun: { allowed: mayRun.allowed === true, isLoading: mayRun.isLoading },
    isStarting,
    refusal,
    run,
  };
}

/**
 * A quiet act drawn as underlined words, as the saved note's Edit is
 * (RunScores.tsx): "See the run", a try. Exported for the answer's test
 * line, which draws the same acts.
 */
export const QUIET_LINK_CLASSES =
  "stg:text-foreground stg:underline stg:underline-offset-2 stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring";

/** A try's mark: filled once done, half-tone while it runs, a faint track before it starts. */
const TRY_MARK_CLASSES: Readonly<Record<TryMark, string>> = {
  done: "stg:bg-foreground",
  running: "stg:bg-muted-foreground",
  waiting: "stg:bg-border",
};

/** One mark per try while a test runs, filled as each finishes, read out as words. */
export function TryMarks({ marks }: { readonly marks: readonly TryMark[] }) {
  if (marks.length === 0) return null;
  return (
    <div role="img" aria-label={tryMarksLabel(marks)} className="stg:flex stg:gap-1">
      {marks.map((mark, at) => (
        <span
          // The marks are positional: the nth try's mark.
          key={at}
          className={cn("stg:h-1.5 stg:w-5 stg:rounded-full", TRY_MARK_CLASSES[mark])}
        />
      ))}
    </div>
  );
}

function verdictLabel(verdict: string): string {
  return verdict.charAt(0).toUpperCase() + verdict.slice(1);
}
