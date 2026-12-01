/**
 * What an app user's setup counts and offers (a person signed in to a host's
 * product through a token the host's backend mints: `whoAmI` answers their
 * account with `provisioning_mode: app_user`). Their own turn reads only the
 * logins in their My vault, each for the tool at its address, never a key
 * by name from it; the keys by name come from the vaults the integrator
 * chose, which this client cannot read. Pinned: a login at a server's
 * address in My vault satisfies its sign-in, and an owed one is still
 * offered into My vault (where the run reads it); a secret in My vault
 * counts for nothing, so an agent whose key only My vault holds resolves
 * `direct`, never `saved`; a key nothing visible holds is never offered for
 * saving (no form: the server's refusal names who provides it), neither
 * beside an owed sign-in nor alone; a person with the same vault is still
 * asked and counted as before; and while `whoAmI` is unanswered the
 * resolution stays `resolving`, so no form is offered and then withdrawn.
 *
 * The organization's embedding settings' vaults serve an app user's run
 * too, and only the server can read them (`checkEmbeddingCoverage`):
 * a sign-in they fill, by a login at the server's address or by a secret
 * of its login key's name, is not offered; a person is never asked; a
 * server without the read (UNIMPLEMENTED, as every other arm here answers)
 * leaves the offer to this client's own reading; any other failure of the
 * read is the resolution's error.
 *
 * A host's own tool servers (`AgentChat`'s `toolTokens`, read through
 * react-core's `ToolTokensContext`) are filled from the host's page before
 * every send: an app user is offered no sign-in at such an address, a person
 * still is (the page writes nothing for them), and so is an app user whose
 * run never reads My vault (left out, or another organization's agent),
 * where the page's token is never read; and where the embedding
 * settings fill that address too the console says once that the host's
 * function is not used there.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import { Stigmer } from "@stigmer/client";
import { AgentQueryController } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/query_pb";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { AgentSpecSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import { EmbeddingCoverageSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/io_pb";
import { PluginQueryController } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/query_pb";
import { PluginSchema } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/api_pb";
import { EnvVarDeclarationSchema } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/declaration_pb";
import { VaultQueryController } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/query_pb";
import { VaultSchema } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/api_pb";
import { VaultConnectionSource } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/spec_pb";
import { IdentityAccountQueryController } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/query_pb";
import { IdentityAccountSchema } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/api_pb";
import type { IdentityAccount } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/api_pb";
import { IdentityAccountProvisioningMode } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/enum_pb";
import { ApiResourceMetadataSchema } from "@stigmer/apis/ai/stigmer/commons/apiresource/metadata_pb";

import { StigmerContext } from "@stigmer/react-core";
import { FetchCacheContext, ToolTokensContext, type ToolTokensValue } from "@stigmer/react-core/internal";
import { useAgentSetup } from "../useAgentSetup";
import { useMyVault } from "../../vault/useMyVault";

afterEach(cleanup);

const ORG = "acme";
const REF = { org: ORG, slug: "reviewer" };
const LINEAR = "https://linear.example/mcp";

interface World {
  /** Who `whoAmI` answers; a promise holds the answer back. */
  readonly account: IdentityAccount | Promise<IdentityAccount>;
  /** The secret names My vault holds. */
  readonly secrets: readonly string[];
  /** The addresses My vault holds a login at. */
  readonly logins: readonly string[];
  /** Whether the agent lists a plugin whose server signs in at LINEAR, reading SERVER_KEY besides its login. */
  readonly signsIn?: boolean;
  /**
   * What `checkEmbeddingCoverage` answers, or the error it fails with;
   * absent, the server has no such read (UNIMPLEMENTED).
   */
  readonly coverage?: { readonly keys?: string[]; readonly signInAddresses?: string[] } | ConnectError;
  /** Each coverage read's input, as the server received it. */
  readonly asked?: { agentId: string; org: string }[];
  /** The organization the agent belongs to; the chat's own by default. */
  readonly agentOrg?: string;
}

function accountOf(mode: IdentityAccountProvisioningMode): IdentityAccount {
  return create(IdentityAccountSchema, {
    metadata: create(ApiResourceMetadataSchema, { id: "ida_1", org: ORG }),
    spec: { provisioningMode: mode },
  });
}

