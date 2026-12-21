"use client";

import { useCallback, useMemo, useState } from "react";
import type { ResourceRef } from "@stigmer/client";
import type { RenderLink } from "../button/LinkButton.js";
import { isNameTaken } from "../internal/name-taken.js";
import { generateSlug } from "../internal/slug.js";
import { useOrgSlugForId } from "../organization/useOrgRefs.js";
import type { WizardStepDef } from "../resource-creation/types.js";
import { useWizardState } from "../resource-creation/useWizardState.js";
import { WizardShell } from "../resource-creation/WizardShell.js";
import { useCreateAgent } from "./useCreateAgent.js";
import { useCanCreateAgent } from "./useCanCreateAgent.js";
import { AgentCreationDenied } from "./AgentCreationDenied.js";
import {
  IdentityStep,
  agentInstructionsError,
  agentSlugError,
  type TakenAgentName,
} from "./steps/IdentityStep.js";
import { CapabilitiesStep } from "./steps/CapabilitiesStep.js";
import { ReviewStep, buildAgentInput } from "./steps/ReviewStep.js";
import { createInitialWizardData } from "./steps/types.js";
import type { AgentWizardData } from "./steps/types.js";

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Result passed to `onComplete` after successful agent creation. */
export interface AgentCreationResult {
  /** The created agent's organization, by the id it is stored under. */
  readonly org: string;
  /** Agent slug (for URL construction). */
  readonly slug: string;
  /** Agent display name. */
  readonly name: string;
}

/** Props for {@link AgentCreationWizard}. */
export interface AgentCreationWizardProps {
  /** Organization to create the agent in. */
  readonly org: string;
  /**
   * Optional partial data to pre-fill the wizard with.
   *
   * Merged with defaults via `{ ...createInitialWizardData(), ...initialData }`.
   * Use this for template-based creation, resource duplication, or any
   * flow that starts the wizard with pre-populated fields. A name given
   * without a slug starts with the slug it makes.
   */
  readonly initialData?: Partial<AgentWizardData>;
  /** Called after the agent is successfully created. */
  readonly onComplete: (result: AgentCreationResult) => void;
  /** Called when the user cancels the wizard. */
  readonly onCancel?: () => void;
  /**
   * The address of an agent of this organization, in the host's routing: when
   * the name is already taken, "Open it" links there. `ref.org` is `org` as
   * given. No link when omitted.
   */
  readonly agentHref?: (ref: ResourceRef) => string;
  /** Draws that link; a plain `<a>` when omitted. */
  readonly renderLink?: RenderLink;
  /** Additional CSS classes for the root container. */
  readonly className?: string;
}

// ---------------------------------------------------------------------------
// Step definitions
// ---------------------------------------------------------------------------

const STEPS: WizardStepDef<AgentWizardData>[] = [
  {
    id: "identity",
    label: "Name and instructions",
    validate: (data) => {
      if (!data.name.trim()) return "Give the agent a name.";
      return agentSlugError(data) ?? agentInstructionsError(data.instructions);
    },
  },
  {
    id: "capabilities",
    label: "What it can use",
  },
  {
    id: "review",
    label: "Review",
  },
];

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

/**
 * Multi-step wizard for creating a new agent blueprint.
 *
 * Three condensed steps:
 * 1. **Name and instructions** — name, slug, description, icon, system prompt
 * 2. **What it can use** — plugins, skills, env var declarations (all optional)
 * 3. **Review** — YAML preview + submission
 *
 * Uses the shared `WizardShell` layout and `useWizardState` hook for
 * navigation. Form data accumulates in the wizard state; on the final
 * step the user reviews and confirms creation.
 *
 * This component is an SDK-first, embeddable wizard with zero Console
 * dependencies. Platform builders can mount it anywhere.
 *
 * `onComplete` receives the organization by id; the URL carries the slug.
 *
 * A name the organization already has is refused and nothing existing
 * changes: the wizard returns to its first step with everything kept, says
 * so under the name (or the slug, when the person wrote one) and links to
 * the agent that has it (`agentHref`).
 *
 * It asks the server first whether the viewer may create an agent in
 * `org` ({@link useCanCreateAgent}); someone who may not sees
 * {@link AgentCreationDenied} instead of a form whose create would be
 * refused.
 *
 * @example
 * ```tsx
 * function NewAgent({ onOpen }: { onOpen: (href: string) => void }) {
 *   const slugForOrg = useOrgSlugForId();
 *   return (
 *     <AgentCreationWizard
 *       org="acme"
 *       agentHref={({ org, slug }) => `/agents/${slugForOrg(org)}/${slug}`}
 *       onComplete={({ org, slug }) => onOpen(`/agents/${slugForOrg(org)}/${slug}`)}
 *       onCancel={() => onOpen("/agents")}
 *     />
 *   );
 * }
 * ```
 */
