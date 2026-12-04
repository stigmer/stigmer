import { defineConfig, globalIgnores } from "eslint/config";
import tsParser from "@typescript-eslint/parser";
import stigmerPlugin from "eslint-plugin-stigmer";

export default defineConfig([
  globalIgnores(["dist/**", "node_modules/**"]),
  {
    files: ["src/**/*.ts", "src/**/*.tsx"],
    languageOptions: {
      parser: tsParser,
      parserOptions: { projectService: false },
    },
    plugins: { stigmer: stigmerPlugin },
    rules: {
      "stigmer/sdk-import-boundaries": "error",
      "stigmer/no-native-title": "error",
      // Error (not warn): the oss#373 sweep left zero violations, so the
      // fence can hold the line from day one.
      "stigmer/no-hardcoded-backdrop": "error",
      // Same posture: the oss#653 sweep converged every <dialog> onto the
      // DialogShell primitive, so this fence starts at zero violations.
      "stigmer/no-handrolled-dialog": "error",
      // Error (not warn): the 2026-11 sweep moved every hand-drawn filled button
      // onto the kit's Button, IconButton and LinkButton, so this fence starts
      // at zero.
      "stigmer/no-handrolled-button": "error",
      "stigmer/no-handrolled-field": "error",
      "stigmer/no-handrolled-code-block": "error",
      "stigmer/no-literal-dom-ids": "error",
      "stigmer/no-token-opacity-modifiers": "warn",
      // Every text size comes from the type scale (--stgm-text-* tokens, 11px floor).
      "stigmer/text-size-from-scale": "error",
      // Error (not warn): the stigmer#1473 sweep left zero --stgm-* fallbacks
      // and zero arbitrary colours, so every colour comes from a theme token
      // and this fence starts at zero.
      "stigmer/colours-from-tokens": "error",
      // Error (not warn): the stigmer#2776 sweep moved every badge fill drawn
      // as text onto the measured status text colour, so this fence starts at
      // zero.
      "stigmer/no-fill-token-text": "error",
      "stigmer/no-main-tokens-in-sidebar": "warn",
      // Error (not warn): the #695 sweep left zero violations — every UI
      // list carries UNSTYLED_LIST and every content list declares its
      // list-* style, so this fence too starts at zero.
      "stigmer/require-list-reset": "error",
      // Error (not warn): a stack spaces its children with flex and gap, never
      // space-x-*/space-y-*, whose zero-specificity child margin a child's own
      // margin reset swallows (stigmer#3581); that sweep left zero.
      "stigmer/no-space-between": "error",
      // Error (not warn): no busy, labelled element with no role on a tag axe
      // refuses a name on, and none with role="status", renders outside
      // LoadingRegion (#1653), so this fence holds that shape at zero.
      "stigmer/require-loading-region": "error",
      // Error (not warn): every paragraph and heading the kit draws names its
      // own block margin, so a host without a CSS reset (a customer's site,
      // the gallery) adds the browser's to none of them; the sweep that
      // switched it on left zero.
      "stigmer/require-text-margin": "error",
    },
  },
  {
    // Tests mount components once and control their own DOM — literal ids
    // there are not a collision class, so the fence stays out of them.
    // Bare lists are likewise legitimate fixtures there (the #695 layout
    // suite renders unreset elements on purpose to assert UA behavior).
    files: ["src/**/__tests__/**", "src/**/*.test.ts", "src/**/*.test.tsx"],
    plugins: { stigmer: stigmerPlugin },
    rules: {
      "stigmer/no-literal-dom-ids": "off",
      "stigmer/require-list-reset": "off",
      "stigmer/require-text-margin": "off",
    },
  },
]);
