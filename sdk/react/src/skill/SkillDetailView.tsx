"use client";

import { ChoiceGroup } from "../internal/form/index.js";
import { CodeBlock } from "../internal/CodeBlock.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Markdown from "react-markdown";
import { ChevronLeft, Upload } from "lucide-react";
import type { ResourceRef } from "@stigmer/client";
import type { Skill } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/api_pb";
import { SkillState } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/status_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { versionAuthorName } from "@stigmer/react-core";
import { cn } from "@stigmer/design-tokens";
import { useSkill } from "./useSkill.js";
import { SkillPackageViewer, type SkillFileAddress } from "./SkillPackageViewer.js";
import { SkillGlyph } from "./internal/SkillGlyph.js";
import { VisibilityBadge } from "../library/VisibilitySelector.js";
import { useManageAccess } from "../access/useManageAccess.js";
import { useCheckPermission } from "../grant/useCheckPermission.js";
import { MARKDOWN_COMPONENTS, REMARK_PLUGINS, stripFrontmatter } from "../internal/markdown-components.js";
import { formatDay } from "../internal/format-date.js";
import { useKnownOrgs } from "../organization/OrgProvider.js";
import { useKnownOrgSlug } from "../organization/useOrgRefs.js";
import { ResourceDetailShell } from "../resource-detail/ResourceDetailShell.js";
import { useDetailTabs } from "../resource-detail/useDetailTabs.js";
import type { AdditionalTab, DetailAction, ResourceHeaderMeta } from "../resource-detail/types.js";
import type { TabItem } from "../tabs/Tabs.js";
import type { StatusPhase } from "../resource-workbench/types.js";
import { useSkillVersions } from "./useSkillVersions.js";
import { skillVersionName, skillVersionShortHash } from "./skill-version-words.js";
import { followOnVersionWords, followedVersion, type SkillUser } from "./skill-users.js";
import { useSkillUsers } from "./useSkillUsers.js";
import { useSkillFileCount } from "./useSkillFileCount.js";
import { useSkillDelete } from "./useSkillDelete.js";
import { SkillAnatomy, SkillFacts } from "./SkillAnatomy.js";
import type { VersionEntry } from "../version-history/types.js";
import { useCanCreateSkill } from "./useCanCreateSkill.js";
import { VersionTimeline } from "../version-history/VersionTimeline.js";
import { SkillCompareView, type SkillComparePair } from "./SkillCompareView.js";
import type { SkillCompareAddress } from "./skill-file-address.js";
import { Button } from "../button/Button.js";
import { LoadMoreFooter } from "../internal/LoadMoreFooter.js";
import { DialogBody, DialogHeader, DialogShell } from "../internal/DialogShell.js";
import { toast } from "../feedback/toast.js";
import { SkillUploader, type SkillUploadOutcome } from "./SkillUploader.js";
import { DetailRereadNotice, DetailUnread, type DetailNoun } from "../resource-detail/DetailReadStates.js";
import type { RenderLink } from "../button/LinkButton.js";

// The first tab keeps its id ("content"), which hosts may name, under the drawn label.
const CONTENT_TAB: TabItem = { id: "content", label: "Overview" };
const VERSIONS_TAB: TabItem = { id: "versions", label: "Versions" };

const SKILL_NOUN: DetailNoun = { one: "skill", many: "skills" };
/** The page's tabs, as the outline draws them while it loads. */
const SKILL_OUTLINE_TABS = [CONTENT_TAB, VERSIONS_TAB].map((tab) => tab.label);
/** The first tab's sections, in its order. */
const SKILL_OUTLINE_SECTIONS = ["What every agent sees", "Used by", "What it teaches", "This version"];