export function AgentCreationWizard(props: AgentCreationWizardProps) {
  const { allowed, isLoading } = useCanCreateAgent(props.org || null);
  if (isLoading) return null;
  if (!allowed) return <AgentCreationDenied className={props.className} />;
  return <AgentCreationForm {...props} />;
}

/** The wizard itself, mounted once the viewer may create an agent. */
function AgentCreationForm({
  org,
  initialData,
  onComplete,
  onCancel,
  agentHref,
  renderLink,
  className,
}: AgentCreationWizardProps) {
  const slugForOrg = useOrgSlugForId();
  const mergedInitialData = useMemo(
    () => {
      const data = { ...createInitialWizardData(), ...initialData };
      // A template gives a name and no slug, and the slug otherwise follows
      // only typing: without this the steps would show none for it.
      return data.slug === "" && !data.slugTouched ? { ...data, slug: generateSlug(data.name) } : data;
    },
    // initialData is consumed once at mount — not reactive by design
    [initialData],
  );

  const wizard = useWizardState({
    steps: STEPS,
    initialData: mergedInitialData,
  });

  const { create, isCreating, error, clearError } = useCreateAgent();
  // The last create's refusal, when the name was taken: the first step's to
  // say, where the person can fix it. Any other refusal is the review's.
  const [taken, setTaken] = useState<TakenAgentName | null>(null);

  const updateIdentity = useCallback(
    (partial: Partial<AgentWizardData>) => {
      // The sentence names the name that was sent.
      if ("name" in partial || "slug" in partial) setTaken(null);
      wizard.updateData(partial);
    },
    [wizard.updateData],
  );

  const handleNext = useCallback(() => {
    if (wizard.isLastStep) {
      handleSubmit();
    } else {
      clearError();
      setTaken(null);
      wizard.goNext();
    }
  }, [wizard.isLastStep, wizard.goNext, clearError]);

  const handleSubmit = useCallback(async () => {
    clearError();
    setTaken(null);
    const input = buildAgentInput(org, wizard.data);

    try {
      const agent = await create(input);
      onComplete({
        org: agent.metadata?.org ?? org,
        slug: agent.metadata?.slug ?? input.slug ?? input.name,
        name: agent.metadata?.name ?? input.name,
      });
    } catch (err) {
      // Any other refusal is captured by useCreateAgent and said in ReviewStep.
      if (!isNameTaken(err)) return;
      setTaken({
        error: err,
        slug: input.slug ?? generateSlug(input.name),
        field: wizard.data.slugTouched && input.slug ? "slug" : "name",
      });
      wizard.goToStep(0);
    }
  }, [org, wizard.data, wizard.goToStep, create, clearError, onComplete]);

  const currentStepContent = useMemo(() => {
    switch (wizard.currentStep.id) {
      case "identity":
        return (
          <IdentityStep
            data={wizard.data}
            updateData={updateIdentity}
            validationError={wizard.validationError}
            taken={taken}
            org={slugForOrg(org)}
            takenHref={taken ? agentHref?.({ org, slug: taken.slug }) : undefined}
            renderLink={renderLink}
          />
        );
      case "capabilities":
        return (
          <CapabilitiesStep
            org={org}
            data={wizard.data}
            updateData={wizard.updateData}
          />
        );
      case "review":
        return (
          <ReviewStep
            org={org}
            data={wizard.data}
            isCreating={isCreating}
            error={isNameTaken(error) ? null : error}
          />
        );
      default:
        return null;
    }
  }, [
    wizard.currentStep.id,
    wizard.data,
    wizard.updateData,
    updateIdentity,
    wizard.validationError,
    taken,
    agentHref,
    renderLink,
    slugForOrg,
    org,
    isCreating,
    error,
  ]);

  return (
    <WizardShell
      steps={STEPS}
      currentStepIndex={wizard.currentStepIndex}
      submitLabel="Create agent"
      isSubmitting={isCreating}
      canGoNext={wizard.canGoNext}
      canGoBack={wizard.canGoBack}
      onNext={handleNext}
      onBack={wizard.goBack}
      onGoToStep={wizard.goToStep}
      onCancel={onCancel}
      className={className}
    >
      {currentStepContent}
    </WizardShell>
  );
}
