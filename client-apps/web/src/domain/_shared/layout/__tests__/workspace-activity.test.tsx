/**
 * Pins the shell's one read: the wants-a-person count is asked for the
 * active organization by its id, the way the server names every org; your
 * sessions are read once on mount and again whenever a session opens, then
 * twice more as the model's subject lands (8 s and 18 s), and a closed
 * session's pending reads are dropped. Reading outside the provider is a
 * wiring mistake and says so.
 */
import type { ReactNode } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook } from "@testing-library/react";

const read = vi.hoisted(() => ({
  countedOrg: [] as Array<string | null>,
  refetches: 0,
  activeSessionId: null as string | null,
}));

vi.mock("@stigmer/react-sdk", () => {
  const refetch = () => (read.refetches += 1);
  const sessions = { entries: [], isLoading: false, error: null, limit: null, refetch };
  return {
    useActiveOrgId: () => "org_acme",
    useConversationsWantsHumanCount: (org: string | null) => {
      read.countedOrg.push(org);
      return { count: 2, isLoading: false, error: null, refetch: () => undefined };
    },
    useRecentActivity: () => sessions,
  };
});

vi.mock("@/domain/session/session-navigation", () => ({
  useSessionNavigation: () => ({ activeSessionId: read.activeSessionId }),
}));

import { WorkspaceActivityProvider, useWorkspaceActivity } from "../workspace-activity";

const wrapper = ({ children }: { children: ReactNode }) => (
  <WorkspaceActivityProvider>{children}</WorkspaceActivityProvider>
);

beforeEach(() => {
  vi.useFakeTimers();
  read.countedOrg.length = 0;
  read.refetches = 0;
  read.activeSessionId = null;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("WorkspaceActivityProvider", () => {
  it("counts the active org's conversations by its id and shares the answer", () => {
    const { result } = renderHook(() => useWorkspaceActivity(), { wrapper });
    expect(read.countedOrg.at(-1)).toBe("org_acme");
    expect(result.current.wantsHuman.count).toBe(2);
  });

  it("reads your sessions on mount and holds no timers with no session open", () => {
    renderHook(() => useWorkspaceActivity(), { wrapper });
    expect(read.refetches).toBe(1);
    act(() => vi.advanceTimersByTime(30_000));
    expect(read.refetches).toBe(1);
  });

  it("reads again as an open session's subject lands, at 8 s and 18 s", () => {
    read.activeSessionId = "ses_1";
    const { unmount } = renderHook(() => useWorkspaceActivity(), { wrapper });
    expect(read.refetches).toBe(1);
    act(() => vi.advanceTimersByTime(8_000));
    expect(read.refetches).toBe(2);
    act(() => vi.advanceTimersByTime(10_000));
    expect(read.refetches).toBe(3);
    unmount();
  });

  it("drops a closed session's pending reads", () => {
    read.activeSessionId = "ses_1";
    const { unmount } = renderHook(() => useWorkspaceActivity(), { wrapper });
    unmount();
    act(() => vi.advanceTimersByTime(30_000));
    expect(read.refetches).toBe(1);
  });

  it("says so when read outside the provider", () => {
    expect(() => renderHook(() => useWorkspaceActivity())).toThrow(/WorkspaceActivityProvider/);
  });
});
