// The pages the loopback callback server answers the browser with.
//
// Each is one self-contained document (no external asset, no script), so it
// renders at once and offline. They take the kit's standalone screen shape
// (`sdk/react/src/standalone-screen/StandaloneScreen.tsx`): the Stigmer mark,
// a 20/28 semibold title and a 14/20 muted line, centred on the background,
// near the top on a phone and in the middle from 640px up. The CLI cannot
// render the kit's React at sign-in, so the shape is restated here in plain
// HTML and CSS.
//
// Colours are the theme's own tokens, light and dark by
// `prefers-color-scheme`, written as the tokens' `oklch(…)` literals so there
// is no conversion to drift; `__tests__/pages.test.ts` holds each literal
// equal to `@stigmer/design-tokens/tokens.css`. The mark is the brand's
// shaded mark (`brand/logo-shaded.svg` and its white twin for dark), face by
// face, held equal to those files by the same test.
//
// Every word that comes from outside (an email, a provider's error) is
// escaped before it reaches the page.

/** The theme tokens the page draws with, as `@stigmer/design-tokens/tokens.css` declares them. */
export const PAGE_TOKENS = {
  light: {
    "--stgm-background": "oklch(0.99 0 0)",
    "--stgm-foreground": "oklch(0.15 0 0)",
    "--stgm-muted-foreground": "oklch(0.45 0 0)",
  },
  dark: {
    "--stgm-background": "oklch(0.145 0 0)",
    "--stgm-foreground": "oklch(0.96 0 0)",
    "--stgm-muted-foreground": "oklch(0.64 0 0)",
  },
} as const;

/** One face of the shaded mark: its path, and its fill on a light and on a dark page. */
export interface MarkFace {
  readonly face: string;
  readonly d: string;
  readonly light: string;
  readonly dark: string;
}

/** The brand's shaded mark (viewBox 0 0 34 34), face by face. */
export const MARK_FACES: readonly MarkFace[] = [
  {
    face: "inner-top",
    d: "M17.0000 8.0429L24.8931 12.7533L24.8931 21.4527L17.0000 26.0783L9.1069 21.4527L9.1069 12.7533Z",
    light: "#dcdcde",
    dark: "#58585c",
  },
  {
    face: "inner-left",
    d: "M9.1069 12.7533L17.0000 17.0800L24.8931 12.7533L24.8931 21.4527L17.0000 26.0783L9.1069 21.4527Z",
    light: "#c7c7ca",
    dark: "#424245",
  },
  {
    face: "inner-right",
    d: "M17.0000 17.0800L24.8931 12.7533L24.8931 21.4527L17.0000 26.0783Z",
    light: "#aeaeb2",
    dark: "#2c2c2e",
  },
  {
    face: "ring-top",
    d: "M5.5365 10.5532L16.7935 3.8824Q17.0000 3.7600 17.2065 3.8824L28.4635 10.5532Q28.6699 10.6755 28.6699 10.9155L24.3084 13.0724L17.0000 8.7109L9.6916 13.0724L5.3301 10.9155Q5.3301 10.6755 5.5365 10.5532ZM5.3301 10.9155L9.6916 13.0724L9.6916 13.3724L5.3301 11.0155ZM28.6699 10.9155L24.3084 13.0724L24.3084 13.3724L28.6699 11.0155Z",
    light: "#48484b",
    dark: "#ededed",
  },
  {
    face: "ring-left",
    d: "M5.3301 10.9155L5.3301 23.1664Q5.3301 23.4064 5.5371 23.5277L16.7929 30.1220Q16.8965 30.1827 17.0000 30.1827L17.0000 25.4103L9.6916 21.1274L9.6916 13.0724ZM17.0000 25.4103L17.2588 25.2586L17.2071 30.1220Q17.1036 30.1827 17.0000 30.1827Z",
    light: "#333336",
    dark: "#c7c7ca",
  },
  {
    face: "ring-right",
    d: "M28.6699 10.9155L28.6699 23.1664Q28.6699 23.4064 28.4629 23.5277L17.2071 30.1220Q17.1036 30.1827 17.0000 30.1827L17.0000 25.4103L24.3084 21.1274L24.3084 13.0724Z",
    light: "#1c1c1e",
    dark: "#9c9ca0",
  },
  {
    face: "bars",
    d: "M17.0000 25.7103L17.0000 17.0800L18.3752 16.3259L18.3752 24.9044ZM19.4361 24.2824L19.4361 15.7442L20.8114 14.9900L20.8114 23.4765ZM21.8723 22.8545L21.8723 14.4082L23.2475 13.6542L23.2475 22.0486Z",
    light: "#1c1c1e",
    dark: "#9c9ca0",
  },
];

