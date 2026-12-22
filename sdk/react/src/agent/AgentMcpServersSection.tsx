"use client";

// The agent page's "MCP servers" section: the servers the agent writes
// itself (`AgentSpec.mcp_servers`), which every run of the agent dials
// beside its plugins' servers, each by its name, at its URL, with its
// headers. Pointing an organization's runs at a new address is its admins'
// act: the save asks `can_create_plugin` of any server that is new or whose
// URL or headers changed. So the section offers editing only to someone the
// server's own self-check says holds it (`useCanCreatePlugin`, failing
// closed), and tells anyone else who may edit the agent that only admins
// change its servers. That is stricter than the save: the server lets
// anyone who may edit the agent remove a server, since a removal only
// shrinks where runs reach. The console holds removal back from members
// too on purpose, so nobody strips an admin's choice in passing; a manifest
// apply still can. Every change sends the whole list back
// (`spec.mcp_servers` alone), untouched servers as they were, which the
// server reads as echoes. Each row shows the viewer's login at the
// server's address: owed when the server asked for a sign-in at the agent's
// save (`AgentStatus.server_sign_ins`, at its current address), offered when
// it sends no `Authorization` of its own (`usePluginServerSignIn` with
// `optionalSignIn`, drawn by the plugin page's own cell), and under its
// address the sentence that says why (`signInLine`): a server that didn't
// answer at the save is said not to be known yet. Its plugins' servers are
// named in one line under the list. Given the agent's id, each row also offers Check tools
// (`useAgentServerTools`), which lists what the server offers now, as the
// viewer, through the organization's runner.
// Pinned by `__tests__/AgentDetailView.mcpServers.test.tsx`.

import { type ReactNode, useCallback, useMemo, useState } from "react";
import type { AgentMcpServer } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import type { AgentServerSignIn } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/status_pb";
import type { AgentMcpServerInput } from "@stigmer/client";
import { Button } from "../button/Button.js";
import { Section } from "../resource-detail/Section.js";
import { PluginServerSignInCell, signInLine } from "../plugin/PluginServerSignIn.js";
import { usePluginServerSignIn } from "../plugin/usePluginServerSignIn.js";
import { ServerToolsList } from "../plugin/ServerToolsList.js";
import { useCanCreatePlugin } from "../plugin/useCanCreatePlugin.js";
import { AgentMcpServerList, type ServerRowSlots } from "./AgentMcpServerList.js";
import { type AgentMcpServerValue, agentMcpServerValue } from "./agentMcpServers.js";
import { agentServerEntry } from "./runServers.js";
import { useAgentServerTools } from "./useAgentServerTools.js";

/** Props for {@link AgentMcpServersSection}. */
export interface AgentMcpServersSectionProps {
  /** `AgentSpec.mcpServers`, as stored. */
  readonly servers: readonly AgentMcpServer[];
  /** Id of the agent's organization: whose admins may change the servers, and whose My vault holds the viewer's logins. */
  readonly org: string;
  /**
   * The agent's id: each row offers Check tools, which lists what the server
   * offers now through the organization's runner. Absent, no row offers it.
   */
  readonly agentId?: string;
  /**
   * `AgentStatus.serverSignIns`, how each server answered at the agent's
   * save: a server that asked for a sign-in at its current address shows the
   * sign-in as owed rather than offered.
   */
  readonly serverSignIns?: readonly AgentServerSignIn[];
  /**
   * When `true`, the viewer may edit the agent; the servers are editable
   * only when the server also says the viewer may change them.
   */
  readonly editable?: boolean;
  /** `true` while a save is in flight. */
  readonly isSaving?: boolean;
  /** The last failed save's message, when it was this list's. */
  readonly error?: string;
  /** Saves the whole list. Resolves to whether the save succeeded. */
  readonly onSave?: (servers: AgentMcpServerInput[]) => Promise<boolean>;
  /** Called when the list is opened for editing, to discard a stale error. */
  readonly onEditStart?: () => void;
  /** The servers the agent's plugins add, each with its plugin: named under the agent's own. */
  readonly pluginServers?: readonly { readonly server: string; readonly plugin: string }[];
  /** Open in the editor when it mounts: an empty part's Add, on the agent's overview, opened it. */
  readonly startOpen?: boolean;
  /** Called when an editor opened with `startOpen` closes. */
  readonly onClose?: () => void;
}

/**
 * Lists the MCP servers an agent writes itself and, for an organization's
 * admins, adds, changes and removes them.
 *
 * @example
 * ```tsx
 * import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
 * import type { AgentMcpServerInput } from "@stigmer/client";
 *
 * type Props = { agent: Agent; onSave: (servers: AgentMcpServerInput[]) => Promise<boolean> };
 *
 * function AgentServers({ agent, onSave }: Props) {
 *   return <AgentMcpServersSection servers={agent.spec?.mcpServers ?? []} org="acme" editable onSave={onSave} />;
 * }
 * ```
 */
