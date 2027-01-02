"use client";

/**
 * Quality's Cases: the agent's own cases, and apart from them the cases
 * its plugins bring, each with its result on the current version.
 *
 * A row is one case: its name in words, where it came from (a
 * conversation on a day, files in git, a plugin), and on the current
 * version "Passed 3 of 3", "Failed 2 of 3: <why>", "Not run on this
 * version" (with how it did on the newest older version that ran it,
 * "Failed on version 6"), "Running, 1 of 3 tries done" or "Waiting its
 * turn" while a run goes, "Can't run" with the reason its files give, or
 * "Can't be read" for a case folder the push couldn't read, with the
 * push's own sentence. Find a case narrows by name, in words or as its
 * folder's; All, Failing, Not graded (only while one is), Not run and
 * Passing narrow by result, each with its count; a case that ran and wasn't
 * graded reads "Not graded on version 8: <why>" with a half-filled dot; while a run goes, a case it finished counts with its new
 * result. The own group comes first and failing cases first within each;
 * past 10, a group shows 8 and Show all. The plugins' group says why its
 * cases are counted apart.
 *
 * A banner above says what the newest eval run is doing: running, in
 * Runs' words for what it runs (with Cancel for an editor), stopped at its
 * limit or cancelled (what it found counts; Run the other N), or couldn't
 * start, in the server's sentence (Try again); or, once a case was just
 * made from an answer, that it is saved and should fail on this version
 * (Run this one), until the next run starts. An editor adds
 * a case (`AddCaseDialog`), runs evals, and from More downloads the
 * folder, uploads one and reads the history; a reader downloads and reads
 * the history. A guest is told the cases are the owner's. A read that
 * fails says what failed and that nothing was lost. A case opens in
 * `CaseDialog`. All visual properties flow through `--stgm-*` tokens.
 * Pinned by `__tests__/CasesRoom.test.tsx`.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */

import { useEffect, useRef, useState, type ReactNode } from "react";
import { MoreHorizontal, Play, Search, TriangleAlert, X } from "lucide-react";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { EvalRun } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import type { EvalCaseSource } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/status_pb";
import { EvalRunPartialReason, EvalRunPhase } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import { cn } from "@stigmer/design-tokens";
import { Button } from "../../button/Button.js";
import { ErrorMessage } from "../../error/ErrorMessage.js";
import { LoadingRegion } from "../../internal/LoadingRegion.js";
import { TextInput } from "../../internal/form/index.js";
import type { UseAgentEvalsReturn } from "../../eval/useAgentEvals.js";
import { useDownloadAgentEvals } from "../../eval/useDownloadAgentEvals.js";
import { evalRunVersionOf, formatUsd } from "../../eval-run/eval-view.js";
import { useCancelEvalRun } from "../../eval-run/useCancelEvalRun.js";
import { caseKeyOf, caseResultOf, runsAsTheVersion, type VersionCaseResult, type VersionEval } from "../../score/quality-view.js";
import type { VersionNamer } from "../../score/useVersionName.js";
import { agentHasComputer } from "../computer.js";
import { CaseDialog, type OpenedCase } from "./CaseDialog.js";
import { AddCaseDialog, AddCaseWays, CasesHistoryDialog, UploadCasesDialog, WriteCaseDialog } from "./CaseEditDialogs.js";
import {
  caseMatches,
  caseTitleOf,
  ownCaseFromWords,
  pluginCaseFromWords,
  ranIn,
  resultWordsOf,
  sentenceOf,
  tryProgressOf,
} from "./case-words.js";
import { finishedIn, isRunning } from "./QualityPicture.js";
import { RoomHead } from "./RoomHead.js";
import { runWhatOf, useRunModelNames } from "./RunsRoom.js";
import { NOTHING_LOST, couldntRead, guestCasesWords, notGradedWordsOf, ofWords, plural } from "./quality-words.js";
import type { UsePluginCasesReturn } from "./useCaseReads.js";
import type { AgentViewerNames } from "../useAgentViewer.js";
import { UNSTYLED_LIST } from "../../internal/element-resets.js";

/** The filters, by result on the current version. */
export const CASE_FILTERS = ["all", "failing", "not-graded", "not-run", "passing"] as const;
export type CaseFilter = (typeof CASE_FILTERS)[number];

const FILTER_LABELS: Readonly<Record<CaseFilter, string>> = {
  all: "All",
  failing: "Failing",
  "not-graded": "Not graded",
  "not-run": "Not run",
  passing: "Passing",
};

/** Past this many, a group shows {@link GROUP_CUT} and Show all. */
export const GROUP_ALL_UP_TO = 10;
export const GROUP_CUT = 8;

