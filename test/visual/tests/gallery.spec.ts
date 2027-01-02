// The visual suite: every scene of the kit's gallery (src/catalog.ts)
// compared with its approved screenshot, in light and dark at each of its
// widths, and audited with axe in both modes.
//
// A scene is drawn as tests/draw.ts draws it: at the scenario catalogue's
// clock, settled, opened if its state opens on a click, and grown whole if
// the catalogue pictures it whole, so its picture holds the whole page.
//
// A changed look fails until its screenshots are minted again
// (`make test-visual UPDATE=1`) and the difference is approved in review.
// The audit fails on any critical or serious violation (test/support's
// `axe-policy`); a violation today's screens already have is listed below
// against the open issue that tracks it, and fails once it is fixed, so its
// line comes off in the fix's pull request.
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { AXE_TAGS, describeJudgement, judgeAxe, type KnownViolation } from "@stigmer/test-support/axe-policy";
import { MODES, SCENES, WIDTHS, screenshotsOf, type Mode, type SceneId } from "../src/catalog.ts";
import { draw } from "./draw.ts";

/** The rules each scene fails today, in each mode, against the issue that tracks each. */
const KNOWN_VIOLATIONS: Readonly<Partial<Record<`${SceneId} ${Mode}`, readonly KnownViolation[]>>> = {
  "agent-new-file light": [{ rule: "aria-input-field-name", issue: "stigmer#3196" }],
  "agent-new-file dark": [{ rule: "aria-input-field-name", issue: "stigmer#3196" }],
  "skill-uploaded light": [{ rule: "color-contrast", issue: "stigmer#4486" }],
};

const SCREENSHOTS = fileURLToPath(new URL("./__screenshots__/", import.meta.url));

test.describe("KIT-03 the look changes only on purpose", () => {
  for (const shot of screenshotsOf(SCENES)) {
    test(`${shot.scene.id} ${shot.mode} ${shot.width} looks as approved`, async ({ page }) => {
      await draw(page, shot.scene, shot.mode, WIDTHS[shot.width], { whole: true });
      await expect(page).toHaveScreenshot(shot.file, { fullPage: true });
    });
  }

  test("the approved screenshots are exactly the ones the catalogue takes", () => {
    const approved = readdirSync(SCREENSHOTS).filter((name) => !name.startsWith(".")).sort();
    const taken = screenshotsOf(SCENES).map((shot) => shot.file).sort();
    expect(approved.filter((name) => !taken.includes(name)), "screenshots no scene takes: delete them").toEqual([]);
    // While the screenshots are minted again (`--update-snapshots`), the
    // cases beside this one are writing the missing ones as it runs.
    const minting = ["all", "changed"].includes(test.info().config.updateSnapshots);
    if (!minting) {
      expect(taken.filter((name) => !approved.includes(name)), "scenes with no approved screenshot: mint them").toEqual([]);
    }
  });
});

test("agent-quality-new-cases keeps the command's slug whole at 390 px", async ({ page }) => {
  const scene = SCENES.find(({ id }) => id === "agent-quality-new-cases");
  if (scene === undefined) throw new Error("Missing the new agent's Cases scene");
  await draw(page, scene, "light", WIDTHS.narrow);

  const slug = "ledger-reviewer";
  const command = `stigmer push eval ./evals --agent ${slug}`;
  // The Add a case pop-up holds the same command, drawn but closed; the room's own is the one shown.
  const code = page.locator("code").filter({ hasText: command, visible: true });
  await expect(code).toBeVisible();
  expect(await code.textContent()).toBe(command);
  const slugFitsOnOneLine = await code.evaluate((element, slug) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const start = node.textContent?.indexOf(slug) ?? -1;
      if (start === -1) continue;
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + slug.length);
      const rects = range.getClientRects();
      if (rects.length !== 1) return false;
      // Whole on one line, and either inside the block or reached by
      // scrolling it: the block keeps the command on one line and is a
      // focusable scroll region, so a narrow screen scrolls it sideways.
      const box = element.getBoundingClientRect();
      const scrolls = element.scrollWidth > element.clientWidth && element.tabIndex === 0;
      return rects[0]!.right <= box.right || (scrolls && rects[0]!.right - box.left <= element.scrollWidth);
    }
    return false;
  }, slug);
  expect(slugFitsOnOneLine).toBe(true);
});

test.describe("KIT-04 every hero screen passes the accessibility audit", () => {
  for (const scene of SCENES) {
    for (const mode of MODES) {
      test(`${scene.id} ${mode} passes the accessibility audit`, async ({ page }) => {
        await draw(page, scene, mode, WIDTHS[scene.widths[0] ?? "desktop"]);
        const results = await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze();
        const judged = judgeAxe(results.violations, KNOWN_VIOLATIONS[`${scene.id} ${mode}`]);
        const report = describeJudgement(judged);
        if (report !== "") console.log(`[axe: ${scene.id} ${mode}]\n${report}`);
        expect(judged.failing, `critical or serious violations:\n${report}`).toEqual([]);
        expect(judged.stale, `listed violations that no longer occur:\n${report}`).toEqual([]);
      });
    }
  }

  test("every listed violation names a scene and mode the gallery draws", () => {
    const drawn = new Set(SCENES.flatMap((scene) => MODES.map((mode) => `${scene.id} ${mode}`)));
    expect(Object.keys(KNOWN_VIOLATIONS).filter((key) => !drawn.has(key))).toEqual([]);
  });
});
