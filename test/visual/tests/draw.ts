// How a scene is drawn for a picture, shared by the gallery's screenshots
// (gallery.spec.ts) and the pictures the site shows (shown.spec.ts), so a
// shown picture is drawn exactly as its scene's approved screenshot is.
//
// A scene is drawn at the scenario catalogue's clock, so no duration moves
// (one reached by time passing is held ten seconds past it, then run on by its
// `elapse`), drawn from a fixed random seed, as from a fixed clock, so a
// value the kit generates (a WhatsApp app's verify token) reads the same on
// every run,
// with every request off the machine refused, and pictured once its calls
// have settled, the page's own requests (a part's code loaded on demand
// after a send, a font) have stopped, its fonts have loaded, and what it
// has drawn has stopped moving. A scene reached by acts (a
// click that opens it, a form a docs page fills) is pictured, and audited,
// after them, settled after each.
import type { Locator, Page } from "@playwright/test";
import { SCENARIO_CLOCK } from "@stigmer/react-sdk/test";
import { sceneUrl, type Act, type Mode, type Scene } from "../src/catalog.ts";

/** The shortest step an `elapse` runs the page's clock in. */
const ELAPSE_STEP_MS = 1_000;

/** The most steps an `elapse` takes: a long one runs in longer steps, so it fits a test's time. */
const ELAPSE_STEPS = 25;

/** The real time given between two steps, for the requests a step's timers open to be answered. */
const ELAPSE_SETTLE_MS = 50;

/** How a caller wants a scene drawn beyond its catalogue entry. */
export interface DrawOptions {
  /** Grow the viewport until nothing scrolls, for a scene the catalogue pictures whole. */
  readonly whole?: boolean;
}

/** Draws `scene` in `mode` in a viewport of `size` (as tall as the page for a `tall` scene), settled: its calls answered, its fonts loaded, opened if it opens, and grown whole if asked. */
export async function draw(
  page: Page,
  scene: Scene,
  mode: Mode,
  size: { readonly width: number; readonly height: number },
  options: DrawOptions = {},
): Promise<void> {
  // The page reads no network: a request for anything but the gallery itself
  // (a publisher's avatar a marketplace card shows) fails at once, so the
  // part falls back the same way on every machine instead of drawing
  // whatever the network returned.
  await page.route(
    (url) => url.hostname !== "localhost" && url.hostname !== "127.0.0.1",
    (route) => route.abort("blockedbyclient"),
  );
  await seedRandom(page);
  await keepFrames(page);
  if (scene.elapse === undefined) await page.clock.setFixedTime(new Date(SCENARIO_CLOCK));
  else await page.clock.install({ time: new Date(SCENARIO_CLOCK) });
  await page.setViewportSize(size);
  countRequests(page);
  await page.goto(sceneUrl(scene.id, mode));
  await settled(page);
  if (scene.elapse !== undefined) {
    // Held ten seconds past the catalogue's clock, so what the load took
    // never shows; then run on, firing each timer due, and fixed there with
    // timers running again, as the other scenes are drawn (the audit waits
    // on its own).
    const held = Date.parse(SCENARIO_CLOCK) + 10_000;
    await page.clock.pauseAt(new Date(held));
    // In steps of a second or more (at most ELAPSE_STEPS of them), with the page's own requests answered between
    // them: a timer the run fires can open a real request (a silent
    // follow's reconnect), whose own timer must then start inside the run
    // (#3176). One jump would end before that request opened.
    const step = Math.max(ELAPSE_STEP_MS, Math.ceil(scene.elapse / ELAPSE_STEPS));
    for (let ran = 0; ran < scene.elapse; ran += step) {
      await page.clock.runFor(Math.min(step, scene.elapse - ran));
      await page.waitForTimeout(ELAPSE_SETTLE_MS);
    }
    await page.clock.resume();
    await page.clock.setFixedTime(new Date(held + scene.elapse));
    // A running time ticks once a second: past one tick, every timer on the
    // page shows the fixed time, so a picture or a read never catches the
    // second before.
    await page.waitForTimeout(1_100);
    await settled(page);
  }
  if (scene.tall === true) {
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    if (height > size.height) {
      await page.setViewportSize({ width: size.width, height });
      await settled(page);
    }
  }
  const acts = [scene.opens ?? []].flat();
  for (const act of acts) {
    await perform(page, act);
    await settled(page);
  }
  // The pointer leaves what it pressed, as a reader's hand does: a picture
  // shows the part at rest, never the hover shade of the last click. A
  // last act that hovers keeps it there: the hover is what is pictured.
  const last = acts.at(-1);
  if (acts.length > 0 && !(typeof last === "object" && "hover" in last)) {
    await page.mouse.move(0, 0);
    await settled(page);
  }
  if (options.whole === true && scene.whole === true) await growWhole(page, size);
}

