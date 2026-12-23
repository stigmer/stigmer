"use client";

/**
 * The form that creates an Environment: its name, what it is for, its
 * network and its packages.
 *
 * Where the server's sandboxes can limit networking, a new Environment
 * starts limited, with the package registries and code hosts allowed and no
 * other host: narrower than unrestricted, and still able to install its
 * packages and clone a repository (a limited Environment that allowed
 * nothing would fail every repository conversation's first turn). Where
 * they cannot, or the server has not said, it starts unrestricted, which is
 * also the contract's own default. The start waits for the server's answer
 * rather than switching under the person's hand once it arrives.
 */
import { type FormEvent, useCallback, useId, useRef, useState } from "react";
import { cn } from "@stigmer/design-tokens";
import type { EnvironmentAvailability, ResourceRef } from "@stigmer/client";
import type { Environment } from "@stigmer/apis/ai/stigmer/agentic/environment/v1/api_pb";
import { useServerInfo } from "../server-info.js";
import { SpinnerIcon } from "../internal/SpinnerIcon.js";
import { Button } from "../button/Button.js";
import type { RenderLink } from "../button/LinkButton.js";
import { isNameTaken } from "../internal/name-taken.js";
import { generateSlug } from "../internal/slug.js";
import { useOrgSlugForId } from "../organization/useOrgRefs.js";
import { PageHeader } from "../page/PageHeader.js";
import {
  EMPTY_PACKAGES_DRAFT,
  NetworkingFields,
  PackagesFields,
  networkingInputOf,
  packagesInputOf,
  type NetworkingDraft,
  type PackagesDraft,
} from "./EnvironmentFields.js";
import { EnvironmentsNotOnServerNotice } from "./EnvironmentsNotOnServerNotice.js";
import { useCreateEnvironment } from "./useCreateEnvironment.js";
import { FIELD_LABEL_CLASSES, NameTaken, TextArea, TextInput } from "../internal/form/index.js";
import { ErrorMessage } from "../error/ErrorMessage.js";

/** Props for {@link EnvironmentForm}. */
export interface EnvironmentFormProps {
  /** Organization id the Environment is created in (a slug is also accepted). */
  readonly org: string;
  /** Fired with the created Environment after a successful submit. */
  readonly onCreated?: (environment: Environment) => void;
  /** Fired when the person cancels. */
  readonly onCancel?: () => void;
  /**
   * The address of an Environment of this organization, in the host's routing: when
   * the name is already taken, "Open it" links there. `ref.org` is `org` as
   * given. No link when omitted.
   */
  readonly environmentHref?: (ref: ResourceRef) => string;
  /** Draws that link; a plain `<a>` when omitted. */
  readonly renderLink?: RenderLink;
  /** Additional CSS class names for the root form element. */
  readonly className?: string;
  /**
   * Draws the page's heading and what an Environment is. `false` inside a
   * pop-up whose own title says it (the agent page's New environment).
   * Default `true`.
   */
  readonly heading?: boolean;
}

/** The network a new Environment starts with on a server that can do `availability`. */
export function startingNetworkOf(availability: EnvironmentAvailability | undefined): NetworkingDraft {
  return availability?.limitedNetworking === true
    ? { type: "limited", hosts: "", allowPackageManagers: true, allowMcpServers: false }
    : { type: "unrestricted", hosts: "", allowPackageManagers: false, allowMcpServers: false };
}

/**
 * Single-page form for creating an Environment.
 *
 * A name the organization already has is refused, nothing existing changes,
 * and the form says so under Name with a link to the Environment that has it
 * (`environmentHref`).
 *
 * @example
 * ```tsx
 * function NewEnvironmentPage({ onOpen }: { onOpen: (href: string) => void }) {
 *   return (
 *     <EnvironmentForm
 *       org="acme"
 *       environmentHref={({ slug }) => `/library/environments/${slug}`}
 *       onCreated={(environment) => onOpen(`/library/environments/${environment.metadata?.slug}`)}
 *       onCancel={() => onOpen("/library/environments")}
 *     />
 *   );
 * }
 * ```
 */
