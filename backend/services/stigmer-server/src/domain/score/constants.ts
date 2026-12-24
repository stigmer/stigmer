/**
 * Score domain constants: the metrics the server writes and the refusal copy the
 * create and update chains answer with. The copy is wire contract: the
 * console and the CLI show it as given, and the conformance suite pins
 * it.
 */

/** A person's thumbs on a run's final answer. */
export const FEEDBACK_METRIC = "feedback";

/** The platform's free checks on a completed run (checks/). */
export const RUN_HEALTH_METRIC = "run-health";

/** An AI judge's verdict on a completed run (judge/). */
export const JUDGE_METRIC = "judge";

/** An eval run's checks on one try of one of its cases (domain/eval-run/). */
export const EVAL_METRIC = "eval";

/** The refusal of a person's source from anyone but a first-party person. */
export const HUMAN_SOURCE_REFUSED_MESSAGE =
  "only a person can rate a run with their own sign-in or API key";

/** The refusal of a check's source from anyone but the server itself. */
export const CHECK_SOURCE_REFUSED_MESSAGE =
  "run-health scores are written by the platform's checks, never through the API";

/** The refusal of a judge's source from anyone but the server itself. */
export const JUDGE_SOURCE_REFUSED_MESSAGE =
  "judge scores are written by the platform's AI grading, never through the API";

/** The refusal of an eval run's source from anyone but the server itself. */
export const EVAL_SOURCE_REFUSED_MESSAGE =
  "eval scores are written by the platform's eval runs, never through the API";

/** The create lane's deny copy when the caller cannot see the run. */
export const SCORE_CREATE_DENIED_MESSAGE = "unauthorized to score run";

/** The refusal of a metric the source does not give. */
export const SCORE_METRIC_SOURCE_MISMATCH_MESSAGE = `a person gives the metric "${FEEDBACK_METRIC}" (score_source_human), the platform's checks give "${RUN_HEALTH_METRIC}" (score_source_check) and its AI judge gives "${JUDGE_METRIC}" (score_source_judge) and an eval run gives "${EVAL_METRIC}" (score_source_eval)`;

/** The refusal of a comment on a score no person gave. */
export const SCORE_COMMENT_HUMAN_ONLY_MESSAGE =
  "spec.comment is accepted on a person's feedback only";

/** The refusal of a judge model on a score no judge gave. */
export const SCORE_JUDGE_MODEL_JUDGE_ONLY_MESSAGE =
  "spec.judge_model is accepted on a judge's score only";

/** The refusal of criteria on a person's feedback. */
export const SCORE_CRITERIA_NOT_HUMAN_MESSAGE =
  "spec.criteria is written by the platform's checks, never on a person's feedback";

/**
 * The refusal of an evaluator version on a person's feedback: thumbs come
 * from no versioned checks or rubric, and an agent's quality report keeps
 * one tally per metric and version, so a person naming a version of their
 * own would split the thumbs and put their text on the agent's page.
 */
export const SCORE_EVALUATOR_VERSION_NOT_HUMAN_MESSAGE =
  "spec.evaluator_version names the platform's checks or rubrics, never a person's feedback";

/** The refusal of a person's feedback with no thumbs. */
export const FEEDBACK_VALUE_REQUIRED_MESSAGE =
  "feedback needs a value: spec.passed true for thumbs up, false for thumbs down";

/** The refusal of a score on a run that has not completed. */
export function runNotCompletedMessage(runId: string): string {
  return `run ${runId} has not completed; only a completed run is scored`;
}

/** The refusal of an organization that is not the run's. */
export function scoreOrgMismatchMessage(runOrg: string): string {
  return `metadata.org must be the run's organization (${runOrg})`;
}

/** The refusal of a second rating of one run by one person. */
export function feedbackExistsMessage(scoreId: string): string {
  return `you already rated this run (score ${scoreId}); update that score to change it`;
}

/** The refusal of a second run-health score from one version of the checks. */
export function runHealthExistsMessage(scoreId: string): string {
  return `this run already has a run-health score from these checks (score ${scoreId})`;
}

/** The refusal of a second judge score from one version of the rubrics. */
export function judgeExistsMessage(scoreId: string): string {
  return `this run already has a judge score from these rubrics (score ${scoreId})`;
}

/** The refusal of a second eval score from one version of a plugin's suite. */
export function evalExistsMessage(scoreId: string): string {
  return `this run already has an eval score from this suite (score ${scoreId})`;
}

/** The refusal of an update to a score no person gave. */
export const SCORE_UPDATE_HUMAN_ONLY_MESSAGE =
  "only a person's feedback can be changed; a check's verdict is final";

/** The refusal of an update that changes anything but the value and comment. */
export const SCORE_UPDATE_FIELDS_MESSAGE =
  "only spec.passed and spec.comment of a person's feedback can change";

/** The not-graded reason when a run's grading could not start. */
export const GRADING_NOT_STARTED_REASON = "grading could not start";

/**
 * The reasons a run picked for AI grading is not graded. Each is shown as
 * given, on the run and on the agent's Quality tab, so each is written for
 * the person reading it.
 */
export const JUDGE_LIMIT_REACHED_REASON = "spending limit reached";
export const JUDGE_BUSY_REASON = "the platform was busy";
export const JUDGE_CANNOT_ACT_REASON = "grading cannot act for this agent";
export const JUDGE_NOT_STARTED_REASON = "the judge could not start";
/**
 * The judge's model needs a provider key the organization lacks; names no
 * model, so a month's reasons group as one. The console matches this exact
 * text to say so above the judge's settings
 * (`sdk/react/src/agent/quality/JudgeSettings.tsx`, its `JUDGE_NO_KEY_REASON`): a
 * change here changes that copy too.
 */
export const JUDGE_NO_KEY_REASON =
  "the judge's model has no key in this organization";
export const JUDGE_NOT_FINISHED_REASON = "the judge did not finish";
export const JUDGE_COST_CAP_REASON = "the judge reached its cost cap";
export const JUDGE_RUN_FAILED_REASON = "the judge run failed";
export const JUDGE_UNREADABLE_REASON = "the judge's answer could not be read";
