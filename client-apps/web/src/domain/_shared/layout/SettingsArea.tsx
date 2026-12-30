"use client";

import { useCallback } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { PageFrame, SettingsNav, useSettingsNavGroups } from "@stigmer/react-sdk/console";
import type { SidebarLinkRenderProps } from "@stigmer/react-sdk/console";

/**
 * The Settings area: its list of pages down the left at 240px (the kit's
 * {@link SettingsNav}, from the permission-aware model), beside the page,
 * which scrolls on its own so the list stays put. On a phone the list
 * hides: the settings landing (`/settings`) is the list, and every other
 * settings page opens with a "Settings" link back to it. The document's
 * heading is "Settings" for assistive technology; each page draws its own
 * visible heading through the kit's `SettingsPage`.
 */
export function SettingsArea({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const groups = useSettingsNavGroups();
  const onLanding = pathname === "/settings";

  const renderLink = useCallback(
    ({ id, href, className, children: row, "aria-current": ariaCurrent }: SidebarLinkRenderProps) => (
      <Link key={id} href={href} aria-current={ariaCurrent} className={className}>
        {row}
      </Link>
    ),
    [],
  );

  return (
    <div className="flex h-full min-h-0">
      <SettingsNav groups={groups} activePath={pathname} renderLink={renderLink} className="max-sm:hidden" />
      {/* Positioned, so a screen-reader-only span is clipped by this region
          and counted in its scroll, never in the document's (stigmer#3765). */}
      <div className="relative min-w-0 flex-1 overflow-y-auto">
        <PageFrame width="wide">
          <h1 className="sr-only">Settings</h1>
          {!onLanding && (
            <Link
              href="/settings"
              className="text-muted-foreground hover:text-foreground mb-4 inline-flex items-center gap-1 rounded-sm text-sm no-underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:hidden"
            >
              <ChevronLeft className="size-4" aria-hidden="true" />
              Settings
            </Link>
          )}
          {children}
        </PageFrame>
      </div>
    </div>
  );
}
