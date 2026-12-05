/**
 * The brand's text engine: words drawn as outlines, laid out by a font engine
 * from the brand's own files (brand/fonts/, named in type.ts), so a picture
 * looks the same on every machine instead of in whatever font the machine has.
 *
 * Every brand picture that carries words draws them here: the social card
 * (social-card.ts) one centred line at a time, the post picture
 * (post-picture.ts) in wrapped blocks. One function measures a line and the
 * same arithmetic draws it, so a line is never broken by one width and drawn
 * at another.
 *
 * The caller passes the engine (fontkit), and nothing here imports one. Each
 * line is one filled path whose words stay in the document as its
 * `aria-label`.
 */
import { readFile } from "node:fs/promises";
import type { CardFace } from "./type";

/** One drawing instruction of a glyph's outline, in font units, y up. */
interface OutlineCommand {
  readonly command: "moveTo" | "lineTo" | "quadraticCurveTo" | "bezierCurveTo" | "closePath";
  readonly args: readonly number[];
}

/** A shaped run: each glyph's outline and where the pen puts it. */
interface LaidOutRun {
  readonly glyphs: readonly { readonly path: { readonly commands: readonly OutlineCommand[] } }[];
  readonly positions: readonly {
    readonly xAdvance: number;
    readonly xOffset: number;
    readonly yOffset: number;
  }[];
}

/** An opened font, at its file's default instance. */
export interface EngineFont {
  readonly unitsPerEm: number;
  /** The height of a capital letter above the baseline, in font units. */
  readonly capHeight: number;
  layout(text: string): LaidOutRun;
}

/**
 * The font engine a caller passes: the two calls a picture makes, open a
 * file's bytes and lay out a run. fontkit's module satisfies it as it is
 * (`import * as fontkit from "fontkit"`).
 */
export interface FontEngine {
  create(data: Buffer): EngineFont | { readonly fonts: readonly unknown[] };
}

const SVG_COMMAND = {
  moveTo: "M",
  lineTo: "L",
  quadraticCurveTo: "Q",
  bezierCurveTo: "C",
  closePath: "Z",
} as const;

/** Open one of the brand's faces from `brand/fonts/`. */
export async function openFace(engine: FontEngine, face: CardFace): Promise<EngineFont> {
  const font = engine.create(
    await readFile(new URL(`./fonts/${face.file}`, import.meta.url)),
  );
  if (!("layout" in font)) {
    throw new Error(`${face.file} is a font collection; the brand draws from single fonts.`);
  }
  return font;
}

/** Where a line goes and how it is set. */
export interface LinePlacement {
  /** The x the line is anchored at. */
  readonly x: number;
  /** `middle` centres the line on `x`; `start` begins it there. */
  readonly anchor?: "middle" | "start";
  readonly baseline: number;
  readonly size: number;
  readonly tracking?: number;
  readonly fill: string;
}

const round = (value: number) => Math.round(value * 100) / 100;

function runWidth(run: LaidOutRun, scale: number, tracking: number): number {
  return (
    run.positions.reduce((sum, position) => sum + position.xAdvance * scale, 0) +
    tracking * Math.max(run.glyphs.length - 1, 0)
  );
}

/** How wide `text` draws at `size` with `tracking`, in pixels. */
export function lineWidth(font: EngineFont, text: string, size: number, tracking = 0): number {
  return runWidth(font.layout(text), size / font.unitsPerEm, tracking);
}

/** One line of words as a single filled path, anchored on `x`. */
export function outlinedLine(font: EngineFont, text: string, place: LinePlacement): string {
  const run = font.layout(text);
  const { glyphs, positions } = run;
  const scale = place.size / font.unitsPerEm;
  const tracking = place.tracking ?? 0;
  let penX =
    (place.anchor ?? "middle") === "middle"
      ? place.x - runWidth(run, scale, tracking) / 2
      : place.x;
  let d = "";
  glyphs.forEach((glyph, index) => {
    const { xAdvance, xOffset, yOffset } = positions[index];
    for (const { command, args } of glyph.path.commands) {
      const points = args.map((value, axis) =>
        axis % 2 === 0
          ? round(penX + (xOffset + value) * scale)
          : round(place.baseline - (yOffset + value) * scale),
      );
      d += SVG_COMMAND[command] + points.join(" ");
    }
    penX += xAdvance * scale + tracking;
  });
  return `<path aria-label="${escapeXml(text)}" fill="${place.fill}" d="${d}"/>`;
}

/** A box of wrapped words: where its first capital's top sits, and how many lines it holds. */
export interface TextBox {
  readonly x: number;
  readonly anchor?: "middle" | "start";
  /** Where the top of the first line's capitals sits. */
  readonly top: number;
  readonly size: number;
  /** The distance from one baseline to the next. */
  readonly lineHeight: number;
  readonly tracking?: number;
  readonly maxWidth: number;
  readonly maxLines: number;
  readonly fill: string;
}

/** Words that need more lines than their box holds, or one word wider than the box. */
export class TextDoesNotFit extends Error {
  constructor(
    readonly lines: number,
    readonly maxLines: number,
    readonly widerThanBox?: string,
  ) {
    super(
      widerThanBox === undefined
        ? `the words need ${lines} lines; the box holds ${maxLines}`
        : `"${widerThanBox}" is wider than the box`,
    );
    this.name = "TextDoesNotFit";
  }
}

/**
 * Break `text` greedily at spaces into lines no wider than `maxWidth`. A word
 * wider than `maxWidth` takes a line of its own, which the caller refuses.
 */
export function breakLines(
  font: EngineFont,
  text: string,
  size: number,
  tracking: number,
  maxWidth: number,
): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ").filter((part) => part !== "")) {
    const candidate = line === "" ? word : `${line} ${word}`;
    if (line !== "" && lineWidth(font, candidate, size, tracking) > maxWidth) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  }
  if (line !== "") lines.push(line);
  return lines;
}

/** A drawn block: its paths, the lines it broke into, and its last baseline. */
export interface TextBlock {
  readonly svg: string;
  readonly lines: readonly string[];
  readonly lastBaseline: number;
}

/**
 * Wrap `text` into `box` and draw each line, or refuse: words that need more
 * lines than the box holds throw `TextDoesNotFit`, and nothing shrinks to fit.
 */
export function textBlock(font: EngineFont, text: string, box: TextBox): TextBlock {
  const tracking = box.tracking ?? 0;
  const lines = breakLines(font, text, box.size, tracking, box.maxWidth);
  const tooWide = lines.find((line) => lineWidth(font, line, box.size, tracking) > box.maxWidth);
  if (tooWide !== undefined) throw new TextDoesNotFit(lines.length, box.maxLines, tooWide);
  if (lines.length > box.maxLines) throw new TextDoesNotFit(lines.length, box.maxLines);
  const firstBaseline = box.top + (font.capHeight * box.size) / font.unitsPerEm;
  const svg = lines
    .map((line, index) =>
      outlinedLine(font, line, {
        x: box.x,
        anchor: box.anchor ?? "start",
        baseline: round(firstBaseline + index * box.lineHeight),
        size: box.size,
        tracking,
        fill: box.fill,
      }),
    )
    .join("");
  return {
    svg,
    lines,
    lastBaseline: round(firstBaseline + (lines.length - 1) * box.lineHeight),
  };
}

export function escapeXml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
