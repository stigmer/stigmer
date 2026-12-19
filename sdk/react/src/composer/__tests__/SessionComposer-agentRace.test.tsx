/**
 * A composer opened for an agent never lets a message go without it, however
 * the answers to its reads arrive (stigmer#3550). The race a deployed walk
 * lost, forced here with the real setup hook: the agent's first resolution
 * reads My vault before My vault's read has landed, so it finds the tool
 * server's sign-in pending; My vault then lands holding that sign-in, and
 * the setup judges the agent again, overtaking the first. The overtaken
 * answer ("needs a sign-in") still reaches its caller. Pinned: Send stays
 * held while the newer resolution is in flight, with no setup panel claimed
 * for a sign-in the person already has; once the newer resolution is ready
 * the agent reaches the parent, and the message sent is the agent's.
 */

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import { Stigmer, type ResourceRef } from "@stigmer/client";
import { AgentQueryController } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/query_pb";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { AgentSpecSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import { PluginQueryController } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/query_pb";
import { PluginSchema, type Plugin } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/api_pb";
import { EnvVarDeclarationSchema } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/declaration_pb";
import { VaultQueryController } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/query_pb";
import { VaultSchema, type Vault } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/api_pb";
import { VaultConnectionSource } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/spec_pb";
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
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

afterEach(cleanup);

const ORG = "acme";
const AGENT_REF = { org: ORG, slug: "variance-reporter" };
const SERVER = "app-tools";
const ADDRESS = "https://app-tools.example/mcp";
const LOGIN_KEY = "APP_TOOLS_ACCESS_TOKEN";

/** A promise the test settles when it says. */
function deferred<T>() {
  let settle!: (value: T) => void;
  const promise = new Promise<T>((resolve) => {
    settle = resolve;
  });
  return { promise, settle };
}

/** The plugin of one server that signs in, as installing the developer's tool server writes it. */
const PLUGIN: Plugin = create(PluginSchema, {
  metadata: create(ApiResourceMetadataSchema, { id: "plg_1", org: ORG, slug: SERVER, name: SERVER }),
  status: {
    mcpServers: [
      {
        name: SERVER,
        transport: { case: "http", value: { url: ADDRESS, headers: { Authorization: `Bearer \${${LOGIN_KEY}}` } } },
        env: [LOGIN_KEY],
        signIn: { oauthOnly: true },
      },
    ],
    env: { [LOGIN_KEY]: create(EnvVarDeclarationSchema, { isSecret: true }) },
  },
});

/** My vault holding the person's sign-in at the server's address. */
const SIGNED_IN: Vault = create(VaultSchema, {
  metadata: { org: ORG, slug: "mine" },
  spec: {
    owner: { case: "person", value: "ida_1" },
    connections: { [ADDRESS]: { source: VaultConnectionSource.sign_in, signIn: { loginApp: "" } } },
  },
});

/**
 * A client whose My vault read and plugin reads answer when the test says:
 * `myVault` settles the one My vault read, and each plugin read waits on the
 * next entry of `pluginReads`, in the order the reads are made; `reads`
 * counts the plugin reads started.
 */
function client(myVault: Promise<Vault>, pluginReads: ReturnType<typeof deferred<void>>[]) {
  let pluginRead = 0;
  const reads = { plugin: 0 };
  const stigmer = new Stigmer({
    baseUrl: "/",
    getAccessToken: () => "t",
    customTransport: createRouterTransport(({ service }) => {
      service(AgentQueryController, {
        getByReference: () =>
          create(AgentSchema, {
            metadata: create(ApiResourceMetadataSchema, { id: "agt_1", org: ORG, slug: AGENT_REF.slug, name: "Variance Reporter" }),
            spec: create(AgentSpecSchema, { plugins: [{ org: ORG, slug: SERVER }] }),
          }),
      });
      service(PluginQueryController, {
        getByReference: async () => {
          const gate = pluginReads[pluginRead++];
          reads.plugin = pluginRead;
          if (gate === undefined) throw new ConnectError("a plugin read the test did not expect", Code.Internal);
          await gate.promise;
          return PLUGIN;
        },
      });
      service(VaultQueryController, { getMine: () => myVault });
    }),
  });
  return { stigmer, reads };
}

/** The launcher's flow, as far as the composer reaches it: the agent it holds, and what each send carried. */
function Launcher({ sent }: { readonly sent: (ResourceRef | null)[] }) {
  const [agentRef, setAgentRef] = useState<ResourceRef | null>(null);
  return (
    <SessionComposer
      onSubmit={() => sent.push(agentRef)}
      org={ORG}
      agentRef={agentRef}
      onAgentRefChange={setAgentRef}
      initialAgentRef={AGENT_REF}
    />
  );
}

function renderLauncher(stigmer: Stigmer, sent: (ResourceRef | null)[]) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <FetchCacheContext.Provider value={null}>
      <StigmerContext.Provider value={stigmer}>
        <ModelRegistryContext.Provider value={{ models: [], isLoading: false, error: null, refetch: vi.fn() }}>{children}</ModelRegistryContext.Provider>
      </StigmerContext.Provider>
    </FetchCacheContext.Provider>
  );
  return render(<Launcher sent={sent} />, { wrapper });
}

function sendButton(): HTMLButtonElement {
  return screen.getByRole("button", { name: "Send message" }) as HTMLButtonElement;
}

describe("SessionComposer — opened for an agent, its reads answering out of order", () => {
  it("holds Send through an overtaken resolution, and sends with the agent once the newest one is ready", async () => {
    const myVault = deferred<Vault>();
    const firstPluginRead = deferred<void>();
    const secondPluginRead = deferred<void>();
    const sent: (ResourceRef | null)[] = [];
    const { stigmer, reads } = client(myVault.promise, [firstPluginRead, secondPluginRead]);
    renderLauncher(stigmer, sent);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Call the echo tool." } });

    // The first resolution reached the plugin before My vault's read landed:
    // it judged the agent with no My vault, so the sign-in reads as owed.
    await waitFor(() => expect(reads.plugin).toBe(1));
    // My vault lands holding the sign-in; the setup judges the agent again.
    await act(async () => {
      myVault.settle(SIGNED_IN);
    });
    await waitFor(() => expect(reads.plugin).toBe(2));
    // The overtaken resolution answers "needs a sign-in" while the newer one
    // still waits on its plugin read.
    await act(async () => {
      firstPluginRead.settle();
    });

    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
    fireEvent.click(sendButton());
    // Nothing went, least of all a message to the default assistant.
    expect(sent).toEqual([]);
    expect(sendButton().disabled).toBe(true);
    // No setup is claimed for a sign-in the person already has.
    expect(screen.queryByText("Agent needs configuration before use")).toBeNull();

    await act(async () => {
      secondPluginRead.settle();
    });
    await waitFor(() => expect(sendButton().disabled).toBe(false));
    fireEvent.click(sendButton());
    expect(sent).toEqual([AGENT_REF]);
  });
});
