import Link from "next/link";
import type { SidebarLinkRenderProps } from "@stigmer/react-sdk/console";

/**
 * Draws a link of the kit's frame parts (the top bar's areas, an area's tab
 * row, the Library's trail, the Settings list) as a Next.js link, so a press
 * moves in place instead of loading the page. The kit hands every link the
 * same props, so the web console has this one renderer; a module-level
 * function, so its identity never changes between renders.
 */
export function renderNextLink({
  id,
  href,
  className,
  children,
  "aria-current": ariaCurrent,
}: SidebarLinkRenderProps) {
  return (
    <Link key={id} href={href} aria-current={ariaCurrent} className={className}>
      {children}
    </Link>
  );
}
