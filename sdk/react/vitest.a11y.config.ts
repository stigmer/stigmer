/// <reference types="@vitest/browser/providers/playwright" />
import { defineConfig } from "vitest/config";
import type { CDPSession } from "playwright";
import type { BrowserCommand } from "vitest/node";

/**
 * Emulates the system's light or dark for the page the tests run in, so a
 * suite can hold what a host's `prefers-color-scheme` stylesheet and the
 * provider's `colorMode="system"` do; `null` restores the browser's own.
 */
const emulateColorScheme: BrowserCommand<[scheme: "light" | "dark" | null]> = async (context, scheme) => {
  await context.page.emulateMedia({ colorScheme: scheme });
};

/**
 * Emulates a touch screen (a phone's: `(hover: none)`, `(pointer: coarse)`)
 * for the page the tests run in, so a suite can hold what a control shows
 * where nothing can hover it; `false` turns it off. Off restores hover on
 * macOS, but in Linux headless Chromium (CI's browser) the page keeps
 * `(hover: none)` and `(pointer: none)`, even across a reload, since it
 * then reads its real input devices and has none (measured 2026-12-10): a
 * suite that turns it on does so in its last test. Playwright's
 * `emulateMedia` has no hover feature, and Chromium's media emulation leaves
 * `hover` alone, so this turns on Chromium's touch emulation through the
 * DevTools protocol, which moves the hover and pointer media with it, in the
 * test's frame too (measured 2026-12-04).
 */
let touchSession: CDPSession | undefined;
const emulateNoHover: BrowserCommand<[on: boolean]> = async (context, on) => {
  // An emulation lasts as long as the protocol session that set it, so the
  // session is held until the suite turns the emulation off again.
  if (on && touchSession === undefined) {
    touchSession = await context.page.context().newCDPSession(context.page);
    await touchSession.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  } else if (!on && touchSession !== undefined) {
    await touchSession.send("Emulation.setTouchEmulationEnabled", { enabled: false });
    await touchSession.detach();
    touchSession = undefined;
  }
};

/**
 * Puts `text` into the focused element as one input, as dictation, a text
 * expander or an input method's commit does, and as Playwright's `fill`
 * does once it has selected the element's contents: Chromium's own
 * `Input.insertText`, so the page sees the `beforeinput` and `input` a
 * person's would. Line breaks in it are line breaks of that one input.
 */
const insertText: BrowserCommand<[text: string]> = async (context, text) => {
  await context.page.keyboard.insertText(text);
};

/**
 * Browser-mode test config: suites that need REAL layout, paint, or pixels.
 *
 * Every `*.browser.test.ts(x)` runs here (test/README.md, "The test
 * standard": the browser layer), and three kinds of test carry that word, all
 * dishonest anywhere but a real browser:
 *
 * - `*.a11y.browser.test.tsx` — accessibility audits. The workspace-panel
 *   a11y hardening (tree `aria-level`, search `role="status"` live regions,
 *   editor `role="tabpanel"` wiring, focus rings, labeled inputs) can only be
 *   audited against real layout and paint: axe-core's highest-value rules —
 *   `color-contrast` and `target-size` — are no-ops in happy-dom, where the
 *   default suite runs.
 * - `*.layout.browser.test.tsx` — layout-contract regressions (e.g. the
 *   provider container's sizing contract, #260), which require a real layout
 *   engine to resolve computed box sizes.
 * - any other `*.browser.test.ts(x)` — pixel work (canvas 2D,
 *   createImageBitmap, toBlob encoders — e.g. the attachment vision
 *   preparation). happy-dom returns `null` from `getContext("2d")` and has no
 *   `createImageBitmap`, so these paths can only be proven against a real
 *   rendering engine.
 *
 * All run in a real Chromium via Vitest's Playwright browser provider.
 *
 * Kept as a SEPARATE config (not a `projects` entry) on purpose:
 * - the fast happy-dom suite (`vitest.config.ts`, `npm test`) and
 *   the unit CI job stay browser-free;
 * - the browser suite is opt-in via `npm run test:a11y` and its own CI job.
 *
 * Only the `*.browser.test.*` globs are collected here; the default config
 * excludes the same globs so the two suites never overlap.
 */
export default defineConfig({
  // Bundled before the first file runs: optimized late, Vite reloads the
  // page mid-suite ("Vite unexpectedly reloaded a test"), which can cut a
  // test off before its afterEach resets an emulation (seen in CI on
  // 2026-12-10: the no-hover emulation left on, a hidden part read shown).
  optimizeDeps: { include: ["react/jsx-dev-runtime"] },
  test: {
    include: ["src/**/*.browser.test.ts", "src/**/*.browser.test.tsx"],
    // One file at a time: these tests measure REAL layout, paint, rAF
    // timing, and (since the tooltip suite) real pointer movement.
    // Parallel files in one headless Chromium contend for the same
    // compositor and starve each other's ResizeObserver/rAF delivery —
    // measured locally as scroll-pin tests failing in whichever file ran
    // beside a heavy neighbor, all green in isolation. The suite is
    // seconds long; determinism buys more than parallelism here.
    fileParallelism: false,
    browser: {
      enabled: true,
      provider: "playwright",
      headless: true,
      instances: [{ browser: "chromium" }],
      commands: { emulateColorScheme, emulateNoHover, insertText },
    },
  },
});
