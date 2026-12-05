/**
 * The post picture: one 1080 × 1350 image that says a product post's news at
 * a glance, in the social card's look.
 *
 * A picture is a spec, not a drawing: one of four named layouts and the words
 * that fill it. `route` is three steps of a new flow, `change` is before and
 * after, `number` is one figure and what it counts, and `screen` is one card
 * the visual suite draws (test/visual/src/shown.ts) under a headline. Every
 * element sits in a box the layout states as data, the way SOCIAL_CARDS
 * states its positions, so every picture of a layout looks like the last one.
 *
 * Nothing shrinks to fit. Words that need more lines than their box holds
 * throw `PostPictureDoesNotFit`, naming the field, and the words are said
 * shorter instead. 4:5 is the tallest shape LinkedIn's feed shows uncropped,
 * and Bluesky shows it whole.
 *
 * The picture is returned as one SVG, its words outlined by the brand's text
 * engine (outline.ts) from the faces the social card reads (type.ts), on the
 * card's vignette and in its palette (`CARD_COLORS`), with the shaded mark
 * small in the lower corner. The caller passes the font engine and
 * rasterises, as for the card; for `screen` it also places the picture's PNG
 * in the returned `screenSlot` (post-picture-cli.ts does both).
 */
import { SHOWN, SHOWN_SCALE, type Shown } from "../test/visual/src/shown";
import { brandShadedSvg } from "./assets.mjs";
import {
  breakLines,
  type EngineFont,
  escapeXml,
  type FontEngine,
  openFace,
  outlinedLine,
  TextDoesNotFit,
  textBlock,
} from "./outline";
import { CARD_COLORS } from "./social-card";
import { CARD_TYPE } from "./type";

/** One field's text box: its size, the distance between baselines, how many lines it holds. */
export interface PostTextStyle {
  readonly size: number;
  readonly lineHeight: number;
  readonly maxLines: number;
  readonly tracking?: number;
}

/** The picture's size, margins and the parts every layout shares. */
export const POST_PICTURE = {
  width: 1080,
  height: 1350,
  /** The left and right margin; the measure between them is 936. */
  margin: 72,
  vignette: { cx: "50%", cy: "30%" },
  /** The headline's capitals start here, in every layout. */
  headline: { top: 104, size: 72, lineHeight: 82, maxLines: 2, tracking: -1.5 },
  /** The mark and `stigmer.ai` in the lower left. */
  footer: { markSize: 48, bottom: 72, gap: 18, label: { size: 28, lineHeight: 28, maxLines: 1 } },
} as const;

/** What each layout adds under the headline, in pixels of the picture. */
export const POST_LAYOUTS = {
  /** Three steps down a line, each a numbered stop with a title and a line. */
  route: {
    /** The top of each step's title capitals. */
    stepTops: [340, 640, 940],
    stop: { diameter: 56, label: { size: 28, lineHeight: 28, maxLines: 1 } },
    /** Where the steps' words start, right of the stops. */
    textX: 160,
    title: { size: 44, lineHeight: 52, maxLines: 2, tracking: -0.6 },
    /** From the title's last baseline to the line's first capitals. */
    titleToLine: 26,
    line: { size: 32, lineHeight: 42, maxLines: 3 },
  },
  /** Before, an arrow, then after: the old way muted, the new way lit. */
  change: {
    panels: [
      { label: "Before", top: 330, height: 390 },
      { label: "After", top: 800, height: 390 },
    ],
    padding: 40,
    radius: 28,
    label: { size: 28, lineHeight: 28, maxLines: 1 },
    labelToTitle: 34,
    title: { size: 44, lineHeight: 52, maxLines: 2, tracking: -0.6 },
    titleToLine: 26,
    line: { size: 32, lineHeight: 42, maxLines: 3 },
  },
  /** One figure, big, and the line that says what it counts. */
  number: {
    figure: { top: 510, size: 280, lineHeight: 280, maxLines: 1, tracking: -7 },
    figureMaxLength: 6,
    lineTop: 780,
    line: { size: 44, lineHeight: 54, maxLines: 3 },
  },
  /**
   * One card of the product as the visual suite draws it, framed, with a
   * caption. The picture and its caption sit centred between `band.top` and
   * `band.bottom`, since a card's height varies with the card.
   */
  screen: {
    band: { top: 300, bottom: 1180 },
    slot: { maxWidth: 936, maxHeight: 740 },
    /** No picture draws smaller than this many picture pixels per CSS pixel, so its words stay legible. */
    minScale: 1.25,
    radius: 16,
    captionGap: 40,
    caption: { size: 32, lineHeight: 42, maxLines: 2 },
  },
} as const;

