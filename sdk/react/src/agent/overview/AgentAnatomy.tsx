"use client";

// An agent's Overview, drawn as its anatomy: six groups, always in the same
// order (what it's told, what it knows, what it can use, where it works,
// what it needs from you, what watches it work), each a card of parts. A
// part the agent has shows what it has; one it lacks says, to whoever may
// edit the agent, what it is for and how to add it, and to a reader, in a
// sentence, that it isn't used, folded into one line per group. What a
// plugin brings (its skills, MCP servers, hooks and the variables it asks
// for) is shown in the part it belongs to, named by its plugin, from one
// read per plugin (`useAgentParts`). A part deleted since it was listed,
// or out of the viewer's sight, says what that does to a conversation
// (`part-rows.tsx`).
//
// Each part's pencil, or an empty part's Add, opens today's editor in the
// part's place until the editors are redrawn; tools and hooks have none
// yet. For the owner of an agent the journey made, a strip above the
// groups carries the journey's acts (`MakeItYoursStrip`), and the
// Instructions and Skills parts carry its hints.
//
// The words are `anatomy-words.ts`'s. Pinned by
// `__tests__/part-rows.test.tsx` and the agent page's tests.

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Plus, Puzzle, TriangleAlert, Zap } from "lucide-react";
import { cn } from "@stigmer/design-tokens";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { EnvVarDeclaration } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/declaration_pb";
import type { Plugin } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/api_pb";
import type { ApiResourceReference } from "@stigmer/apis/ai/stigmer/commons/apiresource/io_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { isDeletedReference, type AgentInput } from "@stigmer/client";
import { Button } from "../../button/Button.js";
import type { RenderLink } from "../../button/LinkButton.js";
import type { SaveRefusal } from "@stigmer/react-core/internal";
import { cardClasses } from "../../internal/surface/Card.js";
import { BoundedContent } from "../../internal/BoundedContent.js";
import { useCanCreatePlugin } from "../../plugin/useCanCreatePlugin.js";
import { UNSTYLED_LIST } from "../../internal/element-resets.js";
import { useOrganization } from "../../organization/useOrganization.js";
import { useQualifiedSlug } from "../../organization/useOrgRefs.js";
import { PluginIcon } from "../../plugin/PluginIcon.js";
import { Section, SectionSlots } from "../../resource-detail/Section.js";
import { useSectionHeadingLevel } from "../../resource-detail/headingLevel.js";
import {
  OFFERED_SKILL,
  useOfferedSkill,
  type SaveAgentField,
} from "../../journey/useOfferedSkill.js";
import { serverSentence } from "../../internal/server-words.js";
import { AgentComputerSection } from "../AgentComputerSection.js";
import { AgentEnvironmentSection } from "../AgentEnvironmentSection.js";
import {
  AgentHooksSection,
  agentHookRules,
  type PluginHooks,
} from "../AgentHooksSection.js";
import { AgentMcpServersSection } from "../AgentMcpServersSection.js";
import {
  AgentRunDefaultsSection,
  type AgentRunDefaultsSave,
} from "../AgentRunDefaultsSection.js";
import { AgentSubagentsSection } from "../AgentSubagentsSection.js";
import { agentHasComputer } from "../computer.js";
import type { SaveTrouble } from "../editors/EditorFoot.js";
import {
  PluginsEditor,
  SkillsEditor,
  SubagentsEditor,
} from "../editors/PartEditors.js";
import { serverSources, ToolsEditor } from "../editors/ToolsEditor.js";
import { InstructionsEditor } from "../editors/InstructionsEditor.js";
import {
  envWith,
  NEW_VARIABLE,
  VariableActs,
  variableDraftOf,
  VariableForm,
  VariableListTrouble,
  type VariableDraft,
} from "../editors/VariablesEditor.js";
import { HookRuleForm, HooksList } from "../editors/HooksEditor.js";
import {
  groupOf,
  locateRule,
  NEW_RULE,
  storedRules,
  withRule,
  type RuleDraft,
} from "../editors/hook-model.js";
import type { HookGroup } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/hooks_pb";
import { Computer } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import { agentHarnessOf } from "../run-defaults.js";
import {
  ANATOMY_GROUPS,
  emptyPartWords,
  foldLine,
  PART_LABELS,
  plural,
  toolInPlainWords,
  type AnatomyGroup,
  type EmptiablePart,
} from "./anatomy-words.js";
import { PartStandingRow, readOf, standingOf } from "./part-rows.js";
import {
  countedReferences,
  isFromOtherOrg,
  referenceLabel,
  withoutReference,
} from "./references.js";
import type { AgentParts } from "./useAgentParts.js";

/** The scroll target of a group's card: the index's links and the page's reveals land there. */
export function groupScrollTarget(group: AnatomyGroup["id"]): string {
  return `agent-group-${group}`;
}

/** The Plugins part's scroll target, which the Evals tab's link opens. */
export const PLUGINS_SCROLL_TARGET = "agent-plugins";

/** What the owner of a journey agent has changed on this visit: the last change wins. */
export type JourneyChange = "instructions" | "skill" | null;

/** Props for {@link AgentAnatomy}. */
export interface AgentAnatomyProps {
  readonly agent: Agent;
  /** The agent's plugins, skills and subagents as `useAgentParts` read them. */
  readonly parts: AgentParts;
  /** Whether the viewer may edit the agent (the server's yes). */
  readonly editable: boolean;
  readonly isSaving: boolean;
  readonly saveField: SaveAgentField;
  readonly saveRunDefaults: (save: AgentRunDefaultsSave) => Promise<boolean>;
  /** Saves several fields as one edit; a failure is attributed to `field`. */
  readonly saveFields: (
    field: keyof AgentInput,
    patch: Partial<AgentInput>,
  ) => Promise<boolean>;
  /** The page's last failed save, attributed to its field: shown under that part only. */
  readonly saveError: {
    readonly field: string;
    /** Stale (changed since the page read it), a conflict, or another refusal. */
    readonly kind: SaveRefusal;
    readonly message: string;
  } | null;
  readonly clearSaveError: () => void;
  readonly onSkillClick?: (ref: { org: string; slug: string }) => void;
  readonly onPluginClick?: (ref: { org: string; slug: string }) => void;
  readonly onAgentClick?: (ref: { org: string; slug: string }) => void;
  /** Where the host's Marketplace is, for the Plugins editor; no Marketplace without it. */
  readonly marketplaceHref?: string;
  /** Draws the editors' links (the Marketplace); a plain `<a>` when omitted. */
  readonly renderLink?: RenderLink;
  /** The journey's strip, drawn above the groups for the owner of an agent the journey made. */
  readonly strip?: ReactNode;
  /**
   * How many versions the agent has, and whether the current one is the
   * newest, for the instructions editor's "Save as version 9"; absent
   * when the count isn't known.
   */
  readonly versions?: { readonly count: number; readonly currentIsNewest: boolean };
  /** For the owner of a journey agent: the change made on this visit, and its setter. */
  readonly journey?: {
    readonly change: JourneyChange;
    readonly onChange: (change: Exclude<JourneyChange, null>) => void;
    readonly versionCount?: number;
  };
  /**
   * Opens the instructions editor as the Overview draws, once: Quality's
   * Change its instructions lands here. `onInstructionsOpened` is called
   * when it has, so the host lets the request go.
   */
  readonly openInstructions?: boolean;
  readonly onInstructionsOpened?: () => void;
}

