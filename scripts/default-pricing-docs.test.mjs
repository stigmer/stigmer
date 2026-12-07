// The billing page publishes the rate a cost cap counts a model the catalog
// does not list at, and the runner's one constant owns it.
// Run via `node --test scripts/default-pricing-docs.test.mjs` (wired into root `npm run test:root`).
//
// A team setting a cap on a model its own endpoint serves reads "Set a cost
// cap" to know what the cap counts (stigmer#2548); the runner counts
// `DEFAULT_PRICING`. Nothing else holds the two equal, so a rate changed in
// the constant would leave the page naming a rate the cap no longer counts.
// This test fails naming every rate whose two sides differ.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** The runner source that owns the rate. */
export const PRICING_MODULE = "backend/services/runner/src/shared/model-pricing-data.ts";

/** The page that publishes it. */
export const PRICING_PAGE = "docs/billing.mdx";

/** The heading of the page section that names it. */
export const PRICING_HEADING = "### Set a cost cap";

/** Each rate's field on the constant, and the words the page names it by ("$1.25 per million input tokens"). */
export const RATES = [
  ["inputPricePerMillion", "input"],
  ["outputPricePerMillion", "output"],
  ["cacheWritePricePerMillion", "cache-write"],
  ["cacheReadPricePerMillion", "cache-read"],
];

const read = (path) => readFileSync(join(ROOT, path), "utf8");

/** The rates `DEFAULT_PRICING` sets, by field, as numbers. */
export function ratesInSource(source) {
  const start = source.indexOf("export const DEFAULT_PRICING");
  if (start < 0) return new Map();
  const body = source.slice(start, source.indexOf("};", start));
  const rates = new Map();
  for (const [, field, value] of body.matchAll(/\b(\w+PricePerMillion):\s*([0-9.]+)/g)) {
    rates.set(field, Number(value));
  }
  return rates;
}

/** The rates the section under `PRICING_HEADING` names, by field, as numbers. */
export function ratesInPage(text) {
  const start = text.indexOf(`\n${PRICING_HEADING}\n`);
  if (start < 0) return new Map();
  const rest = text.slice(start + PRICING_HEADING.length + 2);
  const end = rest.search(/\n##+ /);
  const section = (end < 0 ? rest : rest.slice(0, end)).replace(/\s+/g, " ");
  const rates = new Map();
  for (const [field, words] of RATES) {
    const match = new RegExp(`\\$([0-9.]+) per million ${words} tokens`).exec(section);
    if (match) rates.set(field, Number(match[1]));
  }
  return rates;
}

const source = ratesInSource(read(PRICING_MODULE));
const page = ratesInPage(read(PRICING_PAGE));

test("the constant sets every rate", () => {
  assert.deepEqual(
    RATES.map(([field]) => field).filter((field) => !source.has(field)),
    [],
    `${PRICING_MODULE}'s DEFAULT_PRICING sets each rate as a number`,
  );
});

test(`${PRICING_PAGE} names the default rate the runner counts an unlisted model at`, () => {
  const differ = RATES.map(([field, words]) => [field, words, source.get(field), page.get(field)])
    .filter(([, , counted, named]) => counted !== named)
    .map(([, words, counted, named]) =>
      `${words}: the runner counts $${counted?.toFixed(2)}, the page ${named === undefined ? "names none" : `names $${named.toFixed(2)}`}`,
    );
  assert.deepEqual(differ, [], `the section under "${PRICING_HEADING}" must name ${PRICING_MODULE}'s DEFAULT_PRICING`);
});

test("the readers find what each side writes", () => {
  assert.deepEqual(
    [...ratesInSource("export const DEFAULT_PRICING: ModelPricing = {\n  inputPricePerMillion: 1.25,\n  outputPricePerMillion: 6.00,\n};\nconst other = { inputPricePerMillion: 9 };")],
    [
      ["inputPricePerMillion", 1.25],
      ["outputPricePerMillion", 6],
    ],
  );
  const section = [
    "intro $9.00 per million input tokens",
    PRICING_HEADING,
    "",
    "The cap counts it at $1.25 per million input",
    "tokens and $6.00 per million output tokens.",
    "",
    "## Next",
    "$7.00 per million cache-read tokens",
  ].join("\n");
  assert.deepEqual(
    [...ratesInPage(section)],
    [
      ["inputPricePerMillion", 1.25],
      ["outputPricePerMillion", 6],
    ],
  );
});
