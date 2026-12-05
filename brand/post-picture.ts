/**
 * The post picture: one 1080 × 1350 image that says a product post's news at
 * a glance, drawn the way someone explains a thing on a whiteboard: a few
 * boxes with short labels, hand-drawn arrows between them, and handwritten
 * words, in chalk white on the brand's black.
 *
 * A picture is a spec, not a drawing: one of five named layouts and the words
 * that fill it. `route` is three numbered steps, `flow` is boxes joined by
 * labelled arrows and, if it helps, a fork into a crossed-out and a ticked
 * end, `change` is before and after, `number` is one figure and what it
 * counts, and `screen` is one card the visual suite draws
 * (test/visual/src/shown.ts) in a hand-drawn frame. Every element sits where
 * the layout states, as data, the way SOCIAL_CARDS states its positions, so
 * every picture of a layout looks like the last one.
 *
 * Nothing shrinks to fit. Words that need more lines than their box holds
 * throw `PostPictureDoesNotFit`, naming the field, and the words are said
 * shorter instead. 4:5 is the tallest shape LinkedIn's feed shows uncropped,
 * and Bluesky shows it whole.
 *
 * The words are outlines from the brand's text engine (outline.ts) in the
 * hand `HAND_TYPE` names; the strokes come from sketch.ts, seeded by the
 * headline, so a spec always redraws the same picture. It stays black and
 * white: the card's palette (`CARD_COLORS`) and one darker grey for hatching.
 * The shaded mark and `stigmer.ai` sit in the lower corner, as on every brand
 * picture. The caller passes the font engine and rasterises, as for the
 * card; for `screen` it also places the picture's PNG in the returned
 * `screenSlot` (post-picture-cli.ts does both).
 */
import { SHOWN, SHOWN_SCALE, type Shown } from "../test/visual/src/shown";
import { brandShadedSvg, SHADED_TONES } from "./assets.mjs";
import {
  breakLines,
  type EngineFont,
  escapeXml,
  type FontEngine,
  lineWidth,
  openFace,
  outlinedLine,
  TextDoesNotFit,
  textBlock,
} from "./outline";
import { Sketch, type Stroke, seedFor } from "./sketch";
import { CARD_COLORS } from "./social-card";
import { CARD_TYPE, HAND_TYPE } from "./type";

/** One field's text box: its size, the distance between baselines, how many lines it holds. */
export interface PostTextStyle {
  readonly size: number;
  readonly lineHeight: number;
  readonly maxLines: number;
  readonly tracking?: number;
}

/** The picture's inks: chalk for what matters, a softer grey for notes, a dark grey to hatch with. */
export const POST_COLORS = {
  board: CARD_COLORS.vignetteOuter,
  boardLight: CARD_COLORS.vignetteInner,
  chalk: CARD_COLORS.headline,
  note: CARD_COLORS.muted,
  hatch: SHADED_TONES.dark["inner-right"],
} as const;

/** The picture's size, margins and the parts every layout shares. */
export const POST_PICTURE = {
  width: 1080,
  height: 1350,
  /** The left and right margin; the measure between them is 936. */
  margin: 72,
  vignette: { cx: "50%", cy: "30%" },
  /** The headline's capitals start here, in every layout. A phrase in *asterisks* is underlined. */
  headline: { top: 104, size: 64, lineHeight: 82, maxLines: 2 },
  /** The underline sits this far under its line's baseline. */
  underlineDrop: 20,
  /** The chalk line every box and arrow is drawn with. */
  stroke: 3,
  /** The mark and `stigmer.ai` in the lower left. */
  footer: { markSize: 48, bottom: 72, gap: 18, label: { size: 28, lineHeight: 28, maxLines: 1 } },
} as const;

