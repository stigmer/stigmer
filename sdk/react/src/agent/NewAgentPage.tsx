"use client";

// The console's New agent page, the same in the web console and the desktop
// app: its header, "Have it as a file?" (the Library home's own Apply YAML
// box, unchanged), and the one page that makes the agent. A file that made
// exactly one agent opens that agent; any other file goes back to the list.

import { useState } from "react";
import type { ResourceRef } from "@stigmer/client";
import type { RenderLink } from "../button/LinkButton.js";
import { PageHeader } from "../page/PageHeader.js";
import { ApplyManifestDialog } from "../manifest/ApplyManifestDialog.js";
import type { ManifestPreviewEntry } from "../manifest/useApplyManifest.js";
import { useCanCreateAgent } from "./useCanCreateAgent.js";
import {
  AgentCreationWizard,
  type AgentCreationResult,
} from "./AgentCreationWizard.js";
import type { AgentExample } from "./new/NewAgentExamples.js";
import type { AgentWizardData } from "./steps/types.js";

/** Props for {@link NewAgentPage}. */
export interface NewAgentPageProps {
  /** Organization to create the agent in, by id. */
  readonly org: string;
  /** What the page starts with (a template, an embedder's parts); read once. */
  readonly initialData?: Partial<AgentWizardData>;
  /** The examples it offers. @default AGENT_TEMPLATES */
  readonly examples?: readonly AgentExample[];
  /** Opens the agent just made, by the form or by a file that made exactly one. */
  readonly onComplete: (result: AgentCreationResult) => void;
  /** Goes back to the agents list: Cancel (asked first when something was written), or a file that made anything but one agent. */
  readonly onCancel: () => void;
  /** An agent's address, for "Open it" on a taken name. */
  readonly agentHref?: (ref: ResourceRef) => string;
  /** The agents list's address. */
  readonly listHref?: string;
  readonly renderLink?: RenderLink;
}

/** The agent a file made, when it made exactly one resource and that one is an agent. */
function onlyAgent(
  applied: readonly ManifestPreviewEntry[],
): AgentCreationResult | null {
  if (applied.length !== 1) return null;
  const result = applied[0]?.result;
  if (result === undefined || result.yamlKind !== "Agent") return null;
  return { org: result.org, slug: result.slug, name: result.name };
}

const LINK =
  "stg:cursor-pointer stg:border-0 stg:bg-transparent stg:p-0 stg:text-sm stg:text-foreground stg:underline stg:decoration-border stg:underline-offset-4 stg:hover:decoration-foreground stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring stg:rounded-sm";

/**
 * New agent as a whole page: the header, "Have it as a file?", and the one
 * page that makes the agent ({@link AgentCreationWizard}).
 *
 * @example
 * ```tsx
 * function Page({ org, go }: { org: string; go: (href: string) => void }) {
 *   const slugForOrg = useOrgSlugForId();
 *   const agentHref = ({ org: owner, slug }: { org: string; slug: string }) => `/library/agents/${slugForOrg(owner)}/${slug}`;
 *   return (
 *     <NewAgentPage
 *       org={org}
 *       agentHref={agentHref}
 *       listHref="/library/agents"
 *       onComplete={({ org: owner, slug }) => go(agentHref({ org: owner, slug }))}
 *       onCancel={() => go("/library/agents")}
 *     />
 *   );
 * }
 * ```
 */
export function NewAgentPage({
  org,
  onComplete,
  onCancel,
  ...rest
}: NewAgentPageProps) {
  // The check fails open while it's asked; the file box waits for the
  // server's yes, as the form does.
  const { allowed, isLoading } = useCanCreateAgent(org || null);
  const [fileOpen, setFileOpen] = useState(false);
  return (
    <>
      <PageHeader
        className="stg:mb-6"
        headingLevel={1}
        title="New agent"
        description="Say what it should do, and it's ready to work. You add MCP servers, skills and the rest on its page, once it's made."
        actions={
          allowed && !isLoading ? (
            <button
              type="button"
              className={LINK}
              onClick={() => setFileOpen(true)}
            >
              Have it as a file?
            </button>
          ) : undefined
        }
      />
      <AgentCreationWizard
        org={org}
        onComplete={onComplete}
        onCancel={onCancel}
        {...rest}
      />
      <ApplyManifestDialog
        open={fileOpen}
        onOpenChange={setFileOpen}
        org={org}
        onApplied={(applied) => {
          const made = onlyAgent(applied);
          if (made !== null) onComplete(made);
          else onCancel();
        }}
      />
    </>
  );
}
