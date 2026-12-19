/**
 * Pins what building a model refuses (model/index.ts), the boot's guard:
 * the header's rule that a model this server cannot evaluate, or a type
 * and a binding that disagree, fails the load rather than answering.
 *
 *   - `newModel` refuses a kind declared twice;
 *   - `bindModel` joins a type with its binding into one declaration, and
 *     refuses a type that names no `ApiResourceKind`, a type with no
 *     binding, a derived rule for a relation the type does not define, and
 *     a binding with no type.
 *
 * The built-in model only ever meets types and bindings that agree, so no
 * other test reaches these refusals. registry.test.ts pins the built-in
 * model against its sources; this file pins the construction itself, over
 * types and bindings written in the test.
 */
import { describe, expect, it } from "vitest";

import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";

import {
  direct,
  objectOf,
  throwawayDeclaration,
} from "../../__tests__/throwaway-model.js";
import type { KindBinding } from "../bindings.js";
import { bindModel, newModel } from "../index.js";
import type { ModelType } from "../openfga-json.js";
import type { DerivedRelation } from "../rewrite.js";

const AGENT_SOURCE = "fga/model/agentic/agent.fga";

/** The agent type as the reader would hand it over: one relation, `viewer`. */
function agentType(type = "agent"): ModelType {
  return {
    type,
    source: AGENT_SOURCE,
    relations: new Map([["viewer", direct(objectOf("identity_account"))]]),
  };
}

function bindings(
  ...entries: ReadonlyArray<readonly [ApiResourceKind, KindBinding]>
): ReadonlyMap<ApiResourceKind, KindBinding> {
  return new Map(entries);
}

const noTuples: DerivedRelation = async () => [];

describe("newModel", () => {
  it("refuses a kind declared twice", () => {
    const declaration = throwawayDeclaration({
      kind: ApiResourceKind.agent,
      relations: [["viewer", direct(objectOf("identity_account"))]],
    });
    expect(() => newModel([declaration, declaration])).toThrow(
      "agent is declared twice in the model",
    );
  });
});

describe("bindModel", () => {
  it("joins a type with its binding: the kind, the binding's schema and rules, the type's relations", () => {
    const type = agentType();
    const [declaration, ...rest] = bindModel(
      [type],
      bindings([
        ApiResourceKind.agent,
        { schema: AgentSchema, derived: { viewer: noTuples } },
      ]),
    );
    expect(rest).toEqual([]);
    expect(declaration?.kind).toBe(ApiResourceKind.agent);
    expect(declaration?.type).toBe("agent");
    expect(declaration?.source).toBe(AGENT_SOURCE);
    expect(declaration?.schema).toBe(AgentSchema);
    expect(declaration?.relations).toBe(type.relations);
    expect([...(declaration?.derived ?? new Map()).entries()]).toEqual([
      ["viewer", noTuples],
    ]);
  });

  it("refuses a type that names no ApiResourceKind", () => {
    expect(() =>
      bindModel(
        [agentType("no_such_type")],
        bindings([ApiResourceKind.agent, { schema: AgentSchema }]),
      ),
    ).toThrow(`${AGENT_SOURCE}: type 'no_such_type' names no ApiResourceKind`);
  });

  it("refuses a type with no binding", () => {
    expect(() => bindModel([agentType()], bindings())).toThrow(
      `${AGENT_SOURCE}: type 'agent' has no binding (model/bindings.ts)`,
    );
  });

  it("refuses a derived rule for a relation the type does not define", () => {
    expect(() =>
      bindModel(
        [agentType()],
        bindings([
          ApiResourceKind.agent,
          { schema: AgentSchema, derived: { owner: noTuples } },
        ]),
      ),
    ).toThrow(
      `model/bindings.ts: a derived rule for 'agent#owner', which ${AGENT_SOURCE} does not define`,
    );
  });

  it("refuses a binding with no type", () => {
    expect(() =>
      bindModel([], bindings([ApiResourceKind.agent, { schema: AgentSchema }])),
    ).toThrow(
      "model/bindings.ts: a binding for 'agent', which the model does not define",
    );
  });
});