/** What each layout adds under the headline, in pixels of the picture. */
export const POST_LAYOUTS = {
  /** Three numbered boxes down the picture, each with a note under it, joined by arrows. */
  route: {
    /** Each step's box top. */
    tops: [330, 590, 850],
    box: { x: 168, width: 840, height: 100 },
    /** The number's hand-drawn circle, left of the box, centred on it. */
    stop: { centerX: 104, diameter: 64, label: { size: 36, lineHeight: 36, maxLines: 1 } },
    title: { size: 44, lineHeight: 52, maxLines: 1 },
    /** From the box's bottom to the note's first capitals. */
    noteGap: 26,
    note: { size: 32, lineHeight: 40, maxLines: 2 },
  },
  /**
   * Two to four boxes down the middle, each arrow between them labelled if
   * the spec says what it does, and optionally a fork under the last box into
   * a crossed-out end and a ticked one.
   */
  flow: {
    firstTop: 330,
    /** From one box's top to the next. */
    stride: 190,
    box: { width: 560, height: 96 },
    title: { size: 44, lineHeight: 52, maxLines: 1 },
    arrowLabel: { size: 32, lineHeight: 32, maxLines: 1 },
    maxSteps: 4,
    /** With a fork, the steps leave room for it. */
    maxStepsWithFork: 3,
    fork: {
      /** From the last box's bottom to the ends' tops. */
      gap: 134,
      box: { width: 448, height: 150 },
      between: 56,
      title: { size: 38, lineHeight: 50, maxLines: 2 },
      noteGap: 30,
      note: { size: 32, lineHeight: 32, maxLines: 1 },
      mark: 60,
    },
  },
  /** Before, an arrow, then after: the old way dashed and crossed out, the new way hatched and ticked. */
  change: {
    panels: [
      { label: "before", labelTop: 320, top: 386, height: 250 },
      { label: "after", labelTop: 722, top: 788, height: 250 },
    ],
    label: { size: 34, lineHeight: 34, maxLines: 1 },
    padding: 32,
    title: { size: 44, lineHeight: 52, maxLines: 2 },
    titleToLine: 24,
    line: { size: 32, lineHeight: 40, maxLines: 2 },
    mark: 40,
  },
  /** One figure, big and circled, and the line that says what it counts. */
  number: {
    figure: { top: 500, size: 220, lineHeight: 220, maxLines: 1 },
    figureMaxLength: 6,
    /** The circle around the figure reaches this far past it. */
    ring: { padX: 70, padY: 72 },
    lineTop: 820,
    line: { size: 44, lineHeight: 54, maxLines: 3 },
  },
  /**
   * One card of the product as the visual suite draws it, in a hand-drawn
   * frame, with a caption. The picture and its caption sit centred between
   * `band.top` and `band.bottom`, since a card's height varies with the card.
   */
  screen: {
    band: { top: 300, bottom: 1180 },
    slot: { maxWidth: 936, maxHeight: 740 },
    /** No picture draws smaller than this many picture pixels per CSS pixel, so its words stay legible. */
    minScale: 1.25,
    radius: 16,
    frameGap: 10,
    captionGap: 44,
    caption: { size: 36, lineHeight: 46, maxLines: 2 },
  },
} as const;

/** A titled step or side, said in a title and one line. */
export interface PostPoint {
  readonly title: string;
  readonly line: string;
}

/** One box of a flow, and what the arrow leaving it does. */
export interface FlowStep {
  readonly title: string;
  /** The label on the arrow to the next box; the last box has none. */
  readonly arrow?: string;
}

/** One end of a flow's fork: a short title in its box, a note under it. */
export interface ForkEnd {
  readonly title: string;
  readonly note: string;
}

export type PostPictureSpec =
  | {
      readonly layout: "route";
      readonly headline: string;
      readonly steps: readonly [PostPoint, PostPoint, PostPoint];
    }
  | {
      readonly layout: "flow";
      readonly headline: string;
      readonly steps: readonly FlowStep[];
      readonly fork?: { readonly crossed: ForkEnd; readonly ticked: ForkEnd };
    }
  | {
      readonly layout: "change";
      readonly headline: string;
      readonly before: PostPoint;
      readonly after: PostPoint;
    }
  | {
      readonly layout: "number";
      readonly headline: string;
      readonly figure: string;
      readonly line: string;
    }
  | {
      readonly layout: "screen";
      readonly headline: string;
      /** The `name` of a SHOWN picture. */
      readonly screen: string;
      readonly caption: string;
    };

export type PostLayout = PostPictureSpec["layout"];

export const POST_LAYOUT_NAMES = Object.keys(POST_LAYOUTS) as readonly PostLayout[];

/** A spec whose shape is wrong, naming the first wrong field. */
export class PostPictureSpecError extends Error {
  constructor(
    readonly field: string,
    problem: string,
  ) {
    super(`${field}: ${problem}`);
    this.name = "PostPictureSpecError";
  }
}