/** One case as a row shows it. */
export interface CaseRow {
  readonly key: string;
  readonly set: "agent" | "plugin";
  readonly caseName: string;
  readonly pluginId: string;
  readonly pluginSlug: string;
  readonly from: string;
  readonly cant: string;
  /** Why the push couldn't read the case's folder, in the push's own sentence; empty for a case it read. */
  readonly unreadable: string;
  /** Its result on the current version, if it has one: from the run going now once that run finished it. */
  readonly result: VersionCaseResult | undefined;
  /** How it did on the newest older version that ran it, when it has none on this one. */
  readonly older: { readonly hash: string; readonly passed: boolean } | undefined;
  /** It ran on this version and no try was graded: why, as the server wrote it (empty until read); absent otherwise. */
  readonly notGraded?: string;
  /** The eval run it ran in without a grade, opened to show each try's reason. */
  readonly notGradedRun?: string;
  readonly running: boolean;
  /** While it runs: "Running, 1 of 3 tries done" or "Waiting its turn". */
  readonly progress: string;
}

/** Which filter a row falls under. */
export function filterOf(row: CaseRow): Exclude<CaseFilter, "all"> {
  if (row.notGraded !== undefined && row.result === undefined && !row.running) return "not-graded";
  if (row.result === undefined || row.running || row.cant !== "" || row.unreadable !== "") return "not-run";
  return row.result.passed ? "passing" : "failing";
}

/** The finding kind the push writes for a case folder it couldn't read. */
const CASE_INVALID = "eval-case-invalid";

/**
 * The case folder a push finding points at: the path itself, or the folder
 * holding the file it names (`<case>/case.yaml`, `<case>/prompt.md`,
 * `<case>/graders/<name>.md`).
 */
export function findingCaseDirOf(path: string): string {
  const graders = path.indexOf("/graders/");
  if (graders > 0) return path.slice(0, graders);
  const last = path.lastIndexOf("/");
  const tail = last < 0 ? path : path.slice(last + 1);
  return /\.[a-z0-9]+$/i.test(tail) && last > 0 ? path.slice(0, last) : path;
}

/** What a case needs a computer for, and how the row says so. */
const COMPUTER_NEED_WORDS = {
  file: "It checks a file the agent makes, and this agent has no computer to make one on.",
  scaffold: "It runs a setup script first, and this agent has no computer to run it on.",
} as const;

/** What the case needs a computer for when the agent has none, as the planner skips it; undefined when it can run. */
function computerNeedOf(
  summary: { readonly checksFiles: boolean; readonly runsScaffold: boolean },
  hasComputer: boolean,
): keyof typeof COMPUTER_NEED_WORDS | undefined {
  if (hasComputer) return undefined;
  if (summary.checksFiles) return "file";
  return summary.runsScaffold ? "scaffold" : undefined;
}

/** The planner checks unsupported features before it checks the agent's computer. */
export function cantRunWordsOf(unsupported: string, computerNeed?: keyof typeof COMPUTER_NEED_WORDS): string {
  if (unsupported === "") return computerNeed === undefined ? "" : COMPUTER_NEED_WORDS[computerNeed];
  if (unsupported === "plugins") return "It runs with another plugin, which Stigmer doesn\u2019t do yet.";
  return `Stigmer doesn\u2019t run ${unsupported} yet.`;
}

