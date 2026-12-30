/**
 * The console pages the page-wide audits walk, and the wait that lets each
 * finish drawing first: shared by the accessibility spec (axe) and the
 * layout spec (text off borders and apart), so both read the same pages
 * the same way.
 *
 * The settings pages are the ones the settings navigation links for this
 * person on this edition, read from the navigation itself, so a page added
 * to it is walked without anyone listing it here. Each is opened from its
 * link, as a person moves between them: a full load per page raced the dev
 * server's compile of the next route.
 */
import { expect, type Locator, type Page } from "@playwright/test";
import type { Stigmer } from "@stigmer/client";
import { ensureOrg } from "../fixtures/seed-helpers";

/** How long a page goes with no request in flight before it counts as settled. */
export const QUIET_MS = 500;

/** The time one settings page may take to open, settle and be audited. */
export const PAGE_BUDGET_MS = 10_000;

/**
 * Resolves once the page has settled after a move within the app: no region
 * still marked busy, and no request in flight for QUIET_MS. A client-side
 * move has no load event to wait for, and an audit taken while a page's own
 * reads are out judges whatever has drawn so far.
 */
export async function settled(page: Page): Promise<void> {
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 15_000 });
  let inFlight = 0;
  let quietSince = Date.now();
  const begin = () => {
    inFlight += 1;
  };
  const end = () => {
    inFlight -= 1;
    if (inFlight <= 0) quietSince = Date.now();
  };
  page.on("request", begin);
  page.on("requestfinished", end);
  page.on("requestfailed", end);
  try {
    await expect
      .poll(() => inFlight <= 0 && Date.now() - quietSince >= QUIET_MS, { timeout: 15_000, intervals: [100] })
      .toBe(true);
  } finally {
    page.off("request", begin);
    page.off("requestfinished", end);
    page.off("requestfailed", end);
  }
}

/** The settings navigation, opened, and the settings pages it links. */
export interface SettingsPages {
  readonly nav: Locator;
  readonly hrefs: readonly string[];
}

/**
 * Opens settings in the default organization and reads the pages its
 * navigation links. The default organization is the one every spec shares
 * and none deletes: left to choose, the console may land on an organization
 * another spec creates and deletes while this one is still reading its pages.
 */
export async function openSettingsPages(page: Page, client: Stigmer): Promise<SettingsPages> {
  const org = await ensureOrg(client, "default", "Default");
  await page.addInitScript((id) => {
    localStorage.setItem("stigmer:activeOrg", id);
  }, org);
  await page.goto("/settings");
  const nav = page.getByRole("navigation", { name: "Settings", exact: true });
  await expect(nav).toBeVisible({ timeout: 15_000 });
  const links = await nav
    .getByRole("link")
    .evaluateAll((anchors) => [...new Set(anchors.map((anchor) => anchor.getAttribute("href") ?? ""))]);
  const hrefs = links.filter((href) => href.startsWith("/settings/"));
  expect(hrefs.length, "the settings navigation links no settings page").toBeGreaterThan(0);
  return { nav, hrefs };
}

/** Opens one settings page from its link and waits for it to settle. */
export async function openSettingsPage(page: Page, nav: Locator, href: string): Promise<void> {
  await nav.locator(`a[href="${href}"]`).first().click();
  await page.waitForURL(`**${href}`);
  await expect(page.getByRole("region").first(), `${href} shows no section`).toBeVisible({ timeout: 15_000 });
  await settled(page);
}
