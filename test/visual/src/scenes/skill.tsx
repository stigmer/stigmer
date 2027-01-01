// The skills page's Skill (docs/skills.mdx) on its page in the
// console, framed as the Library frames a detail page: the page says the
// description sits at the top as its own section and the rendered body
// below it, so the scene draws that very SKILL.md (docs-fixtures.ts).
import { Code, ConnectError, type ConnectRouter } from "@connectrpc/connect";
import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { strToU8, zipSync } from "fflate";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { AgentQueryController } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/query_pb";
import { SkillSchema } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/api_pb";
import type { SkillVersionEntrySchema } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/io_pb";
import type { MessageInitShape } from "@bufbuild/protobuf";
import { SkillState } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/status_pb";
import { ApiResourceVisibility } from "@stigmer/apis/ai/stigmer/commons/apiresource/enum_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { SkillQueryController } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/query_pb";
import { GrantQueryController } from "@stigmer/apis/ai/stigmer/iam/grant/v1/query_pb";
import { IdentityAccountQueryController } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/query_pb";
import { OrganizationQueryController } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/query_pb";
import { SkillDetailView, type SkillCompareAddress, type SkillFileAddress } from "@stigmer/react-sdk";
import { sampleDate, samples } from "@stigmer/react-sdk/test";
import { VARIANCE_REPORT_SKILL } from "../docs-fixtures.ts";
import { ACCOUNT, ORGANIZATION } from "../fixtures.ts";
import type { Drawing } from "./drawing.ts";
import { skillPkg } from "./skill-record.ts";

function skillRoutes(router: ConnectRouter): void {
  router.service(OrganizationQueryController, { listMine: () => samples.organizationList([ORGANIZATION]), get: () => ORGANIZATION });
  router.service(IdentityAccountQueryController, { whoAmI: () => ACCOUNT });
  router.service(GrantQueryController, { checkMyPermission: () => ({ isAuthorized: true }) });
  router.service(AgentQueryController, { listBySkill: () => ({ entries: [] }) });
  router.service(SkillQueryController, {
    getByReference: () => VARIANCE_REPORT_SKILL,
    get: () => VARIANCE_REPORT_SKILL,
    listVersions: () => ({ entries: [] }),
    listFiles: () => ({ files: [{ path: "SKILL.md" }] }),
  });
}

/** The variance-report Skill's page, as the person who pushed it sees it. */
export function skillDetailScene(): Drawing {
  return {
    inOrganization: true,
    routes: skillRoutes,
    render: () => (
      <div style={{ maxWidth: "56rem", margin: "0 auto", padding: "2rem 1.5rem" }}>
        <SkillDetailView headingLevel={1} org={ORGANIZATION.metadata?.slug ?? ""} slug={VARIANCE_REPORT_SKILL.metadata?.slug ?? ""} />
      </div>
    ),
  };
}

// chart-of-accounts as the approved Skills drawing holds it (skill-record.ts):
// three versions, the current one pushed by Grace from a repository with the
// tag stable, and three agents of acme naming it, one following the newest,
// one the tag, one held at Version 1. Its page reads as its files (the zip
// the server would hand back, and the per-file listing), its agents
// (`agent.listBySkill`) and its numbered history.
function packageText(n: 2 | 3): Readonly<Record<string, string>> {
  return Object.fromEntries(Object.entries(skillPkg(n)).map(([path, lines]) => [path, lines.join("\n")]));
}
const PACKAGE_FILES = packageText(3);

const ORG_ID = ORGANIZATION.metadata?.id ?? "";
const HASH_3 = "9f2c41d07ab3e5c86d14b2e7a0f19c3d8e6b5a4f7c2d1e0b9a8f7e6d5c4b3a29";
const HASH_2 = "7d0c2f19a4e18b3c5f60d2e1a9b8c7f6e5d4c3b2a1f0e9d8c7b6a5f4e3d2c1b0";
const HASH_1 = "3b81e6a2c95d07f4e128a7b6c5d4e3f2a1b0c9d8e7f6a5b4c3d2e1f0a9b8c7d6";
const PROVENANCE = { remoteUrl: "https://github.com/acme/finance-skills.git", ref: "main", commit: "9f2c41d07ab3e5c86d14b2e7" };

