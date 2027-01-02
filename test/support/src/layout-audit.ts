/// <reference lib="dom" />
// The layout audits the browser suites share: what breaks the kit's layout
// rules on a rendered page. Domain: test support (shared assertions).
//
// Every function here runs inside a page, through Playwright's
// `page.evaluate`, so each is one self-contained function: it closes over
// nothing, imports nothing and calls only what it declares within itself.
// That is why the DOM library is referenced by this file alone, and why a
// helper two audits could share is written out in each.
//
// - `auditLayout` and `auditSteps` hold the kit's type, margin, spacing and
//   step-column rules; the gallery (`test/visual/tests/design.spec.ts`) runs
//   them over every scene against its pending list.
// - `auditTextPlacement` holds the three rules a reader's eye judges first:
//   no text closer than 12px to the side of the box it sits in (8px above
//   or below), no text drawn over other text, and no two neighbours
//   touching: a control or a bordered box closer than 4px to another box's
//   border, or over it. The gallery runs it over
//   every scene, the console's e2e suite over its main pages
//   (`test/e2e/tests/functional/layout.spec.ts`) and over every page the
//   first-hour journey opens (`test/e2e/helpers/text-placement.ts`), and a
//   walk of a flow over the page it is on.
// - `auditDocumentScroll` holds the page's own rule: a console page never
//   scrolls the document, only its own regions. The console's layout spec
//   runs it on every page it measures (`documentScrollBreaks` in
//   `test/e2e/helpers/text-placement.ts`), at a short window too, and the
//   pre-walk harness that walks flows runs it at each window's resting
//   height; never where the document may scroll by design (a sign-in or
//   host page, a gallery scene).

/** One break of the kit's layout rules: what broke, and the element's text or tag to find it by. */
export interface LayoutBreak {
  readonly rule: "type-off-scale" | "browser-margin" | "spacing-off-scale";
  readonly where: string;
  readonly detail: string;
}

/**
 * Audits every rendered element under `selector` against the kit's layout
 * rules (stigmer `sdk/theme/src/tokens.css`):
 * - `type-off-scale`: a block's text size with a line height its step does
 *   not pair with, or a size no step has;
 * - `browser-margin`: a paragraph or heading keeping the browser's own
 *   margin (the host page's, where no kit class on it or its parent set one);
 * - `spacing-off-scale`: a padding or a gap that is not a whole number of
 *   half spacing units (2px), the steps the kit's classes take, or the
 *   one-pixel hairline.
 *
 * Each break is reported once per rule and text, so a list of a hundred
 * rows with one fault reads as one break.
 */
export function auditLayout(selector: string): LayoutBreak[] {
  const root = document.querySelector(selector) ?? document.body;
  // The scale: each step's size with its paired line height (tokens.css).
  const pairs: Readonly<Record<string, number>> = { 11: 16, 12: 16, 14: 20, 16: 24, 18: 28, 20: 28, 24: 32, 30: 36 };
  // What a browser gives each element when nothing else does, in ems of its font size.
  const browserMargin: Readonly<Record<string, number>> = { P: 1, H1: 0.67, H2: 0.83, H3: 1, H4: 1.33, H5: 1.67, H6: 2.33 };
  const breaks = new Map<string, { rule: LayoutBreak["rule"]; where: string; detail: string }>();
  const note = (rule: LayoutBreak["rule"], element: Element, detail: string): void => {
    const text = (element as HTMLElement).innerText?.replace(/\s+/g, " ").trim().slice(0, 60) ?? "";
    const where = text === "" ? element.tagName.toLowerCase() : `${element.tagName.toLowerCase()} "${text}"`;
    const key = `${rule} ${where} ${detail}`;
    if (!breaks.has(key)) breaks.set(key, { rule, where, detail });
  };
  const px = (value: string): number => Number.parseFloat(value) || 0;
  for (const element of root.querySelectorAll("*")) {
    if (element.closest("svg") !== null || element.closest("[data-layout-audit='skip']") !== null) continue;
    const style = getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden") continue;
    const box = element.getBoundingClientRect();
    if (box.width === 0 && box.height === 0) continue;
    const ownText = [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? "").trim() !== "");
    if (ownText && !style.display.startsWith("inline")) {
      const size = px(style.fontSize);
      const leading = style.lineHeight === "normal" ? undefined : px(style.lineHeight);
      const paired = pairs[String(size)];
      if (paired === undefined) note("type-off-scale", element, `${size}px is no step's size`);
      else if (leading !== undefined && Math.abs(leading - paired) > 0.5) note("type-off-scale", element, `${size}px on ${leading}px lines, its step pairs ${paired}px`);
    }
    // A paragraph's or heading's margin is the browser's when it measures
    // the browser's default and no kit class names a margin on it.
    const em = browserMargin[element.tagName];
    // A parent's `stg:space-y-*` sets its children's margins too, and the
    // kit's base rule takes theirs away (`sdk/react/src/styles.css`), so a
    // margin there is the kit's even where it measures the browser's. The
    // kit's own stacks no longer use it (`stigmer/no-space-between` refuses
    // it for a flex gap); a page that still does reads as it always has.
    const classOf = (at: Element | null): string => (at !== null && typeof at.className === "string" ? at.className : "");
    const kitMargin = /(^|\s)stg:(?:[\w-]+:)*-?m[ytb]?-/.test(classOf(element)) || /(^|\s)stg:(?:[\w-]+:)*space-y-/.test(classOf(element.parentElement));
    if (em !== undefined && !kitMargin) {
      const expected = Math.round(px(style.fontSize) * em * 100) / 100;
      for (const side of ["marginTop", "marginBottom"] as const) {
        const value = px(style[side]);
        if (value > 0 && Math.abs(value - expected) < 0.5) {
          note("browser-margin", element, `${side === "marginTop" ? "top" : "bottom"} margin ${value}px is the browser's own`);
        }
      }
    }
    // Margins are left out: an `auto` one (a centred column, a pushed act,
    // a placeholder centred in a flex box) resolves to whatever room is
    // left, which no scale holds, and reads the same as a set one. A
    // paragraph's or heading's margin is the rule above's. A hairline (one
    // pixel) is the scale's own `px` step.
    for (const side of ["paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "rowGap", "columnGap"] as const) {
      const value = px(style[side]);
      if (value === 0 || Number.isNaN(value) || Math.abs(value) === 1) continue;
      if (Math.abs(value / 2 - Math.round(value / 2)) > 0.01) note("spacing-off-scale", element, `${side} ${value}px`);
    }
  }
  return [...breaks.values()];
}

