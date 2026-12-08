/**
 * Pins the evaluator's semantics the store tests cannot express (the
 * model's `.fga.yaml` suites prove its answers; this file proves the
 * machinery under them): how a person matches a tuple, that a direct
 * tuple outside the line's type restriction is ignored (model drift fails
 * closed), how far a resolution may walk, that an intersection holds only
 * while every member does (the team bound) and stops at its first false
 * member, that a declaration cycle or an undeclared target is a thrown
 * fault and never a silent deny, and three matching rules: a `from` hop
 * follows only the object links its tupleset line admits (a link of
 * another type, a userset link, or a tupleset that is not a lone direct
 * list follows nothing), a userset subject counts only where the line
 * lists its exact (type, relation), and an object principal matches a
 * subject by type and id. What the model file may hold is the reader's to
 * refuse (model/__tests__/openfga-json.test.ts), so the shapes here that
 * only a throwaway model can hold prove the evaluator fails closed.
 *
 * The fixture source is the in-memory one the store-test kit uses, so the
 * two proofs share one tuple vocabulary. Where a case needs a shape the
 * real model does not have (a cycle, a chain past the depth bound, a type
 * the model omits, a line admitting two object types, a union tupleset),
 * it declares a throwaway model (throwaway-model.ts);
 * everything else runs over the built-in model so the fixtures are real
 * relations.
 */
import { describe, expect, it } from "vitest";

import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";

import {
  AuthorizationEvaluationError,
  MAX_RESOLUTION_DEPTH,
  checkRelation,
} from "../evaluator.js";
import { builtInModel, newModel } from "../model/index.js";
import type { ObjectPrincipal, Person, Tuple, TupleSource } from "../tuples.js";
import {
  newInMemoryTupleSource,
  parseObjectRef,
  parseSubject,
} from "../tuples.js";
import {
  computed,
  direct,
  from,
  objectOf,
  throwawayDeclaration,
  union,
  usersetOf,
} from "./throwaway-model.js";

/** `object#relation@subject` in the FGA tuple notation, the fixtures' own spelling. */
function tuple(text: string): Tuple {
  const [objectAndRelation, subject] = text.split("@") as [string, string];
  const [object, relation] = objectAndRelation.split("#") as [string, string];
  return {
    object: parseObjectRef(object),
    relation,
    subject: parseSubject(subject),
  };
}

function person(accountId: string, ...aliases: string[]): Person {
  return { accountId, aliases: new Set([accountId, ...aliases]) };
}

/** A source that records every (object, relation) it is asked for, in order. */
function countingSource(tuples: ReadonlyArray<Tuple>): {
  readonly source: TupleSource;
  readonly asked: string[];
} {
  const asked: string[] = [];
  const inner = newInMemoryTupleSource(tuples);
  return {
    asked,
    source: {
      tuplesOf(object, relation) {
        asked.push(`${object.type}:${object.id}#${relation}`);
        return inner.tuplesOf(object, relation);
      },
    },
  };
}

async function allowed(
  source: TupleSource,
  object: string,
  relation: string,
  who: Person,
): Promise<boolean> {
  return checkRelation(
    { model: builtInModel, source },
    parseObjectRef(object),
    relation,
    who,
  );
}

