"use client";

/**
 * The agent's Hooks editor: the list of its own rules behind the part's
 * pencil, each with Edit (the same form, filled) and Remove, a plugin's hook
 * pointing to its plugin; and the Add rule form (`hook-model.ts` writes it).
 *
 * The form asks before or after which tool (one, several or any: it writes
 * the matcher; an MCP server's every action, or one of them as it lists
 * them), matching what, and then what: Stop it, Ask a person first and Let
 * it run without asking write a one-line command that prints the answer,
 * with Tell the agent why as its reason; Run my own command saves the box,
 * run in bash, with Give up after as its timeout. Every rule needs the
 * agent's computer, so on an agent with none the form says so, offers to
 * give it one, and waits. A command written here is kept on the agent, and
 * a failing command lets the tool go on (Claude Code's rule): the form says
 * both. Removing a rule, like each save here, makes a new version.
 *
 * Pinned by `__tests__/HooksEditor.test.tsx`.
 */

import { useEffect, useId, useState } from "react";
import { ChevronDown, Plus, Trash2 } from "lucide-react";
import type { HookSource } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import type { PluginTool } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/io_pb";
import { cn } from "@stigmer/design-tokens";
import { Button } from "../../button/Button.js";
import {
  Checkbox,
  ChoiceGroup,
  Field,
  Select,
  TextArea,
  TextInput,
} from "../../internal/form/index.js";
import { UNSTYLED_LIST } from "../../internal/element-resets.js";
import { usePluginTools } from "../../plugin/usePluginTools.js";
import { useAgentServerTools } from "../useAgentServerTools.js";
import { hookRuleInWords } from "../overview/anatomy-words.js";
import { ComputerNeeded } from "./ComputerNeeded.js";
import { EditorFoot, type SaveTrouble } from "./EditorFoot.js";
import {
  canMatch,
  DECISION_WORDS,
  HOOK_TOOL_KINDS,
  ruleProblem,
  storedRules,
  type HookToolChoice,
  type HookToolKind,
  type RuleDraft,
  type StoredRule,
} from "./hook-model.js";

/** An MCP server a rule can watch, and where its actions are asked. */
export interface HookServer {
  readonly segment: string;
  readonly name: string;
  readonly ask:
    | { readonly kind: "agent"; readonly agentId: string }
    | { readonly kind: "plugin"; readonly pluginId: string };
}

/** What every part of the editor is given. */
interface Shared {
  readonly org: string;
  readonly servers: readonly HookServer[];
  readonly computer: boolean;
  readonly onGiveComputer: () => void;
  readonly busy: boolean;
  readonly trouble?: SaveTrouble | null;
}

// ---------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------

/** Props for {@link HooksList}. */
export interface HooksListProps {
  readonly hooks: readonly HookSource[];
  /** The plugins that bring hooks, by name. */
  readonly pluginHooks: readonly {
    readonly plugin: string;
    readonly slug: string;
    readonly org: string;
  }[];
  readonly onEdit: (rule: StoredRule) => void;
  readonly onRemove: (rule: StoredRule) => void;
  readonly onAdd: () => void;
  readonly onDone: () => void;
  readonly onPluginClick?: (ref: { org: string; slug: string }) => void;
  readonly busy: boolean;
  readonly trouble?: SaveTrouble | null;
}

/** A rule's line in the list: "Before it runs a command: asks a person first". */
export function ruleLine(rule: StoredRule): string {
  const first = rule.stored.handlers[0];
  const words = hookRuleInWords({
    event: rule.stored.event,
    matcher: rule.stored.matcher,
    condition: "",
  });
  const then =
    rule.draft !== null &&
    rule.draft.when === "before" &&
    rule.draft.then !== "command"
      ? DECISION_WORDS[rule.draft.then]
      : "runs your command";
  return first === undefined ? words : `${words}: ${then}`;
}

