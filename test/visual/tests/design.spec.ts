// The design facts test: every built screen says what the drawing that
// passed the owner's look says, and every scene keeps the kit's layout
// rules. The gallery's own comparison (gallery.spec.ts) holds the build to
// its approved screenshot; this holds it to the drawing.
//
// A drawing's facts are what the design page exported for it
// (`test/visual/design/<screen>.json`, `design/README.md`): each block's
// words with their type, and each button's name and height. Each drawing
// names the gallery scenes that build it; each scene is drawn whole, in
// light, at its width (tests/draw.ts), and read with the same rules the
// page read the drawing with (tests/design-read.ts). A fact holds when:
// - word: some built block's words hold the drawn words, in their case and
//   as whole words ("find the rounding code" is not "Find the rounding
//   code", and "30s" is not held by "1m 30s");
// - type: a built block whose words are exactly the drawn words has the
//   drawn size, line height and weight (checked only where such a block
//   exists; a word that fails is already reported);
// - quotes: a curly quote or apostrophe and its plain form are one glyph to
//   the comparison, since which one sets a word is typesetting;
// - button: a built button has the drawn name and height, to a pixel.
//
// A fact the drawing invents (a time, a name the scene's data differs in)
// is listed under `sample`; a difference the owner ruled under `ruled`,
// with his reason. Neither is checked. A fact known to fail is listed under
// `pending` with the change that fixes it, and fails here once it holds, so
// its line comes off in that change: the list is the work left between the
// build and its drawings, and they agree when only ruled differences remain.
//
// The layout audit reads every scene of the catalogue, drawn or not, for
// the families of drift no drawing has to name: text off the type scale,
// a paragraph or heading keeping the browser's margin, spacing off the
// scale, and an opened step's body out of its step's column (it starts
// where the step's words start and, under the words alone, ends before
// the step's trail). Its known breaks are listed in `design/layout-pending.json` per
// scene, against the change that fixes them, in the same way. It also reads
// where text sits: no line on its box's border and none drawn over another
// (`auditTextPlacement`, which the console's e2e suite runs too). The audits
// live in `@stigmer/test-support/layout-audit`, which both suites import.
import { appendFileSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { SCENES, WIDTHS, type Scene, type WidthName } from "../src/catalog.ts";
import { auditLayout, auditSteps, auditTextPlacement } from "@stigmer/test-support/layout-audit";
import { readPage, type Reading } from "./design-read.ts";
import { draw } from "./draw.ts";

const DESIGN = fileURLToPath(new URL("../design/", import.meta.url));

/**
 * Where to write what fails, one JSON line per drawing or scene, when set:
 * how the pending lists are drawn up after a new export or a fix
 * (`design/README.md`). The test judges the same either way.
 */
const REPORT = process.env["DESIGN_FACTS_REPORT"];

/** One drawn block's words and type, as the page exported them. */
interface DrawnWord {
  readonly text: string;
  readonly type: readonly [number, number, number];
}

/** One drawing of a screen and the scenes that build it. */
interface Drawing {
  readonly caption: string;
  readonly narrow: boolean;
  readonly built: readonly { readonly scene: string; readonly width: WidthName }[];
  /** Why no scene builds the drawing yet, when none does. */
  readonly unbuilt?: string;
  readonly words: readonly DrawnWord[];
  readonly buttons: readonly { readonly name: string; readonly height: number }[];
  /** Facts the drawing invents (data the scene differs in), with what the scene shows instead. */
  readonly sample: Readonly<Record<string, string>>;
  /** Differences the owner ruled, with his reason. */
  readonly ruled: Readonly<Record<string, string>>;
  /** Facts known to fail, with the change that fixes each. */
  readonly pending: Readonly<Record<string, string>>;
}

/** One screen's facts file. */
interface ScreenFacts {
  readonly screen: string;
  readonly title: string;
  readonly source: string;
  /** The stamp of the reader the page read its drawings with (`scripts/print-design-reader.mjs`). */
  readonly reader?: string;
  /** A later look's screen that replaced this one; its drawings are not built. */
  readonly replacedBy?: string;
  readonly drawings: readonly Drawing[];
}

const SCREENS: readonly (ScreenFacts & { readonly file: string })[] = readdirSync(DESIGN)
  .filter((name) => /^[spg]\d+[a-z]?\.json$/.test(name))
  .sort()
  .map((file) => ({ file, ...(JSON.parse(readFileSync(`${DESIGN}${file}`, "utf8")) as ScreenFacts) }));

/** Each scene's known layout breaks, against the change that fixes them. */
const LAYOUT_PENDING = JSON.parse(readFileSync(`${DESIGN}layout-pending.json`, "utf8")) as Readonly<Record<string, Readonly<Record<string, string>>>>;

function sceneOf(id: string): Scene {
  const scene = SCENES.find((candidate) => candidate.id === id);
  if (scene === undefined) throw new Error(`no scene "${id}" in the catalogue`);
  return scene;
}

/**
 * Collapses a text the way the readers do, and folds typographic quotes and
 * apostrophes to their plain forms: words are facts, and which quote glyph
 * sets them is typesetting ("don't" and "don’t" are one word).
 */
function collapse(text: string): string {
  return text.replace(/\s+/g, " ").trim().replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"');
}

/** Collapses a text and folds its case, for a button's name, whose capital a sentence may differ in. */
function fold(text: string): string {
  return collapse(text).toLowerCase();
}

/** Whether `char` is part of a word: a letter or a digit in any script. */
function wordChar(char: string | undefined): boolean {
  return char !== undefined && /[\p{L}\p{N}]/u.test(char);
}

/**
 * Whether `text` holds `words` as whole words: some occurrence whose ends do
 * not run on into a longer word on either side. Found by index, never by a
 * pattern built from the words.
 */
function holdsWords(text: string, words: string): boolean {
  if (words === "") return true;
  for (let at = text.indexOf(words); at !== -1; at = text.indexOf(words, at + 1)) {
    const before = at === 0 ? undefined : text[at - 1];
    const after = text[at + words.length];
    const startsWord = wordChar(words[0]);
    const endsWord = wordChar(words[words.length - 1]);
    if ((!startsWord || !wordChar(before)) && (!endsWord || !wordChar(after))) return true;
  }
  return false;
}

/** The most readings taken while waiting for two to agree. */
const READINGS = 20;

/**
 * Reads the page with `reader` until two readings a tenth of a second apart
 * agree, as the screenshot comparison waits for two equal frames: a part
 * that replaces its loading state after the page settles is read once it
 * has.
 */
async function steady<T>(page: Page, reader: (selector: string) => T): Promise<T> {
  let last = JSON.stringify(await page.evaluate(reader, "body"));
  for (let round = 0; round < READINGS; round += 1) {
    await page.waitForTimeout(100);
    const next = JSON.stringify(await page.evaluate(reader, "body"));
    if (next === last) return JSON.parse(next) as T;
    last = next;
  }
  throw new Error(`the page kept changing for ${READINGS} readings`);
}

/** The scene `id` drawn whole in light at `width`, read once it is steady. */
async function readScene(page: Page, id: string, width: WidthName): Promise<Reading> {
  await draw(page, sceneOf(id), "light", WIDTHS[width], { whole: true });
  return steady(page, readPage);
}

/** The keys of the facts in `drawing` the built `readings` do not hold, each with what was found. */
function failingFacts(drawing: Drawing, readings: readonly Reading[]): Map<string, string> {
  const failing = new Map<string, string>();
  const blocks = readings.flatMap((reading) => reading.blocks);
  const buttons = readings.flatMap((reading) => reading.buttons);
  for (const word of drawing.words) {
    const want = collapse(word.text);
    if (!blocks.some((block) => holdsWords(collapse(block.text), want))) failing.set(`word ${word.text}`, "no built block holds these words");
    // A screen may show the same words twice at two types (a file's name in
    // its card and in the panel's header): any exact block with the drawn
    // type holds it.
    const exact = blocks.filter((block) => collapse(block.text) === want);
    if (exact.length === 0) continue;
    const [size, leading, weight] = word.type;
    const drawn = (block: Reading["blocks"][number]): boolean => Math.abs(size - block.type[0]) <= 0.5 && Math.abs(leading - block.type[1]) <= 0.5 && weight === block.type[2];
    if (!exact.some(drawn)) {
      const found = [...new Set(exact.map((block) => `${block.type[0]}/${block.type[1]} weight ${block.type[2]}`))].join(", ");
      failing.set(`type ${word.text}`, `built ${found}, drawn ${size}/${leading} weight ${weight}`);
    }
  }
  for (const button of drawing.buttons) {
    // A built button's name may say more than the drawing's word ("Stop"
    // drawn, "Stop this turn" built), never less.
    const named = buttons.filter((built) => holdsWords(fold(built.name), fold(button.name)));
    if (named.length === 0) failing.set(`button ${button.name}`, "no built button has this name");
    else if (!named.some((built) => Math.abs(built.height - button.height) <= 1)) {
      failing.set(`button ${button.name}`, `built ${named.map((built) => built.height).join(", ")}px tall, drawn ${button.height}px`);
    }
  }
  return failing;
}

test.describe("every built screen says what its drawing says", () => {
  for (const screen of SCREENS) {
    if (screen.replacedBy !== undefined) continue;
    screen.drawings.forEach((drawing, index) => {
      const name = `${screen.screen} ${screen.title}${screen.drawings.length > 1 ? ` (${index + 1}: ${drawing.caption.slice(0, 48)})` : ""}`;
      if (drawing.built.length === 0) {
        test(`${name} has a reason no scene builds it`, () => {
          expect(drawing.unbuilt ?? "", "a drawing no scene builds says why").not.toEqual("");
        });
        return;
      }
      test(`${name} matches its drawing`, async ({ page }) => {
        // Each scene is drawn and read in turn: a drawing several scenes
        // build between them (the strips above the composer) takes theirs.
        if (drawing.built.length > 3) test.slow();
        const readings: Reading[] = [];
        for (const { scene, width } of drawing.built) readings.push(await readScene(page, scene, width));
        const judged = new Set([...Object.keys(drawing.sample), ...Object.keys(drawing.ruled)]);
        const failing = failingFacts(drawing, readings);
        if (REPORT !== undefined) appendFileSync(REPORT, `${JSON.stringify({ file: screen.file, drawing: index, failing: Object.fromEntries(failing), built: readings.map((reading) => reading.blocks.map((block) => block.text)), buttons: readings.map((reading) => reading.buttons.map((button) => `${button.name} ${button.height}`)) })}\n`);
        const unexpected = [...failing].filter(([key]) => !judged.has(key) && drawing.pending[key] === undefined);
        const stale = Object.keys(drawing.pending).filter((key) => !failing.has(key));
        expect(unexpected.map(([key, found]) => `${key}: ${found}`), `facts the build does not hold (fix the build, or list them in ${screen.file})`).toEqual([]);
        expect(stale, `pending facts that now hold: take their lines out of ${screen.file}`).toEqual([]);
      });
    });
  }

  test("every facts file names a screen once, and every scene it names is in the catalogue", () => {
    const named = SCREENS.flatMap((screen) => screen.drawings.flatMap((drawing) => drawing.built.map((built) => built.scene)));
    expect(named.filter((id) => !SCENES.some((scene) => scene.id === id))).toEqual([]);
    expect(new Set(SCREENS.map((screen) => screen.screen)).size).toEqual(SCREENS.length);
  });
});

test.describe("KIT-15 every scene keeps the kit's layout rules", () => {
  for (const scene of SCENES) {
    const width = scene.widths[0] ?? "desktop";
    test(`${scene.id} keeps the layout rules`, async ({ page }) => {
      await draw(page, scene, "light", WIDTHS[width], { whole: true });
      const breaks = [...(await steady(page, auditLayout)), ...(await steady(page, auditSteps)), ...(await steady(page, auditTextPlacement))];
      if (REPORT !== undefined) appendFileSync(REPORT, `${JSON.stringify({ scene: scene.id, breaks: breaks.map((one) => `${one.rule} ${one.where}: ${one.detail}`) })}\n`);
      const known = LAYOUT_PENDING[scene.id] ?? {};
      const found = new Set(breaks.map((one) => `${one.rule} ${one.where}: ${one.detail}`));
      const unexpected = [...found].filter((key) => known[key] === undefined);
      const stale = Object.keys(known).filter((key) => !found.has(key));
      expect(unexpected, "layout breaks (fix them, or list them in design/layout-pending.json against their fix)").toEqual([]);
      expect(stale, "listed layout breaks that no longer occur: take their lines out of design/layout-pending.json").toEqual([]);
    });
  }

  test("every scene with listed layout breaks is in the catalogue", () => {
    expect(Object.keys(LAYOUT_PENDING).filter((id) => !SCENES.some((scene) => scene.id === id))).toEqual([]);
  });
});

// The reading rules, on small fixture pages: what each rule reads, so a
// change to the readers is seen here before it moves a facts file. Both
// the built scenes and the design pages' drawings are read with these
// (the pages embed the script `scripts/print-design-reader.mjs` prints).
test.describe("the readers read a page as a reader sees it", () => {
  const typeOf = (reading: Reading, text: string): readonly number[] | undefined => reading.blocks.find((block) => block.text === text)?.type;

  test("words that sit in one element read that element's type, not their line's", async ({ page }) => {
    await page.setContent(`<div style="display:flex;font:12px/16px sans-serif;font-weight:400"><span style="display:inline-block"><span style="display:inline-flex;font-weight:500">Done</span></span><span>Started 2m ago</span></div>`);
    const reading = await page.evaluate(readPage, "body");
    expect(typeOf(reading, "Done")).toEqual([12, 16, 500]);
  });

  test("a space between two elements is kept", async ({ page }) => {
    await page.setContent(`<p>Started by routine <span>Nightly billing check</span></p><p><span>Changing 2</span> <span>files</span></p>`);
    const texts = (await page.evaluate(readPage, "body")).blocks.map((block) => block.text);
    expect(texts).toEqual(["Started by routine Nightly billing check", "Changing 2 files"]);
  });

  test("an inline box ends a word, but not before a full stop", async ({ page }) => {
    await page.setContent(`<p><span style="display:inline-flex;margin-right:4px">Plan</span>Plan how invoices should round.</p><p>Run <code style="display:inline-block">npm test</code>.</p>`);
    const texts = (await page.evaluate(readPage, "body")).blocks.map((block) => block.text);
    expect(texts).toEqual(["Plan Plan how invoices should round.", "Run npm test."]);
  });

  test("a design page names its own notes and its buttons", async ({ page }) => {
    await page.setContent(`<div id="drawing"><p class="callout">A note about the drawing</p><div style="display:flex;gap:8px"><span class="icon-btn" title="Hide panel"><svg></svg><span>2</span></span><span class="btn">Run again</span></div><p>The drawing's words</p></div>`);
    const reading = await page.evaluate(readPage, { root: "#drawing", skip: ".callout", buttons: ".btn, .icon-btn" });
    expect(reading.blocks.map((block) => block.text)).toEqual(["Run again", "The drawing's words"]);
    expect(reading.buttons.map((button) => button.name)).toEqual(["Hide panel", "Run again"]);
  });

  test("a paragraph spaced by its parent's kit class keeps no browser margin", async ({ page }) => {
    await page.setContent(`<div class="stg:space-y-3"><p style="font:12px/16px sans-serif;margin:0 0 12px">One</p><p style="font:12px/16px sans-serif;margin:0">Two</p></div>`);
    const breaks = await page.evaluate(auditLayout, "body");
    expect(breaks.filter((one) => one.rule === "browser-margin")).toEqual([]);
  });

  // Where text sits. A box here is a bordered block at least 160px wide,
  // drawn at the kit's type so the lines measure as the kit's do.
  const boxed = (padding: string, inner: string): string =>
    `<div style="width:320px;border:1px solid #ddd;padding:${padding};font:14px/20px sans-serif">${inner}</div>`;

  test("words 12px from their box's sides and 8px from its ends sit clear of its border", async ({ page }) => {
    await page.setContent(boxed("8px 12px", "<p style='margin:0'>How runs went</p>"));
    expect(await page.evaluate(auditTextPlacement, "body")).toEqual([]);
  });

  test("words on their box's border break edge-inset, once per side", async ({ page }) => {
    await page.setContent(boxed("0", "<p style='margin:0'>How runs went</p><p style='margin:0'>Over 30 days</p>"));
    const details = (await page.evaluate(auditTextPlacement, "body")).map((one) => `${one.rule} ${one.where}: ${one.detail}`);
    expect(details).toEqual([
      'edge-inset div "How runs went Over 30 days": left 0px from its border',
      'edge-inset div "How runs went Over 30 days": top 0px from its border',
      'edge-inset div "How runs went Over 30 days": bottom 0px from its border',
    ]);
  });

  test("words that spill past a box that does not scroll break edge-inset on the side they cross", async ({ page }) => {
    const digest = "sha256:" + "9f3c1a7e".repeat(9);
    await page.setContent(boxed("8px 12px", `<p style='margin:0'>${digest}</p>`));
    const right = (await page.evaluate(auditTextPlacement, "body")).map((one) => one.detail);
    expect(right).toEqual([expect.stringMatching(/^right -\d+px from its border$/)]);

    await page.setContent(`<div style="width:320px;height:40px;border:1px solid #ddd;padding:8px 12px;font:14px/20px sans-serif"><p style='margin:0'>Runs graded</p><p style='margin:0'>Flagged runs</p><p style='margin:0'>This month</p></div>`);
    const bottom = (await page.evaluate(auditTextPlacement, "body")).map((one) => one.detail);
    expect(bottom).toEqual([expect.stringMatching(/^bottom -\d+px from its border$/)]);
  });

  test("a box that scrolls on past a side is not measured on that side", async ({ page }) => {
    await page.setContent(`<div style="width:320px;height:56px;overflow-y:auto;border:1px solid #ddd;padding:8px 12px;font:14px/20px sans-serif"><p style='margin:0'>Runs graded</p><p style='margin:0'>Flagged runs</p><p style='margin:0'>This month</p><p style='margin:0'>AI grading</p></div>`);
    expect(await page.evaluate(auditTextPlacement, "body")).toEqual([]);
  });

  test("a scroll area cutting a line does not make its padding look smaller on the other side", async ({ page }) => {
    await page.setContent(`<div style="width:320px;height:100px;overflow-y:auto"><div style="height:84px"></div><div style="border:1px solid #ddd;padding:12px;font:12px/16px sans-serif"><p style="margin:0">First short line</p><p style="margin:0">Second short line</p></div></div>`);
    expect(await page.evaluate(auditTextPlacement, "body")).toEqual([]);
  });

  test("a truncated name reads only what shows, so its hidden end is not on the border", async ({ page }) => {
    await page.setContent(boxed("8px 12px", `<p style="margin:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">${"a-very-long-agent-name-".repeat(8)}</p>`));
    expect(await page.evaluate(auditTextPlacement, "body")).toEqual([]);
  });

  test("a table hidden for a screen reader is not read, though its cells outgrow its one pixel", async ({ page }) => {
    const hidden = "position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap";
    await page.setContent(`<div style="position:relative;font:14px/20px sans-serif"><p style="margin:0">Runs graded per day</p><table style="${hidden};top:0"><caption>Runs graded per day</caption><tr><th>2026-07-14</th><td>3</td></tr></table></div>`);
    expect(await page.evaluate(auditTextPlacement, "body")).toEqual([]);
  });

  test("a bordered line no taller than a control is a pill, however long its words", async ({ page }) => {
    await page.setContent(`<span style="display:inline-block;width:240px;border:1px solid #ddd;padding:2px 8px;font:12px/16px sans-serif">services-agreement-for-acme.md</span>`);
    expect(await page.evaluate(auditTextPlacement, "body")).toEqual([]);
  });

  test("a menu's options are rows: their words are measured, not their edges", async ({ page }) => {
    await page.setContent(boxed("4px", `<div role="option" style="padding:4px 8px">Claude Sonnet 4.6</div><div role="option" style="padding:4px 8px">Claude Opus 4.8</div>`));
    expect(await page.evaluate(auditTextPlacement, "body")).toEqual([]);
  });

  test("a border round a row of buttons groups them; it is not a box", async ({ page }) => {
    await page.setContent(`<div style="display:inline-flex;width:240px;border:1px solid #ddd;font:14px/20px sans-serif"><button style="flex:1;border:0;padding:0">Day</button><button style="flex:1;border:0;padding:0">Week</button></div>`);
    expect(await page.evaluate(auditTextPlacement, "body")).toEqual([]);
  });

  test("a panel with no background opened over words breaks overlap; a popover with one covers them", async ({ page }) => {
    const over = (background: string): string =>
      `<div style="position:relative;font:14px/20px sans-serif"><p style="margin:0">The next message</p><div style="position:absolute;top:0;left:0;background:${background}"><p style="margin:0">Make a test case</p></div></div>`;
    await page.setContent(over("transparent"));
    const breaks = await page.evaluate(auditTextPlacement, "body");
    expect(breaks.map((one) => `${one.rule} ${one.where}: ${one.detail}`)).toEqual(['overlap p "Make a test case": over p "The next message"']);
    await page.setContent(over("#fff"));
    expect(await page.evaluate(auditTextPlacement, "body")).toEqual([]);
  });

  test("a modal dialog covers the page it takes the pointer from", async ({ page }) => {
    await page.setContent(`<main style="pointer-events:none;font:14px/20px sans-serif"><p style="margin:0">The agent's instructions</p></main><div role="dialog" style="position:fixed;top:0;left:0;background:#fff;font:14px/20px sans-serif"><p style="margin:0">Manage access</p></div>`);
    expect(await page.evaluate(auditTextPlacement, "body")).toEqual([]);
    expect(await page.evaluate(() => getComputedStyle(document.querySelector("main")!).pointerEvents), "the audit leaves the page as it found it").toEqual("none");
  });

  test("a native modal dialog covers the page it makes inert", async ({ page }) => {
    await page.setContent(`<main style="font:14px/20px sans-serif"><p style="margin:0">The agent's instructions</p></main><dialog style="margin:0;padding:0;border:0;background:#fff;font:14px/20px sans-serif"><p style="margin:0">Manage access</p></dialog>`);
    await page.evaluate(() => document.querySelector("dialog")!.showModal());
    expect(await page.evaluate(auditTextPlacement, "body")).toEqual([]);
  });

  test("a second modal opened from inside the first covers the lower dialog and the page as well", async ({ page }) => {
    await page.setContent(`<main style="font:14px/20px sans-serif"><p style="margin:0">The agent's instructions</p></main><dialog style="margin:0;padding:0;border:0;background:#fff;font:14px/20px sans-serif"><p style="margin:0">Manage access</p><p style="margin:0">Ada Lovelace</p><dialog style="margin:0;padding:0;border:0;background:#eee;font:14px/20px sans-serif"><p style="margin:0">Share with every child organization?</p></dialog></dialog>`);
    await page.evaluate(() => {
      for (const dialog of document.querySelectorAll("dialog")) (dialog as HTMLDialogElement).showModal();
    });
    expect(await page.evaluate(auditTextPlacement, "body")).toEqual([]);
  });

  // Neighbours touching. A card here is a bordered block, padded so its
  // own words sit clear of its border; what follows it is `gap` away.
  const card = (words: string): string => `<div style="width:320px;border:1px solid #ddd;padding:8px 12px">${words}</div>`;
  const column = (gap: number, inner: string): string => `<div style="display:flex;flex-direction:column;align-items:flex-start;gap:${gap}px;font:14px/20px sans-serif">${inner}</div>`;
  const touching = async (page: Page): Promise<string[]> =>
    (await page.evaluate(auditTextPlacement, "body")).filter((one) => one.rule === "touching").map((one) => `${one.where}: ${one.detail}`);

  test("a button against a card's border breaks touching", async ({ page }) => {
    await page.setContent(column(0, `${card("STRIPE_KEY")}<button style="height:24px;padding:0 8px;border:0;font:inherit">Copy</button>`));
    expect(await touching(page)).toEqual(['button "Copy": 0px from the bottom border of div "STRIPE_KEY"']);
  });

  // A line of text has no border of its own: the part of its glyphs that
  // shows sits against a neighbour's border, as a borderless control does.
  test("a borderless line 0px above a card breaks touching", async ({ page }) => {
    await page.setContent(column(0, `<div style="margin:0;line-height:16px">Matched by name, such as OPENAI_API_KEY</div>${card("STRIPE_KEY")}`));
    expect(await touching(page)).toEqual(['div "Matched by name, such as OPENAI_API_KEY": 0px from the top border of div "STRIPE_KEY"']);
  });

  test("a borderless line 4px above a card, the kit's smallest gap, is apart", async ({ page }) => {
    await page.setContent(column(4, `<div style="margin:0">Matched by name, such as OPENAI_API_KEY</div>${card("STRIPE_KEY")}`));
    expect(await touching(page)).toEqual([]);
  });

  test("a line inside the card is placement, not a neighbour of it", async ({ page }) => {
    await page.setContent(card("STRIPE_KEY"));
    expect(await touching(page)).toEqual([]);
  });

  test("a line hidden until a hover is not read, however close", async ({ page }) => {
    await page.setContent(column(0, `<div style="opacity:0">Matched by name, such as OPENAI_API_KEY</div>${card("STRIPE_KEY")}`));
    expect(await touching(page)).toEqual([]);
  });

  test("a control whose words sit in a child element is read once, by the control", async ({ page }) => {
    await page.setContent(column(0, `${card("STRIPE_KEY")}<a href="#docs" style="height:24px;padding:0 8px;border:0;font:inherit"><span>Docs</span></a>`));
    expect(await touching(page)).toEqual(['a "Docs": 0px from the bottom border of div "STRIPE_KEY"']);
  });

  test("a bordered chip inside a control is still the line's own break", async ({ page }) => {
    await page.setContent(`<button role="tab" style="display:inline-flex;align-items:center;gap:0;padding:0;border:0;background:transparent;font:14px/20px sans-serif"><span>Runs</span><span style="border:1px solid #ddd">3</span></button>`);
    expect(await touching(page)).toEqual(['span "Runs": 0px from the left border of span "3"']);
  });

  test("a plain row's bare words against the hairline above them break touching, named by its control", async ({ page }) => {
    const row = (words: string): string => `<li style="border-bottom:1px solid #ddd"><button style="display:block;width:100%;border:0;background:transparent;padding:0;text-align:left;font:inherit">${words}</button></li>`;
    await page.setContent(`<ul style="list-style:none;margin:0;padding:0;width:320px;font:14px/20px sans-serif">${row("Row one")}${row("Row two")}</ul>`);
    expect(await touching(page)).toEqual(['button "Row two": 2px from the bottom border of li "Row one"']);
  });

  test("a line and a box inside its own element are not neighbours: a label around its field", async ({ page }) => {
    await page.setContent(`<label style="display:flex;flex-direction:column;width:320px;font:14px/20px sans-serif">Secret name<input aria-label="Secret name" style="height:32px;border:1px solid #ddd"></label>`);
    expect(await touching(page)).toEqual([]);
  });

  test("two cards with no room between them break touching, once", async ({ page }) => {
    await page.setContent(column(0, `${card("STRIPE_KEY")}${card("Add a secret")}`));
    expect(await touching(page)).toEqual(['div "Add a secret": 0px from the bottom border of div "STRIPE_KEY"']);
  });

  test("a row laid over a table's border breaks touching", async ({ page }) => {
    await page.setContent(
      `<div style="position:relative;width:320px;padding-bottom:8px;font:14px/20px sans-serif"><table style="border-collapse:collapse;border:1px solid #ddd"><tr><td style="padding:4px 8px">Invoices</td><td style="padding:4px 8px">14</td></tr></table><div style="position:absolute;bottom:-12px;left:0;height:24px;display:flex"><button style="height:24px;border:0;padding:0 8px;font:inherit">Copy</button></div></div>`,
    );
    expect(await touching(page)).toEqual([expect.stringMatching(/^button "Copy": -\d+px from the bottom border of table "Invoices 14"$/)]);
  });

  test("neighbours 4px apart, the kit's smallest gap, are apart", async ({ page }) => {
    await page.setContent(column(4, `${card("STRIPE_KEY")}${card("Add a secret")}<button style="height:24px;padding:0 8px;border:1px solid #ddd;font:inherit">Copy</button>`));
    expect(await touching(page)).toEqual([]);
  });

  test("a field inside its card is placement, not a neighbour", async ({ page }) => {
    await page.setContent(card(`<input aria-label="Secret name" style="display:block;width:100%;box-sizing:border-box;border:1px solid #ddd;margin:0">`));
    expect(await touching(page)).toEqual([]);
  });

  test("a row hidden until a hover is not read, however close", async ({ page }) => {
    await page.setContent(column(0, `${card("STRIPE_KEY")}<div style="opacity:0"><button style="height:24px;border:0;font:inherit">Copy</button></div>`));
    expect(await touching(page)).toEqual([]);
  });

  test("a table's own cells share their borders by design", async ({ page }) => {
    await page.setContent(`<table style="border-collapse:collapse;font:14px/20px sans-serif"><tr><td style="border:1px solid #ddd;padding:4px 8px">Invoices</td><td style="border:1px solid #ddd;padding:4px 8px"><a href="#a">14</a></td></tr><tr><td style="border:1px solid #ddd;padding:4px 8px">Credit notes</td><td style="border:1px solid #ddd;padding:4px 8px">3</td></tr></table>`);
    expect(await touching(page)).toEqual([]);
  });

  test("a field drawn with no border or fill is the inside of the box that draws it", async ({ page }) => {
    // Narrower than the toolbar's hairline under it, so only its being the
    // box's inside lets it meet that line.
    await page.setContent(`<div style="width:320px;border:1px solid #ddd;font:14px/20px sans-serif"><textarea aria-label="Message" style="display:block;width:240px;box-sizing:border-box;border:0;background:transparent;padding:8px 12px;margin:0;font:inherit">Fix the rounding</textarea><div style="border-top:1px solid #ddd;padding:4px 8px"><button style="height:24px;font:inherit">Send</button></div></div>`);
    expect(await touching(page)).toEqual([]);
  });

  test("a button with no border of its own, as wide as a field, still breaks touching on the field's border", async ({ page }) => {
    await page.setContent(`<div style="display:flex;flex-direction:column;width:320px;font:14px/20px sans-serif"><textarea aria-label="Message" style="display:block;box-sizing:border-box;border:1px solid #ddd;padding:8px 12px;margin:0;font:inherit"></textarea><button style="height:32px;border:1px solid transparent;background:#111;color:#fff;font:inherit">Send</button></div>`);
    expect(await touching(page)).toEqual(['button "Send": 0px from the bottom border of textarea "Message"']);
  });

  test("a control scrolled out of sight under a header's border does not touch it there", async ({ page }) => {
    await page.setContent(`<div style="width:320px;font:14px/20px sans-serif"><div style="border-bottom:1px solid #ddd;padding:4px 8px">Files</div><div id="scroller" style="height:60px;overflow:auto"><button style="display:block;width:120px;height:40px;margin:0;border:0;background:#eee;font:inherit">invoice.ts</button><div style="height:200px"></div></div></div>`);
    await page.evaluate(() => {
      const scroller = document.getElementById("scroller");
      if (scroller !== null) scroller.scrollTop = 10;
    });
    expect(await touching(page)).toEqual([]);
  });

  test("a control named only by its label is described by it, and two such pairs are two breaks", async ({ page }) => {
    const icon = `<button aria-label="Copy" style="height:24px;width:24px;padding:0;border:0;background:#eee"><svg width="12" height="12"></svg></button>`;
    await page.setContent(`<div style="display:flex;gap:24px">${column(0, `${card("STRIPE_KEY")}${icon}`)}${column(0, `${card("STRIPE_KEY")}${icon}`)}</div>`);
    expect(await touching(page)).toEqual(['button "Copy": 0px from the bottom border of div "STRIPE_KEY"', 'button "Copy": 0px from the bottom border of div "STRIPE_KEY"']);
  });

  test("a listbox drawn in the page's flow is read like any box; only placement floats", async ({ page }) => {
    await page.setContent(column(0, `${card("STRIPE_KEY")}<div role="listbox" aria-label="Providers" style="width:320px;border:1px solid #ddd;padding:4px"><div role="option" aria-selected="false" style="padding:4px 8px">OpenAI</div></div>`));
    expect(await touching(page)).toEqual(['div "OpenAI": 0px from the bottom border of div "STRIPE_KEY"']);
  });

  test("a list's rows meet at the hairlines between them, a row's own button spanning it", async ({ page }) => {
    const row = (words: string): string => `<li style="border-bottom:1px solid #ddd"><button style="display:block;width:100%;border:0;background:transparent;padding:6px 12px;text-align:left;font:inherit">${words}</button></li>`;
    await page.setContent(`<ul style="list-style:none;margin:0;padding:0;width:320px;font:14px/20px sans-serif">${row("Find every place invoices round")}${row("Round once, at the invoice total")}</ul>`);
    expect(await touching(page)).toEqual([]);
  });

  test("a card's header and its list's first row meet at the header's hairline, sections of one card", async ({ page }) => {
    const row = (words: string): string => `<li style="border-top:1px solid #ddd"><button style="display:block;width:100%;border:0;background:transparent;padding:6px 12px;text-align:left;font:inherit">${words}</button></li>`;
    await page.setContent(`<div style="width:320px;border:1px solid #ddd;font:14px/20px sans-serif"><div style="border-bottom:1px solid #ddd;padding:6px 12px">Plan</div><ul style="list-style:none;margin:0;padding:0"><li><button style="display:block;width:100%;border:0;background:transparent;padding:6px 12px;text-align:left;font:inherit">Find every place invoices round</button></li>${row("Round once, at the invoice total")}</ul></div>`);
    expect(await touching(page)).toEqual([]);
  });

  test("a row on an inset box inside a card breaks touching: the box's border is no divider of the card", async ({ page }) => {
    await page.setContent(`<div style="width:320px;border:1px solid #ddd;padding:0 0 8px;font:14px/20px sans-serif"><div style="margin:0 12px;border:1px solid #ddd;padding:4px 8px">invoice.ts:41</div><button style="display:block;width:100%;border:0;background:transparent;padding:6px 12px;text-align:left;font:inherit">Edited invoice.ts</button></div>`);
    expect(await touching(page)).toEqual(['button "Edited invoice.ts": 0px from the bottom border of div "invoice.ts:41"']);
  });

  test("a filled button meeting a field's border inside one card still breaks touching: it shows an edge of its own", async ({ page }) => {
    await page.setContent(`<div style="display:flex;flex-direction:column;width:320px;border:1px solid #ddd;font:14px/20px sans-serif"><textarea aria-label="Message" style="display:block;box-sizing:border-box;border:0;border-bottom:1px solid #ddd;padding:8px 12px;margin:0;font:inherit"></textarea><button style="height:32px;border:1px solid transparent;background:#111;color:#fff;font:inherit">Send</button></div>`);
    expect(await touching(page)).toEqual(['button "Send": 0px from the bottom border of textarea "Message"']);
  });

  test("rows of one kind divided by hairlines meet there, though no list holds them", async ({ page }) => {
    const row = (words: string): string => `<div style="border-bottom:1px solid #ddd"><button style="display:block;width:100%;border:0;background:transparent;padding:6px 12px;text-align:left;font:inherit">${words}</button></div>`;
    await page.setContent(`<div style="width:320px;padding:0 12px;font:14px/20px sans-serif">${row("Read credit-note.ts")}${row("Edited credit-note.ts")}</div>`);
    expect(await touching(page)).toEqual([]);
  });

  test("a bar's tabs meet at the hairline between them", async ({ page }) => {
    const tab = (words: string): string => `<button role="tab" style="height:32px;border:0;border-right:1px solid #ddd;background:transparent;padding:0 12px;font:inherit">${words}</button>`;
    await page.setContent(`<div role="tablist" style="display:flex;height:32px;font:14px/20px sans-serif">${tab("invoice.ts")}${tab("invoice-audit.md")}</div>`);
    expect(await touching(page)).toEqual([]);
  });

  test("a menu opened over the page floats above it; it does not touch what it covers", async ({ page }) => {
    await page.setContent(`${column(0, card("STRIPE_KEY"))}<div role="menu" style="position:fixed;top:20px;left:40px;width:200px;border:1px solid #ddd;background:#fff;padding:4px;font:14px/20px sans-serif"><div role="menuitem" style="padding:4px 8px">Replace</div></div>`);
    expect(await touching(page)).toEqual([]);
  });
});

test.describe("a drawn fact holds as a reader would judge it", () => {
  const drawing = (words: Drawing["words"]): Drawing => ({ caption: "", narrow: false, built: [], words, buttons: [], sample: {}, ruled: {}, pending: {} });

  test("a curly and a straight quote are the same word", () => {
    const failing = failingFacts(drawing([{ text: "You're reading this. Continue sends “Continue”.", type: [14, 20, 400] }]), [
      { blocks: [{ text: "You’re reading this. Continue sends \"Continue\".", type: [14, 20, 400] }], buttons: [] },
    ]);
    expect([...failing.keys()]).toEqual([]);
  });

  test("words drawn at two weights hold when any exact block has the drawn type", () => {
    const failing = failingFacts(drawing([{ text: "invoice-audit.md", type: [14, 20, 600] }]), [
      { blocks: [{ text: "invoice-audit.md", type: [14, 20, 500] }, { text: "invoice-audit.md", type: [14, 20, 600] }], buttons: [] },
    ]);
    expect([...failing.keys()]).toEqual([]);
  });
});
