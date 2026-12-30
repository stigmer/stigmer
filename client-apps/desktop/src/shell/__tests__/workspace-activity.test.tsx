// The desktop shell's one read: the wants-a-person count is asked for the
// active organization by its id (and for none while no organization is
// active); your sessions are read once on mount and again whenever a
// session opens, then twice more as the model's subject lands (8 s and
// 18 s), and a closed session's pending reads are dropped. Reading outside
// the provider is a wiring mistake and says so.

import type { ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const read = vi.hoisted(() => ({
  activeOrgId: "org_acme" as string | null,
  countedOrg: [] as Array<string | null>,
  refetches: 0,
}));

vi.mock("@stigmer/react-sdk", () => {
  const refetch = () => (read.refetches += 1);
  const sessions = { entries: [], isLoading: false, error: null, limit: null, refetch };
  return {
    useActiveOrgId: () => read.activeOrgId,
    useConversationsWantsHumanCount: (org: string | null) => {
      read.countedOrg.push(org);
      return { count: org ? 2 : 0, isLoading: false, error: null, refetch: () => undefined };
    },
    useRecentActivity: () => sessions,
  };
});

import { WorkspaceActivityProvider, sessionIdOfPath, useWorkspaceActivity } from "../workspace-activity";

function at(path: string) {
  return ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={[path]}>
      <WorkspaceActivityProvider>{children}</WorkspaceActivityProvider>
    </MemoryRouter>
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  read.activeOrgId = "org_acme";
  read.countedOrg.length = 0;
  read.refetches = 0;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("desktop WorkspaceActivityProvider", () => {
  it("counts the active org's conversations by its id, and asks for none with no org", () => {
    const { result } = renderHook(() => useWorkspaceActivity(), { wrapper: at("/dashboard") });
    expect(read.countedOrg.at(-1)).toBe("org_acme");
    expect(result.current.wantsHuman.count).toBe(2);

    read.activeOrgId = null;
    renderHook(() => useWorkspaceActivity(), { wrapper: at("/dashboard") });
    expect(read.countedOrg.at(-1)).toBeNull();
  });

  it("reads your sessions on mount and holds no timers off a session", () => {
    renderHook(() => useWorkspaceActivity(), { wrapper: at("/dashboard") });
    expect(read.refetches).toBe(1);
    act(() => vi.advanceTimersByTime(30_000));
    expect(read.refetches).toBe(1);
  });

  it("reads again as an open session's subject lands, at 8 s and 18 s, and drops them on close", () => {
    const { unmount } = renderHook(() => useWorkspaceActivity(), { wrapper: at("/sessions/ses_1") });
    act(() => vi.advanceTimersByTime(8_000));
    expect(read.refetches).toBe(2);
    act(() => vi.advanceTimersByTime(10_000));
    expect(read.refetches).toBe(3);
    unmount();
    act(() => vi.advanceTimersByTime(30_000));
    expect(read.refetches).toBe(3);
  });

  it("says so when read outside the provider", () => {
    expect(() => renderHook(() => useWorkspaceActivity())).toThrow(/WorkspaceActivityProvider/);
  });
});

describe("sessionIdOfPath", () => {
  it("names the session a path opens, and none elsewhere", () => {
    expect(sessionIdOfPath("/sessions/ses_1")).toBe("ses_1");
    expect(sessionIdOfPath("/")).toBeNull();
    expect(sessionIdOfPath("/conversations")).toBeNull();
  });
});
