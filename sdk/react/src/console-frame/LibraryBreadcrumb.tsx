"use client";

// Where you are inside the Library, on a thing's own page: "Library /
// Agents / Ledger reviewer". It names its section from the same list the
// Library's tab row draws (LIBRARY_SECTIONS), so every section (Plugins
// included) is named alike, and it is drawn nowhere the tab row already
// says where you are: not on the Library's home or a section's list. One
// part for the web console and the desktop app.

import { cn } from "@stigmer/design-tokens";
import { useBreadcrumbLabel } from "../library/LibraryBreadcrumbContext.js";
import type { RenderSidebarLink } from "../sidebar/types.js";
import { LIBRARY_SECTIONS } from "./areas.js";

/** Props for {@link LibraryBreadcrumb}. */
export interface LibraryBreadcrumbProps {
  /** The current address, under `/library`. */
  readonly pathname: string;
  /** Renders each crumb that is a link as the host's own link element. */
  readonly renderLink: RenderSidebarLink;
  /** Additional CSS class names merged onto the trail. */
  readonly className?: string;
}

const CRUMB_LINK =
  "stg:text-muted-foreground stg:hover:text-foreground stg:rounded-sm stg:no-underline stg:transition-colors stg:motion-reduce:transition-none stg:focus-visible:ring-ring stg:focus-visible:ring-2 stg:focus-visible:outline-none";

/**
 * The trail to a thing's own page in the Library (an agent, a skill, a new
 * routine, the plugin upload). Its last crumb is the words the page set
 * with `useBreadcrumbOverride().setLabel(...)`, or the address's last part
 * until it does. Draws nothing on the Library's home or a section's list.
 *
 * @example
 * ```tsx
 * import { LibraryBreadcrumb } from "@stigmer/react-sdk/console";
 *
 * function Trail({ pathname }: { pathname: string }) {
 *   return (
 *     <LibraryBreadcrumb
 *       pathname={pathname}
 *       renderLink={({ id, href, children, active: _active, ...rest }) => (
 *         <a key={id} href={href} {...rest}>
 *           {children}
 *         </a>
 *       )}
 *     />
 *   );
 * }
 * ```
 */
export function LibraryBreadcrumb({
  pathname,
  renderLink,
  className,
}: LibraryBreadcrumbProps) {
  const pageLabel = useBreadcrumbLabel();
  const segments = (pathname.split(/[?#]/, 1)[0] ?? "")
    .replace(/^\/library\/?/, "")
    .split("/")
    .filter(Boolean);
  const section = LIBRARY_SECTIONS.find((tab) => tab.id === segments[0]);

  // The home and a section's list are named by the tab row already.
  if (section === undefined || segments.length < 2) return null;

  const last = segments[segments.length - 1] ?? "";

  return (
    <nav aria-label="Breadcrumb" className={cn("stg:mb-6", className)}>
      <ol className="stg:m-0 stg:flex stg:min-w-0 stg:list-none stg:items-center stg:gap-1.5 stg:p-0 stg:text-sm">
        <li>
          {renderLink({
            id: "library",
            href: "/library",
            active: false,
            "aria-current": undefined,
            className: CRUMB_LINK,
            children: "Library",
          })}
        </li>
        <li className="stg:flex stg:items-center stg:gap-1.5">
          <span className="stg:text-muted-foreground-subtle" aria-hidden="true">
            /
          </span>
          {renderLink({
            id: section.id,
            href: section.href,
            active: false,
            "aria-current": undefined,
            className: CRUMB_LINK,
            children: section.label,
          })}
        </li>
        <li className="stg:flex stg:min-w-0 stg:items-center stg:gap-1.5">
          <span className="stg:text-muted-foreground-subtle" aria-hidden="true">
            /
          </span>
          <span
            className="stg:text-foreground stg:truncate stg:font-medium"
            aria-current="page"
          >
            {pageLabel ?? last}
          </span>
        </li>
      </ol>
    </nav>
  );
}