/** The rows of every case, the agent's own first, failing first within each set. */
export function caseRowsOf(input: {
  readonly agent: Agent;
  readonly evals: UseAgentEvalsReturn["evals"];
  readonly plugins: UsePluginCasesReturn["plugins"];
  readonly results: ReadonlyMap<string, VersionEval>;
  /** Every version with results, newest first. */
  readonly versions: readonly string[];
  readonly current: string;
  readonly running: EvalRun | undefined;
}): readonly CaseRow[] {
  const { evals, plugins, results, versions, current, running } = input;
  const going = running !== undefined && evalRunVersionOf(running) === current ? running : undefined;
  const goingId = going?.metadata?.id ?? "";
  const finished = finishedIn(going);
  // The going run's own case of that name, for its tries and, once finished, its result.
  const goingCaseOf = (set: "agent" | "plugin", plugin?: { readonly pluginId: string; readonly slug: string }) => {
    const sources =
      set === "agent"
        ? (going?.status?.evals ?? [])
        : (going?.status?.plugins ?? []).filter(
            (source) =>
              plugin !== undefined &&
              ((plugin.pluginId !== "" && source.pluginId === plugin.pluginId) || source.pluginSlug === plugin.slug),
          );
    return (caseName: string) => sources.flatMap((source) => source.cases).find((test) => test.caseName === caseName);
  };
  // Whether the going run runs this plugin's cases at all. The server lists every attached
  // plugin, and one the run didn't pick carries a not-run reason, so a listing alone isn't running.
  const runsPlugin = (plugin: { readonly pluginId: string; readonly slug: string }) =>
    going !== undefined &&
    (going.status?.plugins ?? []).some(
      (source) =>
        source.notRunReason === "" &&
        ((plugin.pluginId !== "" && source.pluginId === plugin.pluginId) || source.pluginSlug === plugin.slug),
    );
  const resultOf = (hash: string, key: string) =>
    results.get(hash)?.cases.find((entry) => caseKeyOf(entry.set, entry.plugin, entry.caseName) === key);
  const notGradedOf = (hash: string, ...keys: readonly string[]) =>
    results.get(hash)?.notGraded?.find((entry) => keys.includes(caseKeyOf(entry.set, entry.plugin, entry.caseName)));
  // Why a case that ran on the current version wasn't graded, when it has no result there.
  const unscoredOn = (result: VersionCaseResult | undefined, running: boolean, ...keys: readonly string[]) => {
    if (result !== undefined || running) return {};
    const unscored = notGradedOf(current, ...keys);
    return unscored === undefined ? {} : { notGraded: unscored.why, notGradedRun: unscored.runId };
  };
  const olderOf = (key: string) => {
    for (const hash of versions) {
      if (hash === current) continue;
      const found = resultOf(hash, key);
      if (found !== undefined) return { hash, passed: found.passed };
    }
    return undefined;
  };
  const rows: CaseRow[] = [];
  const sources = evals?.status?.caseSources ?? [];
  const hasComputer = agentHasComputer(input.agent.spec);
  const ownInGoing = goingCaseOf("agent");
  // A going run's finished cases are the version's results only when it runs the version as it is.
  const goingCounts = going !== undefined && runsAsTheVersion(going);
  for (const summary of evals?.status?.cases ?? []) {
    const key = caseKeyOf("agent", "", summary.caseName);
    const computerNeed = computerNeedOf(summary, hasComputer);
    const test = ownInGoing(summary.caseName);
    // Before the run lists its cases, every case may be in it; after, only those it lists.
    const ownListed = (going?.status?.evals ?? []).some((source) => source.cases.length > 0);
    const isRunningNow = computerNeed === undefined && going !== undefined && !finished.has(summary.caseName) && (test !== undefined || !ownListed);
    const fresh = goingCounts && !isRunningNow && test !== undefined ? caseResultOf(test, { set: "agent", plugin: "", slug: "" }, goingId) : undefined;
    const result = computerNeed !== undefined ? undefined : fresh ?? resultOf(current, key);
    rows.push({
      key,
      set: "agent",
      caseName: summary.caseName,
      pluginId: "",
      pluginSlug: "",
      from: ownCaseFromWords(summary.caseName, sources),
      cant: cantRunWordsOf(summary.unsupported, computerNeed),
      unreadable: "",
      result,
      older: result === undefined ? olderOf(key) : undefined,
      ...unscoredOn(result, isRunningNow, key),
      running: isRunningNow,
      progress: isRunningNow ? tryProgressOf(test) || "Waiting its turn" : "",
    });
  }
  // A case folder the push couldn't read: one row per folder, its first finding's sentence.
  const listed = new Set((evals?.status?.cases ?? []).flatMap((summary) => [summary.path, summary.caseName]));
  const unreadable = new Map<string, string>();
  for (const finding of evals?.status?.findings ?? []) {
    if (finding.kind !== CASE_INVALID) continue;
    const dir = findingCaseDirOf(finding.path);
    const name = dir.slice(dir.lastIndexOf("/") + 1);
    if (name === "" || listed.has(dir) || listed.has(name) || unreadable.has(dir)) continue;
    unreadable.set(dir, finding.message);
  }
  for (const [dir, message] of unreadable) {
    const caseName = dir.slice(dir.lastIndexOf("/") + 1);
    rows.push({
      key: caseKeyOf("agent", "", `\u0000${dir}`),
      set: "agent",
      caseName,
      pluginId: "",
      pluginSlug: "",
      from: "From files in git",
      cant: "",
      unreadable: sentenceOf(message) === "" ? "Its files couldn\u2019t be read." : message.trim().replace(/\.?$/, "."),
      result: undefined,
      older: undefined,
      running: false,
      progress: "",
    });
  }
  for (const plugin of plugins) {
    for (const summary of plugin.cases) {
      // A plugin's case is known by the plugin's id in a result, else its slug.
      const byId = caseKeyOf("plugin", plugin.pluginId, summary.caseName);
      const bySlug = caseKeyOf("plugin", plugin.slug, summary.caseName);
      const computerNeed = computerNeedOf(summary, hasComputer);
      const test = runsPlugin(plugin) ? goingCaseOf("plugin", plugin)(summary.caseName) : undefined;
      const pluginListed = (going?.status?.plugins ?? []).some(
        (source) => (source.pluginId === plugin.pluginId || source.pluginSlug === plugin.slug) && source.cases.length > 0,
      );
      const isRunningNow =
        computerNeed === undefined &&
        runsPlugin(plugin) &&
        !finishedIn(going, { id: plugin.pluginId, slug: plugin.slug }).has(summary.caseName) &&
        (test !== undefined || !pluginListed);
      const fresh =
        goingCounts && !isRunningNow && test !== undefined
          ? caseResultOf(test, { set: "plugin", plugin: plugin.pluginId || plugin.slug, slug: plugin.slug }, goingId)
          : undefined;
      const result = computerNeed !== undefined ? undefined : fresh ?? resultOf(current, byId) ?? resultOf(current, bySlug);
      rows.push({
        key: byId,
        set: "plugin",
        caseName: summary.caseName,
        pluginId: plugin.pluginId,
        pluginSlug: plugin.slug,
        from: pluginCaseFromWords(plugin.slug),
        cant: cantRunWordsOf(summary.unsupported, computerNeed),
        unreadable: "",
        result,
        older: result === undefined ? (olderOf(byId) ?? olderOf(bySlug)) : undefined,
        ...unscoredOn(result, isRunningNow, byId, bySlug),
        running: isRunningNow,
        progress: isRunningNow ? tryProgressOf(test) || "Waiting its turn" : "",
      });
    }
  }
  const rank = (row: CaseRow) => ({ failing: 0, "not-graded": 1, "not-run": 1, passing: 2 })[filterOf(row)];
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => (a.row.set === b.row.set ? 0 : a.row.set === "agent" ? -1 : 1) || rank(a.row) - rank(b.row) || a.index - b.index)
    .map((entry) => entry.row);
}

