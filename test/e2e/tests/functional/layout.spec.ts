import { test, expect } from "../../fixtures";
import { createTestAgent } from "../../fixtures/seed-helpers";
import { PAGE_BUDGET_MS, openSettingsPage, openSettingsPages, settled } from "../../helpers/console-pages";
import { documentScrollBreaks, placementBreaks } from "../../helpers/text-placement";
import type { Page } from "@playwright/test";

/**
 * The console's own pages, read for text placement: no text line or control
 * closer than 12px to the side of the bordered box it sits in (8px above or
 * below), and no text drawn over other text without something opaque
 * between them. The kit's gallery (test/visual) holds the same two rules
 * over every drawn state; this holds them where the console composes the
 * kit, on the dashboard, the Library, an agent's page and each of its tabs,
 * the marketplace and every settings page the navigation links.
 *
 * The rules are test/support's `layout-audit`, run in the page through
 * helpers/text-placement.ts, which the first-hour journey shares to measure
 * every page it opens; the gallery's three older rules (type scale, step
 * rhythm, spacing tokens) stay the gallery's, with its pending list.
 *
 * Every page is also read as a whole: the document never scrolls, only the
 * console's own regions (stigmer#3765). An agent's tabs are read again in a
 * short window (1440 x 600) with AI grading's switch turned on and not
 * saved, which opens its settings grid: there a screen-reader-only span
 * escaped an unpositioned scroll region and slid the app up over a blank
 * strip, which a 720px window hides.
 *
 * Prerequisites:
 * - Local dev server (auto-started by Playwright config)
 */

/**
 * Every break on the page the spec measures: where its text sits, and the
 * page as a whole, which never scrolls the document (only the console's own
 * regions scroll).
 */
async function pageBreaks(page: Page): Promise<string[]> {
  return [...(await placementBreaks(page)), ...(await documentScrollBreaks(page))];
}

/** AI grading's switch on the Quality tab; turned on, it opens the settings grid. */
const GRADING_SWITCH = "Grade this agent\u2019s runs with an AI judge";

test.describe("KIT-15 the console's pages keep text off borders and apart", () => {
  test("the dashboard", async ({ page }) => {
    await page.goto("/dashboard");
    await expect(page.getByLabel("Platform dashboard")).toBeVisible({ timeout: 15_000 });
    await settled(page);
    expect(await pageBreaks(page)).toEqual([]);
  });

  test("the Library's agents", async ({ page }) => {
    await page.goto("/library/agents");
    await expect(page.getByLabel("Agent workbench")).toBeVisible({ timeout: 15_000 });
    await settled(page);
    expect(await pageBreaks(page)).toEqual([]);
  });

  test("the agent breadcrumb clears the sidebar button on a phone", async ({ page, stigmerClient }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const agent = await createTestAgent(stigmerClient);
    try {
      await page.goto(`/library/agents/${agent.org}/${agent.slug}`);
      await expect(page.getByRole("button", { name: "Start session" })).toBeVisible({ timeout: 15_000 });
      await settled(page);
      const button = page.getByRole("button", { name: "Open sidebar" });
      const breadcrumb = page.getByRole("navigation", { name: "Breadcrumb" });
      await expect(button).toBeVisible();
      await expect(breadcrumb).toBeVisible();
      const bottom = await button.evaluate((el) => el.getBoundingClientRect().bottom);
      expect(await breadcrumb.evaluate((el) => el.getBoundingClientRect().top)).toBeGreaterThan(bottom);
    } finally {
      await agent.cleanup();
    }
  });

  test("an agent's page and each of its tabs", async ({ page, stigmerClient }) => {
    const agent = await createTestAgent(stigmerClient);
    try {
      await page.goto(`/library/agents/${agent.org}/${agent.slug}`);
      await expect(page.getByRole("button", { name: "Start session" })).toBeVisible({ timeout: 15_000 });
      const tabs = page.getByRole("tablist").first().getByRole("tab");
      const names = await tabs.allTextContents();
      expect(names, "the agent's page shows no tabs").not.toEqual([]);
      expect(names.some((name) => name.startsWith("Quality")), "the agent's page has no Quality tab").toBe(true);

      const failures: string[] = [];
      for (let index = 0; index < names.length; index += 1) {
        await tabs.nth(index).click();
        await settled(page);
        for (const found of await pageBreaks(page)) failures.push(`${names[index]}: ${found}`);
      }
      expect(failures).toEqual([]);
    } finally {
      await agent.cleanup();
    }
  });

  test("an agent's tabs in a short window, AI grading turned on", async ({ page, stigmerClient }) => {
    await page.setViewportSize({ width: 1440, height: 600 });
    const agent = await createTestAgent(stigmerClient);
    try {
      await page.goto(`/library/agents/${agent.org}/${agent.slug}`);
      await expect(page.getByRole("button", { name: "Start session" })).toBeVisible({ timeout: 15_000 });
      const tabs = page.getByRole("tablist").first().getByRole("tab");
      const names = await tabs.allTextContents();
      expect(names.some((name) => name.startsWith("Quality")), "the agent's page has no Quality tab").toBe(true);

      const failures: string[] = [];
      for (let index = 0; index < names.length; index += 1) {
        await tabs.nth(index).click();
        await settled(page);
        if (names[index]?.startsWith("Quality") === true) {
          // On in the page only: no grading rule is saved, so no judge model or key is needed.
          const grading = page.getByRole("switch", { name: GRADING_SWITCH });
          await grading.click();
          await expect(grading).toBeChecked();
          await expect(page.getByText("How often")).toBeVisible();
          await settled(page);
        }
        for (const found of await pageBreaks(page)) failures.push(`${names[index]}: ${found}`);
      }
      expect(failures).toEqual([]);
    } finally {
      await agent.cleanup();
    }
  });

  test("the marketplace", async ({ page }) => {
    await page.goto("/marketplace");
    await expect(page.getByLabel("Search plugins")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("list", { name: "Plugins" })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("status").filter({ hasText: /^Reading / })).toHaveCount(0);
    expect(await pageBreaks(page)).toEqual([]);
  });

  // Every page is read before the case judges, so one page's breaks never
  // hide another's.
  test("every settings page the navigation links", async ({ page, stigmerClient }) => {
    const { nav, hrefs } = await openSettingsPages(page, stigmerClient);
    test.setTimeout(30_000 + hrefs.length * PAGE_BUDGET_MS);

    const failures: string[] = [];
    for (const href of hrefs) {
      await openSettingsPage(page, nav, href);
      for (const found of await pageBreaks(page)) failures.push(`${href}: ${found}`);
    }
    expect(failures).toEqual([]);
  });
});
