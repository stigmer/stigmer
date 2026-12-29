/**
 * Pins who OrgMembersPanel calls a member, and its reading of the owner rule
 * (the server asks `can_assign_roles` on the organization before any change
 * to its owner role).
 *
 * Who is a member: the organization's access list also holds the accounts a
 * mint created for people of the organization's own product, each with
 * the embedding sign-in role. The panel lists and counts the organization's people
 * only; those accounts sit apart in a collapsed group that names how many
 * there are, whose Remove says that signing in through the product again
 * does not restore the access. The organization's service accounts sit
 * apart the same way, in a collapsed "Service accounts" group that lists
 * them read-only and links to the settings page that manages them; they are
 * not counted either. The count is read from the list itself, so it always
 * equals the rows shown.
 *
 * The owner rule:
 *
 *   - a caller who may not assign owner is offered no change and no removal
 *     on an owner's row, and no owner in the role picker for anyone else;
 *     an owner is offered all of them;
 *   - a role change grants the new role before it revokes the old one, so
 *     a refused grant leaves the member with the role they had.
 *
 * Every change is a grant or a revocation, which the server asks
 * `can_grant_access` on the organization for: a caller it refuses (a member
 * reading the list) is offered no change and no removal on any row.
 *
 * The data hooks are stubbed: each is proven by its own tests, and the
 * permission answer is the one question this panel adds.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { create } from "@bufbuild/protobuf";
import {
  PrincipalAccessSchema,
  type PrincipalAccess,
} from "@stigmer/apis/ai/stigmer/iam/grant/v1/io_pb";
import type { GrantSpec } from "@stigmer/apis/ai/stigmer/iam/grant/v1/spec_pb";
import { IamRole } from "@stigmer/apis/ai/stigmer/iam/v1/enum_pb";
import { IdentityAccountProvisioningMode } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/enum_pb";

const state = vi.hoisted(() => ({
  members: [] as PrincipalAccess[],
  canAssignOwner: false,
  canGrant: true,
  canOpenServiceAccounts: true,
  singleOrg: true as boolean | undefined,
  checked: [] as string[],
  calls: [] as string[],
  createFails: false,
  revokeFails: false,
}));

// The server's posture and the active organization, for how a line names it.
vi.mock("../../server-info.js", () => ({ useSingleOrg: () => state.singleOrg }));
vi.mock("../../organization/OrgProvider.js", () => ({
  useOptionalOrg: () => ({ activeOrg: { metadata: { id: "acme", slug: "acme" } } }),
}));
vi.mock("../useResourceAccess.js", () => ({
  useResourceAccess: () => ({
    members: state.members,
    isLoading: false,
    error: null,
    refetch: () => {},
  }),
}));
vi.mock("@stigmer/react-core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@stigmer/react-core")>()),
  useWhoAmI: () => ({ account: { metadata: { id: "ida_me" } } }),
}));
vi.mock("../useOwnerAssignment.js", () => ({
  useOwnerAssignment: () => ({
    canAssignOwner: state.canAssignOwner,
    unassignable: state.canAssignOwner ? [] : [IamRole.owner],
  }),
}));
vi.mock("../useCheckPermission.js", () => ({
  useCheckPermission: (resource: { kind: string; id: string } | null, relation: string, options?: { fail?: string }) => {
    state.checked.push(`${resource?.kind}:${resource?.id} ${relation} ${options?.fail ?? "open"}`);
    const allowed =
      relation === "can_grant_access" ? state.canGrant : relation === "can_create_identity_account" ? state.canOpenServiceAccounts : true;
    return { allowed, isLoading: false, error: null, refetch: () => {} };
  },
}));
vi.mock("../useRevokeOrgAccess.js", () => ({
  useRevokeOrgAccess: () => ({
    revoke: async (memberId: string) => {
      state.calls.push(`revoke ${memberId}`);
      if (state.revokeFails) {
        state.revokeFails = false;
        throw new Error("the organization must keep at least one owner");
      }
    },
    isRevoking: false,
    error: null,
  }),
}));
vi.mock("../useCreateGrant.js", () => ({
  useCreateGrant: () => ({
    create: async (spec: GrantSpec) => {
      state.calls.push(`create ${spec.relation}`);
      if (state.createFails) {
        throw new Error("only an owner of the organization can grant, revoke or remove the owner role");
      }
    },
    isCreating: false,
  }),
}));
vi.mock("../useDeleteGrant.js", () => ({
  useDeleteGrant: () => ({
    remove: async (spec: GrantSpec) => {
      state.calls.push(`delete ${spec.relation}`);
    },
    isDeleting: false,
  }),
}));

import { OrgMembersPanel } from "../OrgMembersPanel";

function member(id: string, name: string, role: string): PrincipalAccess {
  return create(PrincipalAccessSchema, {
    principal: { kind: "identity_account", id, name },
    roles: [{ role: { code: role, name: role } }],
  });
}

/** An account a mint created, holding the embedding sign-in role. */
function productUser(id: string, name: string, role = "viewer"): PrincipalAccess {
  return create(PrincipalAccessSchema, {
    principal: {
      kind: "identity_account",
      id,
      name,
      identityOrigin: { provisioningMode: IdentityAccountProvisioningMode.app_user },
    },
    roles: [{ role: { code: role, name: role } }],
  });
}

