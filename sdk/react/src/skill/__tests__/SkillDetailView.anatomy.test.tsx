/**
 * The skill page drawn as its anatomy, against an in-memory Connect
 * backend holding chart-of-accounts: three numbered versions (Version 3
 * current, tagged stable) and three agents of its organization naming it,
 * one following the newest, one the tag, one held at Version 1.
 *   - the header's line says its address, version and who updated it;
 *   - the facts count SKILL.md's lines, its files and folders
 *     (`listFiles`), its agents and this version;
 *   - Used by names each agent, linking to its page, with how it follows
 *     and the version that is today, then who gets a new version;
 *   - This version says what changed, who uploaded it, and its hash;
 *   - the Versions tab marks each version with the agents on it;
 *   - a skill no agent names says so, and a server without the read says
 *     it can't list them rather than that none does;
 *   - Delete opens refused while agents name it, naming them with links and
 *     holding the act; with none, it deletes and tells the host; a refusal
 *     the page didn't foresee names the agents the server named.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import { Stigmer } from "@stigmer/client";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { AgentQueryController } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/query_pb";
import { SkillSchema } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/api_pb";
import { SkillCommandController } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/command_pb";
import { SkillQueryController } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/query_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { ErrorInfoSchema } from "@stigmer/apis/google/rpc/error_details_pb";
import { GrantQueryController } from "@stigmer/apis/ai/stigmer/iam/grant/v1/query_pb";
import { StigmerContext } from "@stigmer/react-core";
import { SkillDetailView } from "../SkillDetailView.js";
import { SKILL_USERS_UNSUPPORTED } from "../SkillAnatomy.js";
import { openMenu } from "../../__tests__/helpers/open-menu";

vi.mock("../../organization/useOrgRefs.js", async (original) => ({
  ...(await original<typeof import("../../organization/useOrgRefs.js")>()),
  useKnownOrgSlug: () => (id: string) => (id === "org_acme" ? "acme" : undefined),
}));

vi.mock("../../organization/OrgProvider.js", async (original) => ({
  ...(await original<typeof import("../../organization/OrgProvider.js")>()),
  useKnownOrgs: () => [{ metadata: { id: "org_acme", slug: "acme", name: "Acme Corp" } }],
}));

afterEach(cleanup);

const H1 = "1".repeat(64);
const H2 = "2".repeat(64);
const H3 = "3".repeat(64);
const SKILL_MD = "---\nname: chart-of-accounts\ndescription: How Acme numbers its accounts.\n---\n# Chart of accounts\n\nThe ranges.\n";

const SKILL = create(SkillSchema, {
  metadata: { id: "skl_coa", org: "org_acme", slug: "chart-of-accounts", name: "chart-of-accounts" },
  spec: { skillMd: SKILL_MD, description: "How Acme numbers its accounts.", tag: "stable" },
  status: { versionHash: H3, artifactStorageKey: `skills/${H3}.zip` },
});

function version(hash: string, number: number, day: string, message: string, tag = "") {
  return {
    versionHash: hash,
    number,
    tag,
    message,
    artifactStorageKey: `skills/${hash}.zip`,
    pushedAt: timestampFromDate(new Date(`${day}T12:00:00Z`)),
    pushedBy: { id: "ia_ada", displayName: "Ada Lovelace" },
  };
}

const VERSIONS = [
  version(H3, 3, "2026-12-29", "Adds the 6000s by department", "stable"),
  version(H2, 2, "2026-12-20", "Says which variances to flag first"),
  version(H1, 1, "2026-12-10", ""),
];

function agent(id: string, slug: string, name: string, skillVersion: string) {
  return create(AgentSchema, {
    metadata: { id, org: "org_acme", slug, name },
    spec: { skillRefs: [{ kind: ApiResourceKind.skill, org: "org_acme", id: "skl_coa", version: skillVersion }] },
  });
}

const USERS = [
  agent("agt_ledger", "ledger-reviewer", "Ledger reviewer", ""),
  agent("agt_variance", "variance-reporter", "Variance Reporter", "stable"),
  agent("agt_close", "month-end-close", "Month-end close", H1),
];

interface Backend {
  readonly users?: readonly ReturnType<typeof agent>[] | "unimplemented";
  /** Agents the server names in a STILL_LISTED refusal; the delete goes through when absent. */
  readonly refuseNaming?: readonly string[];
  /** Slugs of agents the reader can't read back after a refusal. */
  readonly unreadable?: readonly string[];
}

