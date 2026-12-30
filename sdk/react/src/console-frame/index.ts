// The console's frame — the parts every signed-in page stands in: the top
// bar with the six areas and its status chip, the model of those areas and
// the addresses each owns, an area's tab row, the Library's trail, the side
// panel an agent is tried in, and the link-render contract every part shares.
//
// Console-only (`@stigmer/react-sdk/console`): the web console and the
// desktop app compose these around their own routing, their own account
// menu and (the desktop app's) agents' status.

export { ConsoleTopBar } from "./ConsoleTopBar.js";
export type { ConsoleTopBarProps } from "./ConsoleTopBar.js";
export { ConsoleStatusChip } from "./ConsoleStatusChip.js";
export type { ConsoleStatusChipProps, ConsoleStatusTone } from "./ConsoleStatusChip.js";
export type { NavLinkRenderProps, RenderNavLink } from "./types.js";
export { ConsoleAreaTabs } from "./ConsoleAreaTabs.js";
export type { ConsoleAreaTabsProps } from "./ConsoleAreaTabs.js";
export { LibraryBreadcrumb } from "./LibraryBreadcrumb.js";
export type { LibraryBreadcrumbProps } from "./LibraryBreadcrumb.js";
export { ConsoleSidePanel, ConsoleSidePanelProvider, useConsoleSidePanel } from "./ConsoleSidePanel.js";
export type {
  ConsoleSidePanelProps,
  ConsoleSidePanelProviderProps,
  ConsoleSidePanelAgent,
  ConsoleSidePanelControls,
} from "./ConsoleSidePanel.js";
export {
  CONSOLE_AREAS,
  LIBRARY_SECTIONS,
  activeConsoleArea,
  activeAreaTab,
} from "./areas.js";
export type { ConsoleArea, ConsoleAreaId, ConsoleAreaTab } from "./areas.js";
