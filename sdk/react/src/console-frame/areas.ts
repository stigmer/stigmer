// ---------------------------------------------------------------------------
// The console's areas: the six places along its top row, the addresses each
// one owns, and the tabs an area carries under the row. One model read by
// the top bar, its narrow menu, the area tabs and both apps' shells, so the
// web console and the desktop app light the same area for the same address
// and no host keeps its own chain of path checks.
// ---------------------------------------------------------------------------

import {
  Cpu,
  House,
  Library,
  MessagesSquare,
  Settings,
  Store,
  type LucideIcon,
} from "lucide-react";
import { LIBRARY_HREFS } from "../library-pages/navigation.js";

/** One of the console's six areas. */
export type ConsoleAreaId =
  | "home"
  | "conversations"
  | "library"
  | "models"
  | "marketplace"
  | "settings";

/** A tab an area draws under the top row (the Library's sections). */
export interface ConsoleAreaTab {
  readonly id: string;
  readonly label: string;
  readonly href: string;
}

/** One area of the console, as {@link CONSOLE_AREAS} lists it. */
export interface ConsoleArea {
  readonly id: ConsoleAreaId;
  /** The area's name along the top row ("Models", not a page's longer title). */
  readonly label: string;
  /** Where choosing the area goes. */
  readonly href: string;
  /** The area's mark, drawn where the areas are listed (the narrow menu). */
  readonly icon: LucideIcon;
  /**
   * The addresses the area owns. A path ending in `/` owns every address
   * under it; `/` alone owns only the root; any other path owns itself and
   * every address under it.
   */
  readonly paths: readonly string[];
  /** The area's tabs, drawn fixed under the top row; none for most areas. */
  readonly tabs?: readonly ConsoleAreaTab[];
}

/**
 * The Library's sections, in the order its tab row draws them. The Library
 * home (`/library`) lights none of them.
 */
export const LIBRARY_SECTIONS: readonly ConsoleAreaTab[] = [
  { id: "agents", label: "Agents", href: LIBRARY_HREFS.agents },
  { id: "skills", label: "Skills", href: LIBRARY_HREFS.skills },
  { id: "plugins", label: "Plugins", href: LIBRARY_HREFS.plugins },
  { id: "routines", label: "Routines", href: LIBRARY_HREFS.routines },
  {
    id: "environments",
    label: "Environments",
    href: LIBRARY_HREFS.environments,
  },
  { id: "files", label: "Files", href: LIBRARY_HREFS.files },
];

/**
 * The console's areas, in the order the top row draws them.
 *
 * Conversations owns the launcher at `/`, every session and every run (a
 * run is read in its session), beside the conversations themselves: your
 * sessions and your customers' conversations are one area.
 */
export const CONSOLE_AREAS: readonly ConsoleArea[] = [
  {
    id: "home",
    label: "Home",
    href: "/dashboard",
    icon: House,
    paths: ["/dashboard"],
  },
  {
    id: "conversations",
    label: "Conversations",
    href: "/conversations",
    icon: MessagesSquare,
    paths: ["/", "/conversations", "/sessions/", "/runs/"],
  },
  {
    id: "library",
    label: "Library",
    href: LIBRARY_HREFS.library,
    icon: Library,
    paths: ["/library"],
    tabs: LIBRARY_SECTIONS,
  },
  {
    id: "models",
    label: "Models",
    href: "/models",
    icon: Cpu,
    paths: ["/models"],
  },
  {
    id: "marketplace",
    label: "Marketplace",
    href: LIBRARY_HREFS.marketplace,
    icon: Store,
    paths: ["/marketplace"],
  },
  {
    id: "settings",
    label: "Settings",
    href: "/settings",
    icon: Settings,
    paths: ["/settings"],
  },
];

/** Whether `path` is one of the addresses `owned` names (see {@link ConsoleArea.paths}). */
function owns(owned: string, path: string): boolean {
  if (owned === "/") return path === "/";
  if (owned.endsWith("/")) return path.startsWith(owned);
  return path === owned || path.startsWith(`${owned}/`);
}

/** The address without its query or fragment, and without a trailing slash (but `/` stays). */
function bare(path: string): string {
  const cut = path.split(/[?#]/, 1)[0] ?? "";
  return cut.length > 1 && cut.endsWith("/") ? cut.slice(0, -1) : cut;
}

/**
 * The area that owns `path`, or `null` for an address no area owns (a public
 * page, an address that leads nowhere). A query or fragment is ignored.
 *
 * @example
 * ```ts
 * activeConsoleArea("/sessions/ses_1"); // "conversations"
 * activeConsoleArea("/library/agents/acme/ledger-reviewer"); // "library"
 * ```
 */
export function activeConsoleArea(path: string): ConsoleAreaId | null {
  const p = bare(path);
  // `/sessions/x` is matched before its trailing-slash form is stripped.
  return (
    CONSOLE_AREAS.find((area) =>
      area.paths.some((owned) => owns(owned, p) || owns(owned, `${p}/`)),
    )?.id ?? null
  );
}

/**
 * The tab of `tabs` that `path` sits in (the tab's address or any address
 * under it), or `null`. A query or fragment is ignored.
 *
 * @example
 * ```ts
 * activeAreaTab(LIBRARY_SECTIONS, "/library/plugins/upload"); // "plugins"
 * activeAreaTab(LIBRARY_SECTIONS, "/library"); // null
 * ```
 */
export function activeAreaTab(
  tabs: readonly ConsoleAreaTab[],
  path: string,
): string | null {
  const p = bare(path);
  return tabs.find((tab) => owns(tab.href, p))?.id ?? null;
}
