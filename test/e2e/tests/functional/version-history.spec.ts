import { test, expect } from "../../fixtures";
import { createTestAgent, createTestSkill } from "../../fixtures/seed-helpers";

/**
 * Version-history UX coverage.
 *
 * Validates the user-visible symptom that motivated the versioning fixes:
 * "I push multiple times but only ever see one version." These tests seed
 * real version history through the SDK and assert the detail-page timeline
 * renders one entry per distinct content hash (and none for idempotent
 * re-pushes and unchanged updates), for agents and skills.
 */
test.describe("Version history timeline", () => {
  test("agent: a changed update shows two numbered entries, the tab counts them, and the newest says what it changed", async ({
    page,
    stigmerClient,
  }) => {
    const agent = await createTestAgent(stigmerClient, {
      instructions: "Review pull requests and keep every comment short.",
    });

    try {
      const fetched = await stigmerClient.agent.get(agent.id);
      fetched.spec!.instructions = "Review pull requests and keep every comment short.\nAlways flag missing tests.";
      await stigmerClient.agent.update(fetched, ["spec.instructions"]);
      // An unchanged update records no version.
      await stigmerClient.agent.update(await stigmerClient.agent.get(agent.id), ["spec.instructions"]);

      await page.goto(`/library/agents/${agent.org}/${agent.slug}`);
      await page.waitForLoadState("networkidle");

      const tab = page.getByRole("tab", { name: /Versions/ });
      await expect(tab).toContainText("2", { timeout: 15_000 });
      await tab.click();

      const timeline = page.getByRole("table", { name: "Version history" });
      await expect(timeline).toBeVisible({ timeout: 15_000 });
      const entries = timeline.locator("tbody").getByRole("row");
      await expect(entries).toHaveCount(2);

      await expect(entries.nth(0)).toContainText("Version 2");
      await expect(entries.nth(1)).toContainText("Version 1");

      // The newest opens with what it changed against the one before, line by line.
      await entries.nth(0).getByRole("button", { name: /^Version / }).click();
      await expect(page.getByText("What it changed, against version 1")).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText("Always flag missing tests.").first()).toBeVisible();
    } finally {
      await agent.cleanup();
    }
  });

  test("agent: going back to version 1 makes it current again and writes no new version", async ({
    page,
    stigmerClient,
  }) => {
    const agent = await createTestAgent(stigmerClient, {
      instructions: "Review pull requests and keep every comment short.",
    });

    try {
      const fetched = await stigmerClient.agent.get(agent.id);
      fetched.spec!.instructions = "Review pull requests and keep every comment short.\nAlways flag missing tests.";
      await stigmerClient.agent.update(fetched, ["spec.instructions"]);

      await page.goto(`/library/agents/${agent.org}/${agent.slug}`);
      await page.waitForLoadState("networkidle");
      const tab = page.getByRole("tab", { name: /Versions/ });
      await expect(tab).toContainText("2", { timeout: 15_000 });
      await tab.click();

      const timeline = page.getByRole("table", { name: "Version history" });
      await expect(timeline).toBeVisible({ timeout: 15_000 });
      await timeline.locator("tbody").getByRole("row").nth(1).getByRole("button", { name: /^Version / }).click();
      await page.getByRole("button", { name: "Go back to this version" }).click();
      const dialog = page.getByRole("dialog", { name: "Go back to version 1?" });
      await expect(dialog).toBeVisible({ timeout: 15_000 });
      await dialog.getByRole("button", { name: "Go back to version 1" }).click();

      await expect(timeline.locator("tbody").getByRole("row").nth(1)).toContainText("Current again", { timeout: 15_000 });
      // The server points the agent back at the version it already holds:
      // the history still has two versions, and the oldest is current.
      const history = await stigmerClient.agent.listVersions({ org: agent.org, slug: agent.slug });
      expect(history.entries.map((entry) => [entry.number, entry.isCurrent])).toEqual([
        [2, false],
        [1, true],
      ]);
      expect((await stigmerClient.agent.get(agent.id)).spec!.instructions).toBe("Review pull requests and keep every comment short.");
      await expect(tab).toContainText("2");
    } finally {
      await agent.cleanup();
    }
  });

  test("skill: a changed push shows two entries, and ticking both opens their comparison at its own address", async ({
    page,
    stigmerClient,
  }) => {
    const skill = await createTestSkill(stigmerClient, {
      body: "Initial version body.",
    });

    try {
      // Push changed content → a second, distinct version.
      await skill.pushUpdate("Updated version body with different content.");

      await page.goto(`/library/skills/${skill.org}/${skill.slug}`);
      await page.waitForLoadState("networkidle");

      await page.getByRole("tab", { name: /Versions/ }).click();

      const timeline = page.getByRole("table", { name: "Version history" });
      await expect(timeline).toBeVisible({ timeout: 15_000 });

      const entries = timeline.locator("tbody").getByRole("row");
      await expect(entries).toHaveCount(2);

      // Ticking two versions and pressing Compare opens their comparison as
      // the page, the older first, at an address a link can open; Versions
      // goes back.
      await page.getByRole("checkbox", { name: "Tick Version 2 to compare" }).check();
      await page.getByRole("checkbox", { name: "Tick Version 1 to compare" }).check();
      await page.getByRole("button", { name: "Compare", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Compare Version 1 and Version 2" })).toBeVisible({ timeout: 15_000 });
      await expect(page).toHaveURL(/[?&]compare=1\.\.2/);
      const changes = page.getByRole("region", { name: "SKILL.md, its changes" });
      await expect(changes.getByText("Updated version body with different content.").first()).toBeVisible({ timeout: 15_000 });
      await page.getByRole("button", { name: "Versions", exact: true }).click();
      await expect(page).not.toHaveURL(/compare=/);
      await expect(page.getByRole("table", { name: "Version history" })).toBeVisible();
    } finally {
      await skill.cleanup();
    }
  });
});
