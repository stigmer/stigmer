"use client";

import { usePathname } from "next/navigation";
import {
  SettingsArea as KitSettingsArea,
  useSettingsNavGroups,
} from "@stigmer/react-sdk/console";
import { renderNextLink } from "@/domain/_shared/navigation/next-link";

/**
 * The web console's Settings area: a thin bridge from Next.js routing and
 * the permission-aware settings model into the kit's `SettingsArea` (its
 * list beside the page; on a phone, the landing as the list and a way back
 * from every page).
 */
export function SettingsArea({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const groups = useSettingsNavGroups();

  return (
    <KitSettingsArea
      groups={groups}
      activePath={pathname}
      renderLink={renderNextLink}
    >
      {children}
    </KitSettingsArea>
  );
}
