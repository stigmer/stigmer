/**
 * Pins the reads Quality's Cases makes beyond the agent's evals, each
 * against a partial client: one case of the agent's own read from the
 * evals' archive (checked against its digest) as its files say, a case
 * the archive does not hold kept as the error, and an empty agent id or
 * case name asking nothing; and the cases each attached plugin brings, a
 * plugin that can't be read, or brings no cases, left out rather than an
 * error, and a guest reading none.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { create } from "@bufbuild/protobuf";
import { Code } from "@connectrpc/connect";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { PluginSchema } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/api_pb";
import { StigmerError } from "@stigmer/client";
import { inMemoryPluginFiles } from "@stigmer/plugin-package";
import { archivePlugin, digestArchive } from "@stigmer/plugin-package/client";
import { StigmerContext } from "@stigmer/react-core";
import { FetchCacheContext } from "@stigmer/react-core/internal";
import { ACME_ID } from "../../../organization/__tests__/org-fixture";
import { useCaseDetail, usePluginCases } from "../useCaseReads";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function wrap(mock: unknown) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <FetchCacheContext.Provider value={null}>
        <StigmerContext.Provider value={mock as never}>{children}</StigmerContext.Provider>
      </FetchCacheContext.Provider>
    );
  };
}

const JUDGE = "---\ntype: llm\n---\n\nPASS if the reply follows the refund policy.\n";

const TWO_CASES = {
  "refund-within-policy/prompt.md": "Can I return shoes I bought last week?",
  "refund-within-policy/graders/judge.md": JUDGE,
  "escalates-angry-customer/prompt.md": "This is the third time I've asked!",
  "escalates-angry-customer/graders/judge.md": JUDGE,
};

/** The agent's evals as the server stores them, read inline (a server without the link lane). */
async function evalsClient() {
  const bytes = archivePlugin(inMemoryPluginFiles(new Map(Object.entries(TWO_CASES))));
  const digest = await digestArchive(bytes);
  return {
    eval: {
      getDownloadUrl: vi.fn(async () => {
        throw new StigmerError("unknown", "no lane", Code.Unimplemented);
      }),
      download: vi.fn(async () => ({ artifact: bytes, digest })),
    },
  };
}

describe("useCaseDetail", () => {
  it("reads one of the agent's own cases from its files", async () => {
    const mock = await evalsClient();
    const { result } = renderHook(() => useCaseDetail("agt_1", "refund-within-policy"), { wrapper: wrap(mock) });
    await waitFor(() => expect(result.current.evalCase).not.toBeNull());
    expect(result.current.evalCase?.name).toBe("refund-within-policy");
    expect(result.current.evalCase?.prompt).toContain("Can I return shoes I bought last week?");
    expect(result.current.error).toBeNull();
    expect(mock.eval.download).toHaveBeenCalledWith(expect.objectContaining({ version: "" }));
  });

  it("says the agent's evals hold no case by that name", async () => {
    const mock = await evalsClient();
    const { result } = renderHook(() => useCaseDetail("agt_1", "late-invoice"), { wrapper: wrap(mock) });
    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.error?.message).toBe("The agent's evals hold no case named late-invoice.");
    expect(result.current.evalCase).toBeNull();
  });

  it("asks nothing without an agent or a case name", async () => {
    const mock = await evalsClient();
    renderHook(() => useCaseDetail("", "refund-within-policy"), { wrapper: wrap(mock) });
    renderHook(() => useCaseDetail("agt_1", ""), { wrapper: wrap(mock) });
    expect(mock.eval.getDownloadUrl).not.toHaveBeenCalled();
    expect(mock.eval.download).not.toHaveBeenCalled();
  });
});

describe("usePluginCases", () => {
  const agent = create(AgentSchema, {
    metadata: { id: "agt_1", org: ACME_ID, slug: "desk", name: "desk" },
    spec: {
      plugins: [
        { slug: "payroll" },
        { org: "org_vendor", slug: "refunds" },
        { slug: "gone" },
        { slug: "no-cases" },
      ],
    },
  });

  function pluginsClient() {
    return {
      plugin: {
        getByReference: vi.fn(async (ref: { readonly org: string; readonly slug: string }) => {
          if (ref.slug === "gone") throw new StigmerError("not-found", "plugin 'gone' not found", Code.NotFound);
          const cases =
            ref.slug === "no-cases" ? [] : [{ caseName: `${ref.slug}-first` }, { caseName: `${ref.slug}-second` }];
          return create(PluginSchema, {
            metadata: { id: `plg_${ref.slug}`, org: ref.org, slug: ref.slug },
            status: { evals: { cases } },
          });
        }),
      },
    };
  }

  it("lists each attached plugin's cases, leaving out one that can't be read or brings none", async () => {
    const mock = pluginsClient();
    const { result } = renderHook(() => usePluginCases(agent, false), { wrapper: wrap(mock) });
    await waitFor(() => expect(result.current.plugins).toHaveLength(2));
    expect(result.current.plugins.map((plugin) => [plugin.pluginId, plugin.slug, plugin.cases.map((entry) => entry.caseName)])).toEqual([
      ["plg_payroll", "payroll", ["payroll-first", "payroll-second"]],
      ["plg_refunds", "refunds", ["refunds-first", "refunds-second"]],
    ]);
    // A plugin named without an organization is read in the agent's own.
    expect(mock.plugin.getByReference).toHaveBeenCalledWith({ org: ACME_ID, slug: "payroll" });
    expect(mock.plugin.getByReference).toHaveBeenCalledWith({ org: "org_vendor", slug: "refunds" });
    expect(mock.plugin.getByReference).toHaveBeenCalledWith({ org: ACME_ID, slug: "gone" });
  });

  it("reads no plugin's cases for a guest", () => {
    const mock = pluginsClient();
    const { result } = renderHook(() => usePluginCases(agent, true), { wrapper: wrap(mock) });
    expect(result.current.plugins).toEqual([]);
    expect(mock.plugin.getByReference).not.toHaveBeenCalled();
  });
});