describe("a person against a direct tuple", () => {
  // carol holds a role on acme, so her account carries the organization's
  // `affiliated` tuple the model bounds every direct grant with.
  const source = newInMemoryTupleSource([
    tuple("agent:a#organization@organization:acme"),
    tuple("agent:a#owner@identity_account:auth0|carol"),
    tuple("organization:acme#affiliated@identity_account:ida_carol"),
  ]);

  it("matches on any alias, so a row stamped with the raw issuer subject is still its creator's", async () => {
    const carol = person("ida_carol", "auth0|carol");
    expect(await allowed(source, "agent:a", "can_edit", carol)).toBe(true);
    expect(
      await allowed(source, "agent:a", "can_edit", person("ida_carol")),
    ).toBe(false);
  });

  it("a tuple naming the empty stamp or the laptop's `system` placeholder reaches no person — the derivation never emits one, and `personFor` never builds one (tuples.test.ts)", async () => {
    const stamped = newInMemoryTupleSource([
      tuple("agent:b#owner@identity_account:"),
      tuple("agent:c#owner@identity_account:system"),
    ]);
    const someone = person("ida_someone", "auth0|someone");
    expect(await allowed(stamped, "agent:b", "can_edit", someone)).toBe(false);
    expect(await allowed(stamped, "agent:c", "can_edit", someone)).toBe(false);
  });
});

describe("a stranger against a row with no grant that names them", () => {
  it("reads nothing: no subject form reaches every account, so a stranger holds no relation on a row they were not granted", async () => {
    const source = newInMemoryTupleSource([
      tuple("agent:open#organization@organization:acme"),
      tuple("agent:open#owner@identity_account:ida_carol"),
      tuple("agent:open#viewer@organization:acme#viewer"),
    ]);
    const stranger = person("ida_mallory");
    expect(await allowed(source, "agent:open", "can_view", stranger)).toBe(
      false,
    );
  });
});

describe("type restrictions on a direct line", () => {
  it("honours a userset subject only where the line lists it — `organization.owner` is `[identity_account]`, so another organization's member userset on it grants nothing", async () => {
    // A tuple the cloud could never have written (the write would be
    // rejected by the type restriction); the evaluator refuses it the
    // same way, so a derivation that drifts from the model denies
    // instead of allowing.
    const source = newInMemoryTupleSource([
      tuple("organization:acme#member@identity_account:ida_dave"),
      tuple("organization:other#owner@organization:acme#member"),
    ]);
    expect(
      await allowed(
        source,
        "organization:other",
        "can_delete",
        person("ida_dave"),
      ),
    ).toBe(false);
  });

  it("honours a userset subject only on its exact (type, relation) — `agent.viewer` lists `organization#viewer` and `team#member`, so `organization:acme#member` matches neither", async () => {
    // ida_m is acme's member, and so also its viewer. The one row names
    // `organization#member`: its type is in the list (`organization#viewer`)
    // and so is its relation (`team#member`), but never together.
    const source = newInMemoryTupleSource([
      tuple("organization:acme#member@identity_account:ida_m"),
      tuple("organization:acme#affiliated@identity_account:ida_m"),
      tuple("agent:a#organization@organization:acme"),
      tuple("agent:a#viewer@organization:acme#member"),
      tuple("agent:b#organization@organization:acme"),
      tuple("agent:b#viewer@organization:acme#viewer"),
    ]);
    expect(await allowed(source, "agent:a", "can_view", person("ida_m"))).toBe(
      false,
    );
    expect(await allowed(source, "agent:b", "can_view", person("ida_m"))).toBe(
      true,
    );
  });

  it("matches an object principal by type and id — a team and an organization that share an id are different subjects", async () => {
    // `agent.organization` admits only organizations in the real model, so
    // a line admitting both types is a throwaway one.
    const model = newModel([
      throwawayDeclaration({
        kind: ApiResourceKind.agent,
        schema: AgentSchema,
        relations: [
          ["organization", direct(objectOf("organization"), objectOf("team"))],
        ],
      }),
    ]);
    const source = newInMemoryTupleSource([
      tuple("agent:a#organization@team:acme"),
      tuple("agent:b#organization@organization:acme"),
    ]);
    const acme: ObjectPrincipal = { object: parseObjectRef("organization:acme") };
    const holds = (object: string): Promise<boolean> =>
      checkRelation({ model, source }, parseObjectRef(object), "organization", acme);
    expect(await holds("agent:a")).toBe(false);
    expect(await holds("agent:b")).toBe(true);
  });

  it("resolves an allowed userset through the parent's own relation, ladder included", async () => {
    const source = newInMemoryTupleSource([
      tuple("organization:acme#owner@identity_account:ida_root"),
      tuple("agent:team#organization@organization:acme"),
      tuple("agent:team#viewer@organization:acme#viewer"),
    ]);
    // owner ⊂ admin ⊂ member ⊂ viewer: the owner satisfies organization#viewer.
    expect(
      await allowed(source, "agent:team", "can_view", person("ida_root")),
    ).toBe(true);
  });
});