/** Props for {@link SkillDetailView}. */
export interface SkillDetailViewProps {
  /** Id of the organization that owns the skill (a slug is also accepted). */
  readonly org: string;
  /** Skill slug (URL-friendly identifier unique within the org). */
  readonly slug: string;
  /** Optional version tag or content hash to pin to a specific version. */
  readonly version?: string;
  /**
   * Called once when the skill resource has been fetched successfully.
   * Provides the resource display name for use cases like breadcrumbs,
   * document titles, or analytics — without requiring the consumer to
   * also call {@link useSkill}.
   *
   * Not called on error or not-found states.
   */
  readonly onResourceLoad?: (meta: { name: string; id: string }) => void;
  /**
   * Primary action rendered as a visible button in the header area.
   */
  readonly primaryAction?: DetailAction;
  /**
   * Secondary actions rendered in the kebab overflow menu.
   */
  readonly actions?: readonly DetailAction[];
  /**
   * Additional tabs to render alongside the built-in "Content" tab.
   * When provided (with at least one entry), a tab bar appears.
   * When omitted or empty, no tab bar is shown (single-tab suppression).
   *
   * Each entry provides both the tab metadata and the content to render.
   * The SDK manages the tab switching logic internally.
   *
   * @example
   * ```tsx
   * <SkillDetailView
   *   org="acme"
   *   slug="code-style-guide"
   *   additionalTabs={[
   *     { id: "versions", label: "Versions", content: <VersionTimeline /> },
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
   * Controlled tab change handler. When provided together with `activeTab`,
   * the component operates in controlled mode.
   */
  readonly onTabChange?: (tabId: string) => void;
  /**
   * Default active tab ID when in uncontrolled mode.
   * @default "content"
   */
  readonly defaultTab?: string;
  /**
   * Called when the user selects a version in the Versions tab timeline.
   * Provides the version hash for use cases like navigation to a
   * version-specific detail view or triggering a diff comparison.
   */
  readonly onVersionSelect?: (versionHash: string) => void;
  /**
   * Called when the person chooses "Upload a new version", in place of the
   * page's own upload dialog, for a host that keeps the upload elsewhere.
   * Either way the header offers the act only to someone the server lets
   * upload to the organization (`can_create_skill`, asked fail closed), and
   * only when no `primaryAction` is passed.
   */
  readonly onUploadNewVersion?: () => void;
  /**
   * Accepted for hosts that pass it; draws nothing. A skill changes only by
   * a new upload (its description is SKILL.md's header, its tag the
   * push's), so nothing on its page edits in place.
   * @default false
   */
  readonly editable?: boolean;
  /**
   * Accepted for hosts that pass it; never called, since nothing on the
   * page edits the skill in place.
   */
  readonly onResourceUpdated?: (skill: Skill) => void;
  /**
   * Called once the skill is deleted from its own page. Given, the page
   * offers Delete to someone the server lets delete it (`can_delete`,
   * asked fail closed): a confirmation that names the agents of its
   * organization still using it and holds Delete until none does, as the
   * server refuses the delete until then.
   */
  readonly onDeleted?: (skill: Skill) => void;
  /**
   * An agent's page, for Used by and Delete's rows: each agent's name then
   * links there. Plain names without it.
   */
  readonly agentHref?: (ref: ResourceRef) => string;
  /**
   * The level of the page's title: 1 where the view is the page's main
   * content (the console's and the desktop app's detail pages), 2 (the
   * default) where it sits under a heading of the host's.
   */
  readonly headingLevel?: 1 | 2;
  /**
   * Where the host lists skills (the console passes `/library/skills`), for
   * the not-here page's "Back to skills". Absent, that page offers no way
   * back of its own.
   */
  readonly listHref?: string;
  /** Draws the page's links (Next's `Link`, react-router's); a plain `<a>` when omitted. */
  readonly renderLink?: RenderLink;
  /**
   * The file open in the package viewer, and its picked lines, when the host
   * keeps them in its address (`?file=<path>#L12-L20`): a link to lines then
   * opens where it points, and a change of address moves the viewer.
   */
  readonly openFile?: SkillFileAddress;
  /** Called as the open file or its picked lines change, for the host's address. */
  readonly onOpenFileChange?: (address: SkillFileAddress) => void;
  /** A link to a file or its lines, for the viewer's Copy link; no link acts without it. */
  readonly fileHref?: (address: SkillFileAddress) => string;
  /**
   * The two versions compared, when the host keeps them in its address
   * (`?compare=2..3`, each a version's number or its hash): the page is then
   * the comparison, and a link to it opens the same. `null` shows the page.
   * Without it the page keeps its own, opened from Versions or Compare with….
   */
  readonly compare?: SkillCompareAddress | null;
  /** Called as the comparison opens, changes or closes, for the host's address. */
  readonly onCompareChange?: (compare: SkillCompareAddress | null) => void;
  /** Additional CSS classes for the root container. */
  readonly className?: string;
}

