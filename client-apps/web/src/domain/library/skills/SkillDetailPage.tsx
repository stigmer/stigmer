"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { ResourceRef } from "@stigmer/client";
import {
  SkillDetailView,
  useCopyResource,
  useBreadcrumbOverride,
  useOrgSlugForId,
  type DetailAction,
} from "@stigmer/react-sdk";
import { useRouteDetailYieldsToOverlay } from "@/domain/library/library-navigation";
import { useStaticRouteParam } from "@/domain/_shared/hooks/useStaticRouteParam";
import { renderJourneyLink } from "@/domain/journey/journey-links";
import { useSkillFileAddress } from "./useSkillFileAddress";
import { useSkillCompareAddress } from "./useSkillCompareAddress";

interface SkillDetailPageInnerProps {
  readonly org: string;
  readonly slug: string;
}

export function SkillDetailPageInner({ org, slug }: SkillDetailPageInnerProps) {
  const router = useRouter();
  const fileAddress = useSkillFileAddress();
  const compareAddress = useSkillCompareAddress();
  const { setLabel } = useBreadcrumbOverride();
  const [resourceId, setResourceId] = useState<string | null>(null);
  const { copyId, copyQualifiedSlug } = useCopyResource();
  const slugForOrg = useOrgSlugForId();

  useEffect(() => () => setLabel(null), [setLabel]);

  const handleResourceLoad = useCallback(
    ({ name, id }: { name: string; id: string }) => {
      setLabel(name);
      setResourceId(id);
    },
    [setLabel],
  );

  // An agent's page, for the skill page's Used by and its Delete.
  const agentHref = useCallback(
    ({ org: owner, slug: agentSlug }: ResourceRef) => `/library/agents/${slugForOrg(owner ?? org)}/${agentSlug}`,
    [slugForOrg, org],
  );

  const actions: DetailAction[] = useMemo(
    () => [
      {
        id: "copy-id",
        label: "Copy ID",
        group: "clipboard",
        onAction: () => { if (resourceId) copyId(resourceId); },
        disabled: !resourceId,
      },
      {
        id: "copy-slug",
        label: "Copy slug",
        group: "clipboard",
        onAction: () => copyQualifiedSlug(org, slug),
      },
    ],
    [resourceId, copyId, copyQualifiedSlug, org, slug],
  );

  return (
    <SkillDetailView headingLevel={1}
      listHref="/library/skills"
      renderLink={renderJourneyLink}
      org={org}
      slug={slug}
      onResourceLoad={handleResourceLoad}
      onUploadNewVersion={() => router.push("/library/skills/new")}
      onDeleted={() => router.push("/library/skills")}
      agentHref={agentHref}
      actions={actions}
      openFile={fileAddress.openFile}
      onOpenFileChange={fileAddress.onOpenFileChange}
      fileHref={fileAddress.fileHref}
      compare={compareAddress.compare}
      onCompareChange={compareAddress.onCompareChange}
    />
  );
}

export function SkillDetailPage() {
  // The zone overlay owns detail rendering while it is active (oss#621).
  const yieldsToOverlay = useRouteDetailYieldsToOverlay();
  const org = useStaticRouteParam("org", 2);
  const slug = useStaticRouteParam("slug");

  if (yieldsToOverlay || !org || !slug) return null;

  return <SkillDetailPageInner org={org} slug={slug} />;
}
