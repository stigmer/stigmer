"use strict";

/**
 * Refuses Tailwind's `space-x-*` and `space-y-*` (stigmer/stigmer#3581).
 * Tailwind 4 builds them as a margin on the parent's children, under a
 * zero-specificity `:where(... > :not(:last-child))`, so any child that
 * resets its own margin wins and the stack silently loses its gap. The kit
 * ships without a preflight, so such resets are everywhere (`stg:m-0`, the
 * `UNSTYLED_LIST` reset, the margin `require-text-margin` asks for), and one
 * a child component puts on its own root is out of any parent's sight. A
 * stack spaces its children with `flex flex-col gap-*` (a row: `flex gap-*`),
 * a gap the parent owns and no child's margin can take away.
 *
 * Every string in the file is read, not only `className`: classes also live
 * in constants, variant tables and cn() arguments. A class is matched behind
 * any prefix or variant (`stg:`, `sm:`, `[&>p]:`), negative or not.
 */

// A whole class: variants (a bracketed one may hold a colon), then the
// utility. Anchored at the class's start so a CSS selector string that merely
// mentions one (`:where(.stg\:space-y-2>...)`) is not a class.
const SPACE_BETWEEN = /^(?:(?:[\w@/.-]|\[[^\]\s]*\])+:)*-?space-[xy]-\S+$/;

/** Every space-between class in a string, as written. */
function spaceBetweenClassesIn(value) {
  return value.split(/\s+/).filter((cls) => cls !== "" && SPACE_BETWEEN.test(cls));
}

module.exports = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow space-x-*/space-y-*; a stack spaces its children with flex flex-col gap-* (stigmer/stigmer#3581)",
    },
    messages: {
      spaceBetween:
        '"{{ cls }}" spaces a stack with a margin on each child, under a zero-specificity rule, so a child ' +
        "that resets its own margin (stg:m-0, UNSTYLED_LIST, a component's own root) swallows the gap. " +
        "Use flex flex-col gap-* for a column, or flex gap-* for a row, at the same step: the parent owns " +
        "the gap and no child can take it away. A flex column stretches its children, so a child that " +
        "keeps its own width (a button, a link, a badge) takes self-start (stigmer/stigmer#3581).",
    },
    schema: [],
  },

  create(context) {
    function checkString(value, node) {
      for (const cls of spaceBetweenClassesIn(value)) {
        context.report({ node, messageId: "spaceBetween", data: { cls } });
      }
    }

    return {
      Literal(node) {
        if (typeof node.value === "string") checkString(node.value, node);
      },
      TemplateElement(node) {
        checkString(node.value.raw, node);
      },
    };
  },
};
