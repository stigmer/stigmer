import { test, expect } from "../../fixtures";
import { createTestSkill, testSkillZip } from "../../fixtures/seed-helpers";

/**
 * The skill library list: its heading, search, view switcher and header
 * actions, the empty state of an organization with no skill, and a seeded
 * skill listed as a card that opens its detail page. A skill's page
 * uploads a new version through the uploader, which says the version's
 * number before it is sent, and its What changed reaches the Versions tab.
 *
 * The empty and seeded states each run in an organization of their own
 * (the `freshOrg` fixture), so neither depends on what other specs seeded.
 */
test.describe("Skills list page", () => {
  test("renders heading, what skills are for, search, and no view switcher", async ({ page }) => {
    await page.goto("/library/skills");

    await expect(page.getByRole("heading", { level: 1, name: "Skills" })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText(/^Know-how an agent reads when a task calls for it/)).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Search skills" })).toBeVisible();
    await expect(page.getByRole("radiogroup", { name: "View mode" })).toHaveCount(0);
  });

  test("offers Upload skill in the header", async ({ page }) => {
    await page.goto("/library/skills");

    await expect(page.getByLabel("Skill workbench")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("link", { name: "Upload skill" }).first()).toHaveAttribute(
      "href",
      "/library/skills/new",
    );
  });

  test("an organization with no skill shows the empty state with its own call to action", async ({
    page,
    freshOrg,
  }) => {
    await page.goto("/library/skills");
    await expect(page.getByRole("button", { name: "Organization menu" })).toContainText(
      freshOrg.slug,
      { timeout: 15_000 },
    );

    const empty = page.getByRole("status").filter({ hasText: /^No skills in .+ yet/ });
    await expect(empty).toBeVisible({ timeout: 15_000 });
    await expect(empty.getByRole("link", { name: "Upload skill" })).toHaveAttribute(
      "href",
      "/library/skills/new",
    );
    await expect(empty.getByText("What a skill package holds")).toBeVisible();
    await expect(page.getByRole("list", { name: "Resource list" })).toHaveCount(0);
  });

  test("a seeded skill is listed as a card and opens its detail page", async ({
    page,
    stigmerClient,
    freshOrg,
  }) => {
    const skill = await createTestSkill(stigmerClient, { org: freshOrg.slug });
    try {
      await page.goto("/library/skills");

      const cards = page.getByRole("list", { name: "Resource list" });
      await expect(cards.getByRole("listitem")).toHaveCount(1, { timeout: 15_000 });
      await cards.getByRole("listitem").filter({ hasText: skill.slug }).click();

      // The page's title comes before its files, and the seeded SKILL.md opens
      // with a heading of the same words: the first such heading is the title,
      // whether or not the file has rendered yet.
      await expect(page.getByRole("heading", { name: skill.slug, exact: true }).first()).toBeVisible({
        timeout: 15_000,
      });
      await expect(page).toHaveURL(new RegExp(`/library/skills/${freshOrg.slug}/${skill.slug}$`));
    } finally {
      await skill.cleanup();
    }
  });

  test("a skill's page uploads a new version, numbered before it is sent, and What changed reaches Versions", async ({ page, stigmerClient }) => {
    const skill = await createTestSkill(stigmerClient, { body: "Initial version body." });
    try {
      await page.goto(`/library/skills/${skill.org}/${skill.slug}`);
      await page.getByRole("button", { name: "Upload a new version" }).click();
      const dialog = page.getByRole("dialog", { name: `Upload a new version of ${skill.slug}` });
      await dialog.locator('[aria-label="Upload skill package"] input[type="file"]').setInputFiles({
        name: `${skill.slug}.zip`,
        mimeType: "application/zip",
        buffer: Buffer.from(testSkillZip(skill.slug, "A second version, with a rule for bills paid ahead.")),
      });
      await expect(dialog.getByRole("heading", { name: `A new version of ${skill.slug}` })).toBeVisible({ timeout: 15_000 });
      await expect(dialog.getByText("SKILL.md").first()).toBeVisible();
      await dialog.getByRole("textbox", { name: /What changed/ }).fill("Adds a rule for bills paid ahead.");
      await dialog.getByRole("button", { name: "Upload Version 2" }).click();
      await expect(page.getByText(`Version 2 of ${skill.slug} is up`)).toBeVisible({ timeout: 15_000 });
      await expect(dialog).toBeHidden();

      await page.getByRole("tab", { name: /Versions/ }).click();
      const timeline = page.getByRole("table", { name: "Version history" });
      await expect(timeline.locator("tbody").getByRole("row")).toHaveCount(2, { timeout: 15_000 });
      await expect(timeline.getByText("Adds a rule for bills paid ahead.")).toBeVisible();
    } finally {
      await skill.cleanup();
    }
  });
});
