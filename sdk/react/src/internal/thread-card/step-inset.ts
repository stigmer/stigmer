/**
 * The one box an opened step's contents sit in, whatever the step's kind: a
 * read's or a write's lines, a search's matches, a listing, a command's
 * output, a connected app's fields and an error's words. The drawing's
 * `.out` (the session page, S33 to S38): the faint ground, a hairline of the
 * muted border, a 6px corner (`rounded-lg`, the kit's radius), 8px 12px
 * inside, mono 12/16 in the muted foreground, which the theme's contrast
 * contract holds on `--stgm-muted-faint` (`sdk/theme/src/contract/pairs.ts`).
 *
 * Inside a step the box is the step body's, drawn once: the parts a body is
 * made of (`ResultView`, `TerminalSession`, `McpToolDetail`) are asked for no
 * frame of their own (`framed={false}`), so a box is never drawn in a box.
 * A host that draws one of those parts on its own keeps the part's own frame.
 *
 * Classes, not a component: the box is a `<pre>` for lines, a `<div>` for a
 * grid of matches and a `<dl>` for fields, and each keeps its own element.
 *
 * @internal Not part of the public API.
 */
export const STEP_INSET =
  "stg:overflow-x-auto stg:rounded-lg stg:border stg:border-border-muted stg:bg-muted-faint stg:px-3 stg:py-2 stg:font-mono stg:text-xs stg:text-muted-foreground stg:whitespace-pre";

/**
 * The line under a step's box that says how much of it shows and what opens
 * the rest ("Lines 14–17 of 88 · Open the whole file", "Last 5 of 214 lines ·
 * Show all"): the drawing's `.out-more`, 12/16 muted, 4px under the box,
 * one run of words with its acts inline.
 *
 * @internal Not part of the public API.
 */
export const STEP_INSET_FOOT = "stg:mt-1 stg:text-xs stg:text-muted-foreground";

/**
 * A box's room, the browser's 1em (12px) margin around a `<pre>` or a `<dl>`,
 * kept where a flex stack would lose it (stigmer/stigmer#3581). In a block
 * parent that margin collapsed with the parts beside it: 12px from a part
 * spaced 8px, 12px between two boxes, and at an edge 12px a host's own
 * margin could swallow. A flex column collapses nothing, so a part whose top
 * or bottom edge is a box says so (`boxRoomOf`) and the stack holding it
 * gives that room back: {@link BOX_ROOM_STACK} between parts and
 * {@link BOX_ROOM_EDGES} at its own edges.
 *
 * A part that can sit in a host's block parent also carries the room as its
 * own margin (`stg:my-3`), where that parent collapses it as before; the
 * stack's rules outrank it.
 *
 * @internal Not part of the public API.
 */
export function boxRoomOf(top: boolean, bottom: boolean): { readonly "data-box-room"?: string } {
  const sides = [top && "top", bottom && "bottom"].filter(Boolean).join(" ");
  return sides === "" ? {} : { "data-box-room": sides };
}

/**
 * For a stack 8px apart (`stg:gap-2`): a box's room beside another part is
 * the gap and 4px more, beside another box nothing more, and at the stack's
 * edge none, its holder taking it ({@link BOX_ROOM_EDGES}, or a part's own
 * margin).
 *
 * @internal Not part of the public API.
 */
export const BOX_ROOM_STACK = [
  "stg:[&>[data-box-room~=top]]:mt-1",
  "stg:[&>[data-box-room~=bottom]]:mb-1",
  "stg:[&>[data-box-room~=bottom]+[data-box-room~=top]]:mt-0",
  "stg:[&>[data-box-room~=top]:first-child]:mt-0",
  "stg:[&>[data-box-room~=bottom]:last-child]:mb-0",
].join(" ");

/**
 * A stack's own edges: a box first or last in it puts its 12px room on the
 * stack's root, where a step's body shows it and a host's block parent
 * collapses it, as the box's own margin was.
 *
 * @internal Not part of the public API.
 */
export const BOX_ROOM_EDGES = [
  "stg:has-[>[data-box-room~=top]:first-child]:mt-3",
  "stg:has-[>[data-box-room~=bottom]:last-child]:mb-3",
].join(" ");
