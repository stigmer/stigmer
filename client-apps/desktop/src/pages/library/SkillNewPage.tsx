import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  SkillUploader,
  SkillCreationDenied,
  useCanCreateSkill,
  useBreadcrumbOverride,
  useActiveOrgId,
  useOrgSlugForId,
  PageHeader,
  toast,
} from "@stigmer/react-sdk";

export default function SkillNewPage() {
  const org = useActiveOrgId();
  const slugForOrg = useOrgSlugForId();
  const navigate = useNavigate();
  const { setLabel } = useBreadcrumbOverride();
  // The page widens while a file's changes are open beside the upload.
  const [comparing, setComparing] = useState(false);

  // Only admins upload skills (`can_create_skill`): a member who comes here
  // directly is told who can, never shown an upload the server refuses.
  const { allowed: canUpload, isLoading: isChecking } = useCanCreateSkill(org || null);

  useEffect(() => {
    setLabel("Upload skill");
    return () => setLabel(null);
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
          navigate(`/library/skills/${slugForOrg(skill.metadata?.org ?? "")}/${skill.metadata?.slug}`);
        }}
        onCancel={() => navigate("/library/skills")}
        className={comparing ? "max-w-[1040px]" : "max-w-[768px]"}
      />
    </>
  );
}