/** The rules behind the pencil, each with Edit and Remove. */
export function HooksList({
  hooks,
  pluginHooks,
  onEdit,
  onRemove,
  onAdd,
  onDone,
  onPluginClick,
  busy,
  trouble,
}: HooksListProps) {
  const rules = storedRules(hooks);
  return (
    <div className="stg:flex stg:flex-col stg:gap-3">
      {rules.length === 0 && pluginHooks.length === 0 ? (
        <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">
          No rules yet.
        </p>
      ) : (
        <ul
          className={cn(
            UNSTYLED_LIST,
            "stg:flex stg:flex-col stg:divide-y stg:divide-border stg:rounded-lg stg:border stg:border-border",
          )}
          aria-label="Rules"
        >
          {rules.map((rule) => {
            const match = rule.draft?.match ?? "";
            return (
              <li
                key={`${rule.source}:${rule.group}`}
                className="stg:flex stg:items-center stg:gap-3 stg:px-3 stg:py-2"
              >
                <div className="stg:flex stg:min-w-0 stg:flex-1 stg:flex-col stg:gap-0.5">
                  <span className="stg:text-sm stg:font-medium stg:text-foreground">
                    {ruleLine(rule)}
                  </span>
                  <span className="stg:text-xs stg:text-muted-foreground">
                    {match !== "" ? (
                      <>
                        Only <span className="stg:font-mono">{match}</span>
                      </>
                    ) : (
                      "Every use"
                    )}
                  </span>
                </div>
                <div className="stg:flex stg:shrink-0 stg:gap-2">
                  {rule.draft !== null && (
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={() => onEdit(rule)}
                      disabled={busy}
                      aria-label={`Edit ${ruleLine(rule)}`}
                    >
                      Edit
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="xs"
                    icon={<Trash2 className="stg:size-3.5" />}
                    onClick={() => onRemove(rule)}
                    disabled={busy}
                    aria-label={`Remove ${ruleLine(rule)}`}
                  >
                    Remove
                  </Button>
                </div>
              </li>
            );
          })}
          {pluginHooks.map((plugin) => (
            <li
              key={plugin.plugin}
              className="stg:flex stg:items-center stg:gap-3 stg:px-3 stg:py-2"
            >
              <div className="stg:flex stg:min-w-0 stg:flex-1 stg:flex-col stg:gap-0.5">
                <span className="stg:text-sm stg:font-medium stg:text-foreground">{`A hook from ${plugin.plugin}`}</span>
                <span className="stg:text-xs stg:text-muted-foreground">
                  It comes with the plugin, and goes when the plugin is removed.
                </span>
              </div>
              {onPluginClick !== undefined && (
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() =>
                    onPluginClick({ org: plugin.org, slug: plugin.slug })
                  }
                >
                  Open plugin
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">
        Each change saves a new version of the agent. The one before stays under
        Versions.
      </p>
      {trouble && <ListTrouble trouble={trouble} />}
      <div className="stg:flex stg:items-center stg:gap-2">
        <Button
          variant="outline"
          size="xs"
          icon={<Plus className="stg:size-3.5" />}
          onClick={onAdd}
          disabled={busy}
        >
          Add a rule
        </Button>
        <span className="stg:flex-1" />
        {busy && (
          <span className="stg:text-xs stg:text-muted-foreground">Saving…</span>
        )}
        <Button size="sm" onClick={onDone}>
          Done
        </Button>
      </div>
    </div>
  );
}

function ListTrouble({ trouble }: { readonly trouble: SaveTrouble }) {
  const words =
    trouble.kind === "stale"
      ? "Not saved: this agent changed since you opened it. It has been read again; remove it again if it is still there."
      : trouble.kind === "conflict"
        ? "Not saved: this agent kept changing while your edit was saved. Try it again."
        : trouble.message;
  return (
    <p role="alert" className="stg:m-0 stg:text-xs stg:text-destructive">
      {words}
    </p>
  );
}

// ---------------------------------------------------------------------------
// The form
// ---------------------------------------------------------------------------

/** Props for {@link HookRuleForm}. */
export interface HookRuleFormProps extends Shared {
  readonly initial: RuleDraft;
  /** "Add rule" for a new one, "Save rule" for one being changed. */
  readonly submitLabel: string;
  readonly onSubmit: (draft: RuleDraft) => void;
  readonly onCancel: () => void;
}

const THEN_OPTIONS = [
  { value: "deny" as const, label: "Stop it" },
  { value: "ask" as const, label: "Ask a person first" },
  { value: "allow" as const, label: "Let it run without asking" },
  { value: "command" as const, label: "Run my own command" },
];

/** The Add rule form. */
export function HookRuleForm({
  initial,
  submitLabel,
  onSubmit,
  onCancel,
  org,
  servers,
  computer,
  onGiveComputer,
  busy,
  trouble,
}: HookRuleFormProps) {
  const [draft, setDraft] = useState<RuleDraft>(initial);
  const [tried, setTried] = useState(false);
  const set = (patch: Partial<RuleDraft>) =>
    setDraft((d) => ({ ...d, ...patch }));
  const own = draft.when === "after" || draft.then === "command";
  const problem = ruleProblem(draft);
  const several = draft.tools !== null && draft.tools.length > 1;
  const ids = { when: useId(), then: useId() };

  return (
    <div className="stg:flex stg:flex-col stg:gap-4">
      {!computer && (
        <ComputerNeeded what="A rule" onGive={onGiveComputer} busy={busy} />
      )}
      <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">
        A rule runs by itself each time the agent uses a tool you name: to
        change files, run a command, use the web, or call an MCP server.
      </p>
      <div className="stg:flex stg:flex-col stg:gap-1.5">
        <span
          id={ids.when}
          className="stg:text-xs stg:font-medium stg:text-foreground"
        >
          When
        </span>
        <ChoiceGroup
          aria-labelledby={ids.when}
          size="xs"
          value={draft.when}
          onChange={(when) => set({ when })}
          options={[
            { value: "before", label: "Before it uses a tool" },
            { value: "after", label: "After it uses a tool" },
          ]}
          className="stg:self-start"
        />
      </div>
      <div className="stg:flex stg:flex-col stg:gap-3 stg:sm:flex-row stg:sm:items-start">
        <ToolMenu
          draft={draft}
          onChange={(tools) =>
            set({ tools, match: tools.length === 1 ? draft.match : "" })
          }
          servers={servers}
          org={org}
        />
        {canMatch(draft.tools) && (
          <Field
            label="Only when it matches"
            hint="Leave empty for every use."
            className="stg:flex-1"
          >
            <TextInput
              value={draft.match}
              onChange={(event) => set({ match: event.target.value })}
              placeholder="Every use"
              className="stg:font-mono"
            />
          </Field>
        )}
      </div>
      {several && (
        <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">
          Only when it matches works with one tool, so it is hidden while
          several are picked.
        </p>
      )}
      {draft.when === "before" && (
        <div className="stg:flex stg:flex-col stg:gap-1.5">
          <span
            id={ids.then}
            className="stg:text-xs stg:font-medium stg:text-foreground"
          >
            Then
          </span>
          <ChoiceGroup
            aria-labelledby={ids.then}
            size="xs"
            value={draft.then}
            onChange={(then) => set({ then })}
            options={THEN_OPTIONS}
            className="stg:self-start"
          />
          {!own && (
            <span className="stg:text-xs stg:text-muted-foreground">
              Running a command, and an MCP action its server marks as risky,
              ask a person by default. Let it run without asking skips that, for
              this match only.
            </span>
          )}
        </div>
      )}
      {own ? (
        <>
          <Field
            label={
              draft.when === "before" ? "Your command" : "Then run your command"
            }
            error={
              tried && draft.command.trim() === ""
                ? "Write the command it runs."
                : undefined
            }
          >
            <TextArea
              value={draft.command}
              onChange={(event) => set({ command: event.target.value })}
              rows={5}
              className="stg:font-mono"
              spellCheck={false}
            />
          </Field>
          <CommandHelp when={draft.when} />
          <Field
            label="Give up after"
            hint={`Seconds. Left empty, it gives up after 600.`}
            error={
              tried && problem !== null && draft.command.trim() !== ""
                ? problem
                : undefined
            }
          >
            <TextInput
              value={draft.timeout}
              onChange={(event) => set({ timeout: event.target.value })}
              inputMode="numeric"
              placeholder="600"
              className="stg:sm:max-w-32"
            />
          </Field>
        </>
      ) : (
        <Field label="Tell the agent why" hint="It reads this as the reason.">
          <TextInput
            value={draft.why}
            onChange={(event) => set({ why: event.target.value })}
          />
        </Field>
      )}
      <EditorFoot
        submitLabel={submitLabel}
        onSubmit={() => {
          setTried(true);
          if (problem === null) onSubmit(draft);
        }}
        onCancel={onCancel}
        busy={busy}
        trouble={trouble}
        submitDisabled={!computer}
        note={
          own
            ? "A command written here is kept on the agent, which it can't edit; a script in its workspace it can."
            : undefined
        }
      />
    </div>
  );
}

/** How a command of one's own answers, before a tool or after it. */
function CommandHelp({ when }: { readonly when: "before" | "after" }) {
  const code = "stg:font-mono";
  return (
    <div className="stg:flex stg:flex-col stg:gap-1 stg:rounded-lg stg:bg-muted-subtle stg:px-3 stg:py-2 stg:text-xs stg:text-muted-foreground">
      <p className="stg:m-0 stg:font-medium stg:text-foreground">
        How your command answers
      </p>
      <ul className="stg:m-0 stg:flex stg:list-disc stg:flex-col stg:gap-0.5 stg:pl-4">
        {when === "before" ? (
          <>
            <li>
              <span className={code}>exit 2</span> stops the tool, and the agent
              reads what you printed to <span className={code}>&gt;&amp;2</span>{" "}
              as the reason.
            </li>
            <li>
              Anything else lets it go on as it would have, even if your command
              fails.
            </li>
          </>
        ) : (
          <>
            <li>
              <span className={code}>exit 2</span> tells the agent what you
              printed to <span className={code}>&gt;&amp;2</span>, so it can fix
              it. The tool has already run, so it can&apos;t be stopped.
            </li>
            <li>
              Anything else says nothing to the agent. Use that to format a file
              or keep a log.
            </li>
          </>
        )}
        <li>
          It runs in bash on the agent&apos;s computer, and can use this
          agent&apos;s own variables.
        </li>
      </ul>
    </div>
  );
}

/** Which tool: one, several, or any, as a menu of checkboxes. */
function ToolMenu({
  draft,
  onChange,
  servers,
  org,
}: {
  readonly draft: RuleDraft;
  readonly onChange: (tools: HookToolChoice[]) => void;
  readonly servers: readonly HookServer[];
  readonly org: string;
}) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const tools = draft.tools;
  const picked = tools ?? [];
  const has = (kind: HookToolKind) =>
    picked.some((choice) => choice.kind === kind);
  const serverChoice = (segment: string) =>
    picked.find(
      (choice): choice is Extract<HookToolChoice, { kind: "server" }> =>
        choice.kind === "server" && choice.segment === segment,
    );
  const toggle = (choice: HookToolChoice, on: boolean) => {
    const rest = picked.filter((c) =>
      choice.kind === "server"
        ? !(c.kind === "server" && c.segment === choice.segment)
        : c.kind !== choice.kind,
    );
    onChange(on ? [...rest, choice] : rest);
  };
  const summary =
    tools === null
      ? `As written: ${draft.rawMatcher}`
      : picked.length === 0
        ? "Any tool"
        : picked
            .map((choice) =>
              choice.kind === "server"
                ? (servers.find((s) => s.segment === choice.segment)?.name ??
                  choice.segment)
                : HOOK_TOOL_KINDS[choice.kind].words,
            )
            .join(", ");
  return (
    <div className="stg:flex stg:min-w-0 stg:flex-1 stg:flex-col stg:gap-1.5">
      <span className="stg:text-xs stg:font-medium stg:text-foreground">
        Which tool
      </span>
      <Button
        variant="outline"
        size="sm"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-controls={menuId}
        className="stg:justify-between"
      >
        <span className="stg:truncate">{summary}</span>
        <ChevronDown aria-hidden className="stg:size-4 stg:shrink-0" />
      </Button>
      {open && (
        <div
          id={menuId}
          className="stg:flex stg:flex-col stg:gap-2 stg:rounded-lg stg:border stg:border-border stg:p-3"
          role="group"
          aria-label="Which tool"
        >
          <label className="stg:flex stg:items-center stg:gap-2 stg:text-sm">
            <Checkbox
              checked={tools !== null && picked.length === 0}
              onChange={() => onChange([])}
            />
            Any tool{" "}
            <span className="stg:text-xs stg:text-muted-foreground">
              every step it takes
            </span>
          </label>
          {(Object.keys(HOOK_TOOL_KINDS) as HookToolKind[]).map((kind) => (
            <label
              key={kind}
              className="stg:flex stg:items-center stg:gap-2 stg:text-sm"
            >
              <Checkbox
                checked={has(kind)}
                onChange={(event) => toggle({ kind }, event.target.checked)}
              />
              {HOOK_TOOL_KINDS[kind].words}
            </label>
          ))}
          {servers.map((server) => {
            const choice = serverChoice(server.segment);
            return (
              <div
                key={server.segment}
                className="stg:flex stg:flex-col stg:gap-1"
              >
                <label className="stg:flex stg:items-center stg:gap-2 stg:text-sm">
                  <Checkbox
                    checked={choice !== undefined}
                    onChange={(event) =>
                      toggle(
                        {
                          kind: "server",
                          segment: server.segment,
                          action: null,
                        },
                        event.target.checked,
                      )
                    }
                  />
                  {`Calls ${server.name}`}
                </label>
                {choice !== undefined && (
                  <ServerActionPick
                    server={server}
                    org={org}
                    action={choice.action}
                    onChange={(action) =>
                      toggle(
                        { kind: "server", segment: server.segment, action },
                        true,
                      )
                    }
                  />
                )}
              </div>
            );
          })}
          <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">
            Pick one, several, or any tool. Stigmer&apos;s own chat and memory
            tools don&apos;t run hooks.
          </p>
        </div>
      )}
    </div>
  );
}

/** Every action of a server, or one, as it lists them (asked when the server is picked). */
function ServerActionPick(props: {
  readonly server: HookServer;
  readonly org: string;
  readonly action: string | null;
  readonly onChange: (action: string | null) => void;
}) {
  return props.server.ask.kind === "agent" ? (
    <AgentActions {...props} agentId={props.server.ask.agentId} />
  ) : (
    <PluginActions {...props} pluginId={props.server.ask.pluginId} />
  );
}

type ActionsProps = Parameters<typeof ServerActionPick>[0];

function AgentActions({
  agentId,
  ...props
}: ActionsProps & { readonly agentId: string }) {
  return (
    <ActionSelect
      {...props}
      check={useAgentServerTools(agentId, props.server.name, props.org)}
    />
  );
}

function PluginActions({
  pluginId,
  ...props
}: ActionsProps & { readonly pluginId: string }) {
  return (
    <ActionSelect
      {...props}
      check={usePluginTools(pluginId, props.server.name, props.org)}
    />
  );
}

function ActionSelect({
  server,
  action,
  onChange,
  check,
}: ActionsProps & {
  readonly check: {
    readonly tools: readonly PluginTool[] | null;
    readonly error: Error | null;
    readonly check: () => Promise<void>;
  };
}) {
  const { tools, error, check: run } = check;
  useEffect(() => {
    void run();
    // Asked once, when the server is picked: `run` is the check of this mount.
  }, [run]);
  const names =
    tools?.map((tool) => tool.name) ?? (action !== null ? [action] : []);
  return (
    <div className="stg:pl-6">
      <Select
        aria-label={`Which action of ${server.name}`}
        value={action ?? ""}
        onChange={(event) =>
          onChange(event.target.value === "" ? null : event.target.value)
        }
        size="xs"
      >
        <option value="">Every action</option>
        {names.map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </Select>
      {error !== null && (
        <p className="stg:m-0 stg:mt-1 stg:text-xs stg:text-muted-foreground">
          It didn&apos;t list its actions, so every action is watched.
        </p>
      )}
    </div>
  );
}
