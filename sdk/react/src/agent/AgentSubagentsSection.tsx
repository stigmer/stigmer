"use client";

// The agent page's Subagents section: the saved agents this agent may hand
// work to (`AgentSpec.subagents`), each a reference the server pins to one
// version of the listed agent when this agent is saved. A row takes the
// listed agent as the overview read it (`overview/useAgentParts.ts`) to
// show its line, whether the viewer can see it, and what the pin is behind: when the agent has moved on
// since (its `status.versionHash` differs from the pin), the row says a newer
// version exists and offers to update that one pin. Every edit is one save
// that sends the whole list back: the other references keep their versions,
// so their pins hold; the updated one goes without a version, which the
// server pins to the listed agent's latest; an added one goes without a
// version too. The editor is the organization's agents, each with Add or
// "On this agent" and Remove, every pick saved at once; it never offers the
// agent itself, which the server refuses. Pinned by
// `__tests__/AgentDetailView.subagents.test.tsx`.

import { useCallback, useState } from "react";
import { cn } from "@stigmer/design-tokens";
import type { ApiResourceReference } from "@stigmer/apis/ai/stigmer/commons/apiresource/io_pb";
import { isDeletedReference, type ResourceRef } from "@stigmer/client";
import { Tag } from "../internal/surface/Tag.js";
import { Section } from "../resource-detail/Section.js";
import { useOrgSlugForId } from "../organization/useOrgRefs.js";
import { SubagentsEditor } from "./editors/PartEditors.js";
import type { SaveTrouble } from "./editors/EditorFoot.js";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { ApiResourceVisibility } from "@stigmer/apis/ai/stigmer/commons/apiresource/enum_pb";
import type { PartRead } from "./overview/useAgentParts.js";
import { PartStandingRow, readOf, standingOf } from "./overview/part-rows.js";
import { keptReference } from "../internal/kept-reference.js";
import { Button } from "../button/Button.js";
import { countedReferences } from "./overview/references.js";
import { usePinWords } from "./versions/useSubagentReads.js";

export { MAX_SUBAGENTS } from "./subagent-limit.js";


/** Props for {@link AgentSubagentsSection}. */
export interface AgentSubagentsSectionProps {
  /** `AgentSpec.subagents`, as stored: each reference carries its pin. */
  readonly refs: readonly ApiResourceReference[];
  /** Id of the agent's organization: a reference without an org is in it. */
  readonly agentOrg: string;
  /** The agent this page shows, never offered as its own subagent. */
  readonly self: { readonly org: string; readonly slug: string } | null;
  /** When `true`, the list can be edited and a pin updated. */
  readonly editable?: boolean;
  /** `true` while a save is in flight. */
  readonly isSaving?: boolean;
  /** The last failed save's message, when it was this list's. */
  readonly error?: string;
  /** The last failed save, with its kind, for the editor's list. */
  readonly trouble?: SaveTrouble | null;
  /** The agent's name, for the editor. */
  readonly agentName?: string;
  /** Saves the whole list. Resolves to whether the save succeeded. */
  readonly onSave?: (refs: ResourceRef[]) => Promise<boolean>;
  /** Called when the list is opened for editing, to discard a stale error. */
  readonly onEditStart?: () => void;
  /** Called when a listed agent is selected. The host owns the route. */
  readonly onAgentClick?: (ref: { org: string; slug: string }) => void;
  /** Each listed agent as the overview read it; a row with no read yet shows its reference alone. */
  readonly reads: readonly PartRead<Agent>[];
  /** The agent's own visibility: a listed agent seen by fewer people is said so to an editor. */
  readonly agentVisibility?: ApiResourceVisibility;
  /** Open in the editor when it mounts: an empty part's Add, on the agent's overview, opened it. */
  readonly startOpen?: boolean;
  /** Called when the editor closes. */
  readonly onClose?: () => void;
}

/** A stored reference sent back as it is: by its id, its pin included (internal/kept-reference.ts). */
function keptRef(ref: ApiResourceReference): ResourceRef {
  return keptReference(ref);
}

/**
 * Lists an agent's subagents with the version each is pinned to, and, when
 * editable, adds, removes and updates them.
 */
