/**
 * The turn's record of its model calls: which model each one ran on, by the
 * id of its run.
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
 */

import { BaseCallbackHandler } from "@langchain/core/callbacks/base";
import type { Serialized } from "@langchain/core/load/serializable";
import type { BaseMessage } from "@langchain/core/messages";

export class ModelCalls {
  private readonly modelByRun = new Map<string, string>();

  /** The callback a model built for `registryId` carries (`shared/model-client.ts` `callbacks`). */
  recorderFor(registryId: string): BaseCallbackHandler {
    return new RunRecorder((runId) => this.modelByRun.set(runId, registryId));
  }

  /** The registry id of the model `runId` ran on; `undefined` for a run no recorded model started. */
  modelOf(runId: string): string | undefined {
    return this.modelByRun.get(runId);
  }
}

/** Reports each run of the model that carries it. Awaited, so a run is on the record before its first event is on the stream. */
class RunRecorder extends BaseCallbackHandler {
  readonly name = "StigmerRunRecorder";
  override awaitHandlers = true;

  constructor(private readonly onRun: (runId: string) => void) {
    super();
  }

  override handleChatModelStart(_llm: Serialized, _messages: BaseMessage[][], runId: string): void {
    this.onRun(runId);
  }
}
