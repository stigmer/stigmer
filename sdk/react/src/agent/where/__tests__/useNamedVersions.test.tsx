/**
 * The history names the versions the places point at, a page at a time:
 * older pages are read only while a tag or hash the places name is still
 * unfound, so an agent whose tags and pins are among its newest versions
 * costs one page; a tag no version holds is known to be held by none only
 * once the last page is read; the current version comes from the
 * history when the caller passes none; and a new current version (a save)
 * reads the history again.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { create } from "@bufbuild/protobuf";
import { AgentVersionEntrySchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/version_pb";
import { FetchCacheContext } from "@stigmer/react-core/internal";
import type { ReactNode } from "react";
import { orgWrapper } from "../../../organization/__tests__/org-fixture";
import { useNamedVersions } from "../useNamedVersions";
import type { NamedRefs } from "../places";

afterEach(cleanup);

const hash = (n: number) => String(n).repeat(64);
const entry = (n: number, tag?: string) =>
  create(AgentVersionEntrySchema, { versionHash: hash(n), number: n, isCurrent: n === 9, ...(tag !== undefined ? { tag } : {}) });

/** Versions 9 to 1, three a page, newest first; version 8 holds `stable`, version 2 `legacy`. */
function pagedHistory() {
  const all = [9, 8, 7, 6, 5, 4, 3, 2, 1].map((n) => entry(n, n === 8 ? "stable" : n === 2 ? "legacy" : undefined));
  return vi.fn(async (req: { pageToken?: string }) => {
    const start = req.pageToken === undefined || req.pageToken === "" ? 0 : Number(req.pageToken);
    const next = start + 3;
    return { entries: all.slice(start, next), nextPageToken: next < all.length ? String(next) : "" };
  });
}

function renderNamed(named: NamedRefs, current = "") {
  const listVersions = pagedHistory();
  const Org = orgWrapper({ agent: { listVersions } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <FetchCacheContext.Provider value={null}>
      <Org>{children}</Org>
    </FetchCacheContext.Provider>
  );
  const hook = renderHook(({ now }: { now: string }) => useNamedVersions("org_acme", "ledger", now, named), {
    wrapper,
    initialProps: { now: current },
  });
  return { ...hook, listVersions };
}

describe("useNamedVersions", () => {
  it("reads one page when every named tag and hash is among the newest versions", async () => {
    const { result, listVersions } = renderNamed({ tags: ["stable"], hashes: [hash(7)] });
    await waitFor(() => expect(result.current.holderOf("stable")).toBe(hash(8)));
    expect(result.current.nameOf(hash(7))).toBe("Version 7");
    expect(result.current.tagOf(hash(8))).toBe("stable");
    expect(result.current.current).toBe(hash(9));
    expect(listVersions).toHaveBeenCalledTimes(1);
  });

  it("reads older pages until an old tag and an old pin are found, and no further", async () => {
    const { result, listVersions } = renderNamed({ tags: ["legacy"], hashes: [hash(4)] });
    await waitFor(() => expect(result.current.holderOf("legacy")).toBe(hash(2)));
    expect(result.current.numberOf(hash(4))).toBe(4);
    expect(listVersions).toHaveBeenCalledTimes(3);
    expect(result.current.hasMore).toBe(false);
  });

  it("knows a tag no version holds as held by none only once the last page is read", async () => {
    const { result, listVersions } = renderNamed({ tags: ["nightly"], hashes: [] });
    // Until the history ends, not known.
    expect(result.current.holderOf("nightly")).toBeUndefined();
    await waitFor(() => expect(result.current.holderOf("nightly")).toBeNull());
    expect(listVersions).toHaveBeenCalledTimes(3);
  });

  it("reads the history again when the current version moves, and not when it first becomes known", async () => {
    const { result, rerender, listVersions } = renderNamed({ tags: [], hashes: [] }, "");
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    rerender({ now: hash(8) });
    rerender({ now: hash(8) });
    expect(listVersions).toHaveBeenCalledTimes(1);
    rerender({ now: hash(9) });
    await waitFor(() => expect(listVersions).toHaveBeenCalledTimes(2));
  });

  it("keeps the current version the caller passes", async () => {
    const { result } = renderNamed({ tags: [], hashes: [] }, hash(7));
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.current).toBe(hash(7));
  });
});