/**
 * A skill's page, drawn as the skill's anatomy.
 *
 * Fetches the skill via {@link useSkill} internally and renders it inside
 * a {@link ResourceDetailShell}: the header (its address, its version and
 * who last updated it), five facts, then what every agent sees of it (its
 * one line), which agents of its organization use it and how each gets a
 * new version (`agent.listBySkill`), what it teaches (SKILL.md and its
 * files), and this version. The Versions tab numbers every version, says
 * what changed and which agents are on it, and compares two.
 *
 * Handles loading, error, and not-found states automatically.
 * Zero Console dependencies — safe for platform builder embedding.
 * All visual properties flow through `--stgm-*` design tokens.
 *
 * @example
 * ```tsx
 * // Minimal — self-contained, fetches its own data
 * <SkillDetailView org="acme" slug="code-style-guide" />
 * ```
 *
 * @example
 * ```tsx
 * // Pinned to a specific version tag
 * <SkillDetailView org="acme" slug="code-style-guide" version="stable" />
 * ```
 */
export function SkillDetailView({
  org,
  slug,
  version,
  onResourceLoad,
  primaryAction,
  actions,
  additionalTabs,
  activeTab,
  onTabChange,
  defaultTab,
  onVersionSelect,
  onUploadNewVersion,
  onDeleted,
  agentHref,
  listHref,
  renderLink,
  openFile,
  onOpenFileChange,
  fileHref,
  compare,
  onCompareChange,
  className,
  headingLevel,
}: SkillDetailViewProps) {
  const { skill, isLoading, error, refetch } = useSkill(org, slug, version);
  // The resource the header's acts are checked on.
  const skillId = skill?.metadata?.id ?? "";
  const skillOrg = skill?.metadata?.org ?? "";
  const resourceRef = useMemo(() => (skillId !== "" ? { kind: "skill", id: skillId } : null), [skillId]);
  // Sentences name the organization by its name ("Agents in Acme Corp"),
  // its slug where no name is kept, and stay unnamed where it isn't known.
  const knownOrgs = useKnownOrgs();
  const orgSlug = useKnownOrgSlug()(skillOrg);
  const orgLabel = useMemo(() => {
    const known = knownOrgs?.find((o) => o.metadata?.id === skillOrg);
    return known?.metadata?.name || known?.metadata?.slug || undefined;
  }, [knownOrgs, skillOrg]);
  const users = useSkillUsers(skillId, skillOrg);
  const files = useSkillFileCount(skillId, skill?.status?.versionHash ?? "");
  // The view's own Delete, for a host that says where to go after.
  const deleteCheck = useCheckPermission(onDeleted !== undefined ? resourceRef : null, "can_delete", { fail: "closed" });
  const skillDelete = useSkillDelete(agentHref, renderLink);
  // A new version is a fresh upload of the same name, which the server allows
  // only to who may upload to the organization.
  const uploadCheck = useCanCreateSkill(primaryAction === undefined ? org : null);
  const [uploading, setUploading] = useState(false);
  const headerPrimary = useMemo<DetailAction | undefined>(() => {
    if (primaryAction) return primaryAction;
    if (!uploadCheck.allowed) return undefined;
    return {
      id: "upload-new-version",
      label: "Upload a new version",
      icon: <Upload className="stg:size-3.5" aria-hidden="true" />,
      buttonVariant: "outline",
      onAction: onUploadNewVersion ?? (() => setUploading(true)),
    };
  }, [primaryAction, onUploadNewVersion, uploadCheck.allowed]);
  const versionPages = useSkillVersions(org, slug);
  const { versions, isEmpty: noVersions, getArtifactKey } = versionPages;
  const [ownCompare, setOwnCompare] = useState<SkillCompareAddress | null>(null);
  const compared = compare !== undefined ? compare : ownCompare;
  const moveCompare = useCallback(
    (next: SkillCompareAddress | null) => {
      onCompareChange?.(next);
      if (compare === undefined) setOwnCompare(next);
    },
    [onCompareChange, compare],
  );
  // A comparison named by the address may name a version past the first
  // page of the history: read on until both are found or the history ends.
  const comparedPair = compared === null ? null : resolvePair(versions, compared);
  const { hasMore, isLoadingMore, loadMore, loadMoreError } = versionPages;
  useEffect(() => {
    if (compared !== null && comparedPair === null && hasMore && !isLoadingMore && loadMoreError === null) loadMore();
  }, [compared, comparedPair, hasMore, isLoadingMore, loadMoreError, loadMore]);

  // The badge counts the newest version's number, which is how many
  // versions there are; a history that isn't numbered shows no count.
  const versionCount = versions[0]?.number;
  const builtInTabs = useMemo<readonly TabItem[]>(
    () =>
      noVersions
        ? [CONTENT_TAB]
        : [CONTENT_TAB, versionCount !== undefined ? { ...VERSIONS_TAB, badge: versionCount } : VERSIONS_TAB],
    [noVersions, versionCount],
  );

  const {
    effectiveTabs,
    effectiveActiveTab,
    effectiveOnTabChange,
    activeAdditionalTab,
  } = useDetailTabs({
    builtInTabs,
    additionalTabs,
    activeTab,
    onTabChange,
    defaultTab,
  });

  const handleVersionSelect = useCallback(
    (id: string) => onVersionSelect?.(id),
    [onVersionSelect],
  );

  // Compare opens the comparison as the page, the older version first.
  const handleCompare = useCallback(
    (fromId: string, toId: string) => {
      const one = versions.find((entry) => entry.id === fromId);
      const two = versions.find((entry) => entry.id === toId);
      if (one !== undefined && two !== undefined) moveCompare(olderFirst(one, two));
    },
    [versions, moveCompare],
  );

  const onResourceLoadRef = useRef(onResourceLoad);
  onResourceLoadRef.current = onResourceLoad;

  useEffect(() => {
    if (skill?.metadata?.name) {
      onResourceLoadRef.current?.({ name: skill.metadata.name, id: skill.metadata.id });
    }
  }, [skill]);

  // Unified Manage access — visibility (General access) over explicit grants
  // (People), opened from the kebab. Closes the blueprint share gap for skills.
  const access = useManageAccess({
    resource: skill?.metadata
      ? {
          kind: ApiResourceKind.skill,
          kindString: "skill",
          id: skill.metadata.id,
          org: skill.metadata.org,
          name: skill.metadata.name,
        }
      : null,
    visibility: skill?.metadata
      ? {
          kind: "skill",
          current: skill.metadata.visibility,
          org: skill.metadata.org,
          onChanged: refetch,
        }
      : undefined,
  });

  if (skill === null)
    return (
      <DetailUnread
        noun={SKILL_NOUN}
        isLoading={isLoading}
        error={error}
        retry={refetch}
        outline={{ tabs: SKILL_OUTLINE_TABS, sections: SKILL_OUTLINE_SECTIONS, primaryActionLabel: headerPrimary?.label }}
        notHere={{ icon: <SkillGlyph />, reference: `${org}/${slug}`, listHref, renderLink }}
        className={className}
      />
    );

  const meta = skill.metadata;
  const spec = skill.spec;
  const status = skill.status;
  // The version the page shows: the one the skill's read answered, else the newest read.
  const current = versions.find((entry) => entry.id === status?.versionHash) ?? (version === undefined ? versions[0] : undefined);
  const name = meta?.name || meta?.slug || "Untitled";

  const headerMeta: ResourceHeaderMeta = {
    name,
    id: meta?.id || "",
    description: undefined,
    icon: <SkillGlyph className="stg:size-6 stg:text-muted-foreground" />,
    status: status ? skillStateToPhase(status.state) : undefined,
    statusLabel: status ? skillStateLabel(status.state) : undefined,
  };

  // Inline visibility is at-a-glance AND a shortcut into the Manage access
  // dialog — the single writer for both access axes. The chip is navigation
  // only; it stays a static badge for users who cannot view access.
  const visibilityControl = meta ? (
    <VisibilityBadge
      visibility={meta.visibility}
      onClick={access.action ? access.open : undefined}
    />
  ) : undefined;

  const openDelete =
    onDeleted !== undefined
      ? () => {
          void skillDelete.remove({ id: skillId, name, users: users.users }).then((deleted) => {
            if (deleted) onDeleted(skill);
          });
        }
      : undefined;
  const mergedActions = [
    ...(actions ?? []),
    ...(access.action ? [access.action] : []),
    ...(openDelete !== undefined && deleteCheck.allowed
      ? [{ id: "delete", label: "Delete", variant: "destructive" as const, group: "danger", requires: "can_delete", onAction: openDelete }]
      : []),
  ];

  const pair = comparedPair;
  if (pair !== null && skillId !== "") {
    const entryOf = (hash: string) => versions.find((entry) => entry.id === hash)!;
    const Title = headingLevel === 1 ? "h1" : "h2";
    const closeCompare = () => {
      moveCompare(null);
      effectiveOnTabChange("versions");
    };
    return (
      <section aria-label={`${name}: compare versions`} className={cn("stg:flex stg:flex-col stg:gap-4", className)}>
        <div className="stg:flex stg:items-start stg:justify-between stg:gap-3">
          <div className="stg:flex stg:min-w-0 stg:flex-col stg:gap-1">
            <Title className="stg:m-0 stg:text-xl stg:font-semibold stg:text-foreground">
              Compare {skillVersionName(entryOf(pair.from))} and {skillVersionName(entryOf(pair.to))}
            </Title>
            <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">{meta?.slug ?? name}</p>
          </div>
          <Button variant="outline" size="xs" icon={<ChevronLeft className="stg:size-3.5" aria-hidden="true" />} onClick={closeCompare}>
            Versions
          </Button>
        </div>
        <SkillCompareView
          skillId={skillId}
          name={meta?.slug ?? name}
          versions={versions.map((entry) => ({
            hash: entry.id,
            label: skillVersionName(entry),
            message: entry.sublabel,
            artifactStorageKey: getArtifactKey(entry.id) ?? undefined,
          }))}
          pair={pair}
          onPairChange={(next) => moveCompare({ from: compareRef(entryOf(next.from)), to: compareRef(entryOf(next.to)) })}
          users={users.users}
          openFile={openFile?.path}
          onOpenFileChange={onOpenFileChange !== undefined ? (path) => onOpenFileChange({ path }) : undefined}
          fileHref={fileHref !== undefined ? (path) => fileHref({ path }) : undefined}
        />
        {access.dialog}
        {skillDelete.dialog}
      </section>
    );
  }

  let tabContent: React.ReactNode;
  if (activeAdditionalTab) {
    tabContent = activeAdditionalTab.content;
  } else if (effectiveActiveTab === "versions" && versions.length > 0) {
    const onVersion = (entry: VersionEntry) => usersOnVersion(users.users ?? [], versions, entry);
    tabContent = (
      <>
        <p className="stg:mb-1 stg:text-sm stg:text-muted-foreground">
          {users.users !== null && users.users.length > 0
            ? "Newest first. Each version says what changed and which agents are on it. Pick two to compare them."
            : "Newest first. Each version says what changed. Pick two to compare them."}
        </p>
        <VersionTimeline
          entries={versions}
          onEntrySelect={handleVersionSelect}
          onCompare={handleCompare}
          entryLines={(entry) => skillVersionLines(entry, onVersion(entry))}
        />
        <LoadMoreFooter hasMore={versionPages.hasMore} loadMore={versionPages.loadMore} isLoadingMore={versionPages.isLoadingMore} loadMoreError={versionPages.loadMoreError} />
      </>
    );
  } else {
    tabContent = (
      <SkillAnatomy
        skill={skill}
        orgLabel={orgLabel}
        users={users}
        versions={versions}
        current={current}
        canUpload={uploadCheck.allowed}
        agentHref={agentHref}
        renderLink={renderLink}
        teaches={
          status?.artifactStorageKey ? (
            <SkillPackageViewer
              skillId={skillId}
              versionHash={status.versionHash}
              name={meta?.slug ?? ""}
              versionLabel={current !== undefined ? skillVersionName(current) : undefined}
              artifactStorageKey={status.artifactStorageKey}
              users={users.users}
              compareChoices={versions
                .filter((entry) => entry.id !== current?.id)
                .map((entry) => ({ id: entry.id, label: skillVersionName(entry) }))}
              onCompareWith={current !== undefined ? (choice) => handleCompare(choice.id, current.id) : undefined}
              openFile={openFile}
              onOpenFileChange={onOpenFileChange}
              fileHref={fileHref}
            />
          ) : spec?.skillMd ? (
            <SkillContentSection content={spec.skillMd} />
          ) : (
            <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">This version holds no SKILL.md.</p>
          )
        }
      />
    );
  }

  const by = current !== undefined ? versionAuthorName(current) : undefined;
  const headerLine = [
    `${orgSlug !== undefined ? `${orgSlug}/` : ""}${meta?.slug ?? ""}`,
    ...(current !== undefined ? [skillVersionName(current), `updated ${formatDay(current.timestamp)}${by !== undefined ? ` by ${by}` : ""}`] : []),
  ].join(" \u00B7 ");

  return (
    <>
      <ResourceDetailShell
        header={headerMeta}
        headingLevel={headingLevel}
        headerMetaExtra={<span>{headerLine}</span>}
        visibilityControl={visibilityControl}
        primaryAction={headerPrimary}
        actions={mergedActions}
        resource={resourceRef}
        tabs={effectiveTabs}
        activeTab={effectiveTabs ? effectiveActiveTab : undefined}
        onTabChange={effectiveTabs ? effectiveOnTabChange : undefined}
        notice={
          <>
            {effectiveActiveTab !== "versions" && !activeAdditionalTab && (
              <SkillFacts skillMd={spec?.skillMd ?? ""} files={files} users={users} current={current} />
            )}
            {error !== null && <DetailRereadNotice noun={SKILL_NOUN} error={error} retry={refetch} />}
          </>
        }
        tabsAriaLabel="Skill detail sections"
        className={className}
      >
        {tabContent}
      </ResourceDetailShell>
      {access.dialog}
      {skillDelete.dialog}
      <UploadNewVersion
        open={uploading}
        onOpenChange={setUploading}
        org={skill?.metadata?.org ?? org}
        name={skill?.metadata?.name || slug}
        onUploaded={(outcome) => {
          setUploading(false);
          toast.success(outcome.title, { description: outcome.detail });
          refetch();
          versionPages.refetch();
          users.refetch();
        }}
      />
    </>
  );
}