function declarations(tokens: Readonly<Record<string, string>>): string {
  return Object.entries(tokens)
    .map(([name, value]) => `${name}:${value};`)
    .join("");
}

const STYLE = [
  `:root{${declarations(PAGE_TOKENS.light)}color-scheme:light dark}`,
  ...MARK_FACES.map((f) => `.f-${f.face}{fill:${f.light}}`),
  `@media (prefers-color-scheme:dark){:root{${declarations(PAGE_TOKENS.dark)}}${MARK_FACES.map((f) => `.f-${f.face}{fill:${f.dark}}`).join("")}}`,
  "*{box-sizing:border-box}",
  "body{margin:0;min-height:100vh;display:flex;align-items:flex-start;justify-content:center;padding:72px 16px 48px;background:var(--stgm-background);color:var(--stgm-foreground);font-family:system-ui,sans-serif;-webkit-font-smoothing:antialiased}",
  "@media (min-width:640px){body{align-items:center;padding-top:64px;padding-bottom:64px}}",
  "main{display:flex;width:100%;max-width:24rem;flex-direction:column;align-items:center;gap:16px;text-align:center}",
  "h1{margin:0;font-size:20px;line-height:28px;font-weight:600}",
  "p{margin:-8px 0 0;font-size:14px;line-height:20px;color:var(--stgm-muted-foreground)}",
  "p+p{margin-top:-8px}",
  "strong{font-weight:600;color:var(--stgm-foreground)}",
].join("");

const MARK = `<svg width="40" height="40" viewBox="0 0 34 34" aria-hidden="true">${MARK_FACES.map(
  (f) => `<path class="f-${f.face}" d="${f.d}"/>`,
).join("")}</svg>`;

function page(title: string, heading: string, lines: readonly string[]): string {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>${STYLE}</style></head><body><main>${MARK}<h1>${heading}</h1>${lines.map((line) => `<p>${line}</p>`).join("")}</main></body></html>`;
}

/** Answered on any other address of the callback server (only seen when someone opens it by hand). */
export const HOLDING_PAGE = page("Stigmer CLI", "Signing in to the Stigmer CLI", [
  "Finish signing in on the page your terminal opened.",
]);

/**
 * Answered once the sign-in is finished and saved. Names the person when the
 * provider said who they are (the ID token's email, for display only).
 */
export function renderSignedInPage(email?: string): string {
  const heading = "You're signed in to the Stigmer CLI";
  const who = email === undefined || email === "" ? [] : [`Signed in as <strong>${escapeHtml(email)}</strong>.`];
  return page(`${heading}`, heading, [...who, "Go back to your terminal; you can close this tab."]);
}

/**
 * Answered when the sign-in did not finish: the provider refused, the
 * callback carried no code or did not come from this terminal's request, or
 * the CLI stopped before it was done. `reason` says what happened;
 * `detail`, the provider's own words, when there are some.
 */
export function renderErrorPage(reason: string, detail?: string): string {
  const lines = [escapeHtml(reason)];
  if (detail !== undefined && detail !== "") lines.push(escapeHtml(detail));
  lines.push("Nothing was saved. Go back to your terminal for what to do next.");
  return page("Sign-in didn't finish", "Sign-in didn't finish", lines);
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
