/**
 * The derived tuple view — the ONE place the built-in authorizer knows
 * what open source's tuples would have been. The cloud stores tuples its
 * driver writes from every row's lifecycle (stigmer-cloud
 * iam/tuple-lifecycle.ts); open source stores none and computes the same
 * tuples from the row when a check asks ("derived state over stored
 * state"). `deriveTuples` is that computation, pure over `RowFacts`, in
 * the driver's own shapes:
 *
 *   - parent links:   <row>#<relation>@<parentKind>:<parentId>   (the scope link, then the additional parents)
 *   - owner DIRECT:   <row>#owner@identity_account:<creator stamp>
 *   - owner SELF:     <row>#owner@identity_account:<row id>
 *   - creator:        <row>#creator@identity_account:<creator stamp>   (kinds flagged requires_creator_tuple)
 *   - org-viewer:     <row>#viewer@organization:<org>#viewer          (visibility_org)
 *   - child-org-viewer: <row>#child_org_viewer@organization:<org>#child_org_viewer (visibility_child_orgs)
 *
 * An organization's own parent and child edges are not row facts: the
 * model binds them as derived relations (model/child-organizations.ts),
 * read from the child's `spec.parent_org` and from the organization list
 * index through the loader.
 *
 * Two facts are this edition's own and are stated here, nowhere else:
 *   - The ORGANIZATION's owner is a ROW, not a derivation. The role
 *     lifecycle (domain/grant/role-lifecycle.ts) writes the creator's
 *     `owner` row for exactly that kind, and the grant path writes every
 *     other role; deriving an owner tuple from the creator stamp as well
 *     would keep a revoked founder owner forever. ROW_RECORDED_OWNER_KINDS
 *     is the read side of the lifecycle's "only organization" guard.
 *   - A stamp that names no person becomes no tuple: `""` and the
 *     unconfigured laptop's `"system"` (`isPersonStamp`, the membership
 *     rules' one predicate). The person comparison itself is the
 *     evaluator's, over the aliases `Person` carries.
 *
 * The SOURCE joins two records per (object, relation): the Grant rows
 * a check can meet on the object, and the tuples derived from the
 * object's row (loaded once per object through the loader, which a
 * declaration's `derived` rule also reads related rows through). The rows
 * are read ONCE per source through `findByPrincipal`, keyed by the
 * principals a check can reach the person through:
 *
 *   - the person's account — every role and every grant made to them;
 *   - every team the person holds `member` on — a grant made to
 *     `team:<id>#member` names the team, never the person, so it is read
 *     by the team's id. The set is complete without recursion: a team's
 *     membership is a direct grant only and a team never contains a team,
 *     so every team that can admit the person appears among the person's
 *     own rows. The rows grant nothing by being read: the evaluator still
 *     asks whether the person is the team's member, which the model bounds
 *     by the organization (`member: [identity_account] and viewer from
 *     organization`), so a person who left the organization reads the
 *     team's rows and is admitted by none of them.
 *
 * A check about an object rather than a person (an organization asked
 * whether a resource is its own, authorization/grant-check.ts) reads the
 * rows that name that object directly, and holds no team.
 *
 * Open source serves no team (the kind's tier is enterprise), so the
 * person's rows name none and the second read never happens: one read per
 * source, an indexed read on the OSS adapter (its list index by
 * principal) whatever the number of organizations walked or rows held.
 * An edition that composes teams over the built-in
 * evaluator pays one read more per team the person holds. The rows are
 * indexed by (object, relation) once, so a list's thousands of candidates
 * each find theirs without walking the rest.
 *
 * An absent row is no tuples — the target's own not-found is the driver's
 * arm, and a parent that no longer exists simply grants nothing, as in the
 * cloud; any other store fault propagates so the driver folds it to
 * `unavailable`. One source per check (or per list call for the list
 * scope): its memo is the check's.
 *
 * A source may be SEEDED with the facts of objects the caller already
 * holds (the list scope's candidates, decoded by the lane and carried on
 * every `ListEntryMeta`): a seeded object's tuples derive from those facts
 * and its row is never read — the facts are exactly what the derivation
 * reads (facts.ts). The seed stands in for the row only where the row
 * would have been read for FACTS; a declaration's `derived` rule reads
 * the row it needs through the loader as before (an organization's
 * `parent_org` reads the child's `spec.parent_org`, a spec field the
 * facts do not carry).
 *
 * A row is read where the composition keeps it. Open source's kinds are
 * read through the generic Store. An `identity_account` object is read
 * through the account PORT (`accounts.findById`), the binding every other
 * reader of accounts — the verifiers, whoAmI, the create path — follows:
 * a composition that registers its own account store and keeps the
 * built-in authorizer therefore still lets a person read their own
 * account (the derivation is `owner@self`), where a generic read would
 * miss and deny them their own row. A kind a unit keeps in a store of its
 * own (a federation issuer, an invitation, a team, in the editions that
 * serve them) is read through the reader the unit registered for it
 * (`rowReaders`, extensions/resource-row-reader.ts), so a team a grant
 * names resolves its organization from the row its unit wrote. Grant
 * rows are already the port's (`findByPrincipal`), so they need no reader.
 */
