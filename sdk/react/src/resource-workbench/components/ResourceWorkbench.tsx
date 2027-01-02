"use client";

import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import type { SearchResult } from "@stigmer/apis/ai/stigmer/search/v1/io_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { cn } from "@stigmer/design-tokens";
import type {
  WorkbenchColumnDef,
  WorkbenchListFn,
  FilterDef,
  FilterValue,
  SortValue,
  BulkAction,
  ViewMode,
} from "../types.js";
import { useResourceCollection } from "../hooks/useResourceCollection.js";
import { useResourceFilters } from "../hooks/useResourceFilters.js";
import { useResourceSelection } from "../hooks/useResourceSelection.js";
import { useViewPreference } from "../hooks/useViewPreference.js";
import { ResourceTable } from "./ResourceTable.js";
import { ResourceCards } from "./ResourceCards.js";
import { ResourceList } from "./ResourceList.js";
import { FilterBar } from "./FilterBar.js";
import { ViewSwitcher } from "./ViewSwitcher.js";
import { BulkActionBar } from "./BulkActionBar.js";
import { ResourceInspector } from "./ResourceInspector.js";
import { EmptyState } from "../../empty-state/index.js";
import { ResourceAvatar } from "./ResourceAvatar.js";
import { useSingleOrg } from "../../server-info.js";
import { ORG_COLUMN_ID } from "../types.js";
import { OrgSlugText } from "../../organization/OrgSlugText.js";
import { Button } from "../../button/Button.js";
import { cardClasses } from "../../internal/surface/Card.js";
import { TextInput } from "../../internal/form/index.js";
import { ErrorMessage } from "../../error/ErrorMessage.js";
import { useIsNarrowerThan } from "../../internal/useIsNarrowerThan.js";

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

/** Props for {@link ResourceWorkbench}. */
export interface ResourceWorkbenchProps<TData = SearchResult> {
  /**
   * Reads one page of resources (`WorkbenchListFn`): the workbench passes
   * the organization, the search box's text, the page size and the page's
   * token. Pass `null` to disable fetching. `createLibraryListFn` builds
   * one for agents, skills and plugins; `createRoutineListFn` for
   * routines.
   */
  readonly listFn: WorkbenchListFn<TData> | null;
  /** Organization id (a slug is also accepted). Pass `null` to disable fetching. */
  readonly org: string | null;

  // --- View configuration ------------------------------------------------

  /** Column definitions for the table view. */
  readonly columns?: readonly WorkbenchColumnDef<TData>[];
  /** Available filter definitions. */
  readonly filterDefs?: readonly FilterDef[];
  /** Available view modes. @default ["table", "cards", "list"] */
  readonly viewModes?: readonly ViewMode[];
  /** Default view mode. @default "table" */
  readonly defaultViewMode?: ViewMode;
  /**
   * localStorage key for persisting view mode preference.
   * Pass `undefined` to disable persistence.
   */
  readonly viewModeStorageKey?: string;

  // --- Rendering slots ---------------------------------------------------

  /**
   * Custom card renderer for card view. Receives the item and its index.
   * When omitted, the workbench falls back to a default card layout.
   */
  readonly renderCard?: (item: TData, index: number) => ReactNode;
  /**
   * Custom row renderer for list view. Receives the item and its index.
   * When omitted, falls back to a default row layout.
   */
  readonly renderRow?: (item: TData, index: number) => ReactNode;
  /** Per-item action renderer (shown in table rows, card corners, list ends). */
  readonly renderItemAction?: (item: TData) => ReactNode;
  /**
   * Inspector content renderer. When provided, clicking an item opens
   * the split-panel inspector with this content. When omitted, the
   * inspector is disabled.
   */
  readonly renderInspector?: (item: TData) => ReactNode;

  // --- Actions -----------------------------------------------------------

  /** Bulk actions available when items are selected. */
  readonly bulkActions?: readonly BulkAction<TData>[];
  /** Called when an item is clicked (navigates to detail, etc.). */
  readonly onItemClick?: (item: TData) => void;