/** One plugin's read status, or undefined while it is read or when it can't be. */
function pluginOf(
  parts: AgentParts,
  ref: ApiResourceReference,
): Plugin | undefined {
  const read = readOf(parts.plugins, ref);
  return read?.state === "read" ? read.resource : undefined;
}

/** The plugins read so far, each with its name as the agent's rows say it. */
function readPlugins(
  agent: Agent,
  parts: AgentParts,
): readonly { readonly name: string; readonly plugin: Plugin }[] {
  return (agent.spec?.plugins ?? []).flatMap((ref) => {
    const plugin = pluginOf(parts, ref);
    return plugin ? [{ name: plugin.metadata?.slug || ref.slug, plugin }] : [];
  });
}

/** Commands one plugin's hooks run. */
function hookCount(plugin: Plugin): number {
  return (
    plugin.status?.hooks?.groups.reduce(
      (n, group) => n + group.handlers.length,
      0,
    ) ?? 0
  );
}

/** Every variable the agent asks for, secrets first: its own, then each plugin's not already its own, named by plugin. */
export function agentVariables(
  agent: Agent,
  parts: AgentParts,
): readonly {
  readonly key: string;
  readonly declaration: EnvVarDeclaration;
  readonly from?: string;
}[] {
  const own = Object.entries(agent.spec?.env ?? {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, declaration]) => ({ key, declaration }));
  const seen = new Set(own.map((v) => v.key));
  const fromPlugins = readPlugins(agent, parts).flatMap(({ name, plugin }) =>
    Object.entries(plugin.status?.env ?? {})
      .sort(([a], [b]) => a.localeCompare(b))
      .filter(([key]) => {
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .map(([key, declaration]) => ({ key, declaration, from: name })),
  );
  // Secrets first, then settings, as the index counts them; each group keeps
  // the agent's own before its plugins'.
  const all = [...own, ...fromPlugins];
  return [
    ...all.filter((v) => v.declaration.isSecret),
    ...all.filter((v) => !v.declaration.isSecret),
  ];
}

/** The hooks each read plugin brings, in the agent's plugin order. */
export function pluginHooksOf(
  agent: Agent,
  parts: AgentParts,
): readonly PluginHooks[] {
  return readPlugins(agent, parts)
    .map(({ name, plugin }) => ({ plugin: name, count: hookCount(plugin) }))
    .filter((p) => p.count > 0);
}

/** How many skills the agent reads: its own references and every read plugin's. */
export function skillCount(agent: Agent, parts: AgentParts): number {
  return (
    countedReferences(agent.spec?.skillRefs ?? []) +
    readPlugins(agent, parts).reduce(
      (n, { plugin }) => n + (plugin.status?.skills.length ?? 0),
      0,
    )
  );
}

/** Shows an agent's anatomy: the strip, then its six groups. */
export function AgentAnatomy(props: AgentAnatomyProps) {
  const { agent, parts, editable, strip } = props;
  const spec = agent.spec;
  const computer = agentHasComputer(spec);
  const agentOrg = agent.metadata?.org ?? "";
  // An environment counts as set when the organization's default applies, so
  // the empty words never say "the standard sandbox" when it doesn't.
  const ownEnvironment =
    !!spec?.environmentRef &&
    (spec.environmentRef.slug !== "" || spec.environmentRef.id !== "");
  const { organization } = useOrganization(
    !ownEnvironment && agentOrg !== "" ? agentOrg : null,
  );
  const orgEnvironment = organization?.spec?.preferences?.defaultEnvironmentRef;
  const hasEnvironment =
    ownEnvironment ||
    (!!orgEnvironment &&
      (orgEnvironment.slug !== "" || orgEnvironment.id !== ""));
  const variables = agentVariables(agent, parts);
  const pluginHooks = pluginHooksOf(agent, parts);

  // Which parts have nothing to show.
  const empty: Readonly<Record<EmptiablePart, boolean>> = {
    skills: skillCount(agent, parts) === 0,
    plugins: (spec?.plugins.length ?? 0) === 0,
    servers:
      (spec?.mcpServers.length ?? 0) === 0 &&
      pluginServersOf(agent, parts).length === 0,
    subagents: (spec?.subagents.length ?? 0) === 0,
    tools:
      (spec?.tools.length ?? 0) === 0 &&
      (spec?.disallowedTools.length ?? 0) === 0,
    environment: !hasEnvironment,
    run: agentHarnessOf(spec) === undefined && spec?.runConfig === undefined,
    vars: variables.length === 0,
    hooks:
      agentHookRules(spec?.hooks ?? []).length === 0 &&
      pluginHooks.length === 0,
  };

  // An empty part an editor chose to add to: its editor is open in its place.
  const [adding, setAdding] = useState<EmptiablePart | null>(null);
  const done = useCallback(() => setAdding(null), []);

  return (
    <div className="stg:flex stg:flex-col stg:gap-4">
      {strip}
      {ANATOMY_GROUPS.map((group) => {
        const folded = editable
          ? []
          : group.parts.filter(
              (part): part is EmptiablePart =>
                part !== "instructions" && part !== "computer" && empty[part],
            );
        return (
          <GroupCard
            key={group.id}
            group={group}
            fold={folded.length > 0 ? foldLine(folded, { computer }) : null}
          >
            {group.parts.map((part) => {
              if (
                part !== "instructions" &&
                part !== "computer" &&
                empty[part] &&
                !editable
              )
                return null;
              return (
                <Part
                  key={part}
                  part={part}
                  {...props}
                  variables={variables}
                  pluginHooks={pluginHooks}
                  isEmpty={
                    part !== "instructions" &&
                    part !== "computer" &&
                    empty[part] &&
                    adding !== part
                  }
                  startOpen={adding === part}
                  onAdd={() => {
                    props.clearSaveError();
                    setAdding(
                      part === "instructions" || part === "computer"
                        ? null
                        : part,
                    );
                  }}
                  onClose={done}
                  onOpen={(target) => {
                    props.clearSaveError();
                    setAdding(target);
                  }}
                />
              );
            })}
          </GroupCard>
        );
      })}
    </div>
  );
}

function GroupCard({
  group,
  fold,
  children,
}: {
  readonly group: AnatomyGroup;
  readonly fold: string | null;
  readonly children: ReactNode;
}) {
  const level = useSectionHeadingLevel();
  const Heading = level === 2 ? "h2" : "h3";
  const headingId = `${groupScrollTarget(group.id)}-title`;
  return (
    <section
      className={cardClasses({ flush: true })}
      data-scroll-target={groupScrollTarget(group.id)}
      aria-labelledby={headingId}
    >
      <div className="stg:flex stg:flex-wrap stg:items-baseline stg:gap-x-3 stg:gap-y-1 stg:border-b stg:border-border stg:px-4 stg:py-3">
        <Heading
          id={headingId}
          className="stg:m-0 stg:text-sm stg:font-semibold stg:text-foreground"
        >
          {group.name}
        </Heading>
        <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">
          {group.purpose}
        </p>
      </div>
      <SectionSlots>
        <div>
          {children}
          {fold !== null && (
            <p className="stg:m-0 stg:border-t stg:border-border stg:px-4 stg:py-3 stg:text-sm stg:text-muted-foreground stg:first:border-t-0">
              {fold}
            </p>
          )}
        </div>
      </SectionSlots>
    </section>
  );
}

/** The labels each part's row is titled by. */

/** Parts whose editor exists today: their empty state offers Add. */
const ADDABLE: ReadonlySet<EmptiablePart> = new Set([
  "skills",
  "plugins",
  "servers",
  "subagents",
  "tools",
  "environment",
  "run",
  "vars",
  "hooks",
]);

interface PartProps extends AgentAnatomyProps {
  readonly part: AnatomyGroup["parts"][number];
  readonly variables: ReturnType<typeof agentVariables>;
  readonly pluginHooks: readonly PluginHooks[];
  /** The part has nothing, and no Add has opened its editor. */
  readonly isEmpty: boolean;
  /** An Add opened its editor. */
  readonly startOpen: boolean;
  readonly onAdd: () => void;
  readonly onClose: () => void;
  /** Opens another part's editor (Tools' Add a rule opens Hooks'). */
  readonly onOpen: (part: EmptiablePart) => void;
}

/**
 * An editor's empty part: what it is for, and its Add when there is an
 * editor for it. A server is added only by an organization's admins (the
 * server asks `can_create_plugin` of a new server), so another editor
 * reads that instead of an Add that could only be refused.
 */
function EmptyPart({
  part,
  agent,
  onAdd,
}: {
  readonly part: EmptiablePart;
  readonly agent: Agent;
  readonly onAdd: () => void;
}) {
  const computer = agentHasComputer(agent.spec);
  const words = emptyPartWords(part, { computer });
  const admin = useCanCreatePlugin(
    part === "servers" ? (agent.metadata?.org ?? null) : null,
  );
  const serversRefused =
    part === "servers" && !admin.isLoading && !admin.allowed;
  const canAdd = ADDABLE.has(part) && (part !== "servers" || admin.allowed);
  return (
    <Section
      title={PART_LABELS[part]}
      scrollTarget={part === "plugins" ? PLUGINS_SCROLL_TARGET : undefined}
    >
      <div className="stg:flex stg:flex-col stg:items-start stg:gap-2">
        <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">
          {words.owner}
        </p>
        {serversRefused && (
          <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">
            Only an organization&apos;s admins add or change an agent&apos;s MCP
            servers.
          </p>
        )}
        {canAdd && (
          <Button
            variant="outline"
            size="xs"
            icon={<Plus className="stg:size-3.5" />}
            onClick={onAdd}
          >
            {words.add}
          </Button>
        )}
      </div>
    </Section>
  );
}

/** The MCP servers the agent's plugins bring, each with the plugin it comes from. */
function pluginServersOf(
  agent: Agent,
  parts: AgentParts,
): { readonly server: string; readonly plugin: string }[] {
  return readPlugins(agent, parts).flatMap(({ name, plugin }) =>
    (plugin.status?.mcpServers ?? []).map((server) => ({
      server: server.name,
      plugin: name,
    })),
  );
}

function Part(props: PartProps) {
  const { part, agent, editable, isEmpty, journey } = props;
  if (isEmpty && part !== "instructions" && part !== "computer") {
    if (part === "skills" && journey && editable)
      return <JourneySkillsEmpty {...props} />;
    return <EmptyPart part={part} agent={agent} onAdd={props.onAdd} />;
  }
  switch (part) {
    case "instructions":
      return <InstructionsPart {...props} />;
    case "skills":
      return <SkillsPart {...props} />;
    case "plugins":
      return <PluginsPart {...props} />;
    case "tools":
      return <ToolsPart {...props} />;
    case "vars":
      return <VariablesPart {...props} />;
    case "hooks":
      return <HooksPart {...props} />;
    case "servers":
      return (
        <AgentMcpServersSection
          servers={agent.spec?.mcpServers ?? []}
          org={agent.metadata?.org ?? ""}
          agentId={agent.metadata?.id}
          serverSignIns={agent.status?.serverSignIns}
          editable={editable}
          isSaving={props.isSaving}
          error={errorFor(props, "mcpServers")}
          onSave={(servers) => props.saveField("mcpServers", servers)}
          onEditStart={props.clearSaveError}
          pluginServers={pluginServersOf(agent, props.parts)}
          startOpen={props.startOpen}
          onClose={props.onClose}
        />
      );
    case "subagents":
      return (
        <AgentSubagentsSection
          refs={agent.spec?.subagents ?? []}
          reads={props.parts.subagents}
          agentVisibility={agent.metadata?.visibility}
          agentOrg={agent.metadata?.org ?? ""}
          self={{
            org: agent.metadata?.org ?? "",
            slug: agent.metadata?.slug ?? "",
          }}
          editable={editable}
          isSaving={props.isSaving}
          error={errorFor(props, "subagents")}
          onSave={(refs) => props.saveField("subagents", refs)}
          onEditStart={props.clearSaveError}
          onAgentClick={props.onAgentClick}
          startOpen={props.startOpen}
          onClose={props.onClose}
        />
      );
    case "computer":
      return (
        <AgentComputerSection
          spec={agent.spec}
          warnings={agent.status?.warnings}
          editable={editable}
          error={errorFor(props, "computer")}
          onSave={(computer) => props.saveField("computer", computer)}
          onEditStart={props.clearSaveError}
        />
      );
    case "environment":
      return (
        <AgentEnvironmentSection
          spec={agent.spec}
          agentOrg={agent.metadata?.org ?? ""}
          editable={editable}
          isSaving={props.isSaving}
          error={errorFor(props, "environmentRef")}
          trouble={
            troubleFor(props, "environmentRef") ?? troubleFor(props, "computer")
          }
          agentName={agent.metadata?.name ?? ""}
          onGiveComputer={() =>
            void props.saveField("computer", Computer.REQUIRED)
          }
          onSave={(environmentRef) =>
            props.saveField("environmentRef", environmentRef)
          }
          onEditStart={props.clearSaveError}
          startOpen={props.startOpen}
          onClose={props.onClose}
        />
      );
    case "run":
      return (
        <AgentRunDefaultsSection
          spec={agent.spec}
          editable={editable}
          isSaving={props.isSaving}
          error={errorFor(props, "runConfig")}
          trouble={troubleFor(props, "runConfig")}
          onSave={props.saveRunDefaults}
          onEditStart={props.clearSaveError}
          startOpen={props.startOpen}
          onClose={props.onClose}
        />
      );
  }
}

/** The page's last failed save, when it was this field's. */
function errorFor(
  props: AgentAnatomyProps,
  field: keyof AgentInput,
): string | undefined {
  return props.saveError?.field === field ? props.saveError.message : undefined;
}

/** The page's last failed save, with its kind, when it was this field's. */
function troubleFor(
  props: AgentAnatomyProps,
  field: keyof AgentInput,
): SaveTrouble | null {
  const error = props.saveError;
  return error?.field === field
    ? { kind: error.kind, message: error.message }
    : null;
}

// ---------------------------------------------------------------------------
// What it's told
// ---------------------------------------------------------------------------

/** Instructions as they read: a line starting "## " is a heading, an empty line a gap. */
export function InstructionsText({ text }: { readonly text: string }) {
  return (
    <>
      {text.split("\n").map((line, index) =>
        line.startsWith("## ") ? (
          <p
            key={index}
            className="stg:m-0 stg:mt-2 stg:text-base stg:font-semibold stg:text-foreground stg:first:mt-0"
          >
            {line.slice(3)}
          </p>
        ) : line === "" ? (
          <div key={index} className="stg:h-2" aria-hidden />
        ) : (
          <p key={index} className="stg:m-0 stg:text-sm stg:text-foreground">
            {line}
          </p>
        ),
      )}
    </>
  );
}

/**
 * The instructions as the Overview shows them, in a box bounded at the
 * kit's height for long text, fading into the card with Show more under it
 * (`BoundedContent`, the kit's one bound for long text).
 *
 * @internal Exported for the kit's layout test; not part of the public API.
 */
export function InstructionsRead({ text }: { readonly text: string }) {
  return (
    <BoundedContent maxHeightClass="stg:max-h-48" surface="card">
      <div className="stg:flex stg:flex-col stg:gap-0.5 stg:whitespace-pre-wrap stg:break-words stg:rounded-md stg:bg-muted-subtle stg:px-3 stg:py-2.5">
        <InstructionsText text={text} />
      </div>
    </BoundedContent>
  );
}

function InstructionsPart(props: PartProps) {
  const { agent, editable, journey } = props;
  const text = agent.spec?.instructions ?? "";
  const [editing, setEditing] = useState(() => props.openInstructions === true && editable);
  const { openInstructions, onInstructionsOpened } = props;
  useEffect(() => {
    if (openInstructions === true) onInstructionsOpened?.();
  }, [openInstructions, onInstructionsOpened]);
  // How many versions there were when the last save began: the saved
  // version is named by number only once the count has grown past it, so
  // the hint never names the version before it while the count re-reads.
  const [countBefore, setCountBefore] = useState<number | undefined>(undefined);
  // The note the last save on this visit carried, said beside "Saved as".
  const [savedNote, setSavedNote] = useState("");

  const save = useCallback(
    async (value: string, note: string) => {
      const before = journey?.versionCount;
      const ok = await props.saveFields("instructions", {
        instructions: value || undefined,
        ...(note !== "" && { versionMessage: note }),
      });
      if (ok) {
        setCountBefore(before);
        setSavedNote(note);
        journey?.onChange("instructions");
      }
      return ok;
    },
    [props, journey],
  );

  const updatedBy = agent.status?.audit?.specAudit?.updatedBy;
  const savedBy = updatedBy?.displayName || updatedBy?.email || "";
  const count = journey?.versionCount;
  const versionWords =
    count !== undefined && countBefore !== undefined && count > countBefore
      ? `Saved as version ${count}.`
      : "Saved as a new version.";
  return (
    <Section
      title="Instructions"
      onEdit={
        editable && !editing
          ? () => {
              props.clearSaveError();
              setEditing(true);
            }
          : undefined
      }
    >
      {journey && editable && journey.change === null && (
        <p className="stg:m-0 stg:border-l-2 stg:border-foreground stg:pl-2.5 stg:text-sm">
          <span className="stg:font-medium stg:text-foreground">
            Change what it does.
          </span>{" "}
          <span className="stg:text-muted-foreground">
            A threshold, the shape of what it hands back, or what it should
            never do. Every save is kept under Versions.
          </span>
        </p>
      )}
      {journey && editable && journey.change === "instructions" && (
        <p
          className="stg:m-0 stg:border-l-2 stg:border-foreground stg:pl-2.5 stg:text-sm"
          role="status"
        >
          <span className="stg:font-medium stg:text-foreground">
            {versionWords}
          </span>{" "}
          <span className="stg:text-muted-foreground">
            {savedNote !== ""
              ? savedNote
              : "Every save is kept under Versions."}
          </span>
        </p>
      )}
      <InstructionsEditor
        open={editing}
        agentName={agent.metadata?.name ?? ""}
        stored={text}
        savedBy={savedBy}
        {...(props.versions !== undefined ? { versions: props.versions } : {})}
        busy={props.isSaving}
        trouble={troubleFor(props, "instructions")}
        onSave={save}
        onClose={() => setEditing(false)}
      />
      {text === "" ? (
        <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">
          No instructions yet.
        </p>
      ) : (
        <InstructionsRead text={text} />
      )}
    </Section>
  );
}

// ---------------------------------------------------------------------------
// What it knows
// ---------------------------------------------------------------------------

function Pill({
  children,
  onClick,
  label,
}: {
  readonly children: ReactNode;
  readonly onClick?: () => void;
  readonly label?: string;
}) {
  const look =
    "stg:inline-flex stg:max-w-full stg:flex-wrap stg:items-center stg:gap-1.5 stg:rounded-md stg:border stg:border-border stg:px-2 stg:py-px stg:text-sm stg:text-foreground";
  return onClick ? (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={cn(
        look,
        "stg:hover:bg-accent-hover stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring",
      )}
    >
      {children}
    </button>
  ) : (
    <span className={look}>{children}</span>
  );
}

function Pills({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <div
      className="stg:flex stg:flex-col stg:gap-1.5"
      role="group"
      aria-label={label}
    >
      <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">{label}</p>
      <div className="stg:flex stg:flex-wrap stg:gap-1.5">{children}</div>
    </div>
  );
}

function SkillsPart(props: PartProps) {
  const { agent, parts, editable, onSkillClick } = props;
  const qualifiedSlug = useQualifiedSlug();
  const agentOrg = agent.metadata?.org ?? "";
  const refs = agent.spec?.skillRefs ?? [];
  const computer = agentHasComputer(agent.spec);
  const warned = new Set(
    (agent.status?.warnings ?? [])
      .map((warning) => warning.skill)
      .filter((skill) => skill !== ""),
  );
  const [editing, setEditing] = useState(props.startOpen);
  const standings = refs.map((ref) => ({
    ref,
    standing: standingOf(
      readOf(parts.skills, ref),
      agent.metadata?.visibility,
      editable,
    ),
  }));
  const own = standings.filter(({ standing }) => standing.kind === "fine");
  const gone = standings.filter(({ standing }) => standing.kind !== "fine");
  const editingChange = (next: boolean) => {
    if (next) props.clearSaveError();
    else props.onClose();
    setEditing(next);
  };

  return (
    <Section
      title="Skills"
      count={skillCount(agent, parts)}
      onEdit={editable && !editing ? () => editingChange(true) : undefined}
    >
      {editing ? (
        <SkillsEditor
          org={agentOrg}
          agentName={agent.metadata?.name ?? ""}
          refs={refs}
          save={(next) => props.saveField("skillRefs", next)}
          busy={props.isSaving}
          trouble={troubleFor(props, "skillRefs")}
          onDone={() => editingChange(false)}
          pluginsBringSkills={readPlugins(agent, parts).some(
            ({ plugin }) => (plugin.status?.skills.length ?? 0) > 0,
          )}
        />
      ) : (
        <>
          {own.length > 0 && (
            <Pills label="Its own">
              {own.map(({ ref }) => {
                const name = referenceLabel(
                  ApiResourceKind.skill,
                  ref,
                  agentOrg,
                  qualifiedSlug,
                );
                return (
                  <Pill
                    key={`${ref.org}/${ref.slug}`}
                    onClick={
                      onSkillClick
                        ? () =>
                            onSkillClick({
                              org: ref.org || agentOrg,
                              slug: ref.slug,
                            })
                        : undefined
                    }
                  >
                    <Zap
                      aria-hidden
                      className="stg:size-3.5 stg:text-muted-foreground"
                    />
                    {name}
                    {warned.has(ref.slug) && !computer && (
                      <span
                        className="stg:size-2 stg:rounded-full stg:bg-status-degraded"
                        role="img"
                        aria-label="has a warning"
                      />
                    )}
                  </Pill>
                );
              })}
            </Pills>
          )}
          {!computer &&
            [...warned].map((skill) => (
              <div
                key={skill}
                className="stg:flex stg:items-start stg:gap-2 stg:rounded-xl stg:border stg:border-border stg:bg-card stg:px-4 stg:py-3"
                role="note"
              >
                <TriangleAlert
                  aria-hidden
                  className="stg:mt-0.5 stg:size-4 stg:shrink-0 stg:text-status-degraded"
                />
                <p className="stg:m-0 stg:text-sm">
                  <span className="stg:font-medium stg:text-foreground">{`${skill}: its scripts won't run,`}</span>{" "}
                  <span className="stg:text-muted-foreground">
                    because this agent has no computer. It can still read the
                    skill. Give it a computer under Where it works, if it needs
                    them.
                  </span>
                </p>
              </div>
            ))}
          {gone.length > 0 && (
            <ul
              className={cn(
                UNSTYLED_LIST,
                "stg:flex stg:flex-col stg:gap-2 stg:border-t stg:border-dashed stg:border-border stg:pt-2",
              )}
              aria-label="Skills not there for everyone"
            >
              {gone.map(({ ref, standing }) => (
                <PartStandingRow
                  key={`${ref.org}/${ref.slug}/${ref.id}`}
                  kind="skill"
                  standing={standing}
                  icon={<Zap />}
                  name={referenceLabel(
                    ApiResourceKind.skill,
                    ref,
                    agentOrg,
                    qualifiedSlug,
                  )}
                  fromOtherOrg={isFromOtherOrg(ref, agentOrg)}
                  onRemove={
                    editable
                      ? () =>
                          void props.saveField(
                            "skillRefs",
                            withoutReference(refs, refs.indexOf(ref)),
                          )
                      : undefined
                  }
                />
              ))}
            </ul>
          )}
          {readPlugins(agent, parts)
            .filter(({ plugin }) => (plugin.status?.skills.length ?? 0) > 0)
            .map(({ name, plugin }) => (
              <Pills key={name} label={`From ${name}`}>
                {plugin.status?.skills.map((skill) => (
                  <Pill key={skill.name}>
                    <Zap
                      aria-hidden
                      className="stg:size-3.5 stg:text-muted-foreground"
                    />
                    {skill.name}
                  </Pill>
                ))}
              </Pills>
            ))}
          {errorFor(props, "skillRefs") && (
            <p
              className="stg:m-0 stg:text-xs stg:text-destructive"
              role="alert"
            >
              {errorFor(props, "skillRefs")}
            </p>
          )}
        </>
      )}
    </Section>
  );
}

/** The Skills part of a journey agent with none, for its owner: the ready-made skill offered first. */
function JourneySkillsEmpty(props: PartProps) {
  const { agent, journey } = props;
  const onAdded = useCallback(() => journey?.onChange("skill"), [journey]);
  const offered = useOfferedSkill(
    agent,
    props.saveField,
    props.saveError,
    onAdded,
  );
  const words = emptyPartWords("skills", {
    computer: agentHasComputer(agent.spec),
  });
  /* v8 ignore next -- @preserve: examples/scripts/generate.test.mjs holds the id spreadsheet-export in the shipped catalogue */
  const name = OFFERED_SKILL?.name ?? "Spreadsheet export";
  return (
    <Section title="Skills">
      <div className="stg:flex stg:flex-col stg:items-start stg:gap-2">
        <p className="stg:m-0 stg:border-l-2 stg:border-foreground stg:pl-2.5 stg:text-sm">
          <span className="stg:font-medium stg:text-foreground">
            Give it a skill.
          </span>{" "}
          <span className="stg:text-muted-foreground">
            <span className="stg:font-medium stg:text-foreground">{name}</span>{" "}
            also hands back the table as a .csv file your users can open in any
            spreadsheet.
          </span>
        </p>
        {offered.refused ? (
          <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">
            An admin of this organization adds skills.
          </p>
        ) : (
          <Button
            variant="outline"
            size="xs"
            icon={<Plus className="stg:size-3.5" />}
            onClick={() => void offered.add()}
            disabled={!offered.ready || offered.adding || props.isSaving}
          >
            {offered.adding ? "Adding…" : "Add it"}
          </Button>
        )}
        <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">
          {words.owner}
        </p>
        {offered.readError !== null && (
          <p role="alert" className="stg:m-0 stg:text-xs stg:text-destructive">
            Stigmer couldn&apos;t check whether {name} is in this organization.{" "}
            {serverSentence(offered.readError)} Reload the page to try again.
          </p>
        )}
        {offered.failure !== null && (
          <p role="alert" className="stg:m-0 stg:text-xs stg:text-destructive">
            {offered.failure}
          </p>
        )}
      </div>
    </Section>
  );
}

// ---------------------------------------------------------------------------
// What it can use
// ---------------------------------------------------------------------------

/** What a plugin brings, as its row's line: "Brings 4 skills · 1 MCP server · 1 hook · needs 1 secret". */
export function pluginBrings(plugin: Plugin): string | null {
  const status = plugin.status;
  const parts = [
    status && status.skills.length > 0
      ? plural(status.skills.length, "skill")
      : "",
    status && status.mcpServers.length > 0
      ? plural(status.mcpServers.length, "MCP server")
      : "",
    hookCount(plugin) > 0 ? plural(hookCount(plugin), "hook") : "",
    status && status.agents.length > 0
      ? plural(status.agents.length, "agent")
      : "",
  ].filter((part) => part !== "");
  const secrets = Object.values(status?.env ?? {}).filter(
    (declaration) => declaration.isSecret,
  ).length;
  if (parts.length === 0 && secrets === 0) return null;
  return `Brings ${parts.join(" · ")}${secrets > 0 ? `${parts.length > 0 ? " · " : ""}needs ${plural(secrets, "secret")}` : ""}`.replace(
    /^Brings needs/,
    "Needs",
  );
}

function PluginsPart(props: PartProps) {
  const { agent, parts, editable, onPluginClick } = props;
  const qualifiedSlug = useQualifiedSlug();
  const agentOrg = agent.metadata?.org ?? "";
  const refs = agent.spec?.plugins ?? [];
  const [editing, setEditing] = useState(props.startOpen);
  const standings = refs.map((ref) => ({
    ref,
    standing: standingOf(
      readOf(parts.plugins, ref),
      agent.metadata?.visibility,
      editable,
    ),
  }));
  const fine = standings.filter(({ standing }) => standing.kind === "fine");
  const gone = standings.filter(({ standing }) => standing.kind !== "fine");
  const editingChange = (next: boolean) => {
    if (next) props.clearSaveError();
    else props.onClose();
    setEditing(next);
  };

  return (
    <Section
      title="Plugins"
      count={countedReferences(refs)}
      scrollTarget={PLUGINS_SCROLL_TARGET}
      onEdit={editable && !editing ? () => editingChange(true) : undefined}
    >
      {editing ? (
        <PluginsEditor
          org={agentOrg}
          agentName={agent.metadata?.name ?? ""}
          refs={refs}
          save={(next) => props.saveField("plugins", next)}
          busy={props.isSaving}
          trouble={troubleFor(props, "plugins")}
          onDone={() => editingChange(false)}
          marketplaceHref={props.marketplaceHref}
          renderLink={props.renderLink}
        />
      ) : (
        <>
          {fine.length > 0 && (
            <ul
              className={cn(UNSTYLED_LIST, "stg:flex stg:flex-col stg:gap-2")}
              aria-label="Plugins"
            >
              {fine.map(({ ref }) => {
                const name = referenceLabel(
                  ApiResourceKind.plugin,
                  ref,
                  agentOrg,
                  qualifiedSlug,
                );
                const plugin = pluginOf(parts, ref);
                const brings = plugin ? pluginBrings(plugin) : null;
                return (
                  <li
                    key={`${ref.org}/${ref.slug}`}
                    className="stg:flex stg:items-start stg:gap-2"
                  >
                    <Puzzle
                      aria-hidden
                      className="stg:mt-0.5 stg:size-4 stg:shrink-0 stg:text-muted-foreground"
                    />
                    <div className="stg:flex stg:min-w-0 stg:flex-col stg:gap-0.5">
                      {onPluginClick ? (
                        <button
                          type="button"
                          onClick={() =>
                            onPluginClick({
                              org: ref.org || agentOrg,
                              slug: ref.slug,
                            })
                          }
                          className="stg:self-start stg:p-0 stg:text-left stg:text-sm stg:font-medium stg:text-foreground stg:hover:underline stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring"
                        >
                          {name}
                        </button>
                      ) : (
                        <span className="stg:text-sm stg:font-medium stg:text-foreground">
                          {name}
                        </span>
                      )}
                      {brings !== null && (
                        <span className="stg:text-xs stg:text-muted-foreground">
                          {brings}
                        </span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {gone.length > 0 && (
            <ul
              className={cn(
                UNSTYLED_LIST,
                "stg:flex stg:flex-col stg:gap-2 stg:border-t stg:border-dashed stg:border-border stg:pt-2",
              )}
              aria-label="Plugins not there for everyone"
            >
              {gone.map(({ ref, standing }) => (
                <PartStandingRow
                  key={`${ref.org}/${ref.slug}/${ref.id}`}
                  kind="plugin"
                  standing={standing}
                  icon={<Puzzle />}
                  name={referenceLabel(
                    ApiResourceKind.plugin,
                    ref,
                    agentOrg,
                    qualifiedSlug,
                  )}
                  fromOtherOrg={
                    isFromOtherOrg(ref, agentOrg) ||
                    (isDeletedReference(ref) &&
                      ref.org !== "" &&
                      ref.org !== agentOrg)
                  }
                  onRemove={
                    editable
                      ? () =>
                          void props.saveField(
                            "plugins",
                            withoutReference(refs, refs.indexOf(ref)),
                          )
                      : undefined
                  }
                />
              ))}
            </ul>
          )}
          {errorFor(props, "plugins") && (
            <p
              className="stg:m-0 stg:text-xs stg:text-destructive"
              role="alert"
            >
              {errorFor(props, "plugins")}
            </p>
          )}
        </>
      )}
    </Section>
  );
}

function ToolPill({ entry }: { readonly entry: string }) {
  const words = toolInPlainWords(entry);
  return (
    <Pill>
      {words}
      {words !== entry && (
        <code className="stg:font-mono stg:text-xs stg:text-muted-foreground">
          {entry}
        </code>
      )}
    </Pill>
  );
}

function ToolsPart(props: PartProps) {
  const { agent, editable } = props;
  const only = agent.spec?.tools ?? [];
  const never = agent.spec?.disallowedTools ?? [];
  const [editing, setEditing] = useState(props.startOpen);
  const editingChange = (next: boolean) => {
    if (next) props.clearSaveError();
    else props.onClose();
    setEditing(next);
  };
  return (
    <Section
      title="Tools"
      onEdit={editable && !editing ? () => editingChange(true) : undefined}
    >
      {editing ? (
        <ToolsEditor
          agent={agent}
          parts={props.parts}
          busy={props.isSaving}
          trouble={troubleFor(props, "tools")}
          onSave={async ({ tools, disallowedTools }) => {
            const ok = await props.saveFields("tools", {
              tools: [...tools],
              disallowedTools: [...disallowedTools],
            });
            if (ok) editingChange(false);
            return ok;
          }}
          onCancel={() => editingChange(false)}
          onAddRule={() => {
            editingChange(false);
            props.onOpen("hooks");
          }}
        />
      ) : (
        <>
          {only.length > 0 ? (
            <Pills label="Only these">
              {only.map((entry) => (
                <ToolPill key={entry} entry={entry} />
              ))}
            </Pills>
          ) : (
            <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">
              Every other tool it has is allowed.
            </p>
          )}
          {never.length > 0 && (
            <Pills label="Never these">
              {never.map((entry) => (
                <ToolPill key={entry} entry={entry} />
              ))}
            </Pills>
          )}
          {only.length > 0 && (
            <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">
              A new tool stays off until someone turns it on.
            </p>
          )}
        </>
      )}
    </Section>
  );
}

/** What the Hooks editor shows: the list behind the pencil, or the rule form. */
type HooksOpen =
  | { readonly kind: "list" }
  | {
      readonly kind: "form";
      /** The rule opened, where it was and what it held; `null` for a new one. */
      readonly at: {
        readonly source: number;
        readonly group: number;
        readonly stored: HookGroup;
      } | null;
      readonly initial: RuleDraft;
    };

function HooksPart(props: PartProps) {
  const { agent, editable, parts } = props;
  const hooks = agent.spec?.hooks ?? [];
  const org = agent.metadata?.org ?? "";
  const computer = agentHasComputer(agent.spec);
  const newRule: HooksOpen = { kind: "form", at: null, initial: NEW_RULE };
  const [open, setOpen] = useState<HooksOpen | null>(
    props.startOpen ? newRule : null,
  );
  // Tools' Add a rule opens the form on a part that already has rules.
  useEffect(() => {
    if (props.startOpen) setOpen({ kind: "form", at: null, initial: NEW_RULE });
  }, [props.startOpen]);
  const hasRules =
    storedRules(hooks).length > 0 || props.pluginHooks.length > 0;
  // The rule the form opened no longer holds what it did: someone else
  // changed or removed it, so it is not saved anywhere.
  const [lost, setLost] = useState(false);
  const close = () => {
    setLost(false);
    setOpen(null);
    props.onClose();
  };
  const back = () => {
    setLost(false);
    if (hasRules) setOpen({ kind: "list" });
    else close();
  };
  const save = (next: ReturnType<typeof withRule>) =>
    props.saveField("hooks", next.length > 0 ? next : undefined);
  const servers = serverSources(agent, parts);
  const fromPlugins = readPlugins(agent, parts)
    .filter(({ plugin }) => hookCount(plugin) > 0)
    .map(({ name, plugin }) => ({
      plugin: name,
      slug: plugin.metadata?.slug ?? name,
      org: plugin.metadata?.org ?? org,
    }));
  const trouble = troubleFor(props, "hooks") ?? troubleFor(props, "computer");

  const editor =
    open === null ? undefined : open.kind === "list" ? (
      <HooksList
        hooks={hooks}
        pluginHooks={fromPlugins}
        onEdit={(rule) =>
          rule.draft &&
          setOpen({
            kind: "form",
            at: {
              source: rule.source,
              group: rule.group,
              stored: rule.stored,
            },
            initial: rule.draft,
          })
        }
        onRemove={(rule) =>
          void save(
            withRule(hooks, { source: rule.source, group: rule.group }, null),
          )
        }
        onAdd={() => setOpen(newRule)}
        onDone={close}
        onPluginClick={props.onPluginClick}
        busy={props.isSaving}
        trouble={trouble}
      />
    ) : (
      <HookRuleForm
        key={open.at === null ? "new" : `${open.at.source}:${open.at.group}`}
        initial={open.initial}
        submitLabel={open.at === null ? "Add rule" : "Save rule"}
        onSubmit={async (draft) => {
          // Saved where the rule is now: a save that met someone else's
          // has read the hooks again, and the rules may have moved.
          const at =
            open.at === null
              ? null
              : locateRule(hooks, open.at.stored, open.at);
          if (open.at !== null && at === null) {
            setLost(true);
            return;
          }
          setLost(false);
          if (await save(withRule(hooks, at, groupOf(draft))))
            setOpen({ kind: "list" });
        }}
        onCancel={back}
        org={org}
        servers={servers}
        computer={computer}
        onGiveComputer={() =>
          void props.saveField("computer", Computer.REQUIRED)
        }
        busy={props.isSaving}
        trouble={lost ? { kind: "stale", message: "" } : trouble}
      />
    );

  return (
    <AgentHooksSection
      hooks={hooks}
      pluginHooks={props.pluginHooks}
      onEdit={
        editable
          ? () => {
              props.clearSaveError();
              setOpen({ kind: "list" });
            }
          : undefined
      }
      editor={editor}
    />
  );
}

// ---------------------------------------------------------------------------
// What it needs from you
// ---------------------------------------------------------------------------

function VariablesPart(props: PartProps) {
  const { agent, editable, variables } = props;
  const env = agent.spec?.env ?? {};
  const own = Object.keys(env);
  const adding = { was: null, initial: NEW_VARIABLE };
  const [open, setOpen] = useState<{
    readonly was: string | null;
    readonly initial: VariableDraft;
  } | null>(props.startOpen ? adding : null);
  const close = () => {
    setOpen(null);
    props.onClose();
  };
  // A refusal shows once, beside the act it answers: a Remove's above the
  // form, the form's own save in its foot.
  const [removing, setRemoving] = useState(false);
  const save = (was: string | null, draft: VariableDraft | null) => {
    setRemoving(draft === null);
    return props.saveField("env", envWith(env, was, draft));
  };
  const secrets = variables.some((variable) => variable.declaration.isSecret);
  const trouble = troubleFor(props, "env");

  return (
    <Section
      title="Variables"
      count={variables.length}
      onEdit={
        editable && open === null
          ? () => {
              props.clearSaveError();
              setOpen(adding);
            }
          : undefined
      }
    >
      {variables.length > 0 && (
        <ul
          className={cn(UNSTYLED_LIST, "stg:flex stg:flex-col")}
          aria-label="Variables"
        >
          {variables.map(({ key, declaration, from }) => (
            <li
              key={key}
              className="stg:grid stg:grid-cols-1 stg:gap-x-4 stg:gap-y-1 stg:border-t stg:border-border stg:py-2 stg:first:border-t-0 stg:first:pt-0 stg:@min-[37rem]/detail:grid-cols-[minmax(0,13.75rem)_minmax(0,1fr)]"
            >
              <div className="stg:flex stg:items-start stg:gap-2">
                <VariableIcon secret={declaration.isSecret} />
                <div className="stg:flex stg:min-w-0 stg:flex-col stg:gap-0.5">
                  <code className="stg:break-all stg:font-mono stg:text-sm stg:font-medium stg:text-foreground">
                    {key}
                  </code>
                  <span className="stg:text-xs stg:text-muted-foreground">
                    {declaration.isSecret
                      ? "Secret, from a vault"
                      : `Setting${declaration.value !== "" ? ` · ${declaration.value}` : ""}`}
                    {declaration.optional ? " · optional" : ""}
                    {from !== undefined ? ` · from ${from}` : ""}
                  </span>
                </div>
              </div>
              <div className="stg:flex stg:items-start stg:justify-between stg:gap-3">
                {declaration.description !== "" ? (
                  <span className="stg:text-sm stg:text-muted-foreground">
                    {declaration.description}
                  </span>
                ) : (
                  <span />
                )}
                {open !== null && from === undefined && (
                  <VariableActs
                    name={key}
                    busy={props.isSaving}
                    onEdit={() =>
                      setOpen({
                        was: key,
                        initial: variableDraftOf(key, declaration),
                      })
                    }
                    onRemove={() => void save(key, null)}
                  />
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {open !== null ? (
        <>
          {removing && trouble && <VariableListTrouble trouble={trouble} />}
          <VariableForm
            key={open.was ?? "new"}
            org={agent.metadata?.org ?? ""}
            initial={open.initial}
            editing={open.was}
            taken={own.filter((name) => name !== open.was)}
            others={own.length}
            busy={props.isSaving}
            trouble={removing ? null : trouble}
            onSave={async (draft) => {
              const ok = await save(open.was, draft);
              if (ok) close();
              return ok;
            }}
            onCancel={close}
          />
        </>
      ) : (
        secrets && (
          <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">
            Whether each secret is in your vault is checked when a run starts;
            this page shows what it asks for.
          </p>
        )
      )}
    </Section>
  );
}

function VariableIcon({ secret }: { readonly secret: boolean }) {
  return (
    <svg
      className="stg:mt-0.5 stg:size-4 stg:shrink-0 stg:text-muted-foreground"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-label={secret ? "Secret" : "Setting"}
      role="img"
    >
      {secret ? (
        <path d="M10 2.5a3.5 3.5 0 1 1-2.6 5.85L3 12.75V14.5H1.5v-1.75l4.4-4.4A3.5 3.5 0 0 1 10 2.5ZM10.5 5.5h.01" />
      ) : (
        <path d="M10.5 1.75a3.25 3.25 0 0 0-3.1 4.25L2 11.4V14h2.6l5.4-5.4a3.25 3.25 0 0 0 4.25-3.1l-1.9 1.9-2.25-.6-.6-2.25 1.9-1.9a3.2 3.2 0 0 0-.9-.1Z" />
      )}
    </svg>
  );
}