const PACKAGED_SKILL = create(SkillSchema, {
  apiVersion: VARIANCE_REPORT_SKILL.apiVersion,
  kind: VARIANCE_REPORT_SKILL.kind,
  metadata: { id: "skl_chart_of_accounts", org: ORG_ID, slug: "chart-of-accounts", name: "chart-of-accounts", visibility: ApiResourceVisibility.visibility_child_orgs },
  spec: {
    description: "How Acme numbers its accounts and what belongs in each.",
    skillMd: PACKAGE_FILES["SKILL.md"] ?? "",
    tag: "stable",
  },
  status: {
    audit: VARIANCE_REPORT_SKILL.status?.audit,
    state: SkillState.READY,
    versionHash: HASH_3,
    artifactStorageKey: "skills/chart-of-accounts/3.zip",
    gitProvenance: PROVENANCE,
  },
});

/** tax-codes: one SKILL.md, one version, no agent naming it. */
const UNUSED_SKILL = create(SkillSchema, {
  apiVersion: VARIANCE_REPORT_SKILL.apiVersion,
  kind: VARIANCE_REPORT_SKILL.kind,
  metadata: { id: "skl_tax_codes", org: ORG_ID, slug: "tax-codes", name: "tax-codes", visibility: ApiResourceVisibility.visibility_child_orgs },
  spec: {
    description: "Acme's tax codes by country.",
    // The drawing's own eight lines.
    skillMd: "---\nname: tax-codes\ndescription: Acme's tax codes by country.\n---\n\n# tax-codes\n\nAcme's tax codes by country.",
  },
  status: { audit: VARIANCE_REPORT_SKILL.status?.audit, state: SkillState.READY, versionHash: "52e0a9d41b7c".padEnd(64, "0"), artifactStorageKey: "skills/acme/tax-codes/52e0a9d41b7c.zip" },
});

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** Who pushed each version, as the server names them. */
const ADA = { id: ACCOUNT.metadata?.id ?? "", displayName: "Ada Lovelace", email: "ada@acme.example" };
const GRACE = { id: "ia-grace", displayName: "Grace Hopper", email: "grace@acme.example" };

type VersionInit = MessageInitShape<typeof SkillVersionEntrySchema>;

/** The package's three uploads, newest first, numbered as the server counts them. */
const PACKAGE_VERSIONS: readonly VersionInit[] = [
  {
    versionHash: HASH_3,
    pushedAt: timestampFromDate(sampleDate(-2 * DAY_MS)),
    pushedBy: GRACE,
    isCurrent: true,
    tag: "stable",
    number: 3,
    message: "Splits travel from meals; adds the account-lookup script.",
    gitProvenance: PROVENANCE,
    artifactStorageKey: "skills/chart-of-accounts/3.zip",
  },
  {
    versionHash: HASH_2,
    pushedAt: timestampFromDate(sampleDate(-11 * DAY_MS)),
    pushedBy: ADA,
    number: 2,
    message: "Adds the 6000s: operating expenses by department.",
    gitProvenance: { ...PROVENANCE, commit: "4a1c9e2b7d3f" },
    artifactStorageKey: "skills/chart-of-accounts/2.zip",
  },
  {
    versionHash: HASH_1,
    pushedAt: timestampFromDate(sampleDate(-18 * DAY_MS)),
    pushedBy: ADA,
    number: 1,
    artifactStorageKey: "skills/chart-of-accounts/1.zip",
  },
];

/** An agent of acme naming chart-of-accounts at `version` (empty: the newest). */
function userAgent(id: string, slug: string, name: string, version: string) {
  return create(AgentSchema, {
    metadata: { id, org: ORG_ID, slug, name },
    spec: { skillRefs: [{ kind: ApiResourceKind.skill, org: ORG_ID, id: PACKAGED_SKILL.metadata?.id ?? "", version }] },
  });
}