/** Props for {@link CasesRoom}. */
export interface CasesRoomProps {
  readonly agent: Agent;
  readonly viewer: AgentViewerNames;
  readonly canEdit: boolean;
  readonly evals: UseAgentEvalsReturn;
  readonly plugins: UsePluginCasesReturn;
  /** Each version's latest result per case; `null` while read. */
  readonly results: ReadonlyMap<string, VersionEval> | null;
  /** Why the results couldn't be read, with a way to read them again; the cases are then never drawn as not run. */
  readonly resultsFailed?: { readonly error: Error; readonly retry: () => void };
  /** Every version with results, newest first. */
  readonly versions: readonly string[];
  readonly current: string;
  readonly labelOf: VersionNamer;
  /** The newest eval run, for the banner. */
  readonly latest: EvalRun | undefined;
  /** The case open in its pop-up. */
  readonly openCase: string | undefined;
  readonly onOpenCase: (caseName: string | undefined) => void;
  /** Opens Run evals; `only` names the cases a rerun takes. */
  readonly onRunEvals: (only?: readonly string[]) => void;
  /** Starts a run of one case. */
  readonly onRunOne: (caseName: string) => void;
  /** Opens Needs a look; Add a case offers no way there when omitted. */
  readonly onFromAnswer?: () => void;
  /** Says the cases or their runs changed. */
  readonly onChanged: () => void;
  readonly onNavigateToRun?: (runId: string) => void;
  /** A case just made from an answer: the banner says it is saved and offers Run this one. */
  readonly justMade?: string;
  /** Opens the agent's instructions to change them, from a failing case of its own; offered when given. */
  readonly onChangeInstructions?: () => void;
}

type CasesPop = "add" | "write" | "upload" | "history" | null;

