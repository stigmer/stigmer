// Unit tests for the pages the loopback callback server answers with
// (auth/pages.ts).
//
// The page is Stigmer's own look restated in plain HTML, so what keeps it
// from drifting is held here: each colour token it names equals the theme's
// declaration in `@stigmer/design-tokens/tokens.css` (the light `:root`
// block and the dark `[data-stgm-color-mode="dark"]` block), and each face of
// the mark equals the brand's shaded mark, `brand/logo-shaded.svg` on a light
// page and `brand/logo-shaded-white.svg` on a dark one. The words are pinned
// too: who signed in, when known, and what went wrong otherwise, with
// nothing from outside reaching the page unescaped and no external asset.

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { HOLDING_PAGE, MARK_FACES, PAGE_TOKENS, renderErrorPage, renderSignedInPage } from "../pages.js";

const require = createRequire(import.meta.url);
const tokensCss = readFileSync(require.resolve("@stigmer/design-tokens/tokens.css"), "utf8");
// Each brand file by its literal path, so turbo's input check sees the read.
const shadedSvg = readFileSync(fileURLToPath(new URL("../../../../../brand/logo-shaded.svg", import.meta.url)), "utf8");
const shadedWhiteSvg = readFileSync(
  fileURLToPath(new URL("../../../../../brand/logo-shaded-white.svg", import.meta.url)),
  "utf8",
);

/** The declarations of the first block whose selector is exactly `selector`. */
function block(css: string, selector: string): Map<string, string> {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`tokens.css has no ${selector} block`);
  const body = css.slice(css.indexOf("{", start) + 1, css.indexOf("}", start));
  const declared = new Map<string, string>();
  for (const match of body.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    declared.set(match[1] ?? "", (match[2] ?? "").trim());
  }
  return declared;
}

/** Each `data-face` path of a brand SVG: its fill and its outline. */
function faces(svg: string): Map<string, { fill: string; d: string }> {
  const out = new Map<string, { fill: string; d: string }>();
  for (const match of svg.matchAll(/<path data-face="([\w-]+)" fill="(#[0-9a-f]{6})" d="([^"]+)"\/>/g)) {
    out.set(match[1] ?? "", { fill: match[2] ?? "", d: match[3] ?? "" });
  }
  return out;
}

describe("the page's look", () => {
  it("names each colour token with the theme's own value, light and dark", () => {
    const light = block(tokensCss, ":root");
    const dark = block(tokensCss, '[data-stgm-color-mode="dark"]');
    for (const [name, value] of Object.entries(PAGE_TOKENS.light)) expect([name, value]).toEqual([name, light.get(name)]);
    for (const [name, value] of Object.entries(PAGE_TOKENS.dark)) expect([name, value]).toEqual([name, dark.get(name)]);
  });

  it("draws the brand's shaded mark, face by face, on a light and a dark page", () => {
    const light = faces(shadedSvg);
    const dark = faces(shadedWhiteSvg);
    expect(MARK_FACES.map((f) => f.face)).toEqual([...light.keys()]);
    for (const face of MARK_FACES) {
      expect(face.d).toBe(light.get(face.face)?.d);
      expect(face.d).toBe(dark.get(face.face)?.d);
      expect(face.light).toBe(light.get(face.face)?.fill);
      expect(face.dark).toBe(dark.get(face.face)?.fill);
    }
  });

  it("is one self-contained document that follows the system's colour scheme", () => {
    const page = renderSignedInPage("dana@shop.test");
    expect(page).toMatch(/^<!DOCTYPE html>/);
    expect(page).toContain("@media (prefers-color-scheme:dark)");
    expect(page).toContain("var(--stgm-background)");
    expect(page).not.toMatch(/\b(src|href)=/);
    expect(page).not.toContain("<script");
  });
});

describe("the words", () => {
  it("says who signed in when the provider said", () => {
    const page = renderSignedInPage("dana@shop.test");
    expect(page).toContain("<h1>You're signed in to the Stigmer CLI</h1>");
    expect(page).toContain("<p>Signed in as <strong>dana@shop.test</strong>.</p>");
    expect(page).toContain("<p>Go back to your terminal; you can close this tab.</p>");
  });

  it("says signed in without a name when there is none", () => {
    for (const email of [undefined, ""]) {
      const page = renderSignedInPage(email);
      expect(page).toContain("<h1>You're signed in to the Stigmer CLI</h1>");
      expect(page).not.toContain("Signed in as");
    }
  });

  it("escapes what comes from outside", () => {
    expect(renderSignedInPage(`"a<b>&`)).toContain("&quot;a&lt;b&gt;&amp;");
    const error = renderErrorPage("<x>", "provider said <script>alert(1)</script>");
    expect(error).toContain("&lt;x&gt;");
    expect(error).toContain("provider said &lt;script&gt;alert(1)&lt;/script&gt;");
    expect(error).not.toContain("<script>");
  });

  it("says what went wrong, that nothing was saved, and where to go next", () => {
    const page = renderErrorPage("This sign-in didn't come from your terminal.");
    expect(page).toContain("<h1>Sign-in didn't finish</h1>");
    expect(page).toContain("<p>This sign-in didn't come from your terminal.</p>");
    expect(page).toContain("<p>Nothing was saved. Go back to your terminal for what to do next.</p>");
  });

  it("asks a person who opens the callback server by hand to finish on the page their terminal opened", () => {
    expect(HOLDING_PAGE).toContain("Finish signing in on the page your terminal opened.");
  });
});
