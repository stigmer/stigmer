/**
 * The turn runtime's usage accounting: the priced deltas an adapter reports
 * through `TurnSink.reportUsage`, summed into the `streaming_usage` summary
 * the persist chokepoint writes before every status write, and the running
 * cost the `max_cost_usd` cap is enforced against.
 *
 * Who owns what: the ADAPTER prices, because only it has its
 * vendor's rate table and variant semantics (`execute-claude/usage.ts`,
 * `execute-deep-agent/turn-stream.ts`); the RUNTIME accounts and enforces, because the cap and the
 * summary are the platform's, the same for every engine. A delta therefore
 * arrives already priced, at the rates of the model that made the call,
 * naming the one the turn runs on (`model`,
 * `requestedModelParams`), and this class adds — it never multiplies. The
 * tier and thinking mode it records are the runtime's own effective
 * preferences (`TurnInput.model`), the audit trail that the account default
 * was never left in control (#357, #772).
 *
 * Moved into the runtime in #1070, the pricing call split out to the
 * adapters; the sums, the snapshot shape and the empty snapshot are what
 * `streamingUsage` has always carried.
 *
 * A call the provider cut off mid-reply (`UsageDelta.cutOff`) adds its
 * tokens and cost like any other and leaves the turn count alone, which is
 * the number of completed turns (stigmer#4495).
 *
 * A model call the runtime itself makes for the turn, not the engine (a
 * eval-run try's agent mock), adds its cost alone
 * ({@link UsageAccumulator.addAuxiliaryCost}): the estimate and the cap see
 * it, while the token counts, the model and the turn count stay the
 * engine's.
 *
 * A turn the runtime continues after an interruption (a drain, a lost
 * runner, a resumed pause) starts from the run's own summary so far
 * ({@link UsageAccumulator.seed}): the summary and the `max_cost_usd` cap
 * cover the message's whole work, however many invocations it took. A run
 * resuming after an approval starts a fresh count, as the cap's contract
 * says (`cost-cap-watch.ts` `costCapWatchFor`).
 *
 * This data is display-only. The authoritative billing source is the BiDi
 * proxy, which records usage from the wire.
 */

import { ServiceTier, ThinkingMode } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import type { StreamingUsageSummary } from "@stigmer/apis/ai/stigmer/agentic/run/v1/usage_pb";

import type { UsageDelta } from "./types.js";

export interface UsageSnapshot {
  readonly inputTokens: bigint;
  readonly outputTokens: bigint;
  readonly cacheReadTokens: bigint;
  readonly cacheWriteTokens: bigint;
  readonly totalTokens: bigint;
  readonly turnCount: number;
  readonly estimatedCostUsd: number;
  /** The model the turn runs on, as the adapter last named it (its catalog-validated id); `""` until a delta names one. */
  readonly model: string;
  readonly observedAt: string;
  /** Tier the runner requested — always explicit post-translation (#357). */
  readonly requestedServiceTier: ServiceTier;
  /** JSON-encoded params the adapter sent with its model selection; "" when none. */
  readonly requestedModelParams: string;
  /** Thinking mode the runner requested — always explicit post-translation (#772). */
  readonly requestedThinkingMode: ThinkingMode;
}

const EMPTY_SNAPSHOT: UsageSnapshot = {
  inputTokens: 0n,
  outputTokens: 0n,
  cacheReadTokens: 0n,
  cacheWriteTokens: 0n,
  totalTokens: 0n,
  turnCount: 0,
  estimatedCostUsd: 0,
  model: "",
  observedAt: "",
  requestedServiceTier: ServiceTier.UNSPECIFIED,
  requestedModelParams: "",
  requestedThinkingMode: ThinkingMode.UNSPECIFIED,
};

export class UsageAccumulator {
  private inputTokens = 0;
  private outputTokens = 0;
  private cacheReadTokens = 0;
  private cacheWriteTokens = 0;
  private turnCount = 0;
  private estimatedCostUsd = 0;
  private observedAt = "";
  private model = "";
  private requestedModelParams = "";

  constructor(
    /** The effective tier the runtime resolved (never UNSPECIFIED on a real turn; the default keeps the empty snapshot honest). */
    private readonly requestedServiceTier: ServiceTier = ServiceTier.UNSPECIFIED,
    /** The effective thinking mode the runtime resolved. Price-neutral (#772); recorded purely as the audit trail twin of the tier. */
    private readonly requestedThinkingMode: ThinkingMode = ThinkingMode.UNSPECIFIED,
  ) {}

  /** Add one priced delta. A delta that names no model inherits the previous one's; a missing count is zero. */
  addTurn(delta: UsageDelta): void {
    this.inputTokens += delta.inputTokens ?? 0;
    this.outputTokens += delta.outputTokens ?? 0;
    this.cacheReadTokens += delta.cacheReadTokens ?? 0;
    this.cacheWriteTokens += delta.cacheWriteTokens ?? 0;
    this.estimatedCostUsd += delta.estimatedCostUsd ?? 0;
    if (delta.model !== undefined) this.model = delta.model;
    if (delta.requestedModelParams !== undefined) this.requestedModelParams = delta.requestedModelParams;
    if (delta.cutOff !== true) this.turnCount++;
    this.observedAt = new Date().toISOString();
  }

  /**
   * Start from the run's summary so far, before any delta of this
   * invocation: the counts, the turns, the cost and the model last named.
   * Call once, on a fresh accumulator (the module header).
   */
  seed(summary: StreamingUsageSummary): void {
    this.inputTokens = Number(summary.inputTokens);
    this.outputTokens = Number(summary.outputTokens);
    this.cacheReadTokens = Number(summary.cacheReadTokens);
    this.cacheWriteTokens = Number(summary.cacheWriteTokens);
    this.turnCount = summary.turnCount;
    this.estimatedCostUsd = summary.estimatedCostUsd;
    this.model = summary.model;
    this.requestedModelParams = summary.requestedModelParams;
    this.observedAt = summary.observedAt;
  }

  /** Add the cost of a call the runtime made for the turn, outside the engine (the module header). */
  addAuxiliaryCost(costUsd: number): void {
    this.estimatedCostUsd += costUsd;
    this.observedAt = new Date().toISOString();
  }

  /** Whether the engine reported any usage, a cut-off call's alone included; a runtime call's cost is none. */
  get hasUsage(): boolean {
    return this.turnCount > 0 || this.inputTokens + this.outputTokens > 0;
  }

  snapshot(): UsageSnapshot {
    if (!this.hasUsage && this.estimatedCostUsd === 0) return EMPTY_SNAPSHOT;

    return {
      inputTokens: BigInt(this.inputTokens),
      outputTokens: BigInt(this.outputTokens),
      cacheReadTokens: BigInt(this.cacheReadTokens),
      cacheWriteTokens: BigInt(this.cacheWriteTokens),
      // Every adapter reports Anthropic's convention: inputTokens already
      // INCLUDES the cached portions (cacheReadTokens/cacheWriteTokens are
      // subsets of it, not additive). The true total throughput is therefore
      // inputTokens + outputTokens. Adding the cache buckets again would
      // double-count them and inflate the figure the Usage widget shows.
      totalTokens: BigInt(this.inputTokens + this.outputTokens),
      turnCount: this.turnCount,
      estimatedCostUsd: this.estimatedCostUsd,
      model: this.model,
      observedAt: this.observedAt,
      requestedServiceTier: this.requestedServiceTier,
      requestedModelParams: this.requestedModelParams,
      requestedThinkingMode: this.requestedThinkingMode,
    };
  }
}
