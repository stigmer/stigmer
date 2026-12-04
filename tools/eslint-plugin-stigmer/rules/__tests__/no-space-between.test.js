"use strict";

// Pins the `no-space-between` fence: `space-x-*` and `space-y-*` are reported
// with or without the kit's prefix, behind any variant, negative or not, in a
// className, a constant or a cn() argument, because their child margin sits
// under a zero-specificity rule that any child's own margin reset beats
// (stigmer/stigmer#3581). Each valid case differs from a reported one in one
// respect, so none passes for an unrelated reason. Run via the root
// `npm run test:scripts` (the `test:root` globs in package.json).

const { describe, it } = require("node:test");
const { RuleTester } = require("eslint");

const rule = require("../no-space-between");

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({
  languageOptions: {
    ecmaVersion: "latest",
    sourceType: "module",
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
});

const reported = (...classes) => classes.map((cls) => ({ messageId: "spaceBetween", data: { cls } }));

tester.run("no-space-between", rule, {
  valid: [
    // The stack the message names, column and row.
    { code: '<div className="stg:flex stg:flex-col stg:gap-2" />' },
    { code: '<div className="stg:flex stg:items-center stg:gap-2" />' },
    { code: '<div className={cn("stg:flex stg:flex-col stg:gap-3", className)} />' },
    // The axis gaps and spacing utilities that are not a child margin.
    { code: '<div className="stg:grid stg:gap-x-4 stg:gap-y-2" />' },
    { code: '<div className="stg:px-2 stg:my-4 stg:inset-x-0" />' },
    // A word that only contains the name, and a CSS selector that mentions it.
    { code: 'const note = "aerospace-y-axis";' },
    { code: 'const css = ":where(.stg\\\\:space-y-2>:not(:last-child)){margin:0}";' },
    // Prose that names the utility without being a class.
    { code: 'const doc = "replaces space-y";' },
    // An interpolated name that only contains the utility's, and a template
    // that interpolates a gap, not a margin.
    { code: "const id = `workspace-${id}`;" },
    { code: "const cls = `stg:gap-${step}`;" },
    // A grid's star variant and a supports() variant on a gap, and an
    // important gap.
    { code: '<div className="stg:*:gap-2 stg:supports-(display:grid):gap-2 !stg:gap-2" />' },
  ],
  invalid: [
    // The kit's own form, and a bare one.
    { code: '<div className="stg:space-y-2" />', errors: reported("stg:space-y-2") },
    { code: '<div className="space-y-2" />', errors: reported("space-y-2") },
    { code: '<div className="stg:space-x-4" />', errors: reported("stg:space-x-4") },
    { code: '<div className="space-x-1.5" />', errors: reported("space-x-1.5") },
    // Behind variants, plain and bracketed, and negative.
    { code: '<div className="stg:sm:space-y-4" />', errors: reported("stg:sm:space-y-4") },
    { code: '<div className="stg:data-[state=open]:space-y-1" />', errors: reported("stg:data-[state=open]:space-y-1") },
    { code: '<div className="stg:[&:hover]:space-x-2" />', errors: reported("stg:[&:hover]:space-x-2") },
    { code: '<div className="stg:-space-x-2" />', errors: reported("stg:-space-x-2") },
    // Arbitrary values and the reverse helper.
    { code: '<div className="stg:space-y-[10px]" />', errors: reported("stg:space-y-[10px]") },
    { code: '<div className="stg:space-y-reverse" />', errors: reported("stg:space-y-reverse") },
    // Among other classes, in a constant, a cn() argument and a template.
    {
      code: '<div className="stg:text-sm stg:space-y-1 stg:p-2" />',
      errors: reported("stg:space-y-1"),
    },
    { code: 'const STACK = "stg:space-y-3 stg:text-xs";', errors: reported("stg:space-y-3") },
    {
      code: '<div className={cn("stg:p-2", open && "stg:space-y-2")} />',
      errors: reported("stg:space-y-2"),
    },
    { code: "<div className={`stg:space-y-2 ${extra}`} />", errors: reported("stg:space-y-2") },
    // A step or axis interpolated into the name.
    { code: "<div className={`stg:space-y-${step}`} />", errors: reported("stg:space-y-") },
    { code: "<div className={`stg:p-2 stg:space-${axis}-2`} />", errors: reported("stg:space-") },
    // The star and parenthesized variants, and important, before or after
    // the variants.
    { code: '<div className="stg:*:space-y-2" />', errors: reported("stg:*:space-y-2") },
    {
      code: '<div className="stg:supports-(display:grid):space-y-2" />',
      errors: reported("stg:supports-(display:grid):space-y-2"),
    },
    { code: '<div className="!stg:space-y-2" />', errors: reported("!stg:space-y-2") },
    { code: '<div className="stg:!space-y-2" />', errors: reported("stg:!space-y-2") },
    { code: '<div className="stg:space-y-2!" />', errors: reported("stg:space-y-2!") },
    // Both axes in one string are two reports.
    {
      code: '<div className="stg:space-x-2 stg:space-y-2" />',
      errors: reported("stg:space-x-2", "stg:space-y-2"),
    },
  ],
});
