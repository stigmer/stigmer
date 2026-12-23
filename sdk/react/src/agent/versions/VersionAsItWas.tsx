"use client";

// See it as it was: the agent's overview, read-only, fed one version's
// definition, under a banner naming the version and its day. The overview's
// own parts draw it (the index, the six groups, each part's rows), so there
// is no second drawing of an agent; nothing on it saves.
// Pinned by `__tests__/AgentVersionsTab.test.tsx`.

import { useMemo, type RefObject } from "react";
import { create } from "@bufbuild/protobuf";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { AgentSpec } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import type { VersionEntry } from "@stigmer/react-core";
import { Eye } from "lucide-react";
import { Button } from "../../button/Button.js";
import { Notice } from "../../internal/surface/Notice.js";
import { AgentAnatomy } from "../overview/AgentAnatomy.js";
import { AnatomyIndex } from "../overview/AnatomyIndex.js";
import { useAgentParts } from "../overview/useAgentParts.js";
import { versionName, whenWords } from "./version-words.js";

/** Props for {@link VersionAsItWas}. */
export interface VersionAsItWasProps {
  readonly agent: Agent;
  readonly version: VersionEntry;
  readonly spec: AgentSpec;
  readonly onBack: () => void;
  /** Where the banner's heading takes focus when opened. */
  readonly focusRef?: RefObject<HTMLDivElement | null>;
}

const SAVES_NOTHING = async () => false;
const NOTHING = () => undefined;

export function VersionAsItWas({
  agent,
  version,
  spec,
  onBack,
  focusRef,
}: VersionAsItWasProps) {
  // The agent as this version had it: its definition in place of today's.
  const asItWas = useMemo(
    () => create(AgentSchema, { ...agent, spec }),
    [agent, spec],
  );
  const parts = useAgentParts(asItWas);
  return (
    <div className="stg:flex stg:flex-col stg:gap-4">
      <div ref={focusRef} tabIndex={-1} className="stg:outline-none">
        <Notice
          tone="plain"
          role="note"
          icon={<Eye aria-hidden="true" />}
          headline={
            <>
              {`${versionName(version)}, as it was saved ${whenWords(version.timestamp) === "just now" ? "just now" : `on ${whenWords(version.timestamp)}`}. `}
              <span className="stg:font-normal stg:text-muted-foreground">
                {`Read-only. ${version.isCurrent === true ? "This is the current version." : "A conversation that ran on it was told this."}`}
              </span>
            </>
          }
          act={{ label: "Back to versions", onClick: onBack }}
        />
      </div>
      <AnatomyIndex
        agent={asItWas}
        parts={parts}
        editable={false}
        onOpenGroup={NOTHING}
      />
      <AgentAnatomy
        agent={asItWas}
        parts={parts}
        editable={false}
        isSaving={false}
        saveField={SAVES_NOTHING}
        saveRunDefaults={SAVES_NOTHING}
        saveFields={SAVES_NOTHING}
        saveError={null}
        clearSaveError={NOTHING}
      />
      <div>
        <Button variant="outline" size="sm" onClick={onBack}>
          Back to versions
        </Button>
      </div>
    </div>
  );
}
