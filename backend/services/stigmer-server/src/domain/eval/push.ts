/**
 * Eval push pipeline — the steps that turn a PushEvalRequest into a new
 * version of an agent's evals, in two chains the controller runs back to
 * back over one request context:
 *
 *   plan:    ValidateProto → ResolveEvalAgent → FindEvalOfAgent →
 *            AuthorizeEvalWrite → HoldToReplaced → ResolveArtifactSource →
 *            GateAndHashArchive → ReadEvalFolder → GenerateIDIfNeeded →
 *            ResolveConvergence
 *   install: CheckAndStoreArtifact → PopulateEvalFields → ClaimName →
 *            StoreEval → ArchiveCurrentEval → EvalPushAuthorizationTuples
 *
 * Every step that knows nothing of an eval is the shared push steps'
 * (pipeline/steps/archive-push.ts), the plugin's chain's. What differs:
 *
 *   - the push names the agent, never the evals: the agent's one set is
 *     found through the eval list index (agent-evals.ts), and a push onto
 *     an agent with none makes them under the name derived from the
 *     agent's id, which the shared name claim holds to one per agent;
 *   - authorization is the handler's: can_edit on the agent's evals, or on
 *     the agent when it has none (the same set). It runs before the staged
 *     upload is consumed and before a byte of the archive is read, so a
 *     caller who may not push costs the server nothing;
 *   - a push names the version it was prepared against (`replaces`), and
 *     one prepared against another than the current version is refused
 *     unless it says `force`, so a case someone added since is never
 *     overwritten unseen. An in-process push (a case added or removed)
 *     holds to the version it built on instead, and says force;
 *   - the folder is read by the library's `readEvalFolder`, and a folder
 *     where no case loads is refused with its findings; one where some do
 *     is stored with the rest as findings, as Claude Code runs what loads.
 *     A case removed in-process may leave none (ALLOW_NO_CASES_KEY, which
 *     no request can set);
 *   - a push can move a tag onto an archived version. Re-pushing the
 *     current folder can also refresh stale file checks in the case
 *     summaries without creating a version;
 *   - the status keeps which cases were made from a run's answer
 *     (case_sources): the stored entries whose case the folder still
 *     holds, and the one an add from a run hands in;
 *   - an agent's evals have no visibility of their own: the kind's default
 *     level is written, and the agent decides who reaches them.
 *
 * Proven by __tests__/eval.test.ts (composed-server round trips) and the
 * eval conformance suite.
 */
import { create } from "@bufbuild/protobuf";
import type { DescMessage, MessageShape } from "@bufbuild/protobuf";

