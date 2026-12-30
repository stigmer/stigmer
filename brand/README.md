# Stigmer logo

Use **avatar.png** for GitHub, organization profiles, and other square or
circular avatar uploads. It is a 1024 × 1024 PNG of the shaded mark on a
graphite background.

The mark comes in two forms. The **shaded** mark lights each face of the hexagon
and of the inner cube in its own gray, so it reads as a solid object. It is the
default for website and docs headers,
lockups, avatars, sign-in branding, app icons, touch icons and social images.
The **flat** mark is one color; reserve it for tiny favicons, the menu bar icon,
and anywhere a single ink is required. There is no blanket 48 px cutoff: check
the artwork at its actual display size.

The logo uses two tones, never pure black or white: graphite `#1c1c1e` for the
dark mark and dark backgrounds, and light gray `#ededed` for the light mark and
light backgrounds. "White" in the file names below means this light tone.
`assets.mts` exports them as `BRAND_DARK` and `BRAND_LIGHT`; every generator
reads those names.

| File                    | Use                                                         |
| ----------------------- | ----------------------------------------------------------- |
| `avatar.png`            | Default profile image; shaded, background included          |
| `logo-shaded.png`       | Shaded mark for light backgrounds, transparent, 1024 × 1024 |
| `logo-shaded-white.png` | Shaded mark for dark backgrounds, transparent, 1024 × 1024  |
| `logo-shaded.svg`       | Shaded vector mark for light backgrounds                    |
| `logo-shaded-white.svg` | Shaded vector mark for dark backgrounds                     |
| `logo.png`              | Flat dark mark, transparent background, 1024 × 1024         |
| `logo-white.png`        | Flat white mark, transparent background, 1024 × 1024        |
| `logo.svg`              | Flat dark vector mark; the canonical outline                |
| `logo-white.svg`        | Flat white vector mark for dark backgrounds                 |

The default lockups are shaded. The `logo-lockup-flat` SVG and PNG files (with
`-white` variants) preserve the one-color pairing for single-ink uses.

Use **logo-lockup.svg** when the name should appear beside the symbol, such as a
website header, presentation or sponsorship listing. The horizontal pairing uses
Instrument Sans Semibold (600), with the lettering converted to outlines so it
displays without a font download. Keep its proportions and spacing.

| File                    | Use                                  |
| ----------------------- | ------------------------------------ |
| `logo-lockup.svg`       | Dark horizontal symbol and name      |
| `logo-lockup-white.svg` | White horizontal symbol and name     |
| `logo-lockup.png`       | Dark transparent upload, 1536 × 405  |
| `logo-lockup-white.png` | White transparent upload, 1536 × 405 |

The LinkedIn covers carry the words as well as the mark. Each is drawn for what
LinkedIn lays over it: the profile photo at the cover's lower left, the page
logo at the banner's.

| File                         | Use                                            |
| ---------------------------- | ---------------------------------------------- |
| `linkedin-cover.png`         | The founder's LinkedIn cover, 1584 × 396       |
| `linkedin-company-cover.png` | The Stigmer LinkedIn page's banner, 1128 × 191 |

Use the square symbol files for avatars, favicons, app icons and compact
navigation. Do not squeeze the horizontal pairing into a square upload.

Choose by the background where the image will appear. The transparent white
version can look blank in a white file preview. Keep the existing clear space;
avatar services can crop the square into a circle without clipping the mark.

## Words

`positioning.ts` holds what Stigmer is in the words every surface uses: the
headline, the subhead and the one sentence. The website's title, description,
social cards, web manifest and llms.txt, its Open Graph image, the web console's
description and the two LinkedIn covers all import them from there. Their public
form, with the rules for using them, is the "What Stigmer is, and who it is for"
section of `docs/vocabulary.md`. To change the words, change that section and
this file together; `__tests__/positioning.test.ts` fails, naming the copy,
while the vocabulary or "What is Stigmer?" disagrees, or while a site or
console source spells the words out instead of importing them. The docs front
page opens on putting an agent in the reader's app, in its own words, and the
same test holds it to them. The covers are uploads, which no test can read:
after a words change, run `npm run generate:brand` and upload both covers again
by hand.

`coding-agent-prompt.ts` holds the prompt a person pastes into their coding
agent to set Stigmer up in their app. The docs front page imports it. The setup
page (`docs/getting-started/coding-agent.mdx`), the console's first question and
the coding-agent plugin's README each spell it out, because none of them can
import this folder; `__tests__/coding-agent-prompt.test.ts` fails, naming the
copy, while one of them differs. To change the prompt, change this file and
those three together.

