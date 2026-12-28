"use client";

/**
 * Run evals: the settings of one eval run of an agent or a plugin, and the
 * button that starts it. Each case runs on the agent as it runs (or the
 * plugin's cases on their own model), or on each model picked, on the
 * agent's current version; every try is a real conversation, charged to
 * the organization, and the cost limit stops new tries once it is reached.
 *
 * Drawn two ways. As a section (the plugin's Evals tab): every setting in
 * view. In a pop-up (Quality's Cases and Runs): one thing first, which
 * cases run, as two rows to tick: the agent's own, by their names in words
 * (or "The 2 that didn't run" for a rerun), and the cases that came with
 * its plugins, with how many; then a sentence saying how many cases on
 * which version, how many tries each and where it stops, or that one run
 * is too big (at most 200 cases and 1,000 tries, said before the server
 * says it, from the cases it can count); every other setting under More
 * options, one row each (Model, A plugin, Only some, Tries each, Stops at,
 * At once, Extra tools), a row's own field opening under it when asked.
 * Keys, the shared vaults the run reads (never My vault, which an eval run
 * can't read) as a list to tick, each saying what it holds of what the
 * agent needs and numbered in the order it is read, sits above More options whenever the agent's runs need a
 * key or a sign-in, with what no picked vault holds named before Run is
 * pressed and Run held until it is held; for an agent that needs none it
 * is one more row under More options.
 * Its foot is Cancel and "Run 5". A setting the server would refuse is
 * named under the form as it is typed; that nothing is picked to run is
 * said only once Run is pressed.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */

import { useId, useMemo, useState, type ReactNode } from "react";
import { Play } from "lucide-react";
import type { EvalRun } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import { cn } from "@stigmer/design-tokens";
import { Button } from "../button/Button.js";
import { Checkbox, FIELD_LABEL_CLASSES, FieldError, Select, TextArea, TextInput } from "../internal/form/index.js";
import { usePluginList } from "../plugin/usePluginList.js";
import { Section } from "../resource-detail/Section.js";
import { Switch } from "../switch/Switch.js";
import {
  DEFAULT_EVAL_FORM,
  MAX_EVAL_CONCURRENCY,
  MAX_EVAL_COST_USD,
  MAX_EVAL_RUNS,
  PICK_A_CASE_SOURCE,
  evalFormForAgent,
  evalFormProblem,
  evalRunInputOf,
  formatUsd,
  parseAllowTools,
  parseCaseTags,
  type EvalFormSettings,
  type EvalSubjectRef,
} from "./eval-view.js";
import { EvalModelsField, HINT_CLASS, LABEL_CLASS, NumberField } from "./EvalFormFields.js";
import { useStartEvalRun } from "./useStartEvalRun.js";
import { caseTitleOf } from "../agent/quality/case-words.js";
import type { ResourceRef } from "@stigmer/client";
import { RunEvalsVaults } from "./RunEvalsVaults.js";
import { heldWordsOf, keysListWords, missingKeysWords, useEvalRunKeys } from "./useEvalRunKeys.js";
import { useKnownOrgs } from "../organization/OrgProvider.js";

/** The most of the organization's plugins the compare picker lists. */
const COMPARE_PICKER_PAGE = 100;

/** The most names one rerun's glob joins, and its longest (the server's `GLOB_MAX_ALTERNATIVES`, `GLOB_MAX_LENGTH`). */
const MAX_GLOB_NAMES = 64;
const MAX_GLOB_LENGTH = 1024;

/**
 * The case glob that runs exactly these cases: the one name, or the names
 * as alternatives ("{a,b,c}"); empty, every case, when they are too many
 * for one glob.
 */
export function caseGlobOf(names: readonly string[]): string {
  if (names.length === 0) return "";
  if (names.length === 1) return names[0] ?? "";
  const glob = `{${names.join(",")}}`;
  return names.length <= MAX_GLOB_NAMES && glob.length <= MAX_GLOB_LENGTH ? glob : "";
}

