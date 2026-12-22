"use client";

// The agent page's Hooks part: each rule written in the agent, in plain
// words (before or after which tool, matching what, and what it does), the
// command it runs shown whole because it runs as code, and under it the
// hook's own event and tool as Claude Code names them, so the entry that
// binds is never hidden behind the words. A plugin's hooks come with the
// plugin: they are counted and named by plugin, and each plugin's page
// shows them. Every hook here is a command: a ready-made answer the rule
// form wrote reads as what it does ("stops it", "asks a person first", with
// its reason), and any other command is shown whole. An agent with none is
// the overview's to say. Pinned by `__tests__/AgentDetailView.hooks.test.tsx`.

import type { ReactNode } from "react";
import { ShieldCheck } from "lucide-react";
import type { HookSource } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import { CodeBlock } from "../internal/CodeBlock.js";
import { UNSTYLED_LIST } from "../internal/element-resets.js";
import { cn } from "@stigmer/design-tokens";
import { Section } from "../resource-detail/Section.js";
import { hookRuleInWords, plural } from "./overview/anatomy-words.js";
import { DECISION_WORDS, readyAnswerOf } from "./editors/hook-model.js";

/** The hooks one plugin brings: its name and how many commands it runs. */
export interface PluginHooks {
  readonly plugin: string;
  readonly count: number;
}

/** Props for {@link AgentHooksSection}. */
export interface AgentHooksSectionProps {
  /** `AgentSpec.hooks`, in the agent's order. */
  readonly hooks: readonly HookSource[];
  /** The hooks its plugins bring, in the agent's plugin order; a plugin with none is left out. */
  readonly pluginHooks?: readonly PluginHooks[];
  /** The part's pencil: opens the editor. */
  readonly onEdit?: () => void;
  /** The editor, drawn in the rules' place while it is open. */
  readonly editor?: ReactNode;
}

/** One rule: one command of one hook group, as the page reads it. */
interface Rule {
  readonly event: string;
  readonly matcher: string;
  readonly condition: string;
  readonly command: string;
}

/** Every command the agent's own hooks run, one rule each, in order. */
export function agentHookRules(hooks: readonly HookSource[]): readonly Rule[] {
  return hooks.flatMap((source) =>
    source.source.case === "inline"
      ? source.source.value.groups.flatMap((group) =>
          group.handlers.map((handler) => ({
            event: group.event,
            matcher: group.matcher,
            condition: handler.condition,
            command: [handler.command, ...handler.args].join(" "),
          })),
        )
      : [],
  );
}

/** Lists the rules written in an agent and names the hooks its plugins bring. */
export function AgentHooksSection({ hooks, pluginHooks = [], onEdit, editor }: AgentHooksSectionProps) {
  const rules = agentHookRules(hooks);
  const fromPlugins = pluginHooks.reduce((n, plugin) => n + plugin.count, 0);
  return (
    <Section title="Hooks" count={rules.length + fromPlugins} onEdit={editor === undefined ? onEdit : undefined}>
      {editor}
      {editor === undefined && rules.length > 0 && (
        <ul className={cn(UNSTYLED_LIST, "stg:flex stg:flex-col stg:gap-2")} aria-label="Hooks written in this agent">
          {rules.map((rule, index) => {
            const tool = rule.condition !== "" ? rule.condition : rule.matcher;
            const ready = rule.event === "PreToolUse" ? readyAnswerOf(rule.command) : null;
            return (
              <li key={`${rule.event}:${index}`} className="stg:flex stg:items-start stg:gap-2">
                <ShieldCheck aria-hidden className="stg:mt-0.5 stg:size-4 stg:shrink-0 stg:text-muted-foreground" />
                <div className="stg:flex stg:min-w-0 stg:flex-1 stg:flex-col stg:gap-1">
                  <span className="stg:text-sm stg:font-medium stg:text-foreground">{`${hookRuleInWords(rule)}: ${ready ? DECISION_WORDS[ready.decision] : "runs your command"}`}</span>
                  {ready ? (
                    ready.why !== "" && <span className="stg:text-xs stg:text-muted-foreground">{`"${ready.why}"`}</span>
                  ) : (
                    <CodeBlock box wrap>
                      {rule.command}
                    </CodeBlock>
                  )}
                  <span className="stg:font-mono stg:text-xs stg:text-muted-foreground">{tool !== "" && tool !== "*" ? `${rule.event} · ${tool}` : rule.event}</span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {editor === undefined && fromPlugins > 0 && (
        <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">
          {`${plural(fromPlugins, rules.length > 0 ? "more hook" : "hook")} come${fromPlugins === 1 ? "s" : ""} with its plugins: ${pluginHooks.map((plugin) => plugin.plugin).join(", ")}.`}
        </p>
      )}
    </Section>
  );
}
