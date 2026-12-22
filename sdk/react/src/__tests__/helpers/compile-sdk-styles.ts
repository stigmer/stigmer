import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import postcss, { type Root } from "postcss";
import tailwindcss from "@tailwindcss/postcss";
import { raiseChildUtilities, scopeUnprefixedSelectors } from "../../../scripts/lib/scope-unprefixed.js";

/**
 * Compile `src/styles.css` with Tailwind and apply the same scoping and
 * specificity passes as `scripts/build-styles.ts`. These tests inspect the
 * cascade before the build escapes the base layer name for Tailwind 3.
 * The install smoke tests that spelling in the published stylesheet.
 *
 * Tests that assert on the shipped stylesheet's structure compile it here
 * instead of reading `dist/` so the default unit suite stays hermetic —
 * it must not depend on a prior `npm run build`.
 */
export async function compileSdkStylesheet(): Promise<Root> {
  // The directory of `styles.css` — `@source` globs and relative `@import`s
  // inside it resolve from here, exactly as they do in the shipped build.
  const srcDir = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const result = await postcss([tailwindcss({ base: srcDir })]).process(
    `@import "./styles.css";`,
    {
      // A virtual entry inside src/ so `@import "./styles.css"` resolves to
      // the real SDK stylesheet under test.
      from: resolve(srcDir, "__styles-probe__.css"),
    },
  );
  const root = postcss.parse(result.css);
  scopeUnprefixedSelectors(root);
  raiseChildUtilities(root);
  return root;
}
