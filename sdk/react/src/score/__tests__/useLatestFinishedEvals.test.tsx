/** Older pages can contribute cases that a rerun skipped. */
import { describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { StigmerContext } from "@stigmer/react-core";
import { FetchCacheContext } from "@stigmer/react-core/internal";
import { agentEvalRunWith } from "../../eval-run/__tests__/eval-fixture.agent";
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
        ? { entries: [agentEvalRunWith([{ slug: "p", cases: [{ name: "a", score: 0 }] }], { id: "evr_new", version: "v1" })], nextPageToken: "page-2" }
        : { entries: [agentEvalRunWith([{ slug: "p", cases: [{ name: "a", score: 1 }, { name: "b", score: 1 }] }], { id: "evr_old", version: "v1" })], nextPageToken: "" },
    );
    const { result } = renderHook(() => useLatestFinishedEvals("agt_1", ["v1"]), {
      wrapper: wrapper({ evalrun: { listByAgent } }),
    });
    await waitFor(() => expect(result.current.get("v1")).toEqual({ rate: { rate: 0.5, count: 2 }, runId: "" }));
    expect(listByAgent).toHaveBeenCalledTimes(2);
  });

  it("asks nothing for an empty agent or no versions", () => {
    const listByAgent = vi.fn();
    renderHook(() => useLatestFinishedEvals("", ["v1"]), { wrapper: wrapper({ evalrun: { listByAgent } }) });
    renderHook(() => useLatestFinishedEvals("agt_1", []), { wrapper: wrapper({ evalrun: { listByAgent } }) });
    expect(listByAgent).not.toHaveBeenCalled();
  });
});
