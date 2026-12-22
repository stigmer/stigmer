"use client";

/**
 * Says who may create agents, in place of a create flow the server would
 * refuse.
 *
 * A member who reaches agent creation directly sees who can create one,
 * and the way back, never a form whose Create fails. Hosts render it when
 * the create permission check says no.
 */

import { EmptyState } from "../empty-state/EmptyState.js";
import { LinkButton, type RenderLink } from "../button/LinkButton.js";

/** Props for {@link AgentCreationDenied}. */
export interface AgentCreationDeniedProps {
  /** The agents list: "Back to agents" goes there. No way back drawn when omitted. */
  readonly backHref?: string;
  /** Draws that link; a plain `<a>` when omitted. */
  readonly renderLink?: RenderLink;
  /** Additional CSS class names for the root container. */
  readonly className?: string;
}

/**
 * What a person who may not create agents sees where New agent would be:
 * who can, the two ways an admin can help, and the way back. Rendered by
 * {@link AgentCreationWizard} on its own.
 */
export function AgentCreationDenied({
  backHref,
  renderLink,
  className,
}: AgentCreationDeniedProps) {
  return (
    <EmptyState
      variant="permission"
      title="Only admins can create agents here"
      description={
        'Ask an admin to make one for you, or to turn on "Members can create agents".'
      }
      className={className}
    >
      {backHref !== undefined && (
        <LinkButton
          href={backHref}
          renderLink={renderLink}
          variant="outline"
          size="xs"
        >
          Back to agents
        </LinkButton>
      )}
    </EmptyState>
  );
}
