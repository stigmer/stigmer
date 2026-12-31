"use client";

import { useCallback, useId, useState } from "react";
import {
  Building2,
  AlertCircle,
  RefreshCw,
  ChevronsUpDown,
  Plus,
} from "lucide-react";
import type { Organization } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/api_pb";
import { cn } from "@stigmer/design-tokens";
import { DialogBody, DialogHeader, DialogShell } from "../internal/DialogShell.js";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "../internal/menu.js";
import { findOrgByRef, useOrg } from "./OrgProvider.js";
import { CreateOrganizationForm } from "./CreateOrganizationForm.js";
import { IconButton } from "../button/IconButton.js";
import { TruncatedText } from "../internal/truncated-text.js";

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Props for {@link OrgSwitcher}. */
export interface OrgSwitcherProps {
  /**
   * Called when the user explicitly switches to a different organization
   * or creates a new one.
   *
   * This fires only on user-initiated changes — not on initial load,
   * background refresh, or programmatic context updates. Use it to
   * trigger side effects like navigation without fragile `useEffect`
   * guards on the active org.
   */
  readonly onOrgChanged?: (org: Organization) => void;
  /** Additional CSS class names merged onto the trigger (or root in error/loading states). */
  readonly className?: string;
}

/**
 * Organization switcher dropdown, for the console's top bar.
 *
 * Its trigger is one line: the building mark (dropped on a phone), then the
 * active organization's name, cut at 240px with the whole name on hover.
 * A crowded bar shortens the name further, never below four characters'
 * width, so a few letters of it always show; a name that short keeps its
 * own width. Its menu lists every organization the
 * caller belongs to in the order the server returns them, closes once one is
 * chosen, and provides a "Create organization" action that opens an inline dialog with
 * {@link CreateOrganizationForm}.
 *
 * When the active organization is one the caller opened without belonging
 * to it (a child organization its parent's admin opened from the parent's
 * Child organizations list), the menu lists it first, checked, with
 * "Child of {parent}" in place of its slug, then the caller's own. Choosing
 * one of those switches to it, and the opened organization leaves the
 * menu: the menu never lists children the caller has not opened.
 *
 * The trigger draws on the page's tokens, the portaled dropdown and dialog
 * on the standard `popover-*` ones.
 *
 * Must be rendered inside an {@link OrgProvider}.
 *
 * @example
 * ```tsx
 * function Switcher({ onOpen }: { onOpen: (href: string) => void }) {
 *   return <OrgSwitcher onOrgChanged={() => onOpen("/")} />;
 * }
 * ```
 */
