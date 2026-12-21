/**
 * Pins the single-organization fill (interceptors/single-organization.ts):
 *
 *   - `fillRuleFor` reads one path per method from the contract: a
 *     top-level `org`; a vault entry write's `vault.org`; `metadata.org`
 *     for a kind scoped to an organization or a parent; a top-level
 *     reference's `org` when the reference names such a kind (an agent's
 *     evals reached through `agent`); nothing for the Organization service,
 *     a kind that belongs to no organization, or a request naming two such
 *     references (which organization would be ambiguous);
 *   - the holder settles once;
 *   - over the real interceptor chain, a unary request with an empty org
 *     reaches protovalidate and the handler filled (a vault entry write's
 *     target and an eval request's agent reference too), an explicit org and a request with nothing to fill pass
 *     untouched (the caller's message is
 *     never mutated), and a holder with no organization fills nothing.
 */
import { create, createFileRegistry, setExtension } from "@bufbuild/protobuf";
import type { Message } from "@bufbuild/protobuf";
import {
  FieldDescriptorProto_Label,
  FieldDescriptorProto_Type,
  FieldOptionsSchema,
  FileDescriptorProtoSchema,
} from "@bufbuild/protobuf/wkt";
import { createClient, createRouterTransport } from "@connectrpc/connect";
import type { Interceptor } from "@connectrpc/connect";
import { describe, expect, it } from "vitest";

import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { AgentCommandController } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/command_pb";
import { EvalSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import { EvalCommandController } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/command_pb";
import { EvalQueryController } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/query_pb";
import { RunCommandController } from "@stigmer/apis/ai/stigmer/agentic/run/v1/command_pb";
import { VaultQueryController } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/query_pb";
import { IdentityAccountCommandController } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/command_pb";
import { VaultSchema } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/api_pb";
import { VaultCommandController } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/command_pb";
import { SearchService } from "@stigmer/apis/ai/stigmer/search/v1/query_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import {
  file_ai_stigmer_commons_apiresource_field_options,
  reference_kind,
} from "@stigmer/apis/ai/stigmer/commons/apiresource/field_options_pb";
import { file_ai_stigmer_commons_apiresource_io } from "@stigmer/apis/ai/stigmer/commons/apiresource/io_pb";
import { OrganizationCommandController } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/command_pb";
import { OrganizationQueryController } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/query_pb";

import { createLogger } from "../../../boot/logger.js";
import { buildInterceptorChain } from "../../chain.js";
import { createVerifierChainInterceptor } from "../auth.js";
import {
  createSingleOrganizationInterceptor,
  fillRuleFor,
  newSingleOrganizationHolder,
} from "../single-organization.js";
import type { SingleOrganization } from "../single-organization.js";

const silentLogger = createLogger({
  level: "error",
  pretty: false,
  write: () => {},
});

describe("fillRuleFor — one path per method, from the contract", () => {
  it.each([
    [
      "an org-scoped kind's create fills metadata.org",
      AgentCommandController.method.create,
      { path: "metadata.org" },
    ],
    [
      "an org-scoped kind's apply fills metadata.org",
      AgentCommandController.method.apply,
      { path: "metadata.org" },
    ],
    [
      "a parent-scoped kind (an execution, its session's organization) fills metadata.org",
      RunCommandController.method.create,
      { path: "metadata.org" },
    ],
    [
      "a vault entry write fills its target's org",
      VaultCommandController.method.setSecrets,
      { path: "vault.org" },
    ],
    [
      "every vault entry write names its organization in its target",
      VaultCommandController.method.removeConnections,
      { path: "vault.org" },
    ],
    [
      "a top-level org on a service with no kind fills org",
      SearchService.method.search,
      { path: "org" },
    ],
    [
      "a top-level org on an owner-only kind (the federation issuer's organization) fills org",
      IdentityAccountCommandController.method.createFederatedAccount,
      { path: "org" },
    ],
    [
      "a reference lookup's top-level org fills org",
      VaultQueryController.method.getByReference,
      { path: "org" },
    ],
    [
      "an agent's evals named through a top-level agent reference fill its org",
      EvalCommandController.method.push,
      { path: "agent.org" },
    ],
    [
      "a read of an agent's evals fills its agent reference's org too",
      EvalQueryController.method.getByAgent,
      { path: "agent.org" },
    ],
    [
      "an owner-only kind's metadata is never filled",
      IdentityAccountCommandController.method.create,
      { path: undefined, notFilled: "kind belongs to no organization" },
    ],
    [
      "the Organization service's own create is never filled",
      OrganizationCommandController.method.create,
      { path: undefined, notFilled: "organization service" },
    ],
    [
      "a method that takes no organization has no rule",
      OrganizationQueryController.method.listMine,
      { path: undefined },
    ],
  ])("%s", (_name, method, expected) => {
    expect(fillRuleFor(method)).toEqual(expected);
  });
});

