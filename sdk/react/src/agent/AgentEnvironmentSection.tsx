"use client";

/**
 * The "Environment" section of the agent detail view: the Environment a
 * conversation on the agent runs in when the conversation names none (its
 * sandbox's packages and network).
 *
 * The read view names it with its description, or says what applies
 * without one: the organization's default when it has one ("None · uses
 * the organization's default, base-tools"), else none (on the agent's
 * overview, an agent with neither is the overview's to say). The editor is the shared
 * `EnvironmentPicker`, whose first row is that inherited value; choosing it
 * clears the agent's own. A save writes `spec.environment_ref` alone
 * through the host's `onSave`, and the server's refusal (an Environment the
 * writer may not view, one that is gone) shows under the section, as the
 * other agent edits show theirs. On a server whose conversations run in no
 * sandbox it starts, the section says so beneath. On an agent without a
 * computer no Environment applies: its own is named and said to be kept
 * for when it gets one, and the section offers no edit.
 *
 * Pinned by `__tests__/AgentEnvironmentSection.test.tsx`.
 */

import { Box } from "lucide-react";
import { useCallback, useState } from "react";
import type { AgentSpec } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import type { ResourceRef } from "@stigmer/client";
import { Section } from "../resource-detail/Section.js";
import { EnvironmentPicker } from "../environment/EnvironmentPicker.js";
import { ENVIRONMENTS_NOT_APPLYING_COPY, inheritedRowLabel } from "../environment/copy.js";
import { resolveEnvironmentChoice } from "../environment/resolve.js";
import { environmentName, useEnvironmentList } from "../environment/useEnvironmentList.js";
import { useOrganization } from "../organization/useOrganization.js";
import { useEnvironmentAvailability } from "../server-info.js";
import { SpinnerIcon } from "../internal/SpinnerIcon.js";
import { Button } from "../button/Button.js";
import { COMPUTER_COPY, agentHasComputer } from "./computer.js";

/** Props for {@link AgentEnvironmentSection}. */
export interface AgentEnvironmentSectionProps {
  readonly spec: AgentSpec | undefined;
  /** The agent's organization id: its Environments are listed, and its default read. */
  readonly agentOrg: string;
  readonly editable: boolean;
  readonly isSaving: boolean;
  /** The server's message for the last failed save of this section. */
  readonly error?: string;
  /** Persist `spec.environment_ref` (`undefined` clears it); resolves `true` on success. */
  readonly onSave: (environmentRef: ResourceRef | undefined) => Promise<boolean>;
  /** Called when editing starts, so a stale error from an earlier attempt clears. */
  readonly onEditStart?: () => void;
  /** Open in the editor when it mounts: an empty part's Add, on the agent's overview, opened it. */
  readonly startOpen?: boolean;
  /** Called when an editor opened with `startOpen` closes. */
  readonly onClose?: () => void;
}

/**
 * Shows an agent's default Environment, and edits it when `editable`.
 *
 * @example
 * ```tsx
 * <AgentEnvironmentSection
 *   spec={agent.spec}
 *   agentOrg={agent.metadata.org}
 *   editable
 *   isSaving={isUpdating}
 *   onSave={(environmentRef) => saveFields("environmentRef", { environmentRef })}
 * />
 * ```
 */
