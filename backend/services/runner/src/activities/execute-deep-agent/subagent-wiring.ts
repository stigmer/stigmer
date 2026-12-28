/**
 * Sub-agent middleware composition for ExecuteDeepAgent.
 *
 * Each sub-agent invocation gets its own middleware stack
 * (`compileSubagents` builds one per invocation, stigmer/stigmer#1699) with:
 * - Path normalization (issue #429), FIRST, on every graph since issue #754
 *   — workspace-relative paths are rewritten to the virtual root's dialect
 *   before deepagents' permission validation and the backend see them,
 *   exactly as on the parent (`compileSubagents` always passes it).
 * - Fresh loop detection (independent cycle tracking)
 * - Tool intent (issue #276) — the shell tool's bind-time schema gains the
 *   optional model-authored `description`, so sub-agent shell rows carry
 *   intent titles exactly like the parent's
 * - Folder instructions (`middleware/folder-instructions.ts`), right outside
 *   truncation as on the parent, over the sub-agent's own backend and its
 *   own messages, when its own scope may read the workspace
 *   (`compileSubagents` decides)
 * - Fresh tool truncation at the run's bound, as on the parent, keeping a
 *   long result through the sub-agent's own backend (`compileSubagents`
 *   passes both)
 * - Tool images (`middleware/tool-images.ts`), right inside truncation as on
 *   the parent, through the same backend
 * - Periodic execution budget (interval=30, max=4 advisories)
 * - Unbound tool (`middleware/unbound-tool.ts`), always, inside truncation
 *   and tool images and ahead of the scope and the gate, exactly as on the
 *   parent: a call naming a tool this graph does not have is refused and its
 *   row fails, and so is a call to the `execute` deepagents hides when this
 *   sub-agent's own backend runs no commands
 * - Tool scope (`middleware/tool-scope.ts`) with THIS sub-agent's scope —
 *   the parent's narrowed by the sub-agent's own lists, never widened —
 *   installed whenever that scope carries a list, independent of the gate,
 *   and ahead of it, exactly as on the parent
 * - Approval gate (so a mutating tool *inside* a sub-agent is gated, not
 *   bypassed) — installed only when the parent itself is gated
 *   (`approvalGate` present; absent under auto-approve-all)
 * - Empty reply (`middleware/empty-reply.ts`), as on the parent: a reply with
 *   no text and no tool call is asked once to go on, before the parent reads
 *   it as the delegated task's result
 * - Shared cost cap view (parent's budget, no reset on sub-agent start; once
 *   the run nears the cap, each invocation is told on its next call, whichever
 *   graph's spend crossed)
 * - Error hints (issue #255): a thrown tool error becomes a recoverable
 *   ToolMessage exactly as on the parent. Without it, any tool throw — a
 *   plan-mode permission denial, an MCP hiccup — propagated out of the
 *   sub-agent graph and killed the whole delegated task, losing all its
 *   accumulated work, where the parent's identical error is one failed
 *   tool round the model adapts to.
 *
 * - OTel spans: a `chat` span per model call and an `execute_tool` span per
 *   tool call, innermost but for the model retry, as on the parent. Until 2026-10 the stack left them
 *   out on the belief that the parent's context covered them; nothing in the
 *   parent spans a sub-agent's own calls, so its work was invisible. The
 *   invocation's `invoke_agent` span is the transformer's
 *   (`subagent-transformer.ts`), opened inside the parent's `task` span.
 * - Model retry (`middleware/model-retry.ts`), LAST as on the parent: a
 *   sub-agent's reply that fails after it began is tried again inside the
 *   sub-agent, never by failing its `task` back to the parent.
 *
 * The sub-agent middleware stack does NOT include:
 * - Graceful stop (parent handles STOP signal propagation)
 *
 * Approval-gate note: the gate is what *creates* the LangGraph `interrupt()`.
 * A sub-agent's interrupt does surface at the parent checkpoint and resumes
 * correctly (verified in subagent-approval-propagation.test.ts), but only if
 * the gate runs inside the sub-agent in the first place — omitting it here was
 * the live HITL bypass this wiring closes.
 */

