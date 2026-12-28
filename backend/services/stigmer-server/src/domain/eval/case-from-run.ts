/**
 * An eval case built from a run: the one builder `buildCaseFromRun` and
 * `addCaseFromRun` share (controller.ts), so every surface that turns a bad
 * turn into a test case (the CLI, the SDK, the console) gets the same case.
 *
 * The case is the turn the run answered, in Claude Code's plugin-eval
 * format, under `<case>/`:
 *
 *   - `prompt.md` (case-files.ts `promptFile`): the turn's user message as
 *     the session recorded it (what the model was given, a channel's digest
 *     included), else the run's request, behind a frontmatter block of the
 *     case's own, so a request that opens with a `---` block of its own is
 *     still read whole as the prompt. The block's `allowed_tools` lists the built-in tools the
 *     turn used, as the graders name them (../score/eval/trace.ts
 *     `evalTraceOf`: a read of a mounted skill is `Skill`), in first-use
 *     order, with `Skill` when the case checks a skill fired and `Read`
 *     when it brings the conversation's files: a try grants an agent's
 *     Eval every built-in tool its case lists when the person running it
 *     may edit the Eval (../eval-run/try-run.ts `caseGrants`), so the
 *     builder's test may do what the answer did. MCP
 *     calls stay off the list: their mocks answer them. With nothing to
 *     list, the block is empty and the try gets the format's default;
 *   - `history.jsonl` and `case.yaml` (`context.history_file`), when the
 *     session holds turns before this one (in the log's order; for a turn
 *     that recorded no events, the runs created before it): every earlier
 *     run, superseded ones included, because the runner resumes a session as the model saw
 *     it (`RunSpec.supersedes_run_id` is display-only). Each turn is written
 *     by the graders' own transcript writer (../score/eval/trace.ts
 *     `evalTraceOf`), so a history reads as an eval run's trace does; a
 *     tool call that never returned is written with an empty answer;
 *   - `mocks/<server>/<tool>.md`: a fixed stand-in for each MCP tool the
 *     run called, under the server name the turn gave it (an agent's own
 *     server by its name, a plugin's as `plugin_<plugin>_<server>`), the
 *     name an eval run resolves a pushed eval's mocks by; its body is the
 *     recorded answer, `error: true` when the call failed. A tool answered
 *     differently on later calls keeps its first answer. The platform's
 *     own servers (named `stigmer…`, a name no agent may take) get no mock:
 *     they are not the agent's to stand in for;
 *   - `mocks/<server>/_tools.json`, the server's tools as the model was
 *     offered them in the turn (a `tools/list` result holding each mocked
 *     tool's description and input schema), read from the turn's
 *     `stigmer.mcp.tool_definition` events, one per server and tool a run
 *     called. An eval run's stand-in offers the model those definitions, so
 *     the replay is shown the tool the run was shown; a mocked tool with no
 *     definition is offered a generic description and an input schema that
 *     accepts anything, as before definitions were recorded. A case's file
 *     replaces its suite's `_tools.json` for that server whole (the format
 *     merges a case's mocks over its suite's file by file), so a case added
 *     to an eval ({@link CaseFromRunInput.suiteText}) also lists the tools
 *     the eval's own `mocks/<server>/_tools.json` holds, the turn's
 *     definitions winning per tool, and a tool the suite defines is not
 *     noted as undefined;
 *   - `files/<name>`, with `context.add_dirs: [files]` in `case.yaml`:
 *     the files the conversation was sent, this turn's and the earlier
 *     turns' the history replays, so a try reads the ledger the run read.
 *     Each is read as its File's own viewer reads it (CaseFromRunInput
 *     `files`), smallest first, until {@link MAX_CASE_INPUT_BYTES} are
 *     kept, then the largest left out while the case's zip would pass
 *     {@link MAX_CASE_ARCHIVE_BYTES}; a file left out for its size is
 *     named in a note, and files gone or not the caller's to read are
 *     counted in one, never named. A second file of one name gains
 *     " (2)" before its extension. A try sees them as files the case
 *     brings, under `.stigmer/inputs/files/`, not as files sent with the
 *     message: an image is a path, not shown inline;
 *   - `graders/criteria.md` (case-files.ts `criteriaFile`): an `llm` rubric
 *     whose PASS line is the caller's sentence of what a good answer does
 *     (a line to fill in when they gave none) and whose FAIL line names
 *     what went wrong: the caller's own sentence, else the first failing
 *     reason of the run's AI judge, else of its eval run, else the
 *     caller's own thumbs-down note. When none says, the rubric has no
 *     FAIL line: the judge is handed the rubric as text, so a PASS line
 *     alone is a whole rubric. It is never a verdict;
 *   - `graders/skill-fired.md`, when the caller names a skill the run
 *     should have read: a `tool_used: Skill` check, by the skill's bare or
 *     plugin-qualified name;
 *   - `graders/file-written-<n>.md`, one per file the answer wrote with a
 *     file tool: a `file_exists` check by the file's path in the workspace
 *     ({@link writtenFilesOf}), so "the file was written" never rests on
 *     what the reply says. A file a try's record of created files could not
 *     hold (one in the outputs folder, or gone by the turn's end) gets
 *     none, since its check would fail every try; nor does a file only a
 *     shell command made. What was gone is read from the run's own file
 *     record, or from its commands' text when it kept none (file review
 *     was off for the conversation).
 *
 * Every way the case differs from the run is a note: an answer kept from
 * the first of several, an answer longer than the session keeps inline,
 * a platform tool, a name no mock file can hold, a call that never
 * returned, a mocked tool the turn recorded no definition of (a turn
 * recorded before definitions were) or whose input schema was too large
 * to record, a file left out, a written file the case does not check, a
 * history the conversation's own engine cannot resume
 * (`@stigmer/plugin-package` `EVAL_ENGINE_UNSUPPORTED_FEATURES`). A note
 * names things as the person knows them, never by an id.
 *
 * Proven by __tests__/case-from-run.test.ts: each part over a run's stored
 * events, and every case it builds loads through the library's
 * `readEvalFolder` with no finding.
 */
