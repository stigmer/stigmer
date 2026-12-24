/**
 * Pins which channel saves AdmitChannelAgentVersion asks (admit-version.ts):
 * a create naming a tag or hash, and an update that changes the version;
 * never an empty version or `latest`, and never an update that keeps the
 * stored version, even one no version holds (a channel saved before the
 * check still takes a rename or a pause). The pin resolver is replaced, so
 * this proves only the step's question; the refusal itself goes through the
 * real server in agent-versions.conformance.test.ts.
 */
import { create } from "@bufbuild/protobuf";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ChannelSchema } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/api_pb";
import type { Channel } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/api_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";

import type { Authorizer } from "../../../extensions/authorizer.js";
import { testCallerIdentity } from "../../../pipeline/__tests__/support.js";
import { RequestContext } from "../../../pipeline/request-context.js";
import { EXISTING_RESOURCE_KEY } from "../../../pipeline/steps/load-existing.js";
import type { Store } from "../../../store/interface.js";

const resolveAgentPin = vi.hoisted(() => vi.fn());
vi.mock("../../session/resolve-session-agent.js", () => ({ resolveAgentPin }));

const { newAdmitChannelAgentVersionStep } = await import("../admit-version.js");

const store = {} as Store;
const authorizer = {} as Authorizer;

function channel(version: string | undefined): Channel {
  return create(ChannelSchema, {
    metadata: { org: "acme", slug: "finance" },
    spec:
      version === undefined
        ? {}
        : { agentRef: { org: "acme", id: "agt_ledger", slug: "ledger", kind: ApiResourceKind.agent, version } },
  });
}

async function save(next: Channel, stored?: Channel): Promise<void> {
  const ctx = new RequestContext(ChannelSchema, next, testCallerIdentity(), ApiResourceKind.channel);
  if (stored !== undefined) {
    ctx.set(EXISTING_RESOURCE_KEY, stored);
  }
  await newAdmitChannelAgentVersionStep(store, authorizer).execute(ctx);
}

beforeEach(() => {
  resolveAgentPin.mockReset();
  resolveAgentPin.mockResolvedValue({ agentId: "agt_ledger", versionHash: "h" });
});

describe("AdmitChannelAgentVersion", () => {
  it("asks a create naming a tag, with the channel's reference and the caller", async () => {
    await save(channel("stable"));
    expect(resolveAgentPin).toHaveBeenCalledTimes(1);
    const [givenStore, ref, asker] = resolveAgentPin.mock.calls[0]!;
    expect(givenStore).toBe(store);
    expect([ref.id, ref.version]).toEqual(["agt_ledger", "stable"]);
    expect(asker.authorizer).toBe(authorizer);
    expect(asker.caller).toEqual(testCallerIdentity());
  });

  it("never asks an empty version, latest, or a channel with no reference", async () => {
    await save(channel(""));
    await save(channel("latest"));
    await save(channel(" latest "));
    await save(channel(undefined));
    expect(resolveAgentPin).not.toHaveBeenCalled();
  });

  it("asks an update that changes the version, and not one that keeps it, even a version no one holds", async () => {
    await save(channel("nightly"), channel("nightly"));
    await save(channel("nightly "), channel("nightly"));
    expect(resolveAgentPin).not.toHaveBeenCalled();
    await save(channel("stable"), channel("nightly"));
    await save(channel("stable"), channel(""));
    expect(resolveAgentPin).toHaveBeenCalledTimes(2);
  });

  it("lets the resolver's refusal through", async () => {
    const refusal = new Error("referenced agent 'acme/ledger' has no version 'nightly'");
    resolveAgentPin.mockRejectedValue(refusal);
    await expect(save(channel("nightly"))).rejects.toBe(refusal);
  });
});