export function EnvironmentForm(props: EnvironmentFormProps) {
  const { serverInfo, isLoading } = useServerInfo();
  if (isLoading) {
    return null;
  }
  return <EnvironmentFormBody {...props} availability={serverInfo?.environments} />;
}

function EnvironmentFormBody({
  org,
  onCreated,
  onCancel,
  environmentHref,
  renderLink,
  className,
  heading = true,
  availability,
}: EnvironmentFormProps & { readonly availability: EnvironmentAvailability | undefined }) {
  const baseId = useId();
  const slugForOrg = useOrgSlugForId();
  const { create, isCreating, error, clearError } = useCreateEnvironment();
  // A name the organization already has is the Name field's to fix, said
  // under it; any other refusal is the form's, said above its acts.
  const nameTaken = !isCreating && isNameTaken(error) ? error : null;
  const nameRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [network, setNetwork] = useState<NetworkingDraft>(() => startingNetworkOf(availability));
  const [packages, setPackages] = useState<PackagesDraft>(EMPTY_PACKAGES_DRAFT);

  const canSubmit = name.trim() !== "" && !isCreating;

  const handleSubmit = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
      if (!canSubmit) return;
      const packageInput = packagesInputOf(packages);
      try {
        const created = await create({
          name: name.trim(),
          org,
          ...(description.trim() !== "" ? { description: description.trim() } : {}),
          networking: networkingInputOf(network),
          ...(Object.values(packageInput).some((list) => (list?.length ?? 0) > 0) ? { packages: packageInput } : {}),
        });
        onCreated?.(created);
      } catch {
        // The refusal is shown from the hook's error.
      }
    },
    [canSubmit, create, name, org, description, network, packages, onCreated],
  );

  return (
    <form onSubmit={handleSubmit} className={cn("stg:max-w-2xl stg:flex stg:flex-col stg:gap-5", className)} aria-label="New environment">
      {heading && (
        <PageHeader
          title="New environment"
          description="The packages and network access the sandboxes of the agents, routines and conversations that use it get."
          headingLevel={1}
        />
      )}

      <EnvironmentsNotOnServerNotice />

      <div className="stg:flex stg:flex-col stg:gap-1">
        <label htmlFor={`${baseId}-name`} className={labelClasses}>
          Name
        </label>
        <TextInput
          ref={nameRef}
          id={`${baseId}-name`}
          type="text"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            // The sentence names the name that was sent.
            if (nameTaken) clearError();
          }}
          placeholder="e.g. data-science"
          disabled={isCreating}
          autoFocus
          required
          invalid={nameTaken !== null}
          aria-describedby={nameTaken ? `${baseId}-name-error` : undefined}
        />
        {nameTaken && (
          <NameTaken
            id={`${baseId}-name-error`}
            kind="environment"
            org={slugForOrg(org)}
            slug={generateSlug(name.trim())}
            error={nameTaken}
            field={nameRef}
            href={environmentHref?.({ org, slug: generateSlug(name.trim()) })}
            renderLink={renderLink}
          />
        )}
      </div>

      <div className="stg:flex stg:flex-col stg:gap-1">
        <label htmlFor={`${baseId}-description`} className={labelClasses}>
          Description <span className="stg:font-normal stg:text-muted-foreground">(optional)</span>
        </label>
        <TextArea
          id={`${baseId}-description`}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="What this environment is for"
          disabled={isCreating}
          rows={2}
          maxLength={500}
          className="stg:resize-y"
        />
      </div>

      <NetworkingFields value={network} onChange={setNetwork} disabled={isCreating} availability={availability} />

      <PackagesFields value={packages} onChange={setPackages} disabled={isCreating} availability={availability} />

      {error && !nameTaken && <ErrorMessage error={error} title="Couldn't create the environment." />}

      <div className="stg:flex stg:items-center stg:gap-2">
        <Button type="submit" disabled={!canSubmit} icon={isCreating ? <SpinnerIcon size={14} /> : undefined}>
          Create environment
        </Button>
        {onCancel && (
          <Button variant="ghost" onClick={onCancel} disabled={isCreating}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}

const labelClasses = FIELD_LABEL_CLASSES;