  // --- State & persistence -----------------------------------------------

  /** Initial filter values (e.g. restored from URL on mount). */
  readonly initialFilters?: readonly FilterValue[];
  /** Initial sort (e.g. restored from URL on mount). */
  readonly initialSort?: SortValue | null;
  /** Initial search query (e.g. restored from URL on mount). */
  readonly initialQuery?: string;
  /** Called when any filter/sort/query state changes (for URL sync). */
  readonly onStateChange?: (state: {
    filters: readonly FilterValue[];
    sort: SortValue | null;
    query: string;
  }) => void;

  // --- Selection ---------------------------------------------------------

  /** Enable selection checkboxes and bulk actions. @default false */
  readonly enableSelection?: boolean;
  /** Extracts a unique ID from an item (for selection tracking). */
  readonly getItemId?: (item: TData) => string;

  // --- Refresh -----------------------------------------------------------

  /**
   * Opaque token that forces a background refetch of the list whenever
   * its value changes — the current view stays rendered with a refetch
   * shimmer (no remount flash), and pagination and sort are preserved.
   * Bump it after an out-of-band mutation (applying a manifest, deleting
   * a row) so the change appears without a reload.
   */
  readonly refetchToken?: unknown;

  // --- Empty & error states ----------------------------------------------

  /** Icon for the empty state. */
  readonly emptyIcon?: ReactNode;
  /** Title for the empty state. */
  readonly emptyTitle?: string;
  /** Description for the empty state. */
  readonly emptyDescription?: string;
  /**
   * Custom CTA rendered in the first-use empty state (no items, no
   * active filters). Use this to provide a creation entry point that
   * is visually co-located with the "no resources yet" message.
   *
   * Accepts any ReactNode — typically a `<Link>` or `<button>`.
   */
  readonly emptyAction?: ReactNode;
  /**
   * The first-use empty state whole, in place of the icon, title,
   * description and action: for a list whose empty state teaches more
   * than one line can (what a package holds, the command that adds one).
   */
  readonly emptyContent?: ReactNode;
  /**
   * Called when the user presses "Try again" after the list failed to load.
   * Without it, Try again reads the list again itself.
   */
  readonly onRetry?: () => void;
  /**
   * What the list holds, plural and lowercase ("agents"): named in the
   * failure's sentence ("Couldn't load your agents.") and what it didn't
   * touch ("Nothing about your agents changed; only this list's read
   * failed."), and in a search that matches nothing ("No agents match
   * “ledgr”."). Without it the failure reads "Couldn't load the list." and a
   * search that matches nothing keeps the empty state's own words.
   */
  readonly itemsLabel?: string;
  /**
   * The list's order while nothing is searched, said at the toolbar's end
   * ("Newest first") beside the rows it orders: not while they load, when
   * there are none, or when the list couldn't be read. Only a list whose
   * order is known gives one; a search orders by match, so it goes while
   * the search box holds text.
   */
  readonly orderLabel?: string;
  /**
   * A line over the rows, saying what they are ("3 skills · each line is
   * what an agent that names the skill always sees"): only while there are
   * rows and nothing is searched, since a search's rows are its matches.
   */
  readonly caption?: ReactNode;
  /**
   * A line under the rows or the empty state, once the list is read and
   * nothing is searched: what the list leaves out and where it is ("10 more
   * skills come with 4 plugins").
   */
  readonly footer?: ReactNode;
  /**
   * A search that matches nothing, in the list's own words: its headline for
   * the query ("No agent matches “ledgr”.") and the sentence under it ("Search
   * looks in names and in what each agent does. Check the spelling, or see
   * them all."). Without it, the headline is `itemsLabel`'s and the sentence
   * the empty state's own.
   */
  readonly noMatch?: { readonly title: (query: string) => string; readonly description: string };

  // --- Header action -----------------------------------------------------

  /**
   * Primary action rendered right-aligned in the toolbar, after the
   * view mode switcher. Use this for the workbench's main creation
   * entry point — e.g. a "Create agent" button or link.
   *
   * Accepts any ReactNode so consumers control routing and styling.
   */
  readonly headerAction?: ReactNode;

