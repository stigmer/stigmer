/**
 * Pins GuardUnlisted (../guard-unlisted.ts), the one delete-chain step for
 * a plugin an agent lists in spec.plugins, a skill an agent names in
 * spec.skill_refs and an agent another agent lists in spec.subagents, over
 * a real store:
 *   - an agent of the target's own organization that lists it refuses the
 *     delete FAILED_PRECONDITION, naming every lister in sorted order and
 *     the field to remove it from, and carries them as data (STILL_LISTED,
 *     listed_by "<org>/<slug>,...");
 *   - a lister is found by the id its reference holds, whatever
 *     organization the reference names;
 *   - an agent of another organization (a child organization's agent that
 *     lists its parent's shared agent among them) never blocks, nor does a
 *     reference of another kind that holds the same id, nor an agent of
 *     the same slug in another organization, nor the target itself;
 *   - the plugin's refusal keeps the sentence the plugin guard always said;
 *   - a skill's refusal names the agents that name it, whichever version
 *     each reference holds, and a child organization's agent naming the
 *     parent's shared skill never blocks;
 *   - a chain that reached the step without the loaded target, and a store
 *     that cannot list agents, are INTERNAL.
 */
import { create } from "@bufbuild/protobuf";
import type { MessageInitShape } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { PluginSchema } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/api_pb";
import { SkillSchema } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/api_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { ApiResourceIdSchema } from "@stigmer/apis/ai/stigmer/commons/apiresource/io_pb";
import { ErrorInfoSchema } from "@stigmer/apis/google/rpc/error_details_pb";
import type { ApiResourceReferenceSchema } from "@stigmer/apis/ai/stigmer/commons/apiresource/io_pb";

import type { Store } from "../../../store/interface.js";
import type { SqliteStore } from "../../../store/sqlite/store.js";
import { tempStore } from "../../../store/sqlite/__tests__/support.js";
import { testCallerIdentity } from "../../__tests__/support.js";
import { RequestContext } from "../../request-context.js";
import {
  UNLISTED_AGENT,
  UNLISTED_PLUGIN,
  UNLISTED_SKILL,
  newGuardUnlistedStep,
  stillListedMessage,
} from "../guard-unlisted.js";
import { EXISTING_RESOURCE_KEY } from "../load-existing.js";

const PARENT_ORG = "org_parent";
const CHILD_ORG = "org_child";

type ReferenceInit = MessageInitShape<typeof ApiResourceReferenceSchema>;

let store: SqliteStore;
let cleanup: () => Promise<void>;

beforeEach(() => {
  const temp = tempStore();
  store = temp.store;
  cleanup = temp.cleanup;
});

afterEach(async () => {
  await cleanup();
});

async function seedAgent(
  id: string,
  org: string,
  slug: string,
  lists: { subagents?: ReferenceInit[]; plugins?: ReferenceInit[]; skillRefs?: ReferenceInit[] } = {},
): Promise<void> {
  await store.saveResource(
    ApiResourceKind.agent,
    id,
    AgentSchema,
    create(AgentSchema, {
      apiVersion: "agentic.stigmer.ai/v1",
      kind: "Agent",
      metadata: { id, name: slug, slug, org },
      spec: { instructions: `The ${slug} agent's instructions.`, ...lists },
    }),
  );
}

/** A subagent reference as a stored row holds it: by id. */
function agentRef(id: string, org = PARENT_ORG): ReferenceInit {
  return { kind: ApiResourceKind.agent, org, id };
}

/** Runs the guard for an agent delete with `target` loaded (none to skip the load). */
async function deleteAgent(
  target: { id: string; org: string; slug: string } | undefined,
  over: Store = store,
): Promise<unknown> {
  const ctx = new RequestContext(
    ApiResourceIdSchema,
    create(ApiResourceIdSchema, { value: target?.id ?? "" }),
    testCallerIdentity(),
    ApiResourceKind.agent,
  );
  if (target !== undefined) {
    ctx.set(
      EXISTING_RESOURCE_KEY,
      create(AgentSchema, { metadata: { id: target.id, slug: target.slug, org: target.org } }),
    );
  }
  try {
    await newGuardUnlistedStep<typeof ApiResourceIdSchema>(over, UNLISTED_AGENT).execute(ctx);
    return undefined;
  } catch (error) {
    return error;
  }
}

