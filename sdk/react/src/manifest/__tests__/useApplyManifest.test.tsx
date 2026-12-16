import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import type { ReactNode } from "react";
import { SlugRenamedError } from "@stigmer/client";
import { StigmerContext } from "@stigmer/react-core";
import { FetchCacheContext } from "@stigmer/react-core/internal";
import { OrgProvider } from "../../organization/OrgProvider";
import { useApplyManifest } from "../useApplyManifest";

// The hook runs the real manifest engine (parseManifest from @stigmer/client);
// only the network-facing manifest client is mocked. Its resolveTarget is
// the SDK's preview of an apply (pinned in the SDK's manifest-slug tests);
// here it answers each document's action.
function createMockStigmer(overrides: {
  apply?: (...args: unknown[]) => Promise<unknown>;
  resolveTarget?: (...args: unknown[]) => Promise<unknown>;
} = {}) {
  return {
    manifest: {
      apply:
        overrides.apply ??
        vi.fn().mockImplementation((doc: { handler: { yamlKind: string; displayName: string }; name: string; slug: string; org: string }) =>
          Promise.resolve({
            yamlKind: doc.handler.yamlKind,
            displayName: doc.handler.displayName,
            name: doc.name,
            slug: doc.slug,
            org: doc.org,
            id: "res_01",
          }),
        ),
      resolveTarget: overrides.resolveTarget ?? vi.fn().mockResolvedValue({ action: "create", slug: "s" }),
    },
  } as never;
}

function wrapper(client: unknown) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <StigmerContext.Provider value={client as never}>
        {children}
      </StigmerContext.Provider>
    );
  };
}

const AGENT_YAML = `
apiVersion: agentic.stigmer.ai/v1
kind: Agent
metadata:
  name: clinic-patient-assistant
spec:
  instructions: Short messages.
`;

const CHANNEL_AND_ENV_YAML = `
apiVersion: agentic.stigmer.ai/v1
kind: Channel
metadata:
  name: clinic-patient-whatsapp
  org: rakeshreddi098
spec:
  agent_ref:
    kind: agent
    org: rakeshreddi098
    slug: clinic-patient-assistant
  enabled: true
---
apiVersion: agentic.stigmer.ai/v1
kind: ChannelApp
metadata:
  name: clinic-slack-app
  org: rakeshreddi098
spec:
  slack:
    client_id: "123.456"
    client_secret: "***REDACTED***"
    signing_secret: "***REDACTED***"
`;

// Validation (parse + existence resolution) debounces across keystrokes.
const DEBOUNCE_MS = 500;

async function settleValidation() {
  await vi.advanceTimersByTimeAsync(DEBOUNCE_MS + 10);
}

