/**
 * OrgProvider remembers the active organization by its id: a choice
 * survives a reload under `stigmer:activeOrg`, survives a rename of the
 * chosen organization (its slug changes, its id does not), and `refresh`
 * selects the organization a target names by id or by slug. A remembered
 * value that names no organization, or is empty, falls back to the first.
 *
 * A remembered (or refresh-named) organization outside the person's list,
 * a child organization its parent's admin opened, is read once by `get`:
 * answered, it stays active and remembered while the list stays the
 * person's own; refused (not found, permission denied), the first listed
 * organization is selected; any other failure is the provider's error,
 * which `retry` recovers from.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook, waitFor, cleanup } from "@testing-library/react";
import type { ReactNode } from "react";
import { Code } from "@connectrpc/connect";
import { StigmerError } from "@stigmer/client";
import type { Organization } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/api_pb";
import { StigmerContext } from "@stigmer/react-core";
import { FetchCache } from "@stigmer/react-core/internal";
import { FetchCacheContext } from "@stigmer/react-core/internal";
import { OrgProvider, rememberActiveOrg, useActiveOrgId, useActiveOrgSlug, useOrg } from "../OrgProvider";

afterEach(cleanup);

const ACME_ID = "org_01jaaaaaaaaaaaaaaaaaaaaaaa";
const GLOBEX_ID = "org_01jbbbbbbbbbbbbbbbbbbbbbbb";

const CHILD_ID = "org_01jccccccccccccccccccccccc";

function org(id: string, slug: string, parentOrg = ""): Organization {
  return { metadata: { id, slug, name: slug }, spec: { parentOrg } } as Organization;
}

const notFound = () => new StigmerError("not-found", "organization not found", Code.NotFound);

/**
 * Each fetch answers the next list; the last one repeats. `get` reads an
 * organization outside the list; by default the server knows none.
 */
function createMockStigmer(
  lists: Organization[][],
  get: (ref: string) => Promise<Organization> = async () => {
    throw notFound();
  },
) {
  let calls = 0;
  const listMine = vi.fn(async () => {
    const entries = lists[Math.min(calls, lists.length - 1)];
    calls += 1;
    return { entries, nextPageToken: "" };
  });
  return { organization: { listMine, get: vi.fn(get) } } as never;
}

function getMock(client: unknown) {
  return (client as { organization: { get: ReturnType<typeof vi.fn> } }).organization.get;
}

function renderOrg(client: unknown, cache: FetchCache | null = null) {
  return renderHook(
    () => ({ ctx: useOrg(), id: useActiveOrgId(), slug: useActiveOrgSlug() }),
    {
      wrapper: function Wrapper({ children }: { children: ReactNode }) {
        return (
          <StigmerContext.Provider value={client as never}>
            <FetchCacheContext.Provider value={cache}>
              <OrgProvider>{children}</OrgProvider>
            </FetchCacheContext.Provider>
          </StigmerContext.Provider>
        );
      },
    },
  );
}

