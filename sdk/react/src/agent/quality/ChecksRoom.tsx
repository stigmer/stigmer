"use client";

/**
 * Quality's Checks: how the agent's real conversations were checked over
 * the last 7, 30 or 90 days (`AgentQualityReportView`), with the AI judge
 * as one line and a pop-up. The line says what the judge does and costs
 * ("An AI model reads about 1 in 10 finished runs, up to $10 a month, with
 * Claude Sonnet 4.6. $1.20 used in December."), or, while it is off, what
 * turning it on would do; a guest reads who sets it and whose key it runs
 * on. An editor changes it in the pop-up, which holds the judge's own
 * form (`JudgeSettings.tsx`), unchanged. When the judge can't grade, a
 * notice above its questions says why and what to do: its model has no
 * key (add one in Models & providers, or pick another model), or the
 * month's limit is reached (when it starts again, or change the limit).
 * A judge whose settings can't be read says so, its grades still shown.
 * All visual properties flow through `--stgm-*` tokens.
 * Pinned by `__tests__/ChecksRoom.test.tsx`.
 */

import { useState } from "react";
import { TriangleAlert } from "lucide-react";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { Button } from "../../button/Button.js";
import { LinkButton } from "../../button/LinkButton.js";
import { keyPhrase } from "../../models/provider-presentation.js";
import { useOrg } from "../../organization/OrgProvider.js";
import { AgentQualityReportView } from "../../score/AgentQualityReportView.js";
import type { QualityWindow } from "../../score/quality-view.js";
import { limitWords } from "../../scoring-rule/grading-settings.js";
import { JudgeSettingsForm, useJudgeState, type JudgeState } from "./JudgeSettings.js";
import { QualityDialog } from "./QualityDialog.js";
import { plural } from "./quality-words.js";
import type { AgentViewerNames } from "../useAgentViewer.js";

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
] as const;

/** "December" for "2026-12"; empty when the period isn't one. */
export function monthOf(period: string): string {
  const month = Number(period.slice(5, 7));
  return MONTHS[month - 1] ?? "";
}

/** "January 1" for "2026-12": the day grading starts again. */
export function nextMonthStartOf(period: string): string {
  const month = Number(period.slice(5, 7));
  const next = MONTHS[month % 12];
  return next === undefined ? "the first of next month" : `${next} 1`;
}

/** Props for {@link ChecksRoom}. */
export interface ChecksRoomProps {
  readonly agent: Agent;
  readonly viewer: AgentViewerNames;
  readonly editable: boolean;
  readonly modelsHubHref: string;
  /** The days counted, the room's own; Quality keeps them while another room is open. */
  readonly days: QualityWindow;
  readonly onDaysChange: (days: QualityWindow) => void;
  /** The judge's state, when the frame already reads it for its menu's mark; read here when omitted. */
  readonly judge?: JudgeState;
}

/** "$1.20" */
function usd(amount: number): string {
  return `$${amount.toFixed(2)}`;
}

/** The judge's line under its name (the module header). */
function JudgeLine({
  judge,
  viewer,
  editable,
  org,
  onOpen,
}: {
  readonly judge: JudgeState;
  readonly viewer: AgentViewerNames;
  readonly editable: boolean;
  readonly org: string;
  readonly onOpen: () => void;
}) {
  if (judge.isLoading) {
    return <span className="stg:block stg:h-3 stg:w-32 stg:animate-pulse stg:rounded stg:bg-muted" />;
  }
  if (judge.error !== null) {
    return (
      <div className="stg:flex stg:flex-col stg:gap-1.5">
        <p className="stg:m-0 stg:text-status-failed">
          Its settings couldn&apos;t be read: the store did not answer. Its grades are here, and nothing changed.
        </p>
        <div>
          <Button variant="outline" size="xs" onClick={judge.refetch}>
            Try again
          </Button>
        </div>
      </div>
    );
  }
  const { settings } = judge;
  const limit = limitWords(settings.monthlyLimitUsd);
  const often = settings.oneIn === 1 ? "every finished run" : `about 1 in ${settings.oneIn} finished runs`;
  const month = monthOf(judge.period);
  const acts = editable && !viewer.guest;
  return (
    <div className="stg:flex stg:flex-col stg:gap-1.5">
      {settings.enabled ? (
        <p className="stg:m-0">
          An AI model reads {often}, up to {limit} a month, with {judge.modelName}.
          {month !== "" ? ` ${usd(judge.spentUsd)} used in ${month}.` : ""}
        </p>
      ) : (
        <p className="stg:m-0">
          Off. {acts ? "Turn it on and an" : "While it\u2019s on, an"} AI model reads {often}, with {judge.modelName}, up to{" "}
          {limit} a month on {org}&apos;s own key.
        </p>
      )}
      {viewer.guest && (
        <p className="stg:m-0">
          The people who edit this agent in {viewer.owner ?? "the organization that owns it"} set this. Here it runs on{" "}
          {viewer.here ?? "your organization"}&apos;s own key.
        </p>
      )}
      {acts && (
        <div>
          <Button variant="outline" size="xs" onClick={onOpen}>
            {settings.enabled ? "Change" : "Turn it on"}
          </Button>
        </div>
      )}
    </div>
  );
}