import type {
  StigmerMiddleware,
  ToolTruncationConfig,
  FolderInstructionsConfig,
  PathNormalizationConfig,
  ToolScopeConfig,
  OtelSpansConfig,
} from "../../middleware/types.js";
import type { CostAdvisoryMiddleware } from "../../middleware/index.js";
import { createPathNormalizationMiddleware } from "../../middleware/path-normalization.js";
import { createLoopDetectionMiddleware } from "../../middleware/loop-detection.js";
import { createToolTruncationMiddleware } from "../../middleware/tool-truncation.js";
import { createToolImagesMiddleware } from "../../middleware/tool-images.js";
import { createFolderInstructionsMiddleware } from "../../middleware/folder-instructions.js";
import { createExecutionBudgetMiddleware } from "../../middleware/execution-budget.js";
import { createToolIntentMiddleware } from "../../middleware/tool-intent.js";
import { createShellMiddleware } from "../../middleware/shell.js";
import { createBackgroundCommandsMiddleware } from "../../middleware/background-commands.js";
import type { ShellMiddlewareConfig } from "../../middleware/types.js";
import { createTurnBoundaryMiddleware, type TurnBoundarySignals } from "../../middleware/turn-boundary.js";
import {
  createApprovalGateMiddleware,
  type ApprovalGateConfig,
} from "../../middleware/approval-gate.js";
import { createEmptyReplyMiddleware } from "../../middleware/empty-reply.js";
import { createErrorHintsMiddleware } from "../../middleware/error-hints.js";
import { createOtelSpansMiddleware } from "../../middleware/otel-spans.js";
import { createToolScopeMiddleware } from "../../middleware/tool-scope.js";
import { createUnboundToolMiddleware } from "../../middleware/unbound-tool.js";
import { createModelRetryMiddleware } from "../../middleware/model-retry.js";

const SUB_AGENT_ADVISORY_INTERVAL = 30;
const SUB_AGENT_MAX_ADVISORIES = 4;

export interface SubAgentMiddlewareOptions {
  /** The parent's cost advisory, whose running total the sub-agent's calls advance. */
  readonly costAdvisory?: CostAdvisoryMiddleware;
  readonly toolTruncation?: Partial<ToolTruncationConfig>;
  /** A folder's own instruction file on the first read beneath it; absent when this sub-agent's scope may not read the workspace. */
  readonly folderInstructions?: FolderInstructionsConfig;
  /**
   * Approval gate config inherited from the parent. When present, the sub-agent
   * gates its own mutating tool calls; when null/undefined (e.g. auto-approve-
   * all, where the parent gate is inert too) no gate is installed.
   */
  readonly approvalGate?: ApprovalGateConfig | null;
  /**
   * Route the sub-agent's gitignored writes into CAS capture (apply-then-review)
   * instead of the interrupt gate. TRUE iff a CAS observer backs the sub-agent's
   * filesystem backend — `compileSubagents` derives it from
   * `!!casObserver`, keeping the gate and the backend coupled. Default false =
   * the classic gitignored deny-gate, because flowing a gitignored edit on an
   * unobserved backend would apply unreviewable bytes.
   */
  readonly captureIgnored?: boolean;
  /**
   * Virtual-dialect path normalization (issues #429/#754). Present on every
   * sub-agent graph — the backends are virtual-rooted, so every graph
   * carries the repair seam, matching the parent composition.
   */
  readonly pathNormalization?: PathNormalizationConfig;
  /**
   * This sub-agent's tool scope: the parent's, narrowed by the sub-agent's
   * own lists (`compileSubagents`). Installed when it carries a list.
   */
  readonly toolScope?: ToolScopeConfig;
  /** Which MCP server each tool belongs to, for the tool spans. */
  readonly otelSpans?: Partial<OtelSpansConfig>;
  /** This sub-agent's shell (`middleware/shell.ts`), over its own backend; absent when it has none (plan mode). */
  readonly shell?: ShellMiddlewareConfig;
  /**
   * Whether this sub-agent's backend runs commands (deepagents'
   * `isSandboxBackend` on it): false, a call to the `execute` deepagents
   * hides is refused as unbound (`middleware/unbound-tool.ts`). Required, as
   * on the parent.
   */
  readonly runsCommands: boolean;
  /** The names of the tools this sub-agent's graph is built with, for the refusal of a bare MCP name (`middleware/unbound-tool.ts`). */
  readonly toolNames?: readonly string[];
  /** The turn's stop, taken at this sub-agent's model calls (`middleware/turn-boundary.ts`); absent, nothing is checked (unit tests). */
  readonly turnBoundary?: TurnBoundarySignals;
}