/** Words that do not fit their box, naming the field. */
export class PostPictureDoesNotFit extends Error {
  constructor(
    readonly field: string,
    readonly lines: number,
    readonly maxLines: number,
    readonly widerThanBox?: string,
  ) {
    super(
      widerThanBox === undefined
        ? `${field} needs ${lines} lines; its box holds ${maxLines}. Say it shorter.`
        : `${field}: "${widerThanBox}" is wider than its box. Say it shorter.`,
    );
    this.name = "PostPictureDoesNotFit";
  }
}

/** Where the caller places the screen's PNG, in pixels of the picture. */
export interface ScreenSlot {
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly radius: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function onlyFields(value: Record<string, unknown>, field: string, allowed: readonly string[]): void {
  const unknown = Object.keys(value).find((key) => !allowed.includes(key));
  if (unknown !== undefined) {
    throw new PostPictureSpecError(
      field === "" ? unknown : `${field}.${unknown}`,
      `unknown field; ${field === "" ? "this layout" : field} takes ${allowed.join(", ")}`,
    );
  }
}

function words(value: Record<string, unknown>, key: string, field = key): string {
  const text = value[key];
  if (typeof text !== "string") throw new PostPictureSpecError(field, "must be a string");
  const said = text.trim().replace(/\s+/g, " ");
  if (said === "") throw new PostPictureSpecError(field, "must say something");
  if (key !== "headline" && said.includes("*")) {
    throw new PostPictureSpecError(field, "only the headline marks a phrase with *asterisks*");
  }
  return said;
}

/** The headline's words without the emphasis marks, and which words are underlined. */
export function headlineWords(headline: string): { readonly plain: string; readonly underlined: readonly boolean[] } {
  const underlined: boolean[] = [];
  let inside = false;
  const plain = headline
    .split(" ")
    .map((word) => {
      const opens = word.startsWith("*");
      const closes = word.endsWith("*") && (word.length > 1 || !opens);
      underlined.push(inside || opens);
      if (opens) inside = true;
      if (closes) inside = false;
      return word.replace(/^\*|\*$/g, "");
    })
    .join(" ");
  return { plain, underlined };
}

function headlineField(json: Record<string, unknown>): string {
  const headline = words(json, "headline");
  const stars = headline.split("*").length - 1;
  const misplaced = headline.split(" ").some((word) => word.slice(1, -1).includes("*"));
  if (stars % 2 !== 0 || misplaced) {
    throw new PostPictureSpecError("headline", "marks a phrase as *a phrase*, the asterisks paired at word edges");
  }
  return headline;
}

function point(value: unknown, field: string): PostPoint {
  if (!isRecord(value)) throw new PostPictureSpecError(field, "must be an object with a title and a line");
  onlyFields(value, field, ["title", "line"]);
  return { title: words(value, "title", `${field}.title`), line: words(value, "line", `${field}.line`) };
}

function forkEnd(value: unknown, field: string): ForkEnd {
  if (!isRecord(value)) throw new PostPictureSpecError(field, "must be an object with a title and a note");
  onlyFields(value, field, ["title", "note"]);
  return { title: words(value, "title", `${field}.title`), note: words(value, "note", `${field}.note`) };
}

/** The SHOWN picture a `screen` spec names, held to the size a post can show legibly. */
export function shownForPost(name: string): Shown {
  const shown = SHOWN.find((entry) => entry.name === name);
  if (shown === undefined) {
    throw new PostPictureSpecError("screen", `"${name}" is not a picture the visual suite draws (test/visual/src/shown.ts)`);
  }
  const { width, height } = shown.clip ?? shown.viewport;
  const { maxWidth, maxHeight } = POST_LAYOUTS.screen.slot;
  const scale = Math.min(maxWidth / width, maxHeight / height, SHOWN_SCALE);
  if (scale < POST_LAYOUTS.screen.minScale) {
    throw new PostPictureSpecError(
      "screen",
      `"${name}" is ${width} × ${height} CSS px, a whole screen; at post size its words would draw at ${scale.toFixed(2)}× and could not be read. Use a one-card picture.`,
    );
  }
  return shown;
}

/**
 * Turn parsed JSON into a typed spec, or throw `PostPictureSpecError` naming
 * the first wrong field. Whitespace in the words is collapsed.
 */
export function parsePostPicture(json: unknown): PostPictureSpec {
  if (!isRecord(json)) throw new PostPictureSpecError("spec", "must be a JSON object");
  const layout = json.layout;
  if (typeof layout !== "string" || !(POST_LAYOUT_NAMES as readonly string[]).includes(layout)) {
    throw new PostPictureSpecError("layout", `must be one of ${POST_LAYOUT_NAMES.join(", ")}`);
  }
  const named = layout as PostLayout;
  switch (named) {
    case "route": {
      onlyFields(json, "", ["layout", "headline", "steps"]);
      const headline = headlineField(json);
      const steps = json.steps;
      if (!Array.isArray(steps) || steps.length !== 3) {
        throw new PostPictureSpecError("steps", "must be exactly three steps");
      }
      return {
        layout: "route",
        headline,
        steps: [point(steps[0], "steps[0]"), point(steps[1], "steps[1]"), point(steps[2], "steps[2]")],
      };
    }
    case "flow": {
      onlyFields(json, "", ["layout", "headline", "steps", "fork"]);
      const headline = headlineField(json);
      const { maxSteps, maxStepsWithFork } = POST_LAYOUTS.flow;
      const most = json.fork === undefined ? maxSteps : maxStepsWithFork;
      const steps = json.steps;
      if (!Array.isArray(steps) || steps.length < 2 || steps.length > most) {
        throw new PostPictureSpecError(
          "steps",
          `must be 2 to ${most} boxes${json.fork === undefined ? "" : " when the flow forks"}`,
        );
      }
      const parsed = steps.map((step: unknown, index): FlowStep => {
        const field = `steps[${index}]`;
        if (!isRecord(step)) throw new PostPictureSpecError(field, "must be an object with a title");
        onlyFields(step, field, ["title", "arrow"]);
        const title = words(step, "title", `${field}.title`);
        if (step.arrow === undefined) return { title };
        if (index === steps.length - 1) {
          throw new PostPictureSpecError(`${field}.arrow`, "the last box has no arrow after it");
        }
        return { title, arrow: words(step, "arrow", `${field}.arrow`) };
      });
      if (json.fork === undefined) return { layout: "flow", headline, steps: parsed };
      if (!isRecord(json.fork)) throw new PostPictureSpecError("fork", "must be an object with crossed and ticked");
      onlyFields(json.fork, "fork", ["crossed", "ticked"]);
      return {
        layout: "flow",
        headline,
        steps: parsed,
        fork: { crossed: forkEnd(json.fork.crossed, "fork.crossed"), ticked: forkEnd(json.fork.ticked, "fork.ticked") },
      };
    }
    case "change": {
      onlyFields(json, "", ["layout", "headline", "before", "after"]);
      return {
        layout: "change",
        headline: headlineField(json),
        before: point(json.before, "before"),
        after: point(json.after, "after"),
      };
    }
    case "number": {
      onlyFields(json, "", ["layout", "headline", "figure", "line"]);
      const headline = headlineField(json);
      const figure = words(json, "figure");
      if (figure.length > POST_LAYOUTS.number.figureMaxLength) {
        throw new PostPictureSpecError("figure", `must be at most ${POST_LAYOUTS.number.figureMaxLength} characters`);
      }
      return { layout: "number", headline, figure, line: words(json, "line") };
    }
    case "screen": {
      onlyFields(json, "", ["layout", "headline", "screen", "caption"]);
      const headline = headlineField(json);
      const screen = words(json, "screen");
      shownForPost(screen);
      return { layout: "screen", headline, screen, caption: words(json, "caption") };
    }
    default: {
      const exhaustive: never = named;
      throw new PostPictureSpecError("layout", `unknown layout ${String(exhaustive)}`);
    }
  }
}

/** The picture's alt text: every word it shows, in reading order. */
export function postPictureAlt(spec: PostPictureSpec): string {
  const sentence = (text: string) => (/[.!?:]$/.test(text) ? text : `${text}.`);
  const headline = sentence(headlineWords(spec.headline).plain);
  switch (spec.layout) {
    case "route":
      return [
        headline,
        ...spec.steps.map((step, index) => `${index + 1}. ${sentence(step.title)} ${sentence(step.line)}`),
      ].join(" ");
    case "flow": {
      const chain = spec.steps
        .map((step) => (step.arrow === undefined ? step.title : `${step.title}, which ${step.arrow},`))
        .join(" then ");
      const fork =
        spec.fork === undefined
          ? []
          : [
              `Crossed out: ${sentence(spec.fork.crossed.title)} ${sentence(spec.fork.crossed.note)}`,
              `Ticked: ${sentence(spec.fork.ticked.title)} ${sentence(spec.fork.ticked.note)}`,
            ];
      return [headline, `A diagram: ${sentence(chain)}`, ...fork].join(" ");
    }
    case "change":
      return [
        headline,
        `Before: ${sentence(spec.before.title)} ${sentence(spec.before.line)}`,
        `After: ${sentence(spec.after.title)} ${sentence(spec.after.line)}`,
      ].join(" ");
    case "number":
      return `${headline} ${spec.figure}: ${sentence(spec.line)}`;
    case "screen":
      return `${headline} Screenshot: ${sentence(shownForPost(spec.screen).title)} ${sentence(spec.caption)}`;
    default: {
      const exhaustive: never = spec;
      return exhaustive;
    }
  }
}

/** The opened faces a picture draws from. */
interface Faces {
  readonly hand: EngineFont;
  readonly label: EngineFont;
}

interface Place {
  readonly x: number;
  readonly top: number;
  readonly maxWidth: number;
  readonly fill: string;
  readonly anchor?: "middle" | "start";
}

/** Draw one field into its box, wrapped in a group named by the field, or refuse naming it. */
function field(
  name: string,
  font: EngineFont,
  text: string,
  style: PostTextStyle,
  place: Place,
): { readonly svg: string; readonly lines: readonly string[]; readonly lastBaseline: number } {
  try {
    const block = textBlock(font, text, { ...style, ...place });
    return { svg: `<g data-field="${name}">${block.svg}</g>`, lines: block.lines, lastBaseline: block.lastBaseline };
  } catch (error) {
    if (error instanceof TextDoesNotFit) {
      throw new PostPictureDoesNotFit(name, error.lines, error.maxLines, error.widerThanBox);
    }
    throw error;
  }
}

const capHeight = (font: EngineFont, size: number) => (font.capHeight * size) / font.unitsPerEm;

/** The top of a line's capitals that follows a baseline by `gap`. */
const after = (baseline: number, gap: number, font: EngineFont, size: number) =>
  baseline + gap + size - capHeight(font, size);

/** A field centred in a box, both ways: its lines are counted first, then the block is set in the middle. */
function centred(
  name: string,
  font: EngineFont,
  text: string,
  style: PostTextStyle,
  box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly padding: number },
  fill: string,
): string {
  const lines = breakLines(font, text, style.size, style.tracking ?? 0, box.width - 2 * box.padding).length;
  const blockHeight = capHeight(font, style.size) + (Math.min(lines, style.maxLines) - 1) * style.lineHeight;
  return field(name, font, text, style, {
    x: box.x + box.width / 2,
    anchor: "middle",
    top: box.y + (box.height - blockHeight) / 2,
    maxWidth: box.width - 2 * box.padding,
    fill,
  }).svg;
}

