// Where each tab id lands on the agent page. The page's tabs change as its
// redesign lands, and a tab that goes keeps its id working: a link written
// before (the console's `?tab=make-it-yours`, a host's saved `activeTab`)
// opens the place that now holds what the tab held. Make it yours is now a
// strip at the top of the Overview, and Dependencies is the Overview
// itself, whose groups name every part the graph drew. Pure, so the view
// and its tests read one map. An id no tab knows is left to the page's own
// fallback (the Overview), as before.

/** The Overview's tab id. */
export const OVERVIEW_TAB_ID = "overview";

/** The ids of tabs the page no longer draws, each with the tab that holds what it held. */
const RETIRED_TABS: Readonly<Record<string, string>> = {
  "make-it-yours": OVERVIEW_TAB_ID,
  dependencies: OVERVIEW_TAB_ID,
};

/** Where a tab id lands: the tab to show, and the place in it a retired tab names. */
export interface AgentTabPlace {
  readonly tab: string;
  /** `"make-it-yours"` for the Overview's strip, when that tab's id was asked for. */
  readonly focus?: "make-it-yours";
}

/** The tab a tab id lands on; an id the page still draws, or knows nothing of, lands on itself. */
export function resolveAgentTab(id: string): AgentTabPlace {
  const tab = RETIRED_TABS[id];
  if (tab === undefined) return { tab: id };
  return id === "make-it-yours" ? { tab, focus: "make-it-yours" } : { tab };
}