/**
 * Build the middleware stack for a single sub-agent.
 *
 * Returns an ordered array mirroring the parent composition:
 * [turn boundary] → [path normalization] → loop detection → execution budget (periodic) →
 * [shell] → [background commands] → tool intent → [folder instructions] → tool truncation → tool images → unbound tool → [tool scope] →
 * [approval gate] → empty reply → cost cap view → error hints → OTel spans → model retry.
 * Normalization is outermost so everything downstream observes canonical
 * workspace-absolute paths (matching the parent). The gate sits before the
 * cost-cap view so an approval pause happens before budget accounting, and
 * error hints come after the gate — both matching the parent order
 * (…→ truncation → approval gate → cost cap → error hints …),
 * which keeps the gate's HITL interrupt outside the hints' try/catch.
 */
export function buildSubAgentMiddleware(
  options: SubAgentMiddlewareOptions,
): StigmerMiddleware[] {
  const stack: StigmerMiddleware[] = [];

  if (options.turnBoundary) {
    stack.push(createTurnBoundaryMiddleware(options.turnBoundary, "subagent"));
  }

  if (options.pathNormalization) {
    stack.push(createPathNormalizationMiddleware(options.pathNormalization));
  }

  stack.push(createLoopDetectionMiddleware({ enabled: true }));

  stack.push(createExecutionBudgetMiddleware({
    warningInterval: SUB_AGENT_ADVISORY_INTERVAL,
    maxWarnings: SUB_AGENT_MAX_ADVISORIES,
  }));

  // Sub-agent shell rows render in the same thread as the parent's and must
  // carry the same model-authored intent titles (issue #276).
  if (options.shell) stack.push(createShellMiddleware(options.shell));
  // A sub-agent hears of its own background commands and waits for them at
  // its round's end; a person's message and a yield are the parent's.
  if (options.shell?.background) {
    stack.push(createBackgroundCommandsMiddleware({
      ...options.shell.background,
      scope: "subagent",
      ...(options.turnBoundary ? { signals: options.turnBoundary } : {}),
      ...(options.toolTruncation?.maxChars !== undefined ? { maxNoticeChars: options.toolTruncation.maxChars } : {}),
    }));
  }
  stack.push(createToolIntentMiddleware());

  if (options.folderInstructions) stack.push(createFolderInstructionsMiddleware(options.folderInstructions));
  stack.push(createToolTruncationMiddleware(options.toolTruncation));
  stack.push(createToolImagesMiddleware(options.toolTruncation?.backend));
  stack.push(createUnboundToolMiddleware({
    runsCommands: options.runsCommands,
    ...(options.toolNames && options.toolScope ? { offered: { toolNames: options.toolNames, scope: options.toolScope } } : {}),
  }));

  if (options.toolScope?.scope.restricted) {
    stack.push(createToolScopeMiddleware(options.toolScope));
  }

  if (options.approvalGate) {
    // captureIgnored: a sub-agent flows gitignored writes — and, since
    // issue #303, non-secret CAS-owned deletes — into CAS iff a CAS observer
    // backs its filesystem backend (compileSubagents passes this as
    // `!!casObserver`). When true, inherit the parent gate verbatim so its
    // captureIgnored + recordBlockedSecret + captureDeleteBefore feed the SAME
    // shared observer that backs the sub-agent's writes. When false (default;
    // non-capture mode, or no observer), force CAS routing off and drop both
    // observer sinks so gitignored paths stay on the interrupt gate — a flowed
    // gitignored edit on an unobserved backend would apply unobserved,
    // unreviewable bytes. Sub-agent git-tracked edits are always captured by
    // the backend-agnostic boundary diff.
    // The sub-agent's own narrowed scope judges a hook's rewrite, never the
    // parent's, which the inherited gate config does not carry.
    stack.push(createApprovalGateMiddleware(
      options.captureIgnored
        ? options.approvalGate
        : {
            ...options.approvalGate,
            captureIgnored: false,
            recordBlockedSecret: undefined,
            captureDeleteBefore: undefined,
          },
      options.toolScope,
    ));
  }

  stack.push(createEmptyReplyMiddleware({
    scope: "subagent",
    ...(options.turnBoundary ? { signals: options.turnBoundary } : {}),
  }));

  if (options.costAdvisory) {
    stack.push(options.costAdvisory.forSubAgent());
  }

  stack.push(createErrorHintsMiddleware());
  stack.push(createOtelSpansMiddleware(options.otelSpans));
  stack.push(createModelRetryMiddleware());

  return stack;
}
