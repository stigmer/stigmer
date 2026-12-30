"use client";

// The row of tabs an area draws under the console's top bar, fixed while the
// page scrolls: the Library's sections (Agents, Skills, Plugins, Routines,
// Environments, Files), lit from the address. The tabs come from the area's
// own entry in CONSOLE_AREAS, so the row and the Library's breadcrumb name a
// section the same way.

import { cn } from "@stigmer/design-tokens";
import { tabLinkClassName } from "./tab-link.js";
import type { RenderSidebarLink } from "../sidebar/types.js";
import { activeAreaTab, type ConsoleAreaTab } from "./areas.js";

/** Props for {@link ConsoleAreaTabs}. */
export interface ConsoleAreaTabsProps {
  /** The area's tabs, in order: `LIBRARY_SECTIONS`, or an area's `tabs` from `CONSOLE_AREAS`. */
  readonly tabs: readonly ConsoleAreaTab[];
  /** The current address; the tab it sits in is lit, and an address in none lights none. */
  readonly pathname: string;
  /** Renders each tab as the host's own link element. Apply `className` and `aria-current` verbatim. */
  readonly renderLink: RenderSidebarLink;
  /** Names the row for assistive tech ("Library sections"). */
  readonly ariaLabel: string;
  /** Additional CSS class names merged onto the row. */
  readonly className?: string;
}

/**
 * An area's tabs as a 44px row under the top bar. The row scrolls sideways
 * when the window is narrower than its tabs.
 *
 * @example
 * ```tsx
 * import { ConsoleAreaTabs, LIBRARY_SECTIONS } from "@stigmer/react-sdk/console";
 *
 * function LibraryTabs({ pathname }: { pathname: string }) {
 *   return (
 *     <ConsoleAreaTabs
 *       tabs={LIBRARY_SECTIONS}
 *       pathname={pathname}
 *       ariaLabel="Library sections"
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
export function ConsoleAreaTabs({
  tabs,
  pathname,
  renderLink,
  ariaLabel,
  className,
}: ConsoleAreaTabsProps) {
  const active = activeAreaTab(tabs, pathname);
  return (
    <nav
      aria-label={ariaLabel}
      className={cn(
        // The tabs stand 4px below the bar's hairline, so a tab never sits on it.
        "stg:border-border stg:bg-background stg:flex stg:h-11 stg:shrink-0 stg:gap-0.5 stg:overflow-x-auto stg:border-b stg:px-4 stg:pt-1",
        className,
      )}
    >
      {tabs.map((tab) => {
        const lit = tab.id === active;
        return renderLink({
          id: tab.id,
          href: tab.href,
          active: lit,
          "aria-current": lit ? "page" : undefined,
          className: tabLinkClassName(lit),
          children: tab.label,
        });
      })}
    </nav>
  );
}
