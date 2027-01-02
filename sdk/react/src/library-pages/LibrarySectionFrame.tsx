"use client";

// What every Library list section shares: the page header (the kind's name,
// what it is for, its acts) above the section's list; the row a kind you open
// draws (its icon, name, tags, one line and when it last changed, or, for the
// agents list, who made it and when, its main act and its menu); the row's
// acts, each offered only when the server allows it (Start session where the
// host offers it, Copy slug always, Delete only on the server's yes for that
// row); and the three columns a kind listed through search shows in a table.
// Each section is then its own kind's words and acts, not a copy of this.

import { anchorLink, type RenderLink } from "../button/LinkButton.js";
import { isPlainClick, type LibraryResourceRef } from "./navigation.js";
import { useCallback, useReducer, type ReactNode } from "react";
import { Copy, MessageCircle, Trash2 } from "lucide-react";
import { timestampDate, type Timestamp } from "@bufbuild/protobuf/wkt";
import { ResourceActionBar } from "../resource-detail/ResourceActionBar.js";
import type { DetailAction } from "../resource-detail/types.js";
import type { PermissionCheckResource } from "../grant/useCheckPermission.js";
import { Tag } from "../internal/surface/Tag.js";
import { formatRelativeTime } from "../activity/format-relative-time.js";
import { formatTimeAgo } from "../internal/format-date.js";
import { ApiResourceVisibility } from "@stigmer/apis/ai/stigmer/commons/apiresource/enum_pb";
import { visibilityLabel } from "../library/visibilityLevels.js";
import type { SearchResult } from "@stigmer/apis/ai/stigmer/search/v1/io_pb";
import { PageHeader } from "../page/PageHeader.js";
import { OrgSlugText } from "../organization/OrgSlugText.js";
import { toast } from "../feedback/toast.js";
import type { WorkbenchColumnDef } from "../resource-workbench/types.js";

/** Props for {@link LibrarySectionFrame}. */
export interface LibrarySectionFrameProps {
  /** The kind's name, the page's heading. */
  readonly title: string;
  /** One line on what the kind is for. */
  readonly description?: ReactNode;
  /** The page's acts, at the right of the title. */
  readonly actions?: ReactNode;
  /** The section's list and its dialogs. */
  readonly children: ReactNode;
}

/** A Library list page: its header, then its list. */
export function LibrarySectionFrame({ title, description, actions, children }: LibrarySectionFrameProps) {
  return (
    <>
      <PageHeader className="stg:mb-6" headingLevel={1} title={title} description={description} actions={actions} />
      {children}
    </>
  );
}

/** Open in place like the rest of the row, keeping the host's link for a new tab. */
export function libraryNameLink(
  { kind, org, slug }: LibraryResourceRef,
  children: ReactNode,
  open: () => void,
  renderLink: RenderLink = anchorLink,
) {
  if (!org || !slug) return children;
  // Capture before the host router handles the link. The console's overlay
  // keeps the list mounted so Back restores the search and scroll position.
  return (
    <span
      onClickCapture={(e) => {
        if (e.defaultPrevented || !isPlainClick(e)) return;
        e.preventDefault();
        open();
      }}
    >
      {renderLink({
        href: `/library/${kind}/${encodeURIComponent(org)}/${encodeURIComponent(slug)}`,
        className: "stg:hover:underline stg:focus-visible:underline",
        children,
      })}
    </span>
  );
}

/** Both the table and ColumnsAsRow read the name from this cell. */
export function withNameControl<T>(
  columns: WorkbenchColumnDef<T>[],
  control: (item: T, name: ReactNode) => ReactNode,
): WorkbenchColumnDef<T>[] {
  return columns.map((column) => column.id === "name"
    ? { ...column, cell: (item: T) => control(item, column.cell(item)) }
    : column);
}

/** Who made a row's thing and when, for {@link LibraryRow}'s made line. */
export interface LibraryRowMade {
  /** The maker as people know them; "" when the account is gone. */
  readonly by: string;
  /** When it was made; unset (seconds 0) says nothing. */
  readonly at: Timestamp | undefined;
}

/** Props for {@link LibraryRow}. */
export interface LibraryRowProps {
  /** The kind's icon, or the thing's own picture, drawn in a 32px square before the name. */
  readonly icon: ReactNode;
  /** What the thing is called. */
  readonly name: ReactNode;
  /** Tags beside the name: who can see it when that is not the whole organization, its network. */
  readonly tags?: readonly string[];
  /** One line on what it is. */
  readonly description?: string;
  /** When it last changed, drawn at the row's end ("2h", "Jul 12"); nothing when absent or unset. Not read with `made`. */
  readonly changedAt?: Timestamp;
  /** Who made it and when, drawn at the row's end in place of `changedAt` ("Made by Ada Lovelace, 3 days ago"). */
  readonly made?: LibraryRowMade;
  /** The row's main act (Start session), between the text and the made line; the caller sets when it shows. */
  readonly act?: ReactNode;
  /** The row's menu ({@link LibraryRowActions}), at its end, inside the row so the phone's shape can set it on the first line. */
  readonly menu?: ReactNode;
}

