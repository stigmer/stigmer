import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";

export async function assertNoErrorBoundary(page: Page): Promise<void> {
  await expect(page.getByText("Something went wrong")).toHaveCount(0);
}

export async function waitForPageReady(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle");
  await assertNoErrorBoundary(page);
}