/** The seed every drawn page's random values start from, on every load. */
const RANDOM_SEED = 0x5713_6e72;

/** The pages whose random values are already seeded: an init script runs on every load, so it is added once. */
const SEEDED = new WeakSet<Page>();

/**
 * Seeds the page's random values: `crypto.getRandomValues` fills from a
 * small generator started at RANDOM_SEED on every load, and
 * `crypto.randomUUID` builds a version-4 id from the same bytes, the two
 * ways the kit generates a value it draws. `Math.random` is left alone: the
 * kit's one use is a reconnect's jitter, a timing the fixed clock already
 * holds, not a value on screen. The values are random enough for a picture
 * and for nothing else; the suite never draws a secret.
 */
async function seedRandom(page: Page): Promise<void> {
  if (SEEDED.has(page)) return;
  SEEDED.add(page);
  await page.addInitScript((seed: number) => {
    // mulberry32: four bytes a step from a 32-bit state.
    let state = seed >>> 0;
    const nextWord = (): number => {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return (t ^ (t >>> 14)) >>> 0;
    };
    const fill = (bytes: Uint8Array): void => {
      for (let i = 0; i < bytes.length; i += 1) bytes[i] = nextWord() & 0xff;
    };
    const getRandomValues = <T extends ArrayBufferView | null>(array: T): T => {
      if (array !== null) fill(new Uint8Array(array.buffer, array.byteOffset, array.byteLength));
      return array;
    };
    const randomUUID = (): `${string}-${string}-${string}-${string}-${string}` => {
      const bytes = new Uint8Array(16);
      fill(bytes);
      bytes[6] = (bytes[6]! & 0x0f) | 0x40;
      bytes[8] = (bytes[8]! & 0x3f) | 0x80;
      const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    };
    Object.defineProperty(crypto, "getRandomValues", { value: getRandomValues, configurable: true });
    Object.defineProperty(crypto, "randomUUID", { value: randomUUID, configurable: true });
  }, RANDOM_SEED);
}

/** What a scrolling region may hide and still count as whole, in CSS pixels. */
const HIDDEN_SLOP = 4;

/** The most rounds a page is grown: a thread that grows as it is given room settles in two. */
const GROW_ROUNDS = 4;

/** How far the viewport is stretched to find the regions that grow with it. */
const PROBE_PX = 1_000;

/** Each scrolling region on the page (`overflow-y` auto or scroll), by a mark it keeps between readings: its box's height and what it hides. */
async function scrollingRegions(page: Page): Promise<Record<string, { readonly box: number; readonly hidden: number }>> {
  return page.evaluate(() => {
    const regions: Record<string, { box: number; hidden: number }> = {};
    let next = document.querySelectorAll("[data-whole-region]").length;
    for (const element of document.querySelectorAll<HTMLElement>("*")) {
      const overflow = getComputedStyle(element).overflowY;
      if (overflow !== "auto" && overflow !== "scroll") continue;
      element.dataset["wholeRegion"] ??= String(next++);
      regions[element.dataset["wholeRegion"]] = { box: element.clientHeight, hidden: element.scrollHeight - element.clientHeight };
    }
    return regions;
  });
}

