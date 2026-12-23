/**
 * Pins the one version namer both tabs read: it asks for the agent's
 * versions by organization and slug and names a numbered version
 * "Version N", tagged or not; from a server that doesn't number versions,
 * an untagged version by the day it was applied and a tagged one by its
 * tag; it reads a hash it does not hold as its short hash, and asks
 * nothing without an agent.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { StigmerContext } from "@stigmer/react-core";
import { FetchCacheContext } from "@stigmer/react-core/internal";
import { useVersionName } from "../useVersionName";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const UNTAGGED = "a".repeat(64);
const TAGGED = "b".repeat(64);

function wrap(listVersions: ReturnType<typeof vi.fn>) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <FetchCacheContext.Provider value={null}>
        <StigmerContext.Provider value={{ agent: { listVersions } } as never}>{children}</StigmerContext.Provider>
      </FetchCacheContext.Provider>
    );
  };
}

describe("useVersionName", () => {
  it("names versions as the Quality tab does, from the agent's versions", async () => {
    const listVersions = vi.fn(async () => ({
      entries: [
        { versionHash: TAGGED, tag: "v3" },
        { versionHash: UNTAGGED, tag: "", appliedAt: { seconds: BigInt(Date.UTC(2026, 11, 9) / 1000), nanos: 0 } },
      ],
      nextPageToken: "",
    }));
    const { result } = renderHook(() => useVersionName("org_acme", "reviewer"), { wrapper: wrap(listVersions) });
    await waitFor(() => expect(result.current(UNTAGGED)).toBe("applied 2026-12-09"));
    expect(result.current(TAGGED)).toBe("v3");
    expect(result.current("c".repeat(64))).toBe("cccccccccccc");
    expect(listVersions).toHaveBeenCalledWith(expect.objectContaining({ org: "org_acme", slug: "reviewer" }));
  });

  it("names a numbered version by its number, tagged or not", async () => {
    const listVersions = vi.fn(async () => ({
      entries: [
        { versionHash: TAGGED, tag: "v3", number: 2 },
        { versionHash: UNTAGGED, tag: "", number: 1 },
      ],
      nextPageToken: "",
    }));
    const { result } = renderHook(() => useVersionName("org_acme", "reviewer"), { wrapper: wrap(listVersions) });
    await waitFor(() => expect(result.current(TAGGED)).toBe("Version 2"));
    expect(result.current(UNTAGGED)).toBe("Version 1");
    expect(result.current("")).toBe("unversioned");
    expect(result.current("c".repeat(64))).toBe("cccccccccccc");
  });

  it("asks nothing without an agent, and reads a hash as its short hash", () => {
    const listVersions = vi.fn();
    const { result } = renderHook(() => useVersionName("", null), { wrapper: wrap(listVersions) });
    expect(result.current(UNTAGGED)).toBe("aaaaaaaaaaaa");
    expect(listVersions).not.toHaveBeenCalled();
  });
});
