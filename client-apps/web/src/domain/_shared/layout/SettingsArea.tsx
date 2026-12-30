"use client";

import { useCallback } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  SettingsArea as KitSettingsArea,
  useSettingsNavGroups,
} from "@stigmer/react-sdk/console";
import type { SidebarLinkRenderProps } from "@stigmer/react-sdk/console";

/**
 * The web console's Settings area: a thin bridge from Next.js routing and
 * the permission-aware settings model into the kit's `SettingsArea` (its
 * list beside the page; on a phone, the landing as the list and a way back
 * from every page).
 */
export function SettingsArea({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const groups = useSettingsNavGroups();

  const renderLink = useCallback(
    ({
      id,
      href,
      className,
      children: row,
      "aria-current": ariaCurrent,
    }: SidebarLinkRenderProps) => (
      <Link
        key={id}
        href={href}
        aria-current={ariaCurrent}
        className={className}
      >
        {row}
      </Link>
    ),
    [],
  );

  return (
    <KitSettingsArea
      groups={groups}
      activePath={pathname}
      renderLink={renderLink}
    >
      {children}
    </KitSettingsArea>
  );
}
