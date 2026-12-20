/**
 * listCasesBySession — the eval cases made from one conversation's
 * answers, newest first, each with the newest eval run of it, so a
 * conversation can show, under each answer, the test made from it and how
 * that test last ran. A conversation's cases are kept by the agent it ran,
 * so they are that agent's evals' (agent-evals.ts).
 *
 * Authorized as the score list of a session is: can_view on the session,
 * declared on the method (eval/v1/query.proto). What it reads:
 *
 *   - the session, for its organization and the agent it ran (NotFound
 *     when it is gone; no cases when it ran no agent);
 *   - that agent's evals, through the eval list index's agent key, and
 *     can_view on them: a caller who may not view them gets no cases. The
 *     sources live in the evals' status (status.case_sources, written by
 *     addCaseFromRun's push, push.ts);
 *   - one page of the agent's eval runs (the eval run list index's agent
 *     key, newest first, EVAL_CASES_BY_SESSION_EVAL_RUNS of them): the
 *     first that ran the case (status.evals names the evals and the case)
 *     or, still pending, was asked to (spec.cases names the agent's evals,
 *     or is empty, which runs them, and case_glob takes the case), and that
 *     the caller may view, is the case's newest eval run. An eval run is
 *     authorized as EvalRunQueryController.listByAgent authorizes each of
 *     its rows, by can_view on the eval run itself; and only the candidates
 *     that match a case are asked about, newest first, until one is
 *     allowed.
 *
 * Proven by __tests__/eval-case-sources-composed.test.ts and the eval
 * conformance suites.
 */
import { create } from "@bufbuild/protobuf";
import { timestampMs } from "@bufbuild/protobuf/wkt";
import type { HandlerContext } from "@connectrpc/connect";

