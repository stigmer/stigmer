/**
 * The eval list index (store/list-index.ts): `agent` is the key every eval
 * act finds an agent's one set of evals by (agent-evals.ts), and the
 * agent-delete cascade reads. The organization and the creation order are
 * every declaration's, which the organization purge reads.
 *
 * A change to `keys` bumps `revision` (boot/__tests__/list-indexes.test.ts
 * pins the pair).
 */
import { EvalSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";

import { declareListIndex, field } from "../../store/list-index.js";

export const evalListIndex = declareListIndex({
  kind: ApiResourceKind.eval,
  schema: EvalSchema,
  revision: 2,
  keys: {
    agent: field("spec.agent_id"),
  },
});