const ROW_FACE =
  "stg:grid stg:size-8 stg:shrink-0 stg:place-items-center stg:overflow-hidden stg:rounded-lg stg:border stg:border-border stg:bg-card stg:text-muted-foreground stg:[&_svg]:size-4";

/** "Made by Ada Lovelace, 3 days ago", "Made 3 days ago" with no maker, "" with no day. */
export function madeLine({ by, at }: LibraryRowMade, now?: Date): string {
  // An item that carries no creation time (seconds 0) says nothing rather than 1970.
  if (at === undefined || at.seconds <= 0) return "";
  const when = formatTimeAgo(timestampDate(at), now);
  return by === "" ? `Made ${when}` : `Made by ${by}, ${when}`;
}

/**
 * One row of a Library list you open: its icon, name and tags, one line under
 * them, and when it last changed.
 *
 * With `made`, `act` or `menu` it is the agents list's row, in two shapes:
 * from the `sm` width up one line (face, text, act, made line, menu); below
 * it the face, the text (its line wrapping to two) and the menu, then the
 * made line under the text, then the act.
 */
export function LibraryRow({ icon, name, tags = [], description, changedAt, made, act, menu }: LibraryRowProps) {
  const nameLine = (
    // A tag the name leaves no room for goes under it, so a narrow row keeps the whole name.
    <span className="stg:flex stg:min-w-0 stg:flex-wrap stg:items-center stg:gap-x-2 stg:gap-y-0.5">
      <span className="stg:max-w-full stg:truncate stg:font-medium stg:text-foreground">{name}</span>
      {tags.map((tag) => (
        <Tag key={tag}>{tag}</Tag>
      ))}
    </span>
  );
  if (made !== undefined || act !== undefined || menu !== undefined) {
    const line = made === undefined ? "" : madeLine(made);
    return (
      <div className="stg:grid stg:min-w-0 stg:grid-cols-[2rem_minmax(0,1fr)_auto] stg:items-start stg:gap-x-3 stg:gap-y-1 stg:@min-[37rem]/workbench:flex stg:@min-[37rem]/workbench:items-center">
        <span aria-hidden="true" className={ROW_FACE}>
          {icon}
        </span>
        <div className="stg:flex stg:min-w-0 stg:flex-1 stg:flex-col">
          {nameLine}
          {description && <span className="stg:line-clamp-2 stg:text-xs stg:text-muted-foreground stg:@min-[37rem]/workbench:line-clamp-1">{description}</span>}
        </div>
        {act !== undefined && <span className="stg:col-span-2 stg:col-start-2 stg:row-start-3 stg:mt-1 stg:justify-self-start stg:@min-[37rem]/workbench:mt-0">{act}</span>}
        {line !== "" && (
          <span className="stg:col-span-2 stg:col-start-2 stg:row-start-2 stg:text-xs stg:text-muted-foreground stg:@min-[37rem]/workbench:shrink-0">{line}</span>
        )}
        {menu !== undefined && <span className="stg:col-start-3 stg:row-start-1">{menu}</span>}
      </div>
    );
  }
  return (
    <div className="stg:flex stg:min-w-0 stg:items-center stg:gap-3">
      <span aria-hidden="true" className={ROW_FACE}>
        {icon}
      </span>
      <div className="stg:flex stg:min-w-0 stg:flex-1 stg:flex-col">
        {nameLine}
        {description && <span className="stg:truncate stg:text-xs stg:text-muted-foreground">{description}</span>}
      </div>
      {/* An item that carries no change time (seconds 0) says nothing rather than 1970. */}
      {changedAt && changedAt.seconds > 0 && (
        <span className="stg:shrink-0 stg:text-xs stg:tabular-nums stg:text-muted-foreground">
          {formatRelativeTime(timestampDate(changedAt))}
        </span>
      )}
    </div>
  );
}

/** Props for {@link LibraryRowActions}. */
export interface LibraryRowActionsProps {
  /** The row's resource, which Delete's permission is asked on. */
  readonly resource: PermissionCheckResource;
  /** The row's name, for the menu's accessible name ("Actions for linear"). */
  readonly name: string;
  /** Opens a new session with the row's agent chosen; drawn first, only when given. */
  readonly onStartSession?: () => void;
  /** Copies the row's reference. */
  readonly onCopySlug: () => void;
  /** Deletes the row after its confirmation; offered only on the server's yes for `can_delete`. */
  readonly onDelete?: () => void;
  /** The destructive act's word. @default "Delete" */
  readonly deleteLabel?: string;
}

/**
 * A Library row's acts behind one icon button: Start session first where the
 * host offers it, Copy slug always, and Delete only when the server answered
 * yes for this row (asked once per row, fail closed), so a person is never
 * offered an act the server refuses.
 */
