/**
 * Text placement on a page the e2e suite opens: no text line or control
 * closer than 12px to the side of the bordered box it sits in (8px above or
 * below), no text drawn over other text without something opaque between
 * them, and no two neighbours touching (test/support's `auditTextPlacement`,
 * KIT-15).
 *
 * Shared by the layout spec, which walks the console's main pages, and the
 * first-hour journey, which measures every page its steps open, so both read
 * a page the same way. A journey step adds one line, `expectTextPlaced`,
 * after its own assertion has held; a red names the page it measured.
 *
 * `documentScrollBreaks` reads the page as a whole: a console page never
 * scrolls the document, only its own regions (test/support's
 * `auditDocumentScroll`, stigmer#3765). The layout spec runs it on every
 * console page it measures; `expectTextPlaced` does not, because the
 * journey also measures sign-in and host pages, whose documents scroll by
 * design.
 */
import { auditDocumentScroll, auditTextPlacement, type PageBreak, type PlacementBreak } from "@stigmer/test-support/layout-audit";
import { expect, type Page } from "@playwright/test";
import { settled } from "./console-pages";

/** The placement breaks inside `selector` on the page, one per line. */
export async function placementBreaks(page: Page, selector = "body"): Promise<string[]> {
  const found: readonly PlacementBreak[] = await page.evaluate(auditTextPlacement, selector);
  return found.map((one) => `${one.rule} ${one.where}: ${one.detail}`);
}

/**
 * Waits for the page to settle, then expects no placement break inside
 * `selector`. Call it once the step's own assertion holds, so what is
 * measured is the drawn page the step was about.
 */
export async function expectTextPlaced(page: Page, selector = "body"): Promise<void> {
  await settled(page);
  expect(await placementBreaks(page, selector), `text placement on ${page.url()} (${selector})`).toEqual([]);
}

/** The page's own breaks: the document taller than the window, naming the lowest element that escapes. */
export async function documentScrollBreaks(page: Page): Promise<string[]> {
  const found: readonly PageBreak[] = await page.evaluate(auditDocumentScroll);
  return found.map((one) => `${one.rule} ${one.where}: ${one.detail}`);
}