/** The agents on `entry`: each whose way of following lands on it today. */
function usersOnVersion(users: readonly SkillUser[], versions: readonly VersionEntry[], entry: VersionEntry): readonly SkillUser[] {
  return users.filter((user) => followedVersion(user.follow, versions)?.id === entry.id);
}

// ---------------------------------------------------------------------------
// A version's row in the Versions tab
// ---------------------------------------------------------------------------

/**
 * What a version's row adds under its name: that nothing was said about
 * what changed, when the push carried no message, its short hash, and the
 * agents on it ("Variance Reporter: tag stable").
 */
function skillVersionLines(entry: VersionEntry, onIt: readonly SkillUser[]): readonly React.ReactNode[] {
  const lines: React.ReactNode[] = [];
  if (entry.sublabel === undefined) {
    lines.push(<span className="stg:text-sm stg:text-muted-foreground">Nothing said about what changed</span>);
  }
  lines.push(
    <code className="stg:font-mono stg:text-xs stg:text-muted-foreground">{skillVersionShortHash(entry)}</code>,
  );
  if (onIt.length > 0) {
    lines.push(
      <span className="stg:flex stg:flex-wrap stg:gap-1.5" aria-label="Agents on this version">
        {onIt.map((user) => (
          <span key={user.id} className="stg:whitespace-nowrap stg:rounded stg:border stg:border-border stg:px-2 stg:py-0.5 stg:text-xs stg:text-foreground">
            {user.name}: {followOnVersionWords(user.follow)}
          </span>
        ))}
      </span>,
    );
  }
  return lines;
}