import type { Message } from "@bufbuild/protobuf";
import { fromBinary } from "@bufbuild/protobuf";

import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { OwnerAttributionType } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/authorization_config_pb";
import type { Grant } from "@stigmer/apis/ai/stigmer/iam/grant/v1/api_pb";
import { OrganizationSchema } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/api_pb";

import { isPersonStamp } from "../domain/grant/membership.js";
import type { GrantStore } from "../domain/grant/store.js";
import type { IdentityAccountStore } from "../domain/identityaccount/store.js";
import { organizationListIndex } from "../domain/organization/list-index.js";
import type { VisibilityTupleShape } from "../extensions/resource-authorization.js";
import type { ResourceRowReader } from "../extensions/resource-row-reader.js";
import {
  getKindMeta,
  kindByEnumName,
  kindEnumName,
} from "../pipeline/apiresource-meta.js";
import { visibilityShapesFor } from "../pipeline/steps/authorization-tuples.js";
import type { Store } from "../store/interface.js";
import { ResourceNotFoundError } from "../store/interface.js";
import type { RowFacts } from "./facts.js";
import { rowFactsOf } from "./facts.js";
import type { Model } from "./model/index.js";
import { builtInModel } from "./model/index.js";
import type {
  ObjectRef,
  Principal,
  RowLoader,
  Subject,
  Tuple,
  TupleSource,
} from "./tuples.js";
import { ACCOUNT_TYPE, formatObjectRef, isPerson } from "./tuples.js";

/**
 * Kinds whose `[identity_account]` owner is recorded as a Grant row
 * by this edition (the module header): the derivation writes no owner
 * tuple for them. Mirrors role-lifecycle.ts's create arm, which writes
 * the row for `organization` and nothing else.
 */
export const ROW_RECORDED_OWNER_KINDS: ReadonlySet<ApiResourceKind> = new Set([
  ApiResourceKind.organization,
]);

/** The organization type, and the relation that stands while a person holds a role on it (tenancy/organization.fga). */
const ORGANIZATION_TYPE = kindEnumName(ApiResourceKind.organization);
const AFFILIATED_RELATION = "affiliated";

/** The FGA type a team grant names, and the relation that makes a person one of its members (the model's `team#member`). */
const TEAM_TYPE = kindEnumName(ApiResourceKind.team);
const TEAM_MEMBER_RELATION = "member";

function account(id: string): Subject {
  return { form: "object", object: { type: ACCOUNT_TYPE, id } };
}

/** The tuples a row stands for, in the cloud driver's shapes and order. */
export function deriveTuples(facts: RowFacts): ReadonlyArray<Tuple> {
  const object: ObjectRef = { type: kindEnumName(facts.kind), id: facts.id };
  const config = getKindMeta(facts.kind).authorization;
  if (config === undefined) {
    return [];
  }
  const tuples: Tuple[] = [];
  for (const link of facts.parentLinks) {
    tuples.push({
      object,
      relation: link.relation,
      subject: {
        form: "object",
        object: { type: kindEnumName(link.parentKind), id: link.parentId },
      },
    });
  }
  const stampIsPerson = isPersonStamp(facts.createdBy);
  switch (config.ownerType) {
    case OwnerAttributionType.DIRECT:
      if (stampIsPerson && !ROW_RECORDED_OWNER_KINDS.has(facts.kind)) {
        tuples.push({
          object,
          relation: "owner",
          subject: account(facts.createdBy),
        });
      }
      break;
    case OwnerAttributionType.SELF:
      tuples.push({ object, relation: "owner", subject: account(facts.id) });
      break;
    case OwnerAttributionType.INHERITED:
    case OwnerAttributionType.NONE:
    case OwnerAttributionType.UNSPECIFIED:
      // Inherited: the model walks `owner from <parent>`; none: the kind has no owner.
      break;
    default: {
      const exhaustive: never = config.ownerType;
      throw new Error(`unknown owner attribution: ${String(exhaustive)}`);
    }
  }
  if (config.requiresCreatorTuple && stampIsPerson) {
    tuples.push({
      object,
      relation: "creator",
      subject: account(facts.createdBy),
    });
  }
  // No organization to point at (a row that names none): no visibility
  // userset.
  if (facts.org !== "") {
    for (const shape of visibilityShapesFor(facts.kind, facts.visibility)) {
      const grant = visibilityGrant(shape);
      tuples.push({
        object,
        relation: grant.relation,
        subject: {
          form: "userset",
          object: { type: ORGANIZATION_TYPE, id: facts.org },
          relation: grant.userset,
        },
      });
    }
  }
  return tuples;
}

