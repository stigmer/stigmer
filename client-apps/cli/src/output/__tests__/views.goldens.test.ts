// Goldens of `get`'s designed views (CLI-09): what a person sees for an
// agent, a skill, a session with its runs, a failed run, an organization, a
// paused routine, a limited Environment, a plugin pushed from a folder
// and one of one server (each with the caller's My vault, and the first with
// a vault that could not be read), and an agent's evals with their agent
// and versions (and, apart, with neither read), each at 80 columns (a terminal)
// and piped (no width: nothing wrapped or cut). Frozen as files in
// `__goldens__` beside the other output goldens, so a change to a view is a
// diff a reviewer reads; `npx vitest run -u` rewrites them. The inputs are
// fixed protos stamped from one frozen instant (views/__fixtures__), drawn
// with colour off; colour is the unit tests' subject.

import type { DescMessage, Message } from "@bufbuild/protobuf";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { EnvironmentSchema } from "@stigmer/apis/ai/stigmer/agentic/environment/v1/api_pb";
import { EvalSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import { EvalVersionEntrySchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/io_pb";
import { RoutineSchema } from "@stigmer/apis/ai/stigmer/agentic/routine/v1/api_pb";
import { RunSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import { SessionSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/api_pb";
import { SkillSchema } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/api_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { OrganizationSchema } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/api_pb";
import { PluginSchema } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/api_pb";
import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { expectGolden } from "../../__test-utils__/golden.js";
import { asObject } from "../../resources/render.js";
import * as fixtures from "../../resources/views/__fixtures__/resources.js";
import { VIEWS } from "../../resources/views/index.js";
import { renderView, type ViewContext } from "../../resources/views/view.js";
import { protoToJsonValue } from "../proto.js";
import { styler } from "../style.js";

/** The kind's view of `message`, as acme's, at `width` columns (undefined: piped). */
function draw(
  kind: ApiResourceKind,
  schema: DescMessage,
  message: Message,
  width: number | undefined,
  related: Pick<ViewContext, "myVault" | "evalAgent" | "evalVersions"> = RELATED[kind] ?? {},
): string {
  const runs = fixtures.sessionRuns.map((run) => asObject(protoToJsonValue(RunSchema, run)));
  return renderView(VIEWS.get(kind)!, asObject(protoToJsonValue(schema, message)), {
    hideOrg: false,
    orgLabel: "acme",
    width,
    style: styler(false),
    now: fixtures.FROZEN,
    runs: kind === ApiResourceKind.session ? runs : undefined,
    ...related,
  });
}

// What each view's loader reads beside the resource, as the fixtures hold it.
const RELATED: Partial<Record<ApiResourceKind, Pick<ViewContext, "myVault" | "evalAgent" | "evalVersions">>> = {
  [ApiResourceKind.plugin]: { myVault: fixtures.pluginVault },
  [ApiResourceKind.eval]: {
    evalAgent: asObject(protoToJsonValue(AgentSchema, fixtures.agent)),
    evalVersions: {
      entries: fixtures.agentEvalVersions.map((entry) => asObject(protoToJsonValue(EvalVersionEntrySchema, entry))),
      more: true,
    },
  },
};

const CASES: ReadonlyArray<[name: string, kind: ApiResourceKind, schema: DescMessage, message: Message]> = [
  ["agent", ApiResourceKind.agent, AgentSchema, fixtures.agent],
  ["skill", ApiResourceKind.skill, SkillSchema, fixtures.skill],
  ["session", ApiResourceKind.session, SessionSchema, fixtures.session],
  ["run", ApiResourceKind.run, RunSchema, fixtures.failedRun],
  ["organization", ApiResourceKind.organization, OrganizationSchema, fixtures.organization],
  ["routine", ApiResourceKind.routine, RoutineSchema, fixtures.routine],
  ["environment", ApiResourceKind.environment, EnvironmentSchema, fixtures.environment],
  ["plugin", ApiResourceKind.plugin, PluginSchema, fixtures.plugin],
  ["plugin-one-server", ApiResourceKind.plugin, PluginSchema, fixtures.oneServerPlugin],
  ["eval", ApiResourceKind.eval, EvalSchema, fixtures.agentEvals],
];

describe("CLI-09 get shows a view designed for each kind a person reads", () => {
  it.each(CASES)("draws the %s view at 80 columns and piped", async (name, kind, schema, message) => {
    await expectGolden(draw(kind, schema, message, 80), `get-${name}-80`);
    await expectGolden(draw(kind, schema, message, undefined), `get-${name}-piped`);
  });

  it("draws a server recorded with no transport by its name alone, never an address it does not have", () => {
    const bare = create(PluginSchema, {
      metadata: { id: "plg_bare", org: "acme", slug: "bare", name: "bare" },
      status: { mcpServers: [{ name: "legacy" }] },
    });
    const drawn = draw(ApiResourceKind.plugin, PluginSchema, bare, undefined);
    expect(drawn).toMatch(/^\s*- legacy\s*$/m);
  });

  it("draws a plugin whose My vault could not be read without its saved states", async () => {
    await expectGolden(draw(ApiResourceKind.plugin, PluginSchema, fixtures.plugin, 80, {}), "get-plugin-unread-80");
  });

  it("draws an agent's evals whose agent and versions could not be read by the agent id they carry, with no versions", async () => {
    await expectGolden(draw(ApiResourceKind.eval, EvalSchema, fixtures.agentEvals, 80, {}), "get-eval-unread-80");
  });
});