import { createHash } from "node:crypto";
import { posix } from "node:path";

import { create, type JsonObject } from "@bufbuild/protobuf";
import { timestampMs } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError } from "@connectrpc/connect";

import { parseToolsList, type SavedTool } from "@stigmer/eval-runtime";
import {
  EVAL_ENGINE_UNSUPPORTED_FEATURES,
  EVAL_MAX_GRADERS,
  globError,
  isToolNameSegment,
  suggestCaseName as suggestCaseNameFrom,
  type EvalEngine,
} from "@stigmer/plugin-package";
import { isClaudeTool } from "@stigmer/tool-vocabulary";
import { EvalCaseArchiveSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/io_pb";
import type { EvalCaseArchive } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/io_pb";
import { RunSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import type { Run } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import { SessionSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/api_pb";
import { Harness } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import type { SessionEvent, StigmerMcpToolDefinitionEvent } from "@stigmer/apis/ai/stigmer/agentic/session/v1/event_pb";
import type { Score } from "@stigmer/apis/ai/stigmer/agentic/score/v1/api_pb";
import { CriterionResult, ScoreSource } from "@stigmer/apis/ai/stigmer/agentic/score/v1/enum_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import type { ToolUse } from "@stigmer/session-log";

import { writeArchive } from "../../archive/write.js";
import type { ArchiveFile } from "../../archive/write.js";
import type { Logger } from "../../boot/logger.js";
import { ResourceNotFoundError } from "../../store/interface.js";
import type { Store } from "../../store/interface.js";
import { AUTO_CREATED_SESSION_SUBJECT } from "../run/create-steps.js";
import { toolApprovalCategory } from "../run/approval/tool-category.js";
import { sessionIdOf } from "../run/target.js";
import { EVAL_METRIC, FEEDBACK_METRIC, JUDGE_METRIC } from "../score/constants.js";
import { EVAL_ENGINES } from "../eval-run/matrix.js";
import { evalTraceOf, filesLeftBy, pathArgumentOf } from "../score/eval/trace.js";
import { listRunScores } from "../score/queries.js";
import { toolUsesOf, turnOfTranscript } from "../score/turn.js";
import { readSessionEvents } from "../session/events/run-events.js";
import type { RunTranscript } from "../session/events/run-events.js";
import { invalidArgumentError } from "../../pipeline/errors.js";
import { CASE_RUBRIC_GRADER, criteriaFile, oneLine, promptFile } from "./case-files.js";
import { MAX_CASE_ARCHIVE_BYTES, MAX_CASE_INPUT_BYTES, evalCaseSkillMessage, evalCaseTooLargeMessage } from "./constants.js";

/** The harnesses a recorded history resumes on, as a case's note names them. */
const RESUMING_HARNESSES = [...new Map(Object.values(EVAL_ENGINES).map((engine) => [engine.word, engine.label])).entries()]
  .filter(([word]) => !EVAL_ENGINE_UNSUPPORTED_FEATURES[word].includes("resumed conversations"))
  .map(([, label]) => `the ${label} harness`)
  .join(" or ");

/** What a case is built from. */
export interface CaseFromRunInput {
  readonly run: Run;
  /** The case's directory name; "" suggests one from the conversation's title, else the request. */
  readonly caseName: string;
  /** A skill the run should have read, "<plugin>:<skill>" as {@link caseSkillOf} reads it; "" adds no check. */
  readonly skill: string;
  /** The caller's identity: whose thumbs-down note seeds the rubric. */
  readonly callerId: string;
  /** What a good answer does, one line: the rubric's PASS line; "" leaves a line to fill in. */
  readonly passWhen: string;
  /** What went wrong, one line: the rubric's FAIL line; "" takes it from the run's scores. */
  readonly failWhen: string;
  /** Reads a file the conversation was sent, as the caller may (the module header). */
  readonly files: CaseFileReader;
  /**
   * The eval the case is added to: one of its files' text, by its path from
   * the suite's root, or undefined when it holds none. Absent when the case
   * is answered for the caller to place, whose suite the server cannot see.
   */
  readonly suiteText?: (path: string) => string | undefined;
}

/**
 * A file the conversation was sent, as the caller may read it: its name,
 * its size and a read of its bytes; `undefined` when it is gone or not the
 * caller's to read, which the case cannot tell apart without saying more
 * than the caller may know.
 */
export interface CaseInputFile {
  readonly filename: string;
  readonly sizeBytes: number;
  read(): Promise<Uint8Array>;
}

/** Looks up one of the conversation's files by its id (CaseFromRunInput `files`). */
export type CaseFileReader = (fileId: string) => Promise<CaseInputFile | undefined>;

/** The folder of a case that holds the conversation's files: the name `context.add_dirs` lists. */
export const CASE_FILES_DIR = "files";

/** The case folder: its name, its files under `<case>/`, and how it differs from the run. */
export interface BuiltCase {
  readonly caseName: string;
  readonly files: ReadonlyArray<ArchiveFile>;
  readonly notes: ReadonlyArray<string>;
}

/** The case name a request with no letters or digits gets. */
export const DEFAULT_CASE_NAME = "case-from-run";

/** The prefix of the platform's own MCP servers, which an agent may not take. */
const PLATFORM_SERVER_PREFIX = "stigmer";

/** A tool name a mock file can carry as is: no path separator, no dot, not the reserved `_server`/`_tools`. */
const MOCK_TOOL_NAME = /^[A-Za-z0-9-][A-Za-z0-9_-]*$/;

const encoder = new TextEncoder();

/** Builds the case `input.run`'s turn makes (the module header). */
export async function buildCaseFromRun(store: Store, logger: Logger, input: CaseFromRunInput): Promise<BuiltCase> {
  const { run } = input;
  const runId = run.metadata?.id ?? "";
  const sessionId = sessionIdOf(run.spec);
  const events = sessionId === "" ? [] : await readSessionEvents(store, sessionId, {});
  const turns = turnsOf(events);
  const own = turns.find((turn) => turn.runId === runId);
  const earlier = await earlierTurnsOf(store, run, turns, own);
  const turn = turnOfTranscript({ run, events: own?.events ?? [] });
  const request = turn?.userMessage?.text || run.spec?.message || "";
  const caseName = input.caseName !== "" ? input.caseName : defaultCaseName(await titleOf(store, sessionId), request);
  const notes: string[] = [];
  const harness = await harnessOf(store, sessionId);
  const used = await toolsUsedOf({ run, events: own?.events ?? [] }, harness);
  const listed = input.skill !== "" && !used.includes("Skill") ? [...used, "Skill"] : used;
  const files: ArchiveFile[] = [];
  const inputs = await inputFilesOf(
    [...earlier.flatMap(({ row }) => row.spec?.fileIds ?? []), ...(run.spec?.fileIds ?? [])],
    input.files,
    notes,
  );
  const context: string[] = [];

  if (earlier.length > 0) {
    const lines: string[] = [];
    let unanswered = 0;
    for (const previous of earlier) {
      const transcript = { run: previous.row, events: previous.turn.events };
      const trace = await evalTraceOf(transcript, traceDeps(harness));
      lines.push(...trace.traceLines);
      unanswered += toolUsesOf(turnOfTranscript(transcript)).filter((use) => use.result === undefined).length;
    }
    files.push({ path: "history.jsonl", bytes: encoder.encode(`${lines.join("\n")}\n`) });
    context.push("  history_file: history.jsonl");
    if (unanswered > 0) {
      notes.push(`${count(unanswered, "tool call")} in the conversation before this turn never returned; the history records ${unanswered === 1 ? "it" : "them"} with an empty answer`);
    }
    const engine = EVAL_ENGINES[harness];
    if (EVAL_ENGINE_UNSUPPORTED_FEATURES[engine.word].includes("resumed conversations")) {
      notes.push(`the conversation ran on the ${engine.label} harness, which cannot resume a recorded history: the case runs on ${RESUMING_HARNESSES} only`);
    }
  }

  const texts = mockFilesOf(toolUsesOf(turn), definitionsOf(own?.events ?? []), input.suiteText, notes);
  const fail = input.failWhen !== "" ? oneLine(input.failWhen) : failureOf(await listRunScores(store, logger, runId), input.callerId);
  texts.push({ path: `graders/${CASE_RUBRIC_GRADER}.md`, content: criteriaFile(oneLine(input.passWhen), { lead: RUN_FAIL_LEAD, text: fail }) });
  if (input.skill !== "") {
    texts.push({ path: "graders/skill-fired.md", content: skillFiredFile(input.skill) });
  }
  const written = writtenFilesOf(toolUsesOf(turn), filesLeftBy(run), harness, sessionId, notes);
  const checked = written.slice(0, EVAL_MAX_GRADERS - (input.skill !== "" ? 2 : 1));
  if (checked.length < written.length) {
    notes.push(`the answer wrote ${written.length} files; the case checks the first ${checked.length}, as many as a case may hold`);
  }
  texts.push(...checked.map((path, index) => ({ path: `graders/file-written-${index + 1}.md`, content: fileWrittenFile(path) })));
  files.push(...texts.map((file) => ({ path: file.path, bytes: encoder.encode(file.content) })));
  return { caseName, files: withinArchiveLimit(caseName, request, listed, files, context, inputs, notes), notes };
}

/**
 * What the graders' reader needs to read a turn the case was made from: no
 * plugin and no file, so it reads only the turn's events.
 */
function traceDeps(harness: Harness): Parameters<typeof evalTraceOf>[1] {
  return {
    pluginName: "",
    harness,
    pluginsByDigest: new Map(),
    wantedFiles: [],
    /* v8 ignore next -- @preserve: wantedFiles is empty, so the trace reads no file */
    readArtifact: () => Promise.reject(new Error("a turn read for its case reads no file")),
  };
}

/**
 * The built-in tools `transcript`'s turn called, as the graders name them
 * (`Skill` for a read of a mounted skill), each once, in first-use order:
 * the list a case's `allowed_tools` starts from (the module header).
 */
async function toolsUsedOf(transcript: RunTranscript, harness: Harness): Promise<string[]> {
  const trace = await evalTraceOf(transcript, traceDeps(harness));
  return [...new Set(trace.toolCalls.map((call) => call.name).filter(isClaudeTool))];
}

/**
 * The case's files under `<case>/`, with `prompt.md` first (listing `Read`
 * too while any of the conversation's files is kept), the conversation's
 * files and `case.yaml`, zipped no larger than {@link MAX_CASE_ARCHIVE_BYTES}: while
 * the zip is larger (files that do not compress, such as a photo or a PDF,
 * beside a long history), the largest file kept is left out with the same
 * note as a file past the budget. The download and the add read this one
 * case, so both keep the same files. A case too large with none of the
 * conversation's files is caseArchiveOf's to refuse.
 */
function withinArchiveLimit(
  caseName: string,
  request: string,
  tools: ReadonlyArray<string>,
  files: ReadonlyArray<ArchiveFile>,
  context: ReadonlyArray<string>,
  inputs: ReadonlyArray<KeptInput>,
  notes: string[],
): ArchiveFile[] {
  let kept = [...inputs];
  for (;;) {
    const lines = kept.length > 0 ? [...context, `  add_dirs:\n    - ${CASE_FILES_DIR}`] : [...context];
    const allowed = kept.length > 0 && !tools.includes("Read") ? [...tools, "Read"] : tools;
    const prompt = { path: "prompt.md", bytes: encoder.encode(promptFile(request, allowed)) };
    const all = [prompt, ...files, ...kept.map(({ path, bytes }) => ({ path, bytes }))];
    if (lines.length > 0) {
      all.push({
        path: "case.yaml",
        bytes: encoder.encode(`schema_version: "1.1"\nname: ${caseName}\ncontext:\n${lines.join("\n")}\n`),
      });
    }
    const placed = all.map((file) => ({ path: `${caseName}/${file.path}`, bytes: file.bytes }));
    if (kept.length === 0 || writeArchive(placed).length <= MAX_CASE_ARCHIVE_BYTES) return placed;
    const largest = kept.reduce((a, b) => (b.sizeBytes > a.sizeBytes ? b : a));
    kept = kept.filter((entry) => entry !== largest);
    notes.push(tooLargeNote(largest.filename, largest.sizeBytes));
  }
}

/** The note for a conversation's file the case leaves out for its size. */
function tooLargeNote(filename: string, sizeBytes: number): string {
  return `${filename} (${megabytes(sizeBytes)}) is too large to keep with the case, so the case runs without it`;
}

/** One of the conversation's files the case keeps, under `files/`, with what its notes name it by. */
interface KeptInput extends ArchiveFile {
  readonly filename: string;
  readonly sizeBytes: number;
}

/**
 * The conversation's files as the case keeps them (the module header):
 * each id once, read as the caller may, smallest first while the total
 * stays within {@link MAX_CASE_INPUT_BYTES}, under `files/` by its own
 * name. Every file left out is a note in words.
 */
async function inputFilesOf(fileIds: ReadonlyArray<string>, reader: CaseFileReader, notes: string[]): Promise<KeptInput[]> {
  const ids = [...new Set(fileIds)];
  const found = await Promise.all(ids.map(async (id) => ({ id, file: await reader(id) })));
  const missing = found.filter(({ file }) => file === undefined).length;
  const readable = found
    .flatMap(({ id, file }) => (file === undefined ? [] : [{ id, file }]))
    .map((entry, order) => ({ ...entry, order }))
    .sort((a, b) => a.file.sizeBytes - b.file.sizeBytes || a.order - b.order);
  const kept: Array<{ readonly order: number; readonly file: CaseInputFile; readonly bytes: Uint8Array }> = [];
  let total = 0;
  for (const { order, file } of readable) {
    if (total + file.sizeBytes > MAX_CASE_INPUT_BYTES) {
      notes.push(tooLargeNote(file.filename, file.sizeBytes));
      continue;
    }
    const bytes = await file.read();
    total += file.sizeBytes;
    kept.push({ order, file, bytes });
  }
  if (missing > 0) {
    notes.push(
      `${count(missing, "file")} sent in the conversation ${missing === 1 ? "is" : "are"} no longer there or not yours to read, so the case runs without ${missing === 1 ? "it" : "them"}`,
    );
  }
  const taken = new Set<string>();
  return kept
    .sort((a, b) => a.order - b.order)
    .map(({ file, bytes }) => ({
      path: `${CASE_FILES_DIR}/${uniqueName(file.filename, taken)}`,
      bytes,
      filename: file.filename,
      sizeBytes: file.sizeBytes,
    }));
}

/** `name`, or `name (2)`, `name (3)`, … before its extension, the first `taken` does not hold; taken records it. */
function uniqueName(name: string, taken: Set<string>): string {
  const dot = name.lastIndexOf(".");
  const [stem, extension] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  let candidate = name;
  for (let n = 2; taken.has(candidate); n++) {
    candidate = `${stem} (${n})${extension}`;
  }
  taken.add(candidate);
  return candidate;
}

/** A size as a person reads it: "12 MB", "0.4 MB". */
function megabytes(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return `${mb >= 10 ? Math.round(mb) : Math.round(mb * 10) / 10} MB`;
}

/**
 * A request's skill as a case names it: "" for none, else
 * `<plugin>:<skill>` with both parts written and no control character, as
 * the CLI's `--skill` takes it; anything else is refused (INVALID_ARGUMENT,
 * naming it), so no request writes a check for a skill it never named.
 */
export function caseSkillOf(raw: string): string {
  if (raw === "") return "";
  const colon = raw.indexOf(":");
  const plugin = colon < 0 ? "" : raw.slice(0, colon).trim();
  const skill = colon < 0 ? "" : raw.slice(colon + 1).trim();
  if (plugin === "" || skill === "" || /[\u0000-\u001f\u007f]/.test(raw)) {
    throw invalidArgumentError(evalCaseSkillMessage(raw));
  }
  return `${plugin}:${skill}`;
}

/**
 * The case as the archive buildCaseFromRun answers: its files zipped as the
 * CLI zips a folder, its digest, its notes. One past `limit` bytes is
 * refused (RESOURCE_EXHAUSTED), since it could not travel inline.
 */
export function caseArchiveOf(built: BuiltCase, limit = MAX_CASE_ARCHIVE_BYTES): EvalCaseArchive {
  const artifact = writeArchive(built.files);
  if (artifact.length > limit) {
    throw new ConnectError(evalCaseTooLargeMessage(artifact.length, limit), Code.ResourceExhausted);
  }
  return create(EvalCaseArchiveSchema, {
    caseName: built.caseName,
    artifact,
    digest: createHash("sha256").update(artifact).digest("hex"),
    notes: [...built.notes],
  });
}

/**
 * A case name from a conversation's title or a request, as every surface
 * names a case (`@stigmer/plugin-package` `suggestCaseName`); a request with
 * no letters or digits is {@link DEFAULT_CASE_NAME}.
 */
export function suggestCaseName(request: string): string {
  return suggestCaseNameFrom(request, DEFAULT_CASE_NAME);
}

/** One run's events in the session, and where in the log it starts. */
interface SessionTurn {
  readonly runId: string;
  readonly firstSeq: bigint;
  readonly events: SessionEvent[];
}

/** The session's events grouped by run, in the order each run starts; events of no run are left out. */
function turnsOf(events: ReadonlyArray<SessionEvent>): SessionTurn[] {
  const turns = new Map<string, SessionTurn>();
  for (const event of events) {
    if (event.runId === "") continue;
    const turn = turns.get(event.runId);
    if (turn === undefined) {
      turns.set(event.runId, { runId: event.runId, firstSeq: event.seq, events: [event] });
    } else {
      turn.events.push(event);
    }
  }
  return [...turns.values()];
}

/**
 * The session's turns before the run's, each with its run's row (its id
 * alone when the row is gone): those that start earlier in the log; for a
 * run that recorded no events of its own, those whose run was created
 * before it. A run with no creation time, or whose row is gone, cannot be
 * placed then, and is left out.
 */
async function earlierTurnsOf(
  store: Store,
  run: Run,
  turns: ReadonlyArray<SessionTurn>,
  own: SessionTurn | undefined,
): Promise<Array<{ readonly turn: SessionTurn; readonly row: Run }>> {
  const runId = run.metadata?.id ?? "";
  const others = turns.filter((turn) => turn.runId !== runId);
  if (own !== undefined) {
    const before = others.filter((turn) => turn.firstSeq < own.firstSeq);
    return Promise.all(before.map(async (turn) => ({ turn, row: await runOrStub(store, turn.runId) })));
  }
  const createdAt = createdAtMs(run);
  if (createdAt === undefined) return [];
  const placed = await Promise.all(others.map(async (turn) => ({ turn, row: await runOrStub(store, turn.runId) })));
  return placed.filter(({ row }) => {
    const at = createdAtMs(row);
    return at !== undefined && at < createdAt;
  });
}

/** When a run's row was created; undefined when it carries no stamp. */
function createdAtMs(run: Run): number | undefined {
  const at = run.status?.audit?.specAudit?.createdAt;
  return at === undefined ? undefined : timestampMs(at);
}

/**
 * The conversation's title (its session's subject), "" when it has none, is
 * gone, or still holds the placeholder a session made without a title
 * carries until its title is written: a case is named after it, the name
 * the person knows the conversation by, before the request's own words.
 */
async function titleOf(store: Store, sessionId: string): Promise<string> {
  let subject: string;
  try {
    subject = (await store.getResource(ApiResourceKind.session, sessionId, SessionSchema)).spec?.subject ?? "";
  } catch (error) {
    if (error instanceof ResourceNotFoundError) return "";
    throw error;
  }
  return subject.trim() === AUTO_CREATED_SESSION_SUBJECT ? "" : subject;
}

/**
 * The name a case gets when the caller names none: from the conversation's
 * title, else (no title, or one with no letters or digits) from the
 * request, as {@link suggestCaseName} names either.
 */
export function defaultCaseName(title: string, request: string): string {
  const fromTitle = title.trim() === "" ? DEFAULT_CASE_NAME : suggestCaseName(title);
  return fromTitle !== DEFAULT_CASE_NAME ? fromTitle : suggestCaseName(request);
}

/** The engine the session runs on; Stigmer when its row is gone. */
async function harnessOf(store: Store, sessionId: string): Promise<Harness> {
  try {
    return (await store.getResource(ApiResourceKind.session, sessionId, SessionSchema)).spec?.harness ?? Harness.UNSPECIFIED;
  } catch (error) {
    if (error instanceof ResourceNotFoundError) return Harness.UNSPECIFIED;
    throw error;
  }
}

/** An earlier run's row, or its id alone when the row is gone (its events still say what it did). */
async function runOrStub(store: Store, runId: string): Promise<Run> {
  try {
    return await store.getResource(ApiResourceKind.run, runId, RunSchema);
  } catch (error) {
    if (error instanceof ResourceNotFoundError) {
      return create(RunSchema, { metadata: { id: runId } });
    }
    throw error;
  }
}

/** What the turn recorded of each MCP tool it called, by `<server>.<tool>`; the first of a tool's records is kept. */
function definitionsOf(events: ReadonlyArray<SessionEvent>): Map<string, StigmerMcpToolDefinitionEvent> {
  const definitions = new Map<string, StigmerMcpToolDefinitionEvent>();
  for (const event of events) {
    if (event.event.case !== "stigmerMcpToolDefinition") continue;
    const definition = event.event.value;
    const call = `${definition.mcpServerName}.${definition.name}`;
    if (!definitions.has(call)) definitions.set(call, definition);
  }
  return definitions;
}

/** The fixed mocks for the turn's MCP calls and each mocked server's `_tools.json` (the module header), each difference noted. */
function mockFilesOf(
  uses: ReadonlyArray<ToolUse>,
  definitions: ReadonlyMap<string, StigmerMcpToolDefinitionEvent>,
  suiteText: CaseFromRunInput["suiteText"],
  notes: string[],
): Array<{ path: string; content: string }> {
  const kept = new Map<string, { readonly use: ToolUse; differing: number }>();
  const platform = new Set<string>();
  const unnamed = new Set<string>();
  const unanswered = new Set<string>();
  for (const use of uses) {
    const server = use.mcpServerName;
    if (server === "") continue;
    const call = `${server}.${use.name}`;
    if (server.startsWith(PLATFORM_SERVER_PREFIX)) {
      platform.add(server);
      continue;
    }
    if (!isToolNameSegment(server) || !MOCK_TOOL_NAME.test(use.name)) {
      unnamed.add(call);
      continue;
    }
    if (use.result === undefined) {
      if (!kept.has(call)) unanswered.add(call);
      continue;
    }
    const first = kept.get(call);
    if (first === undefined) {
      unanswered.delete(call);
      kept.set(call, { use, differing: 0 });
    } else if (first.use.result?.text !== use.result.text || first.use.result?.isError !== use.result.isError) {
      first.differing += 1;
    }
  }
  for (const [call, { use, differing }] of kept) {
    if (differing > 0) {
      notes.push(`${call} answered differently on ${count(differing, "later call")}; its mock keeps the first answer`);
    }
    if (use.fullOutput !== undefined) {
      notes.push(`${call} answered more than the session keeps inline; its mock holds the part the session kept`);
    }
    // A mock body's {{input...}} and {{file:...}} are placeholders the
    // mock fills per call (eval-runtime mock.ts), so a recorded answer
    // holding one would not replay as recorded.
    if ((use.result?.text ?? "").includes("{{")) {
      notes.push(`${call} answered with text a mock reads as a placeholder ("{{"); check its mock replays the answer as recorded`);
    }
  }
  for (const call of unanswered) {
    notes.push(`${call} never returned, so it has no mock`);
  }
  for (const server of platform) {
    notes.push(`${server} is the platform's own server; the case calls it for real`);
  }
  for (const call of unnamed) {
    notes.push(`${call} has a name no mock file can carry, so it has no mock`);
  }
  const mocks = [...kept.values()].map(({ use }) => ({
    path: `mocks/${use.mcpServerName}/${use.name}.md`,
    content: `---\ntype: fixed\n${use.result?.isError === true ? "error: true\n" : ""}---\n${use.result?.text ?? ""}`,
  }));
  return [...mocks, ...toolsFilesOf([...kept.values()].map(({ use }) => use), definitions, suiteText, notes)];
}

/** The engines' tools that write a whole file: the Stigmer harness's and Claude's. */
const FILE_WRITE_TOOLS: ReadonlySet<string> = new Set(["write_file", "Write"]);

/** How the Stigmer harness's file tool answers a write that failed, which the log records as a result like any other. */
const WRITE_FAILED = /^(?:Error|Cannot write)\b/;

/** A command's part that moves or deletes files, by a shell's own words or a script's (an option such as `--rm` is none). */
const REMOVES = /(?<![-\w])(?:rm|rmdir|mv|unlink|remove|rmtree)\b|\s-delete\b|\bgit\s+clean\b/;

/** One whose text does not say which files: a glob, a variable, or names found as it runs. */
const REMOVES_UNNAMED = /[*?[$]|\s-delete\b|\bgit\s+clean\b|\bxargs\b/;

/**
 * Whether a removing command's part may take the file at `path`: it names
 * the file or a folder that holds it, or does not say what it takes.
 */
function mayRemove(part: string, path: string): boolean {
  if (REMOVES_UNNAMED.test(part) || part.includes(posix.basename(path))) return true;
  const named = new Set(part.split(/[\s"'`(),]+/).map((word) => posix.basename(word)));
  return path.split("/").slice(0, -1).some((folder) => named.has(folder));
}

/**
 * The files the turn wrote with a file tool and left in the workspace, by
 * their path there, each once, in the order first written: what a try that
 * does the same has on its record of created files (../score/eval/trace.ts),
 * which holds only files a file tool wrote. A write that failed is no file.
 * One that record could not hold is noted instead: written where it does
 * not look ({@link workspacePathOf}), at a path no glob can carry, or gone
 * by the turn's end. `left`, the run's own record, says which are gone. A
 * run with no record has only its commands' text, of every command that may
 * have run, a failed or stopped one included: that reading may leave out a
 * file that is still there, and cannot see what a script it ran deletes.
 */
function writtenFilesOf(
  uses: ReadonlyArray<ToolUse>,
  left: ReadonlySet<string> | undefined,
  harness: Harness,
  sessionId: string,
  notes: string[],
): string[] {
  const written = new Set<string>();
  const gone = new Set<string>();
  const unplaced = new Set<string>();
  for (const use of uses) {
    if (use.mcpServerName !== "" || use.state === "denied") continue;
    if (toolApprovalCategory(use.name) === "shell") {
      if (left !== undefined) continue;
      const command = typeof use.input["command"] === "string" ? use.input["command"] : "";
      const removing = command.split(/[;&|\n]/).filter((part) => REMOVES.test(part));
      for (const path of written) {
        if (!removing.some((part) => mayRemove(part, path))) continue;
        written.delete(path);
        gone.add(path);
      }
      continue;
    }
    if (use.state !== "completed") continue;
    const raw = FILE_WRITE_TOOLS.has(use.name) && !WRITE_FAILED.test(use.result?.text ?? "") ? pathArgumentOf(use.input) : undefined;
    if (raw === undefined) continue;
    const path = workspacePathOf(raw, harness, sessionId);
    if (path === undefined || /\p{Cc}/u.test(path) || globError(literalGlob(path)) !== undefined) {
      unplaced.add(oneLine(posix.basename(raw)));
      continue;
    }
    gone.delete(path);
    written.add(path);
  }
  const unrecorded = left === undefined ? [] : [...written].filter((path) => !left.has(path));
  for (const path of unrecorded) written.delete(path);
  const uncheckedNote = (names: ReadonlyArray<string>, why: string): void => {
    if (names.length === 0) return;
    const [were, them] = names.length === 1 ? ["was", "it"] : ["were", "them"];
    notes.push(`${names.join(", ")} ${were} ${why}, so the case does not check for ${them}`);
  };
  uncheckedNote([...unplaced], "written at a path no try records a created file at");
  uncheckedNote(unrecorded, "not kept in the run's file record when the turn ended");
  uncheckedNote([...gone], "named or covered by a later command that moves or deletes files");
  return [...written];
}

/**
 * A file tool's path as the workspace holds it, or undefined for a
 * folder's, one outside it or one under `.stigmer/`, whose outputs folder
 * comes back as Files and is never recorded as created. A conversation's
 * own workspace is `<root>/sessions/<session id>` (the runner's
 * shared/workspace/session-root.ts), which this must follow. Claude names
 * real paths, so one there is placed in it and any other absolute path
 * cannot be; to the Stigmer harness `/` is the workspace's own root, so the
 * same path is a folder tree inside it. A path left holding the session's
 * id is no try's: each has a session of its own.
 */
function workspacePathOf(raw: string, harness: Harness, sessionId: string): string | undefined {
  const own = `/sessions/${sessionId}/`;
  let inside = raw;
  if (harness === Harness.CLAUDE && raw.startsWith("/")) {
    const at = raw.indexOf(own);
    if (at === -1 || raw.slice(0, at).endsWith("/.stigmer")) return undefined;
    inside = raw.slice(at + own.length);
  }
  const path = posix.normalize(inside.replace(/^\/+/, ""));
  if (`/${path}`.includes(own)) return undefined;
  return /^(?:\s*|\.{1,2}|\.\.\/.*|\.stigmer\/.*|.*\/)$/s.test(path) ? undefined : path;
}

/** One tool of a `_tools.json`, in MCP's `tools/list` shape. */
interface ListedTool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema?: JsonObject;
}

/**
 * Each mocked server's `_tools.json`: its mocked tools as the turn offered
 * them, then, for a case added to an eval, the tools the suite's own file
 * for that server lists and the turn did not record (the module header). A
 * definition whose schema was too large to record takes the suite's schema
 * for that tool when it has one. A server with no recorded definition gets
 * no file, so a suite's file still applies whole. A called tool that
 * neither defines is noted, as is a schema neither holds.
 */
function toolsFilesOf(
  mocked: ReadonlyArray<ToolUse>,
  definitions: ReadonlyMap<string, StigmerMcpToolDefinitionEvent>,
  suiteText: CaseFromRunInput["suiteText"],
  notes: string[],
): Array<{ path: string; content: string }> {
  const byServer = new Map<string, ListedTool[]>();
  const undefinedCalls: string[] = [];
  const omitted: string[] = [];
  const suites = new Map<string, ReadonlyMap<string, SavedTool>>();
  const suiteOf = (server: string): ReadonlyMap<string, SavedTool> => {
    let suite = suites.get(server);
    if (suite === undefined) {
      const text = suiteText?.(`mocks/${server}/_tools.json`);
      suite = new Map((text === undefined ? [] : parseToolsList(text)).map((tool) => [tool.name, tool]));
      suites.set(server, suite);
    }
    return suite;
  };
  for (const use of mocked) {
    const call = `${use.mcpServerName}.${use.name}`;
    const definition = definitions.get(call);
    const saved = suiteOf(use.mcpServerName).get(use.name);
    if (definition === undefined) {
      if (saved === undefined) undefinedCalls.push(call);
      continue;
    }
    const inputSchema = definition.inputSchema ?? (saved?.inputSchema as JsonObject | undefined);
    if (definition.inputSchemaOmitted && inputSchema === undefined) omitted.push(call);
    const tools = byServer.get(use.mcpServerName) ?? [];
    tools.push({ name: use.name, description: definition.description, ...(inputSchema === undefined ? {} : { inputSchema }) });
    byServer.set(use.mcpServerName, tools);
  }
  if (undefinedCalls.length > 0) {
    notes.push(
      `the turn recorded no definition of ${undefinedCalls.join(", ")} (it ran before tools' definitions were recorded, or its server's tools could not be listed): ` +
        `${undefinedCalls.length === 1 ? "its mock offers" : "their mocks offer"} a generic description and an input schema that accepts anything`,
    );
  }
  if (omitted.length > 0) {
    notes.push(
      `${omitted.join(", ")} had an input schema too large to record: ` +
        `${omitted.length === 1 ? "its mock offers its" : "their mocks offer their"} description with an input schema that accepts anything`,
    );
  }
  return [...byServer].map(([server, recorded]) => {
    const names = new Set(recorded.map((tool) => tool.name));
    const rest = [...suiteOf(server).values()].filter((tool) => !names.has(tool.name));
    return { path: `mocks/${server}/_tools.json`, content: `${JSON.stringify({ tools: [...recorded, ...rest] }, null, 2)}\n` };
  });
}

/**
 * What went wrong, in one line: the first failing reason of the run's AI
 * judge, else of its eval run, else the caller's own thumbs-down note; ""
 * when none says.
 */
function failureOf(scores: ReadonlyArray<Score>, callerId: string): string {
  for (const metric of [JUDGE_METRIC, EVAL_METRIC]) {
    for (const score of scores) {
      if (score.spec?.metric !== metric) continue;
      for (const criterion of score.spec.criteria) {
        const reason = oneLine(criterion.reason);
        if (criterion.result === CriterionResult.failed && reason !== "") return reason;
      }
    }
  }
  for (const score of scores) {
    const spec = score.spec;
    const thumbsDown = spec?.metric === FEEDBACK_METRIC && spec.source === ScoreSource.human && spec.value.case === "passed" && !spec.value.value;
    const own = (score.status?.audit?.specAudit?.createdBy?.id ?? "") === callerId;
    const note = oneLine(spec?.comment ?? "");
    if (thumbsDown && own && note !== "") return note;
  }
  return "";
}

/** The lead of a run's case's FAIL line: what went wrong came from the run. */
const RUN_FAIL_LEAD = "FAIL if the response repeats what went wrong in the run this case was made from:";

/** A `tool_used: Skill` check matching `skill` by its bare or plugin-qualified name. */
function skillFiredFile(skill: string): string {
  const bare = skill.slice(skill.indexOf(":") + 1);
  // The pattern sits in a single-quoted YAML scalar, where a quote is
  // written twice; the skill name is escaped as regex text first.
  const pattern = `"skill"\\s*:\\s*"(?:[\\w-]+:)?${escapeRegex(bare)}"`.replaceAll("'", "''");
  return `---\ntype: tool_used\ntool: Skill\ninput_match: '${pattern}'\n---\n`;
}

/** A `file_exists` check for the file at `path`; a quote is doubled for the YAML scalar, as in {@link skillFiredFile}. */
function fileWrittenFile(path: string): string {
  return `---\ntype: file_exists\npath: '${literalGlob(path).replaceAll("'", "''")}'\n---\n`;
}

/** A glob matching `path` alone: the grammar (../eval-run/glob.ts) has no escape, so each special character is a class of its own. */
function literalGlob(path: string): string {
  return path.replace(/[*?[{]/g, "[$&]");
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}

function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}
