/**
 * The evaluator — OpenFGA's check, over the built-in model and a tuple
 * source, small because the model uses five rewrite forms and nothing
 * else (model/rewrite.ts). `checkRelation(object, relation, principal)`
 * answers "does this person (or this object) hold this relation on this
 * object" the way the cloud's engine answers it over stored tuples, so the
 * two editions share one meaning of authorization. The principal is
 * almost always a person; an object principal (an organization) is how a
 * unit asks the structural questions the cloud asks its engine, such as
 * whether a resource belongs to an organization. There is no context parameter: the
 * model declares no condition, so a check has no posture to state.
 *
 * The walk, in the order a `.fga` line reads:
 *   - `this`: the tuples on (object, relation). A tuple counts only if
 *     its subject's TYPE is in the line's restriction list — the check
 *     OpenFGA makes at write time, made here at read time, so a derived
 *     tuple the model no longer admits denies instead of allowing. An
 *     object subject matches a person when it is an account naming one of
 *     their aliases, and an object principal when it is that very object;
 *     a userset subject is resolved on its own object.
 *   - `computed`: the same object, another relation.
 *   - `from`: every object the tupleset relation links to, resolved for
 *     the relation. The tupleset is a direct list of object types, the
 *     one shape OpenFGA accepts after `from`, which the reader
 *     (model/openfga-json.ts) holds the model to; a stored link outside
 *     that list, or a userset link, is ignored, so drift fails closed.
 *   - `union`: the first true member wins; members are tried in the
 *     line's order, so the cheap arms the model lists first (the person's
 *     own owner tuple) are read before the hops.
 *   - `intersection`: every member must hold; the first false member ends
 *     the walk, so the direct arm the line lists first (the person's own
 *     row) is read before the hop that bounds it.
 *
 * Bounds and faults. Every (object, relation) pair is resolved once per
 * check (the memo — a diamond such as `owner` reached through `viewer`
 * and through `can_edit` reads the source once). A pair re-entered while
 * it is being resolved is a cycle in the declarations, which is a bug,
 * and a resolution deeper than MAX_RESOLUTION_DEPTH is the same class of
 * bug; both throw, because the alternative — a quiet `false` — would turn
 * a broken model into a lockout nobody can see. A kind the model does
 * not declare is a fault as the check's TARGET (the built-in model
 * declares every kind, so reaching here is a registry gap) and simply an
 * object with no relations when reached through a tuple (only a test's
 * throwaway model omits a type).
 * A relation the kind does not declare is `false` — the ruled answer for
 * a wire question the model has no line for, where OpenFGA
 * itself answers a validation error.
 *
 * The evaluator does no I/O of its own and knows no store: the source
 * owns every read, and a fault it raises propagates through untouched,
 * so the driver above can fold it into `unavailable` and never into a
 * denial.
 */
import type { Model } from "./model/index.js";
import type { Rewrite, SubjectType } from "./model/rewrite.js";
import type { ObjectRef, Principal, Subject, TupleSource } from "./tuples.js";
import { ACCOUNT_TYPE, formatObjectRef, isPerson, pairKey } from "./tuples.js";

/**
 * OpenFGA's default resolution-depth limit (its `resolveNodeLimit`), so
 * the bound here is the oracle's own and not a number chosen locally. The
 * deepest real chain in the model is under ten: a run's `can_view
 * from session` to its session, the session's `viewer from routine` to
 * its routine, the routine's `team#member` userset, then the
 * organization's four-rung ladder, which on a child organization climbs
 * once more through `admin -> parent_admin -> admin from parent_org` to
 * the parent's ladder (the model's one recursion through another object
 * of the same type; it ends at the parent, which has no `parent_org`, and
 * the (object, relation) cycle guard below would answer a self-parent
 * row as a resolution cycle, never a silent deny).
 */
export const MAX_RESOLUTION_DEPTH = 25;

/**
 * The faults an evaluation can raise. One is a consumer bug by the seam
 * contracts (a kind the model does not declare, or a rowless one asked
 * for its rows); the rest are the model's own.
 */
export type EvaluationFault =
  | "undeclared-target-kind"
  | "resolution-depth-exceeded"
  | "resolution-cycle";

/** A fault in the model or its evaluation — never a denial; the driver maps it to `unavailable`. */
export class AuthorizationEvaluationError extends Error {
  readonly reason: EvaluationFault;

  constructor(reason: EvaluationFault, message: string) {
    super(message);
    this.name = "AuthorizationEvaluationError";
    this.reason = reason;
  }
}

export interface EvaluationDeps {
  readonly model: Model;
  readonly source: TupleSource;
}

export async function checkRelation(
  deps: EvaluationDeps,
  object: ObjectRef,
  relation: string,
  principal: Principal,
): Promise<boolean> {
  if (deps.model.byType(object.type) === undefined) {
    throw new AuthorizationEvaluationError(
      "undeclared-target-kind",
      `no declaration for kind '${object.type}' (target ${formatObjectRef(object)})`,
    );
  }
  return new Walk(deps, principal).resolve(object, relation, 0);
}

