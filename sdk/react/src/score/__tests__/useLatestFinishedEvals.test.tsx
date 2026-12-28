/**
 * Pins the per-case read's paging: a case run again alone leaves the
 * version's other cases on older pages, so the hook reads on, and it
 * stops at the version's newest run of every case, which older runs can't
 * change; an empty agent or no version asks nothing. And the list's own
 * shape: entries carry each case's counts but no tries, so a version's
 * results come from the counts, and a failed case's reason from its run
 * read whole, once per run that holds one.
 */
import { describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { StigmerContext } from "@stigmer/react-core";
import { FetchCacheContext } from "@stigmer/react-core/internal";
import { agentEvalRunWith, asListed } from "../../eval-run/__tests__/eval-fixture.agent";
import { useLatestFinishedEvals } from "../useLatestFinishedEvals";

function wrapper(client: unknown) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <FetchCacheContext.Provider value={null}>
        <StigmerContext.Provider value={client as never}>{children}</StigmerContext.Provider>
      </FetchCacheContext.Provider>
    );
  };
}

describe("useLatestFinishedEvals", () => {
  it("includes older results for cases omitted from a rerun", async () => {
    const listByAgent = vi.fn(async (req: { pageToken: string }) =>
      req.pageToken === ""
        ? { entries: [agentEvalRunWith([{ slug: "p", cases: [{ name: "a", score: 0 }] }], { id: "evr_new", version: "v1", caseGlob: "a" })], nextPageToken: "page-2" }
        : { entries: [agentEvalRunWith([{ slug: "p", cases: [{ name: "a", score: 1 }, { name: "b", score: 1 }] }], { id: "evr_old", version: "v1" })], nextPageToken: "" },
    );
    const { result } = renderHook(() => useLatestFinishedEvals("agt_1", ["v1"]), {
      wrapper: wrapper({ evalrun: { listByAgent } }),
    });
    await waitFor(() => expect(result.current.get("v1")).toMatchObject({ rate: { rate: 0.5, count: 2 }, runId: "" }));
    expect(listByAgent).toHaveBeenCalledTimes(2);
  });

  it("stops at the version's newest run of every case", async () => {
    const listByAgent = vi.fn(async () => ({
      entries: [agentEvalRunWith([{ slug: "p", cases: [{ name: "a", score: 1 }] }], { id: "evr_whole", version: "v1" })],
      nextPageToken: "page-2",
    }));
    const { result } = renderHook(() => useLatestFinishedEvals("agt_1", ["v1"]), {
      wrapper: wrapper({ evalrun: { listByAgent } }),
    });
    await waitFor(() => expect(result.current.get("v1")?.runId).toBe("evr_whole"));
    expect(listByAgent).toHaveBeenCalledTimes(1);
  });

  it("counts each case from a list entry, which carries no tries", async () => {
    const whole = agentEvalRunWith([], { id: "evr_listed", version: "v1", evals: [{ slug: "own", cases: [{ name: "a", score: 1 }, { name: "b", score: 0 }] }] });
    const get = vi.fn(async () => whole);
    const listByAgent = vi.fn(async () => ({ entries: [asListed(whole)], nextPageToken: "" }));
    const { result } = renderHook(() => useLatestFinishedEvals("agt_1", ["v1"]), {
      wrapper: wrapper({ evalrun: { listByAgent, get } }),
    });
    await waitFor(() => expect(result.current.get("v1")?.cases).toHaveLength(2));
    expect(result.current.get("v1")).toMatchObject({
      rate: { rate: 0.5, count: 2 },
      runId: "evr_listed",
      cases: [
        { caseName: "a", passed: true, tries: 1, triesPassed: 1 },
        { caseName: "b", passed: false, tries: 1, triesPassed: 0 },
      ],
    });
  });

  it("reads whole only the run holding a failed case, for its reason", async () => {
    const whole = agentEvalRunWith([], { id: "evr_failed", version: "v1", evals: [{ slug: "own", cases: [{ name: "a", score: 0 }] }] });
    const tried = whole.status?.evals[0]?.cases[0]?.targets[0]?.withPlugin?.tries[0];
    if (tried === undefined) throw new Error("the fixture lost its try");
    tried.failure = "put it in April, the month it arrived";
    const passing = agentEvalRunWith([], { id: "evr_passing", version: "v2", evals: [{ slug: "own", cases: [{ name: "a", score: 1 }] }] });
    const get = vi.fn(async (id: string) => (id === "evr_failed" ? whole : passing));
    const listByAgent = vi.fn(async () => ({ entries: [asListed(passing), asListed(whole)], nextPageToken: "" }));
    const { result } = renderHook(() => useLatestFinishedEvals("agt_1", ["v1", "v2"]), {
      wrapper: wrapper({ evalrun: { listByAgent, get } }),
    });
    await waitFor(() => expect(result.current.get("v1")?.cases[0]?.why).toBe("put it in April, the month it arrived"));
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith("evr_failed");
    expect(result.current.get("v2")?.cases[0]).toMatchObject({ passed: true, why: "" });
  });

  it("keeps a failed case's counts when its run can't be read whole", async () => {
    const whole = agentEvalRunWith([], { id: "evr_gone", version: "v1", evals: [{ slug: "own", cases: [{ name: "a", score: 0 }] }] });
    const get = vi.fn(async () => {
      throw new Error("not found");
    });
    const listByAgent = vi.fn(async () => ({ entries: [asListed(whole)], nextPageToken: "" }));
    const { result } = renderHook(() => useLatestFinishedEvals("agt_1", ["v1"]), {
      wrapper: wrapper({ evalrun: { listByAgent, get } }),
    });
    await waitFor(() => expect(result.current.get("v1")?.cases[0]).toMatchObject({ passed: false, tries: 1, triesPassed: 0, why: "" }));
  });

  it("asks nothing for an empty agent or no versions", () => {
    const listByAgent = vi.fn();
    renderHook(() => useLatestFinishedEvals("", ["v1"]), { wrapper: wrapper({ evalrun: { listByAgent } }) });
    renderHook(() => useLatestFinishedEvals("agt_1", []), { wrapper: wrapper({ evalrun: { listByAgent } }) });
    expect(listByAgent).not.toHaveBeenCalled();
  });
});
