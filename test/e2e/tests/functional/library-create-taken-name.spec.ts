import { test, expect } from "../../fixtures";

/**
 * New agent and New routine never replace what is already there
 * (stigmer/stigmer#3842), against the live OSS stack.
 *
 * Pressing Create with a name the organization already has once updated the
 * resource that had it, every field, and the page said it succeeded. Each
 * journey here starts from an existing one somebody has worked on, creates
 * another under its name the way a person would, and reads the first back
 * from the server: unchanged. The page says the name is taken where the
 * person is looking, and its link opens the one that has it.
 *
 * The kit's tests pin the sentence and the forms against a scripted server;
 * what only a live one proves is that the refusal is the server's own and
 * that nothing was written.
 */

test.describe("A name that is taken", () => {
  test("New agent, from a template, leaves the agent that has the name as it was", async ({ page, stigmerClient, freshOrg }) => {
    // The agent a template once made, and a week of work on it since.
    const theirs = await stigmerClient.agent.create({
      name: "Variance Reporter",
      org: freshOrg.slug,
      instructions: "Compare each ledger with its budget. Explain every account that moved more than five percent.",
    });
    try {
      await page.goto("/library/agents/new");
      await page.getByRole("button", { name: "Browse templates" }).click({ timeout: 15_000 });
      await page.getByRole("button", { name: /Variance report/i }).click();

      await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Variance Reporter");
      await expect(page.getByLabel("Slug")).toHaveValue("variance-reporter");
      await page.getByRole("button", { name: "Next", exact: true }).click();
      await page.getByRole("button", { name: "Next", exact: true }).click();
      await page.getByRole("button", { name: "Create agent", exact: true }).click();

      await expect(page.getByText(`${freshOrg.slug} already has an agent named variance-reporter.`)).toBeInViewport();
      await expect(page.getByLabel("Name", { exact: true })).toBeFocused();
      await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Variance Reporter");

      await page.getByRole("link", { name: "Open it" }).click();
      await expect(page).toHaveURL(new RegExp(`/library/agents/${freshOrg.slug}/variance-reporter$`));
      await expect(page.getByText(/Explain every account that moved more than five percent/).first()).toBeVisible({ timeout: 15_000 });

      const after = await stigmerClient.agent.getByReference({ org: freshOrg.slug, slug: "variance-reporter" });
      expect(after).toEqual(theirs);
    } finally {
      await stigmerClient.agent.delete(theirs.metadata!.id).catch(() => {});
    }
  });

  test("New routine leaves the routine that has the name as it was", async ({ page, stigmerClient, freshOrg }) => {
    const agent = await stigmerClient.agent.create({
      name: "fee-reminder",
      org: freshOrg.slug,
      instructions: "You send short reminder messages. Keep responses brief.",
    });
    const theirs = await stigmerClient.routine.create({
      name: "daily-fee-reminders",
      org: freshOrg.slug,
      cron: "30 18 * * 1",
      timeZone: "Asia/Kolkata",
      enabled: false,
      agent: { agentRef: { org: freshOrg.slug, slug: "fee-reminder" }, message: "Remind only the accounts past 30 days." },
    });
    try {
      await page.goto("/library/routines/new");
      await page.getByLabel("Name", { exact: true }).fill("Daily Fee Reminders", { timeout: 15_000 });
      await page.getByText("Choose an agent…").click();
      await page.getByRole("option", { name: /fee-reminder/ }).click();
      await page.getByLabel("Message").fill("Send today's reminders.");
      await page.getByRole("button", { name: "Create routine", exact: true }).click();

      // Create is the form's last act and Name its first field: the person is taken back up to it.
      await expect(page.getByText(`${freshOrg.slug} already has a routine named daily-fee-reminders.`)).toBeInViewport();
      await expect(page.getByLabel("Name", { exact: true })).toBeFocused();
      await expect(page.getByLabel("Message")).toHaveValue("Send today's reminders.");

      await page.getByRole("link", { name: "Open it" }).click();
      await expect(page).toHaveURL(new RegExp(`/library/routines/${freshOrg.slug}/daily-fee-reminders$`));
      await expect(page.getByText("Remind only the accounts past 30 days.").first()).toBeVisible({ timeout: 15_000 });

      const after = await stigmerClient.routine.getByReference({ org: freshOrg.slug, slug: "daily-fee-reminders" });
      expect(after.metadata).toEqual(theirs.metadata);
      expect(after.spec).toEqual(theirs.spec);
    } finally {
      await stigmerClient.routine.delete(theirs.metadata!.id).catch(() => {});
      await stigmerClient.agent.delete(agent.metadata!.id).catch(() => {});
    }
  });
});
