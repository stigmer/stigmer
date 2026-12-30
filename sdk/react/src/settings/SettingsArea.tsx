"use client";

// The Settings area's layout, one for every console: its list of pages down
// the left at 240px (SettingsNav) beside the page, which scrolls on its own
// so the list stays put. On a phone the list hides: the settings landing
// (`/settings`) is the list, and every other settings page opens with a
// "Settings" link back to it. The document's heading is "Settings" for
// assistive technology; each page draws its own visible heading through
// SettingsPage.

import type { ReactNode } from "react";
import { ChevronLeft } from "lucide-react";
import { PageFrame } from "../page-frame/PageFrame.js";
import type { RenderSidebarLink } from "../sidebar/types.js";
import type { SettingsNavGroup } from "./settings-nav.js";
import { SettingsNav } from "./SettingsNav.js";

/** The settings landing's address: the list itself on a phone. */
const SETTINGS_HREF = "/settings";

/** Props for {@link SettingsArea}. */
export interface SettingsAreaProps {
  /** The groups to list: `useSettingsNavGroups()` in a console. */
  readonly groups: readonly SettingsNavGroup[];
  /** The current address; the page it is (or sits under) is lit. */
  readonly activePath: string | null;
  /** Renders each link (the list's rows and the phone's way back) as the host's own link element. */
  readonly renderLink: RenderSidebarLink;
  /** The settings page. */
  readonly children: ReactNode;
}

/**
 * Every settings page's surroundings: the list beside it, and on a phone the
 * way back to the list. It fills its parent's height and owns the page's
 * scroll, so give it a box that does not scroll.
 *
 * @example
 * ```tsx
 * import { SettingsArea, SettingsPage, useSettingsNavGroups } from "@stigmer/react-sdk/console";
 *
 * function MembersRoute({ pathname }: { pathname: string }) {
 *   const groups = useSettingsNavGroups();
 *   return (
 *     <SettingsArea
 *       groups={groups}
 *       activePath={pathname}
 *       renderLink={({ id, href, children, active: _active, ...rest }) => (
 *         <a key={id} href={href} {...rest}>
 *           {children}
 *         </a>
 *       )}
 *     >
 *       <SettingsPage title="Members" description="Who belongs to this organization.">
 *         <p>…</p>
 *       </SettingsPage>
 *     </SettingsArea>
 *   );
 * }
 * ```
 */
export function SettingsArea({
  groups,
  activePath,
  renderLink,
  children,
}: SettingsAreaProps) {
  return (
    <div className="stg:flex stg:h-full stg:min-h-0">
      <SettingsNav
        groups={groups}
        activePath={activePath}
        renderLink={renderLink}
        className="stg:max-sm:hidden"
      />
      {/* Positioned, so a screen-reader-only span is clipped by this region
          and counted in its scroll, never in the document's. */}
      <div className="stg:relative stg:min-w-0 stg:flex-1 stg:overflow-y-auto">
        <PageFrame width="wide">
          <h1 className="stg:sr-only stg:text-sm">Settings</h1>
          {activePath !== SETTINGS_HREF &&
            renderLink({
              id: "settings",
              href: SETTINGS_HREF,
              active: false,
              "aria-current": undefined,
              className:
                "stg:text-muted-foreground stg:hover:text-foreground stg:mb-4 stg:inline-flex stg:items-center stg:gap-1 stg:rounded-sm stg:text-sm stg:no-underline stg:focus-visible:ring-ring stg:focus-visible:ring-2 stg:focus-visible:outline-none stg:sm:hidden",
              children: (
                <>
                  <ChevronLeft className="stg:size-4" aria-hidden="true" />
                  Settings
                </>
              ),
            })}
          {children}
        </PageFrame>
      </div>
    </div>
  );
}