describe("the links a `from` hop follows", () => {
  // organization:o and team:t each name ida_v their viewer. `link` admits
  // organizations only; `either_link` is a union of two direct lists, a
  // tupleset OpenFGA refuses to compile and the reader refuses to load,
  // so only a throwaway model can hold it.
  const model = newModel([
    throwawayDeclaration({
      kind: ApiResourceKind.organization,
      relations: [["viewer", direct(objectOf("identity_account"))]],
    }),
    throwawayDeclaration({
      kind: ApiResourceKind.team,
      relations: [["viewer", direct(objectOf("identity_account"))]],
    }),
    throwawayDeclaration({
      kind: ApiResourceKind.agent,
      schema: AgentSchema,
      relations: [
        ["link", direct(objectOf("organization"))],
        [
          "either_link",
          union(direct(objectOf("organization")), direct(objectOf("team"))),
        ],
        ["via_link", from("viewer", "link")],
        ["via_either", from("viewer", "either_link")],
      ],
    }),
  ]);
  const source = newInMemoryTupleSource([
    tuple("organization:o#viewer@identity_account:ida_v"),
    tuple("team:t#viewer@identity_account:ida_v"),
    tuple("agent:p#link@organization:o"),
    tuple("agent:a#link@team:t"),
    tuple("agent:b#link@organization:o#viewer"),
    tuple("agent:d#either_link@team:t"),
    tuple("agent:e#either_link@organization:o"),
  ]);
  const viaFor = (object: string, relation: string): Promise<boolean> =>
    checkRelation(
      { model, source },
      parseObjectRef(object),
      relation,
      person("ida_v"),
    );

  it("follows a link whose object type the tupleset line admits", async () => {
    expect(await viaFor("agent:p", "via_link")).toBe(true);
  });

  it("ignores a stored link of a type the tupleset line does not admit — model drift fails closed", async () => {
    expect(await viaFor("agent:a", "via_link")).toBe(false);
  });

  it("ignores a userset link, though its object is of an admitted type", async () => {
    expect(await viaFor("agent:b", "via_link")).toBe(false);
  });

  it("follows nothing through a tupleset that is not a lone direct list, whatever its arms admit", async () => {
    expect(await viaFor("agent:d", "via_either")).toBe(false);
    expect(await viaFor("agent:e", "via_either")).toBe(false);
  });
});

describe("relations and kinds the model does not declare", () => {
  const source = newInMemoryTupleSource([
    tuple("agent:a#organization@organization:acme"),
    tuple("agent:a#owner@identity_account:ida_carol"),
  ]);

  it("an undeclared relation on a declared kind is false — the ruled answer: deny, never INTERNAL", async () => {
    expect(
      await allowed(source, "agent:a", "can_read_secrets", person("ida_carol")),
    ).toBe(false);
  });

  it("an undeclared kind as the TARGET is a thrown fault — the model declares every kind, so reaching here is a registry gap", async () => {
    await expect(
      allowed(source, "api_resource_version:v1", "can_view", person("ida_carol")),
    ).rejects.toMatchObject({ reason: "undeclared-target-kind" });
  });

  it("a declared kind reached through a hop with no tuple on it yields nothing — `agent.child_org_viewer` walks `organization#child_org_viewer`, and acme has no child", async () => {
    const shared = newInMemoryTupleSource([
      tuple("agent:p#organization@organization:acme"),
      tuple("agent:p#child_org_viewer@organization:acme#child_org_viewer"),
    ]);
    expect(
      await allowed(shared, "agent:p", "can_view", person("ida_zed")),
    ).toBe(false);
  });

  it("a type the model omits, reached through a hop, is an object with no relations — nothing, never a fault", async () => {
    const model = newModel([
      throwawayDeclaration({
        kind: ApiResourceKind.agent,
        schema: AgentSchema,
        relations: [
          ["viewer", direct(usersetOf("api_resource_version", "member"))],
          ["can_view", computed("viewer")],
        ],
      }),
    ]);
    const hop = newInMemoryTupleSource([
      tuple("agent:p#viewer@api_resource_version:v1#member"),
    ]);
    expect(
      await checkRelation(
        { model, source: hop },
        parseObjectRef("agent:p"),
        "can_view",
        person("ida_zed"),
      ),
    ).toBe(false);
  });
});