describe("useApplyManifest", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("validates pasted content and injects the target org", async () => {
    const { result } = renderHook(() => useApplyManifest("acme"), {
      wrapper: wrapper(createMockStigmer()),
    });

    act(() => {
      result.current.setContent(AGENT_YAML);
    });
    expect(result.current.isValidating).toBe(true);

    await act(settleValidation);

    expect(result.current.validationError).toBeNull();
    expect(result.current.entries).toHaveLength(1);
    expect(result.current.entries![0]).toMatchObject({
      action: "create",
      status: "pending",
    });
    expect(result.current.entries![0].document.org).toBe("acme");
  });

  it("surfaces parse errors with the schema complaint", async () => {
    const { result } = renderHook(() => useApplyManifest("acme"), {
      wrapper: wrapper(createMockStigmer()),
    });

    act(() => {
      result.current.setContent("kind: Agent\nmetadata:\n  name: x\nspec:\n  bogus_field: 1\n");
    });
    await act(settleValidation);

    expect(result.current.entries).toBeNull();
    expect(result.current.validationError).toContain("Invalid Agent");
  });

  it("orders multi-document manifests by dependency (ChannelApp before Channel)", async () => {
    const { result } = renderHook(() => useApplyManifest("rakeshreddi098"), {
      wrapper: wrapper(createMockStigmer()),
    });

    act(() => {
      result.current.setContent(CHANNEL_AND_ENV_YAML);
    });
    await act(settleValidation);

    expect(
      result.current.entries!.map((e) => e.document.handler.yamlKind),
    ).toEqual(["ChannelApp", "Channel"]);
    expect(result.current.hasRedactedSecrets).toBe(true);
  });

  it("marks existing resources as updates in the preview", async () => {
    const resolveTarget = vi.fn().mockResolvedValue({ action: "update", slug: "s", slugKept: false });
    const { result } = renderHook(() => useApplyManifest("acme"), {
      wrapper: wrapper(createMockStigmer({ resolveTarget })),
    });

    act(() => {
      result.current.setContent(AGENT_YAML);
    });
    await act(settleValidation);

    expect(result.current.entries![0].action).toBe("update");
  });

  it("carries a kept slug and a kept visibility from the target into the preview", async () => {
    const resolveTarget = vi
      .fn()
      .mockResolvedValue({ action: "update", slug: "s", slugKept: true, visibilityKept: true });
    const { result } = renderHook(() => useApplyManifest("acme"), {
      wrapper: wrapper(createMockStigmer({ resolveTarget })),
    });

    act(() => {
      result.current.setContent(AGENT_YAML);
    });
    await act(settleValidation);

    expect(result.current.entries![0]).toMatchObject({ action: "update", slugKept: true, visibilityKept: true });
  });

  it("carries a kept visibility on a rename, and keeps nothing on a create or a failed lookup", async () => {
    const answers = [
      { action: "rename", from: "old", slug: "s", visibilityKept: true },
      { action: "create", slug: "s" },
    ];
    for (const answer of answers) {
      const resolveTarget = vi.fn().mockResolvedValue(answer);
      const { result } = renderHook(() => useApplyManifest("acme"), {
        wrapper: wrapper(createMockStigmer({ resolveTarget })),
      });
      act(() => {
        result.current.setContent(AGENT_YAML);
      });
      await act(settleValidation);
      expect(result.current.entries![0], answer.action).toMatchObject({
        slugKept: false,
        visibilityKept: answer.action === "rename",
      });
    }
    const failed = renderHook(() => useApplyManifest("acme"), {
      wrapper: wrapper(createMockStigmer({ resolveTarget: vi.fn().mockRejectedValue(new Error("offline")) })),
    });
    act(() => {
      failed.result.current.setContent(AGENT_YAML);
    });
    await act(settleValidation);
    expect(failed.result.current.entries![0]).toMatchObject({ action: "unknown", slugKept: false, visibilityKept: false });
  });

  it("marks a document that keeps its id under a new slug as a rename", async () => {
    const resolveTarget = vi.fn().mockResolvedValue({ action: "rename", from: "old", slug: "s" });
    const { result } = renderHook(() => useApplyManifest("acme"), {
      wrapper: wrapper(createMockStigmer({ resolveTarget })),
    });

    act(() => {
      result.current.setContent(AGENT_YAML);
    });
    await act(settleValidation);

    expect(result.current.entries![0].action).toBe("rename");
  });

  it("degrades to create-or-update when the lookup fails", async () => {
    const resolveTarget = vi.fn().mockRejectedValue(new Error("offline"));
    const { result } = renderHook(() => useApplyManifest("acme"), {
      wrapper: wrapper(createMockStigmer({ resolveTarget })),
    });

    act(() => {
      result.current.setContent(AGENT_YAML);
    });
    await act(settleValidation);

    expect(result.current.entries![0].action).toBe("unknown");
    expect(result.current.entries![0]).not.toHaveProperty("currentSlug");
  });

  it("names a renamed-away slug instead of degrading to create-or-update", async () => {
    const resolveTarget = vi
      .fn()
      .mockRejectedValue(new SlugRenamedError("Agent", "test-bot", "support-bot"));
    const { result } = renderHook(() => useApplyManifest("acme"), {
      wrapper: wrapper(createMockStigmer({ resolveTarget })),
    });

    act(() => {
      result.current.setContent(AGENT_YAML);
    });
    await act(settleValidation);

    expect(result.current.entries![0]).toMatchObject({
      action: "renamed",
      currentSlug: "support-bot",
      slugKept: false,
      visibilityKept: false,
      status: "pending",
    });
  });

  it("applies all documents sequentially and reports success", async () => {
    const apply = vi.fn().mockImplementation((doc: { handler: { yamlKind: string; displayName: string }; name: string; slug: string; org: string }) =>
      Promise.resolve({
        yamlKind: doc.handler.yamlKind,
        displayName: doc.handler.displayName,
        name: doc.name,
        slug: doc.slug,
        org: doc.org,
        id: "res_01",
      }),
    );
    const { result } = renderHook(() => useApplyManifest("rakeshreddi098"), {
      wrapper: wrapper(createMockStigmer({ apply })),
    });

    act(() => {
      result.current.setContent(CHANNEL_AND_ENV_YAML);
    });
    await act(settleValidation);

    let applied: readonly { status: string }[] = [];
    await act(async () => {
      applied = await result.current.applyAll();
    });

    expect(applied.map((e) => e.status)).toEqual(["applied", "applied"]);
    expect(apply).toHaveBeenCalledTimes(2);
    expect(result.current.entries!.map((e) => e.status)).toEqual([
      "applied",
      "applied",
    ]);
  });

  it("stops at the first failure and marks the rest skipped", async () => {
    const apply = vi
      .fn()
      .mockRejectedValueOnce(new Error("channel app rejected"))
      .mockResolvedValue({});
    const { result } = renderHook(() => useApplyManifest("rakeshreddi098"), {
      wrapper: wrapper(createMockStigmer({ apply })),
    });

    act(() => {
      result.current.setContent(CHANNEL_AND_ENV_YAML);
    });
    await act(settleValidation);

    let applied: readonly { status: string }[] = [];
    await act(async () => {
      applied = await result.current.applyAll();
    });

    expect(applied.map((e) => e.status)).toEqual(["failed", "skipped"]);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(result.current.entries!.map((e) => e.status)).toEqual([
      "failed",
      "skipped",
    ]);
    expect(result.current.entries![0].errorMessage).toBe("channel app rejected");
  });

  it("reset clears content, preview, and errors", async () => {
    const { result } = renderHook(() => useApplyManifest("acme"), {
      wrapper: wrapper(createMockStigmer()),
    });

    act(() => {
      result.current.setContent(AGENT_YAML);
    });
    await act(settleValidation);
    expect(result.current.entries).not.toBeNull();

    act(() => {
      result.current.reset();
    });

    expect(result.current.content).toBe("");
    expect(result.current.entries).toBeNull();
    expect(result.current.validationError).toBeNull();
  });
});

