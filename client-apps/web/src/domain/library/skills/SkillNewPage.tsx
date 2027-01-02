"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  SkillUploader,
  SkillCreationDenied,
  useCanCreateSkill,
  useActiveOrgId,
  useOrgSlugForId,
  useBreadcrumbOverride,
  PageHeader,
  toast,
} from "@stigmer/react-sdk";

/**
 * Console page for uploading a new skill package.
 *
 * Mounted at `/library/skills/new`. Renders the SDK's
 * `SkillUploader` component and handles routing on
 * completion (navigate to detail) and cancellation (navigate to list).
 */
export function SkillNewPage() {
  const org = useActiveOrgId();
  const slugForOrg = useOrgSlugForId();
  const router = useRouter();
  const { setLabel } = useBreadcrumbOverride();
  // The page widens while a file's changes are open beside the upload.
  const [comparing, setComparing] = useState(false);

  // Only admins upload skills (`can_create_skill`): a member who comes here
  // directly is told who can, never shown an upload the server refuses.
  const { allowed: canUpload, isLoading: isChecking } = useCanCreateSkill(org || null);

  useEffect(() => {
    setLabel("Upload skill");
  }, [setLabel]);

  if (!org || isChecking) return null;
  if (!canUpload)
    return (
      <>
        <PageHeader className="mb-6" headingLevel={1} title="Upload skill" description="A skill package is a folder with a SKILL.md. Uploading it makes a new skill, or a new version of one your organization has; an agent uses it once the agent names it." />
        <SkillCreationDenied org={org} className="max-w-[768px]" />
      </>
    );

  return (
    <>
      <PageHeader className="mb-6" headingLevel={1} title="Upload skill" description="A skill package is a folder with a SKILL.md. Uploading it makes a new skill, or a new version of one your organization has; an agent uses it once the agent names it." />
      <SkillUploader
        org={org}
        onComparingChange={setComparing}
        onComplete={(skill, outcome) => {
          toast.success(outcome.title, { description: outcome.detail });
          router.push(`/library/skills/${slugForOrg(skill.metadata?.org ?? "")}/${skill.metadata?.slug}`);
        }}
        onCancel={() => router.push("/library/skills")}
        className={comparing ? "max-w-[1040px]" : "max-w-[768px]"}
      />
    </>
  );
}
