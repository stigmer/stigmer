"use client";

/**
 * Rooms inside one tab of a detail page: a menu of rooms in groups, and the
 * open room beside it. An agent's Quality is the first to use it (Overview,
 * then "Real answers", then "Evals"); a tab with several places of its own
 * takes it unchanged.
 *
 * On a wide screen the menu is a column at the left, each group under its
 * heading, a bar beside the open room. On a narrow one the same buttons
 * wrap into rows above the room, with no group headings: a room is one
 * press away either way, never behind a picker. A room may carry a mark
 * that says it needs the person: a count ("3", "20+"), a short word ("1
 * fail"), a turning circle while something runs, or a warning; or one that
 * only tallies what the room holds ("2"), asking nothing. Every mark
 * carries its own spoken words, since the mark alone is for the eye.
 *
 * The menu is a `nav` of buttons, the open one `aria-current="page"`; the
 * arrow keys, Home and End move between them, and a press opens the room.
 * The open room is the caller's when it passes `room` with `onRoomChange`,
 * else the part's own, starting at `defaultRoom` or the first room, as the
 * detail tabs keep theirs (`useDetailTabs.ts`). Hue is for status only: a
 * count or word mark is red, a tally is muted, the rest is the page's black
 * and white. All
 * visual properties flow through `--stgm-*` tokens.
 * Pinned by `__tests__/DetailRooms.test.tsx`.
 */