export function AgentSubagentsSection({
  refs,
  agentOrg,
  self,
  editable,
  isSaving,
  error,
  trouble,
  agentName = "",
  onSave,
  onEditStart,
  onAgentClick,
  reads,
  agentVisibility,
  startOpen = false,
  onClose,
}: AgentSubagentsSectionProps) {
  const [isEditing, setIsEditing] = useState(startOpen);
  // Each pin by its version's number ("version 6"), as the Versions tab
  // names it; a pin the history can't number keeps its tag or code.
  const pinWords = usePinWords(refs);

  const toggleEditing = useCallback(() => {
    if (isEditing) onClose?.();
    else onEditStart?.();
    setIsEditing(!isEditing);
  }, [isEditing, onEditStart, onClose]);

  const handleRemove = useCallback(
    async (index: number) => {
      await onSave?.(refs.filter((_, i) => i !== index).map(keptRef));
    },
    [refs, onSave],
  );

  // An empty version asks the server for the listed agent's latest, and
  // only this reference goes without its pin.
  const handleUpdate = useCallback(
    async (index: number) => {
      await onSave?.(
        refs.map((r, i) => (i === index ? { ...keptReference(r), version: "" } : keptRef(r))),
      );
    },
    [refs, onSave],
  );

  return (
    <Section title="Subagents" count={countedReferences(refs)} onEdit={editable && onSave && !isEditing ? toggleEditing : undefined} flush>
      {editable && isEditing && onSave ? (
        <div className="stg:px-3 stg:py-3">
          <SubagentsEditor
            org={agentOrg}
            agentName={agentName}
            refs={refs}
            save={onSave}
            busy={!!isSaving}
            trouble={trouble}
            onDone={toggleEditing}
            self={self ?? { org: "", slug: "" }}
          />
        </div>
      ) : (
      <div className="stg:flex stg:flex-col">
        {refs.length > 0 ? (
          <ul className="stg:m-0 stg:flex stg:list-none stg:flex-col stg:gap-2 stg:p-0" aria-label="Subagents">
            {refs.map((ref, index) => (
              <SubagentRow
                key={isDeletedReference(ref) ? `deleted/${index}` : `${ref.org || agentOrg}/${ref.slug}`}
                reference={ref}
                read={readOf(reads, ref)}
                agentVisibility={agentVisibility}
                editor={!!editable}
                agentOrg={agentOrg}
                canUpdate={!!editable && !!onSave}
                isSaving={isSaving}
                onUpdate={() => handleUpdate(index)}
                onRemove={() => handleRemove(index)}
                onAgentClick={onAgentClick}
                pinWords={pinWords(ref)}
              />
            ))}
          </ul>
        ) : (
          <p className="stg:px-3 stg:py-3 stg:text-xs stg:text-muted-foreground stg:italic">
            No subagents. An agent hands work to the saved agents listed here.
          </p>
        )}

        {error && (
          <p className="stg:border-t stg:border-border stg:px-3 stg:py-2 stg:text-xs stg:text-destructive" role="alert">
            {error}
          </p>
        )}
      </div>
      )}
    </Section>
  );
}

// ---------------------------------------------------------------------------
// One listed agent
// ---------------------------------------------------------------------------

function SubagentRow({
  reference,
  read,
  agentVisibility,
  editor,
  agentOrg,
  canUpdate,
  isSaving,
  onUpdate,
  onRemove,
  onAgentClick,
  pinWords,
}: {
  readonly pinWords: string;
  readonly reference: ApiResourceReference;
  readonly read: PartRead<Agent> | undefined;
  readonly agentVisibility?: ApiResourceVisibility;
  readonly editor: boolean;
  readonly agentOrg: string;
  readonly canUpdate: boolean;
  readonly isSaving?: boolean;
  readonly onUpdate: () => void;
  readonly onRemove: () => void;
  readonly onAgentClick?: (ref: { org: string; slug: string }) => void;
}) {
  const slugForOrg = useOrgSlugForId();
  const refOrg = reference.org || agentOrg;
  // A listed agent deleted since it was listed comes back with no slug;
  // one the viewer can't see answers not found; one seen by fewer people
  // than this agent is said so to an editor. Each is a row of its own that
  // says what it does to a conversation, with remove for an editor.
  const deleted = isDeletedReference(reference);
  const standing = standingOf(read, agentVisibility, editor);
  const agent = read?.state === "read" ? read.resource : null;

  const label = deleted
    ? "deleted agent"
    : reference.org && reference.org !== agentOrg
      ? `${slugForOrg(reference.org)}/${reference.slug}`
      : reference.slug;
  if (standing.kind !== "fine") {
    return (
      <PartStandingRow
        kind="agent"
        standing={standing}
        icon={<AgentIcon />}
        name={label}
        onRemove={editor && canUpdate ? onRemove : undefined}
      />
    );
  }
  const pin = reference.version;
  const head = agent?.status?.versionHash ?? "";
  const isBehind = pin !== "" && head !== "" && head !== pin;

  const name = (
    <span className="stg:flex stg:min-w-0 stg:items-center stg:gap-2">
      <AgentIcon className="stg:size-4 stg:shrink-0 stg:text-muted-foreground" />
      <span className="stg:truncate stg:text-sm stg:font-medium stg:text-foreground">{label}</span>
    </span>
  );

  return (
    <li className="stg:flex stg:flex-col stg:gap-0.5">
      <div className="stg:flex stg:items-center stg:gap-2">
        {onAgentClick && !deleted ? (
          <button
            type="button"
            onClick={() => onAgentClick({ org: refOrg, slug: reference.slug })}
            className={cn(
              "stg:min-w-0 stg:rounded-md stg:text-left",
              "stg:hover:underline",
              "stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring",
            )}
          >
            {name}
          </button>
        ) : (
          name
        )}
        {pin && (
          <Tag mono={!pinWords.startsWith("version ")}>
            <span className="stg:sr-only">Pinned to </span>
            {pinWords}
          </Tag>
        )}
        <span className="stg:ml-auto stg:flex stg:shrink-0 stg:items-center stg:gap-2">
          {isBehind && (
            <>
              <span className="stg:text-xs stg:text-muted-foreground">A newer version exists</span>
              {canUpdate && (
                <Button
                  variant="outline"
                  size="xs"
                  onClick={onUpdate}
                  disabled={isSaving}
                  aria-label={`Update ${label} to its latest version`}
                >
                  Update
                </Button>
              )}
            </>
          )}
        </span>
      </div>
      {agent?.spec?.description && (
        <p className="stg:m-0 stg:pl-6 stg:text-xs stg:text-muted-foreground">{agent.spec.description}</p>
      )}
    </li>
  );
}

// ---------------------------------------------------------------------------
// Icons: inline SVGs, as the agent page draws them
// ---------------------------------------------------------------------------

function AgentIcon({ className = "stg:size-4" }: { readonly className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="5" width="10" height="8" rx="1.5" />
      <path d="M6 9h.01M10 9h.01" strokeWidth="2" />
      <path d="M8 2v3" />
    </svg>
  );
}
