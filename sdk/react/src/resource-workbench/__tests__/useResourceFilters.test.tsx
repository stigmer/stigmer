// Pins that the search debounce ends with the component that started it. A
// timer that outlives the unmount sets state on nothing, and in a test run it
// can fire after the environment is gone and fail a run in which every test
// passed (#4104).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook } from "@testing-library/react";

import { useResourceFilters } from "../hooks/useResourceFilters";

describe("useResourceFilters search debounce", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("reports the typed query once the delay has passed", () => {
    const onStateChange = vi.fn();
    const { result } = renderHook(() => useResourceFilters({ onStateChange }));

    act(() => result.current.setQuery("deploy"));
    expect(result.current.query).toBe("deploy");
    expect(result.current.debouncedQuery).toBe("");

    act(() => vi.advanceTimersByTime(300));
    expect(result.current.debouncedQuery).toBe("deploy");
    expect(onStateChange).toHaveBeenCalledWith({ filters: [], sort: null, query: "deploy" });
  });

  it("leaves no timer behind when it unmounts with a search pending", () => {
    const { result, unmount } = renderHook(() => useResourceFilters());

    act(() => result.current.setQuery("deploy"));
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
