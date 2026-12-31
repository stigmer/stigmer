/**
 * The console shell's side panel: where Start session, on an agent's page or
 * its row in the agents list, opens the agent beside the page, which keeps
 * its place. One locator, so every spec that drives the panel finds it the
 * same way.
 */
import type { Locator, Page } from "@playwright/test";

/** The side panel: the chat region that holds the panel's Open as a page link. */
export function sidePanel(page: Page): Locator {
  return page.getByRole("region").filter({ has: page.getByRole("link", { name: "Open as a page" }) });
}
