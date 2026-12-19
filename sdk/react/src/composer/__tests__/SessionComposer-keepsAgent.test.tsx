/**
 * A composer opened for an agent (the agent page's Start session) keeps that
 * agent however its surroundings move while the agent resolves
 * (stigmer#3666). Two paths are forced here with the real setup hook and a
 * plain agent (instructions only, no tool servers, no plugins): the
 * launcher swaps the composer out mid-resolution and mounts it again, the
 * parent's state kept; and My vault's read lands mid-resolution with the
 * parent still holding no agent, so the setup judges the agent again and
 * overtakes the first resolution. Pinned for both: the parent ends holding
 * the agent, and the message sent is the agent's. And the composer names
 * the agent beside Configure when the host asks (the console's launcher):
 * its slug from the address while it is read, its name once read; and
 * names none when the host does not.
 */

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { create } from "@bufbuild/protobuf";
import { createRouterTransport } from "@connectrpc/connect";
import { Stigmer, type ResourceRef } from "@stigmer/client";
import { AgentQueryController } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/query_pb";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { AgentSpecSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import { VaultQueryController } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/query_pb";
import {
  VaultSchema,
  type Vault,
} from "@stigmer/apis/ai/stigmer/agentic/vault/v1/api_pb";
import { ApiResourceMetadataSchema } from "@stigmer/apis/ai/stigmer/commons/apiresource/metadata_pb";
import { StigmerContext } from "@stigmer/react-core";
import { FetchCacheContext } from "@stigmer/react-core/internal";
import { ModelRegistryContext } from "../../models/ModelRegistryContext";
import { SessionComposer } from "../SessionComposer";

vi.mock("../../portal-container", () => ({
  useStigmerPortalContainer: () => document.body,
}));

beforeAll(() => {
  if (!("ResizeObserver" in globalThis)) {
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver =
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      };
  }
});

afterEach(cleanup);

const ORG = "acme";
const AGENT_REF = { org: ORG, slug: "variance-reporter" };

/** A promise the test settles when it says. */
function deferred<T>() {
  let settle!: (value: T) => void;
  const promise = new Promise<T>((resolve) => {
    settle = resolve;
  });
  return { promise, settle };
}

const MY_VAULT: Vault = create(VaultSchema, {
  metadata: { org: ORG, slug: "mine" },
  spec: { owner: { case: "person", value: "ida_1" } },
});

/**
 * A client whose My vault read answers when `myVault` settles, and whose
 * agent reads each wait on the next entry of `agentReads`, in the order they
 * are made (an entry past the list answers at once); `reads` counts them.
 */
function client(
  myVault: Promise<Vault>,
  agentReads: ReturnType<typeof deferred<void>>[],
) {
  const reads = { agent: 0 };
  const stigmer = new Stigmer({
    baseUrl: "/",
    getAccessToken: () => "t",
    customTransport: createRouterTransport(({ service }) => {
      service(AgentQueryController, {
        getByReference: async () => {
          const gate = agentReads[reads.agent++];
          if (gate !== undefined) await gate.promise;
          return create(AgentSchema, {
            metadata: create(ApiResourceMetadataSchema, {
              id: "agt_1",
              org: ORG,
              slug: AGENT_REF.slug,
              name: "Variance Reporter",
            }),
            spec: create(AgentSpecSchema, {
              instructions: "Write the variance report.",
            }),
          });
        },
      });
      service(VaultQueryController, { getMine: () => myVault });
    }),
  });
  return { stigmer, reads };
}

/**
 * The launcher's flow, as far as the composer reaches it: the agent it
 * holds, what each send carried, and whether the composer is shown (the
 * viewer holds a loading region in its place while a read is out).
 */
function Launcher({
  sent,
  shown,
  held,
  nameAgent = true,
}: {
  readonly sent: (ResourceRef | null)[];
  readonly shown: boolean;
  readonly held: { current: ResourceRef | null };
  readonly nameAgent?: boolean;
}) {
  const [agentRef, setAgentRef] = useState<ResourceRef | null>(null);
  held.current = agentRef;
  return shown ? (
    <SessionComposer
      onSubmit={() => sent.push(agentRef)}
      org={ORG}
      agentRef={agentRef}
      onAgentRefChange={setAgentRef}
      initialAgentRef={AGENT_REF}
      nameAgent={nameAgent}
    />
  ) : (
    <div role="status">Loading</div>
  );
}

