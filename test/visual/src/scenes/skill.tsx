// The skills page's Skill (docs/skills.mdx) on its page in the
// console, framed as the Library frames a detail page: the page says the
// description sits at the top as its own section and the rendered body
// below it, so the scene draws that very SKILL.md (docs-fixtures.ts).
import { Code, ConnectError, type ConnectRouter } from "@connectrpc/connect";
import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { strToU8, zipSync } from "fflate";
import { SkillSchema } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/api_pb";
import { SkillQueryController } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/query_pb";
import { GrantQueryController } from "@stigmer/apis/ai/stigmer/iam/grant/v1/query_pb";
import { IdentityAccountQueryController } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/query_pb";
import { OrganizationQueryController } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/query_pb";
import { SkillDetailView } from "@stigmer/react-sdk";
import { sampleDate, samples } from "@stigmer/react-sdk/test";
import { VARIANCE_REPORT_SKILL } from "../docs-fixtures.ts";
import { ACCOUNT, ORGANIZATION } from "../fixtures.ts";
import type { Drawing } from "./drawing.ts";

function skillRoutes(router: ConnectRouter): void {
  router.service(OrganizationQueryController, { listMine: () => samples.organizationList([ORGANIZATION]), get: () => ORGANIZATION });
  router.service(IdentityAccountQueryController, { whoAmI: () => ACCOUNT });
  router.service(GrantQueryController, { checkMyPermission: () => ({ isAuthorized: true }) });
  router.service(SkillQueryController, {
    getByReference: () => VARIANCE_REPORT_SKILL,
    get: () => VARIANCE_REPORT_SKILL,
    listVersions: () => ({ entries: [] }),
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

// The same Skill as an uploaded package: SKILL.md beside a reference and a
// script, so its page reads as its files (folders on the left, the chosen
// file on the right). The bytes are the zip the server would hand back.
const PACKAGE_FILES: Readonly<Record<string, string>> = {
  "SKILL.md": VARIANCE_REPORT_SKILL.spec?.skillMd ?? "",
  "references/report-template.md": "# Variance report\n\nA two-sentence summary of the quarter, then one table of every account.\n",
  "references/chart-of-accounts.csv": "account,name\n4000,Revenue\n6100,Marketing\n",
  "scripts/variance.py": [
    "import csv",
    "",
    "def variance(row):",
    '    budget = float(row["budget"])',
    '    actual = float(row["actual"])',
    "    return actual - budget, (actual - budget) / budget if budget else None",
    "",
    'with open("ledger.csv") as f:',
    "    for row in csv.DictReader(f):",
    '        print(row["account"], *variance(row))',
    "",
  ].join("\n"),
};

const PACKAGED_SKILL = create(SkillSchema, {
  apiVersion: VARIANCE_REPORT_SKILL.apiVersion,
  kind: VARIANCE_REPORT_SKILL.kind,
  metadata: VARIANCE_REPORT_SKILL.metadata,
  spec: VARIANCE_REPORT_SKILL.spec,
  status: { audit: VARIANCE_REPORT_SKILL.status?.audit, artifactStorageKey: "skills/variance-report/1.zip" },
});

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** Who pushed each version, as the server names them. */
const ADA = { id: ACCOUNT.metadata?.id ?? "", displayName: "Ada Lovelace", email: "ada@acme.example" };
const GRACE = { id: "ia-grace", displayName: "Grace Hopper", email: "grace@acme.example" };

/**
 * The package's three uploads, newest first, numbered as the server counts
 * them: all the day the skill was made (docs-fixtures), the current one
 * pushed from a repository with the tag stable, the first with nothing said
 * about what changed. Grace pushed the current one, Ada the two before.
 */
const PACKAGE_VERSIONS = [
  {
    versionHash: "9f2c41d07ab3e5c86d14",
    pushedAt: timestampFromDate(sampleDate(-30 * DAY_MS)),
    pushedBy: GRACE,
    isCurrent: true,
    tag: "stable",
    number: 3,
    message: "Adds the chart of accounts and the variance script",
    gitProvenance: { remoteUrl: "https://github.com/acme/finance-skills.git", ref: "main", commit: "9f2c41d07ab3e5c86d14b2e7" },
    artifactStorageKey: "skills/variance-report/3.zip",
  },
  {
    versionHash: "7d0c2f19a4e18b3c5f60",
    pushedAt: timestampFromDate(sampleDate(-30 * DAY_MS - 2 * HOUR_MS)),
    pushedBy: ADA,
    number: 2,
    message: "Says which variances to flag first",
    artifactStorageKey: "skills/variance-report/2.zip",
  },
  {
    versionHash: "3b81e6a2c95d07f4e128",
    pushedAt: timestampFromDate(sampleDate(-30 * DAY_MS - 4 * HOUR_MS)),
    pushedBy: ADA,
    number: 1,
    artifactStorageKey: "skills/variance-report/1.zip",
  },
];

/** What the package read does: hands back the zip, or fails; and whether its uploads are listed. */
function packagedSkillRoutes(router: ConnectRouter, readFails = false, withVersions = false): void {
  router.service(OrganizationQueryController, { listMine: () => samples.organizationList([ORGANIZATION]), get: () => ORGANIZATION });
  router.service(IdentityAccountQueryController, { whoAmI: () => ACCOUNT });
  router.service(GrantQueryController, { checkMyPermission: () => ({ isAuthorized: true }) });
  router.service(SkillQueryController, {
    getByReference: () => PACKAGED_SKILL,
    get: () => PACKAGED_SKILL,
    listVersions: () => ({ entries: withVersions ? PACKAGE_VERSIONS : [] }),
    // No download address on this server: the page reads the bytes in one call.
    getArtifactDownloadUrl: () => {
      throw new ConnectError("no transfer lane", Code.Unimplemented);
    },
    getArtifact: () => {
      if (readFails) throw new ConnectError("the file store did not answer", Code.Unavailable);
      return { artifact: zipSync(Object.fromEntries(Object.entries(PACKAGE_FILES).map(([path, text]) => [path, strToU8(text)]))) };
    },
  });
}

/** The variance-report Skill as an uploaded package of four files: its files (SKILL.md open), its Versions tab, or a package that won't read. */
export function skillFilesScene(state: "files" | "versions" | "failed" = "files"): Drawing {
  return {
    inOrganization: true,
    routes: (router) => packagedSkillRoutes(router, state === "failed", state === "versions"),
    render: () => (
      <div style={{ maxWidth: "56rem", margin: "0 auto", padding: "2rem 1.5rem" }}>
        <SkillDetailView
          headingLevel={1}
          org={ORGANIZATION.metadata?.slug ?? ""}
          slug={PACKAGED_SKILL.metadata?.slug ?? ""}
          defaultTab={state === "versions" ? "versions" : undefined}
          onUploadNewVersion={() => undefined}
        />
      </div>
    ),
  };
}