/**
 * Grows the viewport until no region that follows the page's height
 * scrolls. The regions that follow it are found first, by stretching the
 * viewport once and seeing whose box grew: the session's thread, a page
 * under the console's frame. A region that keeps its own height (a capped
 * list, an opened picker) or clips without scrolling (a truncated line) is
 * drawn as the page draws it, and never decides the growth. Then, round by
 * round, the viewport grows by the most any following region hides. The
 * width stays the scene's.
 */
async function growWhole(page: Page, size: { readonly width: number; readonly height: number }): Promise<void> {
  const before = await scrollingRegions(page);
  await page.setViewportSize({ width: size.width, height: size.height + PROBE_PX });
  await settled(page);
  const stretched = await scrollingRegions(page);
  const following = Object.keys(before).filter((id) => (stretched[id]?.box ?? 0) > before[id]!.box);
  let height = size.height;
  await page.setViewportSize({ width: size.width, height });
  await settled(page);
  for (let round = 0; round < GROW_ROUNDS; round += 1) {
    const regions = await scrollingRegions(page);
    const hidden = Math.max(0, ...following.map((id) => regions[id]?.hidden ?? 0));
    // A region hiding a few pixels (a focus ring's room, a rounding) hides
    // no content.
    if (hidden <= HIDDEN_SLOP) return;
    height += hidden;
    await page.setViewportSize({ width: size.width, height });
    await settled(page);
  }
  throw new Error(`still scrolling after ${GROW_ROUNDS} rounds of growing to ${height}px`);
}

/** Performs one act as a reader would: presses a control by its role and name, or types into a field by its label. */
async function perform(page: Page, act: Act): Promise<void> {
  if (typeof act === "string") await page.getByRole("button", { name: act }).click();
  else if ("press" in act) {
    const control = page.getByRole(act.role, { name: act.press, exact: act.exact });
    await (await pressTarget(page, act.first === true ? control.first() : control)).click();
  }
  else if ("see" in act) await page.getByText(act.see).first().waitFor({ state: "visible" });
  else if ("gone" in act) await page.getByText(act.gone, { exact: true }).first().waitFor({ state: "detached" });
  else if ("hover" in act) await page.getByRole(act.role, { name: act.hover }).last().hover();
  else if (act.whole === true) {
    // Everything selected by the editor's own select-all, then replaced as typed.
    await page.getByLabel(act.fill, { exact: act.exact }).click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.insertText(act.with);
  } else await page.getByLabel(act.fill, { exact: act.exact }).fill(act.with);
}

/**
 * Where a reader presses `control`: on the control, or, for a radio or
 * checkbox the kit draws as its label (the input visually hidden, one pixel
 * square, inside the label that wraps it), on that label, which is what
 * takes the click.
 */
async function pressTarget(page: Page, control: Locator): Promise<Locator> {
  const box = await control.boundingBox();
  if (box !== null && box.width <= 1 && box.height <= 1) return page.locator("label").filter({ has: control });
  return control;
}

/** The page's own requests: how many are in flight, and when the count last moved (the spec's clock, not the page's). */
interface PageRequests {
  inFlight: number;
  lastMoved: number;
}

/** Each drawn page's request count, kept from its first draw. */
const REQUESTS = new WeakMap<Page, PageRequests>();

/** How long the page's own requests stay still before it counts as settled: the fake server's quiet window. */
const REQUESTS_QUIET_MS = 250;

/** How long a scene may take to settle before the draw gives up and says so. */
const SETTLE_LIMIT_MS = 30_000;

/**
 * Counts the page's own requests from the spec's side. The fake server
 * counts the client's calls, but a part whose code loads on demand (a
 * refusal's notice, imported after the send) is a module request the
 * client never sees; Playwright's `networkidle` would not do either, since
 * it is reached once at load and not looked at again after an act. A
 * refused request (one off the machine) ends as failed, so it is counted
 * out as well.
 */
function countRequests(page: Page): void {
  if (REQUESTS.has(page)) return;
  const state: PageRequests = { inFlight: 0, lastMoved: Date.now() };
  REQUESTS.set(page, state);
  const done = (): void => {
    state.inFlight = Math.max(0, state.inFlight - 1);
    state.lastMoved = Date.now();
  };
  page.on("request", () => {
    state.inFlight += 1;
    state.lastMoved = Date.now();
  });
  page.on("requestfinished", done);
  page.on("requestfailed", done);
}