import { useCallback, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { TriangleAlert } from "lucide-react";
import { cn } from "@stigmer/design-tokens";

/** What a room's mark shows; each kind carries the words a screen reader says. */
export type DetailRoomMark =
  | {
      /** A count or a short word: "3", "20+", "1 fail". */
      readonly kind: "count";
      readonly text: string;
      /** What it means, spoken after the room's name: "3 answers need a look". */
      readonly say: string;
    }
  | {
      /** How many things the room holds, asking nothing of the person: "2". */
      readonly kind: "tally";
      readonly text: string;
      /** What it counts, spoken after the room's name: "2 channels". */
      readonly say: string;
    }
  | {
      /** Something runs now in the room. */
      readonly kind: "running";
      readonly say: string;
    }
  | {
      /** Something in the room is wrong and needs the person. */
      readonly kind: "warning";
      readonly say: string;
    };

/** One room of {@link DetailRooms}. */
export interface DetailRoom {
  /** Stable id, the value `room` and `onRoomChange` carry. */
  readonly id: string;
  /** The room's name in the menu. */
  readonly label: string;
  /** A small icon before the name; drawn for the eye only. */
  readonly icon?: ReactNode;
  /** What needs the person in the room; none when nothing does. */
  readonly mark?: DetailRoomMark;
}

/** A group of rooms under one heading; the first group may have none. */
export interface DetailRoomGroup {
  /** The heading over the group on a wide screen; omitted for a group without one. */
  readonly label?: string;
  readonly rooms: readonly DetailRoom[];
}

/** Props for {@link DetailRooms}. */
export interface DetailRoomsProps {
  /** The menu's name, said by a screen reader: the tab's own name, such as "Quality". */
  readonly label: string;
  /** The rooms, in groups, in menu order. */
  readonly groups: readonly DetailRoomGroup[];
  /** The open room's id; the caller owns it when given with `onRoomChange`. */
  readonly room?: string;
  /** Called with a room's id when the person opens it. */
  readonly onRoomChange?: (room: string) => void;
  /** The room open first when the part keeps its own. @default the first room */
  readonly defaultRoom?: string;
  /** Draws the open room. */
  readonly children: (room: string) => ReactNode;
  /** Additional CSS class names for the root element. */
  readonly className?: string;
}

/** Return value of {@link useDetailRoom}. */
export interface UseDetailRoomReturn {
  readonly room: string;
  readonly setRoom: (room: string) => void;
}

/**
 * The open room, the caller's when it passes both `room` and
 * `onRoomChange`, else kept here from `defaultRoom`.
 */
export function useDetailRoom(
  room: string | undefined,
  onRoomChange: ((room: string) => void) | undefined,
  defaultRoom: string,
): UseDetailRoomReturn {
  const controlled = room !== undefined && onRoomChange !== undefined;
  const [own, setOwn] = useState(defaultRoom);
  const setRoom = useCallback(
    (next: string) => {
      if (controlled) onRoomChange(next);
      else setOwn(next);
    },
    [controlled, onRoomChange],
  );
  return { room: controlled ? room : own, setRoom };
}

/**
 * A tab's rooms: a menu in groups and the open room.
 *
 * @example
 * ```tsx
 * <DetailRooms
 *   label="Quality"
 *   groups={[
 *     { rooms: [{ id: "overview", label: "Overview" }] },
 *     { label: "Evals", rooms: [{ id: "cases", label: "Cases", mark: { kind: "count", text: "1 fail", say: "1 case fails" } }] },
 *   ]}
 * >
 *   {(room) => (room === "cases" ? <p>The cases</p> : <p>The overview</p>)}
 * </DetailRooms>
 * ```
 */
export function DetailRooms({
  label,
  groups,
  room,
  onRoomChange,
  defaultRoom,
  children,
  className,
}: DetailRoomsProps) {
  const all = groups.flatMap((group) => group.rooms);
  const first = all[0]?.id ?? "";
  const state = useDetailRoom(room, onRoomChange, defaultRoom ?? first);
  // A room that isn't there (an old id, a room taken away) opens the first.
  const open = all.some((entry) => entry.id === state.room) ? state.room : first;
  const buttons = useRef(new Map<string, HTMLButtonElement>());

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const at = all.findIndex((entry) => buttons.current.get(entry.id) === document.activeElement);
    if (at === -1) return;
    let next: number;
    switch (event.key) {
      case "ArrowDown":
      case "ArrowRight":
        next = (at + 1) % all.length;
        break;
      case "ArrowUp":
      case "ArrowLeft":
        next = (at - 1 + all.length) % all.length;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = all.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    const target = all[next];
    if (target !== undefined) buttons.current.get(target.id)?.focus();
  };

  // The rooms stand in their own size container (a container lays out only
  // what is inside it), so the list sits beside the room once they have
  // 720px between them, wherever they are drawn.
  return (
    <div className={cn("stg:@container/detail stg:w-full", className)}>
      <div className="stg:grid stg:grid-cols-1 stg:gap-4 stg:@min-[45rem]/detail:grid-cols-[212px_minmax(0,1fr)] stg:@min-[45rem]/detail:gap-0">
        <nav
          aria-label={label}
          onKeyDown={onKeyDown}
          className="stg:flex stg:flex-row stg:flex-wrap stg:gap-1.5 stg:@min-[45rem]/detail:mr-6 stg:@min-[45rem]/detail:flex-col stg:@min-[45rem]/detail:flex-nowrap stg:@min-[45rem]/detail:gap-0.5 stg:@min-[45rem]/detail:border-r stg:@min-[45rem]/detail:border-border stg:@min-[45rem]/detail:pr-4"
        >
          {groups.map((group, index) => (
            <RoomGroup
              key={group.label ?? `group-${index}`}
              group={group}
              first={index === 0}
              open={open}
              onOpen={state.setRoom}
              buttons={buttons.current}
            />
          ))}
        </nav>
        <div className="stg:flex stg:min-w-0 stg:flex-col stg:gap-4">{children(open)}</div>
      </div>
    </div>
  );
}

function RoomGroup({
  group,
  first,
  open,
  onOpen,
  buttons,
}: {
  readonly group: DetailRoomGroup;
  readonly first: boolean;
  readonly open: string;
  readonly onOpen: (room: string) => void;
  readonly buttons: Map<string, HTMLButtonElement>;
}) {
  return (
    <>
      {group.label !== undefined && (
        // A heading for the eye on a wide screen; the rooms' names say enough to a screen reader.
        <p
          aria-hidden
          className={cn(
            "stg:hidden stg:px-2 stg:pb-1 stg:pt-4 stg:text-xs stg:font-semibold stg:text-muted-foreground stg:@min-[45rem]/detail:block",
            !first && "stg:mt-2 stg:border-t stg:border-border",
          )}
        >
          {group.label}
        </p>
      )}
      {group.rooms.map((entry) => {
        const on = entry.id === open;
        return (
          <button
            key={entry.id}
            type="button"
            ref={(node) => {
              if (node === null) buttons.delete(entry.id);
              else buttons.set(entry.id, node);
            }}
            aria-current={on ? "page" : undefined}
            onClick={() => onOpen(entry.id)}
            className={cn(
              "stg:relative stg:flex stg:items-center stg:gap-2 stg:rounded-md stg:border stg:border-border stg:px-2.5 stg:py-1 stg:text-left stg:text-sm stg:text-foreground stg:transition-colors",
              "stg:@min-[45rem]/detail:border-0 stg:@min-[45rem]/detail:px-2 stg:@min-[45rem]/detail:py-1.5",
              "stg:hover:bg-accent stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring",
              on &&
                "stg:bg-accent stg:font-semibold stg:@min-[45rem]/detail:before:absolute stg:@min-[45rem]/detail:before:inset-y-1.5 stg:@min-[45rem]/detail:before:-left-2 stg:@min-[45rem]/detail:before:w-[3px] stg:@min-[45rem]/detail:before:rounded-sm stg:@min-[45rem]/detail:before:bg-foreground",
            )}
          >
            {entry.icon !== undefined && (
              <span
                aria-hidden
                className={cn(
                  "stg:flex stg:size-4 stg:shrink-0 stg:items-center stg:justify-center stg:[&>svg]:size-4",
                  on ? "stg:text-foreground" : "stg:text-muted-foreground",
                )}
              >
                {entry.icon}
              </span>
            )}
            <span className="stg:flex-1 stg:whitespace-nowrap">{entry.label}</span>
            {entry.mark !== undefined && <RoomMark mark={entry.mark} />}
          </button>
        );
      })}
    </>
  );
}

function RoomMark({ mark }: { readonly mark: DetailRoomMark }) {
  const spoken = <span className="stg:sr-only">, {mark.say}</span>;
  if (mark.kind === "count") {
    return (
      <span
        className="stg:min-w-5 stg:whitespace-nowrap stg:rounded-full stg:bg-status-failed-subtle stg:px-1.5 stg:text-center stg:text-xs stg:font-semibold stg:tabular-nums stg:text-status-failed"
      >
        <span aria-hidden>{mark.text}</span>
        {spoken}
      </span>
    );
  }
  if (mark.kind === "tally") {
    return (
      <span className="stg:min-w-5 stg:whitespace-nowrap stg:rounded-full stg:bg-muted stg:px-1.5 stg:text-center stg:text-xs stg:font-medium stg:tabular-nums stg:text-muted-foreground">
        <span aria-hidden>{mark.text}</span>
        {spoken}
      </span>
    );
  }
  if (mark.kind === "running") {
    return (
      <span className="stg:inline-flex stg:items-center stg:justify-center stg:px-1">
        <span
          aria-hidden
          className="stg:size-3 stg:animate-spin stg:rounded-full stg:border-2 stg:border-border stg:border-t-foreground stg:motion-reduce:animate-none"
        />
        {spoken}
      </span>
    );
  }
  return (
    <span
      className="stg:inline-flex stg:items-center stg:justify-center stg:rounded-full stg:bg-status-failed-subtle stg:px-1.5 stg:py-0.5"
    >
      <TriangleAlert aria-hidden className="stg:size-3 stg:text-status-failed" />
      {spoken}
    </span>
  );
}