describe("OrgProvider persistence by id", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("persists the active org's id, not its slug", async () => {
    const { result } = renderOrg(
      createMockStigmer([[org(ACME_ID, "acme"), org(GLOBEX_ID, "globex")]]),
    );
    await waitFor(() => expect(result.current.id).toBe(ACME_ID));
    expect(localStorage.getItem("stigmer:activeOrg")).toBe(ACME_ID);

    act(() => result.current.ctx.setActiveOrg(org(GLOBEX_ID, "globex")));
    expect(localStorage.getItem("stigmer:activeOrg")).toBe(GLOBEX_ID);
  });

  it("restores an org a page outside the provider remembered by id, as accepting an invitation does", async () => {
    rememberActiveOrg("");
    expect(localStorage.getItem("stigmer:activeOrg")).toBeNull();
    rememberActiveOrg(GLOBEX_ID);
    const { result } = renderOrg(
      createMockStigmer([[org(ACME_ID, "acme"), org(GLOBEX_ID, "globex")]]),
    );
    await waitFor(() => expect(result.current.id).toBe(GLOBEX_ID));
  });

  it("restores the remembered org by id", async () => {
    localStorage.setItem("stigmer:activeOrg", GLOBEX_ID);
    const { result } = renderOrg(
      createMockStigmer([[org(ACME_ID, "acme"), org(GLOBEX_ID, "globex")]]),
    );
    await waitFor(() => expect(result.current.id).toBe(GLOBEX_ID));
    expect(result.current.slug).toBe("globex");
  });

  it("keeps the remembered org after it is renamed, without clearing the cache", async () => {
    localStorage.setItem("stigmer:activeOrg", GLOBEX_ID);
    const cache = new FetchCache();
    const { result } = renderOrg(
      createMockStigmer([
        [org(ACME_ID, "acme"), org(GLOBEX_ID, "globex")],
        [org(ACME_ID, "acme"), org(GLOBEX_ID, "globex-labs")],
      ]),
      cache,
    );
    await waitFor(() => expect(result.current.slug).toBe("globex"));
    cache.set("session:ses_1", { kept: true });

    await act(async () => result.current.ctx.refresh());

    await waitFor(() => expect(result.current.slug).toBe("globex-labs"));
    expect(result.current.id).toBe(GLOBEX_ID);
    expect(cache.has("session:ses_1")).toBe(true);
  });

  it("selects the org a refresh target names, by id or by slug", async () => {
    const both = [org(ACME_ID, "acme"), org(GLOBEX_ID, "globex")];
    const { result } = renderOrg(createMockStigmer([both]));
    await waitFor(() => expect(result.current.id).toBe(ACME_ID));

    await act(async () => result.current.ctx.refresh(GLOBEX_ID));
    await waitFor(() => expect(result.current.id).toBe(GLOBEX_ID));

    await act(async () => result.current.ctx.refresh("acme"));
    await waitFor(() => expect(result.current.id).toBe(ACME_ID));
    expect(localStorage.getItem("stigmer:activeOrg")).toBe(ACME_ID);
  });

  it("falls back to the first org when the remembered id names none of them", async () => {
    localStorage.setItem("stigmer:activeOrg", "org_01jzzzzzzzzzzzzzzzzzzzzzzz");
    const { result } = renderOrg(
      createMockStigmer([[org(ACME_ID, "acme"), org(GLOBEX_ID, "globex")]]),
    );
    await waitFor(() => expect(result.current.id).toBe(ACME_ID));
    expect(localStorage.getItem("stigmer:activeOrg")).toBe(ACME_ID);
  });

  it("reads an empty remembered id as none, falling back to the first org", async () => {
    localStorage.setItem("stigmer:activeOrg", "");
    const { result } = renderOrg(
      createMockStigmer([[org(ACME_ID, "acme"), org(GLOBEX_ID, "globex")]]),
    );
    await waitFor(() => expect(result.current.id).toBe(ACME_ID));
    expect(localStorage.getItem("stigmer:activeOrg")).toBe(ACME_ID);
  });
});

