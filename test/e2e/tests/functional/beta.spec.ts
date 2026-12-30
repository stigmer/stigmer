import { test, expect, type Locator, type Page, type TestInfo } from "@playwright/test";

/**
 * Stigmer says it is in Beta in the console of every edition. On the
 * trusted-local stack (a laptop's `stigmer up`, where no one signs in), the
 * top bar carries the "Beta" mark at a desk's width, linking the page that
 * says what Beta means in a new tab, its accessible name the whole line. On
 * a phone, where the bar has no room for it, the Areas menu holds it, its
 * row saying the whole line. The OIDC stack's sign-in page says the line
 * before anyone signs in (tests/console-login/sign-in-says-beta.spec.ts).
 */

const BETA_LINE = "Stigmer is in Beta: things may change, and your work is kept. Tell us what breaks.";
const BETA_URL = "https://stigmer.ai/docs/beta";

async function expectBeta(page: Page, testInfo: TestInfo, mark: Locator, width: string): Promise<void> {
  await expect(mark).toBeVisible({ timeout: 15_000 });
  await expect(mark).toHaveAttribute("href", BETA_URL);
  await expect(mark).toHaveAttribute("target", "_blank");
  await testInfo.attach(`beta-${width}`, { body: await page.screenshot(), contentType: "image/png" });
}

test.describe("Stigmer says it is in Beta in the console", () => {
  test("the top bar carries the Beta mark at a desk's width", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    const mark = page.getByRole("banner").getByRole("link", { name: BETA_LINE, exact: true });
    await expectBeta(page, testInfo, mark, "1440");
    await expect(mark).toHaveText("Beta");
  });

  test("the Areas menu says Beta on a phone, its row the whole line", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await page.getByRole("button", { name: "Areas" }).click({ timeout: 15_000 });
    const row = page.getByRole("menu").getByRole("menuitem", { name: BETA_LINE, exact: true });
    await expectBeta(page, testInfo, row, "390");
    await expect(row).toContainText(BETA_LINE);
  });
});
