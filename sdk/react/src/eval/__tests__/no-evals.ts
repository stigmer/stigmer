/**
 * The server's answer for an agent with no evals yet, as test fakes of
 * `eval.getByAgent` throw it: NotFound carrying the reason
 * `AGENT_HAS_NO_EVALS`, which tells it from an agent that is not there.
 */
import { Code, ConnectError } from "@connectrpc/connect";
import { ErrorInfoSchema } from "@stigmer/apis/google/rpc/error_details_pb";
import { StigmerError } from "@stigmer/client";

export function agentHasNoEvals(): StigmerError {
  const cause = new ConnectError("the agent has no evals", Code.NotFound, undefined, [
    { desc: ErrorInfoSchema, value: { reason: "AGENT_HAS_NO_EVALS", domain: "stigmer.ai" } },
  ]);
  return new StigmerError("not-found", "the agent has no evals", Code.NotFound, { cause });
}