/**
 * The driver's grant table for a visibility shape: the relation on the
 * row, and the userset of the row's organization it names.
 */
function visibilityGrant(shape: VisibilityTupleShape): {
  readonly relation: string;
  readonly userset: string;
} {
  switch (shape) {
    case "org-viewer":
      return { relation: "viewer", userset: "viewer" };
    case "child-org-viewer":
      return { relation: "child_org_viewer", userset: "child_org_viewer" };
    default: {
      const exhaustive: never = shape;
      throw new Error(`unknown visibility shape: ${String(exhaustive)}`);
    }
  }
}

// ---------------------------------------------------------------------------
// The source.
// ---------------------------------------------------------------------------

export interface DerivedTupleSourceDeps {
  readonly store: Store;
  /** The port the grant path writes through — the rows are read from the same instance. */
  readonly grants: GrantStore;
  /** The account port — an `identity_account` object is read through it, never the generic Store (the module header). */
  readonly accounts: Pick<IdentityAccountStore, "findById">;
  /** The readers of the kinds units keep themselves (`drivers.resourceRowReaders`); absent, every other row is the generic Store's. */
  readonly rowReaders?: ReadonlyMap<ApiResourceKind, ResourceRowReader>;
  /** The declarations to derive with; the built-in model unless a test says otherwise. */
  readonly model?: Model;
}

export interface DerivedTupleSource extends TupleSource {
  /** The memoised row reads, exposed for a declaration's `derived` rules and for tests. */
  readonly loader: RowLoader;
  /**
   * The person's own Grant rows as tuples, each organization role with
   * the organization's `affiliated` tuple it stands for — the ONE read of them this
   * source makes, shared with `tuplesOf`. A list-shaped consumer (the
   * organization directory; the list scope) reads its candidate objects
   * from here instead of scanning the port a second time. The rows granted
   * to the person's teams are not among them: they name the team, and
   * `tuplesOf` serves them where a check meets them.
   */
  personTuples(): Promise<ReadonlyArray<Tuple>>;
}

export interface DerivedTupleSourceSeed {
  /** Objects whose facts the caller already holds; their rows are not read for derivation. */
  readonly facts: ReadonlyArray<RowFacts>;
}