/** A unary method on a synthetic service whose input holds two references to agents and nothing else that names an organization. */
function twoAgentReferencesMethod() {
  const { OPTIONAL } = FieldDescriptorProto_Label;
  const { MESSAGE } = FieldDescriptorProto_Type;
  const toAgent = () => {
    const options = create(FieldOptionsSchema);
    setExtension(options, reference_kind, ApiResourceKind.agent);
    return options;
  };
  const reference = ".ai.stigmer.commons.apiresource.ApiResourceReference";
  const registry = createFileRegistry(
    create(FileDescriptorProtoSchema, {
      name: "test/two_references.proto",
      package: "test.two",
      syntax: "proto3",
      dependency: [
        file_ai_stigmer_commons_apiresource_io.proto.name,
        file_ai_stigmer_commons_apiresource_field_options.proto.name,
      ],
      messageType: [
        {
          name: "CompareRequest",
          field: [
            { name: "left", jsonName: "left", number: 1, label: OPTIONAL, type: MESSAGE, typeName: reference, options: toAgent() },
            { name: "right", jsonName: "right", number: 2, label: OPTIONAL, type: MESSAGE, typeName: reference, options: toAgent() },
          ],
        },
      ],
      service: [
        {
          name: "CompareService",
          method: [{ name: "compare", inputType: ".test.two.CompareRequest", outputType: ".test.two.CompareRequest" }],
        },
      ],
    }),
    (name) =>
      name === file_ai_stigmer_commons_apiresource_io.proto.name
        ? file_ai_stigmer_commons_apiresource_io
        : file_ai_stigmer_commons_apiresource_field_options,
  );
  return registry.getService("test.two.CompareService")!.methods[0]!;
}

describe("fillRuleFor — a request naming two organization-scoped references", () => {
  it("is not filled, and says why, so the inventory lists it", () => {
    expect(fillRuleFor(twoAgentReferencesMethod())).toEqual({
      path: undefined,
      notFilled: "more than one reference",
    });
  });
});

describe("the holder", () => {
  it("settles once; an empty organization is no organization", () => {
    const holder = newSingleOrganizationHolder();
    expect(holder.current()).toBeUndefined();
    holder.settle("");
    expect(holder.current()).toBeUndefined();
    expect(() => holder.settle("stigmer")).toThrow(
      "the single organization is settled once per process, in start()",
    );
  });
});

const AGENT = {
  apiVersion: "agentic.stigmer.ai/v1",
  kind: "Agent",
  metadata: { name: "fill test agent" },
  spec: { instructions: "An agent the fill tests create." },
} as const;

/** The real chain with the fill installed, an Agent service that records what reached its handler, and a search service. */
function harness(organization: SingleOrganization) {
  const seen: Message[] = [];
  const passedOn: Message[] = [];
  const recordPassedOn: Interceptor = (next) => (request) => {
    passedOn.push(request.message as Message);
    return next(request);
  };
  const transport = createRouterTransport(
    (router) => {
      router.service(AgentCommandController, {
        create: (request) => {
          seen.push(request);
          return create(AgentSchema, request);
        },
      });
      router.service(SearchService, {
        search: (request) => {
          seen.push(request);
          return {};
        },
      });
      router.service(EvalCommandController, {
        removeCase: (request) => {
          seen.push(request);
          return create(EvalSchema, { metadata: { org: request.agent?.org ?? "" } });
        },
      });
      router.service(VaultCommandController, {
        setSecrets: (request) => {
          seen.push(request);
          return create(VaultSchema, { metadata: { org: request.vault?.org ?? "" } });
        },
      });
    },
    {
      router: {
        interceptors: [
          ...buildInterceptorChain(
            silentLogger,
            createVerifierChainInterceptor([], [], silentLogger),
            {
              errorBoundary: (next) => (request) => next(request),
              requestMetrics: (next) => (request) => next(request),
              organizationNames: (next) => (request) => next(request),
              singleOrganization:
                createSingleOrganizationInterceptor(organization),
            },
          ),
          recordPassedOn,
        ],
      },
    },
  );
  return {
    agents: createClient(AgentCommandController, transport),
    search: createClient(SearchService, transport),
    vaults: createClient(VaultCommandController, transport),
    evals: createClient(EvalCommandController, transport),
    seen,
    passedOn,
  };
}