/** Why the judge can't grade, and what to do (the module header). */
function JudgeTrouble({
  judge,
  editable,
  org,
  modelsHubHref,
  onOpen,
}: {
  readonly judge: JudgeState;
  readonly editable: boolean;
  readonly org: string;
  readonly modelsHubHref: string;
  readonly onOpen: () => void;
}) {
  const trouble = judge.trouble;
  if (trouble === undefined) return null;
  let head: string;
  let line: string;
  let acts = null;
  if (trouble.kind === "limit") {
    const month = monthOf(judge.period);
    head = `Grading has stopped for ${month === "" ? "this month" : month}.`;
    line = `Each grade sets $0.25 aside first, and less than that is left of the ${limitWords(judge.settings.monthlyLimitUsd)} limit. ${plural(judge.notGraded, "run")} ${judge.notGraded === 1 ? "wasn\u2019t" : "weren\u2019t"} graded. It starts again on ${nextMonthStartOf(judge.period)}.`;
    if (editable) {
      acts = (
        <Button variant="outline" size="xs" onClick={onOpen}>
          Change the limit
        </Button>
      );
    }
  } else {
    head =
      judge.notGraded > 0
        ? `${plural(judge.notGraded, "run")} ${judge.notGraded === 1 ? "wasn\u2019t" : "weren\u2019t"} graded.`
        : "Runs aren\u2019t graded.";
    line =
      trouble.kind === "no-key"
        ? `${trouble.model} needs ${keyPhrase(trouble.provider)}, and ${org} has none. Add one in Models & providers, or pick another model.`
        : `The judge\u2019s model has no key in ${org}. Add one in Models & providers, or pick another model.`;
    if (editable) {
      acts = (
        <>
          <LinkButton variant="outline" size="xs" href={modelsHubHref}>
            Add a key
          </LinkButton>
          <Button variant="outline" size="xs" onClick={onOpen}>
            Pick another model
          </Button>
        </>
      );
    }
  }
  return (
    <div
      role="status"
      className="stg:mb-3 stg:flex stg:gap-2.5 stg:rounded-md stg:bg-status-degraded-subtle stg:px-3 stg:py-2.5"
    >
      <TriangleAlert aria-hidden className="stg:mt-0.5 stg:size-4 stg:shrink-0 stg:text-status-degraded" />
      <div className="stg:flex stg:flex-col stg:gap-1.5">
        <p className="stg:m-0 stg:text-sm">
          <span className="stg:font-medium">{head}</span> <span className="stg:text-muted-foreground">{line}</span>
        </p>
        {acts !== null && <div className="stg:flex stg:flex-wrap stg:gap-2">{acts}</div>}
      </div>
    </div>
  );
}

/** Checks (the module header). */
export function ChecksRoom({ agent, viewer, editable, modelsHubHref, days, onDaysChange, judge: given }: ChecksRoomProps) {
  const own = useJudgeState(given === undefined ? agent : null);
  const judge = given ?? own;
  const [open, setOpen] = useState(false);
  const { activeOrg } = useOrg();
  const org = activeOrg?.metadata?.name || activeOrg?.metadata?.slug || "your organization";
  const close = () => {
    setOpen(false);
    judge.refetch();
  };
  return (
    <>
      <AgentQualityReportView
        agent={agent}
        days={days}
        onDaysChange={onDaysChange}
        judgeOn={judge.isLoading || judge.error !== null || judge.settings.enabled}
        judge={<JudgeLine judge={judge} viewer={viewer} editable={editable} org={org} onOpen={() => setOpen(true)} />}
        judgeTrouble={
          <JudgeTrouble
            judge={judge}
            editable={editable && !viewer.guest}
            org={org}
            modelsHubHref={modelsHubHref}
            onOpen={() => setOpen(true)}
          />
        }
      />
      <QualityDialog
        open={open}
        onClose={close}
        title={judge.settings.enabled ? "The AI judge" : "Turn on the AI judge"}
        description="It reads a finished run, asks four questions and gives a reason for each. It can be wrong: treat a grade as a reason to look closer."
        bodyLabel="The AI judge's settings"
        width="2xl"
        footer={false}
      >
        {open && (
          <JudgeSettingsForm
            key={agent.metadata?.id ?? ""}
            agent={agent}
            editable={editable && !viewer.guest}
            modelsHubHref={modelsHubHref}
            orgName={viewer.guest ? (viewer.owner ?? "") : org === "your organization" ? "" : org}
            onClose={close}
          />
        )}
      </QualityDialog>
    </>
  );
}
