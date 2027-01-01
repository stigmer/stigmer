import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import type { ResourceRef } from "@stigmer/client";
import {
  SkillDetailView,
  useCopyResource,
  useBreadcrumbOverride,
  useOrgSlugForId,
  type DetailAction,
} from "@stigmer/react-sdk";
import { renderJourneyLink } from "../../journey/journey-links";
import { useSkillFileAddress } from "./useSkillFileAddress";
import { useSkillCompareAddress } from "./useSkillCompareAddress";

export default function SkillDetailPage() {
  const { org, slug } = useParams<{ org: string; slug: string }>();
  const navigate = useNavigate();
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
    ({ org: owner, slug: agentSlug }: ResourceRef) =>
      `/library/agents/${slugForOrg(owner ?? org ?? "")}/${agentSlug}`,
    [slugForOrg, org],
  );

  const actions: DetailAction[] = useMemo(
    () => [
      {
        id: "copy-id",
        label: "Copy ID",
        group: "clipboard",
        onAction: () => {
          if (resourceId) copyId(resourceId);
        },
        disabled: !resourceId,
      },
      {
        id: "copy-slug",
        label: "Copy slug",
        group: "clipboard",
        onAction: () => copyQualifiedSlug(org ?? "", slug ?? ""),
      },
    ],
    [resourceId, copyId, copyQualifiedSlug, org, slug],
  );

  if (!org || !slug) return null;

  return (
    <SkillDetailView
      headingLevel={1}
      listHref="/library/skills"
      renderLink={renderJourneyLink}
      org={org}
      slug={slug}
      onResourceLoad={handleResourceLoad}
      onUploadNewVersion={() => navigate("/library/skills/new")}
      onDeleted={() => navigate("/library/skills")}
      agentHref={agentHref}
      actions={actions}
      openFile={fileAddress.openFile}
      onOpenFileChange={fileAddress.onOpenFileChange}
      compare={compareAddress.compare}
      onCompareChange={compareAddress.onCompareChange}
    />
  );
}