export function LibraryRowActions({ resource, name, onStartSession, onCopySlug, onDelete, deleteLabel = "Delete" }: LibraryRowActionsProps) {
  const actions: DetailAction[] = [];
  if (onStartSession) {
    actions.push({ id: "start-session", label: "Start session", icon: <MessageCircle className="stg:size-4" />, group: "row", onAction: onStartSession });
  }
  actions.push({ id: "copy-slug", label: "Copy slug", icon: <Copy className="stg:size-4" />, group: "row", onAction: onCopySlug });
  if (onDelete) {
    actions.push({
      id: "delete",
      label: deleteLabel,
      icon: <Trash2 className="stg:size-4" />,
      variant: "destructive",
      group: "danger",
      requires: "can_delete",
      onAction: onDelete,
    });
  }
  return (
    <div onClick={(e) => e.stopPropagation()}>
      <ResourceActionBar resource={resource} menuLabel={`Actions for ${name}`} actions={actions} />
    </div>
  );
}

/** Props for {@link ColumnsAsRow}. */
export interface ColumnsAsRowProps<TData> {
  /** The table's columns: the first is the row's name; the rest read as one line under it. */
  readonly columns: readonly WorkbenchColumnDef<TData>[];
  /** The row's item. */
  readonly item: TData;
  /** Columns drawn beside the name rather than under it (a state pill). */
  readonly besideName?: readonly string[];
  /** The kind's icon, drawn in a 32px square before the name. */
  readonly icon: ReactNode;
}

/**
 * A table's row read as a list row, for a table that compares columns on a
 * phone: its first column as the name, chosen columns beside it, the rest
 * as one line under it, dots between.
 */
export function ColumnsAsRow<TData>({ columns, item, besideName = [], icon }: ColumnsAsRowProps<TData>) {
  const [first, ...rest] = columns;
  const beside = rest.filter((column) => besideName.includes(column.id));
  const under = rest.filter((column) => !besideName.includes(column.id));
  return (
    <div className="stg:flex stg:min-w-0 stg:items-center stg:gap-3">
      <span
        aria-hidden="true"
        className="stg:grid stg:size-8 stg:shrink-0 stg:place-items-center stg:rounded-lg stg:border stg:border-border stg:bg-card stg:text-muted-foreground stg:[&_svg]:size-4"
      >
        {icon}
      </span>
      <div className="stg:flex stg:min-w-0 stg:flex-1 stg:flex-col">
        <span className="stg:flex stg:min-w-0 stg:items-center stg:gap-2">
          {first && <span className="stg:min-w-0 stg:truncate">{first.cell(item)}</span>}
          {beside.map((column) => (
            <span key={column.id} className="stg:shrink-0">
              {column.cell(item)}
            </span>
          ))}
        </span>
        {under.length > 0 && (
          <span className="stg:flex stg:min-w-0 stg:flex-wrap stg:items-center stg:gap-x-1.5 stg:text-xs stg:text-muted-foreground stg:[&_*]:text-xs">
            {under.map((column, index) => (
              <span key={column.id} className="stg:inline-flex stg:items-center stg:gap-1.5">
                {index > 0 && <span aria-hidden="true">·</span>}
                {column.cell(item)}
              </span>
            ))}
          </span>
        )}
      </div>
    </div>
  );
}

/**
 * Who can see a row, as its tag: none for the whole organization (the usual
 * case), "Private" when only its owner can, "Child organizations" when every
 * organization under this one can too.
 */
export function visibilityTag(visibility: ApiResourceVisibility | undefined): readonly string[] {
  if (visibility === ApiResourceVisibility.visibility_private) return ["Private"];
  if (visibility === ApiResourceVisibility.visibility_child_orgs) return [visibilityLabel(visibility)];
  return [];
}

/**
 * A counter a section bumps after an out-of-band change (Apply YAML, a
 * delete, an upload) to read its list again in place: no remount flash,
 * paging and sort kept.
 */
export function useRefetchToken(): readonly [number, () => void] {
  const [token, bump] = useReducer((n: number) => n + 1, 0);
  const refetch = useCallback(() => bump(), []);
  return [token, refetch];
}

/** Copies a row's `<org slug>/<slug>` reference, the one a person types elsewhere, and says so. */
export function copyReference(orgSlug: string, slug: string, noun: string): void {
  void navigator.clipboard.writeText(`${orgSlug}/${slug}`);
  toast.success(`Copied ${noun} slug`);
}

/** The columns of a kind listed through search: its name, its organization (by slug), and its description. */
export const SEARCH_RESULT_COLUMNS: WorkbenchColumnDef<SearchResult>[] = [
  {
    id: "name",
    header: "Name",
    cell: (item) => <span className="stg:font-medium stg:text-foreground">{item.name || item.slug}</span>,
    sortable: true,
    flex: 2,
  },
  {
    id: "org",
    header: "Organization",
    cell: (item) => <OrgSlugText orgId={item.org} className="stg:text-muted-foreground" />,
    flex: 1,
  },
  {
    id: "description",
    header: "Description",
    cell: (item) => <span className="stg:line-clamp-1 stg:text-muted-foreground">{item.description || "—"}</span>,
    flex: 3,
  },
];