const MEASURE = POST_PICTURE.width - 2 * POST_PICTURE.margin;
const CHALK: Stroke = { ink: POST_COLORS.chalk, width: POST_PICTURE.stroke };
const NOTE: Stroke = { ink: POST_COLORS.note, width: POST_PICTURE.stroke };

function headlineSvg(spec: PostPictureSpec, faces: Faces, sketch: Sketch): string {
  const { margin, headline: style, underlineDrop } = POST_PICTURE;
  const { plain, underlined } = headlineWords(spec.headline);
  const drawn = field("headline", faces.hand, plain, style, {
    x: margin,
    top: style.top,
    maxWidth: MEASURE,
    fill: POST_COLORS.chalk,
  });
  let underlines = "";
  let index = 0;
  drawn.lines.forEach((line, row) => {
    const baseline = style.top + capHeight(faces.hand, style.size) + row * style.lineHeight;
    const lineWords = line.split(" ");
    let start = -1;
    const close = (end: number) => {
      const before = lineWords.slice(0, start).join(" ");
      const x0 = margin + (before === "" ? 0 : lineWidth(faces.hand, `${before} `, style.size));
      const x1 = margin + lineWidth(faces.hand, lineWords.slice(0, end).join(" "), style.size);
      underlines += sketch.underline([x0 - 4, baseline + underlineDrop], [x1 + 4, baseline + underlineDrop], {
        ...CHALK,
        width: 4,
      });
      start = -1;
    };
    lineWords.forEach((_, column) => {
      if (underlined[index + column] && start < 0) start = column;
      if (!underlined[index + column] && start >= 0) close(column);
    });
    if (start >= 0) close(lineWords.length);
    index += lineWords.length;
  });
  return drawn.svg + underlines;
}

