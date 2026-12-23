/**
 * The skill and plugin histories carry who pushed each version by name and
 * email, as the agent's does, so a version row names the person ("Grace
 * Hopper", else their email, else their id) wherever the shared row is
 * drawn. An absent name or email stays absent, never an empty string.
 */
import { describe, it, expect, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { StigmerContext } from "@stigmer/react-core";
import { useSkillVersions } from "../../skill/useSkillVersions";
import { usePluginVersions } from "../../plugin/usePluginVersions";

function wrapperOf(client: unknown) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <StigmerContext.Provider value={client as never}>
        {children}
      </StigmerContext.Provider>
    );
  };
}

const PUSHERS = [
  {
    id: "ida_grace",
    avatar: "",
    displayName: "Grace Hopper",
    email: "grace@example.com",
  },
  { id: "ida_ada", avatar: "", displayName: "", email: "" },
];

describe("version histories name who pushed each version", () => {
  it("maps a skill version's pusher's name and email", async () => {
    const listVersions = vi.fn(async () => ({
      entries: PUSHERS.map((pushedBy, i) => ({
        versionHash: `${i}`.repeat(64),
        pushedBy,
        message: "",
        tag: "",
        isCurrent: i === 0,
      })),
      nextPageToken: "",
    }));
    const { result } = renderHook(() => useSkillVersions("acme", "style"), {
      wrapper: wrapperOf({ skill: { listVersions } }),
    });
    await waitFor(() => expect(result.current.versions).toHaveLength(2));
    expect(result.current.versions[0]?.actor).toEqual({
      id: "ida_grace",
      avatar: undefined,
      displayName: "Grace Hopper",
      email: "grace@example.com",
    });
    expect(result.current.versions[1]?.actor).toEqual({
      id: "ida_ada",
      avatar: undefined,
      displayName: undefined,
      email: undefined,
    });
  });

  it("maps a plugin version's pusher's name and email", async () => {
    const listVersions = vi.fn(async () => ({
      entries: PUSHERS.map((pushedBy, i) => ({
        digest: `${i}`.repeat(64),
        pushedBy,
        message: "",
        tag: "",
        isCurrent: i === 0,
      })),
      nextPageToken: "",
    }));
    const { result } = renderHook(() => usePluginVersions("acme", "support"), {
      wrapper: wrapperOf({ plugin: { listVersions } }),
    });
    await waitFor(() => expect(result.current.versions).toHaveLength(2));
    expect(result.current.versions[0]?.actor?.displayName).toBe("Grace Hopper");
    expect(result.current.versions[0]?.actor?.email).toBe("grace@example.com");
    expect(result.current.versions[1]?.actor?.displayName).toBeUndefined();
    expect(result.current.versions[1]?.actor?.email).toBeUndefined();
  });
});
