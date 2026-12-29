"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { useAgent } from "./useAgent.js";
import { useUpdateAgent } from "./useUpdateAgent.js";
import { buildAgentProto } from "@stigmer/client";
import { maskedEdit, saveErrorMessage, saveRefusalOf, type SaveRefusal } from "@stigmer/react-core/internal";
import { VisibilityBadge } from "../library/VisibilitySelector.js";
import { useManageAccess } from "../access/useManageAccess.js";
import { useCheckPermission } from "../grant/useCheckPermission.js";
import { useChannelList } from "../channel/useChannelList.js";
import { AgentProfileHeader } from "./AgentProfileHeader.js";
import type { Channel } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/api_pb";
import { ResourceDetailShell } from "../resource-detail/ResourceDetailShell.js";
import { useDetailTabs } from "../resource-detail/useDetailTabs.js";
import type { AdditionalTab, DetailAction, ResourceHeaderMeta } from "../resource-detail/types.js";
import type { TabItem } from "../tabs/Tabs.js";
import { DetailRereadNotice, DetailUnread, type DetailNoun } from "../resource-detail/DetailReadStates.js";
import type { RenderLink } from "../button/LinkButton.js";
import { type AgentRunDefaultsSave } from "./AgentRunDefaultsSection.js";
import { InlineEditImage } from "../inline-edit/InlineEditImage.js";
import { LoadingRegion } from "../internal/LoadingRegion.js";
import { AgentQualityTab, QualityRoomsView } from "./AgentQualityTab.js";
import { AgentVersionsTab } from "./AgentVersionsTab.js";
import { useAgentVersionCount } from "./useAgentVersionCount.js";
import { ResourceSlugField } from "../resource-detail/RenameSlugField.js";
import { useExportResource } from "../library/useExportResource.js";
import { EditResourceYamlDialog } from "../manifest/EditResourceYamlDialog.js";
import type { RenamedResource } from "../resource-detail/useRenameResource.js";
import type { MakeItYoursLinks } from "../journey/MakeItYoursTab.js";
import { isJourneyAgentSlug } from "@stigmer/examples/journey";
import type { InAppLinks } from "../app-handover/InAppTab.js";
import { DialogBody, DialogHeader, DialogShell } from "../internal/DialogShell.js";
import { OVERVIEW_TAB_ID, QUALITY_TAB_ID, WHERE_TAB_ID, qualityRoomOf, resolveAgentTab, whereRoomOf } from "./agent-tabs.js";
import { AgentWhereTab, type WherePlaceOpen } from "./AgentWhereTab.js";
import { useAgentDelete } from "./useAgentDelete.js";
import { useAgentViewer } from "./useAgentViewer.js";
import { useFollowResourceOrganization } from "../organization/useFollowResourceOrganization.js";
import { deleteTargetOf } from "./where/deleteTarget.js";
import { useAgentPlaces } from "./where/useAgentPlaces.js";
import type { QualityPlace } from "./quality/quality-words.js";
import { ANATOMY_GROUPS, type AnatomyGroupId } from "./overview/anatomy-words.js";
import { AgentAnatomy, groupScrollTarget, type JourneyChange } from "./overview/AgentAnatomy.js";
import { AnatomyIndex } from "./overview/AnatomyIndex.js";
import { MAKE_IT_YOURS_SCROLL_TARGET, MakeItYoursStrip } from "./overview/MakeItYoursStrip.js";
import { useAgentParts } from "./overview/useAgentParts.js";

const OVERVIEW_TAB: TabItem = { id: OVERVIEW_TAB_ID, label: "Overview" };
const WHERE_TAB: TabItem = { id: WHERE_TAB_ID, label: "Where it runs" };
const QUALITY_TAB: TabItem = { id: QUALITY_TAB_ID, label: "Quality" };
const VERSIONS_TAB: TabItem = { id: "versions", label: "Versions" };

const AGENT_NOUN: DetailNoun = { one: "agent", many: "agents" };
/** The tabs every agent page has, as the outline draws them while it loads. */
const AGENT_OUTLINE_TABS = [OVERVIEW_TAB, WHERE_TAB, QUALITY_TAB, VERSIONS_TAB].map((tab) => tab.label);
/** Each part's row title, as the Overview draws it. */
const OUTLINE_ROW: Readonly<Record<(typeof ANATOMY_GROUPS)[number]["parts"][number], string>> = {
  instructions: "Instructions",
  skills: "Skills",
  plugins: "Plugins",
  servers: "MCP servers",
  subagents: "Subagents",
  tools: "Tools",
  computer: "Computer",
  environment: "Environment",
  run: "Run defaults",
  vars: "Variables",
  hooks: "Hooks",
};
/** The page's index and the Overview's groups, as the outline draws them while it loads. */
const AGENT_OUTLINE_INDEX = ANATOMY_GROUPS.map((group) => group.short);
const AGENT_OUTLINE_GROUPS = ANATOMY_GROUPS.map((group) => ({
  title: group.name,
  purpose: group.purpose,
  rows: group.parts.map((part) => OUTLINE_ROW[part]),
}));

