import { Outlet, useLocation } from "react-router-dom";
import { SettingsArea, useSettingsNavGroups } from "@stigmer/react-sdk/console";
import { renderRouterLink } from "../../shell/router-link";

/**
 * Every settings page stands in the Settings area: a thin bridge from React
 * Router and the permission-aware settings model into the kit's
 * `SettingsArea` (its list beside the page; on a phone-sized window, the
 * landing as the list and a way back from every page). The web console's
 * settings layout draws the same parts.
 */
export default function SettingsLayout() {
  const { pathname } = useLocation();
  const groups = useSettingsNavGroups();

  return (
    <SettingsArea groups={groups} activePath={pathname} renderLink={renderRouterLink}>
      <Outlet />
    </SettingsArea>
  );
}
