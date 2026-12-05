/**
 * Draw one post picture to a PNG: `npm run post-picture -- --spec <file.json> --out <file.png>`.
 *
 * It reads the spec through `parsePostPicture`, so a wrong field is named
 * before anything is drawn, draws the SVG (post-picture.ts) with fontkit and
 * rasterises it with sharp, as brand/generate.ts does for the covers. For a
 * `screen` picture it places the approved PNG from the visual suite
 * (test/visual/tests/__shown__/, the folder the site's screen build reads)
 * in the picture's screen slot, with its corners rounded.
 *
 * The file is kept at or under 2,000,000 bytes, Bluesky's limit for a post's
 * image and the smaller of the two platforms', so no app re-encodes it into a
 * softer JPEG: full PNG compression first, then a palette PNG, then a
 * refusal naming the size. It prints the alt text and the file's size; the
 * alt text goes on the post.
 */
import { readFile, stat, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import * as fontkit from "fontkit";
import sharp from "sharp";
import { parsePostPicture, postPictureSvg, type ScreenSlot } from "./post-picture";

/** The largest file a post's image may be on Bluesky; LinkedIn takes more. */
export const POST_PICTURE_MAX_BYTES = 2_000_000;

const SHOWN_PICTURES = new URL("../test/visual/tests/__shown__/", import.meta.url);

/** The SHOWN picture scaled into its slot, its corners rounded. */
async function screenLayer(slot: ScreenSlot): Promise<sharp.OverlayOptions> {
  const corners = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${slot.width}" height="${slot.height}">` +
      `<rect width="${slot.width}" height="${slot.height}" rx="${slot.radius}" fill="#000"/></svg>`,
  );
  const file = new URL(`${slot.name}.png`, SHOWN_PICTURES);
  let source: Buffer;
  try {
    source = await readFile(file);
  } catch {
    throw new Error(`screen "${slot.name}": no approved picture at ${fileURLToPath(file)}`);
  }
  const { width = 0, height = 0 } = await sharp(source).metadata();
  // The slot has the SHOWN entry's proportions; a picture that no longer has them would be stretched.
  if (Math.abs(width / height - slot.width / slot.height) > 0.01) {
    throw new Error(
      `screen "${slot.name}": the approved picture is ${width} × ${height}, not the proportions its SHOWN entry states`,
    );
  }
  const picture = await sharp(source)
    .resize(slot.width, slot.height, { fit: "fill" })
    .composite([{ input: corners, blend: "dest-in" }])
    .png()
    .toBuffer();
  return { input: picture, left: slot.x, top: slot.y };
}

/**
 * Rasterise, place the screen, and encode within the byte limit, or refuse
 * naming the size. The palette PNG, tried second, keeps the outlined words
 * sharp, where a re-encode to JPEG would soften them; only its colours are
 * reduced, and the drawn layouts never reach it.
 */
export async function renderPostPicture(
  json: unknown,
  maxBytes = POST_PICTURE_MAX_BYTES,
): Promise<{ readonly png: Buffer; readonly alt: string; readonly palette: boolean }> {
  const spec = parsePostPicture(json);
  const { svg, alt, screenSlot } = await postPictureSvg(spec, fontkit);
  const flat = await sharp(Buffer.from(svg))
    .composite(screenSlot === undefined ? [] : [await screenLayer(screenSlot)])
    .png()
    .toBuffer();
  const full = await sharp(flat).png({ compressionLevel: 9 }).toBuffer();
  if (full.length <= maxBytes) return { png: full, alt, palette: false };
  const reduced = await sharp(flat).png({ compressionLevel: 9, palette: true }).toBuffer();
  if (reduced.length <= maxBytes) return { png: reduced, alt, palette: true };
  throw new Error(
    `the picture is ${reduced.length} bytes, over the ${maxBytes} a post's image may be; a smaller screen picture would fit`,
  );
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { spec: { type: "string" }, out: { type: "string" } },
    strict: true,
  });
  if (values.spec === undefined || values.out === undefined) {
    throw new Error("usage: npm run post-picture -- --spec <file.json> --out <file.png>");
  }
  const specPath = resolve(process.env.INIT_CWD ?? process.cwd(), values.spec);
  const outPath = resolve(process.env.INIT_CWD ?? process.cwd(), values.out);
  const { png, alt } = await renderPostPicture(JSON.parse(await readFile(specPath, "utf8")));
  await writeFile(outPath, png);
  const { size } = await stat(outPath);
  process.stdout.write(`${outPath}\n${size} bytes\nalt: ${alt}\n`);
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