const APP_USER = accountOf(IdentityAccountProvisioningMode.app_user);
const PERSON = accountOf(IdentityAccountProvisioningMode.direct);

function linearPlugin() {
  return create(PluginSchema, {
    metadata: create(ApiResourceMetadataSchema, { id: "plg_linear", org: ORG, slug: "linear", name: "linear" }),
    status: {
      mcpServers: [
        {
          name: "linear",
          transport: { case: "http", value: { url: LINEAR, headers: { Authorization: "Bearer ${LINEAR_ACCESS_TOKEN}" } } },
          env: ["LINEAR_ACCESS_TOKEN", "SERVER_KEY"],
          signIn: { oauthOnly: true },
        },
      ],
      env: {
        LINEAR_ACCESS_TOKEN: create(EnvVarDeclarationSchema, { isSecret: true }),
        SERVER_KEY: create(EnvVarDeclarationSchema, { isSecret: true }),
      },
    },
  });
}

function client(world: World) {
  return new Stigmer({
    baseUrl: "/",
    getAccessToken: () => "t",
    customTransport: createRouterTransport(({ service }) => {
      service(IdentityAccountQueryController, { whoAmI: () => world.account });
      service(AgentQueryController, {
        ...(world.coverage === undefined
          ? {}
          : {
              checkEmbeddingCoverage: (input) => {
                world.asked?.push({ agentId: input.agent?.id ?? "", org: input.org });
                if (world.coverage instanceof ConnectError) throw world.coverage;
                return create(EmbeddingCoverageSchema, world.coverage);
              },
            }),
        getByReference: () =>
          create(AgentSchema, {
            metadata: create(ApiResourceMetadataSchema, { id: "agt_1", org: world.agentOrg ?? ORG, slug: REF.slug, name: "Reviewer" }),
            spec: create(AgentSpecSchema, {
              env: { API_TOKEN: create(EnvVarDeclarationSchema, { isSecret: true }) },
              plugins: world.signsIn === true ? [{ org: ORG, slug: "linear" }] : [],
            }),
          }),
      });
      service(PluginQueryController, { getByReference: () => linearPlugin() });
      service(VaultQueryController, {
        getMine: () => {
          if (world.secrets.length === 0 && world.logins.length === 0) {
            throw new ConnectError("no My vault yet", Code.NotFound);
          }
          return create(VaultSchema, {
            metadata: create(ApiResourceMetadataSchema, { id: "vlt_1", org: ORG, slug: "mine" }),
            spec: {
              owner: { case: "person", value: "ida_1" },
              secrets: Object.fromEntries(world.secrets.map((key) => [key, { value: "" }])),
              connections: Object.fromEntries(
                world.logins.map((address) => [address, { source: VaultConnectionSource.sign_in, signIn: { loginApp: "" } }]),
              ),
            },
          });
        },
        getByReference: () => {
          throw new ConnectError("no such vault", Code.NotFound);
        },
      });
    }),
  });
}

function wrapper(stigmer: Stigmer, toolTokens: ToolTokensValue | null) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <FetchCacheContext.Provider value={null}>
        <StigmerContext.Provider value={stigmer}>
          <ToolTokensContext.Provider value={toolTokens}>{children}</ToolTokensContext.Provider>
        </StigmerContext.Provider>
      </FetchCacheContext.Provider>
    );
  };
}

/** The setup hook beside a My vault reader, settled once My vault's first read lands, as a composer mounts them. */
async function renderSettled(world: World, hostAddresses?: readonly string[], includeMyVault = true) {
  const toolTokens = hostAddresses === undefined ? null : { addresses: new Set(hostAddresses), refresh: async () => {} };
  const choice = { includeMyVault, vaults: [] };
  const rendered = renderHook(() => ({ setup: useAgentSetup(ORG, undefined, choice), mine: useMyVault(ORG) }), {
    wrapper: wrapper(client(world), toolTokens),
  });
  await waitFor(() => expect(rendered.result.current.mine.isLoading).toBe(false));
  return rendered;
}

