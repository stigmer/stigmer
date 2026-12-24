// Where each tab id lands on the agent page. The page's tabs change as its
// redesign lands, and a tab that goes keeps its id working: a link written
// before (the console's `?tab=make-it-yours`, a host's saved `activeTab`)
// opens the place that now holds what the tab held. Make it yours is now a
// strip at the top of the Overview, and Dependencies is the Overview
// itself, whose groups name every part the graph drew. Evals is a room of
// Quality now (its Cases; an eval run opens in its Runs). In your app and
// Channels are rooms of Where it runs, which says everywhere the agent runs
// and which version each place gets. Pure, so the view and its tests read
// one map. An id no tab knows is left to the page's own fallback (the
// Overview), as before.

import type { QualityRoom } from "./quality/quality-words.js";

/** The Overview's tab id. */
export const OVERVIEW_TAB_ID = "overview";

/** Quality's tab id. */
export const QUALITY_TAB_ID = "quality";

/** Where it runs' tab id. */
export const WHERE_TAB_ID = "where-it-runs";

/** Where it runs' rooms, in menu order. */
export const WHERE_ROOMS = ["everywhere", "in-app", "channels", "routines", "agents"] as const;

/** One room of Where it runs. */
export type WhereRoom = (typeof WHERE_ROOMS)[number];

/** Whether a string names one of Where it runs' rooms. */
export function isWhereRoom(value: string): value is WhereRoom {
  return (WHERE_ROOMS as readonly string[]).includes(value);
}

/** Where a tab id lands: the tab to show, and the place in it a retired tab names. */
export type AgentTabPlace =
  | {
      readonly tab: typeof QUALITY_TAB_ID;
      /** The room of Quality a retired tab's id names: `"cases"` for the Evals tab's. */
      readonly room?: QualityRoom;
      readonly focus?: undefined;
    }
  | {
      readonly tab: typeof WHERE_TAB_ID;
      /** The room of Where it runs a retired tab's id names: In your app's, or Channels'. */
      readonly room?: WhereRoom;
      readonly focus?: undefined;
    }
  | {
      readonly tab: typeof OVERVIEW_TAB_ID;
      /** `"make-it-yours"` for the Overview's strip, when that tab's id was asked for. */
      readonly focus?: "make-it-yours";
      readonly room?: undefined;
    }
  | { readonly tab: string; readonly room?: undefined; readonly focus?: undefined };

/**
 * The tab a tab id lands on. The ids of tabs the page no longer draws land
 * on the tab that holds what each held; an id the page still draws, or
 * knows nothing of, lands on itself.
 */
export function resolveAgentTab(id: string): AgentTabPlace {
  switch (id) {
    case "make-it-yours":
      return { tab: OVERVIEW_TAB_ID, focus: "make-it-yours" };
    case "dependencies":
      return { tab: OVERVIEW_TAB_ID };
    case "evals":
      return { tab: QUALITY_TAB_ID, room: "cases" };
    case "in-app":
      return { tab: WHERE_TAB_ID, room: "in-app" };
    case "channels":
      return { tab: WHERE_TAB_ID, room: "channels" };
    default:
      return { tab: id };
  }
}

/** The Quality room a tab id names, if it names one. */
export function qualityRoomOf(place: AgentTabPlace): QualityRoom | undefined {
  return place.tab === QUALITY_TAB_ID ? place.room : undefined;
}

/** The Where it runs room a tab id names, if it names one. */
export function whereRoomOf(place: AgentTabPlace): WhereRoom | undefined {
  return place.tab === WHERE_TAB_ID ? place.room : undefined;
}
