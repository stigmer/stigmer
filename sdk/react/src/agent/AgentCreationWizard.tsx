"use client";

import type { ResourceRef } from "@stigmer/client";
import type { RenderLink } from "../button/LinkButton.js";
import { findOrgByRef, useKnownOrgs } from "../organization/OrgProvider.js";
import { useOrgSlugForId } from "../organization/useOrgRefs.js";
import { AGENT_TEMPLATES } from "../resource-creation/templates/agent-templates.js";
import { useCanCreateAgent } from "./useCanCreateAgent.js";
import { AgentCreationDenied } from "./AgentCreationDenied.js";
import { NewAgentForm, type AgentCreationResult } from "./new/NewAgentForm.js";
import { NewAgentOutline } from "./new/NewAgentOutline.js";
import type { AgentExample } from "./new/NewAgentExamples.js";
import type { AgentWizardData } from "./steps/types.js";

export type { AgentCreationResult } from "./new/NewAgentForm.js";

/** Props for {@link AgentCreationWizard}. */
export interface AgentCreationWizardProps {
  /** Organization to create the agent in. */
  readonly org: string;
  /**
   * What the page starts with, read once at mount and merged over the
   * defaults: a template's name, line, brief and rule on tools, or an
   * embedder's plugins, skills, MCP servers and variables, each listed
   * under "What it starts with". A name given without a slug keeps making
   * its address as it changes.
   */
  readonly initialData?: Partial<AgentWizardData>;
  /** The examples it offers to start from. @default AGENT_TEMPLATES */
  readonly examples?: readonly AgentExample[];
  /** Called after the agent is successfully created. */
  readonly onComplete: (result: AgentCreationResult) => void;
  /** Leaves the page; asked first when something was written. No Cancel when absent. */
  readonly onCancel?: () => void;
  /**
   * The address of an agent of this organization, in the host's routing: when
   * the name is already taken, "Open it" links there. `ref.org` is `org` as
   * given. No link when omitted.
   */
  readonly agentHref?: (ref: ResourceRef) => string;
  /** The agents list, in the host's routing: "your agents" when Stigmer didn't answer, and "Back to agents" for someone who may not create one. */
  readonly listHref?: string;
  /** Draws those links; a plain `<a>` when omitted. */
  readonly renderLink?: RenderLink;
  /** Additional CSS classes for the root container. */
  readonly className?: string;
}

/**
 * New agent, one page: what it should do, the examples it can start from,
 * its name (its web address and one-line description fill themselves in),
 * who can use it, and what it starts with beside them. It asks only what
 * an agent can't do without; the rest is added on the agent's page.
 *
 * Create makes the agent with create, never apply, so nothing that exists
 * is written over: a name the organization already has names the agent
 * that has it, with a way to open it (`agentHref`), when the viewer can
 * see it, and says only that the address is taken when they can't. A
 * refusal says nothing was made; no answer says it may have been, and that
 * pressing Create again can't make a second one.
 *
 * It asks the server first whether the viewer may create an agent in
 * `org` ({@link useCanCreateAgent}), drawing the page's outline meanwhile;
 * someone who may not sees {@link AgentCreationDenied} instead of a form
 * whose create would be refused.
 *
 * `onComplete` receives the organization by id; the URL carries the slug.
 * The name is kept for the embedders that mount it; it no longer has steps.
 *
 * @example
 * ```tsx
 * function NewAgent({ onOpen }: { onOpen: (href: string) => void }) {
 *   const slugForOrg = useOrgSlugForId();
 *   return (
 *     <AgentCreationWizard
 *       org="acme"
 *       agentHref={({ org, slug }) => `/agents/${slugForOrg(org)}/${slug}`}
 *       listHref="/agents"
 *       onComplete={({ org, slug }) => onOpen(`/agents/${slugForOrg(org)}/${slug}`)}
 *       onCancel={() => onOpen("/agents")}
 *     />
 *   );
 * }
 * ```
 */
export function AgentCreationWizard({ examples = AGENT_TEMPLATES, ...props }: AgentCreationWizardProps) {
  const { allowed, isLoading } = useCanCreateAgent(props.org || null);
  const slugForOrg = useOrgSlugForId();
  const orgs = useKnownOrgs();
  if (isLoading) return <NewAgentOutline />;
  if (!allowed) return <AgentCreationDenied className={props.className} backHref={props.listHref} renderLink={props.renderLink} />;
  const orgSlug = slugForOrg(props.org);
  const orgName = (orgs ? findOrgByRef(orgs, props.org)?.metadata?.name : undefined) || orgSlug;
  return <NewAgentForm {...props} examples={examples} orgSlug={orgSlug} orgName={orgName} />;
}