/** Props for {@link AgentDetailView}. */
export interface AgentDetailViewProps {
  /** Id of the organization that owns the agent (a slug is also accepted). */
  readonly org: string;
  /** Agent slug (URL-friendly identifier unique within the org). */
  readonly slug: string;
  /**
   * Called when a skill reference is clicked.
   * Provides `org` and `slug` of the referenced skill.
   */
  readonly onSkillClick?: (ref: { org: string; slug: string }) => void;
  /**
   * Called on every load of the agent: the first, and each refetch after an
   * edit made in this view. Provides its display name, id and current slug
   * for breadcrumbs, document titles, or an address that follows the
   * agent's slug (after a YAML apply renames it, the refetch by the old
   * slug answers the new one), without requiring the consumer to also call
   * {@link useAgent}.
   *
   * Not called on error or not-found states.
   */
  readonly onResourceLoad?: (meta: { name: string; id: string; slug: string }) => void;
  /**
   * Primary action rendered as a visible button in the header area.
   * Typically "Edit" for agent detail pages.
   */
  readonly primaryAction?: DetailAction;
  /**
   * Secondary actions rendered in the kebab overflow menu.
   * Typically: Copy ID, Copy slug, Duplicate. An act that changes the
   * agent declares the relation it needs (`requires: "can_delete"`) and is
   * offered only on the server's yes for this agent, as is the view's own
   * Edit YAML (`yamlActions`, `requires: "can_edit"`). Delete is the
   * view's own with {@link AgentDetailViewProps.onDeleted}.
   */
  readonly actions?: readonly DetailAction[];
  /**
   * Offer the view's own Delete, with where the host goes after: in the
   * menu (last, on the server's `can_delete` yes) and as Where it runs →
   * Everywhere's "Delete…". Its confirmation names the channels and routines
   * that go with the agent, and holds Delete, saying why under its question,
   * while an agent the viewer can see still lists it as a subagent; a
   * refusal from the server names each
   * agent that does. Called with the deleted agent. Without it, the view
   * offers no Delete, and a host's own in `actions` works as before.
   */
  readonly onDeleted?: (agent: import("@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb").Agent) => void;
  /**
   * When `true`, the kebab menu also offers Edit YAML, Export YAML, Export
   * JSON and Download YAML, each reading the agent this view shows: the
   * editor opens on what is stored, after any edit made on the page, and an
   * apply shows here at once. They sit after the host's `actions` and
   * before its first `"destructive"` one. Edit YAML is offered only while
   * the agent is editable (`editable` and the server's `can_edit`).
   * @default false
   */
  readonly yamlActions?: boolean;
  /**
   * Additional tabs to render alongside the built-in "Overview" tab.
   * When provided (with at least one entry), a tab bar appears.
   * When omitted or empty, no tab bar is shown (single-tab suppression).
   *
   * Each entry provides both the tab metadata and the content to render.
   * The SDK manages the tab switching logic internally.
   *
   * @example
   * ```tsx
   * <AgentDetailView
   *   org="acme"
   *   slug="my-agent"
   *   additionalTabs={[
   *     { id: "dependencies", label: "Dependencies", content: <DependencyGraph /> },
   *   ]}
   * />
   * ```
   */
  readonly additionalTabs?: readonly AdditionalTab[];
  /**
   * Controlled active tab ID. When provided together with `onTabChange`,
   * the component operates in controlled mode — the consumer owns tab state.
   * When omitted, the component manages its own internal tab state.
   */
  readonly activeTab?: string;
  /**
   * An eval run Quality opens on, in its Runs, as in a link from a
   * conversation's case to its run (the console's
   * `?tab=quality&evalRun=<id>`, or the older `?tab=evals&evalRun=<id>`);
   * a later value moves Quality to that run.
   */
  readonly initialEvalRunId?: string;
  /**
   * Controlled tab change handler. When provided together with `activeTab`,
   * the component operates in controlled mode.
   */
  readonly onTabChange?: (tabId: string) => void;
  /**
   * Default active tab ID when in uncontrolled mode.
   * @default "overview"
   */
  readonly defaultTab?: string;
  /**
   * Called when a plugin is selected: one the agent lists in its Plugins
   * section or its dependency graph. The host owns the route to the
   * plugin's page.
   */
  readonly onPluginClick?: (ref: { org: string; slug: string }) => void;
  /**
   * Called when an agent this agent lists as a subagent is selected, in its
   * Subagents section or its dependency graph. The host owns the route to
   * that agent's page; without it the rows are not links.
   */
  readonly onAgentClick?: (ref: { org: string; slug: string }) => void;
  /**
   * When `true`, this host allows editing: fields on the detail view become
   * click-to-edit for a person the server lets edit the agent (`can_edit`,
   * asked by the view; a reader sees a read-only page from the first
   * frame). Each field saves independently via `stigmer.agent.update()`,
   * naming only that field and carrying the etag the agent was loaded at.
   * @default false
   */
  readonly editable?: boolean;
  /**
   * Called after a successful inline field save with the updated agent.
   * Consumers can use this to refresh breadcrumbs, sync URL state, etc.
   */
  readonly onResourceUpdated?: (agent: import("@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb").Agent) => void;
  /**
   * Fired with the renamed agent after a rename from the Overview tab's
   * slug field (shown when `editable` and the caller may delete the
   * agent). A host whose address names the slug moves it to the new one;
   * the old slug keeps leading to the agent for 30 days.
   */
  readonly onRenamed?: (agent: import("@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb").Agent) => void;
  /**
   * Builds the absolute public chat URL for the chat links under
   * Where it runs → Channels. The host application owns URL construction — its
   * configured public origin may differ from the rendering origin (e.g.
   * the desktop app). It receives the channel's id (`metadata.id`), the
   * one identity a link carries. When omitted, chat links fall back to
   * the relative `/chat/<channel id>` path. `null` when this host knows no
   * address a chat link opens at (a desktop app connected to a server whose
   * web console it does not know): no link is shown or copied, and the chat
   * link's dialog sends the person to that server's web console.
   */
  readonly buildChatLinkUrl?: ((channelId: string) => string) | null;
  /**
   * Where the host manages Channel Apps (the console passes
   * `/settings/channel-apps`), for Where it runs → Channels' Slack and WhatsApp
   * connect dialogs. Absent, their "Register a channel app" affordance
   * degrades to plain guidance text.
   */
  readonly channelAppsHref?: string;
  /**
   * The Marketplace's address in the host's routing (e.g. `/marketplace`):
   * the Plugins editor links there for someone who may add plugins to the
   * organization. No link when omitted.
   */
  readonly marketplaceHref?: string;
  /**
   * Maps a session id to the host's session route, for the Sessions dialog
   * under Where it runs → Channels. Absent, its rows render without links.
   */
  readonly sessionHref?: (sessionId: string) => string;
  /**
   * Where the host lists agents (the console passes `/library/agents`), for
   * the not-here page's "Back to agents". Absent, that page offers no way
   * back of its own.
   */
  readonly listHref?: string;
  /** Draws the page's links (Next's `Link`, react-router's); a plain `<a>` when omitted. */
  readonly renderLink?: RenderLink;
  /**
   * The host's hand-off for redirect-style installs (Slack) from
   * Where it runs → Channels, for a host whose webview cannot open the OAuth popup
   * (the desktop app opens the web console in the system browser). Called
   * with the channel being reconnected, or `null` for a new connection.
   * Pass `null` itself when the host can open no popup and knows no web
   * console to hand off to: Slack is then offered as unavailable.
   */
  readonly onConnectExternal?: ((channel: Channel | null) => void) | null;
  /**
   * Called with a run id when the user opens one of an eval's tries, or an
   * answer that needs a look, from the Quality tab; the host
   * owns the route. Tries and flagged conversations are listed without links
   * when omitted.
   */
  readonly onNavigateToRun?: (runId: string) => void;
  /**
   * Offer "Make it yours", with the host's routes for its acts: a strip at
   * the top of the Overview for an agent the journey made (an example's
   * agent, or one described in the person's own words) that the viewer may
   * edit (`editable` and the server's `can_edit`). Its two changes are made
   * in the Overview's own parts (the instructions, and a ready-made skill
   * under Skills), and it links the launcher for a run on the sample or on
   * the person's own file. `activeTab` or `defaultTab` `"make-it-yours"`,
   * the console's `?tab=make-it-yours`, opens the Overview at the strip.
   * Without it, no strip.
   */
  readonly makeItYours?: MakeItYoursLinks;
  /**
   * Draw Where it runs → In your app in full, with the host's settings
   * routes: what puts this agent's chat in the builder's own product (the
   * token route and the chat for their stack, the service account and
   * sign-in setting they need, and the first person their app signs in).
   * The console's links say `?tab=in-app`, which opens that room. Without
   * it, the room says what it is for, with no settings links.
   */
  readonly inApp?: InAppLinks;
  /**
   * The level of the page's title: 1 where the view is the page's main
   * content (the console's and the desktop app's detail pages), 2 (the
   * default) where it sits under a heading of the host's.
   */
  readonly headingLevel?: 1 | 2;
  /** Additional CSS classes for the root container. */
  readonly className?: string;
}

