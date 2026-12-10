/**
 * listCasesBySession — the eval cases made from one conversation's
 * answers, newest first, each with the eval that holds it and the newest
 * eval run of it, so a conversation can show, under each answer, the test
 * made from it and how that test last ran.
 *
 * Authorized as the score list of a session is: can_view on the session,
 * declared on the method (eval/v1/query.proto). What it reads:
 *
 *   - the session, for its organization (NotFound when it is gone);
 *   - that organization's evals through the eval list index, newest first,
 *     at most EVAL_CASES_BY_SESSION_SCAN_CAP of them: the sources live in
 *     each eval's status (status.case_sources, written by addCaseFromRun's
 *     push, push.ts), so they are matched in memory. Reaching the cap logs
 *     one warning naming the organization and the count, which says when
 *     a list index on the sources is due;
 *   - only the evals holding a source of this session are offered to the
 *     composed list read scope, so the edition judges a handful of
 *     candidates, never the organization's every eval;
 *   - each kept case's run, for the agent it ran, then one page of that
 *     agent's eval runs (the eval run list index's agent key, newest
 *     first, EVAL_CASES_BY_SESSION_EVAL_RUNS of them): the first that ran
 *     the case (status.evals names the eval and the case) or, still
 *     pending, was asked to (spec.cases names the eval and case_glob takes
 *     the case), and that the caller may view, is the case's newest eval
 *     run. An eval run is authorized as EvalRunQueryController.listByAgent
 *     authorizes each of its rows, by can_view on the eval run itself,
 *     never through the list read scope, which rules only the kinds an
 *     organization list serves (a composed scope may refuse an eval run,
 *     as the hosted edition's does); and only the candidates that match a
 *     case are asked about, newest first, until one is allowed.
 *
 * Proven by __tests__/eval-case-sources-composed.test.ts and the eval
 * conformance suites.
 */
import { create } from "@bufbuild/protobuf";
import { timestampMs } from "@bufbuild/protobuf/wkt";
import type { HandlerContext } from "@connectrpc/connect";

import { EvalSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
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
import { RunSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import { SessionSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/api_pb";
import type { Session } from "@stigmer/apis/ai/stigmer/agentic/session/v1/api_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { IamPermission } from "@stigmer/apis/ai/stigmer/iam/v1/enum_pb";

import type { Authorizer } from "../../extensions/authorizer.js";
import type { CallerIdentity } from "../../extensions/identity.js";
import { isServerComposedRequest } from "../../extensions/identity.js";
import { restrictListByReadScope } from "../../extensions/list-read-scope.js";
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
import {
  EVAL_CASES_BY_SESSION_EVAL_RUNS,
  EVAL_CASES_BY_SESSION_MAX,
  EVAL_CASES_BY_SESSION_SCAN_CAP,
} from "./constants.js";
import type { EvalControllerDeps } from "./controller.js";
import { evalListIndex } from "./list-index.js";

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
  const evals = await restrictListByReadScope(
    deps.listReadScope,
    caller,
    ApiResourceKind.eval,
    await evalsWithSourcesOf(deps, org, req.sessionId),
    org,
  );
  const cases = casesOf(evals, req.sessionId);
  const latest = await latestEvalRunsOf(deps, caller, org, cases);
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

/**
 * The organization's evals, newest first up to the scan cap, that hold a
 * case made from the session's answers. Reaching the cap is logged once,
 * with the organization and the cap, and the newest are read.
 */
async function evalsWithSourcesOf(deps: EvalControllerDeps, org: string, sessionId: string): Promise<Eval[]> {
  let rows;
  try {
    rows = await deps.store.queryResources(evalListIndex, { org, limit: EVAL_CASES_BY_SESSION_SCAN_CAP + 1 });
  } catch (error) {
    throw internalError(error, "failed to list evals");
  }
  if (rows.length > EVAL_CASES_BY_SESSION_SCAN_CAP) {
    deps.logger.warn("eval cases of a session: the organization holds more evals than the scan reads; the oldest are not searched", {
      org,
      cap: EVAL_CASES_BY_SESSION_SCAN_CAP,
    });
    rows = rows.slice(0, EVAL_CASES_BY_SESSION_SCAN_CAP);
  }
  const decode = decodeOrSkip(EvalSchema, { logger: deps.logger, message: "Failed to unmarshal eval, skipping" });
  const matched: Eval[] = [];
  for (const row of rows) {
    const evalResource = decode(row.data);
    if (evalResource?.status?.caseSources.some((source) => source.sessionId === sessionId) === true) {
      matched.push(evalResource);
    }
  }
  return matched;
}

/** The session's cases in the kept evals, newest first, at most EVAL_CASES_BY_SESSION_MAX. */
function casesOf(evals: ReadonlyArray<Eval>, sessionId: string): SessionEvalCase[] {
  const cases = evals.flatMap((evalResource) =>
    (evalResource.status?.caseSources ?? [])
      .filter((source) => source.sessionId === sessionId)
      .map((source) =>
        create(SessionEvalCaseSchema, {
          evalId: evalResource.metadata?.id ?? "",
          evalSlug: evalResource.metadata?.slug ?? "",
          caseName: source.caseName,
          runId: source.runId,
          addedAt: source.addedAt,
        }),
      ),
  );
  const at = (entry: SessionEvalCase): number => (entry.addedAt === undefined ? 0 : timestampMs(entry.addedAt));
  return cases.sort((a, b) => at(b) - at(a)).slice(0, EVAL_CASES_BY_SESSION_MAX);
}

/**
 * Each case's newest eval run on its run's agent, by entry: one run read
 * per case, then one page of eval runs per agent; for each case, its
 * matching eval runs newest first, each asked can_view until one is
 * allowed. A case whose run is gone, ran the built-in assistant, or has no
 * eval run the caller may view has none.
 */
async function latestEvalRunsOf(
  deps: EvalControllerDeps,
  caller: CallerIdentity,
  org: string,
  cases: ReadonlyArray<SessionEvalCase>,
): Promise<Map<SessionEvalCase, string>> {
  const agentOf = new Map<SessionEvalCase, string>();
  for (const entry of cases) {
    const agentId = await agentOfRun(deps, entry.runId);
    if (agentId !== "") agentOf.set(entry, agentId);
  }
  const runsOf = new Map<string, EvalRun[]>();
  for (const agentId of new Set(agentOf.values())) {
    runsOf.set(agentId, await evalRunsOfAgent(deps, org, agentId));
  }
  const viewable = new Map<string, boolean>();
  const mayView = async (evalRunId: string): Promise<boolean> => {
    const known = viewable.get(evalRunId);
    if (known !== undefined) return known;
    const allowed = await mayViewEvalRun(deps.authorizer, caller, evalRunId);
    viewable.set(evalRunId, allowed);
    return allowed;
  };
  const latest = new Map<SessionEvalCase, string>();
  for (const [entry, agentId] of agentOf) {
    for (const evalRun of runsOf.get(agentId) ?? []) {
      const id = evalRun.metadata?.id ?? "";
      if (id !== "" && ranCase(evalRun, entry) && (await mayView(id))) {
        latest.set(entry, id);
        break;
      }
    }
  }
  return latest;
}

/** Whether the caller may view the eval run, asked as listByAgent asks of each row; the server acting as itself may. */
export async function mayViewEvalRun(authorizer: Authorizer, caller: CallerIdentity, evalRunId: string): Promise<boolean> {
  if (isServerComposedRequest(caller)) return true;
  const decision = await evaluateAuthorizer(authorizer, caller, {
    permission: IamPermission.can_view,
    resourceKind: ApiResourceKind.eval_run,
    resourceId: evalRunId,
  });
  if (decision.kind === "unavailable") {
    throw internalError(decision.cause, "failed to authorize the case's eval runs");
  }
  return decision.kind === "allow";
}

/** The agent the run ran; "" when the run is gone or ran the built-in assistant. */
async function agentOfRun(deps: EvalControllerDeps, runId: string): Promise<string> {
  try {
    return (await deps.store.getResource(ApiResourceKind.run, runId, RunSchema)).status?.agentId ?? "";
  } catch (error) {
    if (error instanceof ResourceNotFoundError) return "";
    throw internalError(error, "failed to load run");
  }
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
 * Whether the eval run ran the case: its status names the eval with the
 * case; or, still pending (its status names no eval yet), its spec asks for
 * the eval and its case glob takes the case. One that ended before it
 * planned any case ran nothing.
 */
export function ranCase(evalRun: EvalRun, entry: Pick<SessionEvalCase, "evalId" | "evalSlug" | "caseName">): boolean {
  const evals = evalRun.status?.evals ?? [];
  if (evals.length > 0) {
    return evals.some(
      (ranEval) => ranEval.evalId === entry.evalId && ranEval.cases.some((ranCaseEntry) => ranCaseEntry.caseName === entry.caseName),
    );
  }
  if (evalRun.status?.phase !== EvalRunPhase.pending) return false;
  const spec = evalRun.spec;
  const asksForEval = (spec?.cases ?? []).some(
    (source) =>
      source.source.case === "eval" &&
      (source.source.value.id === entry.evalId || (source.source.value.id === "" && source.source.value.slug === entry.evalSlug)),
  );
  if (!asksForEval) return false;
  const glob = spec?.caseGlob ?? "";
  if (glob === "") return true;
  const pattern = compileGlob(glob, "name");
  return pattern.ok && pattern.matches(entry.caseName);
}
