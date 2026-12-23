"use client";

/**
 * The agent's Environment editor: the standard sandbox first (choosing it
 * clears the agent's own, so the organization's default applies), then the
 * organization's Environments, each with its line, and New environment,
 * which opens the Environments page's own `EnvironmentForm` in a pop-up and
 * picks what it creates. Save writes `spec.environment_ref` alone.
 *
 * When the organization's list can't be read, one failure row stands in its
 * place with Try again; the standard sandbox and New environment still
 * work. On an agent with no computer the editor says an Environment needs
 * one and offers to give it one (`ComputerNeeded`): the list and Save wait
 * until it has one, since the server refuses an Environment without it.
 *
 * Pinned by `../__tests__/AgentDetailView.environment.test.tsx`.
 */

import { useState } from "react";
import { Plus, RotateCw } from "lucide-react";
import type { Environment } from "@stigmer/apis/ai/stigmer/agentic/environment/v1/api_pb";
import type { ResourceRef } from "@stigmer/client";
import { Button } from "../../button/Button.js";
import type { RenderLink } from "../../button/LinkButton.js";
import { ChoiceGroup } from "../../internal/form/index.js";
import {
  DialogBody,
  DialogHeader,
  DialogShell,
} from "../../internal/DialogShell.js";
import { Notice } from "../../internal/surface/Notice.js";
import { SpinnerIcon } from "../../internal/SpinnerIcon.js";
import { EnvironmentForm } from "../../environment/EnvironmentForm.js";
import { useEnvironmentList } from "../../environment/useEnvironmentList.js";
import { ComputerNeeded } from "./ComputerNeeded.js";
import { EditorFoot, type SaveTrouble } from "./EditorFoot.js";

/** The standard sandbox's row value: no Environment of the agent's own. */
const STANDARD = "";

/** Props for {@link EnvironmentEditor}. */
export interface EnvironmentEditorProps {
  /** The agent's organization id: whose Environments are listed, where a new one is made. */
  readonly org: string;
  readonly agentName: string;
  /** The agent's own Environment, or `undefined` when the standard sandbox applies. */
  readonly value: ResourceRef | undefined;
  /** The organization's default's name, when it has one. */
  readonly defaultName?: string;
  readonly computer: boolean;
  readonly onGiveComputer: () => void;
  readonly busy: boolean;
  readonly trouble?: SaveTrouble | null;
  readonly onSave: (ref: ResourceRef | undefined) => Promise<boolean>;
  readonly onCancel: () => void;
  readonly environmentHref?: (ref: ResourceRef) => string;
  readonly renderLink?: RenderLink;
}

/** The Environment editor. */
export function EnvironmentEditor({
  org,
  agentName,
  value,
  defaultName,
  computer,
  onGiveComputer,
  busy,
  trouble,
  onSave,
  onCancel,
  environmentHref,
  renderLink,
}: EnvironmentEditorProps) {
  const { environments, isLoading, error, refetch } = useEnvironmentList(
    org !== "" ? org : null,
  );
  const [chosen, setChosen] = useState<string>(value?.slug ?? STANDARD);
  const [creating, setCreating] = useState(false);
  // One made here, listed before the list is read again.
  const [made, setMade] = useState<Environment | null>(null);

  const listed = [...environments];
  if (
    made !== null &&
    !listed.some(
      (environment) => environment.metadata?.slug === made.metadata?.slug,
    )
  )
    listed.push(made);
  const rows = listed.map((environment) => ({
    value: environment.metadata?.slug ?? "",
    label: environment.metadata?.name || (environment.metadata?.slug ?? ""),
    description: environment.spec?.description ?? "",
  }));
  // A stored choice the list doesn't hold (out of view, or the list is down) stays choosable by its name.
  if (
    value !== undefined &&
    value.slug !== "" &&
    !rows.some((row) => row.value === value.slug)
  ) {
    rows.push({ value: value.slug, label: value.slug, description: "" });
  }
  const options = [
    {
      value: STANDARD,
      label: "Standard sandbox",
      description:
        defaultName !== undefined
          ? `What every agent gets when none is chosen: the organization's default, ${defaultName}.`
          : "What every agent gets when none is chosen: the organization's default.",
    },
    ...rows.map((row) => ({
      value: row.value,
      label: row.label,
      description: row.description || undefined,
    })),
  ];
  const refOf = (slug: string): ResourceRef | undefined => {
    if (slug === STANDARD) return undefined;
    const environment = listed.find(
      (candidate) => candidate.metadata?.slug === slug,
    );
    return { org: environment?.metadata?.org || value?.org || org, slug };
  };

  return (
    <div className="stg:flex stg:flex-col stg:gap-3">
      {!computer && (
        <ComputerNeeded
          what="An environment"
          onGive={onGiveComputer}
          busy={busy}
        />
      )}
      <ChoiceGroup
        variant="list"
        aria-label="Environment"
        value={chosen}
        onChange={setChosen}
        options={options}
        disabled={busy || !computer}
        activation="manual"
      />
      {error !== null ? (
        <Notice
          tone="failed"
          headline="Couldn't read your organization's environments."
          act={{
            label: "Try again",
            icon: <RotateCw className="stg:size-3.5" />,
            onClick: refetch,
          }}
          actSize="xs"
        >
          <p className="stg:m-0">
            Stigmer didn&apos;t answer. What this agent already has is
            unchanged.
          </p>
        </Notice>
      ) : (
        isLoading &&
        environments.length === 0 && (
          <p
            className="stg:m-0 stg:flex stg:items-center stg:gap-2 stg:text-sm stg:text-muted-foreground"
            role="status"
          >
            <SpinnerIcon size={14} />
            Reading your organization&apos;s environments…
          </p>
        )
      )}
      <div className="stg:flex stg:flex-wrap stg:items-center stg:gap-2">
        <Button
          variant="outline"
          size="xs"
          icon={<Plus className="stg:size-3.5" />}
          onClick={() => setCreating(true)}
          disabled={busy || !computer}
        >
          New environment
        </Button>
        <span className="stg:text-xs stg:text-muted-foreground">
          {error !== null
            ? "Making one still works while the list is down."
            : "Set one up here; other agents can use it too."}
        </span>
      </div>
      <EditorFoot
        submitLabel="Save"
        onSubmit={() => void onSave(refOf(chosen))}
        onCancel={onCancel}
        busy={busy}
        trouble={trouble}
        submitDisabled={!computer}
      />
      <DialogShell open={creating} onOpenChange={setCreating} width="xl">
        <DialogHeader
          title="New environment"
          description="The packages and network access the sandboxes of the agents, routines and conversations that use it get."
        />
        <DialogBody className="stg:pb-5">
          <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">{`Once created, it is chosen for ${agentName}.`}</p>
          {creating && (
            <EnvironmentForm
              org={org}
              heading={false}
              onCreated={(environment) => {
                setMade(environment);
                setChosen(environment.metadata?.slug ?? STANDARD);
                setCreating(false);
                refetch();
              }}
              onCancel={() => setCreating(false)}
              environmentHref={environmentHref}
              renderLink={renderLink}
            />
          )}
        </DialogBody>
      </DialogShell>
    </div>
  );
}