// ---------------------------------------------------------------------------
// Skill state → StatusPhase mapping
// ---------------------------------------------------------------------------

function skillStateToPhase(state: SkillState): StatusPhase | undefined {
  switch (state) {
    case SkillState.READY:
      return "ready";
    case SkillState.FAILED:
      return "failed";
    case SkillState.UPLOADING:
      return "pending";
    default:
      return undefined;
  }
}

function skillStateLabel(state: SkillState): string | undefined {
  switch (state) {
    case SkillState.READY:
      return "Ready";
    case SkillState.FAILED:
      return "Failed";
    case SkillState.UPLOADING:
      return "Uploading";
    default:
      return undefined;
  }
}

// ---------------------------------------------------------------------------
// Content section with source/rendered toggle
// ---------------------------------------------------------------------------

type ContentViewMode = "rendered" | "source";

function SkillContentSection({ content }: { readonly content: string }) {
  const [viewMode, setViewMode] = useState<ContentViewMode>("rendered");

  // SKILL.md alone, with no package: its head says so and how to read it.
  return (
    <div className="stg:overflow-hidden stg:rounded-lg stg:border stg:border-border">
      <div className="stg:flex stg:min-h-11 stg:items-center stg:justify-between stg:gap-2 stg:border-b stg:border-border-muted stg:px-4 stg:py-2">
        <span className="stg:font-mono stg:text-xs stg:text-foreground">SKILL.md</span>
        <ContentViewToggle value={viewMode} onChange={setViewMode} />
      </div>
      {viewMode === "rendered" ? (
        <div className="stg:p-4">
          <Markdown remarkPlugins={REMARK_PLUGINS} components={MARKDOWN_COMPONENTS}>
            {stripFrontmatter(content)}
          </Markdown>
        </div>
      ) : (
        <CodeBlock size="sm" className="stg:p-4">
          {content}
        </CodeBlock>
      )}
    </div>
  );
}

