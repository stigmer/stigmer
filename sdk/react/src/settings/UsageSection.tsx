"use client";

// The Usage settings page: the token usage and run activity of the active
// organization's runs the person can read, and the page says so: the server
// leaves out the others. The panel draws its own data states.

import { OrgUsagePanel } from "../usage/OrgUsagePanel.js";
import { useOrg } from "../organization/OrgProvider.js";
import { NoOrganization } from "./NoOrganization.js";
import { SettingsPage } from "./SettingsPage.js";

/** Settings section for organization token usage reporting. */
export function UsageSection() {
  const { activeOrg } = useOrg();
  const orgId = activeOrg?.metadata?.id ?? "";

  return (
    <SettingsPage title="Usage" description="Tokens and runs by model and by day, counting the runs you can read in this organization.">
      {!orgId ? <NoOrganization what="its usage" /> : <OrgUsagePanel org={orgId} />}
    </SettingsPage>
  );
}