  // --- Layout ------------------------------------------------------------

  /**
   * Whether the toolbar renders the text-search input. Set `false` for
   * kinds whose list backend has no text search (e.g. routines, which
   * use the direct query instead of the search service) — a search box
   * that silently matches nothing is worse than none. Opt-in, so
   * existing consumers keep the search box.
   * @default true
   */
  readonly searchable?: boolean;
  /** Search input placeholder text. @default "Search\u2026" */
  readonly searchPlaceholder?: string;
  /**
   * The view drawn while the workbench itself is narrower than 640px (its
   * own width, not the window's): a table that compares several columns
   * reads as rows on a phone. The view switcher hides while it applies.
   * Without it, the chosen view is drawn at every width.
   */
  readonly narrowViewMode?: ViewMode;
  /** Accessible label for the workbench region. @default "Resource workbench" */
  readonly "aria-label"?: string;
  /** Additional CSS classes for the root container. */
  readonly className?: string;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

const DEBOUNCE_MS = 300;

/** Below this width of its own (40rem), the workbench draws a host's `narrowViewMode`. */
const NARROW_BELOW_PX = 640;

/**
 * Full-featured resource collection workbench that composes headless
 * hooks and focused view components into a complete browsing experience.
 *
 * Provides:
 * - Toolbar with search input, filter chips, and view mode switcher
 * - Three view modes: table, cards, and compact list
 * - Row/card selection with bulk action bar
 * - Optional split-panel inspector for item previews
 * - Empty, loading, and error states
 * - Pagination
 *
 * The workbench is the "drop-in" tier of the resource collection
 * architecture. Platform builders who want more control use the
 * individual hooks and view components directly.
 *
 * @example
 * ```tsx
 * import { ApiResourceKind } from "@stigmer/client";
 *
 * function AgentsPage({ onOpen }: { onOpen: (href: string) => void }) {
 *   const stigmer = useStigmer();
 *   const listFn = useMemo(() => createLibraryListFn(stigmer, ApiResourceKind.agent), [stigmer]);
 *   return (
 *     <ResourceWorkbench
 *       listFn={listFn}
 *       org="acme"
 *       onItemClick={(item) => onOpen(`/agents/${item.slug}`)}
 *       emptyTitle="No agents yet"
 *       emptyDescription="Create an agent to get started."
 *     />
 *   );
 * }
 * ```
 */
export function ResourceWorkbench<TData = SearchResult>({
  listFn,
  org,
  columns = [],
  filterDefs = [],
  viewModes = ["table", "cards", "list"],
  defaultViewMode = "table",
  viewModeStorageKey,
  renderCard,
  renderRow,
  renderItemAction,
  renderInspector,
  bulkActions = [],
  onItemClick,
  initialFilters,
  initialSort,
  initialQuery,
  onStateChange,
  enableSelection = false,
  getItemId = defaultGetId as (item: TData) => string,
  refetchToken,
  emptyIcon,
  emptyTitle,
  emptyDescription,
  emptyAction,
  onRetry,
  itemsLabel,
  orderLabel,
  caption,
  footer,
  emptyContent,
  noMatch,
  headerAction,
  searchable = true,
  searchPlaceholder = "Search\u2026",
  narrowViewMode,
  "aria-label": ariaLabel = "Resource workbench",
  className,
}: ResourceWorkbenchProps<TData>) {
  // --- View preference ---------------------------------------------------
  const { viewMode: chosenViewMode, setViewMode } = useViewPreference(
    viewModeStorageKey,
    defaultViewMode,
  );
  // Under 640px of its own width a host's narrow view replaces the chosen one.
  const rootRef = useRef<HTMLDivElement>(null);
  const narrow = useIsNarrowerThan(rootRef, NARROW_BELOW_PX);
  const useNarrowView = narrow && narrowViewMode !== undefined;
  const viewMode = useNarrowView ? narrowViewMode : chosenViewMode;

  // --- Filter/sort/query state -------------------------------------------
  const filtersHook = useResourceFilters({
    filterDefs,
    initialFilters,
    initialSort,
    initialQuery,
    onStateChange,
    queryDebounceMs: DEBOUNCE_MS,
  });

  // --- Columns -----------------------------------------------------------
  // A server that holds one organization never names it: its organization
  // column goes (ORG_COLUMN_ID), and stays out until the server has said
  // which it is rather than flashing in and out.
  const singleOrg = useSingleOrg();
  const shownColumns = useMemo(
    () =>
      singleOrg !== false
        ? columns.filter((column) => column.id !== ORG_COLUMN_ID)
        : columns,
    [columns, singleOrg],
  );

  // --- Collection data ---------------------------------------------------
  const collection = useResourceCollection<TData>({
    listFn,
    org,
    query: filtersHook.debouncedQuery,
    sort: filtersHook.sort,
    onSortChange: filtersHook.setSort,
    columns: shownColumns as WorkbenchColumnDef<TData>[],
    enableSelection,
    getItemId,
    refetchToken,
  });

  // --- Selection ---------------------------------------------------------
  const selection = useResourceSelection(collection.items, getItemId);

  // --- Inspector ---------------------------------------------------------
  const [inspectedItem, setInspectedItem] = useState<TData | null>(null);
  const inspectorEnabled = !!renderInspector;

  // --- Clear search: the zero-results act empties the search and every filter.
  const { setQuery, clearFilters } = filtersHook;
  const clearSearch = useCallback(() => {
    setQuery("");
    clearFilters();
  }, [setQuery, clearFilters]);

  const handleItemClick = useCallback(
    (item: TData) => {
      if (inspectorEnabled) {
        setInspectedItem(item);
      }
      onItemClick?.(item);
    },
    [inspectorEnabled, onItemClick],
  );

  // --- Content resolution ------------------------------------------------
  const showSkeletons = collection.isLoading && collection.items.length === 0;
  const showError = !!collection.error && !collection.isLoading;
  const showEmpty =
    !collection.isLoading && !collection.error && collection.items.length === 0;
  const showContent = collection.items.length > 0;
  // Nothing searched, in the box or in the rows: a cleared search's rows stay
  // its matches until the delayed search catches up.
  const unsearched = filtersHook.query.trim() === "" && !filtersHook.debouncedQuery;
  // A page that couldn't be read offers its own way back, so the pager goes with its rows.
  const showPagination = (collection.hasNextPage || collection.hasPreviousPage) && !showError;

  // --- Selected IDs as Set for cards/list views --------------------------
  const selectedIdSet = selection.selectedIds;

  return (
    <div
      ref={rootRef}
      aria-label={ariaLabel}
      // Its own size container: the toolbar, the grid and the rows lay out by
      // the room the list has, so a panel docked beside it narrows them.
      className={cn("stg:@container/workbench stg:flex stg:w-full stg:flex-col stg:gap-3", className)}
    >
      {/* --- Toolbar: search + filters + view switcher; none when it would hold nothing --- */}
      {(searchable || (viewModes.length > 1 && !useNarrowView) || (headerAction != null && headerAction !== false) || orderLabel !== undefined) && (
        <div className="stg:flex stg:flex-wrap stg:items-center stg:gap-2">
          {searchable ? (
            <div className="stg:relative stg:min-w-0 stg:flex-1 stg:@min-[37rem]/workbench:max-w-80">
              <SearchIcon className="stg:pointer-events-none stg:absolute stg:left-2.5 stg:top-1/2 stg:h-3.5 stg:w-3.5 stg:-translate-y-1/2 stg:text-muted-foreground-subtle" />
              <TextInput
                type="text"
                value={filtersHook.query}
                onChange={(e) => filtersHook.setQuery(e.target.value)}
                placeholder={searchPlaceholder}
                aria-label={searchPlaceholder}
                className="stg:w-full stg:pl-8"
              />
            </div>
          ) : (
            // Spacer keeps the view switcher / header action right-aligned,
            // matching the searchable layout.
            <div className="stg:flex-1" aria-hidden="true" />
          )}
          {searchable && <div className="stg:flex-1" aria-hidden="true" />}
          {viewModes.length > 1 && !useNarrowView && (
            <ViewSwitcher
              value={viewMode}
              onChange={setViewMode}
              modes={viewModes}
            />
          )}
          {orderLabel !== undefined && showContent && !showError && filtersHook.query.trim() === "" && (
            <span className="stg:text-xs stg:text-muted-foreground">{orderLabel}</span>
          )}
          {headerAction}
        </div>
      )}

      {/* --- Active filter chips --- */}
      <FilterBar
        filters={filtersHook.filters}
        filterDefs={filterDefs}
        onRemoveFilter={filtersHook.removeFilter}
        onClearAll={filtersHook.clearFilters}
      />

      {caption != null && caption !== false && showContent && !showError && unsearched && (
        <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">{caption}</p>
      )}

      {/* --- Main content area with optional inspector --- */}
      <div className="stg:flex stg:min-h-0 stg:flex-1">
        <div
          className={cn(
            "stg:min-w-0 stg:flex-1",
            collection.isRefetching &&
              "stg:pointer-events-none stg:opacity-60 stg:transition-opacity",
          )}
        >
          {showSkeletons && <SkeletonPlaceholder viewMode={viewMode} />}

          {showError && (
            <ListFailure
              error={collection.error}
              pageNumber={collection.pageNumber}
              itemsLabel={itemsLabel}
              retry={onRetry ?? collection.refetch}
              firstPage={collection.firstPage}
            />
          )}

          {showEmpty &&
            (filtersHook.hasActiveFilters || filtersHook.debouncedQuery ? (
              <EmptyState
                variant="zero-results"
                size="inline"
                className={cardClasses({ flush: true })}
                query={filtersHook.query.trim() || undefined}
                title={
                  filtersHook.query.trim() === ""
                    ? undefined
                    : noMatch !== undefined
                      ? noMatch.title(filtersHook.query.trim())
                      : itemsLabel !== undefined
                        ? `No ${itemsLabel} match \u201c${filtersHook.query.trim()}\u201d.`
                        : undefined
                }
                description={noMatch !== undefined && filtersHook.query.trim() !== "" ? noMatch.description : undefined}
                action={{ label: "Clear search", onClick: clearSearch }}
              />
            ) : emptyContent != null && emptyContent !== false ? (
              emptyContent
            ) : (
              <EmptyState
                variant="first-use"
                icon={emptyIcon}
                title={emptyTitle}
                description={emptyDescription}
              >
                {emptyAction}
              </EmptyState>
            ))}

          {showContent && viewMode === "table" && collection.table && (
            <ResourceTable
              table={collection.table}
              enableSelection={enableSelection}
              renderRowAction={renderItemAction}
              onRowClick={handleItemClick}
            />
          )}

          {showContent && viewMode === "cards" && (
            <ResourceCards
              items={collection.items}
              renderCard={
                renderCard ??
                ((item) => <DefaultCardContent item={item as unknown as SearchResult} />)
              }
              enableSelection={enableSelection}
              selectedIds={selectedIdSet}
              onToggleSelection={selection.toggleItem}
              getItemId={getItemId}
              renderCardAction={renderItemAction}
              onCardClick={handleItemClick}
            />
          )}

          {showContent && viewMode === "list" && (
            <ResourceList
              items={collection.items}
              renderRow={
                renderRow ??
                ((item) => <DefaultRowContent item={item as unknown as SearchResult} />)
              }
              enableSelection={enableSelection}
              selectedIds={selectedIdSet}
              onToggleSelection={selection.toggleItem}
              getItemId={getItemId}
              renderRowAction={renderItemAction}
              onRowClick={handleItemClick}
            />
          )}

          {showPagination && (
            <PaginationBar
              pageNumber={collection.pageNumber}
              hasPreviousPage={collection.hasPreviousPage}
              hasNextPage={collection.hasNextPage}
              onPreviousPage={collection.previousPage}
              onNextPage={collection.nextPage}
            />
          )}

          {footer != null && footer !== false && !showSkeletons && !showError && unsearched && (
            <div className="stg:mt-3 stg:text-xs stg:text-muted-foreground">{footer}</div>
          )}
        </div>

        {/* --- Inspector panel --- */}
        {inspectorEnabled && (
          <ResourceInspector
            open={inspectedItem !== null}
            onClose={() => setInspectedItem(null)}
          >
            {inspectedItem && renderInspector!(inspectedItem)}
          </ResourceInspector>
        )}
      </div>

      {/* --- Bulk action bar --- */}
      {enableSelection && selection.hasSelection && (
        <BulkActionBar
          selectedCount={selection.selectedCount}
          selectedItems={selection.selectedItems}
          actions={bulkActions}
          onCancel={selection.clearSelection}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function defaultGetId(item: unknown): string {
  const r = item as Record<string, unknown>;
  if (typeof r.id === "string") return r.id;
  if (typeof r.slug === "string") return r.slug;
  return "";
}

function DefaultCardContent({ item }: { readonly item: SearchResult }) {
  const isSkill = item.kind === ApiResourceKind.skill;
  return (
    <div className="stg:flex stg:items-start stg:gap-3">
      <ResourceAvatar
        name={item.name || item.slug}
        slug={item.slug}
        iconUrl={item.iconUrl || undefined}
        hidden={isSkill}
      />
      <div className="stg:min-w-0 stg:flex-1">
        <span className="stg:text-sm stg:font-medium stg:text-foreground">
          {item.name || item.slug}
        </span>
        {item.org && (
          <OrgSlugText orgId={item.org} className="stg:block stg:text-xs stg:text-muted-foreground" />
        )}
        {item.description && (
          <p className="stg:mt-0.5 stg:line-clamp-2 stg:text-xs stg:text-muted-foreground">
            {item.description}
          </p>
        )}
      </div>
    </div>
  );
}

function DefaultRowContent({ item }: { readonly item: SearchResult }) {
  const isSkill = item.kind === ApiResourceKind.skill;
  return (
    <div className="stg:flex stg:items-center stg:gap-2">
      <ResourceAvatar
        name={item.name || item.slug}
        slug={item.slug}
        iconUrl={item.iconUrl || undefined}
        hidden={isSkill}
        size="sm"
      />
      <span className="stg:text-sm stg:font-medium stg:text-foreground">
        {item.name || item.slug}
      </span>
      {item.org && (
        <OrgSlugText orgId={item.org} className="stg:text-xs stg:text-muted-foreground" />
      )}
      {item.description && (
        <>
          <span className="stg:text-muted-foreground-subtle" aria-hidden="true">
            {"\u00B7"}
          </span>
          <span className="stg:truncate stg:text-xs stg:text-muted-foreground">
            {item.description}
          </span>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Skeleton placeholder
// ---------------------------------------------------------------------------

function SkeletonPlaceholder({
  viewMode,
}: {
  readonly viewMode: ViewMode;
}) {
  if (viewMode === "cards") {
    return (
      <div
        className="stg:grid stg:grid-cols-1 stg:gap-3 stg:@min-[37rem]/workbench:grid-cols-2 stg:@min-[61rem]/workbench:grid-cols-3"
        aria-busy="true"
      >
        {Array.from({ length: 6 }, (_, i) => (
          <div
            key={i}
            className={cn(cardClasses(), "stg:flex stg:flex-col stg:gap-3")}
            aria-hidden="true"
          >
            <div className="stg:h-4 stg:w-3/5 stg:animate-pulse stg:rounded stg:bg-muted" />
            <div className="stg:h-3 stg:w-2/5 stg:animate-pulse stg:rounded stg:bg-muted" />
            <div className="stg:h-3 stg:w-full stg:animate-pulse stg:rounded stg:bg-muted" />
          </div>
        ))}
      </div>
    );
  }

  // The rows' own shape (LibraryRow): the picture's box, the name and its
  // line, and the time at the end, so nothing moves when the rows arrive.
  return (
    <div aria-busy="true" className={cn(cardClasses({ flush: true }), "stg:divide-y stg:divide-border-muted")}>
      {Array.from({ length: 6 }, (_, i) => (
        <div
          key={i}
          className="stg:flex stg:items-center stg:gap-3 stg:px-3.5 stg:py-2.5"
          aria-hidden="true"
        >
          <div className="stg:flex stg:size-8 stg:shrink-0 stg:items-center stg:justify-center stg:rounded-lg stg:border stg:border-border">
            <div className="stg:size-3.5 stg:animate-pulse stg:rounded-sm stg:bg-muted" />
          </div>
          <div className="stg:flex stg:min-w-0 stg:flex-1 stg:flex-col stg:gap-1.5">
            <div
              className="stg:h-3 stg:animate-pulse stg:rounded stg:bg-muted"
              style={{ width: `${18 + ((i * 7) % 12)}%` }}
            />
            <div
              className="stg:h-2.5 stg:animate-pulse stg:rounded stg:bg-muted"
              style={{ width: `${34 + ((i * 11) % 20)}%` }}
            />
          </div>
          <div className="stg:hidden stg:h-2.5 stg:w-40 stg:animate-pulse stg:rounded stg:bg-muted stg:@min-[37rem]/workbench:block" />
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// A page that couldn't be read
// ---------------------------------------------------------------------------

/**
 * The list's failure: which page couldn't be read, what it didn't touch,
 * and what to do. Only the shown page is held, so a later page that fails
 * has no rows to show; page 1 is one press away.
 */
function ListFailure({
  error,
  pageNumber,
  itemsLabel,
  retry,
  firstPage,
}: {
  readonly error: Error | null;
  readonly pageNumber: number;
  readonly itemsLabel?: string;
  readonly retry: () => void;
  readonly firstPage: () => void;
}) {
  const laterPage = pageNumber > 1;
  const title = laterPage
    ? `Couldn't load page ${pageNumber}.`
    : itemsLabel !== undefined
      ? `Couldn't load your ${itemsLabel}.`
      : "Couldn't load the list.";
  const comfort =
    itemsLabel === undefined
      ? undefined
      : laterPage
        ? `Nothing about your ${itemsLabel} changed. Page 1 is still there.`
        : `Nothing about your ${itemsLabel} changed; only this list's read failed.`;
  return (
    <ErrorMessage
      error={error}
      title={title}
      comfort={comfort}
      retry={retry}
      link={laterPage ? { label: "Back to page 1", onClick: firstPage } : undefined}
    />
  );
}

// ---------------------------------------------------------------------------
// Pagination
// ---------------------------------------------------------------------------

/**
 * Next and previous over a list that pages by token: it says which page is
 * shown and whether another follows, never "of N" or a result count, since
 * a list carries no total.
 */
function PaginationBar({
  pageNumber,
  hasPreviousPage,
  hasNextPage,
  onPreviousPage,
  onNextPage,
}: {
  readonly pageNumber: number;
  readonly hasPreviousPage: boolean;
  readonly hasNextPage: boolean;
  readonly onPreviousPage: () => void;
  readonly onNextPage: () => void;
}) {
  return (
    <nav
      aria-label="Pagination"
      className="stg:flex stg:items-center stg:justify-end stg:pt-3"
    >
      <div className="stg:flex stg:items-center stg:gap-2">
        <Button variant="outline" size="xs" onClick={onPreviousPage} disabled={!hasPreviousPage}>
          Previous
        </Button>
        <span className="stg:text-sm stg:text-foreground">Page {pageNumber}</span>
        <Button variant="outline" size="xs" onClick={onNextPage} disabled={!hasNextPage}>
          Next
        </Button>
      </div>
    </nav>
  );
}

// ---------------------------------------------------------------------------
// Icons
// ---------------------------------------------------------------------------

function SearchIcon({ className }: { readonly className?: string }) {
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
      <circle cx="6.5" cy="6.5" r="4.5" />
      <path d="m10 10 4 4" />
    </svg>
  );
}
