import type { AgentMcpServerInput, ResourceRef } from "@stigmer/client";
import { ApiResourceVisibility } from "@stigmer/apis/ai/stigmer/commons/apiresource/enum_pb";
import type { EnvVarEntry } from "../../resource-creation/types.js";

export type { EnvVarEntry } from "../../resource-creation/types.js";

/**
 * What New agent holds while it is written ({@link AgentCreationWizard}):
 * each field a property of the create's `AgentInput`. A template's or an
 * embedder's `initialData` is a part of it.
 */
export interface AgentWizardData {
  /** Agent display name (required). */
  readonly name: string;
  /** URL-friendly slug (auto-derived from name, editable). */
  readonly slug: string;
  /** Whether the slug has been manually edited by the user. */
  readonly slugTouched: boolean;
  /** Short description (optional). */
  readonly description: string;
  /** Icon URL (optional). */
  readonly iconUrl: string;
  /** System prompt / instructions (the agent's core content). */
  readonly instructions: string;
  /**
   * Who can use it, sent with the create so an unfinished agent is never
   * open to everyone for a moment: everyone in the organization, or only
   * the person who made it until they share it.
   */
  readonly visibility: ApiResourceVisibility;
  /** Tools the agent starts without, in Claude Code's names (an example's rule: never run commands). */
  readonly disallowedTools: readonly string[];

  // --- Parts a template or an embedder brings, listed under "What it starts with" ---
  /** Plugins the agent uses, each whole: its skills, agents, hooks and MCP servers. */
  readonly plugins: ResourceRef[];
  /**
   * MCP servers the agent writes itself, each by name, URL and headers.
   * Only an organization's admins may save an agent with one; the step
   * offers them to no one else.
   */
  readonly mcpServers: AgentMcpServerInput[];
  /** Skill references. */
  readonly skillRefs: ResourceRef[];
  /** Environment variable declarations. */
  readonly env: EnvVarEntry[];
}

/** Creates the initial empty wizard data. */
export function createInitialWizardData(): AgentWizardData {
  return {
    name: "",
    slug: "",
    slugTouched: false,
    description: "",
    iconUrl: "",
    instructions: "",
    visibility: ApiResourceVisibility.visibility_org,
    disallowedTools: [],
    plugins: [],
    mcpServers: [],
    skillRefs: [],
    env: [],
  };
}
