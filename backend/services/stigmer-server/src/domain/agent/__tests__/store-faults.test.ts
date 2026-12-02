/**
 * Pins the store-fault contract of the agent's visibility-update load, and
 * of the agent load that starts a listing of an agent's server's tools: a
 * typed ResourceNotFoundError answers NotFound with the domain's pinned copy
 * (`agent not found: <id>`), and any other store failure is an
 * infrastructure fault answered as a sanitized Internal, never a NotFound
 * that tells a client the agent does not exist (stigmer/stigmer#1345).
 *
 * The surface is updateVisibility, reached through the registered handler on
 * an in-process router. The composed suites reach only a real store, which
 * cannot fail selectively, so it runs here against a store whose read throws.
 *
 * Out of scope: the NotFound copy itself (wire contract) and listByAgent's
 * empty-list answer on an agent-read fault in the channel domain
 * (stigmer/stigmer#1375).
 */
import type { Client, ConnectError } from "@connectrpc/connect";
import { Code, createClient, createRouterTransport } from "@connectrpc/connect";
import { describe, expect, it } from "vitest";

import { AgentCommandController } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/command_pb";
import { ApiResourceVisibility } from "@stigmer/apis/ai/stigmer/commons/apiresource/enum_pb";

import { createLogger } from "../../../boot/logger.js";
import { createApiResourceInterceptor } from "../../../pipeline/interceptors/apiresource.js";
import { createVerifierChainInterceptor } from "../../../pipeline/interceptors/auth.js";
import { errorOf, failingStore } from "../../../pipeline/__tests__/support.js";
import { newPermissiveSingleTeamAuthorizer } from "../../../pipeline/steps/authorize.js";
import { ResourceNotFoundError } from "../../../store/interface.js";
import type { ModelCatalogProvider } from "../../../modelcatalog/model-catalog-provider.js";
import type { ServerToolsDeps } from "../../server-tools/list.js";
import type { Store } from "../../../store/interface.js";

import type { ArchiveFileReads } from "../../../archive/file-reads.js";
import { registerAgentServices } from "../controller.js";
import { UNBOUND_CREDENTIAL_BINDING } from "../../../authorization/__tests__/unbound-credential-binding.js";

const silentLogger = createLogger({
  level: "error",
  pretty: false,
  write: () => {},
});

/** File reads no case here reaches: every chain stops at the store's fault first. */
const UNREAD_FILES: ArchiveFileReads = {
  index: () => Promise.reject(new Error("no file index is read in these cases")),
  read: () => Promise.reject(new Error("no file is read in these cases")),
};

const AGENT_ID = "agt_storefault";

const NOT_FOUND_COPY = `agent not found: ${AGENT_ID}`;
const LOAD_FAULT_COPY = "failed to load agent";

const MISSING = (): Error => new ResourceNotFoundError(`agent/${AGENT_ID}`);
const LOCKED = (): Error => new Error("SQLITE_BUSY: database is locked");

/**
 * A listing's deps as far as its agent's load: the same store, read first.
 * No case here reaches the engine, the runner's credentials, the vault or
 * the sandbox lane: every chain stops at the store's fault.
 */
function listingLoadsOnly(store: Store): ServerToolsDeps {
  const loadOnly: Partial<ServerToolsDeps> = {
    store,
    logger: silentLogger,
    authorizer: newPermissiveSingleTeamAuthorizer(),
    credentialBinding: UNBOUND_CREDENTIAL_BINDING,
  };
  return loadOnly as ServerToolsDeps;
}

/**
 * The registered handlers on an in-process router: the verifier chain stamps
 * the trusted-local caller and the apiresource interceptor the kind, then
 * Authorize and ValidateProto run and the load is the first step that reads
 * the store.
 */
function agentCommand(store: Store): Client<typeof AgentCommandController> {
  const transport = createRouterTransport(
    (router) => {
      registerAgentServices(router, {
        credentialBinding: UNBOUND_CREDENTIAL_BINDING,
        store,
        logger: silentLogger,
        authorizer: newPermissiveSingleTeamAuthorizer(),
        routineClock: () => undefined,
        authorizationLifecycle: undefined,
        listReadScope: undefined,
        modelRegistry: {} as ModelCatalogProvider,
        channelRuntime: undefined,
        archiveFileReads: { skill: UNREAD_FILES, plugin: UNREAD_FILES },
        outboundFetch: () => Promise.reject(new TypeError("no network in this test")),
        vaultResolver: { planEmbeddingCoverage: () => Promise.reject(new Error("not used")) },
        tools: listingLoadsOnly(store),
      });
    },
    {
      router: {
        interceptors: [
          createVerifierChainInterceptor([], [], silentLogger),
          createApiResourceInterceptor(),
        ],
      },
    },
  );
  return createClient(AgentCommandController, transport);
}

describe("updateVisibility — LoadAgentForVisibilityUpdate", () => {
  function surfaceError(store: Store): Promise<ConnectError> {
    return errorOf(() =>
      agentCommand(store).updateVisibility({
        resourceId: AGENT_ID,
        visibility: ApiResourceVisibility.visibility_private,
      }),
    );
  }

  it("a missing agent answers NotFound with the domain's copy", async () => {
    const error = await surfaceError(failingStore(MISSING()));

    expect(error.code).toBe(Code.NotFound);
    expect(error.rawMessage).toBe(NOT_FOUND_COPY);
  });

  it("any other store failure answers a sanitized Internal", async () => {
    const error = await surfaceError(failingStore(LOCKED()));

    expect(error.code).toBe(Code.Internal);
    expect(error.rawMessage).toBe(LOAD_FAULT_COPY);
  });
});

describe("listServerTools — the agent's load", () => {
  function surfaceError(store: Store): Promise<ConnectError> {
    return errorOf(() => agentCommand(store).listServerTools({ agentId: AGENT_ID, server: "acme-tools", org: "acme" }));
  }

  it("a missing agent answers NotFound with the domain's copy", async () => {
    const error = await surfaceError(failingStore(MISSING()));

    expect(error.code).toBe(Code.NotFound);
    expect(error.rawMessage).toBe(NOT_FOUND_COPY);
  });

  it("any other store failure answers a sanitized Internal", async () => {
    const error = await surfaceError(failingStore(LOCKED()));

    expect(error.code).toBe(Code.Internal);
    expect(error.rawMessage).toBe(LOAD_FAULT_COPY);
  });
});
