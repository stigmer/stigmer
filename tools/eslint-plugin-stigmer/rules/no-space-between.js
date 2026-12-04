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
 * any prefix or variant (`stg:`, `sm:`, `*:`, `[&>p]:`,
 * `supports-(display:grid):`), negative or important (`!`) or not, and with
 * its step or axis interpolated in a template (`stg:space-y-${step}`).
 */

// The variants before a utility: plain, `*`, bracketed or parenthesized (both
// may hold a colon), each ending in a colon; an important `!` may lead them or
// the utility.
const VARIANTS = String.raw`!?(?:(?:[\w@/.*-]|\[[^\]\s]*\]|\([^)\s]*\))+:)*!?-?`;

// A whole class, anchored at its start so a CSS selector string that merely
// mentions one (`:where(.stg\:space-y-2>...)`) is not a class.
const SPACE_BETWEEN = new RegExp(String.raw`^${VARIANTS}space-[xy]-\S+$`);

// The class a template's text runs into an interpolation with: its step
// (`space-y-${step}`) or its axis (`space-${axis}-2`) is the interpolation's.
const SPACE_BETWEEN_OPEN = new RegExp(String.raw`^${VARIANTS}space-(?:[xy]-\S*)?$`);

/**
 * Every space-between class in a string, as written. `open` says the string
 * runs straight into a template's interpolation, so its last class may be
 * cut where the interpolation goes on.
 */
function spaceBetweenClassesIn(value, open = false) {
  const classes = value.split(/\s+/);
  return classes.filter(
    (cls, at) =>
      cls !== "" && (SPACE_BETWEEN.test(cls) || (open && at === classes.length - 1 && SPACE_BETWEEN_OPEN.test(cls))),
  );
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
    function checkString(value, node, open = false) {
      for (const cls of spaceBetweenClassesIn(value, open)) {
        context.report({ node, messageId: "spaceBetween", data: { cls } });
      }
    }

    return {
      Literal(node) {
        if (typeof node.value === "string") checkString(node.value, node);
      },
      TemplateElement(node) {
        checkString(node.value.raw, node, !node.tail);
      },
    };
  },
};
