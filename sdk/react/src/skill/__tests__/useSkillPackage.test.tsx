/**
 * A skill's package reader keeps nothing it learns after its page has gone:
 * a file list or a failure that answers after unmount is dropped.
 */
import { describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import type { Stigmer } from "@stigmer/client";
import { StigmerContext } from "@stigmer/react-core";
import { useSkillPackage } from "../useSkillPackage";

function hostWith(listFiles: () => Promise<unknown>) {
  const stigmer = { skill: { listFiles: vi.fn(listFiles) } } as unknown as Stigmer;
  const wrapper = ({ children }: { children: ReactNode }) => <StigmerContext.Provider value={stigmer}>{children}</StigmerContext.Provider>;
  return { wrapper, stigmer };
}

describe("useSkillPackage", () => {
  it("drops a file list and a failure that answer after the page has gone", async () => {
    let answer: (value: unknown) => void = () => {};
    let fail: (reason: unknown) => void = () => {};
    const listed = new Promise((resolve) => (answer = resolve));
    const failed = new Promise((_, reject) => (fail = reject));

    const first = renderHook(() => useSkillPackage("skl_1", "", null), hostWith(() => listed));
    first.unmount();
    answer({ files: [{ path: "SKILL.md", sizeBytes: 1n, executable: false }] });
    await listed;
    expect(first.result.current.files).toBeNull();

    const second = renderHook(() => useSkillPackage("skl_1", "", null), hostWith(() => failed));
    second.unmount();
    fail(new Error("gone"));
    await failed.catch(() => undefined);
    expect(second.result.current.error).toBeNull();
    expect(second.result.current.readAll).toBeNull();
    expect(second.result.current.downloadZip).toBeNull();
  });
});
