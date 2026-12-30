"use client";

import {
  detailKey,
  LibraryNavigationProvider,
  useLibraryNavigation,
  type ActiveDetail,
} from "@/domain/library/library-navigation";
import { useCallback } from "react";
import Link from "next/link";
import { LibraryBreadcrumbProvider } from "@stigmer/react-sdk";
import { LibraryBreadcrumb, PageFrame } from "@stigmer/react-sdk/console";
import type { SidebarLinkRenderProps } from "@stigmer/react-sdk/console";
import { AgentDetailPageInner } from "@/domain/library/agents/AgentDetailPage";
import { SkillDetailPageInner } from "@/domain/library/skills/SkillDetailPage";
import { RoutineDetailPageInner } from "@/domain/library/routines/RoutineDetailPage";
import { PluginDetailPageInner } from "@/domain/library/plugins/PluginDetailPage";
import { EnvironmentDetailPageInner } from "@/domain/library/environments/EnvironmentDetailPage";

export default function LibraryLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <LibraryNavigationProvider>
      <LibraryBreadcrumbProvider>
        <LibraryLayoutContent>{children}</LibraryLayoutContent>
      </LibraryBreadcrumbProvider>
    </LibraryNavigationProvider>
  );
}

function LibraryLayoutContent({ children }: { children: React.ReactNode }) {
  const { activeDetail, currentLibraryPath } = useLibraryNavigation();
  const renderCrumbLink = useCallback(
    ({ id, href, className, children: label }: SidebarLinkRenderProps) => (
      <Link key={id} href={href} className={className}>
        {label}
      </Link>
    ),
    [],
  );

  const overlayActive = activeDetail != null;

  // While a detail overlay is active, the route-rendered children stay
  // mounted but hidden: preserving LIST scroll, filters, and loaded data
  // under the overlay is the reason this zone bypasses Next routing at
  // all (see LibraryNavigationProvider). Children that are themselves a
  // detail page — a cold deep-load of a detail URL — would be the SAME
  // page the overlay renders, so the route-level detail wrappers yield
  // to the overlay and render null inside this wrapper
  // (useRouteDetailYieldsToOverlay, oss#621); only list content is ever
  // actually kept alive here.
  //
  // The desktop app's LibraryLayout renders a plain <Outlet /> with no
  // overlay: react-router navigates detail routes for real, so neither
  // case exists there. That divergence is inherent to the static-export
  // constraint, not drift.
  return (
    <PageFrame width="wide">
      {/* A thing's own page shows its trail; the shell's tab row names
          the section everywhere else. */}
      <LibraryBreadcrumb pathname={currentLibraryPath} renderLink={renderCrumbLink} />
      <div
        data-slot="library-route-children"
        className={overlayActive ? "hidden" : undefined}
        aria-hidden={overlayActive}
      >
        {children}
      </div>
      {activeDetail != null && (
        <LibraryDetailContent
          detail={activeDetail}
          key={detailKey(activeDetail)}
        />
      )}
    </PageFrame>
  );
}

function LibraryDetailContent({ detail }: { detail: ActiveDetail }) {
  switch (detail.resourceType) {
    case "agents":
      return <AgentDetailPageInner org={detail.org} slug={detail.slug} />;
    case "skills":
      return <SkillDetailPageInner org={detail.org} slug={detail.slug} />;
    case "routines":
      return <RoutineDetailPageInner org={detail.org} slug={detail.slug} />;
    case "plugins":
      return <PluginDetailPageInner org={detail.org} slug={detail.slug} />;
    case "environments":
      return <EnvironmentDetailPageInner org={detail.org} slug={detail.slug} />;
  }
}
