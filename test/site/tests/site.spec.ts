// The site suite: a sample of the built website's pages, each opened as a
// visitor opens it, at a phone width and a desktop width (the config's
// `narrow` and `wide` projects), and audited with axe.
//
// The pages are the export as built (site/out), served at their clean URLs
// as the host serves them. Every request that leaves the local server is
// aborted, so the audit never waits on the network and reads the pages
// exactly as built: the site loads no third-party script.
//
// The audit fails on any critical or serious violation (test/support's
// `axe-policy`, the policy the console's and the kit's audits judge by). A
// violation today's pages already have is listed below against the open
// issue that tracks it, for the page and width it fails at, and fails once
// it is fixed, so its line comes off in the fix's pull request.
//
// The pages are a sample, one per page shape that has carried a defect or
// is likely to: a defect on a shape none of them has ships unseen, so a
// shape that turns one up joins the list.
//
// The header's Resources links are also followed from the home page with a
// real click, at both widths: the desktop menu once opened under the hero,
// where a click landed on the headline and not on the link.
//
// Each sampled page is also read for its scrollbars, at both widths: the page
// tells the browser it is dark, so the bars and controls the browser draws
// itself come out dark, and every box that scrolls sideways draws the site's
// own thin bar. Windows and Linux draw scrollbars at all times, and a light
// one under the home page's closing terminal was the brightest thing on the
// page (stigmer#3701); a Mac hides them, so only a read like this sees it.
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { AXE_TAGS, describeJudgement, judgeAxe, type KnownViolation } from "@stigmer/test-support/axe-policy";

/** The pages audited, and why each is in the sample. */
const PAGES = [
  { path: "/", why: "the home page: the site's own layout, not the docs'" },
  { path: "/docs", why: "the docs' landing page and its navigation" },
  { path: "/docs/beta", why: "the Beta page every surface links, under the header's Beta mark" },
  { path: "/docs/getting-started/quickstart", why: "a guide with many code blocks, each a scroll region a keyboard must reach" },
  { path: "/docs/sdk/ink", why: "a reference with wide tables, each a scroll region a keyboard must reach" },
  { path: "/docs/cli/commands/agent", why: "a page generated from the CLI's own help, not written by hand" },
  { path: "/blog", why: "the blog's index of posts" },
  { path: "/blog/infrastructure-as-yaml", why: "a blog post, the blog's own layout" },
  { path: "/releases", why: "the releases, drawn from release notes: long inline code, and upgrade notes folded under a summary" },
] as const;

type PagePath = (typeof PAGES)[number]["path"];

/** The widths the config's projects audit at. */
const PROJECTS = ["narrow", "wide"] as const;

type Project = (typeof PROJECTS)[number];

/** The small grey labels (`text-subtle`): the home, blog and releases pages' footer, and across the home page. */
const SUBTLE_LABELS: KnownViolation = { rule: "color-contrast", issue: "stigmer#2574" };

/**
 * The rules each page fails today, at each width, against the issue that
 * tracks each. A rule is judged per page, not per element, so a rule two
 * issues share on one page is listed once for each and passes as known
 * until both are fixed; it fails as stale once neither fails.
 */
const KNOWN_VIOLATIONS: Readonly<Partial<Record<`${PagePath} ${Project}`, readonly KnownViolation[]>>> = {
  "/ narrow": [SUBTLE_LABELS],
  "/ wide": [SUBTLE_LABELS],
  "/blog narrow": [SUBTLE_LABELS],
  "/blog wide": [SUBTLE_LABELS],
  "/blog/infrastructure-as-yaml narrow": [SUBTLE_LABELS],
  "/blog/infrastructure-as-yaml wide": [SUBTLE_LABELS],
  "/releases narrow": [SUBTLE_LABELS],
  "/releases wide": [SUBTLE_LABELS],
};

test.describe("every sampled page of the built site passes the accessibility audit", () => {
  for (const { path } of PAGES) {
    test(`${path} passes the accessibility audit`, async ({ page, baseURL }) => {
      const project = test.info().project.name as Project;
      const origin = new URL(baseURL ?? "").origin;
      await page.route("**/*", (route) => (new URL(route.request().url()).origin === origin ? route.continue() : route.abort()));

      const response = await page.goto(path, { waitUntil: "load" });
      expect(response?.status(), `${path} is not in the export`).toBe(200);
      await page.evaluate(() => document.fonts.ready.then(() => undefined));

      const results = await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze();
      const judged = judgeAxe(results.violations, KNOWN_VIOLATIONS[`${path} ${project}`]);
      const report = describeJudgement(judged);
      if (report !== "") console.log(`[axe: ${path} ${project}]\n${report}`);
      expect(judged.failing, `critical or serious violations:\n${report}`).toEqual([]);
      expect(judged.stale, `listed violations that no longer occur:\n${report}`).toEqual([]);
    });
  }

  test("every listed violation names a page and width the suite audits", () => {
    expect(test.info().config.projects.map((p) => p.name).sort(), "the widths here are the config's projects").toEqual([...PROJECTS].sort());
    const audited = new Set(PAGES.flatMap(({ path }) => PROJECTS.map((project) => `${path} ${project}`)));
    expect(Object.keys(KNOWN_VIOLATIONS).filter((key) => !audited.has(key))).toEqual([]);
  });
});