function routeSvg(spec: Extract<PostPictureSpec, { layout: "route" }>, faces: Faces, sketch: Sketch): string {
  const { tops, box, stop, title, noteGap, note } = POST_LAYOUTS.route;
  return spec.steps
    .map((step, index) => {
      const top = tops[index];
      const middle = top + box.height / 2;
      const circle = sketch.ellipse(stop.centerX, middle, stop.diameter, stop.diameter, CHALK);
      const number = outlinedLine(faces.hand, String(index + 1), {
        x: stop.centerX,
        baseline: middle + capHeight(faces.hand, stop.label.size) / 2,
        size: stop.label.size,
        fill: POST_COLORS.chalk,
      });
      const next = tops[index + 1];
      const arrow =
        next === undefined
          ? ""
          : sketch.arrow(
              [stop.centerX, middle + stop.diameter / 2 + 12],
              [stop.centerX, next + box.height / 2 - stop.diameter / 2 - 12],
              CHALK,
            );
      return (
        circle +
        number +
        arrow +
        sketch.box(box.x, top, box.width, box.height, CHALK) +
        centred(`steps[${index}].title`, faces.hand, step.title, title, { ...box, y: top, padding: 24 }, POST_COLORS.chalk) +
        field(`steps[${index}].line`, faces.hand, step.line, note, {
          x: box.x + 8,
          top: top + box.height + noteGap,
          maxWidth: box.width - 16,
          fill: POST_COLORS.note,
        }).svg
      );
    })
    .join("");
}

