"use client";

import { useCallback, useId, useRef } from "react";
import { generateSlug } from "../../internal/slug.js";
import type { AgentWizardData } from "./types.js";
import type { RenderLink } from "../../button/LinkButton.js";
import { FieldError, NameTaken, TextArea, TextInput } from "../../internal/form/index.js";

/** A create the server refused because the organization already has an agent of that name. */
export interface TakenAgentName {
  readonly error: Error;
  /** The slug that was sent, or that the name sent makes. */
  readonly slug: string;
  /** The field that set it: the slug only when the person wrote one, since a new name would then not change it. */
  readonly field: "name" | "slug";
}

/** Props for {@link IdentityStep}. */
export interface IdentityStepProps {
  readonly data: AgentWizardData;
  readonly updateData: (partial: Partial<AgentWizardData>) => void;
  readonly validationError: string | null;
  /** The last create's refusal, when the name was taken. */
  readonly taken?: TakenAgentName | null;
  /** The organization as a person reads it, for the taken name's sentence. */
  readonly org?: string;
  /** The address of the agent that has the name; no link without it. */
  readonly takenHref?: string;
  readonly renderLink?: RenderLink;
}

export const SLUG_PATTERN = /^[a-z][a-z0-9-]{0,61}[a-z0-9]$/;
export const INSTRUCTIONS_MIN_LENGTH = 10;

const SLUG_MESSAGE =
  "Use 2 to 63 characters: starts with a letter; small letters, numbers and hyphens.";

/** Error for the slug this agent would get, or `null` when it fits the contract or nothing is named yet. */
export function agentSlugError(data: Pick<AgentWizardData, "name" | "slug">): string | null {
  const effectiveSlug = data.slug || generateSlug(data.name);
  if (effectiveSlug.length === 0 && !data.name.trim()) return null;
  return SLUG_PATTERN.test(effectiveSlug) ? null : SLUG_MESSAGE;
}

/** Error for instructions shorter than the contract's 10-character minimum, or `null` when valid. */
export function agentInstructionsError(instructions: string): string | null {
  return instructions.length >= INSTRUCTIONS_MIN_LENGTH
    ? null
    : `Write at least ${INSTRUCTIONS_MIN_LENGTH} characters.`;
}

/**
 * Wizard step 1: Agent identity and instructions.
 *
 * Collects: name (required), slug (auto-derived), description,
 * icon URL, and the instructions textarea. Visibility is not chosen
 * here: a new agent takes its kind's default level, and the detail
 * page's `ResourceVisibilityControl` is the one home of the choice.
 *
 * The slug auto-derives from the name until the user manually edits it.
 * Follows the same pattern as `CreateOrganizationForm`.
 */