`agent-gets.ts` holds the five titles of what each customer's agent gets ("Its
own computer" to "Your keys, your servers"), the order every list says them in,
each one said as the visitor's worry with what a team would build, what Stigmer
gives and its proofs, and the three more things the homepage says we built. The
homepage's "hard parts" section and its "also built" strip render the claims,
the homepage's pictures read the titles through `site/src/lib/agent-gets.ts`,
and the job film in `marketing/` reads the titles here. A proof (`proof.ts`) is a
measured figure, a picture the visual suite draws, a public test quoted in its
own words, or a file or page; `__tests__/proofs.test.ts` fails, naming the
proof, when the test, the case, the picture or the page it names is gone, or
when a link names a heading its docs page no longer has.

`sandbox.ts` holds the homepage's section on the sandbox: its heading, the line
saying where it holds, and its three questions (what's on it, what it can
reach, what happens when nobody's using it), each answered with its sentences
and proofs. It shows the worked Environment file of
`docs/environments/index.mdx` as the real thing: `__tests__/sandbox.test.ts`
fails while the file here and that page's first YAML block differ, and
`make check-docs-yaml` holds the page's block to the API. It prints no wake
time; the sleep panel links to the hard parts' sandbox row, which reads
`measurements.ts`.

`job-story.ts` holds the job those pictures tell: a customer's names for it
(Northwind Books, `ledger.csv`, `variance-report.md`), its steps, the parts of
the picture and the rule for when each is shown and lit. The job film reads the
steps and the rule; the visual suite's story scenes, the pictures the homepage
and the docs show of the job, draw the names from it.

The film is an upload, like the covers: after a change to these titles, to the
job or to the words above, render it again (`marketing/README.md`) and replace
the posted copies.

## Type

`type.ts` holds the brand's three faces and the files in `fonts/` they are drawn
from:

- **Display, Instrument Sans**, the face the lockup's lettering is drawn in. It
  sets only the words a page is named by: page titles, section headlines (the
  heading a section is labelled by), the homepage's closing line, the name where
  it is live text, and a film's headline and closing sentence.
- **Sans, Geist**, the product's own face (`sdk/theme/src/tokens.css`), for
  every other word: paragraphs, buttons, row titles, figures such as the wake
  time and the price, and the docs' in-page headings.
- **Mono, Geist Mono**, for code, commands and monospaced labels.

So the words under a screenshot read in the screenshot's own letters, and a
visitor on any computer sees the same page. The files are vendored, not fetched:
the website's build loads them with `next/font/local` (`site/src/app/fonts.ts`),
and a build that fetches fonts from Google turns red when the fetch fails
(stigmer#1508). The Geist pair is a copy of the console's
(`client-apps/web/src/app/fonts/`), which `__tests__/type.test.ts` holds byte
for byte; `fonts/README.md` has each file's source and licence.

The social card draws its words as outlines laid out from these files, never as
text, so the link preview and the covers look the same on every machine, as the
lockup's outlined lettering does. Its headline reads a bold cut of Instrument
Sans (`fonts/README.md` says why).

The job film (`marketing/`) uses the same three faces, loaded from Google Fonts
when it is rendered by hand; its test holds the families to `type.ts`.

## Post pictures

`post-picture.ts` draws the one picture a product post carries: a release, a
new feature. It is 1080 × 1350, the tallest shape LinkedIn's feed shows
uncropped and one Bluesky shows whole. It is drawn the way someone explains a
thing on a whiteboard: a few boxes with short labels, hand-drawn arrows,
handwritten words, in chalk white on the brand's black. The words are written
in Virgil (`fonts/`, named `HAND_TYPE` in `type.ts`), the strokes come from
`sketch.ts`, and the shaded mark and `stigmer.ai` sit in the lower corner. It
stays black and white: the card's palette and one darker grey to hatch with.
Every picture is one of five layouts, filled with words:

| Layout   | For                                      | Says                                                                           |
| -------- | ---------------------------------------- | ------------------------------------------------------------------------------ |
| `flow`   | how the parts connect                    | a headline, 2 to 4 boxes with labelled arrows, and maybe a crossed/ticked fork |
| `route`  | a new flow, step by step                 | a headline and exactly three numbered steps, each a title and a note           |
| `change` | something that used to be manual         | a headline, then before and after, each a title and a line                     |
| `number` | news that is a count                     | a headline, a number of at most 6 characters, what it counts                   |
| `screen` | a feature the visual suite already draws | a headline, a `SHOWN` picture's name, a caption                                |

A phrase of the headline in `*asterisks*` is underlined by hand; no other
field takes them. A screen is always a picture the visual suite draws and
approves (`test/visual/src/shown.ts`), never one captured by hand, and only a
one-card picture: one drawn below 1.25 times its CSS size, such as a whole
1280px screen, is refused, because its words could not be read in a feed.

Every element sits where the layout states (`POST_LAYOUTS`), and nothing
shrinks to fit: words that need more lines than their box holds are refused,
naming the field (`steps[1].line needs 3 lines; its box holds 2`), so they are
said shorter and every picture of a layout looks like the last. No size is
below 28px. The strokes are seeded by the headline, so a spec draws the same
picture every time. A spec is JSON:

```json
{
  "layout": "flow",
  "headline": "How do you know your agent *really* called your tool?",
  "steps": [
    { "title": "Your coding agent", "arrow": "sets it up" },
    { "title": "An agent in your app", "arrow": "calls" },
    { "title": "Your tool" }
  ],
  "fork": {
    "crossed": { "title": "It says \"done!\"", "note": "not proof" },
    "ticked": { "title": "Its events show the call + result", "note": "setup ends here" }
  }
}
```

Draw it from the repository root:

```sh
npm run post-picture -- --spec flow.json --out flow.png
```

The command names the first wrong field of a spec before it draws, writes a
PNG of at most 2,000,000 bytes (Bluesky's limit for a post's image, so no app
re-encodes it into a softer JPEG), and prints the picture's alt text, which goes
on the post with it. The pictures are posted, not committed.

## Maintenance

Edit `logo.svg`, then run `npm run generate:brand` from the repository root. The
three-fin mark is a closed hexagonal enclosure with three broad, angled fins
joined to its lower-right wall, each rising the full height of the inner cube's
side. The inner negative space gives the impression of a cube. It is one filled
outline with a transparent interior; no strokes, masks, gradients or separate
dots are needed. `geometry.ts` and `shaded-geometry.ts` are generated for inline UI marks, and
`sdk/react/src/internal/stigmer-mark-paths.ts` is the console kit's copy of the outline (the kit
ships alone on npm, so it cannot import this folder); do not edit them directly. The brand tests
fail when the kit's copy drifts from `logo.svg`.

`source/shaded.svg` draws the shaded mark over the same outline as seven filled
faces, in this order: the inner cube's top, left and right, then the hexagon's
top, left and right, then the fins. Its fills are the tones for a dark
background; `SHADED_TONES` in `assets.mts` holds both lightings, and each face
is named by `data-face`. Where two faces meet, the face drawn first extends a
little under the next, so no background shows through the join. A change to the
outline in `logo.svg` must be made in `source/shaded.svg` too; the brand tests
fail when the two outlines drift apart.

The horizontal exports combine this same symbol with `source/wordmark.svg`, the
outlined lettering in a 260 × 96 frame. The lettering uses a 48-unit capital
height and -0.35-unit tracking, paired with a 96-unit symbol frame. The
generator lowers the lettering by 7.2 units for optical centering, equivalent to
3 px at the website header's 40 px height. Regenerate the exports with the same
`npm run generate:brand` command; do not edit the generated lockups or their
website copy. Changing this pairing does not change the symbol or the favicons.

Typeface credit:
[Instrument Sans](https://github.com/Instrument/instrument-sans), Copyright 2022
The Instrument Sans Project Authors, available under the
[SIL Open Font License 1.1](https://github.com/google/fonts/blob/main/ofl/instrumentsans/OFL.txt).
The font files themselves are in `fonts/` (see "Type" above).

The website, web console and desktop icon generators read these same sources.
Their favicon, touch-icon, PWA, ICO and ICNS sizes are platform outputs, not
additional logo choices. Regenerate them with:

```sh
npm run generate-images --prefix site
npm run generate-images -w web
npm run generate:icons -w desktop
```

`outline.ts` is the text engine both pictures draw their words with: each line
an outline laid out from `fonts/`, measured and drawn by the same arithmetic.
`social-card.ts` holds the social card's three layouts: the website's Open Graph
image, which the website generator draws, and the two LinkedIn covers, which
`npm run generate:brand` draws. Each layout states where its mark, words and
badges sit; change a layout there, not in a generator.

Desktop ICNS generation requires macOS's `iconutil`. The desktop generator also
refreshes the monochrome tray icon. The website generator refreshes the README
banner. Test the pipeline with `npm run test:brand`, which first typechecks every
file here (`tsconfig.json`).

## Artwork provenance

The mark adapts [Cubicle from Logodust](https://www.logodust.com/), replacing
its four fine interior bars with three broader fins. The underlying artwork is
available for commercial and noncommercial use under the
[Logodust license](https://www.logodust.com/license.html). Downloaded marks are
nonexclusive and cannot be claimed or trademarked. The repository's software
license does not supersede these artwork terms. See `LICENSE.txt` for the source
and the published terms.
