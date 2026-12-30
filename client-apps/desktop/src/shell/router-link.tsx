import { Link } from "react-router-dom";
import type { NavLinkRenderProps } from "@stigmer/react-sdk/console";

/**
 * Draws a link of the kit's frame parts (the top bar's areas, an area's tab
 * row, the Library's trail, the Settings list) as a react-router link, so a
 * press moves in place. A plain `Link`, not `NavLink`: the kit says which
 * link is current (`aria-current`), and `NavLink`'s own matching would light
 * `/library` on every Library page. The web console's `renderNextLink` is
 * the same bridge; a module-level function, so its identity never changes
 * between renders.
 */
export function renderRouterLink({
  id,
  href,
  className,
  children,
  "aria-current": ariaCurrent,
}: NavLinkRenderProps) {
  return (
    <Link key={id} to={href} aria-current={ariaCurrent} className={className}>
      {children}
    </Link>
  );
}
