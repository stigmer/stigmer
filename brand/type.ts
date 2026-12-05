/**
 * The brand's type: which face sets which words, and the files each face is
 * drawn from.
 *
 * Three roles. Display is Instrument Sans, the face the lockup's lettering is
 * drawn in, and it sets only the words a page is named by: page titles,
 * section headlines, the homepage's closing line, the header's "Stigmer", and
 * a film's headline and close. Everything else (paragraphs, buttons, row
 * titles, figures, code) is Geist and Geist Mono, the letters the product
 * itself uses (`sdk/theme/src/tokens.css`), so the words under a screenshot
 * read in the screenshot's own letters.
 *
 * The files sit beside this module in `fonts/`, vendored so that nothing that
 * draws the brand fetches a font: the website's build (`site/src/app/fonts.ts`),
 * the social card (`social-card.ts`) and the job film's test read them here.
 * The Geist pair is byte-identical to the console's
 * (`client-apps/web/src/app/fonts/`), which `__tests__/type.test.ts` holds.
 * Provenance and licences: `fonts/README.md`.
 */

/** One face as the brand uses it. */
export interface TypeFace {
  /** The family name, as the face's own name table and Google Fonts give it. */
  readonly family: string;
  /** The variable font file in `brand/fonts/`. */
  readonly file: string;
  /** The weight range the file covers, lowest first. */
  readonly weights: readonly [number, number];
  /** The licence file in `brand/fonts/` that the face ships under. */
  readonly licence: string;
}

export const TYPE = {
  /** Page titles, section headlines, the closing line, the name, a film's headline and close. */
  display: {
    family: "Instrument Sans",
    file: "InstrumentSans-Variable.woff2",
    weights: [400, 700],
    licence: "OFL-InstrumentSans.txt",
  },
  /** Every other word: paragraphs, buttons, row titles, figures. */
  sans: {
    family: "Geist",
    file: "Geist-Variable.woff2",
    weights: [100, 900],
    licence: "OFL-Geist.txt",
  },
  /** Code, commands, labels set in monospace. */
  mono: {
    family: "Geist Mono",
    file: "GeistMono-Variable.woff2",
    weights: [100, 900],
    licence: "OFL-Geist.txt",
  },
} as const satisfies Record<string, TypeFace>;

export type TypeRole = keyof typeof TYPE;

/** One fixed-weight face the social card draws from. */
export interface CardFace {
  readonly family: string;
  /** A file in `brand/fonts/` whose default instance is `weight`. */
  readonly file: string;
  readonly weight: number;
}

/**
 * The faces the social card outlines its words from, each read at its file's
 * default instance. The card never asks the font engine for a weight:
 * fontkit 2.0.4, the engine its callers pass, cannot instance a variable
 * WOFF2 (foliojs/fontkit#411 fixes it on fontkit's main, in no release yet).
 * So the headline reads a bold cut of Instrument Sans, made from the same
 * source, and the sentence and badges read the Geist files at their default,
 * 400. `__tests__/type.test.ts` reads each file's weight to hold this.
 */
export const CARD_TYPE = {
  headline: { family: TYPE.display.family, file: "InstrumentSans-Bold.woff2", weight: 700 },
  sentence: { family: TYPE.sans.family, file: TYPE.sans.file, weight: 400 },
  badge: { family: TYPE.mono.family, file: TYPE.mono.file, weight: 400 },
} as const satisfies Record<string, CardFace>;

/**
 * The hand the post pictures (post-picture.ts) write in: Virgil, the
 * handwriting Excalidraw drew its whiteboards in, so a post's picture reads
 * as a diagram drawn to explain one thing. Only the post pictures use it; the
 * site, the card and the console never do. It has one weight, 400, and no
 * arrow glyph: a picture draws its arrows as lines.
 */
export const HAND_TYPE = {
  family: "Virgil",
  file: "Virgil-Regular.woff2",
  weight: 400,
  licence: "OFL-Virgil.txt",
} as const satisfies CardFace & { readonly licence: string };
