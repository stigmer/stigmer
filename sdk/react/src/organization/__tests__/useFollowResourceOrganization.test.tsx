/**
 * Pins useFollowResourceOrganization: any page's shell follows the thing it
 * shows into that thing's organization, by the rule the session page keeps
 * (its own cases are `useFollowSessionOrganization.test.tsx`).
 *
 * - an agent of another of the person's organizations makes that one
 *   active, and the choice is persisted like any switch;
 * - an agent of an organization the person does not belong to (a share)
 *   switches nothing;
 * - it aligns once per visit to a thing, and follows again for another;
 * - without an OrgProvider it does nothing, and doesn't throw.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import type { Organization } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/api_pb";
import { StigmerContext } from "@stigmer/react-core";
import { FetchCache, FetchCacheContext } from "@stigmer/react-core/internal";
import { OrgProvider, useOrg } from "../OrgProvider";
import { useFollowResourceOrganization } from "../useFollowResourceOrganization";

const ACME_ID = "org_01jaaaaaaaaaaaaaaaaaaaaaaa";
const GLOBEX_ID = "org_01jbbbbbbbbbbbbbbbbbbbbbbb";
const acme = { metadata: { id: ACME_ID, slug: "acme", name: "Acme" } } as Organization;
const globex = { metadata: { id: GLOBEX_ID, slug: "globex", name: "Globex" } } as Organization;

function wrapper({ children }: { children: ReactNode }) {
  const client = {
    organization: { listMine: vi.fn(async () => ({ entries: [acme, globex], nextPageToken: "" })) },
  };
  return (
    <StigmerContext.Provider value={client as never}>
      <FetchCacheContext.Provider value={new FetchCache()}>
        <OrgProvider>{children}</OrgProvider>
      </FetchCacheContext.Provider>
    </StigmerContext.Provider>
  );
}

function renderFollowing(id: string, org: string) {
  return renderHook(
    ({ thing }: { thing: { readonly id: string; readonly org: string } }) => {
      useFollowResourceOrganization(thing.id, thing.org);
      return useOrg();
    },
    { wrapper, initialProps: { thing: { id, org } } },
  );
}

describe("useFollowResourceOrganization", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("stigmer:activeOrg", ACME_ID);
  });

  it("makes an agent's organization active when the person belongs to it, and persists it", async () => {
    const { result } = renderFollowing("agt_ledger", GLOBEX_ID);
    await waitFor(() => expect(result.current.activeOrg?.metadata?.slug).toBe("globex"));
    expect(localStorage.getItem("stigmer:activeOrg")).toBe(GLOBEX_ID);
  });

  it("switches nothing for an agent shared from an organization the person does not belong to", async () => {
    const { result } = renderFollowing("agt_shared", "org_01jcccccccccccccccccccccccc");
    await waitFor(() => expect(result.current.activeOrg).not.toBeNull());
    // act flushes every pending effect and the state updates they make, so
    // a switch the hook would make has landed before the assertion.
    await act(async () => {});
    expect(result.current.activeOrg?.metadata?.slug).toBe("acme");
  });

  it("aligns once per visit, and follows again for another thing", async () => {
    const { result, rerender } = renderFollowing("agt_ledger", GLOBEX_ID);
    await waitFor(() => expect(result.current.activeOrg?.metadata?.slug).toBe("globex"));
    act(() => result.current.setActiveOrg(acme));
    rerender({ thing: { id: "agt_ledger", org: GLOBEX_ID } });
    await act(async () => {});
    expect(result.current.activeOrg?.metadata?.slug).toBe("acme");
    rerender({ thing: { id: "agt_payroll", org: GLOBEX_ID } });
    await waitFor(() => expect(result.current.activeOrg?.metadata?.slug).toBe("globex"));
  });

  it("does nothing without an OrgProvider", () => {
    expect(() => renderHook(() => useFollowResourceOrganization("agt_ledger", GLOBEX_ID))).not.toThrow();
  });
});
