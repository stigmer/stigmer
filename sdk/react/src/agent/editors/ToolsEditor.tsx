"use client";

/**
 * The agent's Tools editor: each built-in tool in plain words with On and
 * Off, then each MCP server's actions as the server lists them, each with
 * its own, then the one question that decides which list is saved (a new
 * tool on, or off until someone turns it on; `tools-model.ts`).
 *
 * Opening the editor asks each server for its actions once (Check tools,
 * through the runner, as the viewer). A server that doesn't answer says so
 * in one sentence with Try again, and has one switch for the whole server
 * until it does. Run commands reads "Needs a computer" on an agent with
 * none: the shell is off then, whatever the lists say. An agent written
 * with both lists shows the result, and the editor says saving writes it
 * as one. A rule for one command (git push, while the others run) is a
 * hook's, not a list's: the editor links Add a rule.
 *
 * Pinned by `__tests__/ToolsEditor.test.tsx`.
 */

import { useCallback, useEffect, useId, useMemo, useState } from "react";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { PluginTool } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/io_pb";
import { toolServerSegment } from "@stigmer/plugin-package";
import { cn } from "@stigmer/design-tokens";
import { Button } from "../../button/Button.js";
import { ChoiceGroup } from "../../internal/form/index.js";
import { Notice } from "../../internal/surface/Notice.js";
import { serverSentence } from "../../internal/server-words.js";
import { usePluginTools } from "../../plugin/usePluginTools.js";
import { agentHasComputer } from "../computer.js";
import { useAgentServerTools } from "../useAgentServerTools.js";
import type { AgentParts } from "../overview/useAgentParts.js";
import { EditorFoot, type SaveTrouble } from "./EditorFoot.js";
import {
  hasBothLists,
  readTools,
  serverOn,
  TOOL_GROUPS,
  writeTools,
  type ToolLists,
  type ToolServer,
  type ToolsDraft,
} from "./tools-model.js";

/** One MCP server the agent can use, and where its actions are asked. */
export interface ServerSource {
  readonly segment: string;
  readonly name: string;
  /** The plugin that brings it; absent for one of the agent's own. */
  readonly from?: string;
  readonly ask:
    | { readonly kind: "agent"; readonly agentId: string }
    | { readonly kind: "plugin"; readonly pluginId: string };
}

/** What one server answered: its actions, or why it didn't. */
interface ServerAnswer {
  readonly tools: readonly PluginTool[] | null;
  readonly error: Error | null;
  readonly checking: boolean;
  readonly retry: () => void;
}

/** Props for {@link ToolsEditor}. */
export interface ToolsEditorProps {
  readonly agent: Agent;
  readonly parts: AgentParts;
  readonly busy: boolean;
  readonly trouble?: SaveTrouble | null;
  /** Saves both lists together. Resolves to whether it saved. */
  readonly onSave: (lists: ToolLists) => Promise<boolean>;
  readonly onCancel: () => void;
  /** Opens the Hooks part's Add rule form. */
  readonly onAddRule?: () => void;
}

/** The servers the agent can use: its own, then each read plugin's. */
export function serverSources(agent: Agent, parts: AgentParts): ServerSource[] {
  const agentId = agent.metadata?.id ?? "";
  const own = (agent.spec?.mcpServers ?? []).map(
    (server): ServerSource => ({
      segment: server.name,
      name: server.name,
      ask: { kind: "agent", agentId },
    }),
  );
  const brought = parts.plugins.flatMap((read) => {
    if (read.state !== "read") return [];
    const plugin = read.resource;
    const pluginName = plugin.metadata?.name ?? "";
    return (plugin.status?.mcpServers ?? []).map(
      (server): ServerSource => ({
        segment: toolServerSegment(pluginName, server.name),
        name: server.name,
        from: plugin.metadata?.slug ?? pluginName,
        ask: { kind: "plugin", pluginId: plugin.metadata?.id ?? "" },
      }),
    );
  });
  return [...own, ...brought];
}