export function newDerivedTupleSource(
  deps: DerivedTupleSourceDeps,
  principal: Principal,
  seed?: DerivedTupleSourceSeed,
): DerivedTupleSource {
  const model = deps.model ?? builtInModel;
  const rows = new Map<string, Promise<Message | undefined>>();
  const children = new Map<string, Promise<ReadonlyArray<string>>>();
  const derived = new Map<string, Promise<ReadonlyArray<Tuple>>>();
  const seeded = new Map<string, RowFacts>();
  for (const facts of seed?.facts ?? []) {
    seeded.set(
      formatObjectRef({ type: kindEnumName(facts.kind), id: facts.id }),
      facts,
    );
  }
  let personRows: Promise<ReadonlyArray<Tuple>> | undefined;
  let reachableRows:
    | Promise<ReadonlyMap<string, ReadonlyArray<Tuple>>>
    | undefined;

  const loader: RowLoader = {
    load(object) {
      const key = formatObjectRef(object);
      const held = rows.get(key);
      if (held !== undefined) {
        return held;
      }
      const loading = loadRow(deps, model, object);
      rows.set(key, loading);
      return loading;
    },
    childOrganizations(organizationId) {
      const held = children.get(organizationId);
      if (held !== undefined) {
        return held;
      }
      const reading = childOrganizationIds(deps.store, organizationId);
      children.set(organizationId, reading);
      return reading;
    },
  };

  function derivedTuplesOf(object: ObjectRef): Promise<ReadonlyArray<Tuple>> {
    const key = formatObjectRef(object);
    const held = derived.get(key);
    if (held !== undefined) {
      return held;
    }
    const declaration = model.byType(object.type);
    const known = seeded.get(key);
    let deriving: Promise<ReadonlyArray<Tuple>>;
    if (declaration === undefined) {
      deriving = Promise.resolve([]);
    } else if (known !== undefined) {
      deriving = Promise.resolve(deriveTuples(known));
    } else {
      deriving = loader
        .load(object)
        .then((row) =>
          row === undefined
            ? []
            : deriveTuples(rowFactsOf(declaration.kind, row)),
        );
    }
    derived.set(key, deriving);
    return deriving;
  }

  function rowTuples(): Promise<ReadonlyArray<Tuple>> {
    if (personRows === undefined) {
      personRows = isPerson(principal)
        ? deps.grants
            .findByPrincipal(ACCOUNT_TYPE, principal.accountId)
            .then((found) => found.flatMap(tuplesOfPersonRow))
        : deps.grants
            .findByPrincipal(principal.object.type, principal.object.id)
            .then((found) => found.filter(isDirectGrant).map(tupleOfRow));
    }
    return personRows;
  }

  /**
   * Every row a check can meet, keyed by (object, relation): the person's
   * own, then the rows granted to each team the person holds `member` on
   * (the module header says why that set is complete). A person in no
   * team costs nothing beyond their own rows.
   */
  function reachableTuples(): Promise<
    ReadonlyMap<string, ReadonlyArray<Tuple>>
  > {
    if (reachableRows === undefined) {
      reachableRows = rowTuples().then(async (own) => {
        const teams = new Set<string>();
        for (const tuple of own) {
          if (
            tuple.object.type === TEAM_TYPE &&
            tuple.relation === TEAM_MEMBER_RELATION &&
            tuple.object.id !== ""
          ) {
            teams.add(tuple.object.id);
          }
        }
        const granted = await Promise.all(
          [...teams].map((team) =>
            deps.grants.findByPrincipal(TEAM_TYPE, team),
          ),
        );
        return indexByPair([...own, ...granted.flat().map(tupleOfRow)]);
      });
    }
    return reachableRows;
  }

  return {
    loader,
    personTuples: rowTuples,
    async tuplesOf(object, relation) {
      const onPair = (tuple: Tuple): boolean =>
        tuple.relation === relation &&
        tuple.object.type === object.type &&
        tuple.object.id === object.id;
      const fromRows =
        (await reachableTuples()).get(pairKey(object, relation)) ?? [];
      const declaration = model.byType(object.type);
      if (declaration === undefined || isAffiliation(object, relation)) {
        // An organization's stored `affiliated` tuples are the person's
        // rows' (tuplesOfPersonRow); the organization's own row derives
        // none, so it is not read for them. Its computed half
        // (`parent_admin`, a parent's admins on a child) is the
        // evaluator's to walk, through the row's `parent_org` edge.
        return fromRows;
      }
      const fromRow = (await derivedTuplesOf(object)).filter(onPair);
      const rule = declaration.derived.get(relation);
      if (rule === undefined) {
        return [...fromRows, ...fromRow];
      }
      const row = await loader.load(object);
      const fromRule = row === undefined ? [] : await rule(object, row, loader);
      return [...fromRows, ...fromRow, ...fromRule];
    },
  };
}

/**
 * The decoded row for an object, or undefined when the kind is not
 * declared, is rowless (`platform`, which resolves over tuples alone), or
 * the row does not exist.
 */
async function loadRow(
  deps: Pick<DerivedTupleSourceDeps, "store" | "accounts" | "rowReaders">,
  model: Model,
  object: ObjectRef,
): Promise<Message | undefined> {
  const declaration = model.byType(object.type);
  const kind = kindByEnumName(object.type);
  if (
    declaration === undefined ||
    declaration.schema === undefined ||
    kind === ApiResourceKind.api_resource_kind_unknown ||
    object.id === ""
  ) {
    return undefined;
  }
  if (kind === ApiResourceKind.identity_account) {
    return deps.accounts.findById(object.id);
  }
  const reader = deps.rowReaders?.get(kind);
  if (reader !== undefined) {
    return reader.findById(object.id);
  }
  try {
    return await deps.store.getResource(kind, object.id, declaration.schema);
  } catch (error) {
    if (error instanceof ResourceNotFoundError) {
      return undefined;
    }
    throw error;
  }
}