describe("the walk itself", () => {
  it("asks the source once per (object, relation) — the memo — and stops at the first true member of a union", async () => {
    const asked: string[] = [];
    const inner = newInMemoryTupleSource([
      tuple("organization:acme#owner@identity_account:ida_root"),
      tuple("agent:a#organization@organization:acme"),
      tuple("agent:a#owner@identity_account:ida_carol"),
    ]);
    const counting: TupleSource = {
      tuplesOf(object, relation) {
        asked.push(`${object.type}:${object.id}#${relation}`);
        return inner.tuplesOf(object, relation);
      },
    };
    // can_view → viewer → this | owner | editor | child_org_viewer; owner → this | admin from organization;
    // organization.admin → this | owner; organization.owner → this (root: true).
    expect(
      await allowed(counting, "agent:a", "can_view", person("ida_root")),
    ).toBe(true);
    const distinct = new Set(asked);
    expect(asked.length, `each pair asked once: ${asked.join(", ")}`).toBe(
      distinct.size,
    );
    // The child_org_viewer arm sits AFTER owner in the union and is never reached.
    expect(asked).not.toContain("agent:a#child_org_viewer");
  });

  it("resolves a pair reached twice in one walk once — the memo — over the model's own diamond", async () => {
    // ida_gone was granted the agent directly and has since left acme (no
    // `affiliated` row), so every arm of `viewer` is walked and fails.
    // `organization.affiliated` and `organization.admin` both reach
    // `parent_admin`: first under the direct arm's `affiliated from
    // organization`, then under `owner`'s `admin from organization`. The
    // memo answers the second, so acme's `parent_org` is read once.
    const { source, asked } = countingSource([
      tuple("agent:a#organization@organization:acme"),
      tuple("agent:a#viewer@identity_account:ida_gone"),
    ]);
    expect(
      await allowed(source, "agent:a", "can_view", person("ida_gone")),
    ).toBe(false);
    expect(
      asked.filter((pair) => pair === "organization:acme#parent_org"),
      asked.join(", "),
    ).toHaveLength(1);
  });

  it("bounds the resolution at OpenFGA's own limit and reports the overrun as a fault", async () => {
    // A chain of `next from link` deeper than the bound, on a throwaway model.
    const deep = throwawayDeclaration({
      kind: ApiResourceKind.agent,
      schema: AgentSchema,
      relations: [
        ["link", direct(objectOf("agent"))],
        [
          "next",
          union(direct(objectOf("identity_account")), from("next", "link")),
        ],
      ],
    });
    const chain: Tuple[] = [];
    for (let i = 0; i < MAX_RESOLUTION_DEPTH + 2; i += 1) {
      chain.push(tuple(`agent:n${i}#link@agent:n${i + 1}`));
    }
    await expect(
      checkRelation(
        { model: newModel([deep]), source: newInMemoryTupleSource(chain) },
        parseObjectRef("agent:n0"),
        "next",
        person("ida_nobody"),
      ),
    ).rejects.toMatchObject({ reason: "resolution-depth-exceeded" });
  });

  it("bounds a chain of usersets at the same limit — each userset hop is one level deeper", async () => {
    const deep = throwawayDeclaration({
      kind: ApiResourceKind.agent,
      schema: AgentSchema,
      relations: [
        [
          "member",
          direct(objectOf("identity_account"), usersetOf("agent", "member")),
        ],
      ],
    });
    const chain: Tuple[] = [];
    for (let i = 0; i < MAX_RESOLUTION_DEPTH + 2; i += 1) {
      chain.push(tuple(`agent:n${i}#member@agent:n${i + 1}#member`));
    }
    await expect(
      checkRelation(
        { model: newModel([deep]), source: newInMemoryTupleSource(chain) },
        parseObjectRef("agent:n0"),
        "member",
        person("ida_nobody"),
      ),
    ).rejects.toMatchObject({ reason: "resolution-depth-exceeded" });
  });

  it("an intersection holds only while every member does — a team member reaches a team grant only while still an organization viewer", async () => {
    // The model's Enterprise team type: `member` is a person granted the
    // role AND still one of the organization's viewers.
    const source = newInMemoryTupleSource([
      tuple("organization:acme#viewer@identity_account:ida_vic"),
      tuple("organization:acme#affiliated@identity_account:ida_vic"),
      tuple("team:sre#organization@organization:acme"),
      tuple("team:sre#member@identity_account:ida_vic"),
      tuple("team:sre#member@identity_account:ida_left"),
      tuple("agent:a#organization@organization:acme"),
      tuple("agent:a#viewer@team:sre#member"),
    ]);
    const check = (who: Person): Promise<boolean> =>
      checkRelation(
        { model: builtInModel, source },
        parseObjectRef("agent:a"),
        "can_view",
        who,
      );
    expect(await check(person("ida_vic"))).toBe(true);
    // A team row with no organization role left: the bound ends the grant.
    expect(await check(person("ida_left"))).toBe(false);
    expect(await check(person("ida_nobody"))).toBe(false);
  });

  it("an intersection stops at its first false member — the direct arm is read before the hop that bounds it", async () => {
    const asked: string[] = [];
    const inner = newInMemoryTupleSource([
      tuple("team:sre#organization@organization:acme"),
    ]);
    const counting: TupleSource = {
      tuplesOf(object, relation) {
        asked.push(`${object.type}:${object.id}#${relation}`);
        return inner.tuplesOf(object, relation);
      },
    };
    expect(
      await checkRelation(
        { model: builtInModel, source: counting },
        parseObjectRef("team:sre"),
        "member",
        person("ida_nobody"),
      ),
    ).toBe(false);
    expect(asked).toEqual(["team:sre#member"]);
  });

  it("a declaration that re-enters itself on one object is a cycle fault, never a silent false", async () => {
    const cyclic = throwawayDeclaration({
      kind: ApiResourceKind.agent,
      schema: AgentSchema,
      relations: [
        ["a", computed("b")],
        ["b", computed("a")],
      ],
    });
    await expect(
      checkRelation(
        { model: newModel([cyclic]), source: newInMemoryTupleSource([]) },
        parseObjectRef("agent:x"),
        "a",
        person("ida_nobody"),
      ),
    ).rejects.toMatchObject({ reason: "resolution-cycle" });
  });

  it("an organization named as its own parent is a cycle fault on the real model — `admin -> parent_admin -> admin from parent_org` re-enters acme's `admin`", async () => {
    const source = newInMemoryTupleSource([
      tuple("organization:acme#parent_org@organization:acme"),
    ]);
    const check = allowed(source, "organization:acme", "admin", person("ida_x"));
    await expect(check).rejects.toBeInstanceOf(AuthorizationEvaluationError);
    await expect(check).rejects.toMatchObject({ reason: "resolution-cycle" });
  });
});