/** One opened step body that sits out of its step's column: its step's words, and how far off it is. */
export interface StepBreak {
  readonly rule: "step-body";
  readonly where: string;
  readonly detail: string;
}

/**
 * Reads every opened step body under `selector` (the kit marks a step's words
 * `data-step-title`, its body `data-step-body` with how far it spans, and its
 * trail `data-step-trail`) and reports each that sits out of its column: its
 * left edge more than a pixel from its words' left edge, or, for a body
 * under the words alone (`words`), its right edge past the trail's left edge,
 * or its line's toggle laid over it.
 * A body on a rail (`rail`) runs through the trail's column, as the drawing's
 * rails do. Reported once per step's words and finding.
 */
export function auditSteps(selector: string): StepBreak[] {
  const root = document.querySelector(selector) ?? document.body;
  const breaks = new Map<string, StepBreak>();
  for (const body of root.querySelectorAll<HTMLElement>("[data-step-body]")) {
    const grid = body.parentElement;
    const title = grid?.querySelector<HTMLElement>(":scope > * > [data-step-title]");
    if (grid === null || title === null || title === undefined) continue;
    const box = body.getBoundingClientRect();
    if (box.width === 0 && box.height === 0) continue;
    const words = title.getBoundingClientRect();
    const where = `"${(title.innerText ?? "").replace(/\s+/g, " ").trim().slice(0, 60)}"`;
    const note = (detail: string): void => {
      const key = `${where} ${detail}`;
      if (!breaks.has(key)) breaks.set(key, { rule: "step-body", where, detail });
    };
    if (Math.abs(box.left - words.left) > 1) note(`starts ${Math.round(box.left - words.left)}px from its words`);
    // The line's toggle covers the line, never the body under it: a body
    // under the toggle can be neither read by the pointer nor pressed.
    const toggle = grid.querySelector<HTMLElement>(":scope > button, :scope > * > button[aria-expanded]");
    if (toggle !== null && toggle.getBoundingClientRect().bottom > box.top + 1) {
      note(`its toggle covers ${Math.round(toggle.getBoundingClientRect().bottom - box.top)}px of its body`);
    }
    const trail = grid.querySelector<HTMLElement>(":scope > [data-step-trail]");
    if (body.dataset["stepBody"] === "words" && trail !== null) {
      const edge = trail.getBoundingClientRect().left;
      if (box.right > edge + 1) note(`runs ${Math.round(box.right - edge)}px into the trail`);
    }
  }
  return [...breaks.values()];
}

/** One break of where text sits: on its box's border, or drawn over other text. */
export interface PlacementBreak {
  readonly rule: "edge-inset" | "overlap" | "touching";
  readonly where: string;
  readonly detail: string;
}

/**
 * Audits where the visible text under `selector` sits, line by line:
 * - `edge-inset`: a line closer than 12px to the left or right inner edge of
 *   the box it sits in, or closer than 8px to its top or bottom (the kit's
 *   narrowest row inset is `px-3`, its tightest row `py-2`). A box is the
 *   nearest ancestor with a visible border on both sides, at least 160px
 *   wide and taller than a control (32px: a bordered line no taller is a
 *   pill, a chip or a field), that is not itself a control or a group of
 *   controls. A control inside a box is measured by its own rectangle,
 *   unless it spans the room it is laid out in (a full-width row, a menu's
 *   option), whose lines are measured instead.
 * - `overlap`: two lines, neither inside the other's element, that cross by
 *   2px or more each way, with nothing opaque painted between them (a menu,
 *   a popover or a dialog with a background covers what it opens over; a
 *   panel with none does not). The page is read as hit everywhere while
 *   the stacks are taken, and the words a topmost modal dialog makes inert
 *   (never hit) count as under it.
 * - `touching`: a control (a button, a link, a field, an element with a
 *   control's role) or a box with a border on the side it faces comes
 *   closer than 4px to another element's visible border side (at least
 *   1px, not transparent) from outside it, or over it by any amount, while
 *   running alongside that side by 2px or more. A line of text is one side
 *   of a pair too: the part of its glyphs that shows, against any visible
 *   border side of an element that does not contain it. Nor is a line read
 *   against a box inside its own element: a bare text node wrapped round a
 *   bordered chip, or a label around its field, holds the box and is not
 *   paired with it. Words inside a bordered box are still `edge-inset`'s,
 *   never that box's neighbour. A line inside a control that is a neighbour
 *   is reported under the control's name (the nearer of the two distances
 *   wins), so the control's rectangle and its words make one break; against
 *   a bordered chip inside the control the line keeps its own name.
 *   4px is the kit's smallest gap between separate things (`gap-1`);
 *   closer, the eye reads the two as one. Neither may contain the other:
 *   a field in its card, or a tab on its own list's line, is where the box
 *   puts it, which `edge-inset` reads. Two parts of one table share their
 *   borders by design, and what
 *   floats over the page (a menu, a popover, a dialog, anything fixed) is
 *   not its neighbour. A control drawn with no border and no fill shows no
 *   edge of its own: a field so drawn is the inside of the box that draws
 *   it (a composer's text over its toolbar's hairline). A run divided by
 *   hairlines (a list's rows, a choice's options, a bar's tabs) meets at
 *   them by design: a neighbour with no border of its own facing a side,
 *   that spans that side's whole length, is the next part of the run, and
 *   the side is the one line between them. A field and the button drawn joined to it
 *   share a border on purpose too, and are reported all the same: a joined
 *   pair is listed as one, never passed unseen.
 *
 * A line is its text's `Range` rectangle cut by every ancestor that clips
 * its overflow, so a truncated name and the hidden part of a scroll box are
 * not read; a side the box itself cuts, or past which its content scrolls
 * on out of sight, is not measured. A line's top and
 * bottom are its line height's, as a row's padding is drawn from them, where
 * two lines cross by their glyphs. Text hidden from
 * sight (not rendered, transparent until a hover reveals it, or visually
 * hidden: one pixel square, or clipped to nothing) is not read, and
 * neither is an element hidden so, or the part of one its overflow
 * ancestors cut away. Reported once per box and side, once per pair of
 * texts, and once per pair of neighbours (a line of text and the box
 * whose border it sits on are neighbours too).
 */
