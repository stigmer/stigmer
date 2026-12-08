// The kit's conversation timeline as the tests read a tool call from it: one
// reader of the kit's markup for every suite that proves a call from the
// chat itself, never from the model's words. The first-hour journey
// (test/e2e/helpers/first-hour/steps.ts) and the coding-agent door walk
// (test/install/coding-agent-door.mjs) both read it.
//
// A finished turn that used tools leads its work with one line, "How it got
// there: used N tool(s)", a button that opens the turn's calls. Each call is
// a row (`data-cursor-target="tool-call-row"`) that opens to what the call
// took and what it returned. Only `result` is the tool's own answer (the
// input may hold the same words), shown two ways
// (sdk/react/src/run/McpToolDetail.tsx): a short answer as the term `result`
// in the call's list, a longer one under a `result` label as a block, which
// shows its first lines until "Show all N lines" opens it.
//
// Playwright's Page and Locator are taken by structure (TimelineScope,
// TimelineLocator), so this module imports nothing and bare node loads it
// with its type stripping, as the install layer loads test/support.

/** The part of a Playwright Locator the timeline's reads use. */
export interface TimelineLocator {
  locator(selector: string): TimelineLocator;
  getByRole(role: "button", options?: { name?: string | RegExp }): TimelineLocator;
  filter(options: { hasText: string | RegExp }): TimelineLocator;
  first(): TimelineLocator;
  last(): TimelineLocator;
  nth(index: number): TimelineLocator;
  count(): Promise<number>;
  click(options?: { timeout?: number }): Promise<void>;
  getAttribute(name: string): Promise<string | null>;
  textContent(): Promise<string | null>;
  waitFor(options?: { state?: "visible"; timeout?: number }): Promise<void>;
}

/** A page or a part of one: what the reads start from. */
export interface TimelineScope {
  locator(selector: string): TimelineLocator;
  getByRole(role: "button", options?: { name?: string | RegExp }): TimelineLocator;
}

/** The marker every tool-call row of the timeline carries. */
export const TOOL_CALL_ROW = '[data-cursor-target="tool-call-row"]';

/** The accessible name of the line a finished turn that used tools leads with. */
export const TURN_SUMMARY = /^How it got there: used/;

/** Every tool-call row in `scope`. */
export function toolCallRows(scope: TimelineScope): TimelineLocator {
  return scope.locator(TOOL_CALL_ROW);
}

/** The last finished turn's summary line, which opens its calls. */
export function turnSummary(scope: TimelineScope): TimelineLocator {
  return scope.getByRole("button", { name: TURN_SUMMARY }).last();
}

/**
 * What follows `result` in an opened row, either way the kit shows it: the
 * definition after the term, or the block after the label.
 */
export const CALL_RESULT =
  'xpath=.//dt[normalize-space(.)="result"]/following-sibling::*[1] | .//span[normalize-space(.)="result"]/following-sibling::*[1]';

/** The control that opens a long result's block whole ("Show all 16 lines"). */
export const SHOW_ALL = /^Show all \d+ lines$/;

/** In an opened row, what the call returned. */
export function callResult(row: TimelineLocator): TimelineLocator {
  return row.locator(CALL_RESULT).first();
}

/**
 * Waits for the last turn to finish having used a tool, opens its calls,
 * opens each row in turn and returns what each call returned, whole, in the
 * timeline's order. A long answer is shown formatted, so a caller matching
 * JSON reads it without its whitespace. `timeoutMs` bounds the wait for the turn; each click
 * and read is bounded by `stepMs`.
 */
export async function openedCallResults(scope: TimelineScope, { timeoutMs = 120_000, stepMs = 30_000 } = {}): Promise<string[]> {
  const summary = turnSummary(scope);
  await summary.waitFor({ state: "visible", timeout: timeoutMs });
  if ((await summary.getAttribute("aria-expanded")) !== "true") await summary.click({ timeout: stepMs });
  const rows = toolCallRows(scope);
  await rows.first().waitFor({ state: "visible", timeout: stepMs });
  const results: string[] = [];
  const count = await rows.count();
  for (let i = 0; i < count; i++) {
    const row = rows.nth(i);
    await row.click({ timeout: stepMs });
    const result = callResult(row);
    await result.waitFor({ state: "visible", timeout: stepMs });
    const showAll = row.getByRole("button", { name: SHOW_ALL });
    if ((await showAll.count()) > 0) await showAll.first().click({ timeout: stepMs });
    results.push((await result.textContent()) ?? "");
  }
  return results;
}