/**
 * Operational detail hub for an Agent blueprint.
 *
 * Fetches the agent via {@link useAgent} internally and renders its
 * full configuration inside a {@link ResourceDetailShell}: a
 * standardized header with action bar, followed by structured content
 * Overview: the agent's anatomy, six groups always drawn in one order
 * (what it's told, knows, can use, where it works, what it needs from you,
 * what watches it), each part saying what it holds or, when empty, what it
 * is for; a reader's empty parts fold into one line per group. An index
 * under the header counts each group and opens it. The MCP servers are
 * edited only by the organization's admins ({@link AgentMcpServersSection}).
 * Where it runs says everywhere the agent runs and which version each
 * place gets: Everywhere, In your app, Channels, Routines and Other agents,
 * as rooms ({@link AgentWhereTab}), read once on load so its badge, its
 * rooms and the Versions tab agree.
 * Quality is the agent's real answers and its evals, as rooms
 * ({@link AgentQualityTab}).
 * The tab ids `make-it-yours` and `dependencies`, from before the
 * Overview held both, open the Overview; `evals`, from before Quality held
 * the agent's evals, opens Quality at its Cases; `in-app` and `channels`,
 * from before Where it runs held them, open its rooms.
 *
 * The action bar transforms this from a read-only view into an
 * operational hub. Actions are provided by the consumer via
 * `primaryAction` and `actions` props; `yamlActions` adds the ones that
 * read the agent itself (Edit YAML and the YAML and JSON exports), so they
 * always see the copy this view holds.
 *
 * Handles loading, error, and not-found states automatically.
 * Zero Console dependencies — safe for platform builder embedding.
 * All visual properties flow through `--stgm-*` design tokens.
 *
 * @example
 * ```tsx
 * // Minimal — self-contained, fetches its own data
 * <AgentDetailView org="acme" slug="variance-reporter" />
 * ```
 *
 * @example
 * ```tsx
 * // Operational hub with actions in a Console page
 * function AgentPage({ onEdit, onOpen }: { onEdit: () => void; onOpen: (href: string) => void }) {
 *   return (
 *     <AgentDetailView
 *       org="acme"
 *       slug="reviewer"
 *       primaryAction={{ id: "edit", label: "Edit", onAction: onEdit }}
 *       onDeleted={() => onOpen("/library/agents")}
 *       onPluginClick={({ org, slug }) => onOpen(`/plugins/${org}/${slug}`)}
 *       onSkillClick={({ org, slug }) => onOpen(`/skills/${org}/${slug}`)}
 *     />
 *   );
 * }
 * ```
 */
