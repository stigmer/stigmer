// The settings pages, each framed as the console's settings layout frames
// it (the kit's wide `PageFrame`, under a hidden "Settings" heading): the landing, and the pages that stand for the shapes Settings
// has. A collection with rows (Members), a collection with none yet (API
// keys on Stigmer Cloud), a collection of cards (Vaults), a plan and its
// figures (Billing, Usage), what this edition does not offer (Teams on open
// source), an operator's dense console (the model catalogue), and any page
// while it reads.
//
// Every scene answers the person's organizations, so the active
// organization is the samples' one, and the calls its page makes; the
// person is an owner of it, as the one who sets an organization up is.
import type { ReactNode } from "react";
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import type { ConnectRouter } from "@connectrpc/connect";
import { RunQueryController } from "@stigmer/apis/ai/stigmer/agentic/run/v1/query_pb";
import { BillingCommandController } from "@stigmer/apis/ai/stigmer/billing/v1/command_pb";
import { BillingQueryController } from "@stigmer/apis/ai/stigmer/billing/v1/query_pb";
import { PlanQueryController } from "@stigmer/apis/ai/stigmer/billing/plan/v1/query_pb";
import { SubscriptionQueryController } from "@stigmer/apis/ai/stigmer/billing/subscription/v1/query_pb";
import { FederationIssuerQueryController } from "@stigmer/apis/ai/stigmer/iam/federationissuer/v1/query_pb";
import { PrincipalAccessSchema, type PrincipalAccess } from "@stigmer/apis/ai/stigmer/iam/grant/v1/io_pb";
import { ApiKeyQueryController } from "@stigmer/apis/ai/stigmer/iam/apikey/v1/query_pb";
import { GrantQueryController } from "@stigmer/apis/ai/stigmer/iam/grant/v1/query_pb";
import { IdentityAccountQueryController } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/query_pb";
import { OrganizationQueryController } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/query_pb";
import { VaultQueryController } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/query_pb";
import { VaultSecretSchema } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/spec_pb";
import type { Vault } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/api_pb";
import { samples } from "@stigmer/react-sdk/test";
import { BillingSection } from "@stigmer/react-sdk";
import {
  ApiKeysSection,
  MembersSection,
  ModelCatalogConsole,
  PageFrame,
  ORG_ADMIN_SETTINGS_NAV_ITEMS,
  SETTINGS_NAV_GROUPS,
  type SettingsNavGroup,
  SettingsOverview,
  SettingsPage,
  ServiceAccountsSection,
  SettingsSkeleton,
  TeamsSection,
  UsageSection,
  VaultsSection,
} from "@stigmer/react-sdk/console";
import {
  ACCOUNT,
  BILLING_ACCOUNT,
  BUSY_WEEK_USAGE,
  ORGANIZATION,
  PLANS,
  PRICING_BASELINES,
  TEAM_AGENT_HOURS,
  TEAM_ESTIMATE,
  TEAM_SUBSCRIPTION,
} from "../fixtures.ts";

const ORG_ID = ORGANIZATION.metadata?.id ?? "";

/** One person and the role they hold on the organization. */
function member(id: string, name: string, role: string): PrincipalAccess {
  return create(PrincipalAccessSchema, {
    principal: { kind: "identity_account", id, name },
    roles: [{ role: { code: role, name: role } }],
  });
}

/** The organization's people: Ada, who set it up, an admin and two members. */
const MEMBERS: readonly PrincipalAccess[] = [
  member(ACCOUNT.metadata?.id ?? "", ACCOUNT.metadata?.name ?? "", "owner"),
  member("ia-grace", "Grace Hopper", "admin"),
  member("ia-katherine", "Katherine Johnson", "member"),
  member("ia-alan", "Alan Turing", "member"),
];
import type { Drawing } from "./drawing.ts";

/** The calls every settings page makes: the person's organizations, their account, and a yes to every self-check. */
function settingsRoutes(router: ConnectRouter): void {
  router.service(OrganizationQueryController, {
    listMine: () => samples.organizationList([ORGANIZATION]),
    get: () => ORGANIZATION,
  });
  router.service(IdentityAccountQueryController, { whoAmI: () => ACCOUNT });
  router.service(GrantQueryController, { checkMyPermission: () => ({ isAuthorized: true }) });
}

