"use client";

import { useCallback } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ConsoleTopBar } from "@stigmer/react-sdk/console";
import type { SidebarLinkRenderProps } from "@stigmer/react-sdk/console";
import { useAppNavigation } from "@/domain/_shared/navigation/app-navigation";
import { UserMenu } from "./UserMenu";
import { useWorkspaceActivity } from "./workspace-activity";

/**
 * The web console's top bar: a thin bridge from Next.js routing and the
 * shell's one activity read into the kit's {@link ConsoleTopBar}. The area
 * lit is the one owning the app's current path, which follows the in-place
 * moves a session or a Library detail makes; below 1024px the areas fold
 * into the bar's sheet.
 */
export function TopBar() {
  const router = useRouter();
  const { currentPath } = useAppNavigation();
  // The Conversations count reads the shell's one read, which the area
  // shares. Data as props: the kit's bar never fetches.
  const {
    wantsHuman: { count: wantsHumanCount },
  } = useWorkspaceActivity();

  // An organization switch is a full change of context: whatever page is
  // open belongs to the previous organization's view (a detail page is keyed
  // on the address's organization, not the active one). Home is the
  // organization-neutral landing; the kit's OrgProvider clears the fetch
  // cache. The desktop app does the same.
  const handleOrgChanged = useCallback(() => {
    router.push("/dashboard");
  }, [router]);

  const renderLink = useCallback(
    ({
      id,
      href,
      className,
      children,
      "aria-current": ariaCurrent,
    }: SidebarLinkRenderProps) => (
      <Link
        key={id}
        href={href}
        aria-current={ariaCurrent}
        className={className}
      >
        {children}
      </Link>
    ),
    [],
  );

  return (
    <ConsoleTopBar
      pathname={currentPath}
      renderLink={renderLink}
      wantsHumanCount={wantsHumanCount}
      onOrgChanged={handleOrgChanged}
      account={<UserMenu />}
    />
  );
}