export function AgentDetailView({
  org,
  slug,
  onSkillClick,
  onResourceLoad,
  primaryAction,
  actions,
  onDeleted,
  yamlActions = false,
  additionalTabs,
  activeTab,
  initialEvalRunId,
  onTabChange,
  defaultTab,
  editable: editableProp = false,
  onResourceUpdated,
  onRenamed,
  buildChatLinkUrl,
  channelAppsHref,
  marketplaceHref,
  listHref,
  renderLink,
  sessionHref,
  onConnectExternal,
  onPluginClick,
  onAgentClick,
  onNavigateToRun,
  makeItYours,
  inApp,
  className,
  headingLevel,
}: AgentDetailViewProps) {
  const { agent, isLoading, error, refetch } = useAgent(org, slug);
  // A tab id from before the Overview held Make it yours and Dependencies
  // lands on the Overview (agent-tabs.ts); Make it yours's at its strip.
  const linkedTab = activeTab ?? defaultTab;
  const landsAtStrip = linkedTab !== undefined && resolveAgentTab(linkedTab).focus === "make-it-yours";
  const placedActiveTab = activeTab === undefined ? undefined : resolveAgentTab(activeTab).tab;
  const placedDefaultTab = defaultTab === undefined ? undefined : resolveAgentTab(defaultTab).tab;
  // The resource the header's acts and the inline edits are checked on.
  const agentId = agent?.metadata?.id ?? "";
  const resourceRef = useMemo(() => (agentId !== "" ? { kind: "agent", id: agentId } : null), [agentId]);
  // Edits are offered only on the server's yes: a reader sees a read-only
  // page from the first frame, never a pencil while the check is in flight.
  const editCheck = useCheckPermission(editableProp ? resourceRef : null, "can_edit", { fail: "closed" });
  const editable = editableProp && editCheck.allowed;
  const { update, isUpdating } = useUpdateAgent();

  // Last failed inline save, attributed to the field that was edited so
  // only that section shows the message. The backend's message is the
  // UX: server refusals arrive as actionable FAILED_PRECONDITION
  // messages.
  // The version the last save here made, from the save's own answer: the
  // count reads again on it even when reading the agent again fails, so a
  // save can be named by its number ("Saved as version 9.").
  const [savedVersion, setSavedVersion] = useState<string | undefined>(undefined);
  const [saveError, setSaveError] = useState<{
    field: string;
    kind: SaveRefusal;
    message: string;
  } | null>(null);

  // Several fields saved as one edit (the run defaults write run_config
  // and harness together); a failure is attributed to `field`.
  const saveFields = useCallback(
    async (field: string, patch: Partial<import("@stigmer/client").AgentInput>): Promise<boolean> => {
      if (!agent) return false;
      setSaveError(null);
      try {
        const { resource, paths } = maskedEdit(agent, buildAgentProto, patch);
        const updated = await update(resource, paths);
        setSavedVersion(updated.status?.versionHash || undefined);
        onResourceUpdated?.(updated);
        refetch();
        return true;
      } catch (err) {
        const kind = saveRefusalOf(err);
        setSaveError({ field, kind, message: saveErrorMessage(err, "agent") });
        // Changed since the page read it: read it again, so the editor
        // that asked offers the new version to pick from.
        if (kind === "stale") refetch();
        return false;
      }
    },
    [agent, update, onResourceUpdated, refetch],
  );

  const saveField = useCallback(
    async <K extends keyof import("@stigmer/client").AgentInput>(
      field: K,
      value: import("@stigmer/client").AgentInput[K],
    ): Promise<boolean> => {
      const patch: Partial<import("@stigmer/client").AgentInput> = {};
      patch[field] = value;
      return saveFields(field, patch);
    },
    [saveFields],
  );

  const saveRunDefaults = useCallback(
    ({ harness, runConfig }: AgentRunDefaultsSave) =>
      saveFields("runConfig", { harness, runConfig }),
    [saveFields],
  );

  const clearSaveError = useCallback(() => setSaveError(null), []);

  const handleRenamed = useCallback(
    (renamed: RenamedResource) => {
      onRenamed?.(renamed as import("@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb").Agent);
      refetch();
    },
    [onRenamed, refetch],
  );

  // Where Quality is open: the room a link named (Cases for the Evals
  // tab's old id), or Runs with the eval run a link named.
  const linkedPlace = linkedTab !== undefined ? resolveAgentTab(linkedTab) : undefined;
  const linkedRoom = linkedPlace !== undefined ? qualityRoomOf(linkedPlace) : undefined;
  const [qualityPlace, setQualityPlace] = useState<QualityPlace>(() =>
    initialEvalRunId !== undefined && initialEvalRunId !== ""
      ? { room: "runs", evalRunId: initialEvalRunId }
      : { room: linkedRoom ?? "overview" },
  );
  // A link that names another eval run, or the Evals tab's old id, once the
  // view is drawn (a host's client-side arrival reads its address a render
  // late) moves Quality to it; set during render, as React allows for a
  // component's own state.
  // A new eval run wins over a room named in the same render: an old
  // `?tab=evals&evalRun=` link arriving late names both at once.
  const [linkedEvalRunId, setLinkedEvalRunId] = useState(initialEvalRunId);
  const evalRunMoved = initialEvalRunId !== linkedEvalRunId && initialEvalRunId !== undefined && initialEvalRunId !== "";
  if (initialEvalRunId !== linkedEvalRunId) {
    setLinkedEvalRunId(initialEvalRunId);
    if (evalRunMoved) setQualityPlace({ room: "runs", evalRunId: initialEvalRunId });
  }
  const [seenLinkedRoom, setSeenLinkedRoom] = useState(linkedRoom);
  if (linkedRoom !== seenLinkedRoom) {
    setSeenLinkedRoom(linkedRoom);
    if (linkedRoom !== undefined && !evalRunMoved) setQualityPlace({ room: linkedRoom });
  }
  // Where Where it runs is open: the room a link named (In your app's or
  // Channels' old id), kept once, as Quality's is.
  const linkedWhereRoom = linkedPlace !== undefined ? whereRoomOf(linkedPlace) : undefined;
  const [wherePlace, setWherePlace] = useState<WherePlaceOpen>(() => ({ room: linkedWhereRoom ?? "everywhere" }));
  const [seenWhereRoom, setSeenWhereRoom] = useState(linkedWhereRoom);
  if (linkedWhereRoom !== seenWhereRoom) {
    setSeenWhereRoom(linkedWhereRoom);
    if (linkedWhereRoom !== undefined) setWherePlace({ room: linkedWhereRoom });
  }
  // A place on the Overview to scroll to once it is drawn: a group the
  // index opened, or the strip a Make it yours link opened.
  const [reveal, setReveal] = useState<string | null>(landsAtStrip ? MAKE_IT_YOURS_SCROLL_TARGET : null);
  // What the agent's plugins, skills and subagents are, read once for the
  // index and every group.
  const parts = useAgentParts(agent);
  // What the owner of a journey agent changed on this visit.
  const [journeyChange, setJourneyChange] = useState<JourneyChange>(null);
  const [renameOpen, setRenameOpen] = useState(false);
  // Quality's Change its instructions: the Overview opens with its
  // instructions editor open, once.
  const [openInstructions, setOpenInstructions] = useState(false);
  const instructionsOpened = useCallback(() => setOpenInstructions(false), []);

  // The badge reads the history's first page; the tab pages it when opened.
  // Read again when a save here makes a new version, or the agent read
  // again holds another.
  const versionCount = useAgentVersionCount(
    agent?.metadata?.org ?? null,
    agent?.metadata?.slug ?? null,
    `${agent?.status?.versionHash ?? ""}|${savedVersion ?? ""}`,
  );
  // How many versions there are and whether the current one is the
  // newest, for the instructions editor's "Save as version 9"; absent
  // while the count isn't a number.
  const versionsKnown =
    versionCount.count > 0 && !versionCount.isLowerBound
      ? { count: versionCount.count, currentIsNewest: versionCount.newest === agent?.status?.versionHash }
      : undefined;
  // A save the count already holds is named by its number.
  const savedLead =
    savedVersion !== undefined && versionsKnown !== undefined && versionCount.newest === savedVersion
      ? `Saved as version ${versionCount.count}.`
      : "Saved.";
  // One read of the agent's channels, and one of every place that runs it
  // (its channels, routines and the agents that list it), shared by the
  // tab's badge, Where it runs' rooms and Versions' lines, so an add or a
  // delete in one changes them all. A guest's are the agent's
  // organization's, which their rooms don't list, so nothing is read.
  const viewer = useAgentViewer(agent);
  // A link into another of the person's organizations moves the shell there, once per visit.
  useFollowResourceOrganization(agent?.metadata?.id ?? "", agent?.metadata?.org ?? "");
  const channels = useChannelList(viewer.guest ? "" : (agent?.metadata?.id ?? ""), agent?.metadata?.org ?? "");
  const places = useAgentPlaces(agent, channels, viewer);
  // The view's own Delete, for a host that says where to go after.
  const deleteCheck = useCheckPermission(onDeleted !== undefined ? resourceRef : null, "can_delete", { fail: "closed" });
  const agentDelete = useAgentDelete(undefined, renderLink);
  // Offered once the agent is read, and only to a host that says where to go after.
  const openDelete =
    agent !== null && onDeleted !== undefined
      ? () => {
          void agentDelete.remove(deleteTargetOf(agent, places)).then((deleted) => {
            if (deleted) onDeleted(agent);
          });
        }
      : undefined;

  // The journey's strip: a host that offers it, an agent the journey made,
  // and a viewer who may edit it.
  const offersMakeItYours = makeItYours !== undefined && editable && isJourneyAgentSlug(agent?.metadata?.slug ?? "");
  const placeCount = places.count;
  const placesLowerBound = places.isLowerBound;
  const builtInTabs = useMemo<readonly TabItem[]>(
    () => [
      OVERVIEW_TAB,
      { ...WHERE_TAB, ...(placeCount > 0 && { badge: placeCount, badgeIsLowerBound: placesLowerBound }) },
      QUALITY_TAB,
      {
        ...VERSIONS_TAB,
        ...(versionCount.count > 0 && {
          badge: versionCount.count,
          badgeIsLowerBound: versionCount.isLowerBound,
        }),
      },
    ],
    [placeCount, placesLowerBound, versionCount],
  );

  const {
    effectiveTabs,
    effectiveActiveTab,
    effectiveOnTabChange,
    activeAdditionalTab,
  } = useDetailTabs({
    builtInTabs,
    additionalTabs,
    activeTab: placedActiveTab,
    onTabChange,
    defaultTab: placedDefaultTab,
  });

  // Scrolled to once the Overview has drawn it; the strip only once the
  // page knows the viewer may edit, which draws it.
  const stripPending = reveal === MAKE_IT_YOURS_SCROLL_TARGET && (agent === null || (editableProp && editCheck.isLoading));
  useEffect(() => {
    if (reveal === null || stripPending || effectiveActiveTab !== OVERVIEW_TAB.id) return;
    setReveal(null);
    document.querySelector<HTMLElement>(`[data-scroll-target="${reveal}"]`)?.scrollIntoView?.({ block: "start" });
  }, [reveal, stripPending, effectiveActiveTab]);

  const openGroup = useCallback(
    (group: AnatomyGroupId) => {
      setReveal(groupScrollTarget(group));
      effectiveOnTabChange(OVERVIEW_TAB.id);
    },
    [effectiveOnTabChange],
  );

  const onResourceLoadRef = useRef(onResourceLoad);
  onResourceLoadRef.current = onResourceLoad;

  useEffect(() => {
    if (agent?.metadata?.name) {
      onResourceLoadRef.current?.({
        name: agent.metadata.name,
        id: agent.metadata.id,
        slug: agent.metadata.slug,
      });
    }
  }, [agent]);

  // Unified Manage access — visibility (General access) over explicit grants
  // (People), opened from the kebab. Derived from the loaded metadata, so the
  // action stays null until the resource is ready (and folds harmlessly into
  // the actions array meanwhile).
  const access = useManageAccess({
    resource: agent?.metadata
      ? {
          kind: ApiResourceKind.agent,
          kindString: "agent",
          id: agent.metadata.id,
          org: agent.metadata.org,
          name: agent.metadata.name,
        }
      : null,
    visibility: agent?.metadata
      ? {
          kind: "agent",
          current: agent.metadata.visibility,
          org: agent.metadata.org,
          onChanged: refetch,
        }
      : undefined,
  });

  // The actions that read the agent read this view's copy, the one its
  // inline edits and Manage access refresh, and an apply refreshes it in
  // turn: a host holding a second copy would open the editor on a stale
  // agent and write its old fields back.
  const [editYamlOpen, setEditYamlOpen] = useState(false);
  // Serialized only for a host that opted in: the others pay nothing for it.
  const { copyYaml, copyJson, downloadYaml } = useExportResource({ resource: yamlActions ? agent : null });
  const yamlMenu = useMemo<readonly DetailAction[]>(
    () => [
      // The address is changed from the menu, as Copy slug copies it.
      ...(editable ? [{ id: "rename", label: "Rename", group: "export", requires: "can_delete", onAction: () => setRenameOpen(true) }] : []),
      ...(yamlActions
        ? [
            ...(editable
              ? [{ id: "edit-yaml", label: "Edit YAML", group: "export", requires: "can_edit", onAction: () => setEditYamlOpen(true) }]
              : []),
            { id: "export-yaml", label: "Export YAML", group: "export", onAction: () => void copyYaml() },
            { id: "export-json", label: "Export JSON", group: "export", onAction: () => void copyJson() },
            { id: "download-yaml", label: "Download YAML", group: "export", onAction: downloadYaml },
          ]
        : []),
    ],
    [yamlActions, editable, copyYaml, copyJson, downloadYaml],
  );

  if (agent === null)
    return (
      <DetailUnread
        noun={AGENT_NOUN}
        isLoading={isLoading}
        error={error}
        retry={refetch}
        outline={{ tabs: AGENT_OUTLINE_TABS, index: AGENT_OUTLINE_INDEX, groups: AGENT_OUTLINE_GROUPS, primaryActionLabel: primaryAction?.label }}
        notHere={{ icon: <AgentIcon />, reference: `${org}/${slug}`, listHref, renderLink }}
        className={className}
      />
    );

  const meta = agent.metadata;
  const spec = agent.spec;
  const specAudit = agent.status?.audit?.specAudit;

  const headerMeta: ResourceHeaderMeta = {
    name: meta?.name || meta?.slug || "Untitled",
    id: meta?.id || "",
    org: meta?.org,
    slug: meta?.slug,
    description: undefined,
    iconUrl: editable ? undefined : spec?.iconUrl,
    icon: editable
      ? (
        <InlineEditImage
          value={spec?.iconUrl ?? ""}
          onSave={(v) => saveField("iconUrl", v || undefined)}
          isSaving={isUpdating}
          fallback={<AgentIcon className="stg:size-6 stg:text-muted-foreground" />}
          disabled={!editable}
        />
      )
      : spec?.iconUrl ? undefined : <AgentIcon className="stg:size-6 stg:text-muted-foreground" />,
    createdAt: specAudit?.createdAt ? timestampDate(specAudit.createdAt) : null,
    updatedAt: specAudit?.updatedAt ? timestampDate(specAudit.updatedAt) : null,
  };

  // Inline visibility is at-a-glance AND a shortcut into the Manage access
  // dialog — the single writer for both access axes. The chip is navigation
  // only (never edits in place); it stays a static badge for users who
  // cannot view access. An inert chip reads as "not editable" (2026-07-18
  // dogfood friction), so the shortcut is the discoverability affordance.
  const visibilityControl = meta ? (
    <VisibilityBadge
      visibility={meta.visibility}
      onClick={access.action ? access.open : undefined}
    />
  ) : undefined;

  // Manage access is the menu's one sharing item, as on every other kind:
  // "share" means giving people access. Chat links, Slack and WhatsApp are
  // Where it runs → Channels', reached by the tab itself.
  // The YAML actions go before the host's first destructive one, so the
  // menu reads clipboard, export, danger, sharing, the host's order kept.
  const injectedActions = [access.action].filter(
    (a): a is NonNullable<typeof a> => a != null,
  );
  const hostActions = [
    ...(actions ?? []),
    ...(openDelete !== undefined
      ? [{ id: "delete", label: "Delete", variant: "destructive" as const, group: "danger", requires: "can_delete", onAction: openDelete }]
      : []),
  ];
  const firstDestructive = hostActions.findIndex((a) => a.variant === "destructive");
  const splitAt = firstDestructive === -1 ? hostActions.length : firstDestructive;
  const mergedActions = [
    ...hostActions.slice(0, splitAt),
    ...yamlMenu,
    ...hostActions.slice(splitAt),
    ...injectedActions,
  ];

  let tabContent: React.ReactNode;
  if (activeAdditionalTab) {
    tabContent = activeAdditionalTab.content;
  } else if (effectiveActiveTab === WHERE_TAB.id) {
    tabContent = (
      <AgentWhereTab
        agent={agent}
        places={places}
        channelList={channels}
        editable={editable}
        place={wherePlace}
        onPlaceChange={setWherePlace}
        inApp={inApp}
        {...(openDelete !== undefined && deleteCheck.allowed ? { onDelete: openDelete } : {})}
        onAgentClick={onAgentClick}
        renderLink={renderLink}
        buildChatLinkUrl={buildChatLinkUrl}
        channelAppsHref={channelAppsHref}
        sessionHref={sessionHref}
        onConnectExternal={onConnectExternal}
      />
    );
  } else if (effectiveActiveTab === QUALITY_TAB.id) {
    // Its cases, its judge and its eval runs are offered to whoever the
    // server lets edit the agent.
    tabContent = (
      <QualityRoomsView
        agent={agent}
        editable={editable}
        onNavigateToRun={onNavigateToRun}
        place={qualityPlace}
        onPlaceChange={setQualityPlace}
        onOpenVersions={() => effectiveOnTabChange(VERSIONS_TAB.id)}
        onChangeInstructions={() => {
          setOpenInstructions(true);
          effectiveOnTabChange(OVERVIEW_TAB.id);
        }}
      />
    );
  } else if (effectiveActiveTab === "versions") {
    // Tag it and Go back are offered to whoever the server lets edit the
    // agent; a save here reads the agent again, as an inline edit does.
    tabContent = (
      <AgentVersionsTab
        agent={agent}
        editable={editable}
        onSaved={(updated) => {
          onResourceUpdated?.(updated);
          refetch();
        }}
        onStale={refetch}
        onOpenAnswers={(versionHash) => {
          setQualityPlace({ room: "needs-a-look", ...(versionHash !== "" ? { version: versionHash } : {}) });
          effectiveOnTabChange(QUALITY_TAB.id);
        }}
        onOpenCases={() => {
          setQualityPlace({ room: "cases" });
          effectiveOnTabChange(QUALITY_TAB.id);
        }}
        places={places}
        onOpenWhere={() => {
          setWherePlace({ room: "everywhere" });
          effectiveOnTabChange(WHERE_TAB.id);
        }}
      />
    );
  } else if (landsAtStrip && makeItYours && editableProp && editCheck.isLoading) {
    // Arrived at the strip by its link while the server is still asked
    // whether this viewer may edit: hold its place rather than draw the
    // Overview without it and move it down.
    tabContent = <LoadingRegion label="Loading" className="stg:h-48 stg:animate-pulse stg:rounded-xl stg:bg-muted" />;
  } else {
    const agentRef = { org: meta?.org ?? "", slug: meta?.slug ?? slug };
    tabContent = (
      <AgentAnatomy
        agent={agent}
        parts={parts}
        editable={editable}
        isSaving={isUpdating}
        saveField={saveField}
        saveRunDefaults={saveRunDefaults}
        saveFields={saveFields}
        marketplaceHref={marketplaceHref}
        renderLink={renderLink}
        saveError={saveError}
        clearSaveError={clearSaveError}
        onSkillClick={onSkillClick}
        onPluginClick={onPluginClick}
        onAgentClick={onAgentClick}
        strip={offersMakeItYours && makeItYours ? <MakeItYoursStrip agent={agentRef} links={makeItYours} change={journeyChange} /> : undefined}
        {...(versionsKnown !== undefined ? { versions: versionsKnown } : {})}
        journey={
          offersMakeItYours
            ? { change: journeyChange, onChange: setJourneyChange, versionCount: versionCount.isLowerBound ? undefined : versionCount.count }
            : undefined
        }
        openInstructions={openInstructions}
        onInstructionsOpened={instructionsOpened}
      />
    );
  }

  return (
    <>
      <ResourceDetailShell
        header={headerMeta}
        headingLevel={headingLevel}
        identity={
          <AgentProfileHeader
            headingLevel={headingLevel}
            agent={agent}
            icon={headerMeta.icon ?? (headerMeta.iconUrl ? <img src={headerMeta.iconUrl} alt="" className="stg:size-full stg:object-cover" /> : null)}
            visibilityControl={visibilityControl}
            onSaveDescription={editable ? (description) => saveField("description", description || undefined) : undefined}
            isSaving={isUpdating}
            descriptionError={saveError?.field === "description" ? saveError.message : undefined}
          />
        }
        visibilityControl={visibilityControl}
        primaryAction={primaryAction}
        actions={mergedActions}
        resource={resourceRef}
        tabs={effectiveTabs}
        activeTab={effectiveTabs ? effectiveActiveTab : undefined}
        onTabChange={effectiveTabs ? effectiveOnTabChange : undefined}
        notice={
          <>
            <AnatomyIndex agent={agent} parts={parts} editable={editable} onOpenGroup={openGroup} />
            {error !== null && <DetailRereadNotice noun={AGENT_NOUN} lead={savedLead} error={error} retry={refetch} />}
          </>
        }
        tabsAriaLabel="Agent detail sections"
        className={className}
      >
        {tabContent}
      </ResourceDetailShell>
      {access.dialog}
      {agentDelete.dialog}
      {/* Mounted on open, so the editor seeds from the agent as it is then
          and the CodeMirror chunk loads only when asked for. A YAML apply
          that renamed the agent reaches the host through onResourceLoad:
          the refetch by the old slug answers the new one. */}
      {renameOpen && (
        <DialogShell open onOpenChange={setRenameOpen} width="sm">
          <DialogHeader title={`Rename ${meta?.name || meta?.slug || "agent"}`} onClose={() => setRenameOpen(false)} />
          <DialogBody>
            <ResourceSlugField
              kind="agent"
              resourceId={meta?.id ?? null}
              currentSlug={meta?.slug ?? ""}
              onRenamed={(renamed) => {
                handleRenamed(renamed);
                setRenameOpen(false);
              }}
            />
          </DialogBody>
        </DialogShell>
      )}
      {editYamlOpen && (
        <EditResourceYamlDialog
          open
          onOpenChange={setEditYamlOpen}
          resource={agent}
          onApplied={() => refetch()}
        />
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Icons — inline SVGs following the SDK pattern (no icon library dependency)
// ---------------------------------------------------------------------------

function AgentIcon({ className }: { readonly className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="5" width="10" height="8" rx="1.5" />
      <path d="M6 9h.01M10 9h.01" strokeWidth="2" />
      <path d="M8 2v3" />
    </svg>
  );
}
