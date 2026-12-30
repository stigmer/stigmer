import { test, expect } from "../../fixtures";
import { SINGLE_ORG_STACK } from "../../fixtures/single-org";

/**
 * The console on the open-source edition as a laptop runs it: a server that
 * holds one organization, which it made at its first start and fills into
 * every request that names none (getServerInfo answers `single_org`).
 *
 * What a person sees, end to end:
 * - the first screen asks what their agent should do for their users, the
 *   question every edition asks a newcomer, with no organization screen
 *   before it (first in this file, so nothing has run on the stack yet);
 * - the journey reads the same: the dashboard's card "From first agent to
 *   your users" stands in the figures' place while nothing has run, and an
 *   example's agent offers its "Make it yours" strip on the Overview,
 *   which the old tab's link opens;
 * - an agent's Where it runs → In your app (where the old tab's link
 *   lands) hands over the chat for development, with
 *   no service account, sign-in switch or first-user row: a server that
 *   trusts every caller signs nobody in;
 * - the library opens straight away: no create-an-organization onboarding,
 *   and no organization switcher in the top bar;
 * - settings name no organization: the first group is "General", with no
 *   organization profile page, and no "Organization" group;
 * - an agent created with no organization opens at its console URL;
 * - the operator owns the organization (the members page says Owner).
 *
 * Stack shape: `STIGMER_E2E_SINGLE_ORG=1` (fixtures/single-org.ts): the shipped
 * server entry, trusted-local, nothing seeded. Every other project runs
 * against the library entry, which holds several organizations.
 */

test.describe("the console on a server that holds one organization", () => {
  test.skip(
    !SINGLE_ORG_STACK,
    "needs the single-organization stack shape — run with STIGMER_E2E_SINGLE_ORG=1",
  );

  test("CON-06 the first screen is the newcomer's question, with no organization screen before it", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1, name: "What should your agent do for your users?" })).toBeVisible({
      timeout: 15_000,
    });
    for (const job of ["Variance report", "Ticket replies", "Contract check", "Invoice match"]) {
      await expect(page.getByRole("button", { name: job })).toBeVisible();
    }
    await expect(page.getByText("You're not in an organization yet")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Organization menu" })).toHaveCount(0);
  });

  test("CON-08 the journey's card and the agent's Make it yours strip show as on every edition", async ({ page, stigmerClient }) => {
    await page.goto("/dashboard");
    const card = page.getByRole("region", { name: "From first agent to your users" });
    await expect(card).toBeVisible({ timeout: 15_000 });
    await expect(card).toContainText(/[0-5] of 6/);

    // An example's agent, made as the first question makes it.
    const agent = await stigmerClient.agent.create({
      name: "Variance Reporter",
      slug: "variance-reporter",
      org: "",
      instructions: "Flag each account more than 10% over or under budget. Save the report as variance-report.md.",
      disallowedTools: ["Bash"],
    });
    try {
      await page.goto(`/library/agents/${agent.metadata?.org ?? ""}/variance-reporter?tab=make-it-yours`);
      await expect(page.getByRole("tab", { name: "Overview", selected: true })).toBeVisible({ timeout: 15_000 });
      const strip = page.getByRole("region", { name: "Make it yours" });
      await expect(strip).toBeVisible({ timeout: 15_000 });
      await expect(strip.getByRole("link", { name: "Choose a file" })).toBeVisible();
      await expect(page.getByRole("group", { name: "Instructions" })).toContainText("Change what it does.");
      await expect(page.getByRole("group", { name: "Skills" })).toContainText("Give it a skill.");
    } finally {
      await stigmerClient.agent.delete(agent.metadata?.id ?? "");
    }
  });

  test("CON-10 an agent's Where it runs → In your app hands over the development chat, and nothing a server that signs people in needs", async ({ page, stigmerClient }) => {
    const agent = await stigmerClient.agent.create({
      name: "Variance Reporter",
      slug: "variance-reporter",
      org: "",
      instructions: "Flag each account more than 10% over or under budget.",
    });
    try {
      await page.goto(`/library/agents/${agent.metadata?.org ?? ""}/variance-reporter?tab=in-app`);
      await expect(page.getByRole("tab", { name: /^Where it runs/, selected: true })).toBeVisible({ timeout: 15_000 });
      await expect(page.getByRole("navigation", { name: "Where it runs" }).getByRole("button", { name: /^In your app/ })).toHaveAttribute("aria-current", "page");
      await expect(page.getByText(/trusts every caller, so your app talks to it with no sign-in/)).toBeVisible();
      const chat = page.getByRole("region", { name: "src/StigmerAgentChat.tsx" });
      await expect(chat).toContainText("getAccessToken: () => null");
      await expect(chat).toContainText("/variance-reporter\"}");
      await expect(page.getByText("A service account for your backend")).toHaveCount(0);
      await expect(page.getByRole("switch")).toHaveCount(0);
      await expect(page.getByText("Your first user from your app")).toHaveCount(0);
    } finally {
      await stigmerClient.agent.delete(agent.metadata?.id ?? "");
    }
  });

  test("the library opens with no onboarding and no organization switcher", async ({ page }) => {
    await page.goto("/library/agents");
    await expect(page.getByRole("heading", { name: "Agents" })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText("You're not in an organization yet")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Organization menu" })).toHaveCount(0);
  });

  test("settings name no organization", async ({ page }) => {
    await page.goto("/settings/members");
    await expect(page.getByText("General", { exact: true }).first()).toBeVisible({
      timeout: 15_000,
    });
    // The settings list is drawn (Members is there), and the profile is not:
    // naming the label the list spells keeps this from passing on a rename.
    await expect(page.getByRole("link", { name: "Members", exact: true }).first()).toBeVisible();
    await expect(page.getByRole("link", { name: "Organization profile" })).toHaveCount(0);
    await expect(page.getByText("Organization", { exact: true })).toHaveCount(0);
  });

  test("an agent created with no organization opens at its URL", async ({ page, stigmerClient }) => {
    const name = `e2e-single-org-${Date.now()}`;
    const agent = await stigmerClient.agent.create({
      name,
      org: "",
      instructions: "An agent the single-organization journey opens.",
    });
    const org = agent.metadata?.org ?? "";
    const slug = agent.metadata?.slug ?? "";
    expect(org).not.toBe("");

    try {
      await page.goto(`/library/agents/${org}/${slug}`);
      await expect(page.getByText(name).first()).toBeVisible({ timeout: 15_000 });
    } finally {
      await stigmerClient.agent.delete(agent.metadata?.id ?? "");
    }
  });

  test("the operator owns the organization", async ({ page }) => {
    await page.goto("/settings/members");
    const members = page.getByRole("list", { name: "Organization members" });
    await expect(members).toBeVisible({ timeout: 15_000 });
    await expect(members.getByRole("listitem")).toHaveCount(1);
    await expect(members.getByText("Owner", { exact: true })).toBeVisible();
  });
});