function renderLauncher(
  stigmer: Stigmer,
  sent: (ResourceRef | null)[],
  held: { current: ResourceRef | null },
  nameAgent = true,
) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <FetchCacheContext.Provider value={null}>
      <StigmerContext.Provider value={stigmer}>
        <ModelRegistryContext.Provider
          value={{
            models: [],
            isLoading: false,
            error: null,
            refetch: vi.fn(),
          }}
        >
          {children}
        </ModelRegistryContext.Provider>
      </StigmerContext.Provider>
    </FetchCacheContext.Provider>
  );
  const view = render(<Launcher sent={sent} shown held={held} nameAgent={nameAgent} />, { wrapper });
  return {
    setShown: (shown: boolean) =>
      view.rerender(<Launcher sent={sent} shown={shown} held={held} nameAgent={nameAgent} />),
  };
}

function sendButton(): HTMLButtonElement {
  return screen.getByRole("button", {
    name: "Send message",
  }) as HTMLButtonElement;
}

async function sendsTheAgent(sent: (ResourceRef | null)[]) {
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "Write last month's variance report." },
  });
  await waitFor(() => expect(sendButton().disabled).toBe(false));
  fireEvent.click(sendButton());
  expect(sent).toEqual([AGENT_REF]);
}

describe("SessionComposer — opened for an agent, keeps it while the agent resolves", () => {
  it("keeps the agent when the launcher swaps the composer out mid-resolution and mounts it again", async () => {
    const myVault = deferred<Vault>();
    const firstAgentRead = deferred<void>();
    const sent: (ResourceRef | null)[] = [];
    const held = { current: null as ResourceRef | null };
    const { stigmer, reads } = client(myVault.promise, [firstAgentRead]);
    await act(async () => {
      myVault.settle(MY_VAULT);
    });
    const launcher = renderLauncher(stigmer, sent, held);
    await waitFor(() => expect(reads.agent).toBe(1));

    // A read above the composer goes out again: the launcher holds its
    // place with a loading region, then shows a new composer.
    launcher.setShown(false);
    await act(async () => {
      firstAgentRead.settle();
    });
    launcher.setShown(true);

    await waitFor(() => expect(held.current).toEqual(AGENT_REF));
    await sendsTheAgent(sent);
  });

  it("keeps the agent when My vault's read lands mid-resolution with the parent still holding none", async () => {
    const myVault = deferred<Vault>();
    const firstAgentRead = deferred<void>();
    const secondAgentRead = deferred<void>();
    const sent: (ResourceRef | null)[] = [];
    const held = { current: null as ResourceRef | null };
    const { stigmer, reads } = client(myVault.promise, [
      firstAgentRead,
      secondAgentRead,
    ]);
    renderLauncher(stigmer, sent, held);
    await waitFor(() => expect(reads.agent).toBe(1));

    // My vault lands while the first resolution is out; the setup judges the
    // agent again, and the first answers after the second started.
    await act(async () => {
      myVault.settle(MY_VAULT);
    });
    await waitFor(() => expect(reads.agent).toBe(2));
    await act(async () => {
      firstAgentRead.settle();
    });
    expect(held.current).toBeNull();
    await act(async () => {
      secondAgentRead.settle();
    });

    await waitFor(() => expect(held.current).toEqual(AGENT_REF));
    await sendsTheAgent(sent);
  });

  it("names the agent beside Configure: its slug while it is read, its name once read", async () => {
    const myVault = deferred<Vault>();
    const agentRead = deferred<void>();
    const held = { current: null as ResourceRef | null };
    // Every read of the agent waits until the test lets it answer.
    const { stigmer, reads } = client(myVault.promise, [agentRead, agentRead, agentRead]);
    await act(async () => {
      myVault.settle(MY_VAULT);
    });
    renderLauncher(stigmer, [], held);
    await waitFor(() => expect(reads.agent).toBe(1));
    const named = () => document.querySelector("[data-stgm-composer-agent]")?.textContent;
    expect(named()).toBe("variance-reporter");
    await act(async () => {
      agentRead.settle();
    });
    await waitFor(() => expect(held.current).toEqual(AGENT_REF));
    expect(named()).toBe("Variance Reporter");
  });

  it("names no agent when the host does not ask, as an app's own chat", async () => {
    const myVault = deferred<Vault>();
    const held = { current: null as ResourceRef | null };
    const { stigmer } = client(myVault.promise, []);
    await act(async () => {
      myVault.settle(MY_VAULT);
    });
    renderLauncher(stigmer, [], held, false);
    await waitFor(() => expect(held.current).toEqual(AGENT_REF));
    expect(document.querySelector("[data-stgm-composer-agent]")).toBeNull();
  });
});