/** A settings page with `extra` answered beside the common calls. */
export function settingsScene(
  page: () => ReactNode,
  extra: (router: ConnectRouter) => void = () => {},
  deploymentMode?: Drawing["deploymentMode"],
): Drawing {
  return {
    deploymentMode,
    inOrganization: true,
    routes: (router) => {
      settingsRoutes(router);
      extra(router);
    },
    render: () => <SettingsColumn>{page()}</SettingsColumn>,
  };
}

/** The page side of the Settings area (the kit's `SettingsArea`): the wide page frame under the heading read by assistive technology only. The list beside it is drawn by the frame's scenes (`console-frame.tsx`). */
function SettingsColumn({ children }: { readonly children: ReactNode }) {
  return (
    <PageFrame width="wide">
      <h1 className="gallery-visually-hidden">Settings</h1>
      {children}
    </PageFrame>
  );
}

/** Members: the owner and two people the organization holds. */
export function settingsMembersScene(): Drawing {
  return settingsScene(
    () => <MembersSection />,
    (router) => {
      router.service(GrantQueryController, {
        checkMyPermission: () => ({ isAuthorized: true }),
        listResourceAccessByPrincipal: () => ({ entries: [...MEMBERS] }),
      });
      router.service(FederationIssuerQueryController, { list: () => ({ entries: [] }) });
    },
  );
}

/**
 * The navigation an owner sees over a server's base groups: the admin pages
 * after Teams, where the permission-aware navigation places them once the
 * server says yes. Drawn deterministically, so a picture never waits on a
 * check.
 */
export function ownerSettingsNavGroups(base: readonly SettingsNavGroup[]): SettingsNavGroup[] {
  return base.map((group, index) => {
    if (index !== 0) return group;
    const at = group.items.findIndex((item) => item.href === "/settings/teams") + 1;
    return { ...group, items: [...group.items.slice(0, at), ...ORG_ADMIN_SETTINGS_NAV_ITEMS, ...group.items.slice(at)] };
  });
}

/** The navigation an organization's owner sees on a server of many organizations. */
export const OWNER_SETTINGS_NAV_GROUPS: SettingsNavGroup[] = ownerSettingsNavGroups(SETTINGS_NAV_GROUPS);

/** The settings landing: every group of the navigation an organization's owner sees, each page a link. */
export function settingsLandingScene(): Drawing {
  return settingsScene(() => (
    <SettingsOverview
      groups={OWNER_SETTINGS_NAV_GROUPS}
      renderLink={({ id, href, className, children }) => (
        <a key={id} href={href} className={className} onClick={(event) => event.preventDefault()}>
          {children}
        </a>
      )}
    />
  ));
}

/** A settings page while its rows are read: Members' frame over the shared skeleton. */
export function settingsLoadingScene(): Drawing {
  return settingsScene(() => (
    <SettingsPage title="Members" description="Who belongs to this organization and the role each holds: owner, admin, member or viewer. Only an owner grants or removes owner.">
      <SettingsSkeleton label="Loading members" rows={4} />
    </SettingsPage>
  ));
}

/** API keys on Stigmer Cloud before the first key is made. */
export function settingsApiKeysScene(): Drawing {
  return settingsScene(
    () => <ApiKeysSection />,
    (router) => router.service(ApiKeyQueryController, { list: () => samples.apiKeyList([]) }),
  );
}

/** Vaults: the organization's vaults. */
export function settingsVaultsScene(): Drawing {
  return settingsScene(
    () => <VaultsSection />,
    (router) =>
      router.service(VaultQueryController, {
        getMine: () => samples.vault({ id: "vlt_00000000000000000000000002", name: "My vault", slug: "my-vault", org: ORG_ID }),
        list: () => ({
          entries: [
            samples.vault({ id: "vlt_00000000000000000000000003", name: "Production", slug: "production", org: ORG_ID }),
            samples.vault({ id: "vlt_00000000000000000000000004", name: "Ledger service", slug: "ledger-service", org: ORG_ID }),
          ],
        }),
      }),
  );
}

/**
 * Vaults in a new organization after a person saved their first secret,
 * `CANARY`, to My vault: the secret listed under My vault, no shared vault
 * yet. A tester task's set-up has its reader do exactly this.
 */
export function settingsMyVaultSecretScene(): Drawing {
  const mine = samples.vault({ id: "vlt_00000000000000000000000002", name: "My vault", slug: "my-vault", org: ORG_ID });
  if (mine.spec) mine.spec.secrets = { CANARY: create(VaultSecretSchema, {}) };
  return settingsScene(
    () => <VaultsSection />,
    (router) =>
      router.service(VaultQueryController, {
        getMine: () => mine,
        list: () => ({ entries: [] }),
      }),
  );
}