const holding = (org: string | undefined): SingleOrganization => ({
  current: () => org,
});

describe("the fill over the interceptor chain", () => {
  it("an empty metadata.org reaches validation and the handler filled", async () => {
    const { agents, seen } = harness(holding("stigmer"));
    const made = await agents.create(AGENT);
    expect(made.metadata?.org).toBe("stigmer");
    expect(seen).toHaveLength(1);
  });

  it("an empty top-level org is filled", async () => {
    const { search, seen } = harness(holding("stigmer"));
    await search.search({ query: "anything" });
    expect(seen).toMatchObject([{ org: "stigmer" }]);
  });

  it("an empty org in a vault entry write's target reaches validation and the handler filled", async () => {
    const { vaults, seen } = harness(holding("stigmer"));
    const saved = await vaults.setSecrets({
      vault: { vault: { case: "mine", value: true } },
      secrets: { API_KEY: { value: "v" } },
    });
    expect(saved.metadata?.org).toBe("stigmer");
    expect(seen).toMatchObject([{ vault: { org: "stigmer" } }]);
  });

  it("an empty org in an eval request's agent reference reaches validation and the handler filled", async () => {
    const { evals, seen } = harness(holding("stigmer"));
    const changed = await evals.removeCase({
      agent: { slug: "variance-reporter" },
      caseName: "late-invoice",
    });
    expect(changed.metadata?.org).toBe("stigmer");
    expect(seen).toMatchObject([{ agent: { org: "stigmer", slug: "variance-reporter" } }]);
  });

  it("an explicit org in an agent reference is never touched", async () => {
    const { evals, seen } = harness(holding("stigmer"));
    await evals.removeCase({
      agent: { org: "elsewhere", slug: "variance-reporter" },
      caseName: "late-invoice",
    });
    expect(seen).toMatchObject([{ agent: { org: "elsewhere" } }]);
  });

  it("an explicit org is never touched", async () => {
    const { agents, passedOn } = harness(holding("stigmer"));
    const made = await agents.create({
      ...AGENT,
      metadata: { ...AGENT.metadata, org: "elsewhere" },
    });
    expect(made.metadata?.org).toBe("elsewhere");
    expect(passedOn).toMatchObject([{ metadata: { org: "elsewhere" } }]);
  });

  it("the caller's message is never mutated: the fill hands on a clone", async () => {
    const holder = holding("stigmer");
    const interceptor = createSingleOrganizationInterceptor(holder);
    const original = create(AgentSchema, AGENT);
    let handedOn: Message | undefined;
    await interceptor(async (request) => {
      handedOn = request.message as Message;
      return { message: create(AgentSchema), stream: false } as never;
    })({
      stream: false,
      method: AgentCommandController.method.create,
      service: AgentCommandController,
      message: original,
    } as never);
    expect(original.metadata?.org).toBe("");
    expect(handedOn).not.toBe(original);
    expect((handedOn as typeof original).metadata?.org).toBe("stigmer");
  });

  it("a request whose metadata is unset passes untouched: validation refuses it on its own", async () => {
    const interceptor = createSingleOrganizationInterceptor(holding("stigmer"));
    const original = create(AgentSchema, {
      apiVersion: "agentic.stigmer.ai/v1",
    });
    let handedOn: Message | undefined;
    await interceptor(async (request) => {
      handedOn = request.message as Message;
      return { message: create(AgentSchema), stream: false } as never;
    })({
      stream: false,
      method: AgentCommandController.method.create,
      service: AgentCommandController,
      message: original,
    } as never);
    expect(handedOn).toBe(original);
  });

  it("a holder with no organization fills nothing", async () => {
    const { search, seen } = harness(holding(undefined));
    await search.search({ query: "anything" });
    expect(seen).toMatchObject([{ org: "" }]);
  });
});