/** Cases (the module header). */
export function CasesRoom({
  agent,
  viewer,
  canEdit,
  evals,
  plugins,
  results,
  resultsFailed,
  versions,
  current,
  labelOf,
  latest,
  openCase,
  onOpenCase,
  onRunEvals,
  onRunOne,
  onFromAnswer,
  onChanged,
  onNavigateToRun,
  justMade,
  onChangeInstructions,
}: CasesRoomProps) {
  const agentId = agent.metadata?.id ?? "";
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<CaseFilter>("all");
  const [showAll, setShowAll] = useState<{ readonly agent: boolean; readonly plugin: boolean }>({ agent: false, plugin: false });
  const [pop, setPop] = useState<CasesPop>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const downloader = useDownloadAgentEvals(agentId);
  const going = isRunning(latest);
  const rows = caseRowsOf({ agent, evals: evals.evals, plugins: plugins.plugins, results: results ?? new Map(), versions, current, running: going ? latest : undefined });
  const own = rows.filter((row) => row.set === "agent");
  const theirs = rows.filter((row) => row.set === "plugin");

  const lineOf = () => {
    const parts = ["Each is one question with what a good answer does."];
    if (rows.length > 0) {
      parts.push(
        `${own.length > 0 ? `${own.length} ${own.length === 1 ? "is" : "are"} this agent\u2019s own` : "None of its own yet"}${theirs.length > 0 ? `; ${theirs.length} came with its plugins, counted apart` : ""}.`,
      );
    }
    return parts.join(" ");
  };

  const actions =
    viewer.guest || evals.isLoading ? undefined : (
      <div className="stg:flex stg:items-center stg:gap-2">
        {own.length > 0 && (
          <MoreMenu
            open={menuOpen}
            onOpenChange={setMenuOpen}
            items={[
              {
                label: "Download as a folder",
                line: `All ${own.length} of its own, as files, for a team that keeps them in git.`,
                act: () => void downloader.download().catch(() => undefined),
              },
              ...(canEdit
                ? [{ label: "Upload a folder", line: "Replaces its own cases with the folder\u2019s. Says first what would change.", act: () => setPop("upload") }]
                : []),
              { label: "History", line: "Every change, newest first. Any version can be downloaded.", act: () => setPop("history") },
            ]}
          />
        )}
        {canEdit && rows.length > 0 && (
          <Button variant="outline" size="xs" onClick={() => setPop("add")}>
            Add a case
          </Button>
        )}
        {canEdit && rows.length > 0 && !going && (
          <Button size="xs" onClick={() => onRunEvals()}>
            <Play aria-hidden className="stg:size-3.5" />
            Run evals
          </Button>
        )}
      </div>
    );

  const head = <RoomHead title="Cases" line={lineOf()} aside={actions} />;
  const dialogs = (
    <>
      <AddCaseDialog
        open={pop === "add"}
        onClose={() => setPop(null)}
        agentSlug={agent.metadata?.slug ?? ""}
        ownCount={own.length}
        onWrite={() => setPop("write")}
        {...(onFromAnswer !== undefined
          ? {
              onFromAnswer: () => {
                setPop(null);
                onFromAnswer();
              },
            }
          : {})}
        onUpload={() => setPop("upload")}
        onDownload={() => void downloader.download().catch(() => undefined)}
      />
      <WriteCaseDialog
        open={pop === "write"}
        onClose={() => setPop(null)}
        agentId={agentId}
        onSaved={(caseName, runNow) => {
          onChanged();
          if (runNow) onRunOne(caseName);
        }}
      />
      <UploadCasesDialog open={pop === "upload"} onClose={() => setPop(null)} agentId={agentId} onUploaded={onChanged} />
      <CasesHistoryDialog open={pop === "history"} onClose={() => setPop(null)} agentId={agentId} />
    </>
  );

  if (viewer.guest) {
    return (
      <>
        {head}
        <Card>
          <p className="stg:m-0 stg:text-sm">{guestCasesWords(viewer.owner, viewer.here)}</p>
          <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">Ask the person who shared it how it does on them.</p>
        </Card>
      </>
    );
  }
  if (evals.isLoading || plugins.isLoading) {
    return (
      <>
        {head}
        <LoadingRegion label="Loading the cases" className="stg:flex stg:flex-col stg:gap-3 stg:rounded-lg stg:border stg:border-border stg:p-4">
          {["60%", "40%", "50%"].map((width) => (
            <div key={width} className="stg:h-3 stg:animate-pulse stg:rounded stg:bg-muted" style={{ width }} />
          ))}
        </LoadingRegion>
      </>
    );
  }
  if (evals.error !== null) {
    return (
      <>
        {head}
        <ErrorMessage
          error={evals.error}
          title={couldntRead("the cases")}
          comfort={`${NOTHING_LOST} The rest of Quality doesn\u2019t depend on it.`}
          retry={evals.refetch}
        />
      </>
    );
  }
  if (resultsFailed !== undefined) {
    return (
      <>
        {head}
        <ErrorMessage
          error={resultsFailed.error}
          title={couldntRead("the cases\u2019 results")}
          comfort={`${NOTHING_LOST} The rest of Quality doesn\u2019t depend on it.`}
          retry={resultsFailed.retry}
        />
      </>
    );
  }
  if (rows.length === 0) {
    return (
      <>
        {head}
        {canEdit ? (
          <AddCaseWays
            agentSlug={agent.metadata?.slug ?? ""}
            ownCount={0}
            onWrite={() => setPop("write")}
            {...(onFromAnswer !== undefined ? { onFromAnswer } : {})}
            onUpload={() => setPop("upload")}
          />
        ) : (
          <Card>
            <p className="stg:m-0 stg:text-sm">No cases yet.</p>
            <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">Someone who can edit this agent can add them.</p>
          </Card>
        )}
        {dialogs}
      </>
    );
  }

  const counts: Record<CaseFilter, number> = { all: rows.length, failing: 0, "not-graded": 0, "not-run": 0, passing: 0 };
  for (const row of rows) counts[filterOf(row)] += 1;
  const needle = query.trim().toLowerCase();
  const shown = rows.filter((row) => (filter === "all" || filterOf(row) === filter) && caseMatches(row.caseName, needle));
  const opened = rows.find((row) => row.set === "agent" && row.caseName === openCase) ?? rows.find((row) => row.key === openCase);

  return (
    <>
      {head}
      {justMade !== undefined && !going ? (
        <MadeBanner canEdit={canEdit} onRun={() => onRunOne(justMade)} />
      ) : (
        <RunBanner latest={latest} current={current} canEdit={canEdit} ownCount={own.length} onRunEvals={onRunEvals} onChanged={onChanged} />
      )}
      {downloader.error !== null && <ErrorMessage error={downloader.error} />}
      <div className="stg:overflow-hidden stg:rounded-lg stg:border stg:border-border">
        <div className="stg:flex stg:flex-wrap stg:items-center stg:gap-2 stg:border-b stg:border-border stg:px-4 stg:py-2.5">
          <label className="stg:relative stg:min-w-40 stg:flex-1">
            <span className="stg:sr-only">Find a case</span>
            <Search aria-hidden className="stg:pointer-events-none stg:absolute stg:left-2 stg:top-1/2 stg:size-3.5 stg:-translate-y-1/2 stg:text-muted-foreground" />
            <TextInput
              value={query}
              placeholder="Find a case"
              onChange={(event) => setQuery(event.target.value)}
              className="stg:pl-7"
            />
          </label>
          <div role="group" aria-label="Which cases" className="stg:flex stg:flex-wrap stg:gap-1">
            {CASE_FILTERS.filter((each) => each !== "not-graded" || counts[each] > 0 || filter === each).map((each) => (
              <button
                key={each}
                type="button"
                aria-pressed={filter === each}
                onClick={() => setFilter(each)}
                className={cn(
                  "stg:rounded-md stg:px-2 stg:py-1 stg:text-xs stg:tabular-nums stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring",
                  filter === each ? "stg:bg-foreground stg:text-background" : "stg:text-muted-foreground stg:hover:bg-accent",
                )}
              >
                {FILTER_LABELS[each]} {counts[each]}
              </button>
            ))}
          </div>
        </div>
        {(["agent", "plugin"] as const).map((set) => {
          const group = shown.filter((row) => row.set === set);
          if (group.length === 0) return null;
          const all = rows.filter((row) => row.set === set);
          const ran = all.filter((row) => row.result !== undefined && !row.running && row.cant === "" && row.unreadable === "");
          const passing = ran.filter((row) => row.result?.passed === true).length;
          const unscored = all.filter((row) => filterOf(row) === "not-graded").length;
          const unscoredWords = unscored > 0 ? `, ${unscored} not graded` : "";
          const cut = showAll[set] || group.length <= GROUP_ALL_UP_TO ? group.length : GROUP_CUT;
          return (
            <section key={set} aria-label={set === "agent" ? "This agent's own" : "Came with its plugins"}>
              <div className="stg:flex stg:items-baseline stg:justify-between stg:gap-3 stg:border-b stg:border-border stg:bg-muted stg:px-4 stg:py-2">
                <h4 className="stg:m-0 stg:text-sm stg:font-medium">
                  {set === "agent" ? "This agent\u2019s own" : "Came with its plugins"}{" "}
                  <span className="stg:tabular-nums stg:text-muted-foreground">{all.length}</span>
                </h4>
                {filter === "all" && needle === "" && (
                  <p className="stg:m-0 stg:text-xs stg:tabular-nums stg:text-muted-foreground">
                    {ran.length > 0
                      ? `${ofWords(passing, ran.length)} that ran pass${unscoredWords}`
                      : unscored > 0
                        ? `${unscored} not graded`
                        : "None ran on this version"}
                  </p>
                )}
              </div>
              {set === "plugin" && (
                <p className="stg:m-0 stg:border-b stg:border-border stg:px-4 stg:py-2 stg:text-xs stg:text-muted-foreground">
                  Written for the plugin, not for this agent, so one can fail because this agent was told to do something else.
                  Counted apart, and changed only by changing the plugin.
                </p>
              )}
              <ul className={UNSTYLED_LIST}>
                {group.slice(0, cut).map((row) => (
                  <li key={row.key} className="stg:border-b stg:border-border stg:last:border-b-0">
                    <button
                      type="button"
                      disabled={row.unreadable !== ""}
                      onClick={() => onOpenCase(row.set === "agent" ? row.caseName : row.key)}
                      className="stg:grid stg:w-full stg:grid-cols-1 stg:gap-1 stg:px-4 stg:py-2.5 stg:text-left stg:hover:bg-accent stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-inset stg:focus-visible:ring-ring stg:@min-[37rem]/detail:grid-cols-2 stg:@min-[37rem]/detail:gap-4"
                    >
                      <span className="stg:flex stg:min-w-0 stg:flex-col">
                        <span className="stg:break-words stg:text-sm stg:font-medium">{caseTitleOf(row.caseName)}</span>
                        <span className="stg:text-xs stg:text-muted-foreground">{row.from}</span>
                      </span>
                      <CaseResult row={row} labelOf={labelOf} current={current} />
                    </button>
                  </li>
                ))}
              </ul>
              {cut < group.length && (
                <button
                  type="button"
                  onClick={() => setShowAll({ ...showAll, [set]: true })}
                  className="stg:w-full stg:border-b stg:border-border stg:px-4 stg:py-2 stg:text-left stg:text-sm stg:font-medium stg:hover:bg-accent stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-inset stg:focus-visible:ring-ring"
                >
                  Show all {group.length}
                </button>
              )}
            </section>
          );
        })}
        {shown.length === 0 && <p className="stg:m-0 stg:p-4 stg:text-sm stg:text-muted-foreground">None.</p>}
      </div>
      <CaseDialog
        agentId={agentId}
        opened={
          opened === undefined
            ? null
            : openedOf(
                opened,
                opened.set === "agent"
                  ? (evals.evals?.status?.caseSources ?? []).filter((each) => each.caseName === opened.caseName).at(-1)
                  : undefined,
              )
        }
        evalsAudit={evals.evals?.status?.audit}
        evalsDigest={evals.evals?.status?.digest ?? ""}
        onClose={() => onOpenCase(undefined)}
        canEdit={canEdit}
        going={going}
        onRunOne={onRunOne}
        onChanged={onChanged}
        onNavigateToRun={onNavigateToRun}
        {...(onChangeInstructions !== undefined ? { onChangeInstructions } : {})}
      />
      {dialogs}
    </>
  );
}