/**
 * Waits until the scene has settled: the client's calls quiet (the fake
 * server's `idle`) and the page's own requests quiet for the same window,
 * both at once, since a module loaded late may start a call and a call
 * answered may load a module. Then its fonts, and then its layout
 * ({@link still}); a layout that moved may have started a call, so the
 * round starts over until one finds all of them at rest.
 */
async function settled(page: Page): Promise<void> {
  const requests = REQUESTS.get(page);
  const deadline = Date.now() + SETTLE_LIMIT_MS;
  for (;;) {
    await page.waitForFunction(() => window.gallery?.idle === true);
    const quiet = requests === undefined || (requests.inFlight === 0 && Date.now() - requests.lastMoved >= REQUESTS_QUIET_MS);
    if (quiet && (await page.evaluate(() => window.gallery?.idle === true))) {
      await page.evaluate(async () => {
        await document.fonts.ready;
      });
      if (await still(page)) break;
    }
    if (Date.now() > deadline) throw new Error(`the page had not settled after ${SETTLE_LIMIT_MS}ms: ${requests?.inFlight ?? 0} requests in flight, or a layout that keeps moving`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/**
 * Whether the page's layout is at rest: the page's height and every
 * scrolling region's position, height and content height read the same
 * before and after the browser has drawn it twice.
 *
 * The kit answers a resize late: a thread that follows its latest message
 * hears of its pane's or its content's new height from a `ResizeObserver`,
 * which the browser calls only while it draws a frame, and scrolls from the
 * next `requestAnimationFrame`. So a viewport stretched and put back with no
 * frame drawn in between ({@link growWhole}'s probe) is never heard of, and
 * the thread stays where the taller pane clamped it, short of its end
 * (#3939); and a picture taken as a part opens is taken before the thread
 * has followed it.
 *
 * The wait is on the browser's own frames ({@link keepFrames}), since the
 * page's `requestAnimationFrame` is the suite's clock's, a timer that says
 * nothing of what was drawn: two frames, the second one's callback running
 * once the first is drawn whole, its observers called; then one of the
 * page's own, queued behind the scroll those observers asked for; then a
 * frame for what that scroll moved. The page's own never comes while the
 * clock is paused, so a scene is settled only while its clock runs.
 */
async function still(page: Page): Promise<boolean> {
  return page.evaluate(async () => {
    const read = (): string => {
      const layout: number[] = [document.documentElement.scrollHeight];
      for (const element of document.querySelectorAll<HTMLElement>("*")) {
        const overflow = getComputedStyle(element).overflowY;
        if (overflow !== "auto" && overflow !== "scroll") continue;
        layout.push(element.scrollTop, element.clientHeight, element.scrollHeight);
      }
      return layout.join(" ");
    };
    const drawn = window.galleryFrame;
    if (drawn === undefined) throw new Error("the browser's own requestAnimationFrame was not kept before the clock replaced it");
    const frame = (): Promise<void> => new Promise((resolve) => drawn(() => resolve()));
    const before = read();
    await frame();
    await frame();
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    await frame();
    return read() === before;
  });
}

declare global {
  interface Window {
    /** The browser's own `requestAnimationFrame`, kept by {@link keepFrames}. */
    galleryFrame?: (callback: FrameRequestCallback) => number;
  }
}

/** The pages that already keep the browser's frames: an init script runs on every load, so it is added once. */
const FRAMES_KEPT = new WeakSet<Page>();

/**
 * Keeps the browser's own `requestAnimationFrame` as `window.galleryFrame`
 * on every load, for {@link still}. It must be asked for before the page's
 * clock is set: init scripts run in the order they were added, and the
 * clock's replaces `requestAnimationFrame` with a timer on its own time.
 */
async function keepFrames(page: Page): Promise<void> {
  if (FRAMES_KEPT.has(page)) return;
  FRAMES_KEPT.add(page);
  await page.addInitScript(() => {
    window.galleryFrame = window.requestAnimationFrame.bind(window);
  });
}