test.describe("every sampled page of the built site is dark to the browser and draws the site's scrollbar", () => {
  for (const { path } of PAGES) {
    test(`${path} declares a dark color scheme and scrolls nothing with the browser's own bar`, async ({ page, baseURL }) => {
      const origin = new URL(baseURL ?? "").origin;
      await page.route("**/*", (route) => (new URL(route.request().url()).origin === origin ? route.continue() : route.abort()));
      const response = await page.goto(path, { waitUntil: "load" });
      expect(response?.status(), `${path} is not in the export`).toBe(200);
      await page.evaluate(() => document.fonts.ready.then(() => undefined));

      const read = await page.evaluate(() => {
        // The site's bar as its stylesheet computes it (globals.css, `.scrollbar-thin`).
        const probe = document.createElement("div");
        probe.className = "scrollbar-thin";
        document.body.append(probe);
        const siteBar = getComputedStyle(probe).scrollbarColor;
        probe.remove();

        const describe = (element: Element): string => {
          const steps: string[] = [];
          for (let node: Element | null = element; node && node !== document.body; node = node.parentElement) {
            const id = node.id ? `#${node.id}` : "";
            const classes = [...node.classList].slice(0, 3).map((name) => `.${CSS.escape(name)}`).join("");
            steps.unshift(`${node.tagName.toLowerCase()}${id}${classes}`);
            if (id) break;
          }
          return steps.join(" > ");
        };

        const scrollers = [...document.body.querySelectorAll("*")].filter((element) => {
          const { overflowX } = getComputedStyle(element);
          return (overflowX === "auto" || overflowX === "scroll") && element.scrollWidth > element.clientWidth + 1;
        });
        return {
          scheme: document.querySelector('meta[name="color-scheme"]')?.getAttribute("content") ?? null,
          siteBar,
          scrollers: scrollers.length,
          unthemed: scrollers.filter((element) => getComputedStyle(element).scrollbarColor !== siteBar).map(describe),
          closingTerminalScrolls: [...document.querySelectorAll("#final-cta pre")].some((pre) => pre.scrollWidth > pre.clientWidth + 1),
        };
      });

      // Soft, so a red names every way the page falls short at once.
      expect.soft(read.scheme, "the page's <meta name=\"color-scheme\"> (site/src/app/layout.tsx, `viewport`)").toBe("dark");
      expect.soft(read.siteBar, "the site's scrollbar class draws a colour of its own").not.toBe("auto");
      expect.soft(read.unthemed, `boxes that scroll sideways with the browser's own bar, of ${read.scrollers} that scroll (spread SCROLL_REGION, site/src/lib/scroll-region.ts)`).toEqual([]);
      expect.soft(read.closingTerminalScrolls, "the home page's closing terminal wraps its commands rather than scroll").toBe(false);
    });
  }
});

/** The header's Resources links, each with the page it opens (site/src/lib/constants.ts, `NAV_RESOURCES`). */
const RESOURCES = [
  { name: "Compare with Managed Agents", path: "/compare/claude-managed-agents" },
  { name: "Blog", path: "/blog" },
  { name: "Releases", path: "/releases" },
  { name: "Why we built Stigmer", path: "/about" },
  { name: "Download", path: "/download" },
] as const;

test.describe("the header's Resources links open their pages from the home page", () => {
  for (const { name, path } of RESOURCES) {
    test(`${name} opens ${path}`, async ({ page, baseURL }) => {
      const wide = (test.info().project.name as Project) === "wide";
      const origin = new URL(baseURL ?? "").origin;
      await page.route("**/*", (route) => (new URL(route.request().url()).origin === origin ? route.continue() : route.abort()));
      await page.goto("/", { waitUntil: "load" });

      // The desktop header folds the links under "Resources"; the phone header
      // lists them in the navigation panel.
      const opener = page.getByRole("button", { name: wide ? "Resources" : "Open navigation menu" });
      const link = wide ? page.getByRole("menuitem", { name, exact: true }) : page.locator("#mobile-menu").getByRole("link", { name, exact: true });

      // The button opens nothing until the page's script has taken it over, so
      // it is pressed until the link shows. Once the link shows it is not
      // pressed again, which would close the menu.
      await expect(async () => {
        if (!(await link.isVisible())) await opener.click();
        await expect(link).toBeVisible({ timeout: 2_000 });
      }).toPass({ timeout: 15_000 });

      // A real click: Playwright presses the link only when the link itself is
      // what a pointer would hit there, and fails when something else is.
      await link.click({ timeout: 5_000 });
      await expect.poll(() => new URL(page.url()).pathname, { message: `${name} did not open ${path}` }).toBe(path);
    });
  }
});