const HELPER = { id: "agt_helper", org: PARENT_ORG, slug: "helper" };

describe("GuardUnlisted for an agent", () => {
  it("refuses while agents of its organization list it, naming each in sorted order", async () => {
    await seedAgent(HELPER.id, HELPER.org, HELPER.slug);
    await seedAgent("agt_zeta", PARENT_ORG, "zeta", { subagents: [agentRef(HELPER.id)] });
    await seedAgent("agt_alpha", PARENT_ORG, "alpha", { subagents: [agentRef(HELPER.id, "")] });

    const error = await deleteAgent(HELPER);
    expect(error).toBeInstanceOf(ConnectError);
    expect((error as ConnectError).code).toBe(Code.FailedPrecondition);
    expect((error as ConnectError).rawMessage).toBe(
      "agent 'helper' is still used by agent 'alpha', agent 'zeta'; remove it from their subagents first",
    );
    expect(stillListedMessage(UNLISTED_AGENT, "helper", ["zeta", "alpha"])).toBe(
      (error as ConnectError).rawMessage,
    );
    const [info] = (error as ConnectError).findDetails(ErrorInfoSchema);
    expect(info?.reason).toBe("STILL_LISTED");
    expect(info?.domain).toBe("stigmer.ai");
    expect(info?.metadata).toEqual({ listed_by: `${PARENT_ORG}/alpha,${PARENT_ORG}/zeta` });
  });

  it("is not blocked by a child organization's agent that lists the parent's shared agent", async () => {
    await seedAgent(HELPER.id, HELPER.org, HELPER.slug);
    await seedAgent("agt_child_lister", CHILD_ORG, "lister", {
      subagents: [agentRef(HELPER.id, PARENT_ORG)],
    });
    expect(await deleteAgent(HELPER)).toBeUndefined();
  });

  it("is not blocked by an agent of another organization listing its own agent of the same slug", async () => {
    await seedAgent(HELPER.id, HELPER.org, HELPER.slug);
    await seedAgent("agt_child_helper", CHILD_ORG, "helper");
    await seedAgent("agt_child_lister", CHILD_ORG, "lister", { subagents: [agentRef("agt_child_helper", CHILD_ORG)] });
    expect(await deleteAgent(HELPER)).toBeUndefined();
  });

  it("is not blocked by a reference of another kind holding the same id", async () => {
    await seedAgent(HELPER.id, HELPER.org, HELPER.slug);
    await seedAgent("agt_lister", PARENT_ORG, "lister", {
      plugins: [{ kind: ApiResourceKind.plugin, org: PARENT_ORG, id: HELPER.id }],
      skillRefs: [{ kind: ApiResourceKind.skill, org: PARENT_ORG, id: HELPER.id }],
    });
    expect(await deleteAgent(HELPER)).toBeUndefined();
  });

  it("a chain that reached it without the loaded target is INTERNAL", async () => {
    const error = await deleteAgent(undefined);
    expect((error as ConnectError).code).toBe(Code.Internal);
  });

  it("a store that cannot list agents is INTERNAL, never a pass", async () => {
    const failing = {
      listResources: () => Promise.reject(new Error("disk gone")),
    } as unknown as Store;
    const error = await deleteAgent(HELPER, failing);
    expect((error as ConnectError).code).toBe(Code.Internal);
  });
});