import type { Eval } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import { EvalCaseSourceListSchema, SessionEvalCaseSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/io_pb";
import type {
  EvalCaseSourceList,
  ListEvalCasesBySessionRequest,
  SessionEvalCase,
} from "@stigmer/apis/ai/stigmer/agentic/eval/v1/io_pb";
import { EvalQueryController } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/query_pb";
import { EvalRunSchema } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import type { EvalRun } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import { EvalRunPhase } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import { SessionSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/api_pb";
import type { Session } from "@stigmer/apis/ai/stigmer/agentic/session/v1/api_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { IamPermission } from "@stigmer/apis/ai/stigmer/iam/v1/enum_pb";

import type { Authorizer } from "../../extensions/authorizer.js";
import type { CallerIdentity } from "../../extensions/identity.js";
import { isServerComposedRequest } from "../../extensions/identity.js";
import { internalError, notFoundError } from "../../pipeline/errors.js";
import { apiResourceKindKey } from "../../pipeline/interceptors/apiresource.js";
import { callerIdentityOf } from "../../pipeline/interceptors/auth.js";
import { newPipeline } from "../../pipeline/pipeline.js";
import { RequestContext } from "../../pipeline/request-context.js";
import { evaluateAuthorizer, newAuthorizeStep } from "../../pipeline/steps/authorize.js";
import { decodeOrSkip } from "../../pipeline/steps/list-page.js";
import { newValidateProtoStep } from "../../pipeline/steps/validation.js";
import { ResourceNotFoundError } from "../../store/interface.js";
import { compileGlob } from "../eval-run/glob.js";
import { evalRunListIndex } from "../eval-run/list-index.js";
import { evalOfAgent } from "./agent-evals.js";
import { EVAL_CASES_BY_SESSION_EVAL_RUNS, EVAL_CASES_BY_SESSION_MAX } from "./constants.js";
import type { EvalControllerDeps } from "./controller.js";

type Desc = typeof EvalQueryController.method.listCasesBySession.input;

/** The handler: the method's Authorize step and proto rules, then the read the module header describes. */
export async function listCasesBySession(
  deps: EvalControllerDeps,
  req: ListEvalCasesBySessionRequest,
  ctx: HandlerContext,
): Promise<EvalCaseSourceList> {
  const caller = callerIdentityOf(ctx);
  const reqCtx = new RequestContext(EvalQueryController.method.listCasesBySession.input, req, caller, ctx.values.get(apiResourceKindKey));
  await newPipeline<Desc>("eval-listCasesBySession", deps.logger)
    .addStep(newAuthorizeStep(EvalQueryController.method.listCasesBySession, deps.authorizer))
    .addStep(newValidateProtoStep())
    .build()
    .execute(reqCtx);

  const session = await sessionOrNotFound(deps, req.sessionId);
  const org = session.metadata?.org ?? "";
  const agentId = session.status?.agentId ?? "";
  const evals = agentId === "" ? undefined : await evalOfAgent(deps.store, deps.logger, agentId);
  if (evals === undefined || !(await mayView(deps.authorizer, caller, ApiResourceKind.eval, evals.metadata?.id ?? ""))) {
    return create(EvalCaseSourceListSchema, { entries: [] });
  }
  const cases = casesOf(evals, req.sessionId);
  const latest = await latestEvalRunsOf(deps, caller, org, agentId, cases);
  for (const entry of cases) {
    entry.latestEvalRunId = latest.get(entry) ?? "";
  }
  return create(EvalCaseSourceListSchema, { entries: cases });
}

async function sessionOrNotFound(deps: EvalControllerDeps, sessionId: string): Promise<Session> {
  try {
    return await deps.store.getResource(ApiResourceKind.session, sessionId, SessionSchema);
  } catch (error) {
    if (error instanceof ResourceNotFoundError) {
      throw notFoundError("session", sessionId);
    }
    throw internalError(error, "failed to load session");
  }
}

/** The session's cases in the agent's evals, newest first, at most EVAL_CASES_BY_SESSION_MAX. */
function casesOf(evals: Eval, sessionId: string): SessionEvalCase[] {
  const cases = (evals.status?.caseSources ?? [])
    .filter((source) => source.sessionId === sessionId)
    .map((source) =>
      create(SessionEvalCaseSchema, {
        evalId: evals.metadata?.id ?? "",
        caseName: source.caseName,
        runId: source.runId,
        addedAt: source.addedAt,
      }),
    );
  const at = (entry: SessionEvalCase): number => (entry.addedAt === undefined ? 0 : timestampMs(entry.addedAt));
  return cases.sort((a, b) => at(b) - at(a)).slice(0, EVAL_CASES_BY_SESSION_MAX);
}

/**
 * Each case's newest eval run on the agent, by entry: one page of the
 * agent's eval runs; for each case, its matching eval runs newest first,
 * each asked can_view until one is allowed. A case with no eval run the
 * caller may view has none.
 */
async function latestEvalRunsOf(
  deps: EvalControllerDeps,
  caller: CallerIdentity,
  org: string,
  agentId: string,
  cases: ReadonlyArray<SessionEvalCase>,
): Promise<Map<SessionEvalCase, string>> {
  const latest = new Map<SessionEvalCase, string>();
  if (cases.length === 0) return latest;
  const evalRuns = await evalRunsOfAgent(deps, org, agentId);
  const viewable = new Map<string, boolean>();
  const mayViewRun = async (evalRunId: string): Promise<boolean> => {
    const known = viewable.get(evalRunId);
    if (known !== undefined) return known;
    const allowed = await mayView(deps.authorizer, caller, ApiResourceKind.eval_run, evalRunId);
    viewable.set(evalRunId, allowed);
    return allowed;
  };
  for (const entry of cases) {
    for (const evalRun of evalRuns) {
      const id = evalRun.metadata?.id ?? "";
      if (id !== "" && ranCase(evalRun, entry) && (await mayViewRun(id))) {
        latest.set(entry, id);
        break;
      }
    }
  }
  return latest;
}

/**
 * Whether the caller may view the row, asked as listByAgent asks of each
 * of its rows; the server acting as itself may.
 */
export async function mayView(
  authorizer: Authorizer,
  caller: CallerIdentity,
  kind: ApiResourceKind,
  resourceId: string,
): Promise<boolean> {
  if (isServerComposedRequest(caller)) return true;
  const decision = await evaluateAuthorizer(authorizer, caller, {
    permission: IamPermission.can_view,
    resourceKind: kind,
    resourceId,
  });
  if (decision.kind === "unavailable") {
    throw internalError(decision.cause, "failed to authorize the conversation's eval cases");
  }
  return decision.kind === "allow";
}

/** One page of the agent's eval runs in the organization, newest first. */
async function evalRunsOfAgent(deps: EvalControllerDeps, org: string, agentId: string): Promise<EvalRun[]> {
  let rows;
  try {
    rows = await deps.store.queryResources(evalRunListIndex, {
      org,
      anyKey: [{ name: "agent", value: agentId }],
      limit: EVAL_CASES_BY_SESSION_EVAL_RUNS,
    });
  } catch (error) {
    throw internalError(error, "failed to list eval runs");
  }
  const decode = decodeOrSkip(EvalRunSchema, { logger: deps.logger, message: "Failed to unmarshal eval run, skipping" });
  return rows.flatMap((row) => decode(row.data) ?? []);
}

/**
 * Whether the eval run ran the case: its status names the agent's evals
 * with the case; or, still pending (its status names no evals yet), its
 * spec runs the agent's evals (names them, or names no source, which runs
 * them) and its case glob takes the case. One that ended before it planned
 * any case ran nothing.
 */
export function ranCase(evalRun: EvalRun, entry: Pick<SessionEvalCase, "evalId" | "caseName">): boolean {
  const evals = evalRun.status?.evals ?? [];
  if (evals.length > 0) {
    return evals.some(
      (ranEval) => ranEval.evalId === entry.evalId && ranEval.cases.some((ranCaseEntry) => ranCaseEntry.caseName === entry.caseName),
    );
  }
  if (evalRun.status?.phase !== EvalRunPhase.pending) return false;
  const spec = evalRun.spec;
  const sources = spec?.cases ?? [];
  const asksForEval = sources.length === 0 || sources.some((source) => source.source.case === "agentEvals");
  if (!asksForEval) return false;
  const glob = spec?.caseGlob ?? "";
  if (glob === "") return true;
  const pattern = compileGlob(glob, "name");
  return pattern.ok && pattern.matches(entry.caseName);
}
