/**
 * The Skills list's count of the skills that come with plugins reads every
 * page of the organization's plugin list, counts each plugin's skills and
 * the plugins that carry one, and says nothing while it loads, when the
 * read fails, or with no organization.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { StigmerContext } from "@stigmer/react-core";
import { FetchCacheContext } from "@stigmer/react-core/internal";
import { useInstalledPluginSkills } from "../useInstalledPluginSkills";

function wrapper(client: unknown) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <FetchCacheContext.Provider value={null}>
        <StigmerContext.Provider value={client as never}>{children}</StigmerContext.Provider>
      </FetchCacheContext.Provider>
    );
  };
}

const plugin = (skills: number) => ({ status: { skills: Array.from({ length: skills }, (_, i) => ({ name: `s${i}` })) } });

afterEach(() => {
  cleanup();
});

describe("useInstalledPluginSkills", () => {
  it("counts every page's plugins that carry skills, and their skills", async () => {
    const list = vi.fn(async ({ pageToken }: { pageToken: string }) =>
      pageToken === "" ? { entries: [plugin(4), plugin(0)], nextPageToken: "p2" } : { entries: [plugin(3), plugin(1)], nextPageToken: "" },
    );
    const { result } = renderHook(() => useInstalledPluginSkills("org_acme"), { wrapper: wrapper({ plugin: { list } }) });

    expect(result.current).toBeNull();
    await waitFor(() => expect(result.current).toEqual({ skills: 8, plugins: 3 }));
    expect(list).toHaveBeenCalledTimes(2);
    expect(list.mock.calls[0]![0]).toMatchObject({ org: "org_acme" });
  });

  it("says nothing when the list can't be read", async () => {
    const list = vi.fn(async () => {
      throw new Error("down");
    });
    const { result } = renderHook(() => useInstalledPluginSkills("org_acme"), { wrapper: wrapper({ plugin: { list } }) });

    await waitFor(() => expect(list).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(result.current).toBeNull();
  });

  it("reads nothing without an organization", () => {
    const list = vi.fn();
    const { result } = renderHook(() => useInstalledPluginSkills(null), { wrapper: wrapper({ plugin: { list } }) });

    expect(result.current).toBeNull();
    expect(list).not.toHaveBeenCalled();
  });
});