function openedOf(row: CaseRow, source: EvalCaseSource | undefined): OpenedCase {
  return {
    set: row.set,
    caseName: row.caseName,
    pluginSlug: row.set === "plugin" ? row.pluginSlug : undefined,
    from: row.from,
    cant: row.cant === "" ? undefined : row.cant,
    runId: row.result?.runId ?? row.notGradedRun ?? "",
    passed: row.result?.passed,
    ...(source !== undefined ? { conversation: { sessionId: source.sessionId, runId: source.runId } } : {}),
  };
}

function Card({ children }: { readonly children: ReactNode }) {
  return <div className="stg:flex stg:flex-col stg:gap-1 stg:rounded-lg stg:border stg:border-border stg:p-4">{children}</div>;
}

function Dot({ tone }: { readonly tone: "ok" | "fail" | "none" | "half" }) {
  if (tone === "half") {
    // Ran, not graded: half filled, between a result's full dot and not run's empty one.
    return (
      <span aria-hidden className="stg:mt-1.5 stg:flex stg:size-2 stg:shrink-0 stg:overflow-hidden stg:rounded-full stg:border stg:border-muted-foreground">
        <span className="stg:h-full stg:w-1/2 stg:bg-muted-foreground" />
      </span>
    );
  }
  return (
    <span
      aria-hidden
      className={cn(
        "stg:mt-1.5 stg:size-2 stg:shrink-0 stg:rounded-full",
        tone === "ok" ? "stg:bg-status-ready" : tone === "fail" ? "stg:bg-status-failed" : "stg:border stg:border-muted-foreground",
      )}
    />
  );
}

