/**
 * The eval's purge (domain/organization/purge/kind-purge.ts): every set of
 * evals of an organization being deleted, removed with the steps every
 * removal of an agent's evals runs (agent-evals.ts `evalDeleteSteps`: the
 * version history, the row, its names and its access). It runs before the
 * agents' purge, beside the eval runs', so each set's access is cleaned
 * while its agent still links it to the organization; evals the store's
 * upgrade linked to no agent are found by organization all the same.
 */
import { EvalSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import { EvalIdSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/io_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";

import type { ResourceAuthorizationLifecycle } from "../../extensions/resource-authorization.js";
import { newKindPurge } from "../organization/purge/kind-purge.js";
import type {
  KindPurge,
  KindPurgeDeps,
} from "../organization/purge/kind-purge.js";
import { evalDeleteSteps } from "./agent-evals.js";

export interface EvalPurgeDeps extends KindPurgeDeps {
  readonly authorizationLifecycle: ResourceAuthorizationLifecycle | undefined;
}

export function newEvalPurge(deps: EvalPurgeDeps): KindPurge {
  return newKindPurge(deps, {
    kind: ApiResourceKind.eval,
    schema: EvalSchema,
    input: EvalIdSchema,
    steps: evalDeleteSteps(deps.store, deps.logger, deps.authorizationLifecycle),
  });
}