function flowSvg(spec: Extract<PostPictureSpec, { layout: "flow" }>, faces: Faces, sketch: Sketch): string {
  const { firstTop, stride, box, title, arrowLabel, fork } = POST_LAYOUTS.flow;
  const centerX = POST_PICTURE.width / 2;
  const left = centerX - box.width / 2;
  let svg = "";
  spec.steps.forEach((step, index) => {
    const top = firstTop + index * stride;
    svg +=
      sketch.box(left, top, box.width, box.height, CHALK) +
      centred(`steps[${index}].title`, faces.hand, step.title, title, { x: left, y: top, ...box, padding: 24 }, POST_COLORS.chalk);
    if (index < spec.steps.length - 1) {
      const from = top + box.height + 10;
      const to = top + stride - 10;
      svg += sketch.arrow([centerX, from], [centerX, to], CHALK);
      if (step.arrow !== undefined) {
        svg += field(`steps[${index}].arrow`, faces.hand, step.arrow, arrowLabel, {
          x: centerX + 30,
          top: (from + to) / 2 - capHeight(faces.hand, arrowLabel.size) / 2,
          maxWidth: POST_PICTURE.width - POST_PICTURE.margin - centerX - 30,
          fill: POST_COLORS.note,
        }).svg;
      }
    }
  });
  if (spec.fork === undefined) return svg;

  const lastBottom = firstTop + (spec.steps.length - 1) * stride + box.height;
  const top = lastBottom + fork.gap;
  const crossedX = (POST_PICTURE.width - 2 * fork.box.width - fork.between) / 2;
  const tickedX = crossedX + fork.box.width + fork.between;
  svg += sketch.arrow([centerX - 40, lastBottom + 10], [crossedX + fork.box.width / 2 + 40, top - 14], CHALK);
  svg += sketch.arrow([centerX + 40, lastBottom + 10], [tickedX + fork.box.width / 2 - 40, top - 14], CHALK);
  const ends = [
    { name: "fork.crossed", end: spec.fork.crossed, x: crossedX, stroke: { ...NOTE, dashed: true }, ink: POST_COLORS.note },
    { name: "fork.ticked", end: spec.fork.ticked, x: tickedX, stroke: { ...CHALK, width: 4, hatch: POST_COLORS.hatch }, ink: POST_COLORS.chalk },
  ] as const;
  for (const { name, end, x, stroke, ink } of ends) {
    svg +=
      sketch.box(x, top, fork.box.width, fork.box.height, stroke) +
      centred(`${name}.title`, faces.hand, end.title, fork.title, { x, y: top, ...fork.box, padding: 24 }, ink) +
      field(`${name}.note`, faces.hand, end.note, fork.note, {
        x: x + fork.box.width / 2,
        anchor: "middle",
        top: top + fork.box.height + fork.noteGap,
        maxWidth: fork.box.width,
        fill: POST_COLORS.note,
      }).svg;
  }
  svg += sketch.cross(crossedX + 16, top - fork.mark - 16, fork.mark, { ...CHALK, width: 5 });
  svg += sketch.tick(tickedX + fork.box.width - 16, top - fork.mark - 20, fork.mark, { ...CHALK, width: 6 });
  return svg;
}