/** The three agents of acme that name it: newest first, as the server lists them. */
const PACKAGE_USERS = [
  userAgent("agt_ledger_reviewer", "ledger-reviewer", "Ledger reviewer", ""),
  userAgent("agt_variance_reporter", "variance-reporter", "Variance Reporter", "stable"),
  userAgent("agt_month_end_close", "month-end-close", "Month-end close", HASH_1),
];

/** How the skill's read answers. */
type SkillRead = "loaded" | "loading" | "failed" | "not-found";

interface PackageBackend {
  readonly skill?: typeof PACKAGED_SKILL;
  readonly read?: SkillRead;
  /** The package won't read: neither its file list nor its zip. */
  readonly packageFails?: boolean;
  /** The package's file list never answers. */
  readonly packageLoading?: boolean;
  readonly users?: readonly ReturnType<typeof userAgent>[];
  readonly versions?: readonly VersionInit[];
  readonly files?: Readonly<Record<string, string>>;
  /** Each version's files by hash, for a comparison; the rest read `files`. */
  readonly packages?: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** Every file's size as listed, as a huge version reports it. */
  readonly sizeBytes?: number;
}

/** A stand-in for a file's SHA-256: equal texts, equal hashes. */
function textHash(text: string): string {
  let hash = 5381;
  for (let i = 0; i < text.length; i++) hash = ((hash << 5) + hash + text.charCodeAt(i)) >>> 0;
  return hash.toString(16).padStart(8, "0").repeat(8);
}

function packagedSkillRoutes(router: ConnectRouter, backend: PackageBackend = {}): void {
  const skill = backend.skill ?? PACKAGED_SKILL;
  const files = backend.files ?? PACKAGE_FILES;
  const filesAt = (versionHash: string) => backend.packages?.[versionHash] ?? files;
  const answer = () => {
    if (backend.read === "loading") return new Promise<never>(() => {});
    if (backend.read === "failed") throw new ConnectError("the skill service did not answer", Code.Unavailable);
    if (backend.read === "not-found") throw new ConnectError("skill not found", Code.NotFound);
    return skill;
  };
  router.service(OrganizationQueryController, { listMine: () => samples.organizationList([ORGANIZATION]), get: () => ORGANIZATION });
  router.service(IdentityAccountQueryController, { whoAmI: () => ACCOUNT });
  router.service(GrantQueryController, { checkMyPermission: () => ({ isAuthorized: true }) });
  router.service(AgentQueryController, { listBySkill: () => ({ entries: [...(backend.users ?? PACKAGE_USERS)] }) });
  router.service(SkillQueryController, {
    getByReference: answer,
    get: answer,
    listVersions: () => ({ entries: [...(backend.versions ?? PACKAGE_VERSIONS)] }),
    listFiles: (input) => {
      if (backend.packageLoading === true) return new Promise<never>(() => {});
      if (backend.packageFails === true) throw new ConnectError("the file store did not answer", Code.Unavailable);
      return {
        files: Object.entries(filesAt(input.versionHash)).map(([path, text]) => ({
          path,
          sizeBytes: BigInt(backend.sizeBytes ?? strToU8(text).length),
          executable: path.startsWith("scripts/"),
          sha256: textHash(text),
        })),
      };
    },
    readFile: (input) => ({ content: strToU8(filesAt(input.versionHash)[input.path] ?? "") }),
    // No download address on this server: the page reads the bytes in one call.
    getArtifactDownloadUrl: () => {
      throw new ConnectError("no transfer lane", Code.Unimplemented);
    },
    getArtifact: () => {
      if (backend.packageFails === true) throw new ConnectError("the file store did not answer", Code.Unavailable);
      return { artifact: zipSync(Object.fromEntries(Object.entries(files).map(([path, text]) => [path, strToU8(text)]))) };
    },
  });
}