/** One check's state: the memo and the in-progress set, over one source. */
class Walk {
  private readonly memo = new Map<string, Promise<boolean>>();
  private readonly inProgress = new Set<string>();

  constructor(
    private readonly deps: EvaluationDeps,
    private readonly principal: Principal,
  ) {}

  resolve(
    object: ObjectRef,
    relation: string,
    depth: number,
  ): Promise<boolean> {
    const key = pairKey(object, relation);
    if (this.inProgress.has(key)) {
      throw new AuthorizationEvaluationError(
        "resolution-cycle",
        `'${key}' re-entered while being resolved — the declarations cycle`,
      );
    }
    if (depth > MAX_RESOLUTION_DEPTH) {
      throw new AuthorizationEvaluationError(
        "resolution-depth-exceeded",
        `resolving '${key}' exceeded ${MAX_RESOLUTION_DEPTH} hops`,
      );
    }
    const held = this.memo.get(key);
    if (held !== undefined) {
      return held;
    }
    const declaration = this.deps.model.byType(object.type);
    const rewrite = declaration?.relations.get(relation);
    if (declaration === undefined || rewrite === undefined) {
      return Promise.resolve(false);
    }
    this.inProgress.add(key);
    const result = this.evaluate(rewrite, object, relation, depth).finally(() =>
      this.inProgress.delete(key),
    );
    this.memo.set(key, result);
    return result;
  }

  private async evaluate(
    rewrite: Rewrite,
    object: ObjectRef,
    relation: string,
    depth: number,
  ): Promise<boolean> {
    switch (rewrite.node) {
      case "this": {
        const tuples = await this.deps.source.tuplesOf(object, relation);
        for (const tuple of tuples) {
          if (await this.subjectHolds(tuple.subject, rewrite.subjects, depth)) {
            return true;
          }
        }
        return false;
      }
      case "computed":
        return this.resolve(object, rewrite.relation, depth + 1);
      case "from": {
        const linkTypes = this.objectTypesOf(object, rewrite.tupleset);
        const links = await this.deps.source.tuplesOf(object, rewrite.tupleset);
        for (const link of links) {
          if (
            link.subject.form === "object" &&
            linkTypes.has(link.subject.object.type) &&
            (await this.resolve(
              link.subject.object,
              rewrite.relation,
              depth + 1,
            ))
          ) {
            return true;
          }
        }
        return false;
      }
      case "union": {
        for (const member of rewrite.members) {
          if (await this.evaluate(member, object, relation, depth)) {
            return true;
          }
        }
        return false;
      }
      case "intersection": {
        for (const member of rewrite.members) {
          if (!(await this.evaluate(member, object, relation, depth))) {
            return false;
          }
        }
        return true;
      }
      default: {
        const exhaustive: never = rewrite;
        throw new Error(`unknown rewrite node: ${JSON.stringify(exhaustive)}`);
      }
    }
  }

  /** Whether one direct tuple's subject reaches the principal, within the line's type restriction. */
  private async subjectHolds(
    subject: Subject,
    restriction: ReadonlyArray<SubjectType>,
    depth: number,
  ): Promise<boolean> {
    switch (subject.form) {
      case "object":
        return (
          restriction.some(
            (allowed) =>
              allowed.form === "object" && allowed.type === subject.object.type,
          ) && this.isPrincipal(subject.object)
        );
      case "userset":
        return (
          restriction.some(
            (allowed) =>
              allowed.form === "userset" &&
              allowed.type === subject.object.type &&
              allowed.relation === subject.relation,
          ) && (await this.resolve(subject.object, subject.relation, depth + 1))
        );
      default: {
        const exhaustive: never = subject;
        throw new Error(`unknown subject form: ${JSON.stringify(exhaustive)}`);
      }
    }
  }

  /** Whether an object subject names the principal: one of a person's aliases on an account, or the object principal itself. */
  private isPrincipal(object: ObjectRef): boolean {
    if (isPerson(this.principal)) {
      return (
        object.type === ACCOUNT_TYPE && this.principal.aliases.has(object.id)
      );
    }
    return (
      object.type === this.principal.object.type &&
      object.id === this.principal.object.id
    );
  }

  /**
   * The object types a tupleset admits — `[organization]`, `[session]`. The
   * reader (model/openfga-json.ts) holds every tupleset to a lone direct
   * list of object types, as OpenFGA does; any other node admits nothing,
   * so a `from` over it follows no link.
   */
  private objectTypesOf(
    object: ObjectRef,
    tupleset: string,
  ): ReadonlySet<string> {
    const rewrite = this.deps.model
      .byType(object.type)
      ?.relations.get(tupleset);
    return rewrite?.node === "this"
      ? new Set(rewrite.subjects.map((subject) => subject.type))
      : new Set<string>();
  }
}