export function AgentEnvironmentSection({
  spec,
  agentOrg,
  editable,
  isSaving,
  error,
  onSave,
  onEditStart,
  startOpen = false,
  onClose,
}: AgentEnvironmentSectionProps) {
  const [draft, setDraft] = useState<ResourceRef | undefined>(undefined);
  const [isEditing, setEditing] = useState(startOpen);
  const setIsEditing = (next: boolean) => {
    setEditing(next);
    if (!next) onClose?.();
  };
  const own = spec?.environmentRef;
  const hasOwn = own !== undefined && (own.slug !== "" || own.id !== "");
  const show = editable || hasOwn;
  const { organization } = useOrganization(show && agentOrg !== "" ? agentOrg : null);
  const { environments } = useEnvironmentList(show && agentOrg !== "" ? agentOrg : null);
  const availability = useEnvironmentAvailability();

  const nameOf = useCallback(
    (ref: { readonly slug: string }) => {
      const found = environments.find((environment) => environment.metadata?.slug === ref.slug);
      return found ? environmentName(found) : ref.slug;
    },
    [environments],
  );
  const ownLine = hasOwn ? (environments.find((environment) => environment.metadata?.slug === own.slug)?.spec?.description ?? "") : "";

  if (!show) return null;

  if (!agentHasComputer(spec)) {
    return (
      <Section title="Environment">
        {hasOwn ? (
          <OwnEnvironment name={nameOf(own)} line={ownLine} note="Doesn't apply while it has no computer: it is kept for when it gets one." />
        ) : (
          <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">{COMPUTER_COPY.environmentNotApplying}</p>
        )}
      </Section>
    );
  }

  const inherited = resolveEnvironmentChoice({ organization: organization?.spec?.preferences?.defaultEnvironmentRef });

  const startEdit = () => {
    onEditStart?.();
    setDraft(hasOwn ? { org: own.org || agentOrg, slug: own.slug } : undefined);
    setIsEditing(true);
  };

  return (
    <Section title="Environment" onEdit={editable && !isEditing ? startEdit : undefined}>
      {isEditing ? (
        <div className="stg:flex stg:flex-col stg:gap-2">
          <EnvironmentPicker
            org={agentOrg}
            value={draft}
            onChange={setDraft}
            defaultLabel={inheritedRowLabel(inherited, nameOf)}
            disabled={isSaving}
          />
          <p className="stg:text-2xs stg:text-muted-foreground">
            The packages and network a conversation on this agent gets when the conversation names no environment.
          </p>
          <div className="stg:flex stg:items-center stg:justify-end stg:gap-1.5">
            <Button variant="outline" size="xs" onClick={() => setIsEditing(false)} disabled={isSaving}>
              Cancel
            </Button>
            <Button
              size="xs"
              onClick={async () => {
                const ok = await onSave(draft);
                if (ok) setIsEditing(false);
              }}
              disabled={isSaving}
              icon={isSaving ? <SpinnerIcon size={14} /> : undefined}
            >
              Save
            </Button>
          </div>
          {error && (
            <p className="stg:text-xs stg:text-destructive" role="alert">
              {error}
            </p>
          )}
        </div>
      ) : (
        <div className="stg:flex stg:flex-col stg:gap-1 stg:text-sm">
          {hasOwn ? (
            <OwnEnvironment name={nameOf(own)} line={ownLine} />
          ) : (
            <p className="stg:m-0 stg:text-foreground">
              {inherited.kind === "chosen" ? `None · uses the organization's default, ${nameOf(inherited.environment)}` : "None"}
            </p>
          )}
          {availability?.applies === false && (
            <p className="stg:text-xs stg:text-muted-foreground">{ENVIRONMENTS_NOT_APPLYING_COPY["not-on-server"]}</p>
          )}
        </div>
      )}
    </Section>
  );
}

/** The agent's own Environment: its name, its description, and a note when it doesn't apply. */
function OwnEnvironment({ name, line, note }: { readonly name: string; readonly line: string; readonly note?: string }) {
  return (
    <div className="stg:flex stg:items-start stg:gap-2">
      <Box aria-hidden className="stg:mt-0.5 stg:size-4 stg:shrink-0 stg:text-muted-foreground" />
      <div className="stg:flex stg:min-w-0 stg:flex-col stg:gap-0.5">
        <span className="stg:text-sm stg:font-medium stg:text-foreground">{name}</span>
        {line !== "" && <span className="stg:text-xs stg:text-muted-foreground">{line}</span>}
        {note !== undefined && <span className="stg:text-xs stg:text-muted-foreground">{note}</span>}
      </div>
    </div>
  );
}