/** The page in the console's column, as Ada (acme's owner) sees it, at a file (and its lines) when named. */
function packagePage(slug: string, tab?: "versions", openFile?: SkillFileAddress, compare?: SkillCompareAddress): Drawing["render"] {
  return () => (
    <div style={{ maxWidth: "56rem", margin: "0 auto", padding: "2rem 1.5rem" }}>
      <SkillDetailView
        headingLevel={1}
        org={ORGANIZATION.metadata?.slug ?? ""}
        slug={slug}
        defaultTab={tab}
        onUploadNewVersion={() => undefined}
        onDeleted={() => undefined}
        agentHref={({ org, slug: agentSlug }) => `/library/agents/${org ?? ""}/${agentSlug}`}
        listHref="/library/skills"
        openFile={openFile}
        compare={compare}
        fileHref={({ path, lines }) =>
          `https://console.stigmer.ai/library/skills/acme/${slug}?file=${encodeURIComponent(path)}${lines !== undefined ? `#L${lines.from}-L${lines.to}` : ""}`
        }
      />
    </div>
  );
}

/**
 * chart-of-accounts: every part (SKILL.md open), its Versions tab, a
 * package that won't read or is still being read, or SKILL.md's lines 2 to 3
 * picked, as a link to them opens it.
 */
export function skillFilesScene(state: "files" | "versions" | "failed" | "loading" | "lines" = "files"): Drawing {
  return {
    inOrganization: true,
    uncounted: state === "loading" ? ["listFiles"] : undefined,
    routes: (router) => packagedSkillRoutes(router, { packageFails: state === "failed", packageLoading: state === "loading" }),
    render: packagePage(
      PACKAGED_SKILL.metadata?.slug ?? "",
      state === "versions" ? "versions" : undefined,
      state === "lines" ? { path: "SKILL.md", lines: { from: 2, to: 3 } } : undefined,
    ),
  };
}

/** tax-codes: no agent names it, one file, one version. */
export function skillUnusedScene(): Drawing {
  return {
    inOrganization: true,
    routes: (router) =>
      packagedSkillRoutes(router, {
        skill: UNUSED_SKILL,
        users: [],
        files: { "SKILL.md": UNUSED_SKILL.spec?.skillMd ?? "" },
        versions: [{ versionHash: UNUSED_SKILL.status?.versionHash ?? "", pushedAt: timestampFromDate(sampleDate(-2 * DAY_MS)), pushedBy: ADA, isCurrent: true, number: 1, artifactStorageKey: "" }],
      }),
    render: packagePage(UNUSED_SKILL.metadata?.slug ?? ""),
  };
}

/** chart-of-accounts's page while its read is in flight, failed, or finds nothing. */
export function skillPageReadScene(read: Exclude<SkillRead, "loaded">): Drawing {
  return {
    inOrganization: true,
    uncounted: read === "loading" ? ["getByReference", "get"] : undefined,
    routes: (router) => packagedSkillRoutes(router, { read }),
    render: packagePage(PACKAGED_SKILL.metadata?.slug ?? ""),
  };
}

/** How a comparison scene is fed: the drawn two versions, or sizes past the browser's limit. */
export type SkillCompareState = "compare" | "too-large";

/**
 * chart-of-accounts's Version 2 and Version 3 compared, as a link to
 * `?compare=2..3` opens it: SKILL.md's changes first; the scene's opens pick
 * a layout or another file. Or the two versions too large to compare at once.
 */
export function skillCompareScene(state: SkillCompareState = "compare"): Drawing {
  return {
    inOrganization: true,
    routes: (router) =>
      packagedSkillRoutes(router, {
        packages: { [HASH_3]: PACKAGE_FILES, [HASH_2]: packageText(2), [HASH_1]: packageText(2) },
        sizeBytes: state === "too-large" ? 3_500_000 : undefined,
      }),
    render: packagePage(PACKAGED_SKILL.metadata?.slug ?? "", undefined, undefined, { from: "2", to: "3" }),
  };
}