describe("GuardUnlisted for a plugin", () => {
  it("keeps the plugin's sentence, with its listers as data", async () => {
    await store.saveResource(
      ApiResourceKind.plugin,
      "plg_tools",
      PluginSchema,
      create(PluginSchema, { metadata: { id: "plg_tools", slug: "tools", name: "tools", org: PARENT_ORG } }),
    );
    await seedAgent("agt_user", PARENT_ORG, "user", {
      plugins: [{ kind: ApiResourceKind.plugin, org: PARENT_ORG, id: "plg_tools" }],
    });
    // An agent listing an agent under the plugin's id is not a plugin listing.
    await seedAgent("agt_other", PARENT_ORG, "other", { subagents: [agentRef("plg_tools")] });
    const ctx = new RequestContext(
      ApiResourceIdSchema,
      create(ApiResourceIdSchema, { value: "plg_tools" }),
      testCallerIdentity(),
      ApiResourceKind.plugin,
    );
    ctx.set(
      EXISTING_RESOURCE_KEY,
      create(PluginSchema, { metadata: { id: "plg_tools", slug: "tools", org: PARENT_ORG } }),
    );
    const error = await Promise.resolve()
      .then(() => newGuardUnlistedStep<typeof ApiResourceIdSchema>(store, UNLISTED_PLUGIN).execute(ctx))
      .then(
        () => undefined,
        (e: unknown) => e,
      );
    expect((error as ConnectError).code).toBe(Code.FailedPrecondition);
    expect((error as ConnectError).rawMessage).toBe(
      "plugin 'tools' is still used by agent 'user'; remove it from their plugins first",
    );
    expect((error as ConnectError).findDetails(ErrorInfoSchema)[0]?.metadata).toEqual({ listed_by: `${PARENT_ORG}/user` });
  });
});

describe("GuardUnlisted for a skill", () => {
  /** Runs the guard for the skill `chart-of-accounts` of the parent organization. */
  async function deleteSkill(): Promise<unknown> {
    const ctx = new RequestContext(
      ApiResourceIdSchema,
      create(ApiResourceIdSchema, { value: "skl_coa" }),
      testCallerIdentity(),
      ApiResourceKind.skill,
    );
    ctx.set(
      EXISTING_RESOURCE_KEY,
      create(SkillSchema, { metadata: { id: "skl_coa", slug: "chart-of-accounts", org: PARENT_ORG } }),
    );
    try {
      await newGuardUnlistedStep<typeof ApiResourceIdSchema>(store, UNLISTED_SKILL).execute(ctx);
      return undefined;
    } catch (error) {
      return error;
    }
  }

  it("refuses while agents of its organization name it, whichever version each holds", async () => {
    await seedAgent("agt_close", PARENT_ORG, "month-end-close", {
      skillRefs: [{ kind: ApiResourceKind.skill, org: PARENT_ORG, id: "skl_coa", version: "a".repeat(64) }],
    });
    await seedAgent("agt_variance", PARENT_ORG, "variance-reporter", {
      skillRefs: [{ kind: ApiResourceKind.skill, org: PARENT_ORG, id: "skl_coa", version: "stable" }],
    });
    // A plugin listed under the skill's id is not the skill.
    await seedAgent("agt_other", PARENT_ORG, "other", {
      plugins: [{ kind: ApiResourceKind.plugin, org: PARENT_ORG, id: "skl_coa" }],
    });

    const error = await deleteSkill();
    expect((error as ConnectError).code).toBe(Code.FailedPrecondition);
    expect((error as ConnectError).rawMessage).toBe(
      "skill 'chart-of-accounts' is still used by agent 'month-end-close', agent 'variance-reporter'; remove it from their skills first",
    );
    const [info] = (error as ConnectError).findDetails(ErrorInfoSchema);
    expect(info?.reason).toBe("STILL_LISTED");
    expect(info?.metadata).toEqual({
      listed_by: `${PARENT_ORG}/month-end-close,${PARENT_ORG}/variance-reporter`,
    });
  });

  it("is not blocked by a child organization's agent naming the parent's shared skill", async () => {
    await seedAgent("agt_child", CHILD_ORG, "child-close", {
      skillRefs: [{ kind: ApiResourceKind.skill, org: PARENT_ORG, id: "skl_coa" }],
    });
    expect(await deleteSkill()).toBeUndefined();
  });
});