function CaseResult({ row, labelOf, current }: { readonly row: CaseRow; readonly labelOf: VersionNamer; readonly current: string }) {
  if (row.unreadable !== "") {
    return (
      <span className="stg:flex stg:items-start stg:gap-2 stg:text-sm">
        <Dot tone="none" />
        <span>
          Can&apos;t be read. <span className="stg:text-muted-foreground">{row.unreadable}</span>
        </span>
      </span>
    );
  }
  if (row.cant !== "") {
    return (
      <span className="stg:flex stg:items-start stg:gap-2 stg:text-sm">
        <Dot tone="none" />
        <span>
          Can&apos;t run. <span className="stg:text-muted-foreground">{row.cant}</span>
        </span>
      </span>
    );
  }
  if (row.running) {
    return row.progress === "Waiting its turn" ? (
      <span className="stg:flex stg:items-start stg:gap-2 stg:text-sm stg:text-muted-foreground">
        <Dot tone="none" />
        {row.progress}
      </span>
    ) : (
      <span className="stg:flex stg:items-center stg:gap-2 stg:text-sm">
        <span aria-hidden className="stg:size-2.5 stg:animate-spin stg:rounded-full stg:border-2 stg:border-border stg:border-t-foreground stg:motion-reduce:animate-none" />
        {row.progress}
      </span>
    );
  }
  if (row.result !== undefined) {
    return (
      <span className="stg:flex stg:items-start stg:gap-2 stg:text-sm">
        <Dot tone={row.result.passed ? "ok" : "fail"} />
        <span className="stg:min-w-0 stg:break-words">{resultWordsOf(row.result, { why: true })}</span>
      </span>
    );
  }
  return (
    <span className="stg:flex stg:items-start stg:gap-2 stg:text-sm">
      <Dot tone={row.notGraded !== undefined ? "half" : "none"} />
      <span className="stg:flex stg:flex-col">
        {row.notGraded !== undefined ? notGradedWordsOf(labelOf(current), row.notGraded) : "Not run on this version"}
        {row.older !== undefined && (
          <span className="stg:text-xs stg:text-muted-foreground">
            {row.older.passed ? "Passed" : "Failed"} on {labelOf(row.older.hash).replace(/^Version /, "version ")}
          </span>
        )}
      </span>
    </span>
  );
}

