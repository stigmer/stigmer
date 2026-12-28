import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { useStreamRate } from "../use-stream-rate";

describe("useStreamRate", () => {
  const originalPerf = process.env.STIGMER_PERF;

  beforeEach(() => {
    process.env.STIGMER_PERF = "1";
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    if (originalPerf === undefined) delete process.env.STIGMER_PERF;
    else process.env.STIGMER_PERF = originalPerf;
  });

  it("reports min, max, and average intervals across ticks", () => {
    const debugSpy = vi.spyOn(console, "debug").mockImplementation(() => {});
    const { result } = renderHook(() => useStreamRate());

    result.current.tick(1);
    vi.advanceTimersByTime(100);
    result.current.tick(2);
    vi.advanceTimersByTime(300);
    result.current.tick(3);
    vi.advanceTimersByTime(150);
    result.current.tick(4);

    result.current.summary();

    const summaryLine = debugSpy.mock.calls.at(-1)?.[0] as string;
    expect(summaryLine).toContain("totalTicks=4");
    expect(summaryLine).toContain("finalMessages=4");
    expect(summaryLine).toContain("avgInterval=183ms");
    expect(summaryLine).toContain("minInterval=100ms");
    expect(summaryLine).toContain("maxInterval=300ms");
    expect(summaryLine).toContain("avgRate=5.5/s");
  });

  it("omits interval stats when fewer than two ticks were recorded", () => {
    const debugSpy = vi.spyOn(console, "debug").mockImplementation(() => {});
    const { result } = renderHook(() => useStreamRate());

    result.current.tick(1);
    result.current.summary();

    const summaryLine = debugSpy.mock.calls.at(-1)?.[0] as string;
    expect(summaryLine).toContain("totalTicks=1");
    expect(summaryLine).not.toContain("avgInterval=");
  });
});