function ContentViewToggle({
  value,
  onChange,
}: {
  readonly value: ContentViewMode;
  readonly onChange: (mode: ContentViewMode) => void;
}) {
  return (
    <ChoiceGroup
      aria-label="Content view mode"
      size="xs"
      value={value}
      onChange={onChange}
      options={[
        { value: "rendered", label: "Preview" },
        { value: "source", label: "Source" },
      ]}
    />
  );
}

/** Two versions as an address names them, the older first: by number where both have one, else by day. */
function olderFirst(one: VersionEntry, two: VersionEntry): SkillCompareAddress {
  const oneFirst =
    one.number !== undefined && two.number !== undefined ? one.number <= two.number : one.timestamp.getTime() <= two.timestamp.getTime();
  const [older, newer] = oneFirst ? [one, two] : [two, one];
  return { from: compareRef(older), to: compareRef(newer) };
}

/** How an address names a version: its number, else the start of its hash. */
function compareRef(entry: VersionEntry): string {
  return entry.number !== undefined ? String(entry.number) : entry.id.slice(0, 12);
}

/** The versions an address names, by hash; `null` while either isn't among the versions read. */
export function resolvePair(versions: readonly VersionEntry[], address: SkillCompareAddress): SkillComparePair | null {
  // A number names a version by its number; a longer run, all digits or not,
  // may be the start of a hash (a version saved before versions were numbered).
  const find = (ref: string) =>
    (/^\d+$/.test(ref) ? versions.find((entry) => entry.number === Number(ref)) : undefined) ??
    (ref.length >= 7 ? versions.find((entry) => entry.id.startsWith(ref)) : undefined);
  const from = find(address.from);
  const to = find(address.to);
  return from !== undefined && to !== undefined ? { from: from.id, to: to.id } : null;
}

/** The page's Upload a new version: the uploader in a dialog, knowing the skill, widening while a file's changes are open. */
function UploadNewVersion({
  open,
  onOpenChange,
  org,
  name,
  onUploaded,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly org: string;
  readonly name: string;
  readonly onUploaded: (outcome: SkillUploadOutcome) => void;
}) {
  const [wide, setWide] = useState(false);
  return (
    <DialogShell open={open} onOpenChange={onOpenChange} width={wide ? "4xl" : "2xl"}>
      <DialogHeader title={`Upload a new version of ${name}`} description="Before you confirm, it says which of its agents get the new version." />
      <DialogBody className="stg:pb-5">
        {open && (
          <SkillUploader
            org={org}
            forSkill={name}
            variant="plain"
            onComparingChange={setWide}
            onComplete={(_skill, outcome) => onUploaded(outcome)}
            onCancel={() => onOpenChange(false)}
          />
        )}
      </DialogBody>
    </DialogShell>
  );
}