export function IdentityStep({
  data,
  updateData,
  validationError,
  taken = null,
  org = "",
  takenHref,
  renderLink,
}: IdentityStepProps) {
  const baseId = useId();
  const nameRef = useRef<HTMLInputElement>(null);
  const slugRef = useRef<HTMLInputElement>(null);
  const handleNameChange = useCallback(
    (value: string) => {
      if (!data.slugTouched) {
        updateData({ name: value, slug: generateSlug(value) });
      } else {
        updateData({ name: value });
      }
    },
    [data.slugTouched, updateData],
  );

  const handleSlugChange = useCallback(
    (value: string) => {
      updateData({ slug: value, slugTouched: true });
    },
    [updateData],
  );

  const slugError = agentSlugError(data);
  const instructionsError =
    data.name.trim() || data.instructions
      ? agentInstructionsError(data.instructions)
      : null;

  const nameTaken = taken?.field === "name";
  const slugTaken = taken?.field === "slug";
  const takenSaid = taken && (
    <NameTaken
      id={`${baseId}-${taken.field}-error`}
      kind="agent"
      org={org}
      slug={taken.slug}
      error={taken.error}
      field={taken.field === "slug" ? slugRef : nameRef}
      href={takenHref}
      renderLink={renderLink}
    />
  );

  return (
    <div className="stg:flex stg:flex-col stg:gap-6">
      <div>
        <h2 className="stg:m-0 stg:text-base stg:font-semibold stg:text-foreground">
          Name and instructions
        </h2>
        <p className="stg:m-0 stg:mt-1 stg:text-sm stg:text-muted-foreground">
          Name it, then write what it should do. You can change both any time.
        </p>
      </div>

      <div className="stg:grid stg:gap-4 stg:sm:grid-cols-2">
        {/* Name */}
        <div className="stg:flex stg:flex-col stg:gap-1.5">
          {/* A block around the label keeps its line. */}
          <div>
            <label
              htmlFor={`${baseId}-name`}
              className="stg:text-sm stg:font-medium stg:text-foreground"
            >
              Name
            </label>
          </div>
          <TextInput
            ref={nameRef}
            id={`${baseId}-name`}
            type="text"
            value={data.name}
            onChange={(e) => handleNameChange(e.target.value)}
            placeholder="e.g. PR Review Bot"
            autoFocus
            className="stg:w-full"
            invalid={Boolean(validationError) || nameTaken}
            aria-describedby={validationError || nameTaken ? `${baseId}-name-error` : undefined}
          />
          {/* The step's check is about the name, so its words sit under the name. */}
          {validationError && <FieldError id={`${baseId}-name-error`}>{validationError}</FieldError>}
          {!validationError && nameTaken && takenSaid}
        </div>

        {/* Slug */}
        <div className="stg:flex stg:flex-col stg:gap-1.5">
          <div>
            <label
              htmlFor={`${baseId}-slug`}
              className="stg:text-sm stg:font-medium stg:text-foreground"
            >
              Slug
            </label>
          </div>
          <TextInput
            ref={slugRef}
            id={`${baseId}-slug`}
            type="text"
            value={data.slug}
            onChange={(e) => handleSlugChange(e.target.value)}
            placeholder="auto-generated"
            className="stg:w-full stg:font-mono"
            invalid={Boolean(slugError) || slugTaken}
            aria-describedby={slugTaken || slugError ? `${baseId}-slug-error` : undefined}
          />
          {slugTaken ? (
            takenSaid
          ) : slugError ? (
            <FieldError id={`${baseId}-slug-error`}>{slugError}</FieldError>
          ) : (
            <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">
              The name in links and files. Starts with a letter; small letters, numbers and hyphens.
            </p>
          )}
        </div>
      </div>

      {/* Description */}
      <div className="stg:flex stg:flex-col stg:gap-1.5">
        <div>
          <label
            htmlFor={`${baseId}-description`}
            className="stg:text-sm stg:font-medium stg:text-foreground"
          >
            Description
          </label>
        </div>
        <TextInput
          id={`${baseId}-description`}
          type="text"
          value={data.description}
          onChange={(e) => updateData({ description: e.target.value })}
          placeholder="A brief description of what this agent does"
          maxLength={200}
          className="stg:w-full"
        />
      </div>

      {/* Icon URL */}
      <div className="stg:flex stg:flex-col stg:gap-1.5">
        <div>
          <label
            htmlFor={`${baseId}-icon`}
            className="stg:text-sm stg:font-medium stg:text-foreground"
          >
            Icon URL
          </label>
        </div>
        <TextInput
          id={`${baseId}-icon`}
          type="url"
          value={data.iconUrl}
          onChange={(e) => updateData({ iconUrl: e.target.value })}
          placeholder="https://example.com/icon.png"
          className="stg:w-full"
        />
      </div>

      {/* Instructions */}
      <div className="stg:flex stg:flex-col stg:gap-1.5">
        <div>
          <label
            htmlFor={`${baseId}-instructions`}
            className="stg:text-sm stg:font-medium stg:text-foreground"
          >
            Instructions
          </label>
        </div>
        <p className="stg:text-xs stg:text-muted-foreground">
          Required. The system prompt that defines this agent&apos;s behavior (at least{" "}
          {INSTRUCTIONS_MIN_LENGTH} characters).
        </p>
        <TextArea
          id={`${baseId}-instructions`}
          value={data.instructions}
          onChange={(e) => updateData({ instructions: e.target.value })}
          placeholder="You are a helpful assistant that..."
          rows={12}
          className="stg:w-full stg:resize-y stg:font-mono"
          invalid={Boolean(instructionsError)}
          aria-describedby={instructionsError ? `${baseId}-instructions-error` : undefined}
        />
        {instructionsError && (
          <FieldError id={`${baseId}-instructions-error`}>{instructionsError}</FieldError>
        )}
      </div>
    </div>
  );
}