/** A shared vault with what it is for and the names of the secrets it holds; the values are never read. */
function sharedVault(n: number, name: string, description: string, secrets: Readonly<Record<string, string>>): Vault {
  const vault = samples.vault({ id: `vlt_0000000000000000000000001${n}`, name, slug: name.toLowerCase().replace(/\s+/g, "-"), org: ORG_ID });
  if (vault.spec) {
    vault.spec.description = description;
    vault.spec.secrets = Object.fromEntries(Object.entries(secrets).map(([key, what]) => [key, create(VaultSecretSchema, { description: what })]));
  }
  return vault;
}

/** An organization's eight shared vaults, the long list a busy organization has. */
const SHARED_VAULTS: readonly Vault[] = [
  sharedVault(0, "Production", "The keys the production agents run with", { STRIPE_KEY: "Charges and refunds", LEDGER_TOKEN: "Reads the general ledger", SLACK_BOT_TOKEN: "Posts the daily report" }),
  sharedVault(1, "Ledger service", "The ledger's read-only service account", { LEDGER_TOKEN: "Reads the general ledger" }),
  sharedVault(2, "Payroll", "The payroll provider's API", { PAYROLL_KEY: "Reads pay runs" }),
  sharedVault(3, "Card statements", "The corporate card's export", { CARD_EXPORT_TOKEN: "Downloads statements" }),
  sharedVault(4, "Vendor onboarding", "Tax forms and bank details intake", { DOCS_BUCKET_KEY: "Files the forms" }),
  sharedVault(5, "Staging", "Keys for the staging agents", { STRIPE_TEST_KEY: "Test-mode charges" }),
  sharedVault(6, "Support desk", "The helpdesk's API", { HELPDESK_TOKEN: "Reads and answers tickets" }),
  sharedVault(7, "Analytics", "The warehouse's read-only role", { WAREHOUSE_URL: "Connects to the warehouse" }),
];

/** Vaults for an organization with many shared vaults, the first opened to its secrets: a long list with an open row. */
export function settingsVaultsOpenScene(): Drawing {
  return settingsScene(
    () => <VaultsSection />,
    (router) =>
      router.service(VaultQueryController, {
        getMine: () => samples.vault({ id: "vlt_00000000000000000000000002", name: "My vault", slug: "my-vault", org: ORG_ID }),
        list: () => ({ entries: [...SHARED_VAULTS] }),
      }),
  );
}

/** Vaults when the server does not answer: both of the page's reads fail, each where its list would be. */
export function settingsVaultsFailedScene(): Drawing {
  const down = () => {
    throw new ConnectError("the vault service did not answer", Code.Unavailable);
  };
  return settingsScene(
    () => <VaultsSection />,
    (router) => router.service(VaultQueryController, { getMine: down, list: down }),
  );
}

/** Service accounts for a member of the organization, who may not manage them: the page's denial. */
export function settingsServiceAccountsDeniedScene(): Drawing {
  return settingsScene(
    () => <ServiceAccountsSection />,
    (router) => router.service(GrantQueryController, { checkMyPermission: () => ({ isAuthorized: false }) }),
  );
}

/** Billing on Stigmer Cloud. */
export function settingsBillingScene(): Drawing {
  return settingsScene(
    () => <BillingSection />,
    (router) => {
      router.service(BillingCommandController, { getOrCreateBillingAccount: () => BILLING_ACCOUNT });
      router.service(PlanQueryController, { list: () => ({ entries: [...PLANS] }) });
      router.service(SubscriptionQueryController, {
        getForOrg: () => TEAM_SUBSCRIPTION,
        getAgentHours: () => TEAM_AGENT_HOURS,
        getPeriodEstimate: () => TEAM_ESTIMATE,
      });
    },
  );
}

/** Usage: the organization's figures. */
export function settingsUsageScene(): Drawing {
  return settingsScene(
    () => <UsageSection />,
    (router) => router.service(RunQueryController, { getOrgUsageReport: () => BUSY_WEEK_USAGE }),
  );
}

/** Teams on the open-source server, which serves none: the edition notice. */
export function settingsTeamsOssScene(): Drawing {
  return settingsScene(() => <TeamsSection />, () => {}, "local");
}

/** The model catalogue, for a platform operator. */
export function settingsModelCatalogScene(): Drawing {
  return settingsScene(
    () => <ModelCatalogConsole />,
    (router) => router.service(BillingQueryController, { listModelPricingBaselines: () => ({ entries: [...PRICING_BASELINES] }) }),
  );
}
