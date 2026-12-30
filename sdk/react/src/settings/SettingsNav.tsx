"use client";

// The Settings area's own list, down its left side at 240px: the heading
// "Settings", then each group the reader may open (their organization,
// their account, the platform for an operator) with its pages, the current
// page lit. It reads the settings model the person's permissions shape
// (`useSettingsNavGroups()`), so the owner's, the member's, the
// one-organization and the operator's lists stay exactly as the model says.
// The host's settings layout draws it beside its own scrolling page.

import { useId } from "react";
import { cn } from "@stigmer/design-tokens";
import type { RenderSidebarLink } from "../sidebar/types.js";
import { isSettingsItemActive, type SettingsNavGroup } from "./settings-nav.js";

/** Props for {@link SettingsNav}. */
export interface SettingsNavProps {
  /**
   * The groups to list. The console passes `useSettingsNavGroups()`
   * (permission-aware); a host with no server passes `SETTINGS_NAV_GROUPS`
   * or a subset.
   */
  readonly groups: readonly SettingsNavGroup[];
  /** The current address; the page it is (or sits under) is lit. `null` lights none. */
  readonly activePath: string | null;
  /**
   * Renders each row as the host's own link element. Row ids are the
   * settings route basenames (`"api-keys"`, `"members"`). Apply `className`
   * and `aria-current` verbatim.
   */
  readonly renderLink: RenderSidebarLink;
  /** Additional CSS class names merged onto the list's column. */
  readonly className?: string;
}

/**
 * The Settings area's grouped list of pages.
 *
 * @example
 * ```tsx
 * import { SettingsNav, useSettingsNavGroups } from "@stigmer/react-sdk/console";
 *
 * function SettingsColumn({ pathname }: { pathname: string }) {
 *   const groups = useSettingsNavGroups();
 *   return (
 *     <SettingsNav
 *       groups={groups}
 *       activePath={pathname}
 *       renderLink={({ id, href, children, active: _active, ...rest }) => (
 *         <a key={id} href={href} {...rest}>
 *           {children}
 *         </a>
 *       )}
 *     />
 *   );
 * }
 * ```
 */
export function SettingsNav({
  groups,
  activePath,
  renderLink,
  className,
}: SettingsNavProps) {
  const id = useId();
  return (
    <nav
      aria-label="Settings"
      className={cn(
        "stg:border-border stg:flex stg:w-60 stg:shrink-0 stg:flex-col stg:gap-0.5 stg:overflow-y-auto stg:border-r stg:px-3 stg:py-4",
        className,
      )}
    >
      <h2 className="stg:text-foreground stg:m-0 stg:px-2 stg:pt-1 stg:text-sm stg:font-semibold">
        Settings
      </h2>
      {groups.map((group, index) => (
        // The group is named by its own visible heading, so the name is read once.
        <div
          key={group.label}
          role="group"
          aria-labelledby={`${id}-${index}`}
          className="stg:flex stg:flex-col stg:gap-0.5"
        >
          <span
            id={`${id}-${index}`}
            className="stg:text-muted-foreground stg:px-2 stg:pt-3 stg:pb-1 stg:text-2xs stg:leading-4 stg:font-medium stg:tracking-wide stg:uppercase"
          >
            {group.label}
          </span>
          {group.items.map((item) => {
            const lit = isSettingsItemActive(item.href, activePath);
            return renderLink({
              // The route's basename as a stable id: "/settings/api-keys" -> "api-keys".
              id: item.href.slice(item.href.lastIndexOf("/") + 1),
              href: item.href,
              active: lit,
              "aria-current": lit ? "page" : undefined,
              className: cn(
                "stg:flex stg:items-center stg:gap-2.5 stg:rounded-md stg:px-2 stg:py-1.5 stg:text-sm stg:leading-5 stg:no-underline stg:transition-colors stg:motion-reduce:transition-none",
                "stg:focus-visible:ring-ring stg:focus-visible:ring-2 stg:focus-visible:outline-none",
                lit
                  ? "stg:bg-muted stg:text-foreground stg:font-medium"
                  : "stg:text-foreground stg:hover:bg-muted",
              ),
              children: (
                <>
                  <item.icon className="stg:text-muted-foreground stg:size-4 stg:shrink-0" />
                  {item.label}
                </>
              ),
            });
          })}
        </div>
      ))}
    </nav>
  );
}