/** A titled step or side, said in a title and one line. */
export interface PostPoint {
  readonly title: string;
  readonly line: string;
}

export type PostPictureSpec =
  | {
      readonly layout: "route";
      readonly headline: string;
      readonly steps: readonly [PostPoint, PostPoint, PostPoint];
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
  return said;
}

function point(value: unknown, field: string): PostPoint {
  if (!isRecord(value)) throw new PostPictureSpecError(field, "must be an object with a title and a line");
  onlyFields(value, field, ["title", "line"]);
  return { title: words(value, "title", `${field}.title`), line: words(value, "line", `${field}.line`) };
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
  switch (layout as PostLayout) {
    case "route": {
      onlyFields(json, "", ["layout", "headline", "steps"]);
      const headline = words(json, "headline");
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
    case "change": {
      onlyFields(json, "", ["layout", "headline", "before", "after"]);
      return {
        layout: "change",
        headline: words(json, "headline"),
        before: point(json.before, "before"),
        after: point(json.after, "after"),
      };
    }
    case "number": {
      onlyFields(json, "", ["layout", "headline", "figure", "line"]);
      const headline = words(json, "headline");
      const figure = words(json, "figure");
      if (figure.length > POST_LAYOUTS.number.figureMaxLength) {
        throw new PostPictureSpecError("figure", `must be at most ${POST_LAYOUTS.number.figureMaxLength} characters`);
      }
      return { layout: "number", headline, figure, line: words(json, "line") };
    }
    case "screen": {
      onlyFields(json, "", ["layout", "headline", "screen", "caption"]);
      const headline = words(json, "headline");
      const screen = words(json, "screen");
      shownForPost(screen);
      return { layout: "screen", headline, screen, caption: words(json, "caption") };
    }
    default: {
      const exhaustive: never = layout as never;
      throw new PostPictureSpecError("layout", `unknown layout ${String(exhaustive)}`);
    }
  }
}

/** The picture's alt text: every word it shows, in reading order. */
export function postPictureAlt(spec: PostPictureSpec): string {
  const sentence = (text: string) => (/[.!?:]$/.test(text) ? text : `${text}.`);
  switch (spec.layout) {
    case "route":
      return [
        sentence(spec.headline),
        ...spec.steps.map((step, index) => `${index + 1}. ${sentence(step.title)} ${sentence(step.line)}`),
      ].join(" ");
    case "change":
      return [
        sentence(spec.headline),
        `Before: ${sentence(spec.before.title)} ${sentence(spec.before.line)}`,
        `After: ${sentence(spec.after.title)} ${sentence(spec.after.line)}`,
      ].join(" ");
    case "number":
      return `${sentence(spec.headline)} ${spec.figure}: ${sentence(spec.line)}`;
    case "screen":
      return `${sentence(spec.headline)} Screenshot: ${sentence(shownForPost(spec.screen).title)} ${sentence(spec.caption)}`;
    default: {
      const exhaustive: never = spec;
      return exhaustive;
    }
  }
}

/** The opened faces a picture draws from. */
interface Faces {
  readonly headline: EngineFont;
  readonly sentence: EngineFont;
  readonly badge: EngineFont;
}

/** Draw one field into its box, wrapped in a group named by the field, or refuse naming it. */
function field(
  name: string,
  font: EngineFont,
  text: string,
  style: PostTextStyle,
  place: { readonly x: number; readonly top: number; readonly maxWidth: number; readonly fill: string; readonly anchor?: "middle" | "start" },
): { readonly svg: string; readonly lastBaseline: number } {
  try {
    const block = textBlock(font, text, { ...style, ...place });
    return { svg: `<g data-field="${name}">${block.svg}</g>`, lastBaseline: block.lastBaseline };
  } catch (error) {
    if (error instanceof TextDoesNotFit) {
      throw new PostPictureDoesNotFit(name, error.lines, error.maxLines, error.widerThanBox);
    }
    throw error;
  }
}

/** The top of a line's capitals that follows a baseline by `gap`. */
const after = (baseline: number, gap: number, font: EngineFont, size: number) =>
  baseline + gap + size - (font.capHeight * size) / font.unitsPerEm;

const MEASURE = POST_PICTURE.width - 2 * POST_PICTURE.margin;

function routeSvg(spec: Extract<PostPictureSpec, { layout: "route" }>, faces: Faces): string {
  const { stepTops, stop, textX, title, titleToLine, line } = POST_LAYOUTS.route;
  const stopX = POST_PICTURE.margin + stop.diameter / 2;
  const capMiddle = (top: number) => top + (faces.sentence.capHeight * title.size) / faces.sentence.unitsPerEm / 2;
  const spine =
    `<line x1="${stopX}" y1="${capMiddle(stepTops[0])}" x2="${stopX}" y2="${capMiddle(stepTops[2])}" ` +
    `stroke="${CARD_COLORS.badgeOutline}" stroke-width="2"/>`;
  const steps = spec.steps.map((step, index) => {
    const top = stepTops[index];
    const centerY = capMiddle(top);
    const labelBaseline = centerY + (faces.badge.capHeight * stop.label.size) / faces.badge.unitsPerEm / 2;
    const marker =
      `<circle cx="${stopX}" cy="${centerY}" r="${stop.diameter / 2}" fill="${CARD_COLORS.vignetteInner}" ` +
      `stroke="${CARD_COLORS.badgeOutline}" stroke-width="2"/>` +
      outlinedLine(faces.badge, String(index + 1), {
        x: stopX,
        baseline: labelBaseline,
        size: stop.label.size,
        fill: CARD_COLORS.headline,
      });
    const maxWidth = POST_PICTURE.width - POST_PICTURE.margin - textX;
    const drawnTitle = field(`steps[${index}].title`, faces.sentence, step.title, title, {
      x: textX,
      top,
      maxWidth,
      fill: CARD_COLORS.headline,
    });
    const drawnLine = field(`steps[${index}].line`, faces.sentence, step.line, line, {
      x: textX,
      top: after(drawnTitle.lastBaseline, titleToLine, faces.sentence, line.size),
      maxWidth,
      fill: CARD_COLORS.muted,
    });
    return marker + drawnTitle.svg + drawnLine.svg;
  });
  return spine + steps.join("");
}

function changeSvg(spec: Extract<PostPictureSpec, { layout: "change" }>, faces: Faces): string {
  const { panels, padding, radius, label, labelToTitle, title, titleToLine, line } = POST_LAYOUTS.change;
  const x = POST_PICTURE.margin;
  const innerX = x + padding;
  const maxWidth = MEASURE - 2 * padding;
  const sides = [
    { name: "before", point: spec.before, outline: CARD_COLORS.badgeOutline, ink: CARD_COLORS.muted },
    { name: "after", point: spec.after, outline: CARD_COLORS.muted, ink: CARD_COLORS.headline },
  ] as const;
  const drawn = sides.map((side, index) => {
    const panel = panels[index];
    const box =
      `<rect x="${x}" y="${panel.top}" width="${MEASURE}" height="${panel.height}" rx="${radius}" ` +
      `fill="${index === 1 ? CARD_COLORS.vignetteInner : "none"}" stroke="${side.outline}" stroke-width="2"/>`;
    const drawnLabel = field(`${side.name}.label`, faces.badge, panel.label, label, {
      x: innerX,
      top: panel.top + padding,
      maxWidth,
      fill: CARD_COLORS.muted,
    });
    const drawnTitle = field(`${side.name}.title`, faces.sentence, side.point.title, title, {
      x: innerX,
      top: after(drawnLabel.lastBaseline, labelToTitle, faces.sentence, title.size),
      maxWidth,
      fill: side.ink,
    });
    const drawnLine = field(`${side.name}.line`, faces.sentence, side.point.line, line, {
      x: innerX,
      top: after(drawnTitle.lastBaseline, titleToLine, faces.sentence, line.size),
      maxWidth,
      fill: CARD_COLORS.muted,
    });
    return box + drawnLabel.svg + drawnTitle.svg + drawnLine.svg;
  });
  // A down arrow in the gap between the panels.
  const gapTop = panels[0].top + panels[0].height;
  const gapMiddle = (gapTop + panels[1].top) / 2;
  const arrowX = POST_PICTURE.width / 2;
  const arrow =
    `<path d="M${arrowX} ${gapMiddle - 24}V${gapMiddle + 20}M${arrowX - 16} ${gapMiddle + 4}L${arrowX} ${gapMiddle + 20}L${arrowX + 16} ${gapMiddle + 4}" ` +
    `fill="none" stroke="${CARD_COLORS.muted}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`;
  return drawn[0] + arrow + drawn[1];
}

function numberSvg(spec: Extract<PostPictureSpec, { layout: "number" }>, faces: Faces): string {
  const { figure, lineTop, line } = POST_LAYOUTS.number;
  const x = POST_PICTURE.margin;
  return (
    field("figure", faces.headline, spec.figure, figure, {
      x,
      top: figure.top,
      maxWidth: MEASURE,
      fill: CARD_COLORS.headline,
    }).svg +
    field("line", faces.sentence, spec.line, line, {
      x,
      top: lineTop,
      maxWidth: MEASURE,
      fill: CARD_COLORS.muted,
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
  const captionHeight =
    (captionFont.capHeight * caption.size) / captionFont.unitsPerEm + (captionLines - 1) * caption.lineHeight;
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

function screenSvg(spec: Extract<PostPictureSpec, { layout: "screen" }>, faces: Faces, slot: ScreenSlot): string {
  const { captionGap, caption } = POST_LAYOUTS.screen;
  const frame =
    `<rect x="${slot.x - 1}" y="${slot.y - 1}" width="${slot.width + 2}" height="${slot.height + 2}" rx="${slot.radius + 1}" ` +
    `fill="${CARD_COLORS.vignetteInner}" stroke="${CARD_COLORS.badgeOutline}" stroke-width="2"/>`;
  return (
    frame +
    field("caption", faces.sentence, spec.caption, caption, {
      x: POST_PICTURE.margin,
      top: slot.y + slot.height + captionGap,
      maxWidth: MEASURE,
      fill: CARD_COLORS.muted,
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
  const { width, height, margin, vignette, headline, footer } = POST_PICTURE;
  const [headlineFont, sentenceFont, badgeFont] = await Promise.all(
    [CARD_TYPE.headline, CARD_TYPE.sentence, CARD_TYPE.badge].map((face) => openFace(engine, face)),
  );
  const faces: Faces = { headline: headlineFont, sentence: sentenceFont, badge: badgeFont };
  const alt = postPictureAlt(spec);

  const drawnHeadline = field("headline", faces.headline, spec.headline, headline, {
    x: margin,
    top: headline.top,
    maxWidth: MEASURE,
    fill: CARD_COLORS.headline,
  });
  let body: string;
  let screenSlot: ScreenSlot | undefined;
  switch (spec.layout) {
    case "route":
      body = routeSvg(spec, faces);
      break;
    case "change":
      body = changeSvg(spec, faces);
      break;
    case "number":
      body = numberSvg(spec, faces);
      break;
    case "screen":
      screenSlot = screenSlotFor(
        spec.screen,
        breakLines(faces.sentence, spec.caption, POST_LAYOUTS.screen.caption.size, 0, MEASURE).length,
        faces.sentence,
      );
      body = screenSvg(spec, faces, screenSlot);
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
  const label = outlinedLine(faces.badge, "stigmer.ai", {
    x: margin + footer.markSize + footer.gap,
    anchor: "start",
    baseline: markTop + footer.markSize / 2 + (faces.badge.capHeight * footer.label.size) / faces.badge.unitsPerEm / 2,
    size: footer.label.size,
    fill: CARD_COLORS.muted,
  });

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" role="img">` +
    `<title>${escapeXml(alt)}</title>` +
    `<defs><radialGradient id="vignette" cx="${vignette.cx}" cy="${vignette.cy}" r="70%">` +
    `<stop offset="0%" stop-color="${CARD_COLORS.vignetteInner}"/>` +
    `<stop offset="100%" stop-color="${CARD_COLORS.vignetteOuter}"/>` +
    `</radialGradient></defs>` +
    `<rect width="100%" height="100%" fill="url(#vignette)"/>` +
    drawnHeadline.svg +
    body +
    mark +
    `<g data-field="footer">${label}</g>` +
    `</svg>\n`;
  return screenSlot === undefined ? { svg, alt } : { svg, alt, screenSlot };
}
