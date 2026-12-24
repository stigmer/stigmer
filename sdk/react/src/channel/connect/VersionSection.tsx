"use client";

/**
 * A new channel's Version, in the connect dialogs: which version of the
 * agent each new conversation starts on, asked with the one picker every
 * place that runs an agent asks with (`AgentVersionField`). The current
 * version unless another is picked; changed later on the channel's card.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */

import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { AgentVersionField } from "../../agent/where/AgentVersionPicker.js";

/** Props for {@link VersionSection}. */
export interface VersionSectionProps {
  readonly agent: Agent;
  /** The reference's version: empty for the current one, a tag, or a hash. */
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly disabled?: boolean;
}

/** The connect dialogs' Version (the module header). */
export function VersionSection({ agent, value, onChange, disabled }: VersionSectionProps) {
  return (
    <div className="stg:flex stg:flex-col stg:gap-1.5">
      <span className="stg:block stg:text-xs stg:font-medium stg:text-foreground">Version</span>
      <AgentVersionField
        agentOrg={agent.metadata?.org || null}
        agentSlug={agent.metadata?.slug || null}
        value={value}
        onChange={onChange}
        disabled={disabled}
      />
      <span className="stg:block stg:text-xs stg:text-muted-foreground">
        Each new conversation starts on the version you pick. You can change it on the channel&apos;s card.
      </span>
    </div>
  );
}
