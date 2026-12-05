/**
 * Pin what a post picture is: every layout at exactly 1080 × 1350, saying the
 * spec's words and nothing else but its fixed labels, drawn only in the
 * card's palette and the mark's own tones, never below 28px, the same
 * picture every time a spec is drawn, and refusing words that do not fit
 * their box rather than shrinking them. The spec parser names the first
 * wrong field, a screen is only ever a one-card picture the visual suite
 * draws, and the command keeps the file within a post's byte limit.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import * as fontkit from "fontkit";
import sharp from "sharp";
import { SHADED_TONES } from "../assets.mjs";
import { breakLines, escapeXml, lineWidth, openFace, TextDoesNotFit, textBlock } from "../outline";
import {
  headlineWords,
  POST_LAYOUTS,
  POST_PICTURE,
  parsePostPicture,
  PostPictureDoesNotFit,
  type PostPictureSpec,
  PostPictureSpecError,
  postPictureAlt,
  postPictureSvg,
} from "../post-picture";
import { POST_PICTURE_MAX_BYTES, renderPostPicture } from "../post-picture-cli";
import { CARD_COLORS } from "../social-card";
import { CARD_TYPE, HAND_TYPE } from "../type";

const SPECS = {
  route: {
    layout: "route",
    headline: "Your coding agent sets Stigmer up",
    steps: [
      { title: "Paste one prompt", line: "Copy the setup prompt into your coding agent." },
      { title: "Your coding agent sets it up", line: "It adds the agent and its tools to your app." },
      { title: "Your app's agent calls your tool", line: "Your users talk to an agent that does the work." },
    ],
  },
  flow: {
    layout: "flow",
    headline: "How do you know your agent *really* called your tool?",
    steps: [
      { title: "Your coding agent", arrow: "sets it up" },
      { title: "An agent in your app", arrow: "calls" },
      { title: "Your tool" },
    ],
    fork: {
      crossed: { title: "It says it is done", note: "not proof" },
      ticked: { title: "Its events show the call", note: "setup ends here" },
    },
  },
  change: {
    layout: "change",
    headline: "Each user reaches their *own tools*",
    before: { title: "One shared key", line: "Every user's agent called your tools as one account." },
    after: { title: "Each user signs in once", line: "The agent calls your tools as the person it talks to." },
  },
  number: {
    layout: "number",
    headline: "More models for your agents",
    figure: "4",
    line: "new models your agents can run on, with your own key.",
  },
  screen: {
    layout: "screen",
    headline: "Your agent asks before it acts",
    screen: "asks-first",
    caption: "A tool marked for approval waits for a person's yes.",
  },
} as const satisfies Record<PostPictureSpec["layout"], PostPictureSpec>;

const unescape = (text: string) =>
  text.replaceAll("&quot;", '"').replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");

/** Each field's outlined lines, joined back into its words. */
function fieldWords(svg: string): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const group of svg.matchAll(/<g data-field="([^"]+)">(.*?)<\/g>/g)) {
    fields[group[1]] = [...group[2].matchAll(/<path aria-label="([^"]*)"/g)]
      .map((match) => unescape(match[1]))
      .join(" ");
  }
  return fields;
}

/** The words each layout's spec should put on the picture, by field, plus the fixed labels and the address. */
function expectedWords(spec: PostPictureSpec): Record<string, string> {
  const common = { headline: headlineWords(spec.headline).plain, footer: "stigmer.ai" };
  switch (spec.layout) {
    case "route":
      return {
        ...common,
        ...Object.fromEntries(
          spec.steps.flatMap((step, index) => [
            [`steps[${index}].title`, step.title],
            [`steps[${index}].line`, step.line],
          ]),
        ),
      };
    case "change":
      return {
        ...common,
        "before.label": "before",
        "before.title": spec.before.title,
        "before.line": spec.before.line,
        "after.label": "after",
        "after.title": spec.after.title,
        "after.line": spec.after.line,
      };
    case "flow":
      return {
        ...common,
        ...Object.fromEntries(
          spec.steps.flatMap((step, index) => [
            [`steps[${index}].title`, step.title],
            ...(step.arrow === undefined ? [] : [[`steps[${index}].arrow`, step.arrow]]),
          ]),
        ),
        ...(spec.fork === undefined
          ? {}
          : {
              "fork.crossed.title": spec.fork.crossed.title,
              "fork.crossed.note": spec.fork.crossed.note,
              "fork.ticked.title": spec.fork.ticked.title,
              "fork.ticked.note": spec.fork.ticked.note,
            }),
      };
    case "number":
      return { ...common, figure: spec.figure, line: spec.line };
    case "screen":
      return { ...common, caption: spec.caption };
    default: {
      const exhaustive: never = spec;
      return exhaustive;
    }
  }
}

