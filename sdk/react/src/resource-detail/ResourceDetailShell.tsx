"use client";

import { cn } from "@stigmer/design-tokens";
import { StatusBadge } from "../status/StatusBadge.js";
import { Tabs } from "../tabs/Tabs.js";
import { ResourceActionBar } from "./ResourceActionBar.js";
import type { ResourceDetailShellProps } from "./types.js";
import { useKnownOrgSlug } from "../organization/useOrgRefs.js";
import { SectionHeadingLevelContext } from "./headingLevel.js";
import { formatDate } from "../internal/format-date.js";

/**
 * Shared layout shell for resource detail pages.
 *
 * Renders a standardized header (icon, name, org, timestamps, status,
 * visibility control) or the kind's own `identity`, an action bar (primary
 * button + kebab overflow, each act offered only on the server's yes for
 * the `requires` it declares on `resource`), optional tabs, and a content
 * area — all themed via `--stgm-*` tokens.
 *
 * The shell receives pre-fetched data via props. It does
 * NOT own data fetching — resource-specific hooks (`useAgent`, `useSkill`,
 * etc.) handle that. The shell is a layout + behavior coordinator, not
 * a data-fetching component.
 *
 * Zero Console dependencies — safe for platform builder embedding.
 *
 * @example
 * ```tsx
 * function AgentPage({ slug, onEdit }: { slug: string; onEdit: () => void }) {
 *   const { agent } = useAgent("acme", slug);
 *   if (!agent?.metadata) return <p>Loading…</p>;
 *   const { name, id, org } = agent.metadata;
 *   return (
 *     <ResourceDetailShell
 *       header={{ name, id, org, slug: agent.metadata.slug, description: agent.spec?.description }}
 *       primaryAction={{ id: "edit", label: "Edit", onAction: onEdit }}
 *     >
 *       <p>{agent.spec?.description}</p>
 *     </ResourceDetailShell>
 *   );
 * }
 * ```
 */
export function ResourceDetailShell({
  header,
  visibilityControl,
  headerMetaExtra,
  headerBanner,
  identity,
  notice,
  primaryAction,
  actions,
  resource,
  tabs,
  activeTab,
  onTabChange,
  tabsAriaLabel,
  headingLevel = 2,
  children,
  className,
}: ResourceDetailShellProps) {
  const hasTabs = tabs != null && tabs.length > 0;

  return (
    // A section's title sits one level under the page's title.
    <SectionHeadingLevelContext.Provider value={headingLevel === 1 ? 2 : 3}>
    {/* Its own size container: the page's parts lay out by the room it has,
        so a panel docked beside the page narrows them as a window would. */}
    <div className={cn("stg:@container/detail stg:flex stg:w-full stg:flex-col stg:gap-6", className)}>
      {headerBanner}

      {/* Header + Action bar row */}
      {/* Side by side from the small breakpoint; on a phone the acts sit under the identity, never over the name. */}
      <div className="stg:flex stg:flex-col stg:gap-4 stg:@min-[37rem]/detail:flex-row stg:@min-[37rem]/detail:items-start stg:@min-[37rem]/detail:justify-between">
        {identity ?? (
          <Header
            header={header}
            visibilityControl={visibilityControl}
            metaExtra={headerMetaExtra}
            headingLevel={headingLevel}
          />
        )}
        <ResourceActionBar
          primaryAction={primaryAction}
          actions={actions}
          resource={resource}
          className="stg:shrink-0"
        />
      </div>

      {notice}

      {/* Tabs + content or plain content */}
      {hasTabs && activeTab && onTabChange ? (
        <Tabs
          tabs={tabs}
          activeTab={activeTab}
          onTabChange={onTabChange}
          aria-label={tabsAriaLabel}
        >
          {children}
        </Tabs>
      ) : (
        children
      )}
    </div>
    </SectionHeadingLevelContext.Provider>
  );
}

// ---------------------------------------------------------------------------
// Header
// ---------------------------------------------------------------------------

function Header({
  header,
  visibilityControl,
  metaExtra,
  headingLevel,
}: {
  readonly headingLevel: 1 | 2;
  readonly header: ResourceDetailShellProps["header"];
  readonly visibilityControl?: ResourceDetailShellProps["visibilityControl"];
  readonly metaExtra?: ResourceDetailShellProps["headerMetaExtra"];
}) {
  const {
    name,
    nameElement,
    org,
    slug,
    qualifiedSlug,
    description,
    iconUrl,
    icon,
    createdAt,
    updatedAt,
    status,
    statusLabel,
  } = header;

  const showSlug = slug && slug !== name && !qualifiedSlug;
  const Heading = headingLevel === 1 ? "h1" : "h2";
  // An organization the viewer can't name is left out, never written as its id.
  const orgSlug = useKnownOrgSlug()(org ?? "");

  return (
    // The icon and the name share one row; the facts line and the
    // description start at the header's edge, under the icon (the drawn
    // detail header, the owner's look at the console's parts).
    <div className="stg:min-w-0">
      <div className="stg:flex stg:min-w-0 stg:items-start stg:gap-3">
        {iconUrl ? (
          <img
            src={iconUrl}
            alt=""
            className="stg:mt-0.5 stg:size-8 stg:shrink-0 stg:rounded stg:object-cover"
          />
        ) : icon ? (
          <span className="stg:mt-1 stg:shrink-0">{icon}</span>
        ) : null}
        <div className="stg:min-w-0 stg:flex-1">
          {/* The name is never cut: on a narrow screen the pills wrap below it. */}
          <div className="stg:flex stg:flex-wrap stg:items-center stg:gap-x-2 stg:gap-y-1">
            {nameElement ?? (
              <Heading className="stg:m-0 stg:min-w-0 stg:break-words stg:text-xl stg:font-semibold stg:text-foreground">
                {name}
              </Heading>
            )}
            {showSlug && (
              <code className="stg:shrink-0 stg:rounded stg:bg-muted stg:px-1.5 stg:py-0.5 stg:text-xs stg:font-medium stg:text-muted-foreground">
                {slug}
              </code>
            )}
            {status && (
              <StatusBadge
                phase={status}
                label={statusLabel}
              />
            )}
            {visibilityControl}
          </div>
          {qualifiedSlug && (
            <span className="stg:mt-0.5 stg:block stg:truncate stg:font-mono stg:text-xs stg:text-muted-foreground">
              {qualifiedSlug}
            </span>
          )}
        </div>
      </div>
      <div className="stg:mt-1 stg:flex stg:flex-wrap stg:items-center stg:gap-x-1.5 stg:text-xs stg:text-muted-foreground">
        {orgSlug !== undefined && <span>{orgSlug}</span>}
        {metaExtra}
        {createdAt && (
          <>
            {(orgSlug !== undefined || metaExtra) && <Dot />}
            <span>Created {formatDate(createdAt)}</span>
          </>
        )}
        {updatedAt && (
          <>
            {(orgSlug !== undefined || metaExtra || createdAt) && <Dot />}
            <span>Updated {formatDate(updatedAt)}</span>
          </>
        )}
      </div>
      {description && (
        <p className="stg:mt-2 stg:text-sm stg:text-muted-foreground">{description}</p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------

function Dot() {
  return (
    <span className="stg:shrink-0" aria-hidden="true">
      {"\u00B7"}
    </span>
  );
}