function changeSvg(spec: Extract<PostPictureSpec, { layout: "change" }>, faces: Faces, sketch: Sketch): string {
  const { panels, label, padding, title, titleToLine, line, mark } = POST_LAYOUTS.change;
  const x = POST_PICTURE.margin;
  const sides = [
    { name: "before", point: spec.before, stroke: { ...NOTE, dashed: true }, ink: POST_COLORS.note },
    { name: "after", point: spec.after, stroke: { ...CHALK, width: 4, hatch: POST_COLORS.hatch }, ink: POST_COLORS.chalk },
  ] as const;
  const drawn = sides.map((side, index) => {
    const panel = panels[index];
    const labelField = field(`${side.name}.label`, faces.hand, panel.label, label, {
      x,
      top: panel.labelTop,
      maxWidth: MEASURE,
      fill: POST_COLORS.note,
    });
    const labelEnd = x + lineWidth(faces.hand, panel.label, label.size) + 24;
    const markTop = panel.labelTop - 6;
    const sign =
      index === 0
        ? sketch.cross(labelEnd, markTop, mark, { ...CHALK, width: 5 })
        : sketch.tick(labelEnd + mark, markTop - 8, mark, { ...CHALK, width: 6 });
    const drawnTitle = field(`${side.name}.title`, faces.hand, side.point.title, title, {
      x: x + padding,
      top: panel.top + padding,
      maxWidth: MEASURE - 2 * padding,
      fill: side.ink,
    });
    const drawnLine = field(`${side.name}.line`, faces.hand, side.point.line, line, {
      x: x + padding,
      top: after(drawnTitle.lastBaseline, titleToLine, faces.hand, line.size),
      maxWidth: MEASURE - 2 * padding,
      fill: POST_COLORS.note,
    });
    return labelField.svg + sign + sketch.box(x, panel.top, MEASURE, panel.height, side.stroke) + drawnTitle.svg + drawnLine.svg;
  });
  const gapTop = panels[0].top + panels[0].height;
  const centerX = POST_PICTURE.width / 2;
  return drawn[0] + sketch.arrow([centerX, gapTop + 14], [centerX, panels[1].labelTop - 14], CHALK) + drawn[1];
}

function numberSvg(spec: Extract<PostPictureSpec, { layout: "number" }>, faces: Faces, sketch: Sketch): string {
  const { figure, ring, lineTop, line } = POST_LAYOUTS.number;
  const centerX = POST_PICTURE.width / 2;
  const width = lineWidth(faces.hand, spec.figure, figure.size);
  const cap = capHeight(faces.hand, figure.size);
  return (
    field("figure", faces.hand, spec.figure, figure, {
      x: centerX,
      anchor: "middle",
      top: figure.top,
      maxWidth: MEASURE - 2 * ring.padX,
      fill: POST_COLORS.chalk,
    }).svg +
    sketch.ellipse(centerX, figure.top + cap / 2, width + 2 * ring.padX, cap + 2 * ring.padY, { ...CHALK, width: 4 }) +
    field("line", faces.hand, spec.line, line, {
      x: centerX,
      anchor: "middle",
      top: lineTop,
      maxWidth: MEASURE,
      fill: POST_COLORS.note,
    }).svg
  );
}

/**
 * Where a SHOWN picture goes: as large as the slot allows, never past its own
 * pixels, centred across, and centred down the band with its caption below.
 */
