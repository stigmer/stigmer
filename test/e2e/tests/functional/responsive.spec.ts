import { test, expect } from "@playwright/test";

/**
 * Responsive layout tests.
 *
 * The console's top bar holds the areas in a row from 1024px up (Tailwind
 * `lg`), and below that folds them into the "Areas" menu after the
 * organization: a sheet of the areas under the bar, closed by Escape, by a
 * press outside or by going to an area. Nothing about it is remembered.
 *
 * Prerequisites:
 * - Local dev server (auto-started by Playwright config)
 */

const AREAS = ["Home", "Conversations", "Library", "Models", "Marketplace", "Settings"];

test.describe("Responsive: phone viewport", () => {
  test.use({ viewport: { width: 375, height: 667 } });

  test("the areas fold into the Areas menu", async ({ page }) => {
    await page.goto("/");

    await expect(page.getByRole("button", { name: "Areas" })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeHidden();
  });

  test("the Areas menu lists every area and goes to the one pressed", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Areas" }).click({ timeout: 15_000 });

    const menu = page.getByRole("menu");
    await expect(menu).toBeVisible();
    for (const area of AREAS) await expect(menu.getByRole("menuitem", { name: area, exact: true })).toBeVisible();

    await menu.getByRole("menuitem", { name: "Library", exact: true }).click();
    await page.waitForURL("**/library");
    await expect(menu).toBeHidden();
  });

  test("Escape closes the Areas menu and gives the focus back to its button", async ({ page }) => {
    await page.goto("/");
    const button = page.getByRole("button", { name: "Areas" });
    await button.click({ timeout: 15_000 });
    await expect(page.getByRole("menu")).toBeVisible();

    await page.keyboard.press("Escape");

    await expect(page.getByRole("menu")).toBeHidden();
    await expect(button).toBeFocused();
  });
});

test.describe("Responsive: desktop viewport", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("the areas sit in the bar, the current one marked, with no menu", async ({ page }) => {
    await page.goto("/library");

    const areas = page.getByRole("navigation", { name: "Main navigation" });
    await expect(areas).toBeVisible({ timeout: 15_000 });
    for (const area of AREAS) await expect(areas.getByRole("link", { name: area, exact: true })).toBeVisible();
    await expect(areas.getByRole("link", { name: "Library", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("button", { name: "Areas" })).toBeHidden();
  });
});
