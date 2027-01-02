/**
 * useOrgSlugForId and useOrgIdForRef translate between an organization's id
 * and slug for the person's own organizations, the one they have open (a
 * child organization outside their list) and the parents their
 * organizations name, and hand back anything else unchanged, including when
 * no OrgProvider is mounted; useKnownOrgSlug answers nothing for an
 * organization it can't name, and useQualifiedSlug writes `<org>/<slug>`
 * for one it can name, by id or slug, and the resource's slug alone for
 * any other.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, waitFor, cleanup } from "@testing-library/react";
import type { ReactNode } from "react";
import type { Organization } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/api_pb";
import { StigmerContext } from "@stigmer/react-core";
import { OrgProvider, findOrgByRef, useOrg } from "../OrgProvider";
import { useKnownOrgSlug, useOrgIdForRef, useOrgSlugForId, useQualifiedSlug } from "../useOrgRefs";

afterEach(cleanup);

const ACME_ID = "org_01jaaaaaaaaaaaaaaaaaaaaaaa";
const GLOBEX_ID = "org_01jbbbbbbbbbbbbbbbbbbbbbbb";
const CHILD_ID = "org_01jccccccccccccccccccccccc";

const orgs = [
  { metadata: { id: ACME_ID, slug: "acme", name: "Acme" } },
  { metadata: { id: GLOBEX_ID, slug: "globex", name: "Globex" } },
] as Organization[];

const child = {
  metadata: { id: CHILD_ID, slug: "acme-customer", name: "Customer" },
  spec: { parentOrg: ACME_ID },
} as Organization;

function wrapper({ children }: { children: ReactNode }) {
  const client = {
    organization: {
      listMine: vi.fn().mockResolvedValue({ entries: orgs, nextPageToken: "" }),
      get: vi.fn().mockResolvedValue(child),
    },
  };
  return (
    <StigmerContext.Provider value={client as never}>
      <OrgProvider>{children}</OrgProvider>
    </StigmerContext.Provider>
  );
}

function renderRefs() {
  return renderHook(
    () => ({
      loaded: useOrg().orgs.length > 0,
      activeId: useOrg().activeOrg?.metadata?.id,
      slugFor: useOrgSlugForId(),
      idFor: useOrgIdForRef(),
      qualified: useQualifiedSlug(),
    }),
    { wrapper },
  );
}

describe("useOrgSlugForId", () => {
  beforeEach(() => localStorage.clear());

  it("answers the slug of one of the person's organizations", async () => {
    const { result } = renderRefs();
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.slugFor(ACME_ID)).toBe("acme");
    expect(result.current.slugFor(GLOBEX_ID)).toBe("globex");
  });

  it("hands back an id it does not know", async () => {
    const { result } = renderRefs();
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.slugFor("org_01jzzzzzzzzzzzzzzzzzzzzzzz")).toBe(
      "org_01jzzzzzzzzzzzzzzzzzzzzzzz",
    );
    expect(result.current.slugFor("")).toBe("");
  });

  it("hands back its input when no OrgProvider is mounted", () => {
    const { result } = renderHook(() => useOrgSlugForId());
    expect(result.current(ACME_ID)).toBe(ACME_ID);
  });
});

describe("useOrgIdForRef", () => {
  beforeEach(() => localStorage.clear());

  it("answers the id an id or a current slug names", async () => {
    const { result } = renderRefs();
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.idFor("acme")).toBe(ACME_ID);
    expect(result.current.idFor(ACME_ID)).toBe(ACME_ID);
  });

  it("hands back a reference it does not know", async () => {
    const { result } = renderRefs();
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.idFor("initech")).toBe("initech");
  });
});

describe("useQualifiedSlug", () => {
  beforeEach(() => localStorage.clear());

  it("writes the organization's slug before the resource's, named by id or by slug", async () => {
    const { result } = renderRefs();
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.qualified(GLOBEX_ID, "reviewer")).toBe("globex/reviewer");
    expect(result.current.qualified("globex", "reviewer")).toBe("globex/reviewer");
  });

  it("writes the resource's slug alone for an organization it can't name", async () => {
    const { result } = renderRefs();
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.qualified("org_01jzzzzzzzzzzzzzzzzzzzzzzz", "reviewer")).toBe("reviewer");
    expect(result.current.qualified("", "reviewer")).toBe("reviewer");
  });

  it("writes the resource's slug alone when no OrgProvider is mounted", () => {
    const { result } = renderHook(() => useQualifiedSlug());
    expect(result.current(ACME_ID, "reviewer")).toBe("reviewer");
  });
});

describe("findOrgByRef", () => {
  it("finds an organization by id first, then by slug", () => {
    expect(findOrgByRef(orgs, ACME_ID)?.metadata?.slug).toBe("acme");
    expect(findOrgByRef(orgs, "acme")?.metadata?.id).toBe(ACME_ID);
  });

  it("names no organization for an empty reference, even one whose id and slug are unset", () => {
    const withBlank = [...orgs, { metadata: { id: "", slug: "", name: "Blank" } }] as Organization[];
    expect(findOrgByRef(withBlank, "")).toBeUndefined();
  });
});

describe("an opened organization outside the person's list", () => {
  beforeEach(() => localStorage.clear());

  it("resolves both ways while it is the active one", async () => {
    localStorage.setItem("stigmer:activeOrg", CHILD_ID);
    const { result } = renderRefs();
    await waitFor(() => expect(result.current.activeId).toBe(CHILD_ID));
    expect(result.current.slugFor(CHILD_ID)).toBe("acme-customer");
    expect(result.current.idFor("acme-customer")).toBe(CHILD_ID);
    expect(result.current.slugFor(ACME_ID)).toBe("acme");
  });
});

describe("the parent a child organization's read names", () => {
  beforeEach(() => localStorage.clear());

  const INITECH_ID = "org_01jdddddddddddddddddddddddd";
  const parentRead = (withParent: boolean) =>
    ({
      metadata: { id: CHILD_ID, slug: "initech-east", name: "Initech East" },
      spec: { parentOrg: INITECH_ID },
      ...(withParent ? { status: { parent: { slug: "initech", name: "Initech" } } } : {}),
    }) as Organization;

  function renderChild(withParent: boolean) {
    const client = {
      organization: { listMine: vi.fn().mockResolvedValue({ entries: [parentRead(withParent)], nextPageToken: "" }) },
    };
    return renderHook(
      () => ({
        loaded: useOrg().orgs.length > 0,
        slugFor: useOrgSlugForId(),
        idFor: useOrgIdForRef(),
        known: useKnownOrgSlug(),
      }),
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <StigmerContext.Provider value={client as never}>
            <OrgProvider>{children}</OrgProvider>
          </StigmerContext.Provider>
        ),
      },
    );
  }

  it("names the parent both ways, though the person can't read it", async () => {
    const { result } = renderChild(true);
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.slugFor(INITECH_ID)).toBe("initech");
    expect(result.current.idFor("initech")).toBe(INITECH_ID);
    expect(result.current.known(INITECH_ID)).toBe("initech");
    expect(result.current.known(CHILD_ID)).toBe("initech-east");
  });

  it("names nothing an organization of theirs doesn't name, as before the server sent parents", async () => {
    const { result } = renderChild(false);
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.slugFor(INITECH_ID)).toBe(INITECH_ID);
    expect(result.current.idFor("initech")).toBe("initech");
    expect(result.current.known(INITECH_ID)).toBeUndefined();
    expect(result.current.known(ACME_ID)).toBeUndefined();
  });
});
