/**
 * The brand's hand-drawn strokes: boxes, lines, arrows, circles, a tick and a
 * cross, drawn the way a whiteboard diagram is, for the post pictures
 * (post-picture.ts).
 *
 * The wobble comes from roughjs, the library Excalidraw draws with, through
 * its generator alone, so nothing here needs a canvas or a DOM. Every stroke
 * takes its seed from one counter started at the picture's own seed, so a
 * spec redraws the same picture every time, and two pictures with different
 * words wobble differently.
 */
import rough from "roughjs";
import type { Options } from "roughjs/bin/core";
import type { RoughGenerator } from "roughjs/bin/generator";

/** A point, in pixels of the picture. */
export type Point = readonly [number, number];

/** How a stroke is drawn: its ink, its width, and an optional dash or hatched fill. */
export interface Stroke {
  readonly ink: string;
  readonly width: number;
  /** Hatch the inside in this colour, as a whiteboard marker shades a box. */
  readonly hatch?: string;
  readonly dashed?: boolean;
}

/** The wobble every stroke shares: enough to read as drawn, not enough to look careless. */
const HAND = { roughness: 1.8, bowing: 1.4, fixedDecimalPlaceDigits: 2 } as const satisfies Options;

/** A stable seed from words: the same words always wobble the same way. */
export function seedFor(text: string): number {
  let hash = 2166136261;
  for (const char of text) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return (hash % 2147483646) + 1;
}

/** One picture's pen: each call draws one stroke as SVG paths, seeded in drawing order. */
export class Sketch {
  private readonly generator: RoughGenerator = rough.generator();
  private next: number;

  constructor(seed: number) {
    this.next = seed;
  }

  private paths(drawable: ReturnType<RoughGenerator["line"]>, stroke: Stroke): string {
    const dash = stroke.dashed ? ` stroke-dasharray="14 12"` : "";
    return this.generator
      .toPaths(drawable)
      .map(
        (path) =>
          `<path d="${path.d}" fill="${path.fill ?? "none"}" stroke="${path.stroke}" stroke-width="${path.strokeWidth}"` +
          ` stroke-linecap="round" stroke-linejoin="round"${path.stroke === stroke.ink ? dash : ""}/>`,
      )
      .join("");
  }

  private options(stroke: Stroke): Options {
    return {
      ...HAND,
      seed: this.next++,
      stroke: stroke.ink,
      strokeWidth: stroke.width,
      ...(stroke.hatch === undefined
        ? {}
        : { fill: stroke.hatch, fillStyle: "hachure", hachureGap: 12, fillWeight: 1.5 }),
    };
  }

  box(x: number, y: number, width: number, height: number, stroke: Stroke): string {
    return this.paths(this.generator.rectangle(x, y, width, height, this.options(stroke)), stroke);
  }

  line(from: Point, to: Point, stroke: Stroke): string {
    return this.paths(this.generator.line(from[0], from[1], to[0], to[1], this.options(stroke)), stroke);
  }

  /** A line with a two-stroke head at `to`. */
  arrow(from: Point, to: Point, stroke: Stroke): string {
    const angle = Math.atan2(to[1] - from[1], to[0] - from[0]);
    const head = 22;
    const barb = (turn: number): Point => [
      to[0] - head * Math.cos(angle + turn),
      to[1] - head * Math.sin(angle + turn),
    ];
    return this.line(from, to, stroke) + this.line(barb(-0.5), to, stroke) + this.line(barb(0.5), to, stroke);
  }

  ellipse(centerX: number, centerY: number, width: number, height: number, stroke: Stroke): string {
    return this.paths(this.generator.ellipse(centerX, centerY, width, height, this.options(stroke)), stroke);
  }

  /** A hand underline from `from` to `to`, sagging a little in the middle. */
  underline(from: Point, to: Point, stroke: Stroke): string {
    const middle: [number, number] = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2 - 5];
    return this.paths(
      this.generator.curve([[from[0], from[1]], middle, [to[0], to[1] + 2]], this.options(stroke)),
      stroke,
    );
  }

  /** A tick whose top right sits at (`x`, `y`), `size` across. */
  tick(x: number, y: number, size: number, stroke: Stroke): string {
    return this.paths(
      this.generator.linearPath(
        [
          [x - size, y + size * 0.6],
          [x - size * 0.66, y + size],
          [x, y],
        ],
        this.options(stroke),
      ),
      stroke,
    );
  }

  /** A cross in the square whose top left is (`x`, `y`), `size` across. */
  cross(x: number, y: number, size: number, stroke: Stroke): string {
    return this.line([x, y], [x + size, y + size], stroke) + this.line([x + size, y], [x, y + size], stroke);
  }
}
