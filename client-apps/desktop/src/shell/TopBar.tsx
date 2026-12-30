import { useCallback } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { ConsoleTopBar } from "@stigmer/react-sdk/console";
import { RunnerStatus } from "./RunnerStatus";
import { UserMenu } from "./UserMenu";
import { renderRouterLink } from "./router-link";
import { useWorkspaceActivity } from "./workspace-activity";

/**
 * The desktop app's top bar, under the system title bar: a thin bridge from
 * React Router, the shell's one activity read and the embedded runner into
 * the kit's {@link ConsoleTopBar}. Below 1024px the first three areas stay
 * and the rest go under "More"; the agents' status sits before help.
 */
export function TopBar() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  // The Conversations count reads the shell's one read, which the area
  // shares. Data as props: the kit's bar never fetches.
  const {
    wantsHuman: { count: wantsHumanCount },
  } = useWorkspaceActivity();

  // An organization switch is a full change of context: Home is the
  // organization-neutral landing, and the kit's OrgProvider clears the fetch
  // cache (as the web console does). Landing on "/dashboard" also overwrites
  // the saved stigmer:lastRoute, so the previous organization's deep link is
  // never reopened at the next launch.
  const handleOrgChanged = useCallback(() => navigate("/dashboard"), [navigate]);

  return (
    <ConsoleTopBar
      pathname={pathname}
      renderLink={renderRouterLink}
      narrow="more"
      status={<RunnerStatus />}
      wantsHumanCount={wantsHumanCount}
      onOrgChanged={handleOrgChanged}
      account={<UserMenu />}
    />
  );
}