/** The Tools editor. */
export function ToolsEditor({
  agent,
  parts,
  busy,
  trouble,
  onSave,
  onCancel,
  onAddRule,
}: ToolsEditorProps) {
  const org = agent.metadata?.org ?? "";
  const computer = agentHasComputer(agent.spec);
  const stored = useMemo<ToolLists>(
    () => ({
      tools: agent.spec?.tools ?? [],
      disallowedTools: agent.spec?.disallowedTools ?? [],
    }),
    [agent.spec?.tools, agent.spec?.disallowedTools],
  );
  const sources = useMemo(() => serverSources(agent, parts), [agent, parts]);
  const [answers, setAnswers] = useState<
    Readonly<Record<string, ServerAnswer>>
  >({});
  const [draft, setDraft] = useState<ToolsDraft>(() => readTools(stored, []));
  const newToolId = useId();

  const onAnswer = useCallback(
    (segment: string, answer: ServerAnswer) => {
      setAnswers((all) => ({ ...all, [segment]: answer }));
      // A server's first answer reads its actions from the stored lists.
      if (answer.tools !== null) {
        const actions = answer.tools.map((tool) => tool.name);
        setDraft((current) =>
          current.actions[segment] !== undefined
            ? current
            : {
                ...current,
                actions: {
                  ...current.actions,
                  [segment]:
                    readTools(stored, [{ segment, actions }]).actions[
                      segment
                    ] ?? {},
                },
              },
        );
      }
    },
    [stored],
  );

  const servers: ToolServer[] = sources.map((source) => ({
    segment: source.segment,
    actions: answers[source.segment]?.tools?.map((tool) => tool.name) ?? null,
  }));
  const next = writeTools(draft, stored, servers, computer);
  // An empty "only these" means every tool: with nothing on, there is nothing to save.
  const nothingOn = draft.newTools === "off" && next.tools.length === 0;

  const setBuiltin = (tool: string, on: boolean) =>
    setDraft((d) => ({ ...d, builtin: { ...d.builtin, [tool]: on } }));
  const setAction = (segment: string, action: string, on: boolean) =>
    setDraft((d) => ({
      ...d,
      actions: {
        ...d.actions,
        [segment]: { ...d.actions[segment], [action]: on },
      },
    }));
  const setWhole = (segment: string, on: boolean) =>
    setDraft((d) => ({
      ...d,
      wholeServers: { ...d.wholeServers, [segment]: on },
    }));

  return (
    <div className="stg:flex stg:flex-col stg:gap-3">
      {sources.map((source) => (
        <ServerAsk
          key={source.segment}
          source={source}
          org={org}
          onAnswer={onAnswer}
        />
      ))}
      <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">
        Tools are the actions it can take while it works. Turn off what it must
        never do.
      </p>
      {hasBothLists(stored) && (
        <Notice
          tone="plain"
          headline="This agent was written with two lists: only some tools, and never others."
          actSize="xs"
          role="note"
        >
          <p className="stg:m-0">
            What you see below is what they add up to. Saving writes it as one
            list.
          </p>
        </Notice>
      )}
      <div className="stg:flex stg:flex-col stg:rounded-lg stg:border stg:border-border">
        {TOOL_GROUPS.map(({ group, tools }) => (
          <div key={group} role="group" aria-label={group}>
            <GroupHeading>{group}</GroupHeading>
            {tools.map(([tool, words]) => (
              <ToolRow key={tool} words={words} name={tool}>
                {tool === "Bash" && !computer ? (
                  <span className="stg:text-xs stg:text-muted-foreground">
                    Needs a computer
                  </span>
                ) : (
                  <OnOff
                    label={words}
                    on={draft.builtin[tool] ?? true}
                    onChange={(on) => setBuiltin(tool, on)}
                    disabled={busy}
                  />
                )}
              </ToolRow>
            ))}
          </div>
        ))}
        {sources.length > 0 && (
          <div role="group" aria-label="Its MCP servers' actions">
            <GroupHeading>Its MCP servers&apos; actions</GroupHeading>
            {sources.map((source) => {
              const answer = answers[source.segment];
              const acts = draft.actions[source.segment];
              const tools = answer?.tools ?? null;
              const title = (
                <span className="stg:text-sm stg:font-medium stg:text-foreground">
                  {source.name}
                  {source.from !== undefined && (
                    <span className="stg:text-xs stg:font-normal stg:text-muted-foreground">{` from ${source.from}`}</span>
                  )}
                </span>
              );
              if (tools !== null && acts !== undefined) {
                const on = tools.filter(
                  (tool) => acts[tool.name] ?? true,
                ).length;
                return (
                  <div
                    key={source.segment}
                    role="group"
                    aria-label={source.name}
                  >
                    <div className="stg:flex stg:flex-col stg:gap-0.5 stg:border-t stg:border-border stg:px-3 stg:py-2">
                      {title}
                      <span className="stg:text-xs stg:text-muted-foreground">{`${on} of ${tools.length} on · as the server lists them`}</span>
                    </div>
                    {tools.map((tool) => (
                      <ToolRow
                        key={tool.name}
                        words={tool.description}
                        name={tool.name}
                        nested
                        mono
                      >
                        <OnOff
                          label={`${source.name} ${tool.name}`}
                          on={acts[tool.name] ?? true}
                          onChange={(value) =>
                            setAction(source.segment, tool.name, value)
                          }
                          disabled={busy}
                        />
                      </ToolRow>
                    ))}
                  </div>
                );
              }
              return (
                <div
                  key={source.segment}
                  className="stg:flex stg:flex-col stg:gap-2 stg:border-t stg:border-border stg:px-3 stg:py-2"
                >
                  <div className="stg:flex stg:items-center stg:gap-3">
                    <div className="stg:flex stg:min-w-0 stg:flex-1 stg:flex-col stg:gap-0.5">
                      {title}
                      <span className="stg:text-xs stg:text-muted-foreground">
                        {answer?.error
                          ? "Every action, as one switch until it lists them."
                          : "Asking it for its actions…"}
                      </span>
                    </div>
                    <OnOff
                      label={`Every action of ${source.name}`}
                      on={
                        draft.wholeServers[source.segment] ??
                        serverOn(stored, source.segment)
                      }
                      onChange={(value) => setWhole(source.segment, value)}
                      disabled={busy}
                    />
                  </div>
                  {answer?.error && (
                    <Notice
                      tone="failed"
                      headline="Couldn't list its tools."
                      act={{
                        label: "Try again",
                        onClick: answer.retry,
                        busy: answer.checking,
                      }}
                      actSize="xs"
                    >
                      <p className="stg:m-0">
                        {serverSentence(answer.error)} Its sign-in and the agent
                        are unchanged.
                      </p>
                    </Notice>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
      <div className="stg:flex stg:flex-col stg:gap-1.5">
        <span
          id={newToolId}
          className="stg:text-xs stg:font-medium stg:text-foreground"
        >
          When it gets a new tool
        </span>
        <ChoiceGroup
          aria-labelledby={newToolId}
          size="xs"
          value={draft.newTools}
          onChange={(value) => setDraft((d) => ({ ...d, newTools: value }))}
          options={[
            { value: "on", label: "Turn it on" },
            { value: "off", label: "Leave it off until someone turns it on" },
          ]}
          disabled={busy}
          className="stg:self-start"
        />
        <span className="stg:text-xs stg:text-muted-foreground">
          A new tool comes with a new MCP server or plugin, or when a server
          adds an action.
        </span>
      </div>
      {onAddRule !== undefined && (
        <div className="stg:flex stg:flex-wrap stg:items-center stg:gap-2 stg:border-t stg:border-border stg:pt-3">
          <p className="stg:m-0 stg:min-w-0 stg:flex-1 stg:text-sm">
            <span className="stg:font-medium stg:text-foreground">
              Stop one command, or ask a person first?
            </span>{" "}
            <span className="stg:text-muted-foreground">
              Such as git push, while other commands run. A rule under Hooks
              does that.
            </span>
          </p>
          <Button variant="outline" size="xs" onClick={onAddRule}>
            Add a rule
          </Button>
        </div>
      )}
      <EditorFoot
        submitLabel="Save"
        onSubmit={() => void onSave(next)}
        onCancel={onCancel}
        busy={busy}
        trouble={trouble}
        submitDisabled={nothingOn}
        note={
          nothingOn
            ? "Turn on at least one tool, or let a new tool turn on: a list of nothing means every tool."
            : undefined
        }
      />
    </div>
  );
}

function GroupHeading({ children }: { readonly children: React.ReactNode }) {
  return (
    <div className="stg:border-t stg:border-border stg:bg-muted-subtle stg:px-3 stg:py-1.5 stg:first:border-t-0">
      <span className="stg:text-xs stg:font-medium stg:text-foreground">
        {children}
      </span>
    </div>
  );
}

function ToolRow({
  words,
  name,
  nested = false,
  mono = false,
  children,
}: {
  readonly words: string;
  readonly name: string;
  readonly nested?: boolean;
  readonly mono?: boolean;
  readonly children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "stg:flex stg:items-center stg:gap-3 stg:border-t stg:border-border stg:px-3 stg:py-2",
        nested && "stg:pl-6",
      )}
    >
      <div className="stg:flex stg:min-w-0 stg:flex-1 stg:flex-col stg:gap-0.5">
        {mono ? (
          <>
            <span className="stg:font-mono stg:text-sm stg:text-foreground">
              {name}
            </span>
            {words !== "" && (
              <span className="stg:text-xs stg:text-muted-foreground">
                {words}
              </span>
            )}
          </>
        ) : (
          <>
            <span className="stg:text-sm stg:text-foreground">{words}</span>
            <span className="stg:font-mono stg:text-xs stg:text-muted-foreground">
              {name}
            </span>
          </>
        )}
      </div>
      <div className="stg:shrink-0">{children}</div>
    </div>
  );
}

function OnOff({
  label,
  on,
  onChange,
  disabled,
}: {
  readonly label: string;
  readonly on: boolean;
  readonly onChange: (on: boolean) => void;
  readonly disabled: boolean;
}) {
  return (
    <ChoiceGroup
      aria-label={label}
      size="xs"
      value={on ? "on" : "off"}
      onChange={(value) => onChange(value === "on")}
      options={[
        { value: "on", label: "On" },
        { value: "off", label: "Off" },
      ]}
      disabled={disabled}
    />
  );
}

/** Asks one server for its actions once, and tells the editor what it answered. */
function ServerAsk({
  source,
  org,
  onAnswer,
}: {
  readonly source: ServerSource;
  readonly org: string;
  readonly onAnswer: (segment: string, answer: ServerAnswer) => void;
}) {
  return source.ask.kind === "agent" ? (
    <AgentServerAsk
      segment={source.segment}
      agentId={source.ask.agentId}
      server={source.name}
      org={org}
      onAnswer={onAnswer}
    />
  ) : (
    <PluginServerAsk
      segment={source.segment}
      pluginId={source.ask.pluginId}
      server={source.name}
      org={org}
      onAnswer={onAnswer}
    />
  );
}

interface AskProps {
  readonly segment: string;
  readonly server: string;
  readonly org: string;
  readonly onAnswer: (segment: string, answer: ServerAnswer) => void;
}

function AgentServerAsk({
  agentId,
  ...props
}: AskProps & { readonly agentId: string }) {
  return (
    <Reported
      {...props}
      check={useAgentServerTools(agentId, props.server, props.org)}
    />
  );
}

function PluginServerAsk({
  pluginId,
  ...props
}: AskProps & { readonly pluginId: string }) {
  return (
    <Reported
      {...props}
      check={usePluginTools(pluginId, props.server, props.org)}
    />
  );
}

/** Starts the check once, and reports each change of its answer. */
function Reported({
  segment,
  onAnswer,
  check,
}: AskProps & {
  readonly check: {
    readonly tools: readonly PluginTool[] | null;
    readonly error: Error | null;
    readonly isChecking: boolean;
    readonly check: () => Promise<void>;
  };
}) {
  const { tools, error, isChecking, check: run } = check;
  useEffect(() => {
    void run();
    // Asked once, when the editor opens: `run` is the check of this mount.
  }, [run]);
  useEffect(() => {
    onAnswer(segment, {
      tools,
      error,
      checking: isChecking,
      retry: () => void run(),
    });
  }, [segment, tools, error, isChecking, run, onAnswer]);
  return null;
}
