import type { ReactElement, ReactNode } from "react";
import type { RecentActivityEntry } from "../activity/types.js";

/**
 * Everything a frame part hands to {@link RenderNavLink} to draw one link:
 * an area in the top bar, a tab in an area's row, a crumb of the Library's
 * trail, a row of the Settings list, a session in Conversations' Yours.
 *
 * The part owns the link's look (`className`, `children`) and state
 * (`active`, `aria-current`); the host owns only the interactive element
 * wrapping them. That split is what keeps one part serving every host: the
 * web console returns `next/link`, the desktop app a `react-router` link,
 * and the documentation's pictures inert elements.
 */
export interface NavLinkRenderProps {
  /**
   * Stable identifier, for hosts that vary behavior per link: the area's
   * id in the top bar (`"library"`), the section's in a tab row
   * (`"skills"`), the settings route's basename (`"api-keys"`), or the
   * entry's id for a session in Yours.
   */
  readonly id: string;
  /** Console route this link targets (e.g. `/library`, `/sessions/<id>`). */
  readonly href: string;
  /** Whether the link is the current location. */
  readonly active: boolean;
  /**
   * Fully-styled classes computed by the part. Apply verbatim: the link's
   * geometry and type scale are what the gallery and the docs depict, so
   * hosts must not restyle them.
   */
  readonly className: string;
  /** `"page"` when active, for assistive tech. Spread onto the element. */
  readonly "aria-current": "page" | undefined;
  /** The link's content (icon, label, counts). Render inside the element. */
  readonly children: ReactNode;
  /**
   * The recent-activity entry behind a session in Yours. Present only
   * there: hosts open the session through their own navigation without
   * parsing `href`.
   */
  readonly entry?: RecentActivityEntry;
}

/**
 * Renders one link of a frame part as the host's interactive element.
 *
 * Must return a single element that spreads unknown props onto its
 * underlying DOM node (all DOM elements, `next/link`, and `react-router`
 * links qualify): a part may compose a tooltip trigger around a link by
 * cloning the returned element with merged event handlers.
 */
export type RenderNavLink = (props: NavLinkRenderProps) => ReactElement;