/** What the newest eval run is doing, when it is something to say: the module header's banner. */
function RunBanner({
  latest,
  current,
  canEdit,
  ownCount,
  onRunEvals,
  onChanged,
}: {
  readonly latest: EvalRun | undefined;
  readonly current: string;
  readonly canEdit: boolean;
  readonly ownCount: number;
  readonly onRunEvals: (only?: readonly string[]) => void;
  readonly onChanged: () => void;
}) {
  const canceller = useCancelEvalRun();
  const modelNames = useRunModelNames(latest);
  if (latest === undefined || evalRunVersionOf(latest) !== current) return null;
  const phase = latest.status?.phase;
  const id = latest.metadata?.id ?? "";
  const runCases = (latest.status?.evals ?? []).flatMap((source) => source.cases);
  const ran = runCases.filter((test) => test.notRunReason === "" && ranIn(test));
  const notRun = runCases.filter((test) => test.notRunReason !== "" || !ranIn(test)).map((test) => test.caseName);
  let tone: "spin" | "warn" | "fail" | "plain";
  let title: string;
  let line: string;
  let action: ReactNode = null;
  if (isRunning(latest)) {
    tone = "spin";
    const what = runWhatOf(latest, { modelNames });
    title = `Running ${what.charAt(0).toLowerCase()}${what.slice(1)}.`;
    line = `${ofWords(latest.status?.triesFinished ?? 0, latest.status?.triesTotal ?? 0)} tries done, ${formatUsd(latest.status?.costUsd ?? 0)} so far. You can leave this page.`;
    action = canEdit ? (
      <Button
        variant="outline"
        size="xs"
        disabled={canceller.isCancelling}
        onClick={() => void canceller.cancel(id).then(onChanged).catch(() => undefined)}
      >
        Cancel
      </Button>
    ) : null;
  } else if (phase === EvalRunPhase.partial) {
    const cancelled = latest.status?.partialReason === EvalRunPartialReason.cancelled;
    tone = cancelled ? "plain" : "warn";
    title = cancelled ? "The last eval run was cancelled." : `Stopped at the ${formatUsd(latest.spec?.maxCostUsd ?? 0)} limit.`;
    line = cancelled
      ? `${plural(ran.length, "case")} had finished, and what ${ran.length === 1 ? "it" : "they"} found counts. ${notRun.length} didn\u2019t run.`
      : `${ofWords(ran.length, ran.length + notRun.length)} cases ran, and what ${ran.length === 1 ? "it" : "they"} found counts. ${notRun.length} didn\u2019t run.`;
    action =
      canEdit && notRun.length > 0 ? (
        <Button variant="outline" size="xs" onClick={() => onRunEvals(notRun)}>
          Run the other {notRun.length}
        </Button>
      ) : null;
  } else if (phase === EvalRunPhase.failed) {
    tone = "fail";
    title = "The last eval run couldn\u2019t start.";
    const why = sentenceOf(latest.status?.error ?? "");
    line = `${why === "" ? "" : `${why} `}Nothing ran and nothing was charged. The results below are from before.`;
    action =
      canEdit && ownCount > 0 ? (
        <Button variant="outline" size="xs" onClick={() => onRunEvals()}>
          Try again
        </Button>
      ) : null;
  } else {
    return null;
  }
  return (
    <div
      role="status"
      className={cn(
        "stg:flex stg:items-start stg:gap-3 stg:rounded-lg stg:border stg:px-4 stg:py-3",
        tone === "fail" ? "stg:border-status-failed stg:bg-status-failed-subtle" : tone === "warn" ? "stg:border-status-degraded stg:bg-status-degraded-subtle" : "stg:border-border",
      )}
    >
      {tone === "spin" ? (
        <span aria-hidden className="stg:mt-1 stg:size-3 stg:shrink-0 stg:animate-spin stg:rounded-full stg:border-2 stg:border-border stg:border-t-foreground stg:motion-reduce:animate-none" />
      ) : tone === "fail" ? (
        <X aria-hidden className="stg:mt-0.5 stg:size-4 stg:shrink-0 stg:text-status-failed" />
      ) : (
        <TriangleAlert aria-hidden className="stg:mt-0.5 stg:size-4 stg:shrink-0 stg:text-muted-foreground" />
      )}
      <p className="stg:m-0 stg:min-w-0 stg:flex-1 stg:text-sm">
        <span className="stg:font-medium">{title}</span> <span className="stg:text-muted-foreground">{line}</span>
      </p>
      {action}
      {canceller.error !== null && <span className="stg:text-xs stg:text-destructive">{canceller.error.message}</span>}
    </div>
  );
}

/** The banner once a case was just made from an answer: saved, should fail on this version, Run this one. */
function MadeBanner({ canEdit, onRun }: { readonly canEdit: boolean; readonly onRun: () => void }) {
  return (
    <div role="status" className="stg:flex stg:items-start stg:gap-3 stg:rounded-lg stg:border stg:border-border stg:px-4 stg:py-3">
      <p className="stg:m-0 stg:min-w-0 stg:flex-1 stg:text-sm">
        <span className="stg:font-medium">Saved as a case.</span>{" "}
        <span className="stg:text-muted-foreground">It asks the same question, so on this version it should fail. Run it to be sure.</span>
      </p>
      {canEdit && (
        <Button size="xs" onClick={onRun}>
          Run this one
        </Button>
      )}
    </div>
  );
}

/** The More menu: a button, and a list of what it does. */
function MoreMenu({
  open,
  onOpenChange,
  items,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly items: readonly { readonly label: string; readonly line: string; readonly act: () => void }[];
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const away = (event: MouseEvent) => {
      if (ref.current !== null && !ref.current.contains(event.target as Node)) onOpenChange(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onOpenChange(false);
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", escape);
    };
  }, [open, onOpenChange]);
  return (
    <div ref={ref} className="stg:relative">
      <Button variant="outline" size="xs" aria-label="More" aria-expanded={open} aria-haspopup="menu" onClick={() => onOpenChange(!open)}>
        <MoreHorizontal aria-hidden className="stg:size-3.5" />
      </Button>
      {open && (
        <div role="menu" className="stg:absolute stg:right-0 stg:z-20 stg:mt-1 stg:flex stg:w-72 stg:flex-col stg:rounded-lg stg:border stg:border-border stg:bg-popover stg:p-1 stg:shadow-md">
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              onClick={() => {
                onOpenChange(false);
                item.act();
              }}
              className="stg:flex stg:flex-col stg:gap-0.5 stg:rounded-md stg:px-3 stg:py-2 stg:text-left stg:hover:bg-accent stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring"
            >
              <span className="stg:text-sm">{item.label}</span>
              <span className="stg:text-xs stg:text-muted-foreground">{item.line}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
