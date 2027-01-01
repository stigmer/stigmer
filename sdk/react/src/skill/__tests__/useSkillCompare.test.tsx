/**
 * Pins the comparison's reads: no skill reads nothing, and a file list that
 * fails after the versions moved on is dropped, so the stale failure never
 * replaces the current answer.
 */
import { describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import type { Stigmer } from "@stigmer/client";
import { StigmerContext } from "@stigmer/react-core";
import { useSkillCompare } from "../useSkillCompare";

function wrapperFor(listFiles: (input: { versionHash: string }) => Promise<unknown>) {
  const stigmer = { skill: { listFiles: vi.fn(listFiles), readFile: vi.fn() } } as unknown as Stigmer;
  return {
    stigmer,
    wrapper: ({ children }: { children: ReactNode }) => <StigmerContext.Provider value={stigmer}>{children}</StigmerContext.Provider>,
  };
}

describe("useSkillCompare", () => {
  it("reads nothing without a skill", () => {
    const { stigmer, wrapper } = wrapperFor(async () => ({ files: [] }));
    const { result } = renderHook(() => useSkillCompare("", "a", "b"), { wrapper });
    expect(result.current).toMatchObject({ files: null, isLoading: false, error: null });
    expect(stigmer.skill.listFiles).not.toHaveBeenCalled();
  });

  it("drops a list that fails after the versions moved on", async () => {
    let fail: (reason: Error) => void = () => undefined;
    const { wrapper } = wrapperFor(({ versionHash }) =>
      versionHash === "old" ? new Promise((_, reject) => (fail = reject)) : Promise.resolve({ files: [{ path: "SKILL.md", sizeBytes: 1n, executable: false, sha256: versionHash }] }),
    );
    const { result, rerender } = renderHook(({ from }: { from: string }) => useSkillCompare("skl_1", from, "new"), { wrapper, initialProps: { from: "old" } });
    rerender({ from: "newer" });
    await waitFor(() => expect(result.current.files?.map((file) => file.change)).toEqual(["modified"]));
    fail(new Error("the old list failed"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(result.current.error).toBeNull();
    expect(result.current.files).not.toBeNull();
  });
});
