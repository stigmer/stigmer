// Where each tab id lands on the agent page. The page's tabs change as its
// redesign lands, and a tab that goes keeps its id working: a link written
// before (the console's `?tab=make-it-yours`, a host's saved `activeTab`)
// opens the place that now holds what the tab held. Make it yours is now a
// strip at the top of the Overview, and Dependencies is the Overview
// itself, whose groups name every part the graph drew. Evals is a room of
// Quality now (its Cases; an eval run opens in its Runs). Pure, so the
// view and its tests read one map. An id no tab knows is left to the page's own
// fallback (the Overview), as before.

import type { QualityRoom } from "./quality/quality-words.js";

/** The Overview's tab id. */
export const OVERVIEW_TAB_ID = "overview";

/** Quality's tab id. */
export const QUALITY_TAB_ID = "quality";

/** The ids of tabs the page no longer draws, each with the tab that holds what it held. */
const RETIRED_TABS: Readonly<Record<string, string>> = {
  "make-it-yours": OVERVIEW_TAB_ID,
  dependencies: OVERVIEW_TAB_ID,
  evals: QUALITY_TAB_ID,
};

/** Where a tab id lands: the tab to show, and the place in it a retired tab names. */
export interface AgentTabPlace {
  readonly tab: string;
  /** `"make-it-yours"` for the Overview's strip, when that tab's id was asked for. */
  readonly focus?: "make-it-yours";
  /** The room of Quality a retired tab's id names: `"cases"` for the Evals tab's. */
  readonly room?: QualityRoom;
}

/** The tab a tab id lands on; an id the page still draws, or knows nothing of, lands on itself. */
export function resolveAgentTab(id: string): AgentTabPlace {
  const tab = RETIRED_TABS[id];
  if (tab === undefined) return { tab: id };
  if (id === "make-it-yours") return { tab, focus: "make-it-yours" };
  return id === "evals" ? { tab, room: "cases" } : { tab };
}