describe("useAgentSetup for an app user", () => {
  it("counts no secret of My vault: a key only My vault holds resolves direct, never saved; a person's resolves saved", async () => {
    for (const [account, mode] of [
      [APP_USER, "direct"],
      [PERSON, "saved"],
    ] as const) {
      const { result, unmount } = await renderSettled({ account, secrets: ["API_TOKEN"], logins: [] });
      await act(async () => {
        await result.current.setup.resolveAgent(REF);
      });
      expect(result.current.setup.state).toMatchObject({ status: "ready", resolution: { mode } });
      unmount();
    }
  });

  it("never offers a key by name for saving: an app user resolves direct where a person is asked", async () => {
    const appUser = await renderSettled({ account: APP_USER, secrets: [], logins: [] });
    await act(async () => {
      await appUser.result.current.setup.resolveAgent(REF);
    });
    expect(appUser.result.current.setup.state).toMatchObject({ status: "ready", resolution: { mode: "direct" } });
    appUser.unmount();

    const person = await renderSettled({ account: PERSON, secrets: [], logins: [] });
    await act(async () => {
      await person.result.current.setup.resolveAgent(REF);
    });
    expect(person.result.current.setup.state).toMatchObject({
      status: "needsEnvVars",
      missingVariables: [expect.objectContaining({ key: "API_TOKEN" })],
    });
  });

  it("counts a login in My vault at the server's address, and offers an owed sign-in into My vault with no key beside it", async () => {
    const signedIn = await renderSettled({ account: APP_USER, secrets: [], logins: [LINEAR], signsIn: true });
    await act(async () => {
      await signedIn.result.current.setup.resolveAgent(REF);
    });
    expect(signedIn.result.current.setup.state).toMatchObject({ status: "ready", resolution: { mode: "direct" } });
    signedIn.unmount();

    const owed = await renderSettled({ account: APP_USER, secrets: ["SERVER_KEY"], logins: [], signsIn: true });
    await act(async () => {
      await owed.result.current.setup.resolveAgent(REF);
    });
    const state = owed.result.current.setup.state;
    if (state.status !== "needsEnvVars") throw new Error(`expected needsEnvVars, got ${state.status}`);
    expect(state.pendingSignIns.map((signIn) => signIn.address)).toEqual([LINEAR]);
    expect(state.signInVaults).toEqual({ kind: "my-vault" });
    expect(state.missingVariables).toEqual([]);
  });

  it("offers no sign-in the embedding settings fill: by a login at the server's address, or by a secret of its login key's name", async () => {
    for (const coverage of [{ signInAddresses: [LINEAR] }, { keys: ["LINEAR_ACCESS_TOKEN"] }]) {
      const asked: { agentId: string; org: string }[] = [];
      const { result, unmount } = await renderSettled({
        account: APP_USER,
        secrets: [],
        logins: [],
        signsIn: true,
        coverage,
        asked,
      });
      await act(async () => {
        await result.current.setup.resolveAgent(REF);
      });
      expect(result.current.setup.state, JSON.stringify(coverage)).toMatchObject({
        status: "ready",
        resolution: { mode: "direct" },
      });
      expect(asked).toEqual([{ agentId: "agt_1", org: ORG }]);
      unmount();
    }
  });

  it("still offers a sign-in the embedding settings fill for another address, and never asks the server for a person", async () => {
    const other = await renderSettled({
      account: APP_USER,
      secrets: [],
      logins: [],
      signsIn: true,
      coverage: { signInAddresses: ["https://other.example/mcp"], keys: ["SERVER_KEY"] },
    });
    await act(async () => {
      await other.result.current.setup.resolveAgent(REF);
    });
    const state = other.result.current.setup.state;
    if (state.status !== "needsEnvVars") throw new Error(`expected needsEnvVars, got ${state.status}`);
    expect(state.pendingSignIns.map((signIn) => signIn.address)).toEqual([LINEAR]);
    other.unmount();

    const asked: { agentId: string; org: string }[] = [];
    const person = await renderSettled({
      account: PERSON,
      secrets: ["API_TOKEN", "SERVER_KEY"],
      logins: [],
      signsIn: true,
      coverage: { signInAddresses: [LINEAR] },
      asked,
    });
    await act(async () => {
      await person.result.current.setup.resolveAgent(REF);
    });
    expect(person.result.current.setup.state).toMatchObject({ status: "needsEnvVars" });
    expect(asked, "a person's runs never read the embedding settings").toEqual([]);
  });

  it("makes any failure of the read but UNIMPLEMENTED the resolution's error", async () => {
    const { result } = await renderSettled({
      account: APP_USER,
      secrets: [],
      logins: [],
      signsIn: true,
      coverage: new ConnectError("the store is down", Code.Internal),
    });
    await act(async () => {
      await result.current.setup.resolveAgent(REF).catch(() => undefined);
    });
    expect(result.current.setup.state.error?.message).toContain("the store is down");
  });

  it("stays resolving while whoAmI is unanswered, so no form is offered and then withdrawn", async () => {
    let answer: (account: IdentityAccount) => void = () => {};
    const account = new Promise<IdentityAccount>((resolve) => {
      answer = resolve;
    });
    const { result } = await renderSettled({ account, secrets: [], logins: [] });
    let resolving: Promise<unknown> = Promise.resolve();
    act(() => {
      resolving = result.current.setup.resolveAgent(REF);
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(result.current.setup.state.status).toBe("resolving");
    await act(async () => {
      answer(APP_USER);
      await resolving;
    });
    expect(result.current.setup.state).toMatchObject({ status: "ready", resolution: { mode: "direct" } });
  });
});

describe("useAgentSetup beside a host's own tool servers", () => {
  /** The addresses a resolution offers a sign-in at, or none when it resolved ready. */
  async function offeredSignIns(world: World, hostAddresses: readonly string[], includeMyVault = true): Promise<string[]> {
    const { result, unmount } = await renderSettled(world, hostAddresses, includeMyVault);
    await act(async () => {
      await result.current.setup.resolveAgent(REF);
    });
    const state = result.current.setup.state;
    unmount();
    return state.status === "needsEnvVars" ? state.pendingSignIns.map((signIn) => signIn.address) : [];
  }

  it("offers an app user no sign-in at an address the host's page fills, and resolves the agent ready", async () => {
    const { result, unmount } = await renderSettled({ account: APP_USER, secrets: [], logins: [], signsIn: true }, [LINEAR]);
    await act(async () => {
      await result.current.setup.resolveAgent(REF);
    });
    expect(result.current.setup.state).toMatchObject({ status: "ready", resolution: { mode: "direct" } });
    unmount();
  });

  it("still offers the sign-in at another address, and to a person, for whom the page writes nothing", async () => {
    expect(await offeredSignIns({ account: APP_USER, secrets: [], logins: [], signsIn: true }, ["https://other.example/mcp"])).toEqual([LINEAR]);
    expect(await offeredSignIns({ account: PERSON, secrets: [], logins: [], signsIn: true }, [LINEAR])).toEqual([LINEAR]);
  });

  it("still offers an app user the sign-in where their run never reads My vault: left out, or another organization's agent", async () => {
    const world = { account: APP_USER, secrets: [], logins: [], signsIn: true } as const;
    expect(await offeredSignIns(world, [LINEAR], false), "My vault left out").toEqual([LINEAR]);
    expect(await offeredSignIns({ ...world, agentOrg: "other" }, [LINEAR]), "another organization's agent").toEqual([LINEAR]);
  });

  it("says once, as no failure, that the host's function is unused where the embedding settings fill its address", async () => {
    // Filled by a login at the address, or by a secret of its login key's name.
    for (const coverage of [{ signInAddresses: [LINEAR] }, { keys: ["LINEAR_ACCESS_TOKEN"] }]) {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        const { result, unmount } = await renderSettled({ account: APP_USER, secrets: [], logins: [], signsIn: true, coverage }, [LINEAR]);
        for (let resolution = 0; resolution < 2; resolution++) {
          await act(async () => {
            await result.current.setup.resolveAgent(REF);
          });
        }
        expect(result.current.setup.state).toMatchObject({ status: "ready" });
        const lines = warn.mock.calls.map(([line]) => String(line)).filter((line) => line.includes("toolTokens"));
        expect(lines, JSON.stringify(coverage)).toEqual([expect.stringContaining(`already fill ${LINEAR}, so the toolTokens function for it is not used`)]);
        unmount();
      } finally {
        warn.mockRestore();
      }
    }
  });
});
