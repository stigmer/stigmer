// New agent's create input, from the page's data: one place that turns what
// the person wrote (and what a template or an embedder brought) into the
// client's AgentInput.

import type { AgentInput } from "@stigmer/client";
import type { AgentWizardData } from "../steps/types.js";

/**
 * The create's input from what New agent holds: the name trimmed, the
 * address, the line, the brief, who can use it, the tools it starts without,
 * and whatever the page's initial data brought (plugins, MCP servers,
 * skills, variables).
 */
export function buildAgentInput(
  org: string,
  data: AgentWizardData,
): AgentInput {
  const input: AgentInput = {
    name: data.name.trim(),
    org,
    ...(data.slug && { slug: data.slug }),
    ...(data.description && { description: data.description.trim() }),
    ...(data.iconUrl && { iconUrl: data.iconUrl.trim() }),
    ...(data.instructions && { instructions: data.instructions }),
    visibility: data.visibility,
  };

  if (data.disallowedTools.length > 0) {
    input.disallowedTools = [...data.disallowedTools];
  }

  if (data.plugins.length > 0) {
    input.plugins = data.plugins;
  }

  if (data.mcpServers.length > 0) {
    input.mcpServers = data.mcpServers;
  }

  if (data.skillRefs.length > 0) {
    input.skillRefs = data.skillRefs;
  }

  if (data.env.length > 0) {
    const env: Record<
      string,
      { isSecret?: boolean; description?: string; optional?: boolean }
    > = {};
    for (const entry of data.env) {
      if (!entry.key) continue;
      env[entry.key] = {
        ...(entry.isSecret && { isSecret: true }),
        ...(entry.description && { description: entry.description }),
        ...(entry.optional && { optional: true }),
      };
    }
    if (Object.keys(env).length > 0) {
      input.env = env;
    }
  }

  return input;
}