function screenSlotFor(name: string, captionLines: number, captionFont: EngineFont): ScreenSlot {
  const shown = shownForPost(name);
  const { width, height } = shown.clip ?? shown.viewport;
  const { band, slot, radius, captionGap, caption } = POST_LAYOUTS.screen;
  const scale = Math.min(slot.maxWidth / width, slot.maxHeight / height, SHOWN_SCALE);
  const drawnWidth = Math.round(width * scale);
  const drawnHeight = Math.round(height * scale);
  const captionHeight = capHeight(captionFont, caption.size) + (captionLines - 1) * caption.lineHeight;
  const groupHeight = drawnHeight + captionGap + captionHeight;
  return {
    name,
    x: Math.round((POST_PICTURE.width - drawnWidth) / 2),
    y: Math.round(band.top + Math.max(0, (band.bottom - band.top - groupHeight) / 2)),
    width: drawnWidth,
    height: drawnHeight,
    radius,
  };
}

function screenSvg(
  spec: Extract<PostPictureSpec, { layout: "screen" }>,
  faces: Faces,
  sketch: Sketch,
  slot: ScreenSlot,
): string {
  const { captionGap, caption, frameGap } = POST_LAYOUTS.screen;
  return (
    sketch.box(slot.x - frameGap, slot.y - frameGap, slot.width + 2 * frameGap, slot.height + 2 * frameGap, CHALK) +
    field("caption", faces.hand, spec.caption, caption, {
      x: POST_PICTURE.width / 2,
      anchor: "middle",
      top: slot.y + slot.height + frameGap + captionGap,
      maxWidth: MEASURE,
      fill: POST_COLORS.note,
    }).svg
  );
}

/** The drawn picture: one SVG document, and for `screen` where its PNG goes. */
export interface PostPicture {
  readonly svg: string;
  readonly alt: string;
  readonly screenSlot?: ScreenSlot;
}

/** Draw one post picture at 1080 × 1350, its words outlined by `engine`, or refuse naming the field that does not fit. */
export async function postPictureSvg(spec: PostPictureSpec, engine: FontEngine): Promise<PostPicture> {
  const { width, height, margin, vignette, footer } = POST_PICTURE;
  const [hand, label] = await Promise.all([openFace(engine, HAND_TYPE), openFace(engine, CARD_TYPE.badge)]);
  const faces: Faces = { hand, label };
  const sketch = new Sketch(seedFor(spec.headline));
  const alt = postPictureAlt(spec);

  const headline = headlineSvg(spec, faces, sketch);
  let body: string;
  let screenSlot: ScreenSlot | undefined;
  switch (spec.layout) {
    case "route":
      body = routeSvg(spec, faces, sketch);
      break;
    case "flow":
      body = flowSvg(spec, faces, sketch);
      break;
    case "change":
      body = changeSvg(spec, faces, sketch);
      break;
    case "number":
      body = numberSvg(spec, faces, sketch);
      break;
    case "screen":
      screenSlot = screenSlotFor(
        spec.screen,
        breakLines(faces.hand, spec.caption, POST_LAYOUTS.screen.caption.size, 0, MEASURE).length,
        faces.hand,
      );
      body = screenSvg(spec, faces, sketch, screenSlot);
      break;
    default: {
      const exhaustive: never = spec;
      throw new Error(`unknown layout ${JSON.stringify(exhaustive)}`);
    }
  }

  const markTop = height - footer.bottom - footer.markSize;
  const mark = (await brandShadedSvg({ size: footer.markSize, on: "dark" })).replace(
    "<svg ",
    `<svg x="${margin}" y="${markTop}" `,
  );
  const address = outlinedLine(faces.label, "stigmer.ai", {
    x: margin + footer.markSize + footer.gap,
    anchor: "start",
    baseline: markTop + footer.markSize / 2 + capHeight(faces.label, footer.label.size) / 2,
    size: footer.label.size,
    fill: POST_COLORS.note,
  });

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" role="img">` +
    `<title>${escapeXml(alt)}</title>` +
    `<defs><radialGradient id="vignette" cx="${vignette.cx}" cy="${vignette.cy}" r="70%">` +
    `<stop offset="0%" stop-color="${POST_COLORS.boardLight}"/>` +
    `<stop offset="100%" stop-color="${POST_COLORS.board}"/>` +
    `</radialGradient></defs>` +
    `<rect width="100%" height="100%" fill="url(#vignette)"/>` +
    headline +
    body +
    mark +
    `<g data-field="footer">${address}</g>` +
    `</svg>\n`;
  return screenSlot === undefined ? { svg, alt } : { svg, alt, screenSlot };
}
