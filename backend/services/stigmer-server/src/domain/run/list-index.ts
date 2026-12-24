/**
 * The agent-execution list index (store/list-index.ts): the kind whose
 * rows are the fattest in the store (every message and tool call of a run
 * rides the row), so a lane that decodes the whole kind to keep one
 * session's runs pays for every run on the platform. `session` is the key
 * `listBySession` reads; `grades` is the judge label's value, which the
 * grading workflow's start reads to find the judge run an earlier attempt
 * created (temporal/grading/judge-activities.ts); `eval_run` is the
 * reserved eval run label's value (domain/eval-run/constants.ts), which a
 * try's start and the spend read take to find the try's run by the eval
 * run and its run name (temporal/evals/case-activities.ts);
 * `routine` is the routine label's value (domain/routine/labels.ts),
 * which a schedule fire reads to find the run an earlier attempt of the
 * same fire created, by the routine and the fire's deterministic name
 * (temporal/routine/run-starter.ts);
 * `working_session` is the session while the run is working (pending or
 * in progress), which a write that appends session events counts its
 * session's other working runs by, from the key table alone
 * (domain/session/events/run-writes.ts); `waiting_session` is the session
 * while the run waits for a person's answer, by which the same write finds
 * the session's waiting runs and their open asks; `paused_session` is the
 * session while the run is paused, by which a session's queue knows a
 * message cannot wait for it (domain/run/send-message.ts); `working` is
 * held by every working run, whatever its session, with the one value
 * `Run`, by which the stalled-run checker reads the server's working runs
 * (stalled-runs.ts, stigmer#3120); `agent` is the agent the
 * run recorded (status.agent_id), by which the agent usage report reads one
 * agent's runs in an organization (usage.ts); `ended_unanswered` is that
 * agent while the run's phase is failed or terminated, by which the agent
 * quality report counts the runs that ended with no answer to grade
 * without decoding the agent's every run (domain/score/quality.ts); the
 * organization and the
 * creation order are every declaration's. Revision 2 added `grades`,
 * revision 3 `plugin_eval`, revision 4 `working_session`, revision 5
 * `schedule`, revision 6 took waiting runs out of `working_session` into
 * `waiting_session`, revision 7 added `agent`, and revision 8 renamed
 * `plugin_eval` to `eval_run` with its label, revision 9 renamed
 * `schedule` to `routine` with its label, revision 10 added
 * `paused_session`, revision 11 `working`, and revision 12
 * `ended_unanswered`: the store derives every
 * existing run's keys again once, at open.
 *
 * A change to `keys` bumps `revision` (boot/__tests__/list-indexes.test.ts
 * pins the pair).
 */
import { RunSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";

import { declareListIndex, field, fieldWhen, label } from "../../store/list-index.js";
import { EVAL_RUN_LABEL } from "../eval-run/constants.js";
import { ROUTINE_ID_LABEL_KEY } from "../routine/labels.js";
import { GRADES_RUN_LABEL } from "../score/judge/judge-run.js";
import {
  ENDED_UNANSWERED_PHASES,
  PAUSED_PHASES,
  WAITING_PHASES,
  WORKING_PHASES,
} from "./phases.js";

export const agentExecutionListIndex = declareListIndex({
  kind: ApiResourceKind.run,
  schema: RunSchema,
  revision: 12,
  keys: {
    session: field("spec.session_id"),
    grades: label(GRADES_RUN_LABEL),
    eval_run: label(EVAL_RUN_LABEL),
    routine: label(ROUTINE_ID_LABEL_KEY),
    working_session: fieldWhen("spec.session_id", "status.phase", WORKING_PHASES),
    waiting_session: fieldWhen("spec.session_id", "status.phase", WAITING_PHASES),
    paused_session: fieldWhen("spec.session_id", "status.phase", PAUSED_PHASES),
    agent: field("status.agent_id"),
    ended_unanswered: fieldWhen("status.agent_id", "status.phase", ENDED_UNANSWERED_PHASES),
    // Every working run on the server, whatever its organization or
    // session: the stalled-run checker's read (stalled-runs.ts). The value
    // is the constant `Run` (`kind`): a query matches a key by its value
    // and has no "holds this key" predicate (store/list-index.ts), so the
    // one value every working run holds is how it reads them all.
    working: fieldWhen("kind", "status.phase", WORKING_PHASES),
  },
});