function renderPage(backend: Backend = {}) {
  const deleted: string[] = [];
  const onDeleted = vi.fn();
  const transport = createRouterTransport(({ service }) => {
    service(SkillQueryController, {
      getByReference: () => SKILL,
      listVersions: () => ({ entries: VERSIONS }),
      listFiles: () => ({
        files: ["SKILL.md", "references/accounts.csv", "references/examples.md", "scripts/lookup_account.py"].map((path) => ({ path })),
      }),
      readFile: () => ({ content: new TextEncoder().encode("# Chart of accounts\n") }),
    });
    service(SkillCommandController, {
      delete: (input) => {
        if (backend.refuseNaming !== undefined) {
          const error = new ConnectError("skill is still used", Code.FailedPrecondition);
          error.details.push({
            desc: ErrorInfoSchema,
            value: { reason: "STILL_LISTED", domain: "stigmer.ai", metadata: { listed_by: backend.refuseNaming.join(",") } },
          });
          throw error;
        }
        deleted.push(input.value);
        return SKILL;
      },
    });
    service(AgentQueryController, {
      listBySkill: () => {
        if (backend.users === "unimplemented") throw new ConnectError("no such method", Code.Unimplemented);
        return { entries: [...(backend.users ?? USERS)] };
      },
      getByReference: (input) => {
        if (backend.unreadable?.includes(input.slug)) throw new ConnectError("not yours to read", Code.PermissionDenied);
        return create(AgentSchema, { metadata: { org: input.org, slug: input.slug, name: "Payables clerk" } });
      },
    });
    service(GrantQueryController, { checkMyPermission: () => ({ isAuthorized: true }) });
  });
  const client = new Stigmer({ baseUrl: "/", getAccessToken: () => "t", customTransport: transport });
  const wrapper = ({ children }: { children: ReactNode }) => <StigmerContext.Provider value={client}>{children}</StigmerContext.Provider>;
  render(
    <SkillDetailView
      org="acme"
      slug="chart-of-accounts"
      onDeleted={onDeleted}
      agentHref={({ org, slug }) => `/library/agents/${org}/${slug}`}
    />,
    { wrapper },
  );
  return { deleted, onDeleted };
}