export function auditTextPlacement(selector: string): PlacementBreak[] {
  const root = document.querySelector(selector) ?? document.body;
  const SIDE = 12;
  const END = 8;
  const NARROWEST_BOX = 160;
  // A bordered line no taller than the kit's control (`h-8`) is a pill, a
  // chip or a field: its words are centred in it by design.
  const LOWEST_BOX = 32;
  const CROSSING = 2;
  const CONTROL_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT", "BUTTON"]);
  const CONTROL_ROLES = new Set(["button", "tab", "option", "menuitem", "radio", "switch", "combobox", "textbox"]);
  const GROUP_ROLES = new Set(["radiogroup", "tablist", "toolbar"]);
  const styles = new Map<Element, CSSStyleDeclaration>();
  const styleOf = (element: Element): CSSStyleDeclaration => {
    let style = styles.get(element);
    if (style === undefined) {
      style = getComputedStyle(element);
      styles.set(element, style);
    }
    return style;
  };
  const px = (value: string): number => Number.parseFloat(value) || 0;
  // A colour's alpha: `rgba(…, a)`, `rgb(… / a)`, `transparent`, else opaque.
  const alpha = (color: string): number => {
    if (color === "transparent" || color === "") return 0;
    const slash = /\/\s*([\d.]+)(%?)\s*\)$/.exec(color);
    if (slash !== null) return Number.parseFloat(slash[1] ?? "1") / (slash[2] === "%" ? 100 : 1);
    const comma = /^rgba\((?:[^,]+,){3}\s*([\d.]+)\s*\)$/.exec(color);
    return comma === null ? 1 : Number.parseFloat(comma[1] ?? "1");
  };
  const collapse = (text: string): string => text.replace(/\s+/g, " ").trim();
  // An element with no words of its own (an icon button, a field) is named
  // as a reader hears it: its label, the elements that label it, its
  // <label>, its title, a field's placeholder.
  const nameOf = (element: Element): string => {
    const label = collapse(element.getAttribute("aria-label") ?? "");
    if (label !== "") return label;
    const by = (element.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter((id) => id !== "");
    const labelled = collapse(by.map((id) => document.getElementById(id)?.textContent ?? "").join(" "));
    if (labelled !== "") return labelled;
    const labels = "labels" in element ? (element as HTMLInputElement).labels : null;
    const named = collapse([...(labels ?? [])].map((one) => one.textContent ?? "").join(" "));
    if (named !== "") return named;
    const title = collapse(element.getAttribute("title") ?? "");
    if (title !== "") return title;
    return element.tagName === "INPUT" || element.tagName === "TEXTAREA" ? collapse(element.getAttribute("placeholder") ?? "") : "";
  };
  const describe = (element: Element): string => {
    let text = collapse((element as HTMLElement).innerText ?? element.textContent ?? "");
    if (text === "") text = nameOf(element);
    text = text.slice(0, 60);
    return text === "" ? element.tagName.toLowerCase() : `${element.tagName.toLowerCase()} "${text}"`;
  };
  const shownCache = new Map<Element, boolean>();
  const shown = (element: Element): boolean => {
    const cached = shownCache.get(element);
    if (cached !== undefined) return cached;
    const style = styleOf(element);
    const box = element.getBoundingClientRect();
    // Visually hidden for a screen reader: one pixel square, or clipped to
    // nothing (`sr-only`'s `clip-path: inset(50%)`, which a table, whose
    // width follows its cells, keeps where its one pixel does not hold).
    let result =
      style.display !== "none" &&
      style.visibility !== "hidden" &&
      style.opacity !== "0" &&
      style.clipPath !== "inset(50%)" &&
      style.clip !== "rect(0px, 0px, 0px, 0px)" &&
      !(box.width <= 1 && box.height <= 1 && style.position === "absolute");
    if (result && element !== root && element.parentElement !== null) result = shown(element.parentElement);
    shownCache.set(element, result);
    return result;
  };
  const isControl = (element: Element): boolean => CONTROL_TAGS.has(element.tagName) || CONTROL_ROLES.has(element.getAttribute("role") ?? "");
  const boxCache = new Map<Element, boolean>();
  const isBox = (element: Element): boolean => {
    const cached = boxCache.get(element);
    if (cached !== undefined) return cached;
    const style = styleOf(element);
    const bordered = (width: string, color: string, line: string): boolean => px(width) > 0 && alpha(color) > 0 && line !== "none" && line !== "hidden";
    let result =
      bordered(style.borderLeftWidth, style.borderLeftColor, style.borderLeftStyle) &&
      bordered(style.borderRightWidth, style.borderRightColor, style.borderRightStyle) &&
      element.getBoundingClientRect().width >= NARROWEST_BOX &&
      element.getBoundingClientRect().height > LOWEST_BOX &&
      !isControl(element) &&
      !GROUP_ROLES.has(element.getAttribute("role") ?? "");
    // A border drawn round a row of controls (a segmented choice) groups
    // them; it is not a box words sit in.
    if (result) {
      const children = [...element.children].filter((child) => styleOf(child).display !== "none");
      if (children.length > 0 && children.every(isControl)) result = false;
    }
    boxCache.set(element, result);
    return result;
  };
  interface Rect {
    left: number;
    top: number;
    right: number;
    bottom: number;
  }
  interface Line {
    readonly element: Element;
    readonly rect: Rect;
    /** The line's height before overflow cuts it, which sets the row's leading. */
    readonly height: number;
    /** For each side, the element whose overflow cut the line there, if one did. */
    readonly cut: { left?: Element; top?: Element; right?: Element; bottom?: Element };
  }
  const lines: Line[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (parent === null || collapse(node.textContent ?? "") === "") continue;
    if (parent.closest("script, style, svg, textarea, select, option, [data-layout-audit='skip']") !== null) continue;
    if (!shown(parent) || alpha(styleOf(parent).color) === 0) continue;
    range.selectNodeContents(node);
    for (const client of range.getClientRects()) {
      if (client.width < 1 || client.height < 1) continue;
      const height = client.height;
      const rect: Rect = { left: client.left, top: client.top, right: client.right, bottom: client.bottom };
      const cut: Line["cut"] = {};
      for (let at: Element | null = parent; at !== null && at !== document.documentElement; at = at.parentElement) {
        const style = styleOf(at);
        const clipsX = style.overflowX !== "visible";
        const clipsY = style.overflowY !== "visible";
        if (!clipsX && !clipsY) continue;
        const outer = at.getBoundingClientRect();
        const inner = { left: outer.left + at.clientLeft, top: outer.top + at.clientTop, right: outer.left + at.clientLeft + at.clientWidth, bottom: outer.top + at.clientTop + at.clientHeight };
        if (clipsX && rect.left < inner.left) [rect.left, cut.left] = [inner.left, at];
        if (clipsX && rect.right > inner.right) [rect.right, cut.right] = [inner.right, at];
        if (clipsY && rect.top < inner.top) [rect.top, cut.top] = [inner.top, at];
        if (clipsY && rect.bottom > inner.bottom) [rect.bottom, cut.bottom] = [inner.bottom, at];
      }
      if (rect.right - rect.left < 1 || rect.bottom - rect.top < 1) continue;
      lines.push({ element: parent, rect, height, cut });
    }
  }
  range.detach();
  // One break per box and side, and per pair of texts: the nearest line
  // names a side's distance.
  const breaks = new Map<string, { found: PlacementBreak; rank: number }>();
  const note = (key: string, found: PlacementBreak, rank: number): void => {
    const held = breaks.get(key);
    if (held === undefined || rank < held.rank) breaks.set(key, { found, rank });
  };
  for (const line of lines) {
    let box: Element | undefined;
    let control: Element | undefined;
    for (let at: Element | null = line.element; at !== null && at !== document.documentElement; at = at.parentElement) {
      if (isControl(at)) control = at;
      else if (isBox(at)) {
        box = at;
        break;
      }
    }
    if (box === undefined) continue;
    const outer = box.getBoundingClientRect();
    const inner = { left: outer.left + box.clientLeft, top: outer.top + box.clientTop, right: outer.left + box.clientLeft + box.clientWidth, bottom: outer.top + box.clientTop + box.clientHeight };
    // A line's rectangle is its glyphs' height; the row it sets is its line
    // height, which is what a box's padding is drawn from (a `py-2` row
    // of 14px words on 20px lines sits 8px from its ends, not 10px).
    const leading = Number.parseFloat(styleOf(line.element).lineHeight);
    const spare = Number.isNaN(leading) ? 0 : Math.max(0, (leading - line.height) / 2);
    let measured: Rect = {
      ...line.rect,
      top: line.cut.top === undefined ? line.rect.top - spare : line.rect.top,
      bottom: line.cut.bottom === undefined ? line.rect.bottom + spare : line.rect.bottom,
    };
    let cut = line.cut;
    if (control !== undefined) {
      const own = control.getBoundingClientRect();
      // A control that spans the room it is laid out in (a menu's option
      // in its list's padding, a list's row) is a row; its words are what
      // sit there.
      const parent = control.parentElement ?? box;
      const room = parent.clientWidth - px(styleOf(parent).paddingLeft) - px(styleOf(parent).paddingRight);
      if (own.width < room - 2) {
        measured = { left: own.left, top: own.top, right: own.right, bottom: own.bottom };
        cut = {};
      }
    }
    // A side the box (or anything round it) cuts is where the box scrolls
    // or ends, not where the line was set.
    const cutByBox = (by: Element | undefined): boolean => by !== undefined && by.contains(box ?? null);
    // A side past which the box's content goes on out of sight (a dialog
    // taller than the window, scrolled to its top) is where it scrolls,
    // not where anything was set. Only a box that scrolls on that axis:
    // a box with visible overflow counts spilled words in its scroll size
    // too, and words spilling past its border are the worst break.
    const boxStyle = styleOf(box);
    const scrollsX = boxStyle.overflowX !== "visible";
    const scrollsY = boxStyle.overflowY !== "visible";
    const continues = {
      left: scrollsX && box.scrollLeft > 0,
      top: scrollsY && box.scrollTop > 0,
      right: scrollsX && box.scrollLeft + box.clientWidth < box.scrollWidth - 1,
      bottom: scrollsY && box.scrollTop + box.clientHeight < box.scrollHeight - 1,
    };
    const where = describe(box);
    const sides: [keyof Line["cut"], number, number][] = [
      ["left", measured.left - inner.left, SIDE],
      ["right", inner.right - measured.right, SIDE],
      ["top", measured.top - inner.top, END],
      ["bottom", inner.bottom - measured.bottom, END],
    ];
    for (const [side, distance, least] of sides) {
      if (cutByBox(cut[side]) || continues[side]) continue;
      const rounded = Math.round(distance);
      if (rounded < least) note(`edge-inset ${where} ${side}`, { rule: "edge-inset", where, detail: `${side} ${rounded}px from its border` }, rounded);
    }
  }
  // Pairs of lines that cross. Sorted by top, each line is paired only with
  // the lines that start above its bottom.
  const sorted = [...lines].sort((a, b) => a.rect.top - b.rect.top);
  const scrollX = window.scrollX;
  const scrollY = window.scrollY;
  // Everything is hit while the stacks are read: a modal dialog takes the
  // pointer from the page under it (`pointer-events: none`), and the page's
  // words must still be found under the dialog that covers them. The rule
  // is taken away again before the audit returns.
  const hittable = document.createElement("style");
  hittable.textContent = "* { pointer-events: auto !important; }";
  document.head.appendChild(hittable);
  try {
    for (let i = 0; i < sorted.length; i += 1) {
      const one = sorted[i];
      if (one === undefined) continue;
      for (let j = i + 1; j < sorted.length; j += 1) {
        const other = sorted[j];
        if (other === undefined || other.rect.top > one.rect.bottom - CROSSING) break;
        if (one.element === other.element || one.element.contains(other.element) || other.element.contains(one.element)) continue;
        const left = Math.max(one.rect.left, other.rect.left);
        const right = Math.min(one.rect.right, other.rect.right);
        const top = Math.max(one.rect.top, other.rect.top);
        const bottom = Math.min(one.rect.bottom, other.rect.bottom);
        if (right - left < CROSSING || bottom - top < CROSSING) continue;
        // What is painted at the crossing, top first. A point outside the
        // window is brought into it first, since nothing is hit there.
        let x = (left + right) / 2;
        let y = (top + bottom) / 2;
        const outside = x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight;
        if (outside) {
          window.scrollTo({ left: scrollX + x - window.innerWidth / 2, top: scrollY + y - window.innerHeight / 2, behavior: "instant" });
          x -= window.scrollX - scrollX;
          y -= window.scrollY - scrollY;
        }
        const stack = document.elementsFromPoint(x, y);
        if (outside) window.scrollTo({ left: scrollX, top: scrollY, behavior: "instant" });
        const a = stack.indexOf(one.element);
        const b = stack.indexOf(other.element);
        const opaque = (element: Element): boolean => {
          const style = styleOf(element);
          return alpha(style.backgroundColor) >= 1 || style.backgroundImage !== "none";
        };
        let covered = false;
        const modals = document.querySelectorAll(":modal");
        const topModal =
          stack.map((element) => element.closest(":modal")).find((modal) => modal !== null) ??
          (modals.length > 0 ? (modals[modals.length - 1] ?? null) : null);
        const inertUnderModal = (element: Element): boolean =>
          element.closest("[inert]") !== null || (topModal !== null && !topModal.contains(element));
        if (a !== -1 && b !== -1) {
          const [upper, lower] = a < b ? [a, b] : [b, a];
          const below = stack[lower];
          for (let k = upper + 1; k < lower && !covered; k += 1) {
            const between = stack[k];
            if (between === undefined || below === undefined || between.contains(below)) continue;
            covered = opaque(between);
          }
        } else if (a !== -1 || b !== -1) {
          // A modal dialog makes the page under it inert, and nothing inert
          // is hit: the page's words are missing from the stack. They are
          // under the dialog, so an opaque surface under the words that
          // were found, not round the missing ones, covers them.
          const [found, missing] = a !== -1 ? [a, other.element] : [b, one.element];
          const inert = inertUnderModal(missing);
          for (let k = found + 1; k < stack.length && inert && !covered; k += 1) {
            const under = stack[k];
            if (under === undefined || under.contains(missing)) continue;
            covered = opaque(under);
          }
        } else if (inertUnderModal(one.element) && inertUnderModal(other.element)) {
          // With a second modal open over the first, both lines can be in the
          // lower dialog (or under it) and inert, so neither is hit. An opaque
          // surface above both lines covers them, as in the single-modal arm.
          for (let k = 0; k < stack.length && !covered; k += 1) {
            const above = stack[k];
            if (above === undefined || above.contains(one.element) || above.contains(other.element)) continue;
            covered = opaque(above);
          }
        }
        // Neither found and not both inert under a modal (outside the window's
        // reach): nothing proves a cover, so the pair is a break.
        if (covered) continue;
        const [upperLine, lowerLine] = a !== -1 && b !== -1 && b < a ? [other, one] : [one, other];
        const where = describe(upperLine.element);
        const detail = `over ${describe(lowerLine.element)}`;
        note(`overlap ${where} ${detail}`, { rule: "overlap", where, detail }, 0);
      }
    }
  } finally {
    hittable.remove();
  }
  // Neighbours touching. What can touch: a control, a line of text, or an
  // element with a border; what it touches: a side of another element's
  // border. Each is read by the part of it that shows, after every ancestor
  // that clips its overflow; an element or a side cut away entirely is not
  // read.
  const NEIGHBOUR_GAP = 4;
  // The containers a run of rows or tabs divided by hairlines is drawn in.
  const RUN_CONTAINERS = "ul, ol, [role='list'], [role='listbox'], [role='tablist'], [role='menu'], [role='radiogroup'], [role='toolbar'], [role='tree'], [role='grid']";
  const FIELD_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);
  const FIELD_ROLES = new Set(["textbox", "combobox"]);
  type Side = "top" | "right" | "bottom" | "left";
  interface Neighbour {
    readonly element: Element;
    /** The part of the element that shows. */
    readonly rect: Rect;
    /** The sides with a visible border, kept only where the clip leaves them. */
    readonly bordered: ReadonlySet<Side>;
    /** The sides an overflow ancestor cut: the element goes on out of sight there. */
    readonly cut: ReadonlySet<Side>;
    readonly control: boolean;
    /** A fill of its own, which draws its edge on every side. */
    readonly filled: boolean;
    /** A line of text: only its glyphs' rectangle is the side it shows. */
    readonly text: boolean;
    /**
     * The control neighbour a line's words sit in, if one does: the line is
     * reported under the control's name (the nearer distance wins), except
     * against a box inside the control, where it keeps its own name.
     */
    readonly controlOf: Element | null;
    /** The floating layer it is in (anything fixed, in the top layer, or portaled), or the page's (`null`). */
    readonly layer: Element | null;
    /** The table it is in or is, if any: a table's parts and contents are drawn as one grid. */
    readonly table: Element | null;
  }
  const layerCache = new Map<Element, Element | null>();
  const layerOf = (element: Element): Element | null => {
    const cached = layerCache.get(element);
    if (cached !== undefined) return cached;
    const style = styleOf(element);
    let result: Element | null;
    // Floating is a fact of placement, never of a role: fixed to the window,
    // in the top layer, or placed absolutely in a holder that takes no room
    // (a portal's), as the kit's popups are. A listbox drawn in the page's
    // flow is in the page's layer.
    const holder = element.parentElement?.getBoundingClientRect();
    const portaled = style.position === "absolute" && holder !== undefined && holder.width * holder.height < 1;
    if (style.position === "fixed" || portaled || element.matches(":modal, :popover-open")) result = element;
    else result = element.parentElement === null || element === root ? null : layerOf(element.parentElement);
    layerCache.set(element, result);
    return result;
  };
  const neighbours: Neighbour[] = [];
  // The controls that became neighbours: a line of text inside one is not
  // read again, the control's rectangle is the side that shows.
  const controlNeighbours = new Set<Element>();
  for (const element of root.querySelectorAll("*")) {
    if (element.closest("svg, script, style, [data-layout-audit='skip']") !== null) continue;
    const style = styleOf(element);
    const sides = new Set<Side>();
    for (const [side, width, color, line] of [
      ["top", style.borderTopWidth, style.borderTopColor, style.borderTopStyle],
      ["right", style.borderRightWidth, style.borderRightColor, style.borderRightStyle],
      ["bottom", style.borderBottomWidth, style.borderBottomColor, style.borderBottomStyle],
      ["left", style.borderLeftWidth, style.borderLeftColor, style.borderLeftStyle],
    ] as const) {
      if (px(width) >= 1 && alpha(color) > 0 && line !== "none" && line !== "hidden") sides.add(side);
    }
    const control = isControl(element) || (element.tagName === "A" && element.hasAttribute("href"));
    if (sides.size === 0 && !control) continue;
    if (!shown(element)) continue;
    // A control with no border and no fill shows no edge of its own.
    const plain = sides.size === 0 && alpha(style.backgroundColor) === 0 && style.backgroundImage === "none";
    // A field so drawn is the inside of the box that draws it.
    const field = FIELD_TAGS.has(element.tagName) || FIELD_ROLES.has(element.getAttribute("role") ?? "");
    if (control && plain && field) continue;
    const outer = element.getBoundingClientRect();
    const rect: Rect = { left: outer.left, top: outer.top, right: outer.right, bottom: outer.bottom };
    const cut = new Set<Side>();
    for (let at = element.parentElement; at !== null && at !== document.documentElement; at = at.parentElement) {
      const clip = styleOf(at);
      const clipsX = clip.overflowX !== "visible";
      const clipsY = clip.overflowY !== "visible";
      if (!clipsX && !clipsY) continue;
      const box = at.getBoundingClientRect();
      const inner = { left: box.left + at.clientLeft, top: box.top + at.clientTop, right: box.left + at.clientLeft + at.clientWidth, bottom: box.top + at.clientTop + at.clientHeight };
      // A side the clip cuts is out of sight, so it touches nothing, and
      // nothing touches it.
      if (clipsX && rect.left < inner.left) {
        rect.left = inner.left;
        sides.delete("left");
        cut.add("left");
      }
      if (clipsX && rect.right > inner.right) {
        rect.right = inner.right;
        sides.delete("right");
        cut.add("right");
      }
      if (clipsY && rect.top < inner.top) {
        rect.top = inner.top;
        sides.delete("top");
        cut.add("top");
      }
      if (clipsY && rect.bottom > inner.bottom) {
        rect.bottom = inner.bottom;
        sides.delete("bottom");
        cut.add("bottom");
      }
    }
    if (rect.right - rect.left < 1 || rect.bottom - rect.top < 1) continue;
    if (sides.size === 0 && !control) continue;
    const table = element.closest("table");
    const filled = alpha(style.backgroundColor) > 0 || style.backgroundImage !== "none";
    neighbours.push({ element, rect, bordered: sides, cut, control, filled, text: false, controlOf: null, layer: layerOf(element), table });
    if (control) controlNeighbours.add(element);
  }
  // A line of text has no border of its own: the part of its glyphs that
  // shows is its side, against any bordered element that does not contain
  // it (the pair loop's containment check keeps words inside a bordered box
  // from being read as touching it). A side the line's own element is cut
  // on by an overflow ancestor is cut for the line too: what the element
  // draws near that edge scrolls out of sight with it.
  for (const line of lines) {
    // The nearest control neighbour on the line's ancestor chain (itself
    // included): the line is reported under that control's name, so the
    // control's rectangle and its words make one break, the nearer of the
    // two distances winning. Against a box inside the control (a bordered
    // chip or badge in a tab) the control's rectangle never pairs, and the
    // line keeps its own name.
    let controlOf: Element | null = null;
    for (let at: Element | null = line.element; at !== null && at !== document.documentElement; at = at.parentElement) {
      if (controlNeighbours.has(at)) {
        controlOf = at;
        break;
      }
    }
    const cut = new Set<Side>();
    for (const side of Object.keys(line.cut) as Side[]) cut.add(side);
    const outer = line.element.getBoundingClientRect();
    for (let at: Element | null = line.element.parentElement; at !== null && at !== document.documentElement; at = at.parentElement) {
      const clip = styleOf(at);
      const clipsX = clip.overflowX !== "visible";
      const clipsY = clip.overflowY !== "visible";
      if (!clipsX && !clipsY) continue;
      const box = at.getBoundingClientRect();
      const inner = { left: box.left + at.clientLeft, top: box.top + at.clientTop, right: box.left + at.clientLeft + at.clientWidth, bottom: box.top + at.clientTop + at.clientHeight };
      if (clipsX && outer.left < inner.left) cut.add("left");
      if (clipsX && outer.right > inner.right) cut.add("right");
      if (clipsY && outer.top < inner.top) cut.add("top");
      if (clipsY && outer.bottom > inner.bottom) cut.add("bottom");
    }
    neighbours.push({
      element: line.element,
      rect: line.rect,
      bordered: new Set<Side>(),
      cut,
      control: false,
      filled: false,
      text: true,
      controlOf,
      layer: layerOf(line.element),
      table: line.element.closest("table"),
    });
  }
  // For each side of a bordered element, how far a neighbour outside it
  // sits from that side, whether the two run alongside each other there,
  // whether the neighbour starts beyond the side (outside it), and the
  // neighbour's own side that faces it.
  const facing: Readonly<Record<Side, Side>> = { top: "bottom", bottom: "top", left: "right", right: "left" };
  const reach = (one: Rect, side: Side, other: Rect): { distance: number; alongside: number; outside: boolean } => {
    switch (side) {
      case "top":
        return { distance: one.top - other.bottom, alongside: Math.min(one.right, other.right) - Math.max(one.left, other.left), outside: other.top < one.top };
      case "bottom":
        return { distance: other.top - one.bottom, alongside: Math.min(one.right, other.right) - Math.max(one.left, other.left), outside: other.bottom > one.bottom };
      case "left":
        return { distance: one.left - other.right, alongside: Math.min(one.bottom, other.bottom) - Math.max(one.top, other.top), outside: other.left < one.left };
      case "right":
        return { distance: other.left - one.right, alongside: Math.min(one.bottom, other.bottom) - Math.max(one.top, other.top), outside: other.right > one.right };
      default: {
        const unreachable: never = side;
        throw new Error(`no side ${String(unreachable)}`);
      }
    }
  };
  // The card a box is a section of: its nearest ancestor with a border
  // all round.
  const cardOf = (element: Element): Element | null => {
    for (let at = element.parentElement; at !== null && at !== root.parentElement; at = at.parentElement) {
      const style = styleOf(at);
      const ruled = [
        [style.borderTopWidth, style.borderTopColor, style.borderTopStyle],
        [style.borderRightWidth, style.borderRightColor, style.borderRightStyle],
        [style.borderBottomWidth, style.borderBottomColor, style.borderBottomStyle],
        [style.borderLeftWidth, style.borderLeftColor, style.borderLeftStyle],
      ].every(([width = "", color = "", line = ""]) => px(width) >= 1 && alpha(color) > 0 && line !== "none" && line !== "hidden");
      if (ruled) return at;
    }
    return null;
  };
  // One break per pair of elements, not per pair of descriptions: two
  // pairs that read alike are two breaks.
  const ids = new Map<Element, number>();
  const idOf = (element: Element): number => {
    let id = ids.get(element);
    if (id === undefined) {
      id = ids.size;
      ids.set(element, id);
    }
    return id;
  };
  const order = (a: Element, b: Element): [Element, Element] => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? [a, b] : [b, a]);
  for (const box of neighbours) {
    if (box.bordered.size === 0) continue;
    for (const other of neighbours) {
      if (other === box || other.layer !== box.layer) continue;
      if (box.element.contains(other.element) || other.element.contains(box.element)) continue;
      if (box.table !== null && box.table === other.table) continue;
      for (const side of box.bordered) {
        // A neighbour cut where it faces the side goes on out of sight
        // there (scrolled under a header): where it ends is not drawn.
        if (other.cut.has(facing[side])) continue;
        // A neighbour that is no control touches with its own border only;
        // a line of text has no border: its glyphs are the side.
        if (!other.control && !other.text && !other.bordered.has(facing[side])) continue;
        const { distance, alongside, outside } = reach(box.rect, side, other.rect);
        if (!outside || alongside < CROSSING || distance >= NEIGHBOUR_GAP) continue;
        // The next part of a run divided by hairlines: it meets the side
        // (a pixel apart at most), shows no edge of its own there (no
        // border facing it, no fill), is as long as the side, so the side is the one line
        // between them, and both are parts of one run: one list, tab bar,
        // menu or group, rows of one kind side by side (the neighbour's own
        // row a sibling of the box, like it), or sections of one card
        // (the card that holds the side's box holds it too). A control with
        // a fill or a border shows its own edge, and that edge touches.
        if (!other.text && !other.bordered.has(facing[side]) && !other.filled && Math.abs(distance) <= 1) {
          const span = side === "top" || side === "bottom" ? [box.rect.left, box.rect.right, other.rect.left, other.rect.right] : [box.rect.top, box.rect.bottom, other.rect.top, other.rect.bottom];
          const [from = 0, to = 0, otherFrom = 0, otherTo = 0] = span;
          const run = box.element.closest(RUN_CONTAINERS);
          // The neighbour's row among the box's siblings: itself, or the
          // ancestor of it that is one.
          let peer: Element | null = other.element;
          while (peer !== null && peer.parentElement !== box.element.parentElement) peer = peer.parentElement;
          // A section of a card runs across it, so its border divides the
          // card; an inset box inside it is no divider.
          const card = cardOf(box.element);
          const divides = (() => {
            if (card === null) return false;
            const outer = card.getBoundingClientRect();
            const [start, end] =
              side === "top" || side === "bottom"
                ? [outer.left + card.clientLeft, outer.left + card.clientLeft + card.clientWidth]
                : [outer.top + card.clientTop, outer.top + card.clientTop + card.clientHeight];
            return from <= start + CROSSING && to >= end - CROSSING;
          })();
          const oneRun =
            (run !== null && run === other.element.closest(RUN_CONTAINERS)) ||
            (peer !== null && peer.tagName === box.element.tagName && peer.getAttribute("role") === box.element.getAttribute("role")) ||
            (card !== null && divides && card.contains(other.element));
          if (oneRun && otherFrom <= from + CROSSING && otherTo >= to - CROSSING) continue;
        }
        // Far past the side, through the box and out beyond its far side,
        // is a neighbour of the far side, read there, or of none.
        const across = side === "top" || side === "bottom" ? box.rect.bottom - box.rect.top : box.rect.right - box.rect.left;
        if (distance < -across) continue;
        const rounded = Math.round(distance);
        if (rounded >= NEIGHBOUR_GAP) continue;
        // One break per pair. Where both touch each other's border, the
        // later on the page names it: it sits on the earlier one's border.
        // A line inside a control neighbour is named by that control, so the
        // control's own rectangle and the line are one pair and the nearer
        // distance wins; against a box inside the control it keeps its own
        // name.
        const named = other.controlOf !== null && !other.controlOf.contains(box.element) ? other.controlOf : other.element;
        const [first, second] = order(box.element, named);
        const where = describe(named);
        const rank = rounded + (named === first ? 0.5 : 0);
        note(`touching ${idOf(first)} ${idOf(second)}`, { rule: "touching", where, detail: `${rounded}px from the ${side} border of ${describe(box.element)}` }, rank);
      }
    }
  }
  return [...breaks.values()].map((held) => held.found);
}