/** The most cases and tries one eval run takes (the server's `EVAL_RUN_MAX_CASES` and `EVAL_RUN_MAX_TRIES`). */
const MAX_RUN_CASES = 200;
const MAX_RUN_TRIES = 1000;

export function RunEvalsForm({
  subject,
  attached,
  ownCaseCount,
  onStarted,
  variant = "section",
  only,
  ownCaseNames,
  pluginCaseCount,
  onCancel,
}: {
  readonly subject: EvalSubjectRef;
  /** On an agent, the slugs of the plugins it attaches. */
  readonly attached: readonly string[];
  /** On an agent with cases of its own (its evals), how many; `null` when it has none. */
  readonly ownCaseCount: number | null;
  readonly onStarted: (started: EvalRun) => void;
  /** A section with every setting in view, or a pop-up's body: whose cases first, the rest under More options. @default "section" */
  readonly variant?: "section" | "dialog";
  /** On an agent, only these of its own cases run (a rerun of the ones that didn't); every case when omitted. */
  readonly only?: readonly string[];
  /** The pop-up's: the agent's own cases by name, for their row's line. */
  readonly ownCaseNames?: readonly string[];
  /** The pop-up's: how many cases came with the plugins it attaches, when known. */
  readonly pluginCaseCount?: number;
  /** The pop-up's Cancel. */
  readonly onCancel?: () => void;
}) {
  const baseId = useId();
  const [more, setMore] = useState(false);
  // The More options row whose own field is open, in the pop-up.
  const [opened, setOpened] = useState<"model" | "plugin" | "some" | "tools" | "keys" | null>(null);
  const onAgent = subject.kind === "agent";
  // The shared vaults the run reads, and whether they hold what the agent's runs need.
  const [vaults, setVaults] = useState<readonly ResourceRef[]>([]);
  const agentRef = useMemo(
    () => (onAgent && subject.slug !== undefined && subject.slug !== "" ? { org: subject.org, slug: subject.slug } : null),
    [onAgent, subject.org, subject.slug],
  );
  const keys = useEvalRunKeys(agentRef, vaults);
  // Until what the agent's runs need is known, nothing is said of its keys and Run waits.
  const keysUnknown = agentRef !== null && !keys.known;
  const keysOwed = keys.missing.length > 0 || keysUnknown;
  const knownOrgs = useKnownOrgs();
  const { start, isStarting, error } = useStartEvalRun();
  const { plugins: orgPlugins } = usePluginList(onAgent ? subject.org : null, {
    pageSize: COMPARE_PICKER_PAGE,
  });
  const onlyGlob = only === undefined ? "" : caseGlobOf(only);
  // The pop-up starts with the agent's own cases alone when it has some, and
  // its plugins' cases when it has none; the section keeps its plugins ticked.
  const startsWithPlugins = onlyGlob === "" && (variant !== "dialog" || ownCaseCount === null);
  const [settings, setSettings] = useState<EvalFormSettings>(() =>
    onAgent
      ? { ...evalFormForAgent(startsWithPlugins ? attached : []), caseGlob: onlyGlob }
      : DEFAULT_EVAL_FORM,
  );
  const [costText, setCostText] = useState(String(settings.maxCostUsd));
  // Empty is each case's own runs, sent as 0.
  const [runsText, setRunsText] = useState("");
  const [tagsText, setTagsText] = useState("");
  const [toolsText, setToolsText] = useState("");
  const comparedSlug =
    orgPlugins.find((plugin) => plugin.id === settings.comparedPluginId)
      ?.slug ?? "";
  const defaultCaseSources =
    comparedSlug === "" ? attached : [comparedSlug];
  const sourceChoices = [
    ...attached,
    ...(comparedSlug === "" || attached.includes(comparedSlug)
      ? []
      : [comparedSlug]),
  ];
  const draft: EvalFormSettings = {
    ...settings,
    runs: runsText.trim() === "" ? 0 : Number(runsText),
    maxCostUsd: Number(costText),
    caseTags: parseCaseTags(tagsText),
    allowTools: parseAllowTools(toolsText),
  };
  const hasEvals = ownCaseCount !== null;
  const problem = evalFormProblem(draft, subject.kind, hasEvals);
  // Nothing picked is the form's starting point when the agent attaches no
  // plugin: said once Run evals is pressed, never at rest.
  const [askedToRun, setAskedToRun] = useState(false);
  const shownProblem =
    problem === PICK_A_CASE_SOURCE && !askedToRun ? null : problem;

  const pickCompared = (pluginId: string): void => {
    const slug = orgPlugins.find((plugin) => plugin.id === pluginId)?.slug ?? "";
    setSettings({
      ...settings,
      comparedPluginId: pluginId,
      caseSources: slug === "" ? attached : [slug],
    });
  };

  const toggleSource = (slug: string, on: boolean): void => {
    setSettings({
      ...settings,
      caseSources: on
        ? sourceChoices.filter(
            (each) => each === slug || settings.caseSources.includes(each),
          )
        : settings.caseSources.filter((each) => each !== slug),
    });
  };

  const onRun = async (): Promise<void> => {
    setAskedToRun(true);
    if (problem !== null) return;
    try {
      onStarted(await start(evalRunInputOf(subject, draft, defaultCaseSources, hasEvals, vaults)));
    } catch {
      // The hook keeps the error; the form shows it below.
    }
  };

  const compareSwitch = (label: string) => (
    <div className="stg:flex stg:items-center stg:gap-2">
      <Switch
        id={`${baseId}-compare`}
        checked={settings.compare}
        onCheckedChange={(compare) => setSettings({ ...settings, compare })}
        disabled={isStarting}
      />
      <label
        htmlFor={`${baseId}-compare`}
        className={FIELD_LABEL_CLASSES}
      >
        {label}
      </label>
    </div>
  );

  const modelsField = (
    <EvalModelsField
      id={`${baseId}-models`}
      switchLabel={
        onAgent
          ? "Run the agent as it runs, on its own harness and model"
          : "Use each case's own model"
      }
      settings={settings}
      disabled={isStarting}
      onChange={setSettings}
    />
  );
  const compareField = onAgent ? (
    <div className="stg:flex stg:flex-col stg:gap-1">
      <label htmlFor={`${baseId}-compared`} className={LABEL_CLASS}>
        Compare with a plugin
      </label>
      <Select
        id={`${baseId}-compared`}
        value={settings.comparedPluginId}
        disabled={isStarting}
        onChange={(event) => pickCompared(event.target.value)}
      >
        <option value="">No comparison</option>
        {orgPlugins.map((plugin) => (
          <option key={plugin.id} value={plugin.id}>
            {plugin.slug || plugin.name}
            {attached.includes(plugin.slug) ? " (attached)" : ""}
          </option>
        ))}
      </Select>
      <p className={HINT_CLASS}>
        Each case runs on the agent with this plugin and without it,
        whether the agent attaches it or not, so you see the difference
        it makes.
      </p>
    </div>
  ) : null;
  const compareAlso = onAgent && settings.comparedPluginId !== "" ? compareSwitch("Also run each case without the plugin") : null;
  const sourcesField = onAgent ? (
    <fieldset className="stg:m-0 stg:flex stg:min-w-0 stg:flex-col stg:gap-1 stg:border-0 stg:p-0">
      <legend className={LABEL_CLASS}>Whose cases run</legend>
      {sourceChoices.length === 0 && !hasEvals ? (
        <p className={HINT_CLASS}>
          Attach a plugin, compare one, or save a test from a
          conversation, to run its cases.
        </p>
      ) : (
        <div className={cn("stg:flex stg:gap-x-4 stg:gap-y-1", variant === "dialog" ? "stg:flex-col" : "stg:flex-wrap")}>
          {ownCaseCount !== null && (
            <label className="stg:inline-flex stg:cursor-pointer stg:items-center stg:gap-2 stg:text-xs stg:text-foreground">
              <Checkbox
                checked={settings.agentEvals}
                disabled={isStarting}
                onChange={(event) =>
                  setSettings({ ...settings, agentEvals: event.target.checked })
                }
              />
              This agent&apos;s cases ({ownCaseCount})
            </label>
          )}
          {sourceChoices.map((slug) => (
            <label
              key={`plugin:${slug}`}
              className="stg:inline-flex stg:cursor-pointer stg:items-center stg:gap-2 stg:text-xs stg:text-foreground"
            >
              <Checkbox
                checked={settings.caseSources.includes(slug)}
                disabled={isStarting}
                onChange={(event) =>
                  toggleSource(slug, event.target.checked)
                }
              />
              {variant === "dialog" ? `Cases that came with the plugin ${slug}` : slug}
            </label>
          ))}
        </div>
      )}
      <p className={HINT_CLASS}>
        {variant === "dialog"
          ? "A plugin\u2019s cases were written for the plugin; they may use only tools that read, unless you allow more."
          : "This agent\u2019s cases at their current version, with the compared plugin\u2019s cases when you compare one, else every plugin the agent attaches, unless you clear some."}
      </p>
    </fieldset>
  ) : null;
  const filtersField = onAgent ? (
    <div className="stg:grid stg:grid-cols-1 stg:gap-4 stg:sm:grid-cols-2">
      <TextField
        id={`${baseId}-case-glob`}
        label="Cases matching"
        hint={'Only the cases whose name matches, as in "review-*"; empty for every case.'}
        value={settings.caseGlob}
        disabled={isStarting}
        onChange={(caseGlob) => setSettings({ ...settings, caseGlob })}
      />
      <TextField
        id={`${baseId}-case-tags`}
        label="Case tags"
        hint="Only the cases carrying one of these tags, comma-separated; empty for every case."
        value={tagsText}
        disabled={isStarting}
        onChange={setTagsText}
      />
    </div>
  ) : null;
  const numbersField = (
    <div className="stg:grid stg:grid-cols-1 stg:gap-4 stg:sm:grid-cols-3">
      <NumberField
        id={`${baseId}-runs`}
        label="Tries per case"
        hint={`1 to ${MAX_EVAL_RUNS}, with and without the plugin each when compared; empty for each case's own, else 3.`}
        value={runsText}
        min={1}
        max={MAX_EVAL_RUNS}
        disabled={isStarting}
        onChange={setRunsText}
      />
      <NumberField
        id={`${baseId}-cost`}
        label="Cost limit (USD)"
        hint={`Estimated model spend, at most $${MAX_EVAL_COST_USD}.`}
        value={costText}
        min={0}
        max={MAX_EVAL_COST_USD}
        disabled={isStarting}
        onChange={setCostText}
      />
      <NumberField
        id={`${baseId}-concurrency`}
        label="Tries at once"
        hint={`1 to ${MAX_EVAL_CONCURRENCY}.`}
        value={String(settings.concurrency)}
        min={1}
        max={MAX_EVAL_CONCURRENCY}
        disabled={isStarting}
        onChange={(text) =>
          setSettings({ ...settings, concurrency: Number(text) })
        }
      />
    </div>
  );
  const pluginCompare = !onAgent
    ? compareSwitch("Also run each case without the plugin, to see the difference it makes")
    : null;
  const toolsField = onAgent ? (
    <div className="stg:flex stg:flex-col stg:gap-1">
      <label htmlFor={`${baseId}-allow-tools`} className={LABEL_CLASS}>
        Allowed tools
      </label>
      <TextArea
        id={`${baseId}-allow-tools`}
        rows={2}
        value={toolsText}
        onChange={(event) => setToolsText(event.target.value)}
        disabled={isStarting}
        placeholder={"Skill\nAgent"}
        className="stg:font-mono"
      />
      <p className={HINT_CLASS}>
        A try gets only the tools its case and this list grant, within
        the agent&apos;s own tool lists, so name the agent&apos;s
        working tools here: Skill for its skills, Agent for its
        hand-offs to subagents. One per line or comma-separated, in
        Claude Code&apos;s names, as in Bash(npm test *) or
        mcp__&lt;server&gt;__*.
      </p>
    </div>
  ) : null;
  const problemLine =
    shownProblem !== null ? (
      <p
        role={shownProblem === PICK_A_CASE_SOURCE ? "alert" : undefined}
        className="stg:text-xs stg:text-destructive"
      >
        {shownProblem}
      </p>
    ) : null;
  const errorLine = error !== null ? <FieldError>{error.message}</FieldError> : null;
  const keysPicker =
    agentRef !== null ? (
      <RunEvalsVaults org={subject.org} value={vaults} onChange={setVaults} heldOf={(vault) => heldWordsOf(vault, keys.needs)} disabled={isStarting} />
    ) : null;
  // Said before Run is pressed, the conversation's own rule: what no picked vault holds, or that every key is held.
  const keysLine = keysUnknown ? null : keysOwed ? (
    <p role="status" className="stg:m-0 stg:text-sm stg:text-status-error">
      {missingKeysWords(keys.missing)}
    </p>
  ) : keys.declares && vaults.length > 0 ? (
    <p role="status" className="stg:m-0 stg:text-sm stg:font-medium">
      Every key it needs is in a vault you picked.
    </p>
  ) : null;
  const orgName = knownOrgs?.find((each) => each.metadata?.id === subject.org)?.metadata?.name ?? "";
  const keysHint = `${orgName !== "" ? `${orgName}\u2019s` : "The organization\u2019s"} shared vaults; the first you pick that holds a key wins. My vault isn\u2019t offered: a run of the cases doesn\u2019t read anyone\u2019s own.`;
  const unknownWords =
    keys.unread !== null ? `What keys this agent needs couldn\u2019t be read: ${keys.unread.message}` : "Reading what keys this agent needs\u2026";
  const keysHeld = keysUnknown
    ? unknownWords
    : keysOwed
      ? `Pick a vault that holds ${keysListWords(keys.missing)} first.`
      : undefined;

  if (variant === "dialog") {
    // The cases it can count: its own, when picked, and its plugins', when the host knows how many.
    const rerun = onlyGlob !== "" && settings.caseGlob === onlyGlob && only !== undefined;
    const own = rerun ? only.length : (ownCaseCount ?? 0);
    const pluginsPicked = settings.caseSources.length > 0;
    const pluginsCounted = pluginsPicked && settings.comparedPluginId === "" && pluginCaseCount !== undefined;
    const counted = (settings.agentEvals && ownCaseCount !== null ? own : 0) + (pluginsCounted ? pluginCaseCount : 0);
    const tries = draft.runs > 0 ? draft.runs : 3;
    const triesTotal = counted * tries * (settings.comparedPluginId !== "" && settings.compare ? 2 : 1);
    // A typed pattern or tags narrow the cases in ways only the server
    // counts, so a filtered run is left to the server's own limit.
    const filtered = (settings.caseGlob.trim() !== "" && settings.caseGlob !== onlyGlob) || draft.caseTags.length > 0;
    const tooBig = !filtered && (counted > MAX_RUN_CASES || triesTotal > MAX_RUN_TRIES);
    const picked = settings.agentEvals || settings.caseSources.length > 0;
    const unknownPlugins = pluginsPicked && !pluginsCounted;
    const ownNames = (rerun ? only : (ownCaseNames ?? [])).map(caseTitleOf);
    const pluginRowCount = pluginCaseCount ?? 0;
    // A compared plugin's cases are the plugin row's, named by it, whether
    // or not the agent attaches it; otherwise the row is its plugins'.
    const pluginRowTitle =
      comparedSlug !== ""
        ? `Cases that came with ${comparedSlug}`
        : pluginCaseCount !== undefined
          ? `Cases that came with its plugins (${pluginRowCount})`
          : "Cases that came with its plugins";
    const pluginsWords = comparedSlug !== "" ? `the cases that came with ${comparedSlug}` : "its plugins\u2019 cases";
    return (
      <div className="stg:flex stg:flex-col stg:gap-4">
        <div role="group" aria-label="Which ones?" className="stg:flex stg:flex-col stg:divide-y stg:divide-border stg:rounded-lg stg:border stg:border-border">
          {ownCaseCount !== null && (
            <PickRow
              checked={settings.agentEvals}
              disabled={isStarting}
              onChange={(agentEvals) => setSettings({ ...settings, agentEvals })}
              title={rerun ? `The ${own} that didn\u2019t run` : `This agent\u2019s cases (${ownCaseCount})`}
              line={ownNames.join(", ")}
            />
          )}
          {(attached.length > 0 || comparedSlug !== "") && (
            <PickRow
              checked={pluginsPicked}
              disabled={isStarting}
              onChange={(on) => setSettings({ ...settings, caseSources: on ? defaultCaseSources : [] })}
              title={pluginRowTitle}
              line={
                comparedSlug !== ""
                  ? "Written for the plugin. They may use only tools that read, unless you allow more."
                  : "Written for the plugins. They may use only tools that read, unless you allow more."
              }
            />
          )}
          {ownCaseCount === null && attached.length === 0 && comparedSlug === "" && (
            <p className={cn(HINT_CLASS, "stg:m-0 stg:px-4 stg:py-3")}>
              Attach a plugin, compare one, or save a case from a conversation, to run its cases.
            </p>
          )}
        </div>
        {tooBig ? (
          <p role="status" className="stg:m-0 stg:rounded-md stg:bg-status-degraded-subtle stg:px-3 stg:py-2 stg:text-sm">
            <span className="stg:font-medium">
              Too many for one run: {counted.toLocaleString("en-US")} cases, {triesTotal.toLocaleString("en-US")} tries.
            </span>{" "}
            <span className="stg:text-muted-foreground">
              One run takes up to {MAX_RUN_CASES} cases and {MAX_RUN_TRIES.toLocaleString("en-US")} tries. Pick fewer, or fewer tries.
            </span>
          </p>
        ) : (
          <p className="stg:m-0 stg:text-sm">
            {!picked
              ? "Pick at least one."
              : `${filtered ? "The cases that match" : counted > 0 ? `${counted} ${counted === 1 ? "case" : "cases"}${unknownPlugins ? ` and ${pluginsWords}` : ""}` : `${pluginsWords.charAt(0).toUpperCase()}${pluginsWords.slice(1)}`} on the current version, ${draft.runs > 0 ? `${draft.runs} ${draft.runs === 1 ? "try" : "tries"} each` : "usually 3 tries each"}. Stops at ${formatUsd(draft.maxCostUsd)}.`}{" "}
            <span className="stg:text-muted-foreground">
              The agent&apos;s connections use the keys you pick; tools a case stands in for touch nothing.
            </span>
          </p>
        )}
        {agentRef !== null && keys.declares && (
          <div role="group" aria-label="Keys" className="stg:flex stg:flex-col stg:gap-2 stg:rounded-lg stg:border stg:border-border stg:px-4 stg:py-3">
            <span className="stg:text-sm stg:font-medium stg:text-foreground">Keys</span>
            <span className="stg:text-xs stg:text-muted-foreground">{keysHint}</span>
            {keysPicker}
            {keysLine}
          </div>
        )}
        <div>
          <button
            type="button"
            aria-expanded={more}
            aria-controls={`${baseId}-more`}
            onClick={() => setMore(!more)}
            className="stg:text-sm stg:text-foreground stg:underline stg:underline-offset-2 stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring"
          >
            {more ? "Fewer options" : "More options"}
          </button>
        </div>
        <div
          id={`${baseId}-more`}
          hidden={!more}
          className={cn(more ? "stg:flex" : "stg:hidden", "stg:flex-col stg:divide-y stg:divide-border stg:rounded-lg stg:border stg:border-border")}
        >
          <OptionRow label="Model" opened={opened === "model"} field={modelsField}>
            {settings.caseModels || settings.targets.length === 0
              ? "The agent\u2019s own."
              : `${settings.targets.length === 1 ? "Another model" : `${settings.targets.length} other models`}.`}{" "}
            <OptionLink onClick={() => setOpened(opened === "model" ? null : "model")}>Try other models</OptionLink>
          </OptionRow>
          <OptionRow label="A plugin" opened={opened === "plugin"} field={<>{compareField}{compareAlso}</>}>
            {comparedSlug === "" ? "None." : `${comparedSlug}.`}{" "}
            <OptionLink onClick={() => setOpened(opened === "plugin" ? null : "plugin")}>Try one with and without</OptionLink>
          </OptionRow>
          <OptionRow label="Only some" opened={opened === "some"} field={filtersField}>
            <OptionLink onClick={() => setOpened(opened === "some" ? null : "some")}>By name or by tag.</OptionLink>{" "}
            <span className="stg:text-muted-foreground">
              {settings.caseGlob.trim() === "" && draft.caseTags.length === 0 ? "All of them now." : "Some of them now."}
            </span>
          </OptionRow>
          <OptionRow label="Tries each">
            <span role="group" aria-label="Tries each" className="stg:inline-flex stg:gap-px stg:overflow-hidden stg:rounded-md stg:border stg:border-border stg:bg-border stg:text-xs">
              {TRIES_CHOICES.map(([runs, label]) => (
                <button
                  key={runs}
                  type="button"
                  aria-pressed={draft.runs === runs}
                  disabled={isStarting}
                  onClick={() => setRunsText(runs === 0 ? "" : String(runs))}
                  className={cn(
                    // The hairlines between the choices are the group's own colour
                    // showing between them, so no choice draws a border another meets.
                    "stg:px-2.5 stg:py-1 stg:text-xs stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-inset stg:focus-visible:ring-ring",
                    draft.runs === runs ? "stg:bg-foreground stg:text-background" : "stg:bg-popover stg:hover:bg-accent",
                  )}
                >
                  {label}
                </button>
              ))}
            </span>
          </OptionRow>
          <OptionRow label="Stops at">
            <span className="stg:inline-flex stg:items-center stg:gap-1">
              $
              <TextInput
                aria-label="Stops at, in dollars"
                inputMode="decimal"
                value={costText}
                disabled={isStarting}
                onChange={(event) => setCostText(event.target.value)}
                className="stg:w-20"
              />
            </span>
          </OptionRow>
          <OptionRow label="At once">
            <span className="stg:inline-flex stg:items-center stg:gap-2">
              <TextInput
                aria-label="Tries at once"
                inputMode="numeric"
                value={String(settings.concurrency)}
                disabled={isStarting}
                onChange={(event) => setSettings({ ...settings, concurrency: Number(event.target.value) })}
                className="stg:w-14"
              />
              {settings.concurrency === 1 ? "try" : "tries"}
            </span>
          </OptionRow>
          {agentRef !== null && !keys.declares && (
            <OptionRow label="Keys" opened={opened === "keys"} field={keysPicker}>
              <OptionLink onClick={() => setOpened(opened === "keys" ? null : "keys")}>
                {vaults.length === 0 ? "None picked." : `${vaults.length === 1 ? "One vault" : `${vaults.length} vaults`}.`}
              </OptionLink>{" "}
              <span className="stg:text-muted-foreground">
                {keysUnknown ? unknownWords : "This agent needs no key. Pick shared vaults if a tool of a case asks for one."}
              </span>
            </OptionRow>
          )}
          <OptionRow label="Extra tools" opened={opened === "tools"} field={toolsField}>
            <OptionLink onClick={() => setOpened(opened === "tools" ? null : "tools")}>
              {draft.allowTools.length === 0 ? "None." : `${draft.allowTools.length === 1 ? "One" : draft.allowTools.length} allowed.`}
            </OptionLink>{" "}
            <span className="stg:text-muted-foreground">A case uses only the tools it lists, and any you allow here.</span>
          </OptionRow>
        </div>
        {problemLine}
        {errorLine}
        <div className="stg:sticky stg:bottom-0 stg:-mx-6 stg:mt-2 stg:flex stg:items-center stg:justify-end stg:gap-2 stg:border-t stg:border-border stg:bg-popover stg:px-6 stg:py-3">
          {onCancel !== undefined && (
            <Button variant="outline" size="sm" onClick={onCancel}>
              Cancel
            </Button>
          )}
          <Button
            size="sm"
            disabled={(problem !== null && problem !== PICK_A_CASE_SOURCE) || isStarting || tooBig || keysOwed}
            {...(keysHeld !== undefined ? { title: keysHeld } : {})}
            onClick={() => void onRun()}
          >
            <Play aria-hidden className="stg:size-3.5" />
            {isStarting ? "Starting\u2026" : counted > 0 && !unknownPlugins && !filtered ? `Run ${counted}` : "Run them"}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <Section title="Run evals">
      <div className="stg:flex stg:flex-col stg:gap-4">
        <p className="stg:text-xs stg:text-muted-foreground">
          {onAgent
            ? "Every case runs on the agent as it runs, or on each model you pick, on the agent's current version."
            : "Every case runs on its own model, or on each model you pick, with the plugin and without it."}{" "}
          Every try is a real conversation, charged to this organization; the
          cost limit stops new tries once it is reached.
        </p>
        {modelsField}
        {compareField}
        {compareAlso}
        {sourcesField}
        {filtersField}
        {numbersField}
        {pluginCompare}
        {toolsField}
        {keysPicker !== null && (
          <div className="stg:flex stg:flex-col stg:gap-1">
            <span className={LABEL_CLASS}>Keys</span>
            {keysPicker}
            <p className={HINT_CLASS}>{keysHint}</p>
            {keysLine}
          </div>
        )}
        {problemLine}
        <div>
          <Button
            disabled={(problem !== null && problem !== PICK_A_CASE_SOURCE) || isStarting || keysOwed}
            onClick={() => void onRun()}
          >
            {isStarting ? "Starting\u2026" : "Run evals"}
          </Button>
        </div>
        {errorLine}
      </div>
    </Section>
  );
}

function TextField({
  id,
  label,
  hint,
  value,
  disabled,
  onChange,
}: {
  readonly id: string;
  readonly label: string;
  readonly hint: string;
  readonly value: string;
  readonly disabled: boolean;
  readonly onChange: (text: string) => void;
}) {
  return (
    <div className="stg:flex stg:flex-col stg:gap-1">
      <label htmlFor={id} className={LABEL_CLASS}>
        {label}
      </label>
      <TextInput
        id={id}
        type="text"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
      />
      <p className={HINT_CLASS}>{hint}</p>
    </div>
  );
}


/** Tries each, as the pop-up offers it: each case's own count, or 3, 10 or 20. */
const TRIES_CHOICES: readonly (readonly [number, string])[] = [
  [0, "As written"],
  [3, "3"],
  [10, "10"],
  [20, "20"],
];

/** One of Which ones?' rows: a box to tick, a title and its line. */
function PickRow({
  checked,
  disabled,
  onChange,
  title,
  line,
}: {
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly title: string;
  readonly line: string;
}) {
  return (
    <label className="stg:flex stg:cursor-pointer stg:items-start stg:gap-3 stg:px-4 stg:py-3">
      <Checkbox checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} className="stg:mt-0.5" />
      <span className="stg:flex stg:min-w-0 stg:flex-col stg:gap-0.5">
        <span className="stg:text-sm stg:font-medium stg:text-foreground">{title}</span>
        {line !== "" && <span className="stg:break-words stg:text-xs stg:text-muted-foreground">{line}</span>}
      </span>
    </label>
  );
}

/** One of More options' rows: its name, what it is now, and its field under it once opened. */
function OptionRow({
  label,
  children,
  opened = false,
  field,
}: {
  readonly label: string;
  readonly children: ReactNode;
  readonly opened?: boolean;
  readonly field?: ReactNode;
}) {
  return (
    <div className="stg:flex stg:flex-col stg:gap-3 stg:px-4 stg:py-2.5">
      <div className="stg:grid stg:grid-cols-[7rem_minmax(0,1fr)] stg:items-center stg:gap-3 stg:text-sm">
        <span className="stg:text-muted-foreground">{label}</span>
        <span className="stg:min-w-0">{children}</span>
      </div>
      {opened && field}
    </div>
  );
}

/** A More options row's link that opens its field. */
function OptionLink({ onClick, children }: { readonly onClick: () => void; readonly children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="stg:text-sm stg:text-foreground stg:underline stg:underline-offset-2 stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring"
    >
      {children}
    </button>
  );
}
