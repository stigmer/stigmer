// Who and where at the sidebar's edges, for the names that used to be hard
// to read. The organization switcher with a long name and slug, closed (each
// line kept to one row, its whole text on hover) and open (each organization
// wrapped in full where a person chooses, stigmer#3630); beside it an
// organization a sign-up named from its address, whose slug only repeats its
// name and is drawn once. The account chip of a person whose name is their
// email, as a new hosted account's is: the email once, on the name's line
// (stigmer#3629).
import type { ConnectRouter } from "@connectrpc/connect";
import { PlatformQueryController } from "@stigmer/apis/ai/stigmer/platform/v1/server_info_pb";
import { OrganizationQueryController } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/query_pb";
import { UserMenu, WorkspaceSidebar } from "@stigmer/react-sdk/console";
import { samples } from "@stigmer/react-sdk/test";
import type { Drawing } from "./drawing.ts";

/** An organization whose name and slug are longer than the sidebar is wide. */
const LONG = samples.organization({
  id: "org_00000000000000000000000001",
  name: "Acme Trading and Logistics International",
  slug: "acme-trading-and-logistics-intl",
});

/** An organization a sign-up named from the person's address: its name is its slug, cut to 15 characters. */
const FROM_ADDRESS = samples.organization({ id: "org_00000000000000000000000002", name: "dana-reyes-walk", slug: "dana-reyes-walk" });

function routes(router: ConnectRouter): void {
  // Several organizations: the sidebar shows the switcher.
  router.service(PlatformQueryController, { getServerInfo: () => ({ singleOrg: false, authenticationRequired: true }) });
  router.service(OrganizationQueryController, {
    listMine: () => samples.organizationList([LONG, FROM_ADDRESS]),
    get: () => LONG,
  });
}

function Sidebar({ user }: { readonly user: { readonly name?: string; readonly email: string } }) {
  return (
    // The console's frame: a 240px column that clips, holding the sidebar as a block (AppShell's "w-60" pair), so a
    // long name meets the width a person's sidebar has rather than widening a flex row.
    <div style={{ display: "flex", minHeight: 480 }}>
      <div style={{ width: 240, flex: "none", overflow: "hidden" }}>
        <WorkspaceSidebar
          activeNav="new-session"
          renderLink={({ href, children, id: _id, active: _active, ...rest }) => (
            <a href={href} {...rest} style={{ textDecoration: "none" }} onClick={(event) => event.preventDefault()}>
              {children}
            </a>
          )}
          recentActivity={{ entries: [] }}
          footer={<UserMenu user={user} onSignOut={() => {}} />}
          now={new Date("2026-11-14T10:00:00Z")}
        />
      </div>
    </div>
  );
}

/** The switcher with a long organization's name and slug, and a real name above the email in the chip. */
export function sidebarOrgLongScene(): Drawing {
  return { inOrganization: true, routes, render: () => <Sidebar user={{ name: "Dana Reyes", email: "dana@example.com" }} /> };
}

/** The chip of a person whose name is their email: the email once. */
export function sidebarAccountEmailOnlyScene(): Drawing {
  return {
    inOrganization: true,
    routes,
    render: () => <Sidebar user={{ name: "dana.reyes+walk@example.com", email: "dana.reyes+walk@example.com" }} />,
  };
}