const ALLOWED_COLOURS = new Set<string>([
  ...Object.values(CARD_COLORS),
  ...Object.values(SHADED_TONES.dark),
  "none",
  "url(#vignette)",
]);

for (const spec of Object.values<PostPictureSpec>(SPECS)) {
  test(`the ${spec.layout} picture rasterises to exactly 1080 × 1350`, async () => {
    const { svg } = await postPictureSvg(spec, fontkit);
    const metadata = await sharp(Buffer.from(svg)).metadata();
    assert.deepEqual([metadata.width, metadata.height], [POST_PICTURE.width, POST_PICTURE.height]);
  });

  test(`the ${spec.layout} picture says the spec's words, and nothing else but its labels and stigmer.ai`, async () => {
    const { svg } = await postPictureSvg(spec, fontkit);
    assert.deepEqual(fieldWords(svg), expectedWords(spec));
    const fieldPaths = [...svg.matchAll(/<g data-field="[^"]+">(.*?)<\/g>/g)]
      .map((group) => [...group[1].matchAll(/<path aria-label/g)].length)
      .reduce((sum, count) => sum + count, 0);
    const stopLabels = spec.layout === "route" ? 3 : 0;
    assert.equal(
      [...svg.matchAll(/<path aria-label/g)].length,
      fieldPaths + stopLabels,
      "every outlined line belongs to a field, but the route's stop numbers",
    );
    assert.doesNotMatch(svg, /<text\b|font-family/);
  });

  test(`the ${spec.layout} picture draws only in the card's palette and the mark's tones`, async () => {
    const { svg } = await postPictureSvg(spec, fontkit);
    const colours = [...svg.matchAll(/(?:fill|stroke|stop-color)="([^"]*)"/g)].map((match) => match[1]);
    assert.ok(colours.length > 0);
    for (const colour of colours) {
      assert.ok(ALLOWED_COLOURS.has(colour.toLowerCase()), `${colour} is not a brand colour`);
    }
  });

  test(`the ${spec.layout} picture's alt text carries every word`, async () => {
    const alt = postPictureAlt(spec);
    for (const [field, words] of Object.entries(expectedWords(spec))) {
      if (field === "footer" || field.endsWith(".label")) continue;
      assert.ok(alt.includes(words), `the alt text leaves out ${field}`);
    }
    const { svg } = await postPictureSvg(spec, fontkit);
    assert.ok(svg.includes(`<title>${escapeXml(alt)}</title>`), "the picture's title is its alt text");
  });
}

test("the screen picture's alt text names what the screen shows", () => {
  assert.match(postPictureAlt(SPECS.screen), /Screenshot: Northwind's ledger agent asks/);
});

test("every size in the layout tables is at least 28px", () => {
  const sizes: [string, number][] = [];
  const walk = (value: unknown, path: string) => {
    if (typeof value !== "object" || value === null) return;
    for (const [key, child] of Object.entries(value)) {
      if (key === "size" && typeof child === "number") sizes.push([path, child]);
      walk(child, `${path}.${key}`);
    }
  };
  walk(POST_PICTURE, "POST_PICTURE");
  walk(POST_LAYOUTS, "POST_LAYOUTS");
  assert.ok(sizes.length >= 10);
  for (const [path, size] of sizes) assert.ok(size >= 28, `${path} is ${size}px`);
});

test("textBlock breaks where lineWidth says, and refuses one word past maxLines", async () => {
  const font = await openFace(fontkit, CARD_TYPE.sentence);
  const text = "Your users talk to an agent that does the work in your product, every day.";
  const size = 32;
  const maxWidth = 420;
  const lines = breakLines(font, text, size, 0, maxWidth);
  assert.ok(lines.length >= 2);
  assert.equal(lines.join(" "), text);
  lines.forEach((line, index) => {
    assert.ok(lineWidth(font, line, size) <= maxWidth, `line ${index} fits`);
    const next = lines[index + 1];
    if (next !== undefined) {
      const withNextWord = `${line} ${next.split(" ")[0]}`;
      assert.ok(lineWidth(font, withNextWord, size) > maxWidth, `line ${index} breaks as late as it can`);
    }
  });
  const box = { x: 0, top: 0, size, lineHeight: 40, maxWidth, fill: CARD_COLORS.muted };
  const drawn = textBlock(font, text, { ...box, maxLines: lines.length });
  assert.deepEqual(drawn.lines, lines);
  assert.throws(
    () => textBlock(font, text, { ...box, maxLines: lines.length - 1 }),
    (error: unknown) =>
      error instanceof TextDoesNotFit && error.lines === lines.length && error.maxLines === lines.length - 1,
  );
});

const refusedFor = (field: string) => (error: unknown) =>
  error instanceof PostPictureDoesNotFit && error.field === field;

test("an overlong headline, step line or caption is refused, naming its field", async () => {
  const long = "words that keep going well past anything a box of this size could ever hold ".repeat(3).trim();
  await assert.rejects(postPictureSvg({ ...SPECS.number, headline: long }, fontkit), refusedFor("headline"));
  await assert.rejects(
    postPictureSvg(
      {
        ...SPECS.route,
        steps: [SPECS.route.steps[0], { title: "Set up", line: long }, SPECS.route.steps[2]],
      },
      fontkit,
    ),
    refusedFor("steps[1].line"),
  );
  await assert.rejects(postPictureSvg({ ...SPECS.screen, caption: long }, fontkit), refusedFor("caption"));
});

test("six-character figures as numbers are written fit their one line", async () => {
  for (const figure of ["123456", "10,000", "$1,240", "99.9%"]) {
    await postPictureSvg({ ...SPECS.number, figure }, fontkit);
  }
});

const namesField = (field: string) => (error: unknown) =>
  error instanceof PostPictureSpecError && error.field === field;

test("the parser names the first wrong field", () => {
  assert.deepEqual(parsePostPicture(JSON.parse(JSON.stringify(SPECS.route))), SPECS.route);
  assert.throws(() => parsePostPicture({ ...SPECS.route, layout: "carousel" }), namesField("layout"));
  assert.throws(
    () => parsePostPicture({ ...SPECS.route, steps: SPECS.route.steps.slice(0, 2) }),
    namesField("steps"),
  );
  assert.throws(
    () => parsePostPicture({ ...SPECS.route, steps: [...SPECS.route.steps, SPECS.route.steps[0]] }),
    namesField("steps"),
  );
  assert.throws(
    () => parsePostPicture({ ...SPECS.route, steps: [SPECS.route.steps[0], { title: "x" }, SPECS.route.steps[2]] }),
    namesField("steps[1].line"),
  );
  assert.throws(() => parsePostPicture({ ...SPECS.change, after: undefined }), namesField("after"));
  assert.throws(() => parsePostPicture({ ...SPECS.number, figure: "1,000,000" }), namesField("figure"));
  assert.throws(() => parsePostPicture({ ...SPECS.number, colour: "#ff0000" }), namesField("colour"));
  assert.throws(() => parsePostPicture({ ...SPECS.number, headline: "   " }), namesField("headline"));
});

test("the parser collapses whitespace in the words", () => {
  const spec = parsePostPicture({ ...SPECS.number, headline: "  More   models\nfor your agents " });
  assert.equal(spec.headline, "More models for your agents");
});

test("a screen is only a one-card picture the visual suite draws", () => {
  assert.throws(() => parsePostPicture({ ...SPECS.screen, screen: "made-up" }), namesField("screen"));
  assert.throws(
    () => parsePostPicture({ ...SPECS.screen, screen: "approval" }),
    (error: unknown) => error instanceof PostPictureSpecError && /1280 × 800/.test(error.message),
  );
});

test("the screen's slot keeps the picture at 1.25 times its CSS size or more, inside the picture", async () => {
  const { screenSlot } = await postPictureSvg(SPECS.screen, fontkit);
  assert.ok(screenSlot);
  assert.ok(screenSlot.width / 736 >= POST_LAYOUTS.screen.minScale);
  assert.ok(screenSlot.x >= POST_PICTURE.margin && screenSlot.x + screenSlot.width <= POST_PICTURE.width - POST_PICTURE.margin);
});

test("the command draws every layout as a PNG within a post's byte limit", async () => {
  for (const spec of Object.values<PostPictureSpec>(SPECS)) {
    const { png, alt } = await renderPostPicture(JSON.parse(JSON.stringify(spec)));
    const metadata = await sharp(png).metadata();
    assert.equal(metadata.format, "png");
    assert.deepEqual([metadata.width, metadata.height], [POST_PICTURE.width, POST_PICTURE.height]);
    assert.ok(png.length <= POST_PICTURE_MAX_BYTES, `${spec.layout} is ${png.length} bytes`);
    assert.equal(alt, postPictureAlt(spec));
  }
});

/** The lowest point any outline of `field` reaches. */
function fieldBottom(svg: string, field: string): number {
  const open = `<g data-field="${field}">`;
  const start = svg.indexOf(open);
  assert.ok(start >= 0, `${field} is drawn`);
  const group = svg.slice(start + open.length, svg.indexOf("</g>", start));
  let bottom = Number.NEGATIVE_INFINITY;
  for (const path of group.matchAll(/ d="([^"]*)"/g)) {
    const numbers = [...path[1].matchAll(/-?\d+(?:\.\d+)?/g)].map((match) => Number(match[0]));
    for (let index = 1; index < numbers.length; index += 2) bottom = Math.max(bottom, numbers[index]);
  }
  return bottom;
}

/** Words that fill exactly `maxLines` lines of `style` across `maxWidth`. */
async function filling(style: { size: number; maxLines: number; tracking?: number }, maxWidth: number): Promise<string> {
  const font = await openFace(fontkit, HAND_TYPE);
  const words = "agents tools keys users product setup approval workspace".split(" ");
  let text = "Begin";
  for (let index = 0; ; index++) {
    const next = `${text} ${words[index % words.length]}`;
    if (breakLines(font, next, style.size, style.tracking ?? 0, maxWidth).length > style.maxLines) return text;
    text = next;
  }
}

test("every layout filled to its last line stays clear of what comes next and of the footer", async () => {
  const hand = await openFace(fontkit, HAND_TYPE);
  const measure = POST_PICTURE.width - 2 * POST_PICTURE.margin;
  let headline = "Begin";
  while (breakLines(hand, `${headline} agents`, POST_PICTURE.headline.size, 0, measure).length <= 2) {
    headline = `${headline} agents`;
  }
  const footerTop = POST_PICTURE.height - POST_PICTURE.footer.bottom - POST_PICTURE.footer.markSize;
  const { route, flow, change, number, screen } = POST_LAYOUTS;

  const step = {
    title: await filling(route.title, route.box.width - 48),
    line: await filling(route.note, route.box.width - 16),
  };
  const routeSvg = (await postPictureSvg({ layout: "route", headline, steps: [step, step, step] }, fontkit)).svg;
  assert.ok(fieldBottom(routeSvg, "headline") < route.tops[0] - 40);
  for (const index of [0, 1, 2]) {
    assert.ok(fieldBottom(routeSvg, `steps[${index}].title`) < route.tops[index] + route.box.height, `step ${index}'s title stays in its box`);
    const limit = index < 2 ? route.tops[index + 1] - 24 : footerTop - 40;
    assert.ok(fieldBottom(routeSvg, `steps[${index}].line`) < limit, `step ${index}'s note ends before what follows`);
  }

  const box = { title: await filling(flow.title, flow.box.width - 48) };
  const end = {
    title: await filling(flow.fork.title, flow.fork.box.width - 48),
    note: await filling(flow.fork.note, flow.fork.box.width),
  };
  const arrow = await filling(flow.arrowLabel, POST_PICTURE.width / 2 - POST_PICTURE.margin - 30);
  const forked = (
    await postPictureSvg(
      {
        layout: "flow",
        headline,
        steps: [{ ...box, arrow }, { ...box, arrow }, box],
        fork: { crossed: end, ticked: end },
      },
      fontkit,
    )
  ).svg;
  assert.ok(fieldBottom(forked, "headline") < flow.firstTop - 40);
  const forkTop = flow.firstTop + 2 * flow.stride + flow.box.height + flow.fork.gap;
  for (const name of ["fork.crossed", "fork.ticked"]) {
    assert.ok(fieldBottom(forked, `${name}.title`) < forkTop + flow.fork.box.height, `${name}'s title stays in its box`);
    assert.ok(fieldBottom(forked, `${name}.note`) < footerTop - 24, `${name}'s note ends before the footer`);
  }
  const longest = (
    await postPictureSvg({ layout: "flow", headline, steps: [{ ...box, arrow }, { ...box, arrow }, { ...box, arrow }, box] }, fontkit)
  ).svg;
  assert.ok(fieldBottom(longest, "steps[3].title") < footerTop - 40);

  const panelWidth = measure - 2 * change.padding;
  const side = { title: await filling(change.title, panelWidth), line: await filling(change.line, panelWidth) };
  const changeSvg = (await postPictureSvg({ layout: "change", headline, before: side, after: side }, fontkit)).svg;
  assert.ok(fieldBottom(changeSvg, "headline") < change.panels[0].labelTop - 24);
  for (const [index, name] of (["before", "after"] as const).entries()) {
    const panel = change.panels[index];
    assert.ok(fieldBottom(changeSvg, `${name}.label`) < panel.top - 12, `${name}'s label sits above its box`);
    assert.ok(fieldBottom(changeSvg, `${name}.line`) < panel.top + panel.height - 16, `${name} stays inside its panel`);
  }
  assert.ok(change.panels[1].top + change.panels[1].height < footerTop - 24);

  const numberSvg = (
    await postPictureSvg({ layout: "number", headline, figure: "123456", line: await filling(number.line, measure) }, fontkit)
  ).svg;
  assert.ok(fieldBottom(numberSvg, "headline") < number.figure.top - number.ring.padY - 24);
  assert.ok(fieldBottom(numberSvg, "figure") < number.lineTop - 24);
  assert.ok(fieldBottom(numberSvg, "line") < footerTop - 40);

  const drawn = await postPictureSvg(
    { layout: "screen", headline, screen: "asks-first", caption: await filling(screen.caption, measure) },
    fontkit,
  );
  assert.ok(drawn.screenSlot);
  assert.ok(fieldBottom(drawn.svg, "headline") < drawn.screenSlot.y - screen.frameGap - 24);
  assert.ok(fieldBottom(drawn.svg, "caption") < footerTop - 40);
});

test("a spec draws the same picture every time, and other words wobble differently", async () => {
  const first = (await postPictureSvg(SPECS.flow, fontkit)).svg;
  assert.equal((await postPictureSvg(SPECS.flow, fontkit)).svg, first);
  const strokes = (svg: string) => [...svg.matchAll(/<path d="([^"]*)"/g)].map((match) => match[1]);
  const other = (await postPictureSvg({ ...SPECS.flow, headline: "How do you *know* it called your tool?" }, fontkit)).svg;
  assert.notDeepEqual(strokes(other), strokes(first));
});

test("a phrase in asterisks is underlined, and only the headline takes them", async () => {
  assert.deepEqual(headlineWords("How do you *really* know").underlined, [false, false, false, true, false]);
  assert.deepEqual(headlineWords("Each user reaches their *own tools*").underlined, [false, false, false, false, true, true]);
  const strokes = (svg: string) => [...svg.matchAll(/<path d=/g)].length;
  const plain = (await postPictureSvg({ ...SPECS.change, headline: "Each user reaches their own tools" }, fontkit)).svg;
  const marked = (await postPictureSvg(SPECS.change, fontkit)).svg;
  assert.ok(strokes(marked) > strokes(plain), "the marked phrase gets its underline");
  assert.throws(() => parsePostPicture({ ...SPECS.change, headline: "Each *user reaches" }), namesField("headline"));
  assert.throws(() => parsePostPicture({ ...SPECS.change, headline: "Each us*er reaches*" }), namesField("headline"));
  assert.throws(
    () => parsePostPicture({ ...SPECS.change, before: { title: "*One* key", line: "x" } }),
    namesField("before.title"),
  );
});

test("a flow takes two to four boxes, three when it forks, and no arrow after its last box", () => {
  assert.deepEqual(parsePostPicture(JSON.parse(JSON.stringify(SPECS.flow))), SPECS.flow);
  const box = { title: "A box" };
  assert.throws(() => parsePostPicture({ ...SPECS.flow, steps: [box] }), namesField("steps"));
  assert.throws(() => parsePostPicture({ ...SPECS.flow, steps: [box, box, box, box] }), namesField("steps"));
  assert.doesNotThrow(() => parsePostPicture({ layout: "flow", headline: "x", steps: [box, box, box, box] }));
  assert.throws(
    () => parsePostPicture({ layout: "flow", headline: "x", steps: [box, { title: "Last", arrow: "goes" }] }),
    namesField("steps[1].arrow"),
  );
  assert.throws(
    () => parsePostPicture({ ...SPECS.flow, fork: { crossed: SPECS.flow.fork.crossed } }),
    namesField("fork.ticked"),
  );
  assert.throws(
    () => parsePostPicture({ ...SPECS.flow, fork: { ...SPECS.flow.fork, maybe: SPECS.flow.fork.crossed } }),
    namesField("fork.maybe"),
  );
});

test("a picture over the byte limit falls back to a palette PNG, then is refused naming its size", async () => {
  const json = JSON.parse(JSON.stringify(SPECS.screen));
  const full = await renderPostPicture(json);
  assert.equal(full.palette, false);
  const reduced = await renderPostPicture(json, full.png.length - 1);
  assert.equal(reduced.palette, true);
  assert.ok(reduced.png.length < full.png.length);
  const metadata = await sharp(reduced.png).metadata();
  assert.deepEqual([metadata.format, metadata.width, metadata.height], ["png", POST_PICTURE.width, POST_PICTURE.height]);
  await assert.rejects(renderPostPicture(json, 1000), /bytes, over the 1000 a post's image may be/);
});