describe("SkillDetailView: the skill's anatomy", () => {
  it("says its address, version and who last updated it, then its five facts", async () => {
    renderPage();

    expect(await screen.findByText(/^acme\/chart-of-accounts · Version 3 · updated .+ by Ada Lovelace$/)).toBeTruthy();
    const facts = screen.getByLabelText("What it is");
    await waitFor(() => expect(within(facts).getByText("4 in 2 folders")).toBeTruthy());
    expect(within(facts).getByText("its one line")).toBeTruthy();
    expect(within(facts).getByText("SKILL.md · 7 lines")).toBeTruthy();
    expect(within(facts).getByText("3 agents")).toBeTruthy();
    expect(within(facts).getByText("Version 3 · stable")).toBeTruthy();
  });

  it("names each agent that uses it, linking to it, with how it follows and the version that is today", async () => {
    renderPage();

    const list = await screen.findByRole("list", { name: "Agents that use it" });
    const rows = within(list).getAllByRole("listitem").map((row) => row.textContent);
    expect(rows).toEqual([
      "Ledger reviewerfollows the newest: on Version 3newest",
      "Variance Reporterfollows the tag stable: on Version 3tag stable",
      "Month-end closeheld at Version 1held",
    ]);
    expect(within(list).getByRole("link", { name: "Variance Reporter" }).getAttribute("href")).toBe(
      "/library/agents/org_acme/variance-reporter",
    );
    expect(
      screen.getByText(/^1 follows the newest and gets a new version at its next message; 2 keep the version they're on\./),
    ).toBeTruthy();
    expect(screen.getByText("What every agent sees")).toBeTruthy();
    expect(screen.getByText("How Acme numbers its accounts.")).toBeTruthy();
  });

  it("says this version in two lines: its name, tag and what changed; then who uploaded it, how, and its hash", async () => {
    renderPage();

    const part = (await screen.findByRole("heading", { name: "This version" })).closest("section")!;
    await waitFor(() => expect(within(part).getByText("Adds the 6000s by department")).toBeTruthy());
    const [first, facts] = within(part).getAllByRole("paragraph").slice(-2);
    expect(first!.textContent).toBe("Version 3stableAdds the 6000s by department");
    expect(facts!.textContent).toMatch(/by Ada LovelaceUploaded as a \.zipHash /);
    expect(within(part).getByText(H3.slice(0, 12))).toBeTruthy();
  });

  it("offers the other versions under Compare with…, and compares the picked one with this version", async () => {
    renderPage();
    // Once the file has been read, the viewer's bar has settled.
    await screen.findByRole("heading", { name: "Chart of accounts" });

    fireEvent.click(screen.getByRole("button", { name: "Compare with…" }));
    const choices = await screen.findAllByRole("menuitem");
    expect(choices.map((choice) => choice.textContent)).toEqual(["Version 2", "Version 1"]);
    fireEvent.click(choices[1]!);
    expect(await screen.findByText("Compare Version 1 and Version 3")).toBeTruthy();
  });

  it("marks each version with the agents on it", async () => {
    renderPage();

    fireEvent.click(await screen.findByRole("tab", { name: /Versions/ }));
    const marks = await screen.findAllByLabelText("Agents on this version");
    expect(marks.map((mark) => mark.textContent)).toEqual([
      "Ledger reviewer newest · Variance Reporter by tag",
      "Month-end close held here",
    ]);
    expect(screen.getByRole("columnheader", { name: "Agents on it" })).toBeTruthy();
    expect(screen.getAllByRole("cell", { name: "None" })).toHaveLength(1);
  });

  it("says no agent uses a skill none names, and never that none does when the server can't list them", async () => {
    renderPage({ users: [] });
    expect(await screen.findByText(/^No agent in Acme Corp uses this skill yet\./)).toBeTruthy();
    expect(screen.getByText("no agent yet")).toBeTruthy();
    cleanup();

    renderPage({ users: "unimplemented" });
    expect(await screen.findByText(SKILL_USERS_UNSUPPORTED)).toBeTruthy();
    expect(screen.queryByText(/No agent in/)).toBeNull();
    expect(screen.getByText("Can’t tell")).toBeTruthy();
  });
});

describe("SkillDetailView: Delete", () => {
  it("opens refused while agents name it, naming each with a link, and holds the act", async () => {
    const { deleted } = renderPage();
    await screen.findByRole("list", { name: "Agents that use it" });

    await openMenu(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Can’t delete it yet: Ledger reviewer, Variance Reporter and Month-end close use it.")).toBeTruthy();
    expect(within(dialog).getByText("Remove it from these agents first, under each one's Skills.")).toBeTruthy();
    expect(within(dialog).getByRole("link", { name: "Month-end close" }).getAttribute("href")).toBe("/library/agents/org_acme/month-end-close");
    expect((within(dialog).getByRole("button", { name: "Delete chart-of-accounts" }) as HTMLButtonElement).disabled).toBe(true);
    expect(deleted).toEqual([]);
  });

  it("with no agent naming it, says so, deletes every version and tells the host", async () => {
    const { deleted, onDeleted } = renderPage({ users: [] });
    await screen.findByText(/^No agent in Acme Corp uses this skill yet\./);

    await openMenu(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("No agent in its organization uses chart-of-accounts.")).toBeTruthy();
    expect(within(dialog).getByText("Every version goes with it, and it can't be undone.")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete chart-of-accounts" }));

    await waitFor(() => expect(onDeleted).toHaveBeenCalledTimes(1));
    expect(deleted).toEqual(["skl_coa"]);
  });

  it("answers a refusal the page didn't foresee with the agents the server named", async () => {
    renderPage({ users: [], refuseNaming: ["org_acme/payables-clerk"] });
    await screen.findByText(/^No agent in Acme Corp uses this skill yet\./);

    await openMenu(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete chart-of-accounts" }));

    expect(await within(dialog).findByText("chart-of-accounts is still in use.")).toBeTruthy();
    expect(within(dialog).getByText("Remove it from this agent first, under its Skills, then delete it here. Nothing was deleted.")).toBeTruthy();
    expect(within(dialog).getByRole("link", { name: "Payables clerk" })).toBeTruthy();
  });

  it("names an agent it can't read back by its slug, beside the ones it can", async () => {
    renderPage({ users: [], refuseNaming: ["org_acme/payables-clerk", "org_acme/audit-bot"], unreadable: ["audit-bot"] });
    await screen.findByText(/^No agent in Acme Corp uses this skill yet\./);

    await openMenu(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete chart-of-accounts" }));

    expect(await within(dialog).findByRole("link", { name: "audit-bot" })).toBeTruthy();
    expect(within(dialog).getByRole("link", { name: "Payables clerk" })).toBeTruthy();
  });

  it("names the one agent that uses it in the singular", async () => {
    renderPage({ users: [USERS[0]!] });
    await screen.findByRole("link", { name: "Ledger reviewer" });

    await openMenu(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Can\u2019t delete it yet: Ledger reviewer uses it.")).toBeTruthy();
    expect(within(dialog).getByText("Remove it from this agent first, under its Skills.")).toBeTruthy();
  });
});