export function AgentMcpServersSection({
  servers,
  org,
  agentId,
  serverSignIns = NO_ANSWERS,
  editable = false,
  isSaving,
  error,
  onSave,
  onEditStart,
  startOpen = false,
  onClose,
  pluginServers = [],
}: AgentMcpServersSectionProps) {
  const [isEditing, setIsEditing] = useState(startOpen);
  // Asked only of a viewer who may edit the agent at all.
  const canChange = useCanCreatePlugin(editable ? org : null);
  const mayEdit = editable && canChange.allowed && onSave !== undefined;

  const values = useMemo(() => servers.map(agentMcpServerValue), [servers]);

  const toggleEditing = useCallback(() => {
    if (isEditing) onClose?.();
    else onEditStart?.();
    setIsEditing(!isEditing);
  }, [isEditing, onEditStart, onClose]);

  const handleChange = useCallback(
    async (next: AgentMcpServerValue[]) =>
      (await onSave?.(next.map((server) => ({ name: server.name, url: server.url, headers: { ...server.headers } })))) ?? false,
    [onSave],
  );

  const renderRow = useCallback(
    (server: AgentMcpServerValue, row: (slots: ServerRowSlots) => ReactNode) => (
      <ServerParts org={org} agentId={agentId} server={server} answers={serverSignIns} row={row} />
    ),
    [org, agentId, serverSignIns],
  );

  return (
    <Section title="MCP servers" count={servers.length} onEdit={mayEdit ? toggleEditing : undefined} flush>
      <AgentMcpServerList
        servers={values}
        editing={mayEdit && isEditing}
        isSaving={isSaving}
        onChange={handleChange}
        renderRow={renderRow}
        emptyText="No MCP servers. Every conversation with this agent dials the servers listed here, beside its plugins' servers."
      />
      {pluginServers.length > 0 && (
        <p className="stg:m-0 stg:px-3 stg:py-2 stg:text-xs stg:text-muted-foreground">
          {`Its plugins add ${pluginServers.map(({ server, plugin }) => `${server} (${plugin})`).join(", ")}.`}
        </p>
      )}
      {editable && !canChange.isLoading && !canChange.allowed && (
        <p className="stg:border-t stg:border-border stg:px-3 stg:py-2 stg:text-xs stg:text-muted-foreground">
          Only an organization&apos;s admins add or change an agent&apos;s MCP servers.
        </p>
      )}
      {error && (
        <p className="stg:border-t stg:border-border stg:px-3 stg:py-2 stg:text-xs stg:text-destructive" role="alert">
          {error}
        </p>
      )}
    </Section>
  );
}

const NO_ANSWERS: readonly AgentServerSignIn[] = [];

/**
 * The viewer's login at a server's address, read as the server's entry with
 * the answers its save recorded: owed when the server asked for a sign-in at
 * this address, offered when it sends no `Authorization` of its own.
 */
/**
 * One server's parts of its row, from one sign-in: the viewer's login at
 * its address beside the name, the sentence that says why under the
 * address, and Check tools below.
 */
function ServerParts({
  org,
  agentId,
  server,
  answers,
  row,
}: {
  readonly org: string;
  readonly agentId?: string;
  readonly server: AgentMcpServerValue;
  readonly answers: readonly AgentServerSignIn[];
  readonly row: (slots: ServerRowSlots) => ReactNode;
}) {
  const entry = useMemo(() => agentServerEntry(server, answers), [server, answers]);
  const signIn = usePluginServerSignIn(org, entry, undefined, { optionalSignIn: true });
  const answered = answers.some((answer) => answer.name === server.name && answer.url === server.url);
  return row({
    status: <PluginServerSignInCell name={server.name} signIn={signIn} />,
    line: signInLine(signIn, answered),
    below: agentId === undefined || agentId === "" ? null : <ServerTools agentId={agentId} org={org} server={server.name} />,
  });
}

/** Check tools for one server, and what it listed, below the server's address. */
function ServerTools({ agentId, org, server }: { readonly agentId: string; readonly org: string; readonly server: string }) {
  const tools = useAgentServerTools(agentId, server, org);
  return (
    <div className="stg:flex stg:flex-col stg:gap-2 stg:pl-7 stg:pt-1">
      <div>
        <Button variant="outline" size="xs" onClick={() => void tools.check()} disabled={tools.isChecking}>
          {tools.isChecking ? "Checking…" : "Check tools"}
        </Button>
      </div>
      <ServerToolsList serverName={server} tools={tools} />
    </div>
  );
}
