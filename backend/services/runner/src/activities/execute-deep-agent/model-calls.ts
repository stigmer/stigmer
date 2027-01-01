/**
 * The turn's record of its model calls: which model each one ran on, by the
 * id of its run, and what a call that never finished had used.
 *
 * A sub-agent runs on the model its agent names, and its calls are priced at
 * that model's rates (stigmer#1121). The stream event that carries a call's
 * usage, `message-finish`, names the run it closes and never the model
 * (`@langchain/langgraph` 1.8.0 `pregel/messages-v2.js`), so the turn keeps
 * the one fact the stream leaves out.
 *
 * The model itself says it. `turn-setup.ts` `buildEngine` builds every model
 * of the turn, the parent's and each sub-agent's, with the recorder of the
 * registry id it builds it for, and LangChain calls a model's own callbacks as
 * each of its runs starts, with the run id the stream's events carry. Nothing
 * is worked out from the graph a call ran in or from the namespace it
 * streamed under, which a turn that resumes inside a sub-agent never saw
 * open.
 *
 * The same recorder hears a call that fails after its reply began (a provider
 * cuts the stream off, and `middleware/model-retry.ts` may try the call
 * again). Such a call never sends `message-finish`, so the turn's loop never
 * sees its usage, though the provider bills it (stigmer#3524). Each usage
 * count a reply streams is a running total, on every provider's client, so
 * the last one before the failure is what the attempt used as far as it told.
 * It is reported as the attempt fails, before the wait for a retry: a run
 * whose cut-off attempt reaches the cost cap is stopped in that wait. A
 * provider that had sent no count yet leaves nothing to report.
 */

import { BaseCallbackHandler } from "@langchain/core/callbacks/base";
import type { Serialized } from "@langchain/core/load/serializable";
import type { ChatModelStreamEvent } from "@langchain/core/language_models/event";
import type { BaseMessage, UsageMetadata } from "@langchain/core/messages";

/** What a model call that failed after its reply began had used: the last count it streamed, and the registry id of its model. */
export interface CutOffCall {
  readonly model: string;
  readonly usage: Partial<UsageMetadata>;
}

export class ModelCalls {
  private readonly modelByRun = new Map<string, string>();
  private readonly usageByOpenRun = new Map<string, Partial<UsageMetadata>>();
  private cutOffListener: ((call: CutOffCall) => void) | undefined;

  /** The callback a model built for `registryId` carries (`shared/model-client.ts` `callbacks`). */
  recorderFor(registryId: string): BaseCallbackHandler {
    return new RunRecorder({
      started: (runId) => this.modelByRun.set(runId, registryId),
      used: (runId, usage) => this.usageByOpenRun.set(runId, usage),
      finished: (runId) => this.usageByOpenRun.delete(runId),
      failed: (runId) => {
        const usage = this.usageByOpenRun.get(runId);
        this.usageByOpenRun.delete(runId);
        if (usage !== undefined) this.cutOffListener?.({ model: registryId, usage });
      },
    });
  }

  /** Calls `listener` for each call that fails with usage no `message-finish` carried, until the returned function is called. */
  onCutOff(listener: (call: CutOffCall) => void): () => void {
    this.cutOffListener = listener;
    return () => {
      this.cutOffListener = undefined;
    };
  }

  /** The registry id of the model `runId` ran on; `undefined` for a run no recorded model started. */
  modelOf(runId: string): string | undefined {
    return this.modelByRun.get(runId);
  }
}

/** What a {@link RunRecorder} reports of a run. */
interface RunFacts {
  started(runId: string): void;
  used(runId: string, usage: Partial<UsageMetadata>): void;
  finished(runId: string): void;
  failed(runId: string): void;
}

/** Reports each run of the model that carries it. Awaited, so a run is on the record before its first event is on the stream. */
class RunRecorder extends BaseCallbackHandler {
  readonly name = "StigmerRunRecorder";
  override awaitHandlers = true;

  constructor(private readonly facts: RunFacts) {
    super();
  }

  override handleChatModelStart(_llm: Serialized, _messages: BaseMessage[][], runId: string): void {
    this.facts.started(runId);
  }

  override handleChatModelStreamEvent(event: ChatModelStreamEvent, runId: string): void {
    // The finish carries the whole count to the stream, where the loop reads it.
    if (event.event === "message-finish") this.facts.finished(runId);
    else if ((event.event === "message-start" || event.event === "usage") && event.usage !== undefined) this.facts.used(runId, event.usage);
  }

  override handleLLMError(_err: Error, runId: string): void {
    this.facts.failed(runId);
  }
}
