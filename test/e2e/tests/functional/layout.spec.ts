import { auditTextPlacement, type PlacementBreak } from "@stigmer/test-support/layout-audit";
import type { Page } from "@playwright/test";
import { test, expect } from "../../fixtures";
import { createTestAgent } from "../../fixtures/seed-helpers";
import { PAGE_BUDGET_MS, openSettingsPage, openSettingsPages, settled } from "../../helpers/console-pages";

/**
 * The console's own pages, read for text placement: no text line or control
 * closer than 12px to the side of the bordered box it sits in (8px above or
 * below), and no text drawn over other text without something opaque
 * between them. The kit's gallery (test/visual) holds the same two rules
 * over every drawn state; this holds them where the console composes the
 * kit, on the dashboard, the Library, an agent's page and each of its tabs,
 * the marketplace and every settings page the navigation links.
 *
 * The rules are test/support's `layout-audit`, run in the page; the gallery's
 * three older rules (type scale, step rhythm, spacing tokens) stay the
 * gallery's, with its pending list.
 *
 * Prerequisites:
 * - Local dev server (auto-started by Playwright config)
 */

/** The page's placement breaks, one per line. */
async function placementBreaks(page: Page): Promise<string[]> {
  const found: readonly PlacementBreak[] = await page.evaluate(auditTextPlacement, "body");
  return found.map((one) => `${one.rule} ${one.where}: ${one.detail}`);
}

test.describe("KIT-15 the console's pages keep text off borders and apart", () => {
  test("the dashboard", async ({ page }) => {
    await page.goto("/dashboard");
    await expect(page.getByLabel("Platform dashboard")).toBeVisible({ timeout: 15_000 });
    await settled(page);
    expect(await placementBreaks(page)).toEqual([]);
  });

  test("the Library's agents", async ({ page }) => {
    await page.goto("/library/agents");
    await expect(page.getByLabel("Agent workbench")).toBeVisible({ timeout: 15_000 });
    await settled(page);
    expect(await placementBreaks(page)).toEqual([]);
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
        for (const found of await placementBreaks(page)) failures.push(`${names[index]}: ${found}`);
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
    expect(await placementBreaks(page)).toEqual([]);
  });

  // Every page is read before the case judges, so one page's breaks never
  // hide another's.
  test("every settings page the navigation links", async ({ page, stigmerClient }) => {
    const { nav, hrefs } = await openSettingsPages(page, stigmerClient);
    test.setTimeout(30_000 + hrefs.length * PAGE_BUDGET_MS);

    const failures: string[] = [];
    for (const href of hrefs) {
      await openSettingsPage(page, nav, href);
      for (const found of await placementBreaks(page)) failures.push(`${href}: ${found}`);
    }
    expect(failures).toEqual([]);
  });
});
