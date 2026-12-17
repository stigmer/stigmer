"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AgentCreationWizard,
  AgentCreationDenied,
  useCanCreateAgent,
  CreationPicker,
  ApplyManifestDialog,
  AGENT_TEMPLATES,
  useActiveOrgId,
  useBreadcrumbOverride,
  useOrgSlugForId,
  PageHeader,
} from "@stigmer/react-sdk";
import type { CreationPath } from "@stigmer/react-sdk";
import type { AgentWizardData } from "@stigmer/react-sdk";
import { renderJourneyLink } from "@/domain/journey/journey-links";

type PageState =
  | { readonly phase: "picking" }
  | {
      readonly phase: "wizard";
      readonly initialData?: Partial<AgentWizardData>;
    };

/**
 * Console page for creating a new agent.
 *
 * Mounted at `/library/agents/new`. Shows a creation picker ("step 0")
 * with three paths — blank, template, or import. Selecting blank or a
 * template transitions to the `AgentCreationWizard` with optional
 * pre-filled data. Import opens the `ApplyManifestDialog`.
 */
export function AgentNewPage() {
  const org = useActiveOrgId();
  // Someone the server would refuse (a member while the organization keeps
  // agent creation to admins) sees who can create agents instead of the
  // creation picker.
  const { allowed: canCreateAgent, isLoading: isCheckingCreate } = useCanCreateAgent(org || null);
  const slugForOrg = useOrgSlugForId();
  const router = useRouter();
  const { setLabel } = useBreadcrumbOverride();

  const [state, setState] = useState<PageState>({ phase: "picking" });
  const [importOpen, setImportOpen] = useState(false);

  useEffect(() => {
    setLabel("New agent");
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
      router.push(`/library/agents/${slugForOrg(result.org)}/${result.slug}`);
    },
    [router, slugForOrg],
  );

  const handleCancel = useCallback(() => {
    if (state.phase === "wizard") {
      setState({ phase: "picking" });
    } else {
      router.push("/library/agents");
    }
  }, [state.phase, router]);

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
        onApplied={() => router.push("/library/agents")}
      />
    </>
  );
}