describe("OrgProvider and an organization outside the person's list", () => {
  const acme = org(ACME_ID, "acme");
  const child = org(CHILD_ID, "acme-customer", ACME_ID);

  beforeEach(() => {
    localStorage.clear();
  });

  it("restores a remembered child it can read, keeping the list the person's own", async () => {
    localStorage.setItem("stigmer:activeOrg", CHILD_ID);
    const client = createMockStigmer([[acme]], async () => child);
    const { result } = renderOrg(client);

    await waitFor(() => expect(result.current.id).toBe(CHILD_ID));
    expect(getMock(client)).toHaveBeenCalledWith(CHILD_ID);
    expect(result.current.ctx.orgs.map((o) => o.metadata?.id)).toEqual([ACME_ID]);
    expect(localStorage.getItem("stigmer:activeOrg")).toBe(CHILD_ID);
  });

  it("keeps an opened child through a refresh that names it, as a profile save does", async () => {
    const client = createMockStigmer([[acme]], async () => child);
    const { result } = renderOrg(client);
    await waitFor(() => expect(result.current.id).toBe(ACME_ID));

    act(() => result.current.ctx.setActiveOrg(child));
    const before = result.current.ctx.orgs;
    await act(async () => result.current.ctx.refresh(CHILD_ID));

    await waitFor(() => expect(result.current.ctx.orgs).not.toBe(before));
    expect(result.current.id).toBe(CHILD_ID);
    expect(localStorage.getItem("stigmer:activeOrg")).toBe(CHILD_ID);
  });

  it.each([
    ["not found", notFound],
    [
      "permission denied",
      () => new StigmerError("permission-denied", "not allowed", Code.PermissionDenied),
    ],
  ])("falls back to the first org when the read answers %s, and remembers it", async (_label, refusal) => {
    localStorage.setItem("stigmer:activeOrg", CHILD_ID);
    const client = createMockStigmer([[acme]], async () => {
      throw refusal();
    });
    const { result } = renderOrg(client);

    await waitFor(() => expect(result.current.id).toBe(ACME_ID));
    expect(getMock(client)).toHaveBeenCalledWith(CHILD_ID);
    expect(result.current.ctx.error).toBeNull();
    expect(localStorage.getItem("stigmer:activeOrg")).toBe(ACME_ID);
  });

  it("reports any other failure as the provider's error, never moving the person, and retry recovers", async () => {
    localStorage.setItem("stigmer:activeOrg", CHILD_ID);
    let reachable = false;
    const client = createMockStigmer([[acme]], async () => {
      if (!reachable) throw new StigmerError("unavailable", "server unreachable", Code.Unavailable);
      return child;
    });
    const { result } = renderOrg(client);

    await waitFor(() => expect(result.current.ctx.error).toBe("server unreachable"));
    expect(result.current.ctx.activeOrg).toBeNull();
    expect(localStorage.getItem("stigmer:activeOrg")).toBe(CHILD_ID);

    reachable = true;
    await act(async () => result.current.ctx.retry());

    await waitFor(() => expect(result.current.id).toBe(CHILD_ID));
    expect(result.current.ctx.error).toBeNull();
  });

  it("selects the list's own entry when a refresh names a renamed-away slug the read resolves to one of the person's orgs", async () => {
    const client = createMockStigmer([[org(GLOBEX_ID, "globex"), acme]], async () => org(ACME_ID, "acme"));
    const { result } = renderOrg(client);
    await waitFor(() => expect(result.current.id).toBe(GLOBEX_ID));

    await act(async () => result.current.ctx.refresh("acme-old"));

    await waitFor(() => expect(result.current.id).toBe(ACME_ID));
    expect(result.current.ctx.activeOrg).toBe(result.current.ctx.orgs[1]);
    expect(localStorage.getItem("stigmer:activeOrg")).toBe(ACME_ID);
  });

  it("drops a read that a newer load overtook", async () => {
    localStorage.setItem("stigmer:activeOrg", CHILD_ID);
    let answer: (o: Organization) => void = () => {};
    const client = createMockStigmer(
      [[acme, org(GLOBEX_ID, "globex")]],
      () => new Promise<Organization>((resolve) => (answer = resolve)),
    );
    const { result } = renderOrg(client);
    await waitFor(() => expect(getMock(client)).toHaveBeenCalledTimes(1));

    await act(async () => result.current.ctx.refresh(GLOBEX_ID));
    await waitFor(() => expect(result.current.id).toBe(GLOBEX_ID));

    await act(async () => answer(child));
    expect(result.current.id).toBe(GLOBEX_ID);
    expect(localStorage.getItem("stigmer:activeOrg")).toBe(GLOBEX_ID);
  });
});