/** One break of a page as a whole: the document scrolls past the app it holds. */
export interface PageBreak {
  readonly rule: "document-scroll";
  readonly where: string;
  readonly detail: string;
}

/**
 * Audits the page as a whole: `document-scroll`, the document taller than
 * the window by more than a pixel. The window is the document's client
 * height, the part a horizontal scrollbar leaves, so that scrollbar cannot
 * hide a vertical escape. A console page is an app: its shell
 * fills the window and only its own regions scroll, so a document that
 * scrolls slides the whole app up and shows an empty strip below it
 * (stigmer#3765: a screen-reader-only span, absolutely positioned, escaped
 * an unpositioned scroll region and made the page 620px tall in a 600px
 * window). Run it only where the console is the whole document: a sign-in
 * page, a host page that embeds the kit, or a gallery scene scrolls by
 * design.
 *
 * The break names the lowest element that reaches below the window and
 * that no overflow box clips. An element is clipped by the overflow boxes
 * on its containing-block chain alone: an absolutely positioned one skips
 * every ancestor up to the nearest positioned one, which is how such a
 * span escapes a scroll region that is not positioned; a fixed one is
 * pinned to the window and never makes the document taller. When no
 * element reaches below (a margin or the body's own height), the break
 * names the body. One break at most.
 */
