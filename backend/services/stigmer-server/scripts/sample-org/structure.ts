// The structure the API phase makes, scene by scene: what each sample
// organization holds before any conversation (the library, every agent with
// its versions by their makers, tags, the places an agent runs and the
// judge's settings), and the order it must be made in. The server refuses an
// agent that names a skill, plugin, environment or subagent that does not
// exist yet, so the library comes first, then the subagents, then the
// agents that name them, then the agents that list those.
// Domain: development tool (the sample organization).
import { ApiResourceVisibility } from "@stigmer/apis/ai/stigmer/commons/apiresource/enum_pb";
import type { MessageInitShape } from "@bufbuild/protobuf";
import type { AgentSpecSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { Computer } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import { SkillQueryController } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/query_pb";

import {
  agentId,
  ensureAgent,
  ensureChartHistory,
  ensureEval,
  ensureJudge,
  ensureLibrary,
  ensureMembers,
  ensurePlugin,
  ensureOrgs,
  ensurePlace,
  ensureProviderKeys,
  ensureTag,
  ensureVisibility,
  SAMPLE_ORGS,
  shareLibraryWithChildren,
  specOf,
  type AgentPlan,
  type OrgIds,
  type PlacePlan,
  type Say,
  type SubagentPins,
} from "./api.js";
import type { Signers } from "./people.js";
import {
  LIST,
  LISTERS,
  LOADED,
  OLDER,
  sixtyVersions,
  twelveDefs,
  twelveMeta,
  VARIANCE,
  VDEF,
  VMETA,
  type ListAgent,
  type VersionMeta,
} from "./record/agents.js";
import {
  cronOf,
  manyPlaces,
  placeSlug,
  WPLACES,
  type RecordPlace,
} from "./record/places.js";
import {
  CHART,
  CHART_FIRST,
  CHART_NAMED,
  CHART_VERSIONS,
} from "./record/skills.js";
import { world } from "./record/quality.js";
import { SCENES, type Scene } from "./scenes.js";

type Spec = MessageInitShape<typeof AgentSpecSchema>;

/** The plugin the lab's "two versions side by side" eval run compares with and without. */
export const COMPARED_PLUGIN = "payroll-tools";

/** What the structure phase made, for the conversations, the store phase and the check to find. */
export interface Structure {
  readonly orgs: OrgIds;
  /** Every applied agent's version hashes, oldest first, by "<org slug>/<agent slug>". */
  readonly hashes: Readonly<Record<string, readonly string[]>>;
  /** Every scene agent's id, by "<org slug>/<agent slug>". */
  readonly agents: Readonly<Record<string, string>>;
  /** Every scene's scoring rule id, by "<org slug>/<agent slug>". */
  readonly judges: Readonly<Record<string, string>>;
  /** Every applied agent's id and who saved each version on which record day, for the store phase to date. */
  readonly applied: ReadonlyArray<{
    readonly key: string;
    readonly id: string;
    readonly meta: readonly VersionMeta[];
  }>;
  /** Every place made, by kind, with its record day. */
  readonly places: ReadonlyArray<{
    readonly kind: ApiResourceKind;
    readonly id: string;
    readonly d: string;
  }>;
  /** Every skill with a drawn history: its id and who pushed each version on which record day, for the store phase to date. */
  readonly skills: ReadonlyArray<{
    readonly key: string;
    readonly id: string;
    readonly meta: readonly VersionMeta[];
  }>;
}

/** chart-of-accounts as an agent names it: by a tag, a version's hash, or "" for the newest. */
const chartRef = (org: string, version: string) => ({
  org,
  kind: ApiResourceKind.skill,
  slug: CHART,
  version,
});

/** A skill's id, as the API knows it. */
async function skillId(
  api: Signers,
  org: string,
  slug: string,
): Promise<string> {
  const skill = await api
    .as("ada", SkillQueryController)
    .getByReference({ org, kind: ApiResourceKind.skill, slug });
  return skill.metadata?.id ?? "";
}

const simpleSpec = (
  row: ListAgent,
  skillRefs: ReadonlyArray<ReturnType<typeof chartRef>> = [],
): Spec => ({
  description: row.desc,
  instructions: `${row.desc}\n\nAnswer in plain words, and say what you could not find.`,
  computer: Computer.NONE,
  ...(skillRefs.length === 0 ? {} : { skillRefs: [...skillRefs] }),
});

/**
 * A subagent's versions, each adding a rule: the ledger reviewer pins "its
 * version 2", and a later version lets its "latest" (which the server pins
 * to the newest version when the agent is saved) be a different version
 * from 2, so the move from one to the other is a change.
 */
function subagentPlan(
  org: string,
  slug: string,
  name: string,
  desc: string,
  by: string,
  d: string,
  versions: number,
): AgentPlan {
  const base = `${desc}\n\nHand back one line per item: what it is, and what you found.`;
  const specs: Spec[] = [
    { description: desc, instructions: base, computer: Computer.NONE },
  ];
  const rules = [
    "Say when an item has no match at all.",
    "Name the source of each match.",
  ];
  for (const [i, rule] of rules.entries()) {
    if (versions <= i + 1) break;
    specs.push({
      description: desc,
      instructions: `${base}\n${rules.slice(0, i + 1).join("\n")}`,
      computer: Computer.NONE,
    });
  }
  return { org, slug, name, specs, meta: specs.map(() => ({ d, by })) };
}

/** The ledger reviewer's subagents in `org`, made before any version that names them. */
function subagentsOf(org: string): AgentPlan[] {
  const receipt = LIST.find((a) => a.slug === "receipt-matcher");
  const vendor = OLDER.find((a) => a.slug === "vendor-checker");
  if (receipt === undefined || vendor === undefined)
    throw new Error("the record lost the ledger reviewer's subagents");
  return [
    subagentPlan(
      org,
      receipt.slug,
      receipt.name,
      receipt.desc,
      receipt.by,
      receipt.d,
      3,
    ),
    subagentPlan(
      org,
      vendor.slug,
      vendor.name,
      vendor.desc,
      vendor.by,
      vendor.d,
      1,
    ),
  ];
}

/** A scene's versions: its definitions and who saved each. */
function versionsOf(
  scene: Scene,
  org: string,
  pins: SubagentPins,
): { specs: Spec[]; meta: VersionMeta[] } {
  const w = scene.world === null ? null : world(scene.world);
  const ledger = (defs: typeof VDEF, meta: readonly VersionMeta[]) => ({
    specs: defs.map((d) => specOf(org, d, LOADED.desc, pins)),
    meta: [...meta],
  });
  switch (scene.versions) {
    case "eight":
      return ledger(VDEF.slice(0, 8), VMETA.slice(0, 8));
    case "seven":
      return ledger(VDEF.slice(0, 7), VMETA.slice(0, 7));
    case "twelve":
      return ledger(twelveDefs(), twelveMeta(w?.applied ?? {}));
    case "one":
      return ledger(VDEF.slice(6, 7), [
        { d: w?.applied[1] ?? "2026-07-18", by: "ada" },
      ]);
    case "sixty": {
      const sixty = sixtyVersions();
      // The deploy key saves every version, and only an admin may add an MCP server: the ledger server is left out (scenes.ts).
      // The record's rules repeat every 21 versions, and the server folds a repeat into the version it repeats: each names its revision.
      const serverless = sixty.defs.map((d, i) => ({
        ...d,
        instr: `${d.instr}\nThese are revision ${i + 1} of the matching rules.`,
        servers: [],
        only: d.only.filter((t) => !t.startsWith("mcp__")),
      }));
      return {
        specs: serverless.map((d) =>
          specOf(
            org,
            d,
            "Matches an invoice against its purchase order and lists every line that differs.",
            pins,
          ),
        ),
        meta: sixty.meta,
      };
    }
    case "variance":
      return {
        specs: [
          {
            description: VARIANCE.desc,
            instructions: VARIANCE.instr,
            disallowedTools: [...VARIANCE.never],
            computer: Computer.NONE,
          },
        ],
        meta: [
          {
            d: LIST.find((a) => a.slug === VARIANCE.slug)?.d ?? "2026-07-11",
            by: "ada",
          },
        ],
      };
  }
}

/** The ledger reviewer's newest version with no subagents of its own: the one an agent may list. */
export const LEDGER_PIN = VDEF.reduce(
  (last, def, i) =>
    i < 8 && Object.keys(def.subs).length === 0 ? i + 1 : last,
  0,
);

/** A lister: an agent whose subagent is the ledger reviewer at one version. */
function listerSpec(
  desc: string,
  agentOrg: string,
  slug: string,
  hash: string,
  skillRefs: ReadonlyArray<ReturnType<typeof chartRef>> = [],
): Spec {
  return {
    description: desc,
    instructions: `${desc}\n\nFor each question about a ledger entry, ask the ledger reviewer and pass on its answer.`,
    subagents: [
      { org: agentOrg, kind: ApiResourceKind.agent, slug, version: hash },
    ],
    computer: Computer.REQUIRED,
    ...(skillRefs.length === 0 ? {} : { skillRefs: [...skillRefs] }),
  };
}

/** The version a place follows, as the API takes it: a tag, a version's hash, or "" for the latest. */
function placeVersion(ref: string, hashes: readonly string[]): string {
  const n = /^v(\d+)$/.exec(ref)?.[1];
  return n === undefined ? ref : (hashes[Number(n) - 1] ?? "");
}

/** A drawn place as the API makes it, in `org`, on the agent `agentOrg/agentSlug`. */
function placePlan(
  org: string,
  place: RecordPlace,
  agentOrg: string,
  agentSlug: string,
  hashes: readonly string[],
  prefix: string,
): PlacePlan | null {
  if (place.kind === "agent" || place.kind === "whatsapp") return null;
  return {
    kind: place.kind,
    org,
    slug: placeSlug(`${prefix}${place.name}`),
    name: place.name,
    by: place.by,
    agent: {
      org: agentOrg,
      slug: agentSlug,
      version: placeVersion(place.ref, hashes),
    },
    ...(place.sched === undefined ? {} : { cron: cronOf(place.sched) }),
    enabled: place.on,
  };
}

/** Makes the whole structure, organization by organization; a re-run adds nothing. */
export async function seedStructure(
  api: Signers,
  say: Say,
): Promise<Structure> {
  const orgs = await ensureOrgs(api, say);
  await ensureMembers(api, orgs, say);
  await ensureProviderKeys(api, orgs, say);
  const hashes: Record<string, string[]> = {};
  const agents: Record<string, string> = {};
  const judges: Record<string, string> = {};
  const applied: Array<{
    key: string;
    id: string;
    meta: readonly VersionMeta[];
  }> = [];
  const places: Array<{ kind: ApiResourceKind; id: string; d: string }> = [];
  const skills: Array<{
    key: string;
    id: string;
    meta: readonly VersionMeta[];
  }> = [];
  const id = (slug: string): string => orgs[slug] ?? "";

  const apply = async (orgSlug: string, plan: AgentPlan): Promise<string[]> => {
    const made = await ensureAgent(api, id(orgSlug), plan, say);
    const key = `${orgSlug}/${plan.slug}`;
    hashes[key] = made;
    applied.push({
      key,
      id: await agentId(api, plan.meta[0]?.by ?? "ada", id(orgSlug), plan.slug),
      meta: plan.meta.slice(0, made.length),
    });
    return made;
  };
  const place = async (
    orgSlug: string,
    plan: PlacePlan,
    d: string,
  ): Promise<void> => {
    const placeId = await ensurePlace(api, id(orgSlug), plan, say);
    places.push({
      kind:
        plan.kind === "routine"
          ? ApiResourceKind.routine
          : ApiResourceKind.channel,
      id: placeId,
      d,
    });
  };

  // chart-of-accounts' versions, oldest first: Month-end close holds Version 1.
  let chart: string[] = [];
  for (const orgSlug of ["acme", "acme-lab"]) {
    await ensureLibrary(api, id(orgSlug), "ada", say);
    if (orgSlug === "acme") {
      chart = await ensureChartHistory(api, id("acme"), say);
      skills.push({
        key: `acme/${CHART}`,
        id: await skillId(api, id("acme"), CHART),
        meta: [
          CHART_FIRST,
          ...CHART_VERSIONS.map((v) => ({ d: v.d, by: v.by })),
        ],
      });
    }
    if (orgSlug === "acme-lab")
      await ensurePlugin(api, id(orgSlug), "ada", COMPARED_PLUGIN, say);
    const pins: Record<string, string> = {};
    for (const sub of subagentsOf(id(orgSlug))) {
      const made = await apply(orgSlug, sub);
      made.forEach(
        (hash, i) => (pins[`${sub.slug} its version ${i + 1}`] = hash),
      );
    }
    for (const scene of SCENES.filter((s) => s.org === orgSlug)) {
      const { specs, meta } = versionsOf(scene, id(orgSlug), pins);
      const made = await apply(orgSlug, {
        org: id(orgSlug),
        slug: scene.slug,
        name: scene.name,
        specs,
        meta,
      });
      const key = `${orgSlug}/${scene.slug}`;
      agents[key] = await agentId(api, "ada", id(orgSlug), scene.slug);
      if (scene.versions === "eight" || scene.versions === "seven")
        await ensureTag(
          api,
          "ada",
          id(orgSlug),
          scene.slug,
          made,
          7,
          "stable",
          say,
        );
      if (scene.versions === "twelve")
        await ensureTag(
          api,
          "ada",
          id(orgSlug),
          scene.slug,
          made,
          10,
          "stable",
          say,
        );
      if (scene.world !== null) {
        const w = world(scene.world);
        judges[key] = await ensureJudge(
          api,
          id(orgSlug),
          agents[key] ?? "",
          w.judge,
          SAMPLE_ORGS.find((o) => o.slug === orgSlug)?.keys ?? [],
          say,
        );
        if (w.own.length > 0)
          await ensureEval(
            api,
            "ada",
            id(orgSlug),
            scene.slug,
            w.own,
            w.tests,
            say,
          );
      }
    }
  }

  // Acme's other list rows, then the agent that lists the ledger reviewer.
  const sceneSlugs = new Set(SCENES.map((s) => s.slug));
  for (const row of [
    ...LIST,
    ...OLDER.filter((a) => a.slug === "vendor-checker"),
  ]) {
    if (
      sceneSlugs.has(row.slug) ||
      row.slug === "receipt-matcher" ||
      row.slug === "vendor-checker"
    )
      continue;
    // Support triage names chart-of-accounts by its tag, in a version after its first (record/skills.ts).
    const named =
      row.slug === "support-triage" ? CHART_NAMED["support-triage"] : null;
    await apply("acme", {
      org: id("acme"),
      slug: row.slug,
      name: row.name,
      specs:
        named === null
          ? [simpleSpec(row)]
          : [
              simpleSpec(row),
              simpleSpec(row, [chartRef(id("acme"), "stable")]),
            ],
      meta:
        named === null
          ? [{ d: row.d, by: row.by }]
          : [{ d: row.d, by: row.by }, named],
      ...(row.priv === true
        ? { visibility: ApiResourceVisibility.visibility_private }
        : {}),
    });
  }
  // Acme Lab's older rows: the second page of its list.
  for (const row of OLDER) {
    if (sceneSlugs.has(row.slug) || row.slug === "vendor-checker") continue;
    await apply("acme-lab", {
      org: id("acme-lab"),
      slug: row.slug,
      name: row.name,
      specs: [simpleSpec(row)],
      meta: [{ d: row.d, by: row.by }],
    });
  }

  const ledger = hashes["acme/ledger-reviewer"] ?? [];
  await shareLibraryWithChildren(api, id("acme"), [
    "receipt-matcher",
    "vendor-checker",
  ]);
  await ensureVisibility(
    api,
    "ada",
    id("acme"),
    "ledger-reviewer",
    ApiResourceVisibility.visibility_child_orgs,
  );
  // A subagent may not list subagents of its own, and the ledger reviewer has some from version 4: an
  // agent that lists it pins the newest version without any, not the drawn one (scenes.ts).
  const bare = LEDGER_PIN;
  for (const lister of LISTERS) {
    const spec = (
      skillRefs: ReadonlyArray<ReturnType<typeof chartRef>> = [],
    ): Spec =>
      listerSpec(
        lister.desc,
        id("acme"),
        "ledger-reviewer",
        ledger[bare - 1] ?? "",
        skillRefs,
      );
    // Acme's Month-end close holds chart-of-accounts at Version 1, in a version after its first (record/skills.ts).
    const held = lister.org === "acme" ? CHART_NAMED["month-end-close"] : null;
    await apply(lister.org, {
      org: id(lister.org),
      slug: lister.slug,
      name: lister.name,
      specs:
        held === null
          ? [spec()]
          : [spec(), spec([chartRef(id("acme"), chart[0] ?? "")])],
      meta:
        held === null
          ? [{ d: lister.d, by: lister.by }]
          : [{ d: lister.d, by: lister.by }, held],
    });
    agents[`${lister.org}/${lister.slug}`] =
      applied[applied.length - 1]?.id ?? "";
  }

  // Where the ledger reviewer runs: Acme's places and Globex's.
  for (const drawn of Object.values(WPLACES)) {
    const plan = placePlan(
      id("acme"),
      drawn,
      id("acme"),
      "ledger-reviewer",
      ledger,
      "",
    );
    if (plan !== null) await place("acme", plan, drawn.d);
  }
  // Globex's Slack is left out: a channel lives in its agent's organization (scenes.ts); its controller is made above.

  // "Many": the forty-five places of the lab's twelve-version agent, the agents that list it included.
  const many = hashes["acme-lab/ledger-reviewer-many"] ?? [];
  for (const drawn of Object.values(manyPlaces())) {
    // Every one of the twelve versions has subagents, so no agent can list this one (scenes.ts).
    if (drawn.kind === "agent") continue;
    const plan = placePlan(
      id("acme-lab"),
      drawn,
      id("acme-lab"),
      "ledger-reviewer-many",
      many,
      "many ",
    );
    if (plan !== null) await place("acme-lab", plan, drawn.d);
  }
  return { orgs, hashes, agents, judges, applied, places, skills };
}
