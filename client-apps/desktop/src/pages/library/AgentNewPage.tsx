import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  AgentCreationWizard,
  AgentCreationDenied,
  useCanCreateAgent,
  CreationPicker,
  ApplyManifestDialog,
  AGENT_TEMPLATES,
  useBreadcrumbOverride,
  useActiveOrgId,
  useOrgSlugForId,
  PageHeader,
} from "@stigmer/react-sdk";
import type { CreationPath, AgentWizardData } from "@stigmer/react-sdk";
import { renderJourneyLink } from "../../journey/journey-links";

type PageState =
  | { readonly phase: "picking" }
  | {
      readonly phase: "wizard";
      readonly initialData?: Partial<AgentWizardData>;
    };

export default function AgentNewPage() {
  const org = useActiveOrgId();
  // Someone the server would refuse (a member while the organization keeps
  // agent creation to admins) sees who can create agents instead of the
  // creation picker.
  const { allowed: canCreateAgent, isLoading: isCheckingCreate } = useCanCreateAgent(org || null);
  const slugForOrg = useOrgSlugForId();
  const navigate = useNavigate();
  const { setLabel } = useBreadcrumbOverride();

  const [state, setState] = useState<PageState>({ phase: "picking" });
  const [importOpen, setImportOpen] = useState(false);

  useEffect(() => {
    setLabel("New agent");
    return () => setLabel(null);
  }, [setLabel]);

  const handlePickerSelect = useCallback((path: CreationPath) => {
    switch (path.kind) {
      case "scratch":
        setState({ phase: "wizard" });
        break;
      case "template":
        setState({
          phase: "wizard",
          initialData: path.data as Partial<AgentWizardData>,
        });
        break;
      case "import":
        setImportOpen(true);
        break;
    }
  }, []);

  const handleWizardComplete = useCallback(
    (result: { org: string; slug: string }) => {
      navigate(`/library/agents/${slugForOrg(result.org)}/${result.slug}`);
    },
    [navigate, slugForOrg],
  );

  const handleCancel = useCallback(() => {
    if (state.phase === "wizard") {
      setState({ phase: "picking" });
    } else {
      navigate("/library/agents");
    }
  }, [state.phase, navigate]);

  if (!org || isCheckingCreate) return null;
  if (!canCreateAgent) return <AgentCreationDenied />;

  return (
    <>
      <PageHeader
        className="mb-6"
        headingLevel={1}
        title="New agent"
        description="Start from a blank page, a template, or a file you already have."
      />
      {state.phase === "picking" ? (
        <CreationPicker
          resourceLabel="agent"
          showHeading={false}
          templates={AGENT_TEMPLATES}
          onSelect={handlePickerSelect}
        />
      ) : (
        <AgentCreationWizard
          org={org}
          initialData={state.initialData}
          agentHref={({ org: owner, slug }) => `/library/agents/${slugForOrg(owner)}/${slug}`}
          renderLink={renderJourneyLink}
          onComplete={handleWizardComplete}
          onCancel={handleCancel}
          className="min-h-[480px]"
        />
      )}

      <ApplyManifestDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        org={org}
        onApplied={() => navigate("/library/agents")}
      />
    </>
  );
}