import { EVAL_SUMMARY_MAX_CASES, readEvalFolder, summariseEvalSuite } from "@stigmer/plugin-package";
import type { EvalSuite } from "@stigmer/plugin-package";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { EvalSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import type { Eval } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import type { PushEvalRequestSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/io_pb";
import { EvalSpecSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/spec_pb";
import {
  EvalCaseSummarySchema,
  EvalFindingSchema,
  EvalStatusSchema,
} from "@stigmer/apis/ai/stigmer/agentic/eval/v1/status_pb";
import type { EvalCaseSource, EvalStatus } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/status_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import type { ApiResourceReference } from "@stigmer/apis/ai/stigmer/commons/apiresource/io_pb";
import {
  ApiResourceMetadataSchema,
  ApiResourceMetadataVersionSchema,
} from "@stigmer/apis/ai/stigmer/commons/apiresource/metadata_pb";
import { ApiResourceAuditSchema } from "@stigmer/apis/ai/stigmer/commons/apiresource/status_pb";
import { IamPermission } from "@stigmer/apis/ai/stigmer/iam/v1/enum_pb";

import { MAX_ZIP_SIZE } from "../../archive/limits.js";
import { openArchive } from "../../archive/open.js";
import type { OpenedArchive } from "../../archive/open-files.js";
import type { Logger } from "../../boot/logger.js";
import { defaultVisibilityFor } from "../../pipeline/apiresource-meta.js";
import { failedPreconditionError, internalError, invalidArgumentError } from "../../pipeline/errors.js";
import type { PipelineStep } from "../../pipeline/pipeline.js";
import type { RequestContext } from "../../pipeline/request-context.js";
import {
  EXISTING_PUSHED_RESOURCE_KEY,
  OPENED_ARCHIVE_KEY,
  PUSHED_RESOURCE_KEY,
  SHOULD_CREATE_KEY,
  newGateAndHashArchiveStep,
} from "../../pipeline/steps/archive-push.js";
import type { ArchivePushBinding } from "../../pipeline/steps/archive-push.js";
import type { AuthorizationTarget } from "../../pipeline/steps/authorize.js";
import {
  setAuditFieldsForCreate,
  setAuditFieldsForUpdate,
} from "../../pipeline/steps/defaults.js";
import { EXISTING_RESOURCE_BYTES_KEY } from "../../pipeline/steps/load-existing.js";
import { ARTIFACT_BYTES_KEY } from "../../pipeline/steps/resolve-artifact-source.js";
import { newArchiveCurrentVersionStep } from "../../pipeline/steps/version-archive.js";
import { ResourceNotFoundError } from "../../store/interface.js";
import type { Store } from "../../store/interface.js";
import { evalOfAgent, evalSlugOfAgent, resolveEvalAgent } from "./agent-evals.js";
import {
  EVAL_DISPLAY_NAME,
  EVAL_MAX_LISTED_MOCK_SERVERS,
  EVAL_NOUN,
  EVAL_PUSH_DENIED,
  EVALS_CHANGED,
  evalReplacesStaleMessage,
} from "./constants.js";

type PushDesc = typeof PushEvalRequestSchema;

/** The folder as the library read it (EvalSuite). */
export const EVAL_SUITE_KEY = "evalSuite";

/** The agent the push names, as ResolveEvalAgent read it. */
export const EVAL_AGENT_KEY = "evalAgent";

/**
 * Set by an in-process push that removes a case (the controller's
 * removeCase): the folder may hold no case. No request field sets it.
 */
export const ALLOW_NO_CASES_KEY = "evalAllowNoCases";

/**
 * ResolveEvalAgent — the agent the request names, by id or by organization
 * and slug. Serves the push and the upload mint, whose requests name the
 * agent the same way.
 */
export function newResolveEvalAgentStep<Req extends DescMessage>(
  store: Store,
  agentOf: (input: MessageShape<Req>) => ApiResourceReference | undefined,
): PipelineStep<Req> {
  return {
    name: "ResolveEvalAgent",
    async execute(ctx: RequestContext<Req>): Promise<void> {
      ctx.set(EVAL_AGENT_KEY, await resolveEvalAgent(store, agentOf(ctx.input)));
    },
  };
}

/**
 * FindEvalOfAgent — the agent's evals, read for the write that builds on
 * them, or none. The head is built here: an existing set keeps its id,
 * organization, slug and display name; a new one takes the agent's
 * organization, the slug derived from its id, and the agent as its own.
 */
export function newFindEvalOfAgentStep<Req extends DescMessage>(store: Store, logger: Logger): PipelineStep<Req> {
  return {
    name: "FindEvalOfAgent",
    async execute(ctx: RequestContext<Req>): Promise<void> {
      const agent = ctx.get(EVAL_AGENT_KEY) as Agent;
      const agentId = agent.metadata?.id ?? "";
      const found = await evalOfAgent(store, logger, agentId);
      let read: { resource: Eval; bytes: Uint8Array } | undefined;
      if (found !== undefined) {
        try {
          read = await store.readResourceForWrite(ApiResourceKind.eval, found.metadata?.id ?? "", EvalSchema);
        } catch (error) {
          if (!(error instanceof ResourceNotFoundError)) {
            throw internalError(error, "failed to read the agent's evals");
          }
        }
      }
      if (read !== undefined) {
        const existing = read.resource;
        ctx.set(PUSHED_RESOURCE_KEY, headOf(existing.metadata?.org ?? "", existing.metadata?.slug ?? "", existing.metadata?.name ?? EVAL_DISPLAY_NAME, agentId, existing.metadata?.id ?? ""));
        ctx.set(EXISTING_RESOURCE_BYTES_KEY, read.bytes);
        ctx.set(EXISTING_PUSHED_RESOURCE_KEY, existing);
        ctx.set(SHOULD_CREATE_KEY, false);
        return;
      }
      ctx.set(PUSHED_RESOURCE_KEY, headOf(agent.metadata?.org ?? "", evalSlugOfAgent(agentId), EVAL_DISPLAY_NAME, agentId, ""));
      ctx.set(EXISTING_PUSHED_RESOURCE_KEY, undefined);
      ctx.set(SHOULD_CREATE_KEY, true);
    },
  };
}

/** The head a push writes, before the folder is read: who it is, and whose. */
function headOf(org: string, slug: string, name: string, agentId: string, id: string): Eval {
  return create(EvalSchema, {
    apiVersion: "agentic.stigmer.ai/v1",
    kind: "Eval",
    metadata: create(ApiResourceMetadataSchema, { id, org, slug, name }),
    spec: create(EvalSpecSchema, { agentId }),
    status: create(EvalStatusSchema, {}),
  });
}

/**
 * AuthorizeEvalWrite's question once FindEvalOfAgent ran: can_edit on the
 * agent's evals, or on the agent when it has none. One copy for both, so
 * a refusal says nothing about which arm ran. A resolver over any request
 * context the shared step ran in: a push's and an upload mint's.
 */
export function writeTargetsOf(ctx: {
  get(key: string): unknown;
}): ReadonlyArray<AuthorizationTarget> {
  const agent = ctx.get(EVAL_AGENT_KEY) as Agent | undefined;
  if (agent === undefined) {
    throw new Error("AuthorizeEvalWrite: no agent under its key; ResolveEvalAgent must run first");
  }
  const existing = ctx.get(EXISTING_PUSHED_RESOURCE_KEY) as Eval | undefined;
  return [
    existing === undefined
      ? {
          permission: IamPermission.can_edit,
          resourceKind: ApiResourceKind.agent,
          resourceId: agent.metadata?.id ?? "",
          deniedMessage: EVAL_PUSH_DENIED,
        }
      : {
          permission: IamPermission.can_edit,
          resourceKind: ApiResourceKind.eval,
          resourceId: existing.metadata?.id ?? "",
          deniedMessage: EVAL_PUSH_DENIED,
        },
  ];
}

/**
 * HoldToReplaced — a push prepared against another version than the
 * current one (`replaces`, empty for none) is refused naming the current
 * one, unless it says `force`.
 */
export function newHoldToReplacedStep(): PipelineStep<PushDesc> {
  return {
    name: "HoldToReplaced",
    execute(ctx: RequestContext<PushDesc>): void {
      if (ctx.input.force) {
        return;
      }
      const existing = ctx.get(EXISTING_PUSHED_RESOURCE_KEY) as Eval | undefined;
      const current = existing?.status?.digest ?? "";
      if (ctx.input.replaces !== current) {
        throw failedPreconditionError(evalReplacesStaleMessage(ctx.input.replaces, current), {
          reason: EVALS_CHANGED,
          metadata: { current },
        });
      }
    },
  };
}

/**
 * GateEvalArchive — the shared ZIP gate (GateAndHashArchive), but for one
 * archive it refuses: the empty one a removal of the last case builds
 * in-process (ALLOW_NO_CASES_KEY), which no request can mark, so a client's
 * push still meets every arm of the gate. That archive is still read
 * through the gate's own size ceiling and hash, and holds no file.
 */
export function newGateEvalArchiveStep(): PipelineStep<PushDesc> {
  const shared = newGateAndHashArchiveStep<PushDesc>(EVAL_NOUN);
  return {
    name: shared.name,
    execute(ctx: RequestContext<PushDesc>): void | Promise<void> {
      if (ctx.get(ALLOW_NO_CASES_KEY) === true) {
        const opened = openArchive(ctx.get(ARTIFACT_BYTES_KEY) as Uint8Array, MAX_ZIP_SIZE);
        if (opened.entries.length === 0) {
          const empty: OpenedArchive = {
            digest: opened.hash,
            files: {
              entries: [],
              read(path: string): Uint8Array {
                throw new Error(`${EVAL_NOUN} file '${path}' is not listed`);
              },
            },
          };
          ctx.set(OPENED_ARCHIVE_KEY, empty);
          return;
        }
      }
      return shared.execute(ctx);
    },
  };
}

/**
 * ReadEvalFolder — the library reads the folder at the archive's root. A
 * folder where no case loads is refused, listing every finding in the
 * sentences `stigmer push eval --dry-run` prints, unless a case removed
 * in-process left it so (ALLOW_NO_CASES_KEY); anything less is stored, the
 * cases that do not load listed as findings.
 */
export function newReadEvalFolderStep(): PipelineStep<PushDesc> {
  return {
    name: "ReadEvalFolder",
    execute(ctx: RequestContext<PushDesc>): void {
      const archive = ctx.get(OPENED_ARCHIVE_KEY) as OpenedArchive;
      let suite: EvalSuite;
      try {
        suite = readEvalFolder(archive.files);
      } catch (error) {
        // The reader's own throw: an entry that failed to inflate.
        throw invalidArgumentError(
          `failed to read eval archive: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (suite.cases.length === 0 && ctx.get(ALLOW_NO_CASES_KEY) !== true) {
        throw invalidArgumentError(noCaseRefusal(suite));
      }
      ctx.set(EVAL_SUITE_KEY, suite);
    },
  };
}

/** The refusal of a folder with no case that loads, naming why each one did not. */
export function noCaseRefusal(suite: EvalSuite): string {
  const count = suite.findings.length;
  if (count === 0) {
    return "eval cannot be pushed: the folder holds no case; a case is a directory holding prompt.md or case.yaml, at the folder's root or beneath it";
  }
  return (
    `eval cannot be pushed: no case in the folder loads, ${count} problem${count === 1 ? "" : "s"} found:\n` +
    suite.findings.map((finding) => `  - ${finding.message}`).join("\n")
  );
}

/**
 * The shared push steps compare the digest and default visibility. A push
 * of the same bytes is a no-op only when the requested tag, if any, already
 * matches and each stored checksFiles and runsScaffold flag agrees with the
 * folder's cases.
 */
export const evalPushBinding: ArchivePushBinding<typeof EvalSchema, PushDesc> = {
  schema: EvalSchema,
  noun: EVAL_NOUN,
  visibilityOf: (ctx) => defaultVisibilityFor(ctx.apiResourceKind),
  digestOf: (evalResource) => evalResource.status?.digest ?? "",
  alreadyAsRequested: (existing, ctx) => {
    if (ctx.input.tag !== "" && existing.spec?.tag !== ctx.input.tag) return false;
    const summary = summariseEvalSuite(ctx.get(EVAL_SUITE_KEY) as EvalSuite);
    return summary.cases.every((c, index) => {
      const stored = existing.status?.cases[index];
      return c.checksFiles === stored?.checksFiles && c.runsScaffold === stored.runsScaffold;
    });
  },
};

/**
 * PopulateEvalFields — the folder's reading into the status, bounded as a
 * plugin's suite summary is; the kind's level; the tag the request asks
 * for; the agent the evals belong to, which never changes; the
 * metadata.version chain; and the audit discipline: a create stamps both
 * slots, a new version copies the stored slots and stamps spec_audit only.
 */
export function newPopulateEvalFieldsStep(): PipelineStep<PushDesc> {
  return {
    name: "PopulateEvalFields",
    execute(ctx: RequestContext<PushDesc>): void {
      const head = ctx.get(PUSHED_RESOURCE_KEY) as Eval;
      const archive = ctx.get(OPENED_ARCHIVE_KEY) as OpenedArchive;
      const suite = ctx.get(EVAL_SUITE_KEY) as EvalSuite;
      const shouldCreate = ctx.get(SHOULD_CREATE_KEY) === true;
      const existing = ctx.get(EXISTING_PUSHED_RESOURCE_KEY) as Eval | undefined;
      const metadata = head.metadata!;

      metadata.visibility = evalPushBinding.visibilityOf(ctx);
      if (existing?.metadata !== undefined) {
        metadata.labels = { ...existing.metadata.labels };
        metadata.tags = [...existing.metadata.tags];
      }
      // A push of the folder the evals already hold (a retag) adds no
      // version, so the head keeps the version it has: its id, the one
      // before it and its message.
      const storedVersion = existing?.metadata?.version;
      metadata.version =
        existing?.status?.digest === archive.digest && storedVersion !== undefined
          ? create(ApiResourceMetadataVersionSchema, {
              id: storedVersion.id,
              message: storedVersion.message,
              previousVersionId: storedVersion.previousVersionId,
            })
          : create(ApiResourceMetadataVersionSchema, {
              id: archive.digest,
              message: ctx.input.message,
              previousVersionId: existing?.status?.digest ?? "",
            });
      // The request's tag, which the archive step moves here; none leaves
      // the head untagged, and the archive step shows the tag an already
      // archived version holds. The agent the evals belong to is set when
      // they are made and never changes: FindEvalOfAgent put it on the head.
      head.spec = create(EvalSpecSchema, {
        tag: ctx.input.tag,
        agentId: existing?.spec?.agentId || (head.spec?.agentId ?? ""),
      });
      head.status = statusOf(suite, archive.digest);
      head.status.caseSources = caseSourcesOf(
        existing?.status?.caseSources ?? [],
        ctx.get(NEW_CASE_SOURCE_KEY) as EvalCaseSource | undefined,
        suite,
      );

      if (shouldCreate) {
        setAuditFieldsForCreate(EvalSchema, head, ctx.callerIdentity);
      } else {
        if (existing?.status?.audit !== undefined) {
          head.status.audit = create(ApiResourceAuditSchema, {
            specAudit: existing.status.audit.specAudit,
            statusAudit: existing.status.audit.statusAudit,
          });
        }
        setAuditFieldsForUpdate(EvalSchema, head, "spec_audit", ctx.callerIdentity);
      }
    },
  };
}

/**
 * The request-context key under which an in-process push that adds a case
 * from a run (the controller's addCaseFromRun) hands PopulateEvalFields the
 * case's source; a client's push sets none.
 */
export const NEW_CASE_SOURCE_KEY = "evalNewCaseSource";

/** The most case sources an eval's status keeps: the summary's case bound, so the status stays one API message. */
export const EVAL_MAX_CASE_SOURCES = EVAL_SUMMARY_MAX_CASES;

/**
 * The case sources the new version keeps: the stored ones and the one this
 * push adds, each only while the folder still holds its case (by every case
 * the folder reads, not the listed summary), one per case name with the
 * latest winning, oldest first, the newest {@link EVAL_MAX_CASE_SOURCES}.
 */
export function caseSourcesOf(
  stored: ReadonlyArray<EvalCaseSource>,
  added: EvalCaseSource | undefined,
  suite: EvalSuite,
): EvalCaseSource[] {
  const held = new Set(suite.cases.map((evalCase) => evalCase.name));
  const byCase = new Map<string, EvalCaseSource>();
  for (const source of added === undefined ? stored : [...stored, added]) {
    if (!held.has(source.caseName)) continue;
    byCase.delete(source.caseName);
    byCase.set(source.caseName, source);
  }
  return [...byCase.values()].slice(-EVAL_MAX_CASE_SOURCES);
}

/** The folder's reading as the eval's status, bounded by the library's summary. */
export function statusOf(suite: EvalSuite, digest: string): EvalStatus {
  const summary = summariseEvalSuite(suite);
  return create(EvalStatusSchema, {
    digest,
    caseCount: summary.caseCount,
    caseTags: [...summary.caseTags],
    cases: summary.cases.map((c) =>
      create(EvalCaseSummarySchema, {
        caseName: c.name,
        path: c.dir,
        caseTags: [...c.tags],
        unsupported: c.unsupported ?? "",
        checksFiles: c.checksFiles,
        runsScaffold: c.runsScaffold,
      }),
    ),
    findings: summary.findings.map((finding) =>
      create(EvalFindingSchema, {
        kind: finding.kind,
        message: finding.message,
        path: finding.path,
      }),
    ),
    mockServers: suite.servers.slice(0, EVAL_MAX_LISTED_MOCK_SERVERS),
  });
}

/**
 * ArchiveCurrentEval — the shared versioning step bound to the eval's
 * digest and its tag, the skill's discipline: the tag lives in the audit
 * column and is moved there by the single-holder assignment, and a
 * version already archived shows the tag it holds when the push named
 * none.
 */
export function newArchiveCurrentEvalStep(
  store: Store,
  logger: Logger,
): PipelineStep<PushDesc> {
  return newArchiveCurrentVersionStep<typeof EvalSchema, PushDesc>(store, logger, {
    stepName: "ArchiveCurrentEval",
    resourceKey: PUSHED_RESOURCE_KEY,
    schema: EvalSchema,
    noun: EVAL_NOUN,
    headHashOf: (head) => head.status?.digest ?? "",
    clearHeadHash: (head) => {
      head.status!.digest = "";
      if (head.metadata?.version !== undefined) {
        head.metadata.version.id = "";
      }
    },
    liveTagOf: (head) => head.spec?.tag ?? "",
    clearLiveTag: (head) => {
      if (head.spec !== undefined) {
        head.spec.tag = "";
      }
    },
    overlayTag: (head, tag) => {
      head.spec ??= create(EvalSpecSchema, {});
      head.spec.tag = tag;
    },
  });
}
