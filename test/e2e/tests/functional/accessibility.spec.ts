import AxeBuilder from "@axe-core/playwright";
import { AXE_TAGS, describeViolations, judgeAxe } from "@stigmer/test-support/axe-policy";
import { test, expect } from "../../fixtures";
import { createTestAgent } from "../../fixtures/seed-helpers";
import { PAGE_BUDGET_MS, openSettingsPage, openSettingsPages } from "../../helpers/console-pages";
import { openLauncherForChat } from "../../helpers/session";

/**
 * Accessibility tests.
 *
 * Runs axe-core WCAG 2.0 AA audits on key pages (the launcher, the
 * dashboard, the Library, an agent's page, the marketplace, and every
 * settings page the open-source owner's settings navigation links) and
 * verifies keyboard navigation on critical interactive surfaces.
 *
 * The policy is test/support's `axe-policy`, the one the kit's gallery
 * (test/visual) audits with: critical and serious violations fail, contrast
 * included; moderate and minor ones pass.
 *
 * Prerequisites:
 * - Local dev server (auto-started by Playwright config)
 */

async function runAxeAudit(page: import("@playwright/test").Page) {
  expect(await axeFailures(page), "axe violations").toBe("");
}

/** The page's critical and serious violations, described; empty when it passes. */
async function axeFailures(page: import("@playwright/test").Page): Promise<string> {
  const results = await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze();
  const { failing } = judgeAxe(results.violations);
  return failing.length === 0 ? "" : describeViolations(failing);
}

test.describe("Accessibility audits", () => {
  test("home page passes axe-core audit", async ({ page }) => {
    await page.goto("/");

    await expect(page.locator("h1").first()).toBeVisible({ timeout: 15_000 });

    await runAxeAudit(page);
  });

  test("dashboard passes axe-core audit", async ({ page }) => {
    await page.goto("/dashboard");

    await expect(page.getByLabel("Platform dashboard")).toBeVisible({
      timeout: 15_000,
    });

    await runAxeAudit(page);
  });

  test("library agents page passes axe-core audit", async ({ page }) => {
    await page.goto("/library/agents");

    await expect(page.getByLabel("Agent workbench")).toBeVisible({
      timeout: 15_000,
    });

    await runAxeAudit(page);
  });

  test("settings page passes axe-core audit", async ({ page }) => {
    await page.goto("/settings");

    await expect(page.getByRole("navigation", { name: "Settings", exact: true })).toBeVisible({
      timeout: 15_000,
    });

    await runAxeAudit(page);
  });

  test("an agent's page passes axe-core audit", async ({ page, stigmerClient }) => {
    const agent = await createTestAgent(stigmerClient);
    try {
      await page.goto(`/library/agents/${agent.org}/${agent.slug}`);
      await expect(page.getByRole("button", { name: "Start session" })).toBeVisible({ timeout: 15_000 });
      await page.waitForLoadState("networkidle");

      await runAxeAudit(page);
    } finally {
      await agent.cleanup();
    }
  });

  test("marketplace passes axe-core audit", async ({ page }) => {
    await page.goto("/marketplace");

    await expect(page.getByLabel("Search plugins")).toBeVisible({ timeout: 15_000 });
    // The grid (its Upload tile first, for an admin) once the sources are
    // read; the catalogue's reads keep the network busy, so idle is no signal.
    await expect(page.getByRole("list", { name: "Plugins" })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("status").filter({ hasText: /^Reading / })).toHaveCount(0);

    await runAxeAudit(page);
  });

  // The pages are the ones the settings navigation links for this person on
  // this edition (helpers/console-pages.ts). Every page is audited before
  // the case judges, so one page's violations never hide another's.
  test("every settings page the navigation links passes axe-core audit", async ({ page, stigmerClient }) => {
    const { nav, hrefs } = await openSettingsPages(page, stigmerClient);
    // One case opens every page: its budget grows with the pages, which on
    // CI take about three seconds each while the dev server compiles them.
    test.setTimeout(30_000 + hrefs.length * PAGE_BUDGET_MS);

    const failures: string[] = [];
    for (const href of hrefs) {
      await openSettingsPage(page, nav, href);
      const report = await axeFailures(page);
      if (report !== "") failures.push(`${href}\n${report}`);
    }
    expect(failures, `settings pages with violations:\n${failures.join("\n\n")}`).toEqual([]);
  });
});

test.describe("Keyboard navigation", () => {
  test("the top bar's areas are keyboard-accessible", async ({ page }) => {
    await page.goto("/");

    const areas = page.getByRole("navigation", { name: "Main navigation" });
    await expect(areas).toBeVisible({ timeout: 15_000 });

    const homeLink = areas.getByRole("link", { name: "Home", exact: true });
    await expect(homeLink).toBeVisible();

    await homeLink.focus();
    await expect(homeLink).toBeFocused();
  });

  test("session composer textarea is focusable and supports keyboard input", async ({
    page,
  }) => {
    // An organization where nothing has run opens on the first question;
    // this case is about the composer, so it goes on to plain chat.
    await openLauncherForChat(page);
    const composerForm = page.getByRole("form", { name: "Start a new session" });
    await expect(composerForm).toBeVisible({ timeout: 15_000 });

    const textarea = composerForm.getByRole("textbox", {
      name: "Describe what you need help with…",
    });
    await expect(textarea).toBeVisible();

    await textarea.focus();
    await expect(textarea).toBeFocused();

    await textarea.fill("test line one");
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.type("test line two");

    const value = await textarea.inputValue();
    expect(value).toContain("\n");
  });
});

test.describe("Landmark verification", () => {
  test("page has required landmarks", async ({ page }) => {
    await page.goto("/");

    await expect(page.locator("h1").first()).toBeVisible({ timeout: 15_000 });

    const mainElements = page.locator("main");
    await expect(mainElements.first()).toBeVisible();

    const navElements = page.locator("nav");
    const navCount = await navElements.count();
    expect(navCount).toBeGreaterThanOrEqual(1);

    await expect(page.getByLabel("Main navigation")).toBeVisible();
  });
});