describe("useApplyManifest's org-mismatch warning, inside the person's organizations", () => {
  const ACME_ID = "org_01jaaaaaaaaaaaaaaaaaaaaaaa";

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function withOrganizations() {
    const client = {
      ...(createMockStigmer() as object),
      organization: {
        listMine: vi.fn().mockResolvedValue({
          entries: [{ metadata: { id: ACME_ID, slug: "acme", name: "Acme" } }],
          nextPageToken: "",
        }),
      },
    };
    return function Wrapper({ children }: { children: ReactNode }) {
      return (
        <StigmerContext.Provider value={client as never}>
          <FetchCacheContext.Provider value={null}>
            <OrgProvider>{children}</OrgProvider>
          </FetchCacheContext.Provider>
        </StigmerContext.Provider>
      );
    };
  }

  async function warningFor(documentOrg: string): Promise<string | undefined> {
    const { result } = renderHook(() => useApplyManifest(ACME_ID), { wrapper: withOrganizations() });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    act(() => {
      result.current.setContent(AGENT_YAML.replace("  name: clinic-patient-assistant\n", `  name: clinic-patient-assistant\n  org: ${documentOrg}\n`));
    });
    await act(settleValidation);
    expect(result.current.entries).toHaveLength(1);
    return result.current.entries![0].document.warning;
  }

  it("stays quiet for a document naming the target by its slug while the target is its id", async () => {
    expect(await warningFor("acme")).toBeUndefined();
  });

  it("warns for a document naming another organization by slug, and names the target by its slug", async () => {
    const warning = await warningFor("globex");
    expect(warning).toContain('"globex"');
    expect(warning).toContain('target org "acme"');
  });
});

describe("useApplyManifest's org-mismatch warning, inside an organization opened outside the person's list", () => {
  const ACME_ID = "org_01jaaaaaaaaaaaaaaaaaaaaaaa";
  const CHILD_ID = "org_01jccccccccccccccccccccccc";

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.setItem("stigmer:activeOrg", CHILD_ID);
  });

  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
  });

  function inOpenedChild() {
    const client = {
      ...(createMockStigmer() as object),
      organization: {
        listMine: vi.fn().mockResolvedValue({
          entries: [{ metadata: { id: ACME_ID, slug: "acme", name: "Acme" } }],
          nextPageToken: "",
        }),
        get: vi.fn().mockResolvedValue({
          metadata: { id: CHILD_ID, slug: "acme-customer", name: "Customer" },
          spec: { parentOrg: ACME_ID },
        }),
      },
    };
    return function Wrapper({ children }: { children: ReactNode }) {
      return (
        <StigmerContext.Provider value={client as never}>
          <FetchCacheContext.Provider value={null}>
            <OrgProvider>{children}</OrgProvider>
          </FetchCacheContext.Provider>
        </StigmerContext.Provider>
      );
    };
  }

  async function warningFor(documentOrg: string): Promise<string | undefined> {
    const { result } = renderHook(() => useApplyManifest(CHILD_ID), { wrapper: inOpenedChild() });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    act(() => {
      result.current.setContent(AGENT_YAML.replace("  name: clinic-patient-assistant\n", `  name: clinic-patient-assistant\n  org: ${documentOrg}\n`));
    });
    await act(settleValidation);
    expect(result.current.entries).toHaveLength(1);
    return result.current.entries![0].document.warning;
  }

  it("stays quiet for a document naming the open child by its slug", async () => {
    expect(await warningFor("acme-customer")).toBeUndefined();
  });

  it("warns for a document naming another organization, and names the open child by its slug", async () => {
    const warning = await warningFor("globex");
    expect(warning).toContain('"globex"');
    expect(warning).toContain('target org "acme-customer"');
  });
});