export function auditDocumentScroll(): PageBreak[] {
  const scrolling = document.scrollingElement ?? document.documentElement;
  const tall = scrolling.scrollHeight;
  const height = scrolling.clientHeight;
  if (tall <= height + 1) return [];
  const root = document.documentElement;
  const body = document.body;
  // Whether `element`'s box is cut by an overflow box before the page.
  const escapes = (element: Element): boolean => {
    let current: Element = element;
    for (;;) {
      const position = getComputedStyle(current).position;
      if (position === "fixed") return false;
      let block: Element | null = current.parentElement;
      if (position === "absolute") {
        while (block !== null && block !== root && block !== body && getComputedStyle(block).position === "static") {
          block = block.parentElement;
        }
      }
      if (block === null || block === root || block === body) return true;
      const style = getComputedStyle(block);
      if (style.overflowX !== "visible" || style.overflowY !== "visible") return false;
      current = block;
    }
  };
  let lowest: { element: Element; bottom: number } | undefined;
  for (const element of body.querySelectorAll("*")) {
    const box = element.getBoundingClientRect();
    if (box.width === 0 && box.height === 0) continue;
    const bottom = box.bottom + window.scrollY;
    if (bottom <= height + 1) continue;
    if (lowest !== undefined && bottom < lowest.bottom) continue;
    if (!escapes(element)) continue;
    lowest = { element, bottom };
  }
  const describe = (element: Element): string => {
    const text = (element.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
    const tag = element.tagName.toLowerCase();
    const classes = typeof element.className === "string" ? element.className.trim().split(/\s+/).slice(0, 3).join(".") : "";
    const named = classes === "" ? tag : `${tag}.${classes}`;
    return text === "" ? named : `${named} "${text}"`;
  };
  const where = lowest === undefined ? "body" : describe(lowest.element);
  const reach = lowest === undefined ? "" : `; it reaches ${Math.round(lowest.bottom)}px`;
  return [{ rule: "document-scroll", where, detail: `the document is ${tall}px tall in a ${height}px window${reach}` }];
}