/**
 * The ids of an organization's children, through the organization list
 * index: one indexed read of every child, memoised per source by the
 * loader, whatever the number of blueprints a list checks against the same
 * parent. A check that walks `child_org` then loads each child's row once
 * per source to evaluate `viewer` there, so its cost grows with the number
 * of children. A row that does not decode as an organization is skipped,
 * as the organization domain's own list skips it.
 */
async function childOrganizationIds(
  store: Store,
  organizationId: string,
): Promise<ReadonlyArray<string>> {
  if (organizationId === "") {
    return [];
  }
  const rows = await store.queryResources(organizationListIndex, {
    anyKey: [{ name: "parent_org", value: organizationId }],
  });
  return rows
    .filter((row) => parentOrgOfRow(row.data) === organizationId)
    .map((row) => row.id);
}

/**
 * A stored organization row's `spec.parent_org`; undefined when the bytes are not an organization.
 * The mutation directive sits between `catch` and its block because Stryker
 * reads only a node's leading comments, and that is the one place the block has one.
 */
function parentOrgOfRow(data: Uint8Array): string | undefined {
  try {
    return fromBinary(OrganizationSchema, data).spec?.parentOrg ?? "";
  } catch /* Stryker disable next-line BlockStatement: an empty catch returns undefined too, the same answer */ {
    return undefined;
  }
}

/**
 * Whether a row names its principal directly (`organization:o`), not as a
 * userset (`organization:o#member`): the rows an object principal itself
 * holds. A userset row grants the object's members, never the object.
 */
function isDirectGrant(row: Grant): boolean {
  return (row.spec?.principal?.relation ?? "") === "";
}

/** The key a tuple is served under: its object and relation. */
function pairKey(object: ObjectRef, relation: string): string {
  return `${formatObjectRef(object)}#${relation}`;
}

function indexByPair(
  tuples: ReadonlyArray<Tuple>,
): ReadonlyMap<string, ReadonlyArray<Tuple>> {
  const index = new Map<string, Tuple[]>();
  for (const tuple of tuples) {
    const key = pairKey(tuple.object, tuple.relation);
    const held = index.get(key);
    if (held === undefined) {
      index.set(key, [tuple]);
    } else {
      held.push(tuple);
    }
  }
  return index;
}

/** Whether the pair is an organization's `affiliated`, which only the person's rows carry. */
function isAffiliation(object: ObjectRef, relation: string): boolean {
  return object.type === ORGANIZATION_TYPE && relation === AFFILIATED_RELATION;
}

/**
 * A row of the person's as the tuples it stands for: the tuple it records,
 * and, for a role on an organization, the organization's `affiliated`
 * tuple. `affiliated` is stored in the model so its bound costs one read
 * (fga/model/tenancy/organization.fga); it stands exactly while the person
 * holds a row on the organization, and this edition derives it from those
 * rows here, in the same one read, where an edition that stores tuples
 * writes it from the grant path's affiliation announcements. A row that
 * names a userset (a team's members) is not the person's role and stands
 * for no affiliation.
 */
function tuplesOfPersonRow(row: Grant): ReadonlyArray<Tuple> {
  const recorded = tupleOfRow(row);
  const principal = row.spec?.principal;
  if (
    recorded.object.type !== ORGANIZATION_TYPE ||
    recorded.object.id === "" ||
    principal === undefined ||
    principal.kind !== ACCOUNT_TYPE ||
    principal.relation !== ""
  ) {
    return [recorded];
  }
  return [
    recorded,
    {
      object: recorded.object,
      relation: AFFILIATED_RELATION,
      subject: account(principal.id),
    },
  ];
}

/** A Grant row as the tuple it records: `resource#relation@principal`. */
function tupleOfRow(row: Grant): Tuple {
  const spec = row.spec;
  const principal = spec?.principal;
  const resource = spec?.resource;
  const object: ObjectRef = {
    type: resource?.kind ?? "",
    id: resource?.id ?? "",
  };
  const principalObject: ObjectRef = {
    type: principal?.kind ?? "",
    id: principal?.id ?? "",
  };
  // A principal id of `*` (a wildcard row) is read as an ordinary object
  // id here:
  // no person carries `*` among their aliases, so the row matches nobody
  // and reads as the inert grant it is, never as a fault that would turn
  // the resource unreadable.
  const subject: Subject =
    principal !== undefined && principal.relation !== ""
      ? {
          form: "userset",
          object: principalObject,
          relation: principal.relation,
        }
      : { form: "object", object: principalObject };
  return { object, relation: spec?.relation ?? "", subject };
}