export function OrgSwitcher({ onOrgChanged, className }: OrgSwitcherProps) {
  const { orgs, activeOrg, setActiveOrg, isLoading, error, retry, refresh } =
    useOrg();
  const [createOpen, setCreateOpen] = useState(false);
  const titleId = useId();

  const handleOrgSwitch = useCallback(
    (id: string) => {
      const org = orgs.find((o) => o.metadata?.id === id);
      if (org && org.metadata?.id !== activeOrg?.metadata?.id) {
        setActiveOrg(org);
        onOrgChanged?.(org);
      }
    },
    [orgs, activeOrg, setActiveOrg, onOrgChanged],
  );

  const handleCreated = useCallback(
    (org: Organization) => {
      setCreateOpen(false);
      refresh(org.metadata?.id);
      onOrgChanged?.(org);
    },
    [refresh, onOrgChanged],
  );

  if (isLoading) {
    return <OrgSwitcherSkeleton className={className} />;
  }

  if (error) {
    return (
      <div className={cn("stg:flex stg:max-w-60 stg:min-w-0 stg:items-center stg:gap-2 stg:px-2 stg:py-1", className)}>
        <AlertCircle className="stg:text-destructive stg:size-4 stg:shrink-0" />
        <span className="stg:text-destructive stg:truncate stg:text-xs">{error}</span>
        <IconButton
          label="Retry loading organizations"
          size="xs"
          onClick={retry}
          icon={<RefreshCw className="stg:size-3" aria-hidden="true" />}
        />
      </div>
    );
  }

  const hasOrgs = orgs.length > 0 && activeOrg;
  const opened =
    hasOrgs && !orgs.some((o) => o.metadata?.id === activeOrg.metadata?.id)
      ? activeOrg
      : null;

  return (
    <>
      <Menu>
        <MenuTrigger
          aria-label="Organization menu"
          className={cn(
            "stg:hover:bg-accent-hover stg:inline-flex stg:max-w-60 stg:min-w-0 stg:cursor-pointer stg:items-center stg:gap-1.5 stg:rounded-md stg:px-2 stg:py-1 stg:text-sm stg:font-medium stg:transition-colors stg:motion-reduce:transition-none",
            "stg:focus-visible:ring-ring stg:focus-visible:ring-2 stg:focus-visible:outline-none",
            className,
          )}
        >
          <Building2
            className="stg:text-muted-foreground stg:size-3.5 stg:shrink-0 stg:max-sm:hidden" aria-hidden="true" />
          {hasOrgs ? (
            <TruncatedText text={activeOrg.metadata?.name || activeOrg.metadata?.slug || ""} side="bottom" className="stg:min-w-[4ch]" />
          ) : (
            <span
              className="stg:text-muted-foreground stg:truncate">No organizations</span>
          )}
          <ChevronsUpDown
            className="stg:text-muted-foreground stg:size-3 stg:shrink-0" aria-hidden="true" />
        </MenuTrigger>

        {/* Its own reading width, never narrower than the trigger, so a long
            name reads in full where a person chooses (stigmer#3630). */}
        <MenuContent align="start" side="bottom" sideOffset={4} className="stg:w-64 stg:min-w-(--anchor-width) stg:max-w-(--available-width)">
          {hasOrgs && (
            <MenuRadioGroup
              value={activeOrg.metadata?.id ?? ""}
              onValueChange={handleOrgSwitch}
            >
              {/* A choice ends the task, so each row closes the menu; a radio
                  row stays open by default, for menus where one compares. */}
              {opened && (
                <>
                  <MenuRadioItem
                    value={opened.metadata?.id ?? ""}
                    closeOnClick
                    className="stg:items-start"
                  >
                    <Building2 className="stg:mt-0.5 stg:size-3.5 stg:shrink-0" />
                    <OrgLabel org={opened} detail={childOfLabel(opened, orgs)} />
                  </MenuRadioItem>
                  <MenuSeparator />
                </>
              )}
              {orgs.map((org) => (
                <MenuRadioItem
                  key={org.metadata?.id}
                  value={org.metadata?.id ?? ""}
                  closeOnClick
                  className="stg:items-start"
                >
                  <Building2 className="stg:mt-0.5 stg:size-3.5 stg:shrink-0" />
                  <OrgLabel org={org} />
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          )}

          {hasOrgs && <MenuSeparator />}

          <MenuItem onClick={() => setCreateOpen(true)}>
            <Plus className="stg:size-4" />
            Create organization
          </MenuItem>
        </MenuContent>
      </Menu>

      {/* A form dialog: a stray outside click must not discard a
          half-typed name, so only Escape and Cancel close it. */}
      <DialogShell
        open={createOpen}
        onOpenChange={setCreateOpen}
        width="md"
        dismissOnBackdrop={false}
        aria-labelledby={titleId}
      >
        {createOpen && (
          <>
            <DialogHeader
              id={titleId}
              title="Create organization"
              description="Organizations are tenancy boundaries that own agents, vaults, and other resources."
              onClose={() => setCreateOpen(false)}
            />
            <DialogBody className="stg:pb-5">
              <CreateOrganizationForm
                onCreated={handleCreated}
                onCancel={() => setCreateOpen(false)}
              />
            </DialogBody>
          </>
        )}
      </DialogShell>
    </>
  );
}

// ---------------------------------------------------------------------------
// Internal sub-components
// ---------------------------------------------------------------------------

/**
 * The second line of an opened organization's menu item: the parent it is
 * a child of, named from the caller's own list (a parent's admin holds a
 * role in the parent, so the list has it); "Child organization" if the
 * list lacks it. An opened organization with no parent keeps its slug
 * (`undefined` here).
 */
function childOfLabel(org: Organization, orgs: readonly Organization[]): string | undefined {
  const parentRef = org.spec?.parentOrg ?? "";
  if (!parentRef) return undefined;
  const parent = findOrgByRef(orgs, parentRef);
  const parentName = parent?.metadata?.name || parent?.metadata?.slug;
  return parentName ? `Child of ${parentName}` : "Child organization";
}

/**
 * Two-line org label for the menu: name (bold) over slug (muted), or
 * `detail` in place of the slug; a slug that only repeats the name (an
 * organization named from its address, as a sign-up names one) is drawn
 * once. Each line wraps, so a long name is read in full where a person
 * chooses, which is also how keyboard and touch reach it (stigmer#3630).
 */
function OrgLabel({ org, detail }: { org: Organization; detail?: string }) {
  const name = org.metadata?.name || org.metadata?.slug || "";
  const second = detail ?? org.metadata?.slug;
  const slug = second && second !== name ? second : undefined;

  return (
    <span className="stg:min-w-0 stg:flex-1">
      <span className="stg:block stg:text-sm stg:font-medium stg:break-words">{name}</span>
      {slug && <span className="stg:text-muted-foreground stg:block stg:text-xs stg:break-words">{slug}</span>}
    </span>
  );
}

function OrgSwitcherSkeleton({ className }: { className?: string }) {
  return (
    <div className={cn("stg:flex stg:items-center stg:gap-2 stg:px-2 stg:py-1", className)}>
      <div className="stg:bg-muted stg:size-3.5 stg:animate-pulse stg:rounded" />
      <div className="stg:bg-muted stg:h-4 stg:w-24 stg:animate-pulse stg:rounded" />
    </div>
  );
}
