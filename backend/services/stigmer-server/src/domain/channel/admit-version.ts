/**
 * AdmitChannelAgentVersion — a channel naming a version its agent does not
 * hold is refused when it is saved (stigmer/stigmer#3937), as a routine's
 * is (routine/admit-run.ts), rather than saved and then failing every
 * conversation it starts. The version is resolved as a conversation's
 * start resolves it (resolveAgentPin, domain/session/resolve-session-agent.ts),
 * with the same refusal sentence and the same question to the caller.
 *
 * Which saves are asked. An empty version or `latest` always resolves, so
 * it is never asked. A create is asked any other version. An update is
 * asked only when its version differs from the stored channel's: the agent
 * itself cannot change (ValidateChannelUpdate), so an update that keeps
 * the stored reference, even one saved before this check, still saves.
 *
 * Placement: on create after AuthorizeResolvedTarget, so a caller who may
 * not use the agent is refused for that before learning anything about its
 * versions; on update after ValidateChannelUpdate. Both before Persist, so
 * a refusal writes nothing. Apply runs one chain or the other.
 *
 * Tests: __tests__/admit-version.test.ts; agent-versions.conformance.test.ts.
 */
import type { ChannelSchema } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/api_pb";
import type { Channel } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/api_pb";

import type { Authorizer } from "../../extensions/authorizer.js";
import type { PipelineStep } from "../../pipeline/pipeline.js";
import type { RequestContext } from "../../pipeline/request-context.js";
import { EXISTING_RESOURCE_KEY } from "../../pipeline/steps/load-existing.js";
import type { Store } from "../../store/interface.js";
import { resolveAgentPin } from "../session/resolve-session-agent.js";

type ChannelDesc = typeof ChannelSchema;

/** A version every agent holds: its current one. */
function alwaysResolves(version: string): boolean {
  return version === "" || version === "latest";
}

export function newAdmitChannelAgentVersionStep(
  store: Store,
  authorizer: Authorizer,
): PipelineStep<ChannelDesc> {
  return {
    name: "AdmitChannelAgentVersion",
    async execute(ctx: RequestContext<ChannelDesc>): Promise<void> {
      const ref = ctx.newState.spec?.agentRef;
      const version = (ref?.version ?? "").trim();
      if (ref === undefined || alwaysResolves(version)) {
        return;
      }
      const stored = ctx.get(EXISTING_RESOURCE_KEY) as Channel | undefined;
      if (
        stored !== undefined &&
        (stored.spec?.agentRef?.version ?? "").trim() === version
      ) {
        return;
      }
      await resolveAgentPin(store, ref, {
        authorizer,
        caller: ctx.callerIdentity,
      });
    },
  };
}