/** The count badge beside the "People" heading, or `null` when none shows. */
function membersBadge(): string | null {
  return screen.getByText("People").nextElementSibling?.textContent ?? null;
}

/** An organization's service account, holding its one role. */
function serviceAccount(id: string, name: string, role = "member"): PrincipalAccess {
  return create(PrincipalAccessSchema, {
    principal: {
      kind: "identity_account",
      id,
      name,
      identityOrigin: { provisioningMode: IdentityAccountProvisioningMode.service_account },
    },
    roles: [{ role: { code: role, name: role } }],
  });
}

const PRODUCT_GROUP = /^Users from your product/;
const SERVICE_ACCOUNT_GROUP = /^Service accounts/;

afterEach(() => {
  cleanup();
  state.members = [];
  state.canAssignOwner = false;
  state.canGrant = true;
  state.canOpenServiceAccounts = true;
  state.singleOrg = true;
  state.checked = [];
  state.calls = [];
  state.createFails = false;
  state.revokeFails = false;
});

describe("OrgMembersPanel and who is a member", () => {
  it("lists and counts the organization's people, not the accounts its product provisioned", () => {
    state.members = [
      member("ida_root", "Root", "owner"),
      productUser("ida_pc_1", "Customer One"),
      member("ida_dave", "Dave", "member"),
    ];
    render(<OrgMembersPanel org="acme" />);

    const people = within(screen.getByRole("list", { name: "Organization members" }));
    expect(people.getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      expect.stringContaining("Root"),
      expect.stringContaining("Dave"),
    ]);
    expect(membersBadge()).toBe("2");
    expect(screen.queryByText("Customer One")).toBeNull();
  });

  it("keeps the product's users in a collapsed group that names how many there are", () => {
    state.members = [
      member("ida_dave", "Dave", "member"),
      productUser("ida_pc_1", "Customer One"),
      productUser("ida_pc_2", "Customer Two"),
    ];
    render(<OrgMembersPanel org="acme" />);

    const toggle = screen.getByRole("button", { name: PRODUCT_GROUP });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.textContent).toContain("2");
    expect(screen.queryByRole("list", { name: "Users from your product" })).toBeNull();

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const group = within(screen.getByRole("list", { name: "Users from your product" }));
    expect(group.getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      expect.stringContaining("Customer One"),
      expect.stringContaining("Customer Two"),
    ]);

    fireEvent.click(toggle);
    expect(screen.queryByRole("list", { name: "Users from your product" })).toBeNull();
  });

  it("says, before removing one of the product's users, that signing in again does not restore the access", () => {
    state.members = [member("ida_dave", "Dave", "member"), productUser("ida_pc_1", "Customer One")];
    render(<OrgMembersPanel org="acme" />);

    fireEvent.click(screen.getByRole("button", { name: PRODUCT_GROUP }));
    fireEvent.click(screen.getByRole("button", { name: "Remove Customer One" }));
    expect(screen.getByText(/signing in through it again does not restore it/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove Dave" }));
    expect(screen.getByText(/They lose access to everything in it/)).toBeTruthy();
    expect(screen.queryByText(/does not restore it/)).toBeNull();
  });

  it("names the organization in the remove dialog only where the server holds several", () => {
    state.members = [member("ida_dave", "Dave", "member")];
    state.singleOrg = false;
    render(<OrgMembersPanel org="acme" />);
    fireEvent.click(screen.getByRole("button", { name: "Remove Dave" }));
    expect(within(screen.getByRole("dialog")).getByRole("heading", { name: "Remove Dave from acme?" })).toBeTruthy();
    cleanup();

    // A server that holds one organization never names it.
    state.singleOrg = true;
    render(<OrgMembersPanel org="acme" />);
    fireEvent.click(screen.getByRole("button", { name: "Remove Dave" }));
    expect(within(screen.getByRole("dialog")).getByRole("heading", { name: "Remove Dave from this organization?" })).toBeTruthy();
  });

  it("removes someone from the dialog that asks, and says a refusal there with Try again", async () => {
    state.members = [member("ida_dave", "Dave", "member")];
    state.revokeFails = true;
    render(<OrgMembersPanel org="acme" />);

    fireEvent.click(screen.getByRole("button", { name: "Remove Dave" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Remove Dave from this organization?" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));
    expect(await within(dialog).findByText("Couldn't remove Dave.")).toBeTruthy();
    expect(dialog.textContent).toMatch(/at least one owner/);

    fireEvent.click(within(dialog).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(state.calls.filter((c) => c.startsWith("revoke"))).toEqual(["revoke ida_dave", "revoke ida_dave"]);
  });

  it("holds the owner rule in the product's group too", () => {
    state.members = [member("ida_dave", "Dave", "member"), productUser("ida_pc_owner", "Promoted", "owner")];
    render(<OrgMembersPanel org="acme" />);

    fireEvent.click(screen.getByRole("button", { name: PRODUCT_GROUP }));
    expect(screen.queryByRole("button", { name: "Remove Promoted" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Change Promoted's role" })).toBeNull();
  });

  it("renders no group when no account came from the product, and says so when only such accounts hold a role", () => {
    state.members = [member("ida_dave", "Dave", "member")];
    render(<OrgMembersPanel org="acme" />);
    expect(screen.queryByRole("button", { name: PRODUCT_GROUP })).toBeNull();
    cleanup();

    state.members = [productUser("ida_pc_1", "Customer One")];
    render(<OrgMembersPanel org="acme" />);
    expect(screen.getByText("No members yet")).toBeTruthy();
    expect(membersBadge()).toBeNull();
    expect(screen.getByRole("button", { name: PRODUCT_GROUP })).toBeTruthy();
  });
});

describe("OrgMembersPanel and service accounts", () => {
  it("draws member and service account initials on the theme's avatar colour", () => {
    state.members = [member("ida_dave", "Dave", "member"), serviceAccount("ida_sa_ci", "ci-deploy")];
    render(<OrgMembersPanel org="acme" />);

    fireEvent.click(screen.getByRole("button", { name: SERVICE_ACCOUNT_GROUP }));
    const people = within(screen.getByRole("list", { name: "Organization members" }));
    const accounts = within(screen.getByRole("list", { name: "Service accounts" }));
    expect.soft(people.getByText("D").classList).toContain("stg:bg-avatar");
    expect.soft(accounts.getByText("C").classList).toContain("stg:bg-avatar");
  });

  it("leaves service accounts out of the people and the count, in a collapsed group of their own", () => {
    state.members = [
      member("ida_dave", "Dave", "member"),
      serviceAccount("ida_sa_ci", "ci-deploy", "admin"),
      productUser("ida_pc_1", "Customer One"),
    ];
    render(<OrgMembersPanel org="acme" />);

    const people = within(screen.getByRole("list", { name: "Organization members" }));
    expect(people.getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      expect.stringContaining("Dave"),
    ]);
    expect(membersBadge()).toBe("1");

    const toggle = screen.getByRole("button", { name: SERVICE_ACCOUNT_GROUP });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.textContent).toContain("1");
    expect(screen.queryByText("ci-deploy")).toBeNull();

    fireEvent.click(toggle);
    const group = within(screen.getByRole("list", { name: "Service accounts" }));
    expect(group.getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      expect.stringContaining("ci-deploy"),
    ]);
    expect(group.getByText("admin")).toBeTruthy();
  });

  it("lists them read only and links to the page that manages them", () => {
    state.canAssignOwner = true;
    state.members = [member("ida_dave", "Dave", "member"), serviceAccount("ida_sa_ci", "ci-deploy")];
    render(<OrgMembersPanel org="acme" />);

    fireEvent.click(screen.getByRole("button", { name: SERVICE_ACCOUNT_GROUP }));
    expect(screen.queryByRole("button", { name: "Remove ci-deploy" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Change ci-deploy's role" })).toBeNull();
    expect(
      screen.getByRole("link", { name: "Service accounts" }).getAttribute("href"),
    ).toBe("/settings/service-accounts");
  });

  it("links where the host says the page is", () => {
    state.members = [serviceAccount("ida_sa_ci", "ci-deploy")];
    render(<OrgMembersPanel org="acme" serviceAccountsHref="#/settings/service-accounts" />);
    expect(
      screen.getByRole("link", { name: "Service accounts" }).getAttribute("href"),
    ).toBe("#/settings/service-accounts");
    expect(screen.getByText("No members yet")).toBeTruthy();
  });

  it("renders no group when the organization has no service account", () => {
    state.members = [member("ida_dave", "Dave", "member")];
    render(<OrgMembersPanel org="acme" />);
    expect(screen.queryByRole("button", { name: SERVICE_ACCOUNT_GROUP })).toBeNull();
    // Where they would be is said all the same, to who may open that page.
    expect(screen.getByText(/Service accounts hold roles too; they.re listed under/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Service accounts" }).getAttribute("href")).toBe("/settings/service-accounts");
  });

  it("says nothing of service accounts to who may not open their page, when none are listed", () => {
    state.canOpenServiceAccounts = false;
    state.members = [member("ida_dave", "Dave", "member")];
    render(<OrgMembersPanel org="acme" />);
    expect(state.checked).toContain("organization:acme can_create_identity_account closed");
    expect(screen.queryByText(/Service accounts hold roles too/)).toBeNull();
    expect(screen.queryByRole("link", { name: "Service accounts" })).toBeNull();
  });

  it("still says where service accounts are when some are listed here", () => {
    state.canOpenServiceAccounts = false;
    state.members = [member("ida_dave", "Dave", "member"), serviceAccount("ida_sa_ci", "ci-deploy")];
    render(<OrgMembersPanel org="acme" />);
    expect(screen.getByText(/Service accounts hold roles too/)).toBeTruthy();
  });
});

describe("OrgMembersPanel and who may change roles", () => {
  it("offers a caller the server refuses can_grant_access no change and no removal on any row", () => {
    state.canGrant = false;
    state.members = [member("ida_root", "Root", "owner"), member("ida_ann", "Ann", "admin"), member("ida_dave", "Dave", "member")];
    render(<OrgMembersPanel org="acme" />);

    expect(state.checked).toContain("organization:acme can_grant_access closed");
    for (const name of ["Root", "Ann", "Dave"]) {
      expect(screen.queryByRole("button", { name: `Remove ${name}` })).toBeNull();
      expect(screen.queryByRole("button", { name: `Change ${name}'s role` })).toBeNull();
    }
  });

  it("offers the same caller every control on a member's row once the server says yes", () => {
    state.members = [member("ida_dave", "Dave", "member")];
    render(<OrgMembersPanel org="acme" />);

    expect(screen.getByRole("button", { name: "Remove Dave" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Change Dave's role" })).toBeTruthy();
  });
});

describe("OrgMembersPanel and the owner role", () => {
  it("offers a caller who is no owner nothing on an owner's row, and no owner in the picker", () => {
    state.members = [member("ida_root", "Root", "owner"), member("ida_dave", "Dave", "member")];
    render(<OrgMembersPanel org="acme" />);

    expect(screen.queryByRole("button", { name: "Change Root's role" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove Root" })).toBeNull();
    expect(screen.getByRole("button", { name: "Remove Dave" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Change Dave's role" }));
    expect(screen.queryByRole("radio", { name: /^Owner/ })).toBeNull();
    expect(screen.getByRole("radio", { name: /^Admin/ })).toBeTruthy();
  });

  it("offers an owner every control on every row, owner in the picker included", () => {
    state.canAssignOwner = true;
    state.members = [member("ida_root", "Root", "owner"), member("ida_dave", "Dave", "member")];
    render(<OrgMembersPanel org="acme" />);

    expect(screen.getByRole("button", { name: "Remove Root" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Change Dave's role" }));
    expect(screen.getByRole("radio", { name: /^Owner/ })).toBeTruthy();
  });

  it("grants the new role before it revokes the old one", async () => {
    state.canAssignOwner = true;
    state.members = [member("ida_dave", "Dave", "member")];
    render(<OrgMembersPanel org="acme" />);

    fireEvent.click(screen.getByRole("button", { name: "Change Dave's role" }));
    fireEvent.click(screen.getByRole("radio", { name: /^Admin/ }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(state.calls).toEqual(["create admin", "delete member"]));
  });

  it("revokes nothing when the new role is refused, so the member keeps the one they had", async () => {
    state.canAssignOwner = true;
    state.createFails = true;
    state.members = [member("ida_dave", "Dave", "member")];
    render(<OrgMembersPanel org="acme" />);

    fireEvent.click(screen.getByRole("button", { name: "Change Dave's role" }));
    fireEvent.click(screen.getByRole("radio", { name: /^Owner/ }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(state.calls).toEqual(["create owner"]);
  });
});
